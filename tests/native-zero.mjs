import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NativeClient } from '../scripts/native-client.js'
import { choices, create, play, publicState, result, score } from '../web/engine.js'
import { revealed } from '../web/bot.js'

// A uniform policy and a constant, positive value make single-visit signs
// and tie outcomes observable independently of the current training model.
const dir = mkdtempSync(join(tmpdir(),'himeji-zero-'))
const file = join(dir,'constant.bin')
const size = n => n*64 + 64 + 64*32 + 32 + 32 + 1
const weights = Buffer.alloc((size(208)+size(104))*4)
weights.writeFloatLE(0.25,weights.length-4)
writeFileSync(file,weights)
function client(path) {
  const prior = process.env.HIMEJI_ZERO_WEIGHTS
  try {
    process.env.HIMEJI_ZERO_WEIGHTS = path
    return new NativeClient(process.env.HIMEJI_NATIVE)
  } finally {
    if (prior === undefined) delete process.env.HIMEJI_ZERO_WEIGHTS
    else process.env.HIMEJI_ZERO_WEIGHTS = prior
  }
}
const fixed = client(file), warm = client('')
after(async () => {
  try { await Promise.all([fixed.close(),warm.close()]) }
  finally { rmSync(dir,{recursive:true,force:true}) }
})

const swap = s => ({...s,p:1-s.p,first:1-s.first,ps:[...s.ps].reverse()})
const margin = (s,p) => score(s.ps[p]).total-score(s.ps[1-p]).total
const close = (actual,expected) => assert.ok(Math.abs(actual-expected)<1e-10,actual+' vs '+expected)
async function plan(state, simulations=8, options={}, engine=fixed) {
  const {ms,...r} = await engine.request({op:'zeroPlan',state,simulations,detail:true,seed:131,...options})
  const {stats,candidates,visits,priors,q,v,x} = r
  const n = candidates.length
  assert.equal(r.learned,engine===fixed)
  assert.equal(stats.completed,0)
  assert.equal(stats.nodes,stats.valueCalls)
  assert.ok(stats.policyCalls>=n && n>0)
  assert.equal(n,stats.rootMoves)
  for (const a of [visits,priors,q,x]) assert.equal(a.length,n)
  assert.equal(new Set(candidates.map(p=>p.join(' '))).size,n)
  assert.ok(visits.every(k=>Number.isInteger(k) && k>=0))
  assert.equal(visits.reduce((a,b)=>a+b),stats.visits)
  assert.equal(stats.visits,n===1?0:simulations)
  assert.ok(priors.every(p=>p>=0 && p<=1))
  close(priors.reduce((a,b)=>a+b),1)
  assert.ok([r.prediction,...q].every(y=>Math.abs(y)<=1))
  assert.ok(v.length===104 && v.every(Number.isInteger))
  assert.equal(v[96],margin(state,state.p))
  assert.equal(v[97],state.turn)
  for (const a of x) {
    assert.ok(a.length===208 && a.every(Number.isInteger))
    assert.deepEqual(a.slice(0,104),v)
  }
  const pick = candidates.findIndex(p=>p.join(' ')===r.path.join(' '))
  assert.ok(pick>=0 && r.path.length)
  if (!options.noise) assert.equal(visits[pick],Math.max(...visits))
  else if (n>1) assert.ok(visits[pick]>0)
  return r
}

// Neither a prefix nor a complete turn may use information revealed during
// that plan. The only allowed suffix after a reveal is an unconditional end.
function replay(s,path) {
  const opening = s.phase==='start'
  if (opening) assert.equal(path.length,1)
  let draw = false
  for (const [i,id] of path.entries()) {
    const before = s
    s = play(s,id)
    if (revealed(before,s)) {
      draw = true
      if (i+1<path.length) assert.deepEqual(path.slice(i+1),['end'])
    }
    if (id==='end') assert.equal(i,path.length-1)
  }
  if (!opening && path.at(-1)!=='end') assert.ok(draw)
  return s
}

test('Zero 起牌也走搜索，噪声可复现，目标访问量与未扰动先验分开返回', async () => {
  const s = create({seed:72})
  const base = await plan(s,12)
  assert.deepEqual(base.candidates,choices(s).map(m=>[m.id]))
  assert.deepEqual(base,await plan(s,12))
  const noisy = await plan(s,12,{noise:true})
  assert.deepEqual(noisy,await plan(s,12,{noise:true}))
  assert.deepEqual(noisy.priors,base.priors)
  assert.deepEqual(noisy.x,base.x)
  const picks = new Set()
  for (let seed=1; seed<=12; seed++) {
    const r = await plan(s,1,{noise:true,seed})
    assert.deepEqual(r.priors,base.priors)
    picks.add(r.visits.indexOf(1))
  }
  assert.ok(picks.size>1)
  await assert.rejects(plan(s,0))
  await assert.rejects(plan(s,1,{timeMs:10}))
})

function pending(turn,kind) {
  const s = create({seed:31,first:0})
  Object.assign(s,{turn,phase:'action',spot:0,starts:[],queue:[{kind,n:1}]})
  s.p = (turn+Number(turn>=12))%2
  s.spots[0].push('coral')
  if (kind==='up') {
    s.ps[s.p].cards = ['C900','C902']
    s.decks = s.decks.map(deck=>deck.filter(id=>!s.ps[s.p].cards.includes(id)))
    s.ps[1-s.p].points = 2
  }
  return s
}

test('Zero 回传只在行动方改变时取反，选牌和半场连续行动保留本方视角', async () => {
  const start = create()
  const second = play(start,choices(start)[0].id)
  for (const state of [start,second,pending(10,'up'),pending(11,'up')]) {
    const r = await plan(state,1)
    assert.deepEqual(r,await plan(swap(state),1))
    const after = replay(state,r.path)
    const same = state===second || state.turn===11
    assert.equal(after.p===state.p,same)
    close(r.prediction,Math.tanh(.25))
    close(r.q[r.visits.indexOf(1)],(same?1:-1)*r.prediction)
  }
})

test('Zero 末手按真实裁决回传胜、平、负，不以估值替代终局', async () => {
  const s = pending(23,'up')
  const r = await plan(s,64)
  assert.deepEqual(r,await plan(swap(s),64))
  assert.equal(r.stats.terminals,r.stats.visits)
  assert.equal(r.stats.nodes,1)
  assert.ok(r.visits.every(n=>n>0))
  const expected = r.candidates.map(path=>{
    const end = replay(s,path)
    assert.equal(end.phase,'done')
    const {winner} = result(end)
    return winner<0?0:winner===s.p?1:-1
  })
  assert.deepEqual([...expected].sort(),[-1,0,1])
  assert.deepEqual(r.q,expected)
  assert.equal(result(replay(s,r.path)).winner,s.p)
  const forced = await plan(play(s,'skip'))
  assert.deepEqual(forced.path,['end'])
  assert.deepEqual(forced.visits,[0])
})

test('Zero 抽牌前不读暗牌，候选在首次揭牌处截断，可续算同一手', async () => {
  const s = pending(4,'free')
  const a = await plan(s,12,{noise:true},warm)
  assert.deepEqual(a,await plan(publicState(s),12,{noise:true},warm))
  const buy = a.candidates.find(p=>p[0].startsWith('buy:'))
  assert.ok(buy)
  const after = replay(s,buy)
  assert.equal(after.p,s.p)
  assert.equal(after.turn,s.turn)
  assert.ok(revealed(s,after))
  const next = await plan(publicState(after),4,{},warm)
  replay(after,next.path)
})

test('Zero 双方从选牌到终局逐次接受 JS 裁判校验，包含第 12 手连续行动', async () => {
  let s = create({seed:193,first:1}), calls=0, openings=0, consecutive=0
  while (s.phase!=='done') {
    assert.ok(++calls<150)
    const r = await plan(publicState(s),3,{seed:calls,noise:true},warm)
    if (s.phase==='start') openings++
    const next = replay(s,r.path)
    if (next.turn>s.turn && next.turn<24 && next.p===s.p) {
      assert.equal(next.turn,12)
      consecutive++
    }
    s = next
  }
  assert.equal(openings,2)
  assert.equal(consecutive,1)
  assert.equal(s.turn,24)
})
