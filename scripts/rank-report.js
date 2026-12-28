// Position labels never enter a search. Validation scores are computed only
// for the single candidate selected from the development openings.
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { readRows, splitFor, stream } from './rank-ai.js'
import { methods } from './rank-search.js'

const sum = xs => xs.reduce((a,b) => a+b, 0)
const mean = xs => sum(xs) / xs.length
const median = xs => {
  const a = [...xs].sort((x,y) => x-y)
  return (a[Math.floor((a.length-1)/2)] + a[Math.floor(a.length/2)]) / 2
}
const best = xs => xs.indexOf(Math.max(...xs))
const credit = x => Math.abs(x) < 1e-9 ? 0.5 : +(x > 0)
const id = r => r.index * 2 + r.half

export function measure(row, timed, method) {
  const { groups, actions, turn, ref } = row
  const source = method === 'archive' ? row : timed.results[method === 'average' ? 'short' : method]
  const batches = method === 'average' ? source.averages : source.batches
  const n = batches.length
  const totals = groups.map((_,i) => sum(batches.map(b => b[i])))
  const ranks = actions.map((_,k) => Math.max(...totals.filter((_,i) => groups[i] === k)))
  const raw = best(totals)
  const gated = totals[raw]-totals[0] > (23-turn)*Math.sqrt(n) ? raw : 0
  if (source.chosen !== undefined) assert.equal(gated,source.chosen)
  const truth = actions.map((_,i) => mean(ref.samples.map(s => s[i][1])))
  let correct = 0, pairs = 0, ordered = 0, distinct = 0
  for (let i = 0; i < actions.length; i++) for (let j = 0; j < i; j++) {
    const delta = ranks[i]-ranks[j]
    for (const s of ref.samples) {
      const outcome = s[i][1] - s[j][1]
      if (Math.abs(outcome) !== 1) continue
      pairs++
      correct += credit(delta * outcome)
    }
    if (truth[i] !== truth[j]) {
      distinct++
      ordered += credit(delta * (truth[i]-truth[j]))
    }
  }
  return { correct, pairs, ordered, distinct, top:truth[groups[raw]], gated:truth[groups[gated]],
    action:groups[gated], raw:groups[raw], n, ms:source.timing?.ms ?? source.ms }
}

function summary(rows) {
  const total = k => sum(rows.map(r => r[k]))
  return { correct:total('correct'), pairs:total('pairs'), accuracy:100*total('correct')/total('pairs'),
    ordered:total('ordered'), distinct:total('distinct'), agreement:100*total('ordered')/total('distinct'),
    top:100*total('top')/rows.length, gated:100*total('gated')/rows.length,
    changes:rows.filter(r => r.action !== 0).length, rounds:median(rows.map(r=>r.n)),
    zero:rows.filter(r => !r.n).length, ms:total('ms')/rows.length, maxMs:Math.max(...rows.map(r=>r.ms)) }
}

// Resample pairs of methods together, keeping both phases and all hidden
// worlds for each sampled opening. Do not bootstrap individual rollouts.
function compare(a, b, clusterSize) {
  const opening = []
  let flips = 0, rawFlips = 0
  for (let i = 0; i < a.length; i += clusterSize) {
    const row = [0,0,0,0,0,0]
    for (let j = i; j < i+clusterSize; j++) {
      row[0] += a[j].correct-b[j].correct
      row[1] += a[j].pairs
      row[2] += a[j].ordered-b[j].ordered
      row[3] += a[j].distinct
      row[4] += a[j].top-b[j].top
      row[5] += a[j].gated-b[j].gated
      flips += a[j].action !== b[j].action
      rawFlips += a[j].raw !== b[j].raw
    }
    opening.push(row)
  }
  const random = stream(95274), draws = [[],[],[],[]]
  for (let i=0; i<10000; i++) {
    const t = [0,0,0,0,0,0]
    for (let j=0; j<opening.length; j++) {
      const row = opening[Math.floor(random()*opening.length)]
      for (let k=0;k<t.length;k++) t[k]+=row[k]
    }
    if (t[1]) draws[0].push(100*t[0]/t[1])
    if (t[3]) draws[1].push(100*t[2]/t[3])
    draws[2].push(100*t[4]/a.length)
    draws[3].push(100*t[5]/a.length)
  }
  const sa=summary(a), sb=summary(b), result={ flips, rawFlips }
  for (const [i,key] of ['accuracy','agreement','top','gated'].entries()) {
    const d=draws[i].sort((x,y)=>x-y)
    result[key]=[sa[key]-sb[key],d[Math.floor(d.length*.025)],d[Math.floor(d.length*.975)]]
  }
  return result
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [dir,set] = process.argv.slice(2)
  assert.ok(dir && ['dev','test'].includes(set), 'node scripts/rank-report.js directory dev|test')
  const dev = set === 'dev'
  const trials = [...methods.slice(1),'average']
  const reference = readRows(dir+'/reference.jsonl')
  const selection = dev ? null : JSON.parse(readFileSync(dir+'/selection.json','utf8'))
  if (selection) assert.equal(selection.positions,reference.filter(r => splitFor(r.index) === 'dev').length)
  let pick = selection?.method
  assert.ok(dev || trials.includes(pick))
  const names = ['archive','original',...(dev ? trials : [pick])]
  const positions = reference.filter(r => splitFor(r.index) === set).sort((a,b)=>id(a)-id(b))
  const timed = new Map(readRows(dir+'/'+set+'.jsonl').map(t => [id(t),t]))
  assert.ok(positions.length > 0 && positions.length === timed.size)
  assert.equal(new Set(positions.map(r=>r.seed)).size * 2,positions.length)
  const rows=positions.map((r,i) => {
    const t=timed.get(id(r))
    assert.equal(r.half,i%2)
    assert.equal(r.seed,positions[i-i%2].seed)
    assert.ok(t && t.seed===r.seed && t.turn===r.turn && t.split===set)
    return Object.fromEntries(names.map(name=>[name,measure(r,t,name)]))
  })
  const report = {set,positions:rows.length}
  for (const [phase,half] of [['all',-1],['early',0],['late',1]]) {
    const subset = rows.filter((_,i) => half < 0 || i%2 === half)
    const byName = Object.fromEntries(names.map(k=>[k,subset.map(r=>r[k])]))
    const scores = Object.fromEntries(names.map(k=>[k,summary(byName[k])]))
    if (dev && phase==='all') {
      pick=trials.reduce((a,b)=>scores[a].accuracy>=scores[b].accuracy ? a : b)
      writeFileSync(dir+'/selection.json',JSON.stringify({method:pick,criterion:'dev accuracy',positions:rows.length})+'\n')
    }
    report[phase] = {scores}
    for (const key of ['original','archive'])
      report[phase][key]=compare(byName[pick],byName[key],half < 0 ? 2 : 1)
    console.log(phase,'  correct/pairs   accuracy%  agreement%  top%  gated%  rounds   ms')
    for (const [k,v] of Object.entries(scores))
      console.log(k.padEnd(10),v.correct+'/'+v.pairs,...[v.accuracy,v.agreement,v.top,v.gated,v.rounds,v.ms].map(x=>x.toFixed(2)))
    console.log(pick,'vs original, percentage points',report[phase].original.accuracy.map(x=>x.toFixed(2)))
  }
  writeFileSync(dir+'/'+set+'-report.json',JSON.stringify({...report,pick},null,2)+'\n')
}
