// Isolated search experiments. No reference continuations are passed to the planner.
import { isMainThread, parentPort } from 'node:worker_threads'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { branch, choices, publicState } from '../web/engine.js'
import { plan, revealed, turnPlans, value } from '../web/bot.js'
import { deal, prefix, readRows, run, splitFor, stream } from './rank-ai.js'

export const methods = ['original', 'deck', 'replan', 'wide', 'short']

// A single hidden world is held constant across all candidate moves.
// Mask it before *every* decision, even partway through a turn.
function trajectory(world, path, mode, policy, expired) {
  let s = world
  const limit = mode === 'short' ? Math.min(23, s.turn + 6) : 23
  const samples = []
  for (;;) {
    for (const [i, id] of path.entries()) {
      const before = s
      if (id === 'end') {
        if (s.turn === limit || (mode === 'short' && s.turn > world.turn && (s.turn - world.turn) % 2 === 0))
          samples.push(value(s, world.p) - value(s, 1 - world.p))
        if (s.turn === limit) return samples
      }
      const move = choices(s).find(m => m.id === id)
      if (!move) throw Error('Illegal rollout step ' + id)
      s = branch(s, move)
      if (mode !== 'deck' && i + 2 < path.length && revealed(before, s)) break
    }
    if (expired()) return null
    const d = s.turn - world.turn
    const width = mode === 'short' ? (d <= 2 ? 64 : 32) : mode === 'wide' && d <= 2 ? 128 : 12
    path = policy(publicState(s), width)
  }
}

export function rankSearch(view, mode, { timeMs, rounds = Infinity }) {
  assert.ok(methods.includes(mode))
  assert.ok((timeMs === undefined || Number.isFinite(timeMs) && timeMs > 0) &&
    (Number.isSafeInteger(rounds) && rounds > 0 || rounds === Infinity && timeMs !== undefined))
  const start = performance.now()
  const expired = () => timeMs !== undefined && performance.now() - start >= timeMs
  let paths
  const stats = { onCandidates: ps => { paths = ps } }
  const batches = [], averages = []
  if (mode === 'original') {
    stats.onRound = a => batches.push(a)
    const reviewRounds = rounds === Infinity ? 'timed' : rounds
    const path = plan(view, 3, { version: 6, stats, reviewRounds, timeMs })
    return { paths, chosen: paths.indexOf(path), batches, ms: performance.now() - start }
  }
  plan(view, 3, { version: 6, stats })
  const rootMs = performance.now() - start
  const actions = [], ids = new Map()
  const groups = paths.map(path => {
    const a = mode === 'deck' ? path : prefix(view, path)
    const key = a.join(' ')
    if (!ids.has(key)) {
      ids.set(key, actions.length)
      actions.push(a)
    }
    return ids.get(key)
  })
  const seed = view.actions.reduce((a,x) => Math.imul(a,31) + Number(x.slice(1)), 130701 + view.turn) >>> 0
  const cache = new Map()
  const policy = (s, width) => {
    const key = JSON.stringify(s)
    if (!cache.has(key)) cache.set(key, turnPlans(s, width, 1)[0].path)
    return cache.get(key)
  }
  while (batches.length < rounds && !expired()) {
    const world = deal(view, stream(seed + Math.imul(batches.length, 0x9e3779b1)))
    const values = []
    for (const action of actions) {
      const sample = trajectory(world, action, mode, policy, expired)
      if (!sample) break
      values.push(sample)
    }
    if (values.length !== actions.length) break
    batches.push(groups.map(i => values[i].at(-1)))
    if (mode === 'short') averages.push(groups.map(i => values[i].reduce((a,b) => a+b) / values[i].length))
  }
  return { paths, batches, averages, rootMs, seed, ms: performance.now() - start }
}

if (isMainThread && process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [input,output,threads='5',set='dev',list=methods.join(',')] = process.argv.slice(2)
  const modes = list.split(',')
  assert.ok(input && output && ['dev','test'].includes(set) && modes.every(k => methods.includes(k)) && modes.includes('original'))
  const rows = readRows(input).filter(r => splitFor(r.index) === set)
  if (existsSync(output)) for (const r of readRows(output)) {
    assert.deepEqual(Object.keys(r.results).sort(), [...modes].sort())
    assert.equal(r.split,set)
    assert.ok(rows.some(x => x.index === r.index && x.half === r.half && x.seed === r.seed && x.turn === r.turn))
  }
  const tasks = rows.sort((a,b) => a.index-b.index || a.half-b.half)
    .map(({seed,turn,index,half,state,paths}) => ({seed,turn,index,half,state,paths,modes,split:set}))
  run(tasks, output, +threads, new URL(import.meta.url))
} else if (!isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) {
  parentPort.on('message', task => {
    if (!task) return parentPort.close()
    const { state, paths, modes, ...labels } = task
    const results = {}
    // Counterbalance the order of the timed calls.
    const offset = (task.index * 2 + task.half) % modes.length
    for (let j = 0; j < modes.length; j++) {
      const key = modes[(offset+j) % modes.length]
      const { paths: computed, ...r } = rankSearch(state, key, { timeMs: 1000 })
      assert.deepEqual(computed, paths)
      results[key] = r
    }
    parentPort.postMessage({ ...labels, results })
  })
}
