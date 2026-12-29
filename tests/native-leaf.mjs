import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { NativeClient } from '../scripts/native-client.js'
import { create, play, publicState } from '../web/engine.js'

const engine = new NativeClient(process.env.HIMEJI_NATIVE)
after(() => engine.close())
const positions = JSON.parse(readFileSync(new URL('../scripts/native-positions.json', import.meta.url)))
const search = (state, options = {}) => engine.request({
  op:'plan', state, reviewRounds:2, detail:true, ...options
})

function sameDecision(a, b) {
  assert.deepEqual(a.candidates, b.candidates)
  assert.deepEqual(a.batches, b.batches)
  assert.deepEqual(a.path, b.path)
}

test('叶估值只改变固定树的候选，复核仍逐轮模拟至终局', async () => {
  let changed = 0, matched = 0
  for (const {turn, state} of positions.filter(row => row.turn < 21)) {
    const base = await search(state)
    const leaf = await search(state, {leafModel:true})
    const {stats, candidates, batches} = leaf
    assert.equal(base.stats.leafCalls, undefined)
    assert.equal(stats.valueCalls, undefined)
    assert.equal(stats.visits, 13)
    assert.ok(Number.isInteger(stats.leafCalls) && stats.leafCalls > 0 && stats.leafCalls <= stats.visits)
    if (turn + stats.maxDepth < 24) assert.equal(stats.leafCalls, stats.visits)
    assert.equal(stats.completed, 2)
    assert.equal(batches.length, stats.completed)
    assert.equal(stats.turns, (23 - turn) * candidates.length * stats.completed)
    // Candidate order determines how the shared draw stream is consumed.
    if (isDeepStrictEqual(candidates, base.candidates)) {
      sameDecision(leaf, base)
      matched++
    } else changed++
  }
  assert.ok(changed > 0 && matched > 0, `候选变化 ${changed}，同序 ${matched}`)
})

test('叶估值不读取暗牌，跨越半场的连续行动按实际座位回传', async () => {
  const start = ['start:C203','start:C202'].reduce(play, create())
  const ask = state => search(state, {leafModel:true})
  const hidden = await ask(start)
  sameDecision(hidden, await ask(publicState(start)))
  const shuffled = structuredClone(start)
  for (const pile of [...shuffled.decks, ...shuffled.goods]) pile.push(...pile.splice(1).reverse())
  shuffled.supply.reverse()
  sameDecision(hidden, await ask(shuffled))
  for (const turn of [9, 10, 11, 12]) {
    const {state} = positions.find(row => row.turn === turn)
    const swapped = {...state, p:1-state.p, first:1-state.first, ps:[...state.ps].reverse()}
    const leaf = await ask(state)
    sameDecision(leaf, await ask(swapped))
    const tree = await search(state, {leafModel:true, reviewRounds:0})
    assert.equal(tree.stats.leafCalls, leaf.stats.leafCalls)
    assert.deepEqual(tree.candidates, leaf.candidates)
    assert.deepEqual(tree.path, leaf.candidates[0])
    assert.deepEqual(tree.batches, [])
  }
})

test('原版选牌和最后三手的终局搜索禁用叶网络', async () => {
  const seed = 89002, first = 0
  const {moves} = await engine.request({op:'selfplay', seed, first, reviewRounds:0})
  let state = create({seed, first})
  const checked = []
  for (const move of moves) {
    if (state.phase === 'start' || (state.turn >= 21 && state.phase === 'move' && !state.swapped)) {
      const leaf = await search(state, {leafModel:true})
      assert.equal(leaf.stats.leafCalls, 0)
      if (leaf.stats.nodes) assert.equal(leaf.stats.visits, 40)
      sameDecision(leaf, await search(state))
      checked.push(state.turn)
    }
    state = play(state, move)
  }
  assert.deepEqual(checked, [0, 0, 21, 22, 23])
})

test('叶估值不能与其他实验混用，关闭后恢复原版', async () => {
  const {state} = positions[0]
  for (const option of [{valueModel:true}, {challenge:true}, {historyHeuristic:true},
    {openingMultiPV:true}, {transpositions:true}, {mlmc:true}, {treeMs:5}]) {
    await assert.rejects(search(state, {leafModel:true, reviewRounds:'timed', timeMs:20, ...option}), /separate/)
  }
  sameDecision(await search(state, {leafModel:false}), await search(state))
})
