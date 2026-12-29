import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { NativeClient } from '../scripts/native-client.js'
import { create, play, publicState, score } from '../web/engine.js'

const engine = new NativeClient(process.env.HIMEJI_NATIVE)
after(() => engine.close())
const positions = JSON.parse(readFileSync(new URL('../scripts/native-positions.json', import.meta.url)))
const plan = (state, options = {}) => engine.request({
  op:'plan', state, detail:true, reviewRounds:2, ...options
})
const features = (state, candidates) => engine.request({op:'pairFeatures', state, candidates})
const swap = s => ({...s, p:1-s.p, first:1-s.first, ps:[...s.ps].reverse()})

test('候选特征与走法逐项对齐，按行动方计分，不受暗牌和座位影响', async () => {
  const state = ['start:C203','start:C202'].reduce(play, create())
  const view = publicState(state)
  const {candidates} = await plan(view, {reviewRounds:0})
  const {samples} = await features(view, candidates)
  assert.equal(samples.length, candidates.length)
  assert.deepEqual((await features(state, candidates)).samples, samples)
  assert.deepEqual((await features(swap(view), candidates)).samples, samples)
  assert.deepEqual((await features(view, [...candidates].reverse())).samples, [...samples].reverse())
  for (const [i, {x, margin, prediction, previous}] of samples.entries()) {
    const {ps} = candidates[i].slice(0,-1).reduce(play, state)
    assert.equal(margin, score(ps[state.p]).total - score(ps[1-state.p]).total)
    assert.equal(x.length, 2)
    assert.ok(x[0].length === x[1].length && x[0].length > 0)
    assert.ok([...x.flat(), prediction, previous].every(Number.isFinite))
  }
  const [path] = candidates
  assert.deepEqual((await features(view, [path])).samples, [samples[0]])
  for (const bad of [[], Array(4).fill(path), [path.slice(0,-1)], [path.concat(path)]])
    await assert.rejects(features(view, bad))
})

test('候选对比网络只参与固定树，复核完整走至终局，半场换座后选择一致', async () => {
  let changed = 0
  for (const {turn, state} of positions) {
    const base = await plan(state)
    const {stats, candidates, path, batches} = await plan(state, {pairLeaf:true})
    assert.equal(base.stats.pairLeafCalls, undefined)
    assert.equal(stats.valueCalls, undefined)
    assert.equal(stats.leafCalls, undefined)
    assert.equal(stats.visits, turn < 21 ? 13 : 40)
    assert.equal(stats.completed, 2)
    assert.equal(stats.turns, (23-turn) * candidates.length * stats.completed)
    if (turn >= 21) {
      assert.equal(stats.pairLeafCalls, 0)
      assert.deepEqual(candidates, base.candidates)
    } else if (turn + stats.maxDepth < 24) assert.equal(stats.pairLeafCalls, stats.visits)
    if (isDeepStrictEqual(candidates, base.candidates)) {
      assert.deepEqual(batches, base.batches)
      assert.deepEqual(path, base.path)
    } else changed++
    if (turn >= 9 && turn <= 12) {
      const swapped = await plan(swap(state), {pairLeaf:true})
      assert.deepEqual(swapped.candidates, candidates)
      assert.deepEqual(swapped.batches, batches)
      assert.deepEqual(swapped.path, path)
    }
  }
  assert.ok(changed > 0)
})

test('候选对比网络不参与选牌且与其他实验互斥', async () => {
  const start = create()
  const pick = await plan(start, {pairLeaf:true})
  assert.deepEqual(pick.path, (await plan(start)).path)
  assert.equal(pick.stats.pairLeafCalls, 0)
  for (const option of ['leafModel','valueModel','challenge','historyHeuristic','transpositions','openingMultiPV'])
    await assert.rejects(plan(positions[0].state, {pairLeaf:true, [option]:true}))
})
