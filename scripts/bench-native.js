// Paired, serial benchmark of the original v0.6 margin review. No self-play
// results or search budgets depend on the speed measured in this process.
import assert from 'node:assert/strict'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { readFileSync, writeFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { plan, reviewPrefix } from '../web/bot.js'
import { NativeClient } from './native-client.js'

const { values } = parseArgs({ options: { count: {type:'string'}, output: {type:'string'} } })
const positions = JSON.parse(readFileSync(new URL('native-positions.json', import.meta.url)))
const count = Number(values.count ?? positions.length)
assert.ok(Number.isInteger(count) && count >= 1 && count <= positions.length)
for (const {state, turn} of positions) assert.equal(state.turn, turn)

function jsPlan(state, reviewRounds) {
  const batches = []
  let candidates
  const stats = { onRound: b => batches.push(b), onCandidates: c => { candidates = c } }
  const timeMs = reviewRounds === 'timed' ? 1000 : undefined
  const start = performance.now()
  const path = plan(state, 3, { version:6, reviewRounds, timeMs, stats })
  return { path, stats, batches, candidates, ms: performance.now() - start }
}

async function nativePlan(state, reviewRounds) {
  const start = performance.now()
  const out = await native.request({op:'plan', state, reviewRounds, detail:true})
  return {...out, wallMs: performance.now() - start}
}

function compare(a, b, sameBudget) {
  assert.deepEqual(a.candidates, b.candidates)
  for (const key of ['visits', 'nodes', 'rootMoves', 'maxDepth', 'maxOutcomes'])
    assert.equal(a.stats[key], b.stats[key], key)
  const shared = Math.min(a.stats.completed, b.stats.completed)
  assert.ok(shared > 0)
  assert.deepEqual(a.batches.slice(0, shared), b.batches.slice(0, shared))
  if (sameBudget) {
    assert.equal(a.stats.completed, b.stats.completed)
    assert.equal(a.stats.changed, b.stats.changed)
    assert.deepEqual(a.path, b.path)
  }
}

async function pair(state, rounds, jsFirst) {
  let js
  if (jsFirst) js = jsPlan(state, rounds)
  const cpp = await nativePlan(state, rounds)
  if (!jsFirst) js = jsPlan(state, rounds)
  compare(js, cpp, rounds !== 'timed')
  return {js, cpp}
}

function median(xs) {
  const sorted = [...xs].sort((a,b) => a-b)
  return (sorted[Math.floor((xs.length-1)/2)] + sorted[Math.floor(xs.length/2)]) / 2
}
function summary(rows) {
  const sum = key => rows.reduce((n,r) => n + r[key], 0)
  const med = key => median(rows.map(r => r[key]))
  return {
    positions: rows.length, fixedRounds: sum('rounds'),
    jsMs: sum('jsMs'), cppMs: sum('cppMs'), cppWallMs: sum('cppWallMs'),
    speedup: sum('jsMs') / sum('cppMs'), wallSpeedup: sum('jsMs') / sum('cppWallMs'),
    medianSpeedup: median(rows.map(r => r.jsMs / r.cppMs)),
    jsMedianRounds: med('jsRounds'), cppMedianRounds: med('cppRounds'),
    jsTotalRounds: sum('jsRounds'), cppTotalRounds: sum('cppRounds'),
    medianThroughputRatio: median(rows.map(r => r.cppRounds / r.jsRounds)),
    timedSamePath: sum('samePath'), timedSamePrefix: sum('samePrefix'),
  }
}

const native = new NativeClient(process.env.HIMEJI_NATIVE)
const rows = []
try {
  // Four warm-ups outside of the timed samples. Keep the native process alive.
  for (const i of [6, 11, 8, 17]) await pair(positions[i].state, 4, true)
  for (const [i,{seed, first, turn, rounds, state}] of positions.slice(0,count).entries()) {
    const jsFirst = i % 4 === 0 || i % 4 === 3
    const {js, cpp} = await pair(state, rounds, jsFirst)
    assert.equal(js.stats.completed, rounds)
    assert.equal(js.stats.turns, cpp.stats.turns)
    const {js:a, cpp:b} = await pair(state, 'timed', !jsFirst)
    // Reproduce the JS decision after truncating native work at the same round.
    compare(a, await nativePlan(state, a.stats.completed), true)
    const row = {
      seed, first, turn, rounds, jsFirst,
      jsMs: js.ms, cppMs: cpp.ms, cppWallMs: cpp.wallMs,
      jsTimedMs: a.ms, cppTimedMs: b.ms, cppTimedWallMs: b.wallMs,
      jsRounds: a.stats.completed, cppRounds: b.stats.completed,
      samePath: isDeepStrictEqual(a.path, b.path),
      samePrefix: reviewPrefix(state, a.path) === reviewPrefix(state, b.path),
      jsRank: a.candidates.findIndex(p => isDeepStrictEqual(p, a.path)),
      cppRank: b.candidates.findIndex(p => isDeepStrictEqual(p, b.path)),
    }
    rows.push(row)
    console.log(i+1, 'seed', seed, 'turn', turn, 'fixed', rounds, (js.ms/cpp.ms).toFixed(2)+'x',
      '1s JS', row.jsRounds, 'C++', row.cppRounds)
  }
} finally {
  await native.close()
}
const report = { node: process.version, cpu: cpus()[0]?.model, platform: process.platform, arch: process.arch,
  summary: summary(rows), rows }
if (values.output) writeFileSync(values.output, JSON.stringify(report, null, 2) + '\n')
console.log(report.summary)
