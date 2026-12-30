// Replay the two challengers against the frozen rules, without running search again.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [dir, flag, ...extra] = process.argv.slice(2)
const live = flag === '--live'
if (!dir || (flag && !live) || extra.length)
  throw Error('用法 node scripts/verify-duel.mjs run-ai-118001 [--live]')
const path = name => resolve(dir, name)
const read = name => live && !existsSync(path(name)) ? '' : readFileSync(path(name), 'utf8')
const parts = ['即时分', '旗帜', '武士刀', '头盔', '折纸鹤', '货币', '资源', '金扇']
const manifest = JSON.parse(read('manifest.json'))
const { start, count, tables, versions } = manifest
const conditions = { start, count, timeMs: 3000, tables }
const expert = { version: 6, timeMs: 3000, reviewRounds: 'timed', policy: true, finalReply: true }
const snapshot = read('match.js').trim()
const board = snapshot ? JSON.parse(snapshot.match(/^window\.updateBoard\((.*)\);?$/s)?.[1]) : conditions
for (const [key, value] of Object.entries(conditions)) assert.equal(board[key], value, key)
if (board.promo !== undefined) assert.equal(board.promo, false)
if (!live) {
  assert.ok(board.done && !board.error, board.error || '对战尚未结束，可加 --live 查看进度')
  assert.ok(board.live.every(g => g == null))
}
assert.equal(manifest.promo, false)
assert.deepEqual(versions, versions[0] === 'v1.1' ? ['v1.1','v1.2'] : ['v1.3','v1.4'])
if (board.versions) assert.deepEqual(board.versions, versions)
assert.deepEqual(manifest.expert, expert)
for (const [name, digest] of Object.entries(manifest.hashes))
  assert.equal(createHash('sha256').update(readFileSync(path(name))).digest('hex'), digest, name)

const rows = read('results.jsonl').split('\n')
// The runner appends a full record and newline before publishing its snapshot.
const games = []
for (const [i, row] of rows.entries()) {
  if (!row.trim()) continue
  try {
    games.push(JSON.parse(row))
  } catch (err) {
    if (!live || i !== rows.length - 1) throw err
  }
}
const engine = await import(pathToFileURL(path('baseline/engine.js')))
const { gameDifficulties } = await import(pathToFileURL(path('baseline/bot.js')))
const baseline = gameDifficulties[3].search
assert.deepEqual(baseline, expert)

function verify(g) {
  assert.ok(versions.includes(g.version))
  assert.ok(Number.isInteger(g.table) && g.table >= 0 && g.table < board.tables)
  assert.ok(Number.isInteger(g.index) && g.index >= 0 && g.index < board.count * 2)
  assert.equal(g.seed, board.start + Math.floor(g.index / 2))
  assert.equal(g.first, g.index % 2)
  assert.equal(g.turn, 24)
  assert.equal(g.history.length, 25)
  let s = engine.create({ seed: g.seed, first: g.first, promo: false })
  const scores = () => s.ps.map(p => engine.score(p).total)
  assert.deepEqual(g.history[0], scores())
  let call = 0, needPlan = true
  for (const [i, id] of g.seq.entries()) {
    const t = g.timing[call]
    if (needPlan) assert.equal(t?.offset, i, '缺少回合开始或选牌规划')
    if (t?.offset === i) {
      assert.deepEqual([t.who, t.turn, t.opening], [s.p, s.turn, s.phase === 'start'])
      assert.equal(t.timeMs, board.timeMs)
      assert.ok(Number.isFinite(t.ms) && t.ms >= 0)
      assert.equal(t.equivalentSkipped !== undefined, g.version === 'v1.1' && t.who === 0)
      assert.equal(!!t.finalThree, !!t.nodes && g.version === 'v1.2' && t.who === 0 && t.turn === 21)
      assert.equal(!!t.replyCounts, !!t.nodes && t.turn === 22)
      const early = !!t.nodes && t.who === 0 && t.turn < 21
      assert.equal(!!t.linked, early && g.version === 'v1.3')
      assert.equal(!!t.iterative, early && g.version === 'v1.4')
      if (t.linked) {
        assert.equal(t.completed, t.linked.batches + t.linked.screenRounds)
        if (t.linked.batches) {
          const order = t.turn === 10 ? [0,1,1,0] : t.turn === 11 ? [0,0] : [0,1,0]
          assert.deepEqual(t.linked.seats, order)
        }
        if (t.linked.changed) assert.ok(t.linked.batches >= 3)
      }
      if (t.iterative) {
        const { layers, totalVisits } = t.iterative
        for (const [j, layer] of layers.entries()) {
          assert.equal(layer.visits, 13 * (j+1))
          assert.equal(layer.depth, Math.min(24 - t.turn, 3 + 2*j))
        }
        assert.ok(totalVisits >= layers.reduce((a, l) => a + l.visits, 0))
        if (layers.length) assert.equal(t.visits, layers.at(-1).visits)
      }
      if (t.finalThree) {
        assert.equal(g.first, 0)
        assert.ok(t.finalThree.length >= 2 && t.finalThree.length <= 3)
        const [top, ...others] = t.finalThree
        assert.equal(t.changed, others.some(x => x.winRate > top.winRate ||
          (x.winRate === top.winRate && x.meanMargin > top.meanMargin)))
      }
      if (t.remoteSwap) assert.deepEqual([g.version, t.who], ['v1.1', 0])
      if (t.nodes) {
        const visits = t.iterative?.layers.at(-1)?.visits || (t.turn >= 21 ? 40 : 13)
        assert.ok(t.visits <= visits)
        if (t.visits < visits) assert.ok(!t.completed && t.ms >= board.timeMs - 0.01)
        if (!t.completed) assert.ok(!t.changed && t.ms >= board.timeMs - 0.01)
      }
      call++
    }
    const before = s
    s = engine.play(s, id)
    needPlan = before.phase === 'start' || s.turn !== before.turn
    if (s.turn !== before.turn) assert.deepEqual(g.history[s.turn], scores())
  }
  assert.equal(call, g.timing.length)
  assert.equal(s.phase, 'done')
  assert.equal(s.turn, 24)
  assert.deepEqual(g.points, scores())
  assert.deepEqual(g.parts, s.ps.map(p => engine.score(p).parts))
  assert.deepEqual({ winner: g.winner, by: g.by }, engine.result(s))
}

const byGame = new Map()
for (const g of games) {
  const key = `${g.version}/${g.index}`
  assert.ok(!byGame.has(key), '重复对局 ' + key)
  try {
    verify(g)
  } catch (err) {
    throw Error(`核验失败 ${key} 种子 ${g.seed}`, { cause: err })
  }
  const { timing, seq, ...record } = g
  byGame.set(key, record)
}
if (!live) {
  assert.equal(games.length, board.count * 2 * versions.length)
  for (const record of board.finished) {
    const key = `${record.version}/${record.index}`
    assert.deepEqual(record, byGame.get(key))
    byGame.delete(key)
  }
  assert.equal(byGame.size, 0)
}

const sum = (xs, f) => xs.reduce((total, x) => total + f(x), 0)
const round = x => +x.toFixed(4)
const gap = g => g.points[0] - g.points[1]
const calls = (g, who) => g.timing.filter(t => t.who === who && !t.opening)
const ms = t => t.ms
function describe(xs) {
  const count = xs.length
  const wins = xs.filter(g => g.winner === 0).length
  const losses = xs.filter(g => g.winner === 1).length
  const avg = f => count ? round(sum(xs, f) / count) : null
  return {
    count, wins, draws: count - wins - losses, losses, winRatePct: count ? round(100 * wins / count) : null,
    candidateScore: avg(g => g.points[0]), baselineScore: avg(g => g.points[1]), avgMargin: avg(gap),
  }
}

// One sample unit is an opening and both seat assignments. In-progress singletons
// contribute to the live score but never to paired estimates.
function bootstrap(pairs) {
  if (pairs.length < 2) return null
  const samples = 50000, rates = [], margins = []
  const clusters = pairs.map(pair => ({ wins: describe(pair).wins, margin: sum(pair, gap) }))
  let seed = board.start
  for (let i = 0; i < samples; i++) {
    let wins = 0, margin = 0
    for (let j = 0; j < clusters.length; j++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
      const pair = clusters[Math.floor(seed / 2 ** 32 * clusters.length)]
      wins += pair.wins
      margin += pair.margin
    }
    rates.push(100 * wins / (2 * pairs.length))
    margins.push(margin / (2 * pairs.length))
  }
  function bounds(xs) {
    xs.sort((a, b) => a - b)
    return [round(xs[Math.floor(samples * .025)]), round(xs[Math.ceil(samples * .975) - 1])]
  }
  return { samples, winRatePct: bounds(rates), avgMargin: bounds(margins) }
}

function summarize(xs) {
  const pairs = xs.filter(g => !g.first).map(g => xs.filter(x => x.seed === g.seed)).filter(p => p.length === 2)
  const pairedOutcomes = {}
  for (const pair of pairs) {
    const { wins, draws, losses } = describe(pair)
    const outcome = [wins, draws, losses].join('/')
    pairedOutcomes[outcome] = (pairedOutcomes[outcome] || 0) + 1
  }
  const search = [0, 1].map(who => {
    const plans = xs.flatMap(g => calls(g, who))
    const totalMs = sum(plans, ms)
    const hands = xs.flatMap(g => {
      const turns = new Map()
      for (const t of calls(g, who)) turns.set(t.turn, (turns.get(t.turn) || 0) + t.ms)
      assert.equal(turns.size, 12)
      return [...turns.values()]
    }).sort((a, b) => a - b)
    return {
      side: who ? 'baseline' : 'candidate', plans: plans.length, replans: plans.length - 12 * xs.length,
      treeSearches: plans.filter(t => t.nodes).length, changes: plans.filter(t => t.changed).length,
      remoteSwaps: plans.filter(t => t.remoteSwap).length,
      equivalentSkipped: sum(plans, t => t.equivalentSkipped || 0),
      gamesWithRemoteSwap: xs.filter(g => calls(g, who).some(t => t.remoteSwap)).length,
      gamesWithEquivalent: xs.filter(g => calls(g, who).some(t => t.equivalentSkipped)).length,
      gamesWithFinalThree: xs.filter(g => calls(g, who).some(t => t.finalThree)).length,
      finalThreeReviews: plans.filter(t => t.finalThree).length,
      finalThreeChanges: plans.filter(t => t.finalThree && t.changed).length,
      finalThreeChangesByWinRate: plans.filter(t => t.finalThree?.some(x => x.winRate > t.finalThree[0].winRate)).length,
      linkedReviews: plans.filter(t => t.linked).length,
      linkedComparisons: plans.filter(t => t.linked?.batches >= 3).length,
      linkedChanges: plans.filter(t => t.linked?.changed).length,
      linkedBatches: sum(plans, t => t.linked?.batches || 0),
      iterativeSearches: plans.filter(t => t.iterative).length,
      deeperSearches: plans.filter(t => t.iterative?.layers.length >= 2).length,
      iterativeSwitches: plans.filter(t => t.iterative?.switches).length,
      deepestLayer: Math.max(0, ...plans.map(t => t.iterative?.layers.at(-1)?.depth || 0)),
      noBatches: plans.filter(t => t.nodes && !t.completed).length,
      finalReplyReviews: plans.filter(t => t.replyCounts).length, totalMs: round(totalMs),
      meanTurnMs: xs.length ? round(totalMs / (12 * xs.length)) : null,
      p95TurnMs: hands.length ? round(hands[Math.ceil(.95 * hands.length) - 1]) : null,
      maxPlanMs: plans.length ? Math.max(...plans.map(ms)) : null,
      openingMs: round(sum(xs, g => sum(g.timing.filter(t => t.who === who && t.opening), ms))),
    }
  })
  return {
    games: describe(xs), first: describe(xs.filter(g => !g.first)), second: describe(xs.filter(g => g.first)),
    pairs: pairs.length, paired: describe(pairs.flat()), pairedOutcomes, pairedBootstrap95: bootstrap(pairs),
    actions: sum(xs, g => g.seq.length), tieBreaks: xs.filter(g => !gap(g) && g.winner >= 0).length, search,
  }
}

games.sort((a, b) => a.version.localeCompare(b.version) || a.index - b.index)
const summary = {
  conditions: { ...conditions, promo: false, baseline, parts },
  elapsedSec: board.since ? Math.round((board.updated - board.since) / 1000) : 0,
  versions: Object.fromEntries(versions.map(v => [v, summarize(games.filter(g => g.version === v))])),
}
if (board.error) summary.error = board.error
if (!live) {
  const header = ['版本', '局号', '桌号', '种子', '先手', '实验方得分', '高级得分', '实验方分差', '实验方结果', '判定依据',
    ...['实验方', '高级'].flatMap(side => parts.map(name => side + name)),
    '实验方规划次数', '高级规划次数', '实验方规划毫秒', '高级规划毫秒', '实验方选牌毫秒', '高级选牌毫秒']
  const lines = [header.join(',')]
  for (const g of games) {
    const plans = [0, 1].map(who => calls(g, who))
    lines.push([g.version, g.index + 1, g.table + 1, g.seed, g.first ? '高级' : g.version, ...g.points,
      gap(g), g.winner < 0 ? '平' : g.winner ? '负' : '胜', g.by, ...g.parts.flat(),
      ...plans.map(p => p.length), ...plans.map(p => round(sum(p, ms))),
      ...[0, 1].map(who => g.timing.find(t => t.opening && t.who === who).ms)].join(','))
  }
  writeFileSync(path('scores.csv'), '\ufeff' + lines.join('\r\n') + '\r\n')
  writeFileSync(path('summary.json'), JSON.stringify(summary, null, 2) + '\n')
}
console.log(JSON.stringify(summary, null, 2))
