import { test } from 'node:test'
import assert from 'node:assert/strict'
import { choices, create, play, publicState } from '../web/engine.js'
import { plan, revealed } from '../web/bot.js'
import { deal, prefix, reference, splitFor, stream } from '../scripts/rank-ai.js'
import { methods, rankSearch } from '../scripts/rank-search.js'
import { measure } from '../scripts/rank-report.js'

function position(turn, promo = false) {
  let s = create({seed:18, first:0, promo})
  while (s.phase === 'start') s=play(s,choices(s)[0].id)
  while (s.turn < turn) s=plan(s,2).reduce(play,s)
  return { ...s, log:[] }
}

test('离线评测只用公开库存生成牌序，牌堆与商品种类、数量不变', () => {
  for (const promo of [false,true]) {
    const s=position(9,promo)
    const v=publicState(s)
    const d=deal(v,stream(123))
    assert.deepEqual(publicState(d),v)
    assert.deepEqual(d,deal(s,stream(123)))
    assert.notDeepEqual(d,deal(v,stream(456)))
    assert.deepEqual(d.decks.flat().sort(),s.decks.flat().sort())
    assert.deepEqual(d.goods.map(x=>[...x].sort()),s.goods.map(x=>[...x].sort()))
    assert.deepEqual([...d.supply].sort(),[...s.supply].sort())
    assert.deepEqual(publicState(s),v)
  }
})

test('公开候选截断点与实际翻牌重算一致，续局不向策略泄露牌序', () => {
  const s=position(20,true)
  let paths
  plan(s,3,{version:6,stats:{onCandidates:ps=>{paths=ps}}})
  const actions=paths.map(p=>prefix(publicState(s),p))
  for(const [i,p] of paths.entries()){
    let z=s, seq=[]
    for (const [k,id] of p.entries()){
      const prev=z
      z=play(z,id)
      seq.push(id)
      if(k+2<p.length && revealed(prev,z))break
    }
    assert.deepEqual(actions[i],seq)
  }
  let calls=0
  const policy=v=>{
    assert.deepEqual(v,publicState(v))
    assert.deepEqual(v.log,[])
    calls++
    return plan(v,2)
  }
  const a=reference(s,actions,55,2,policy)
  assert.ok(calls>0)
  const b=reference(publicState(s),[...actions].reverse(),55,2,policy)
  assert.deepEqual(a.samples,b.samples.map(xs=>xs.reverse()))
})

test('同一公开局面各实验使用相同原版候选，固定轮数可复现', () => {
  const s=position(19,true)
  const v=publicState(s)
  const baseline=rankSearch(v,'original',{rounds:2})
  assert.deepEqual(baseline.paths[baseline.chosen],plan(s,3,{version:6,reviewRounds:2}))
  for (const mode of methods) {
    const a=rankSearch(s,mode,{rounds:2})
    const b=rankSearch(v,mode,{rounds:2})
    assert.deepEqual(a.paths,baseline.paths)
    assert.deepEqual(a.batches,b.batches)
    assert.equal(a.batches.length,2)
    assert.ok(a.batches.flat().every(Number.isFinite))
    if (mode==='short')assert.deepEqual(a.averages,b.averages)
  }
})

test('排序按不同操作序列配对，预测同分计半，平局不混入一胜一负', () => {
  const row={actions:[['a'],['b']],groups:[0,1,1],turn:10,
    ref:{samples:[[[3,1],[-1,0]],[[-1,0],[5,1]],[[0,0.5],[1,1]],[[1,1],[3,1]]]}}
  const tied=measure({...row,batches:[[4,2,4]]},null,'archive')
  assert.equal(tied.pairs,2)
  assert.equal(tied.correct,1)
  assert.equal(tied.ordered,0.5)
  const diff=measure({...row,batches:[[4,2,6]]},null,'archive')
  assert.equal(diff.raw,1)
  assert.equal(diff.action,0)
  assert.equal(diff.ordered,1)
  assert.equal(diff.top,0.75)
  assert.equal(diff.gated,0.625)
  assert.equal(splitFor(10),'dev')
  assert.equal(splitFor(20),'test')
})
