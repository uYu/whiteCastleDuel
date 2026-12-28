// Offline counterfactuals. Only the environment gets the sampled deck order.
import { readFileSync, appendFileSync, existsSync } from 'node:fs'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { create, play, publicState, score, result } from '../web/engine.js'
import { plan, revealed, reviewPrefix } from '../web/bot.js'

export function stream(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const pool = create()
const expanded = create({ promo: true })
export function deal(view, random) {
  const s = publicState(view)
  const held = key => s.ps.flatMap(p => p[key])
  // Influence piles share one shuffled pack. The other packs stay separate.
  function fill(piles, stock, used) {
    const known = new Set([...piles.flat(), ...used])
    const cards = stock.filter(x => !known.has(x))
    for (let i = cards.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[cards[i], cards[j]] = [cards[j], cards[i]]
    }
    for (const pile of piles) for (let i = 0; i < pile.length; i++)
      if (pile[i] === null) {
        if (!cards.length) throw Error('Insufficient hidden cards')
        pile[i] = cards.pop()
      }
    if (cards.length) throw Error('Invalid public inventory')
  }
  fill(s.decks, pool.decks.flat(), held('cards'))
  fill([s.supply], [...pool.supply, ...pool.lamps], [...s.lamps, ...held('lamps')])
  const stock = s.goods.flat().length + held('goods').length === expanded.goods.flat().length ? expanded : pool
  s.goods.forEach((pile, i) => fill([pile], stock.goods[i], held('goods')))
  return s
}

// Execute only what the player can commit to before new information.
export function prefix(state, path) {
  return reviewPrefix(state, path).split(' ')
}

export function finish(world, first, decide) {
  let s = first.reduce(play, world)
  while (s.phase !== 'done') {
    const path = decide(publicState({ ...s, log: [] }))
    if (!path.length) throw Error('Empty continuation')
    for (const [i, id] of path.entries()) {
      const before = s
      s = play(s, id)
      if (i + 2 < path.length && revealed(before, s)) break
    }
  }
  const who = world.p, winner = result(s).winner
  return [score(s.ps[who]).total - score(s.ps[1 - who]).total, winner < 0 ? 0.5 : +(winner === who)]
}

export function reference(view, actions, seed, worlds, decide = s => plan(s, 3, { version: 6 })) {
  const cache = new Map()
  let hits = 0
  function policy(s) {
    const key = JSON.stringify(s)
    if (cache.has(key)) { hits++; return cache.get(key) }
    const path = decide(s)
    cache.set(key, path)
    return path
  }
  const samples = []
  for (let i = 0; i < worlds; i++) {
    const world = deal(view, stream(seed + Math.imul(i, 0x9e3779b1)))
    samples.push(actions.map(path => finish(world, path, policy)))
  }
  return { samples, calls: cache.size, hits }
}

export function splitFor(index) {
  // Split by blocks so the cyclic turn sampler covers all turns in both sets.
  return [1, 3].includes(Math.floor(index / 10) % 5) ? 'dev' : 'test'
}

function snapshot(g, turn) {
  const timing = g.timing.find(t => t.turn === turn && !t.opening && t.who !== 0)
  if (!timing?.completed) return
  let s = create(g)
  for (const [i,id] of g.seq.entries()) {
    if (s.turn === turn && s.phase === 'move') {
      assert.equal(s.p, 1)
      return { timing, state: publicState({ ...s, log: [] }), recorded: g.seq.slice(i) }
    }
    s = play(s, id)
  }
}

// Select without looking at game scores, wins, or continuation labels.
function evaluate({ games, index, half, worlds }) {
  const seed = games[0].seed
  const t0 = performance.now()
  const span = half ? 10 : 12
  for (let k = 0; k < span; k++) {
    const turn = (half ? 12 : 0) + ((index * 7 + 3 + k) % span)
    const g = games.find(g => g.first === ((turn + half + 1) % 2))
    const view = snapshot(g, turn)
    if (!view) continue
    const { timing, state, recorded } = view
    const batches = []
    let paths
    const stats = { onCandidates: p => { paths = p }, onRound: a => batches.push(a) }
    const start = performance.now()
    const path = plan(state, 3, { version: 6, reviewRounds: timing.completed, stats })
    const replayMs = performance.now() - start
    for (const field of ['completed','visits','nodes','rootMoves','changed']) assert.equal(stats[field], timing[field])
    const actual = prefix(state, path)
    assert.deepEqual(actual, recorded.slice(0, actual.length))
    const actions = [], groups = paths.map(p => {
      const seq = prefix(state, p)
      const previous = actions.findIndex(a => a.join(' ') === seq.join(' '))
      return previous === -1 ? actions.push(seq) - 1 : previous
    })
    if (actions.length < 2) continue
    const worldSeed = (0x36ac79b1 + Math.imul(seed, 198491317) + turn * 65537) >>> 0
    const ref = reference(state, actions, worldSeed, worlds)
    return { seed, turn, half, index, split: splitFor(index), skipped: k,
      first: g.first, state, paths, actions, groups, chosen: paths.findIndex(p => p.join(' ') === path.join(' ')), timing,
      batches, replayMs, worldSeed, ref, ms: performance.now() - t0 }
  }
  throw Error('No distinct choices for seed ' + seed + ', half ' + half)
}

export function readRows(file) {
  return readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse)
}

export function run(tasks, output, workers, url) {
  assert.ok(Number.isInteger(workers) && workers > 0)
  const done = new Set(existsSync(output) ? readRows(output).map(r => r.index * 2 + r.half) : [])
  const queue = tasks.filter(x => !done.has(x.index * 2 + x.half))
  let n = tasks.length - queue.length
  for (let i = 0; i < Math.min(workers, tasks.length); i++) {
    const w = new Worker(url, { workerData: true })
    const dispatch = () => w.postMessage(queue.shift() ?? null)
    w.on('message', r => {
      appendFileSync(output, JSON.stringify(r) + '\n')
      if (++n % 10 === 0 || n === tasks.length) console.log(new Date().toISOString(), n, '/', tasks.length)
      dispatch()
    })
    dispatch()
  }
}

if (isMainThread && process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [input, output, threads = '8', count = '8'] = process.argv.slice(2)
  const worlds = +count
  assert.ok(input && output && Number.isInteger(worlds) && worlds >= 2, 'node scripts/rank-ai.js games.json results.jsonl [workers] [worlds]')
  const text = readFileSync(input, 'utf8').trim()
  const archive = text.startsWith('[') ? JSON.parse(text) : text.split('\n').map(JSON.parse)
  const seeds = [...new Set(archive.map(g => g.seed))].sort((a,b) => a-b)
  assert.equal(archive.length, seeds.length * 2, 'Expected a matched pair per seed, original in seat 1')
  for (const seed of seeds) {
    const pair = archive.filter(g => g.seed === seed)
    assert.deepEqual(pair.map(g => g.first).sort(), [0,1])
  }
  if (existsSync(output)) for (const r of readRows(output)) {
    assert.equal(seeds[r.index], r.seed)
    assert.equal(r.ref.samples.length, worlds)
  }
  const tasks = seeds.flatMap((seed, index) => [0, 1].map(half => ({
    index, half, worlds, games: archive.filter(g => g.seed === seed)
  })))
  run(tasks, output, +threads, new URL(import.meta.url))
} else if (!isMainThread && workerData && process.argv[1] === fileURLToPath(import.meta.url)) {
  parentPort.on('message', task => task ? parentPort.postMessage(evaluate(task)) : parentPort.close())
}
