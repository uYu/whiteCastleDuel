import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { NativeClient } from '../scripts/native-client.js'
import { choices, create, db, play, publicState, remaining, score } from '../web/engine.js'
import { revealed, turnPlans } from '../web/bot.js'

const engine = new NativeClient(process.env.HIMEJI_NATIVE)
after(() => engine.close())

const ask = (state, options = {}) => engine.request({
  op: 'plan', state, reviewRounds: 3, openingMultiPV: true, detail: true, ...options,
})

// Independent replay through the JS referee. Supply identical hidden cards
// to all six lines, but expose only the public state to each decision.
function firstWorld(s) {
  const world = publicState(s)
  let seed = s.actions.reduce((x, id) => (Math.imul(7, x) + Number(id.slice(1))) >>> 0, 1)
  const known = new Set([...world.decks.flat(), ...world.lamps, ...world.goods.flat()])
  const promo = world.goods.flat().length === 8
  const fill = (pile, kind) => {
    const pool = Object.values(db).filter(c => !known.has(c.id) && (promo || c.edition !== 'promo1') &&
      (kind === 'deck' ? c.price : c.kind === kind))
    for (let i = 0; i < pile.length; ++i) if (pile[i] === null) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
      pile[i] = pool.splice(Math.floor(seed / 4294967296 * pool.length), 1)[0].id
      known.add(pile[i])
    }
  }
  for (const pile of world.decks) fill(pile, 'deck')
  fill(world.supply, 'lantern')
  fill(world.goods[0], 'common')
  fill(world.goods[1], 'luxury')
  return world
}

function finish(world, line) {
  let s = line.reduce(play, world)
  while (s.phase !== 'done') {
    const { path } = turnPlans(publicState(s), 32, 1)[0]
    for (const [i, id] of path.entries()) {
      const before = s
      s = play(s, id)
      if (i + 2 < path.length && revealed(before, s)) break
    }
  }
  const values = s.ps.map(p => score(p).total + (8 - remaining(p)) * .01 + p.step * .001)
  return values[world.p] - values[1 - world.p]
}

test('起始牌 MultiPV 同一副牌逐条重放，先对每条组合求均值再选牌', async () => {
  const initial = create({ seed: 173, first: 1 })
  const first = await ask(initial)
  const world = firstWorld(initial)
  assert.deepEqual(first.batches[0], first.candidates.map(line => finish(world, line)))
  for (const s of [initial, play(initial, first.path[0])]) {
    const result = s === initial ? first : await ask(s)
    const { path, candidates, batches, stats } = result
    const moves = choices(s).map(m => m.id)
    const lines = moves.flatMap(m => {
      const next = play(s, m)
      return next.phase === 'start' ? choices(next).map(z => [m, z.id]) : [[m]]
    })
    assert.deepEqual(candidates, lines)
    assert.equal(stats.openingLines, lines.length)
    assert.equal(stats.openingRounds, 3)
    assert.equal(stats.openingDepth, 24)
    const means = lines.map((_, i) => batches.reduce((n, b) => n + b[i], 0) / batches.length)
    assert.deepEqual(stats.openingScores, means)
    const values = moves.map(m => Math.min(...means.filter((_, i) => lines[i][0] === m)))
    assert.equal(values[moves.indexOf(path[0])], Math.max(...values))
    const original = await ask(s, { openingMultiPV: false })
    assert.equal(stats.openingOriginal, original.path[0])
    assert.equal(stats.openingChanged, path[0] !== original.path[0])
    assert.deepEqual((await ask(publicState(s))).batches, batches)
  }
})

test('选牌超时回退到原版，选牌后的规划不受开关影响', async () => {
  let s = create({ seed: 71, promo: true, first: 0 })
  while (s.phase === 'start') {
    const original = await ask(s, { openingMultiPV: false })
    const short = await ask(s, { reviewRounds: 'timed', timeMs: 1e-6 })
    assert.equal(short.stats.openingRounds, 0)
    assert.deepEqual(short.path, original.path)
    s = play(s, short.path[0])
  }
  const { ms: a, ...one } = await ask(s)
  const { ms: b, ...two } = await ask(s, { openingMultiPV: false })
  assert.deepEqual(one, two)
})
