import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { NativeClient } from '../scripts/native-client.js'
import { choices, create, play, publicState } from '../web/engine.js'

const engine = new NativeClient(process.env.HIMEJI_NATIVE)
after(() => engine.close())
const positions = JSON.parse(readFileSync(new URL('../scripts/native-positions.json', import.meta.url)))
const plan = (state, options = {}) => engine.request({
  op:'plan', state, detail:true, reviewRounds:2, ...options
})
const samples = async (state, path) => (await engine.request({op:'policySamples', state, path})).samples
const opening = () => ['start:C203','start:C202'].reduce(play, create())

function sameDecision(a, b) {
  for (const key of ['candidates', 'batches', 'path']) assert.deepEqual(a[key], b[key])
}

test('策略样本按路径前缀对齐合法动作，未选动作的特征也不读取暗牌', async () => {
  const state = opening()
  const view = publicState(state)
  const {path, candidates} = await plan(view)
  const groups = await samples(state, path)
  assert.deepEqual(groups, await samples(view, path))
  assert.ok(groups.length > 0)
  const dimension = groups[0].choices[0].x.length
  assert.ok(dimension > 0)
  assert.equal(groups[0].choices[groups[0].target].id, path[0])
  for (const candidate of candidates) {
    const [first] = await samples(view, candidate)
    assert.deepEqual(first.choices, groups[0].choices)
    assert.equal(first.choices[first.target].id, candidate[0])
  }
  let current = view, index = 0
  for (const id of path.slice(0,-1)) {
    const group = groups[index]
    // Forced steps do not produce a training example.
    if (group && group.choices[group.target].id === id) {
      const legal = new Set(choices(current).map(m => m.id))
      assert.ok(group.choices.length > 1)
      assert.equal(new Set(group.choices.map(m => m.id)).size, group.choices.length)
      for (const move of group.choices) {
        assert.ok(legal.has(move.id), move.id)
        assert.equal(move.x.length, dimension)
        assert.ok(move.x.every(Number.isInteger) && Number.isFinite(move.logit))
      }
      index++
    }
    current = play(current, id)
  }
  assert.equal(index, groups.length)
  for (const bad of [[], ['end'], ['invalid','end'], path.slice(0,-1), path.concat(path)])
    await assert.rejects(samples(view, bad))
})

test('根节点策略改变候选，复核轮数不影响策略调用量及候选顺序', async () => {
  let changed = 0
  for (const {turn, state} of positions) {
    const base = await plan(state)
    const on = await plan(state, {policy:true})
    const {stats, candidates, batches} = on
    assert.equal(base.stats.policyCalls, undefined)
    assert.ok(Number.isSafeInteger(stats.policyCalls) && stats.policyCalls >= 0)
    for (const key of ['valueCalls','leafCalls','pairLeafCalls']) assert.equal(stats[key], undefined)
    if (turn >= 21) {
      assert.equal(stats.policyCalls, 0)
      sameDecision(on, base)
      continue
    }
    const tree = await plan(state, {policy:true, reviewRounds:0})
    assert.equal(stats.policyCalls, tree.stats.policyCalls)
    assert.deepEqual(candidates, tree.candidates)
    assert.deepEqual(tree.batches, [])
    if (stats.nodes) {
      assert.equal(stats.visits, 13)
      assert.deepEqual(tree.path, candidates[0])
      assert.equal(stats.completed, 2)
      assert.equal(batches.length, 2)
      assert.equal(stats.turns, (23 - turn) * candidates.length * stats.completed)
    }
    if (isDeepStrictEqual(candidates, base.candidates)) {
      if (candidates.length) sameDecision(on, base)
    } else {
      assert.ok(stats.policyCalls > 0)
      changed++
    }
  }
  assert.ok(changed > 0)
})

test('策略搜索屏蔽暗牌，沿用原版选牌，与其他实验互斥且可关闭', async () => {
  const start = create()
  const pick = await plan(start, {policy:true})
  assert.equal(pick.stats.policyCalls, 0)
  sameDecision(pick, await plan(start))
  const state = opening()
  const base = await plan(state)
  const on = await plan(state, {policy:true})
  assert.ok(on.stats.policyCalls > 0)
  sameDecision(on, await plan(publicState(state), {policy:true}))
  for (const extra of [{pairLeaf:true}, {leafModel:true}, {valueModel:true}, {transpositions:true},
    {historyHeuristic:true}, {challenge:true}, {openingMultiPV:true}, {mlmc:true}, {treeMs:5}]) {
    await assert.rejects(plan(state, {policy:true, reviewRounds:'timed', timeMs:20, ...extra}), /separate/)
  }
  const off = await plan(state, {policy:false})
  sameDecision(off, base)
  assert.deepEqual(off.stats, base.stats)
})
