import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { NativeClient } from '../scripts/native-client.js'
import { gameDifficulties, plan as jsPlan } from '../web/bot.js'

const engine = new NativeClient(process.env.HIMEJI_NATIVE)
after(() => engine.close())
const positions = JSON.parse(readFileSync(new URL('../scripts/native-positions.json', import.meta.url)))
const at = turn => positions.find(p => p.turn === turn).state
const plan = (state, options = {}) => engine.request({
  op:'plan', state, policy:true, detail:true, reviewRounds:4, ...options,
})

test('固定轮数下，复核缓存保留候选、逐轮分差、路径与树统计', async () => {
  let hits = 0, jsHits = 0
  for (const {state} of positions) {
    const {ms, stats, ...base} = await plan(state)
    const {ms:elapsed, stats:cached, ...reply} = await plan(state,{reviewCache:true})
    const {ttProbes, ttHits, ...other} = cached
    assert.equal(ttProbes, cached.turns)
    assert.ok(ttHits >= 0 && ttHits <= ttProbes)
    hits += ttHits
    assert.deepEqual({...other, ttProbes:0, ttHits:0}, stats)
    assert.deepEqual(reply, base)
    // These public positions precede the new penultimate-turn review.
    const batches = []
    let candidates
    const jsStats = { onRound: b => batches.push(b), onCandidates: c => { candidates = c } }
    const path = jsPlan(state, 3, { ...gameDifficulties[3].search, timeMs: undefined, reviewRounds: 4, stats: jsStats })
    assert.deepEqual(candidates, base.candidates)
    assert.deepEqual(batches, base.batches)
    assert.deepEqual(path, base.path)
    jsHits += jsStats.cacheHits
  }
  assert.ok(hits > 0)
  assert.ok(jsHits > 0)
})

test('加宽版保持候选与分差列对齐，第 12 条有机会进入复核', async () => {
  const state = at(0)
  const base = await plan(state)
  assert.equal(base.candidates.length, 3)
  for (const [flag, count, visits] of [['wideReview',6,13],['widerReview',12,46]]) {
    const result = await plan(state,{[flag]:true,reviewCache:true})
    const {stats,candidates,batches,path} = result
    assert.equal(stats.visits, visits)
    assert.equal(stats.reviewed, count)
    assert.equal(candidates.length, count)
    assert.equal(batches.length, 4)
    assert.ok(batches.every(row => row.length === count && row.every(Number.isFinite)))
    assert.deepEqual(path,candidates[stats.chosenRank-1])
    assert.equal(stats.changed,stats.chosenRank !== 1)
    if (flag === 'wideReview') {
      assert.deepEqual(candidates.slice(0,3),base.candidates)
      // The additional candidates may consume further draws before the next batch.
      assert.deepEqual(batches[0].slice(0,3),base.batches[0])
    }
  }
})

test('加深版保持三条复核候选，最后三手沿用残局树', async () => {
  const timed = {deeperTree:true, reviewCache:true, detail:false, reviewRounds:'timed', timeMs:400}
  const {stats} = await plan(at(10),timed)
  assert.equal(stats.reviewed,3)
  assert.ok(stats.treeMs > 0 && stats.maxDepth >= 5)
  const end = await plan(at(21), {...timed,timeMs:150})
  assert.equal(end.stats.visits,40)
  assert.ok(end.stats.maxDepth <= 3)
})

test('高级复核开关校验策略、互斥条件及预算', async () => {
  for (const flag of ['reviewCache','wideReview','widerReview','deeperTree'])
    await assert.rejects(plan(at(0),{[flag]:true,policy:false}),/policy/)
  for (const mix of [{wideReview:true,widerReview:true}, {wideReview:true,deeperTree:true},
    {widerReview:true,endgame:true}])
    await assert.rejects(plan(at(0),mix),/one policy experiment/)
  await assert.rejects(plan(at(0),{deeperTree:true}),/timed/)
  await assert.rejects(plan(at(0),{widerReview:true,reviewRounds:10_000_000}))
})
