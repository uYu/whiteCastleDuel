import { create, play, result, score } from '../web/engine.js'
import { plan, revealed, searchVersions, reviewVariants } from '../web/bot.js'
import { plan as baseline } from './baseline-bot.js'
import { basename, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Default opponent is the pre-MCTS bot with its original per-turn plan cache.
// --beam isolates the effect of UCT with identical evaluation and root width.
const args = process.argv.slice(2)
const [count = 50, start = 101] = args.filter((x) => !x.startsWith('--')).map(Number)
const promo = args.includes('--promo')
const beam = args.includes('--beam')
const self = args.includes('--self')
const jsonl = args.includes('--jsonl')
const winRate = args.includes('--sigmoid') ? 'sigmoid' : args.includes('--win-rate')
const distinctReview = args.includes('--v08')
const variants = args.filter(x => x.startsWith('--variant='))
const reviewVariant = variants[0]?.slice('--variant='.length)
const references = args.filter((x) => x.startsWith('--against='))
const reference = references[0]?.slice('--against='.length)
const flags = args.filter(x => /^--(version|vs|simulations|timeMs|review|wideReplies)=\d+$/.test(x) ||
  x === '--review=timed' || x === '--wideReplies=adaptive')
const options = Object.fromEntries(flags.map(x => {
  const [key, n] = x.slice(2).split('=')
  return [key, n === 'timed' || n === 'adaptive' ? n : Number(n)]
}))
const {version = 3, vs, simulations, timeMs, review: reviewRounds, wideReplies = 0} = options
if (
  !Number.isSafeInteger(count) ||
  count < 1 ||
  !Number.isSafeInteger(start) ||
  !Number.isSafeInteger(start + count) ||
  Number(self) + Number(beam) + references.length + Number(vs !== undefined) > 1 ||
  flags.length !== Object.keys(options).length ||
  !searchVersions[version] || (vs !== undefined && !searchVersions[vs]) ||
  (simulations !== undefined && (!Number.isSafeInteger(simulations) || simulations < 1)) ||
  (timeMs !== undefined && (!Number.isSafeInteger(timeMs) || timeMs < 1)) ||
  ((wideReplies !== 'adaptive' && wideReplies > 23) || (wideReplies && !reviewRounds)) ||
  (winRate && !reviewRounds) || (winRate === 'sigmoid' && args.includes('--win-rate')) ||
  (distinctReview && (!reviewRounds || winRate || wideReplies)) ||
  (variants.length && (variants.length > 1 || !Object.hasOwn(reviewVariants, reviewVariant) ||
    !reviewRounds || winRate || wideReplies || distinctReview)) ||
  (reviewRounds !== undefined && (version !== 6 || simulations !== undefined ||
    (reviewRounds === 'timed' ? !timeMs : !Number.isSafeInteger(reviewRounds) || reviewRounds < 1))) ||
  reference === '' ||
  args.some((x) => x.startsWith('--') && !['--promo', '--beam', '--self', '--jsonl', '--win-rate', '--sigmoid', '--v08', ...variants, ...flags, ...references].includes(x))
)
  throw Error('用法 npm run bench:ai -- [种子数量] [起始种子] [--version=3] [--simulations=64] [--timeMs=300] [--review=10 或 --review=timed，限 v0.6 默认模拟次数] [--win-rate、--sigmoid、--v08 或 --variant=refine|paired|puct] [--wideReplies=2 或 --wideReplies=adaptive] [--promo] [--jsonl] [--beam 或 --self 或 --vs=3 或 --against=本地模块]')

// Use the frozen opponent's own planning and cache policy on both seats.
const opponent = reference ? await import(pathToFileURL(resolve(reference))) : null
if (opponent && (typeof opponent.plan !== 'function' || typeof opponent.revealed !== 'function'))
  throw Error('对照模块需要导出 plan 和 revealed')
const legacy = !beam && !self && !opponent && vs === undefined
const policies = [plan, opponent?.plan ?? (legacy ? baseline : plan)]
const replan = [revealed, legacy ? null : (opponent?.revealed ?? revealed)]
// Increase only the challenger's time. In self-play both seats use the same policy.
const challenger = {version, simulations, timeMs, reviewRounds, wideReplies, winRate, distinctReview, reviewVariant}
const rivalBudget = opponent || legacy ? {} : {version: vs ?? version, simulations: beam ? 0 : simulations}
const budgets = [challenger, self ? challenger : rivalBudget]

const scores = [[], []],
  times = [[], []],
  wins = [0, 0],
  firstWins = [0, 0]
const labels = ['局中', '旗帜', '武士刀', '甲胄', '折纸', '钱印', '资源', '金扇', '晋升步数']
const parts = [labels.map(() => 0), labels.map(() => 0)]
const games = count * (self ? 1 : 2)
const pairedWins = []
for (let seed = start; seed < start + count; seed++) {
  const beforeSeed = wins[0]
  // Swapping identical deterministic bots would just repeat the same game.
  for (const first of self ? [0] : [0, 1]) {
    let s = create({ seed, first, promo })
    while (s.phase !== 'done') {
      const who = s.p
      const t = performance.now()
      const path = policies[who](s, 3, budgets[who])
      if (s.phase !== 'start') times[who].push(performance.now() - t)
      if (!path.length) throw Error('无可用行动，种子 ' + seed + '，回合 ' + s.turn)
      for (const [i, id] of path.entries()) {
        const before = s
        s = play(s, id)
        if (i + 2 < path.length && replan[who]?.(before, s)) break
      }
    }
    const { winner } = result(s)
    if (jsonl) console.log(JSON.stringify({ seed, first, winner, scores: s.ps.map(score) }))
    if (winner >= 0) {
      wins[winner]++
      if (winner === first) firstWins[winner]++
    }
    for (const i of [0, 1]) {
      const v = score(s.ps[i])
      scores[i].push(v.total)
      const stats = [...v.parts, s.ps[i].step]
      stats.forEach((n, j) => (parts[i][j] += n))
    }
  }
  if (!self) pairedWins.push(wins[0] - beforeSeed)
}

if (!jsonl) printReport()

function printReport() {
  const mean = (xs) => xs.reduce((a, b) => a + b) / xs.length
  function percentile(xs, p) {
    const sorted = [...xs].sort((a, b) => a - b)
    if (p === 0.5 && sorted.length % 2 === 0) return mean(sorted.slice(xs.length / 2 - 1, xs.length / 2 + 1))
    return sorted[Math.ceil(xs.length * p) - 1]
  }
  const rival = reference ? basename(reference) : beam ? '同宽单回合搜索' : searchVersions[vs] ?? '旧版高手'
  const method = reviewVariant ? reviewVariants[reviewVariant] : distinctReview ? 'v0.8 · 候选去重' : searchVersions[version] +
    (winRate === 'sigmoid' ? ' + 平滑胜率复核' : winRate ? ' + 胜率复核' : reviewRounds ? ' + 终局复核' : '') +
    (wideReplies === 'adaptive' ? '（自适应）' : wideReplies ? '（前 ' + wideReplies + ' 手加宽）' : '')
  const names = self ? ['高手先手', '高手后手'] : [method, rival]
  const visits = simulations ? simulations + ' 次模拟' : timeMs && !reviewRounds ? '限时扩树' : '默认模拟次数'
  console.log(method, visits, Number.isInteger(reviewRounds) ? reviewRounds + ' 轮复核' : '',
    timeMs ? '每次规划上限 ' + timeMs + ' ms' : '')
  const percent = (x, count = games) => (x * 100 / count).toFixed(1) + '%'
  const reach = (xs) => percent(xs.filter((n) => n >= 55).length, xs.length)
  console.log(promo ? '含金扇' : '基础版', '种子', start, '到', start + count - 1,
    '共', games, '局，平局', games - wins[0] - wins[1])
  console.table(names.map((name, i) => ({
    策略: name,
    获胜: wins[i],
    ...(!self && { 先手胜: firstWins[i], 后手胜: wins[i] - firstWins[i] }),
    胜率: percent(wins[i]),
    均分: mean(scores[i]).toFixed(2),
    中位分: percentile(scores[i], 0.5),
    P90分: percentile(scores[i], 0.9),
    最高分: Math.max(...scores[i]),
    '≥55分': reach(scores[i]),
    '平均耗时(ms)': mean(times[i]).toFixed(1),
    'P95耗时(ms)': percentile(times[i], 0.95).toFixed(1),
  })))
  function breakdown(策略, totals, n) {
    return { 策略, ...Object.fromEntries(labels.map((label, j) => [label, (totals[j] / n).toFixed(2)])) }
  }
  const rows = names.map((name, i) => breakdown(name, parts[i], games))
  const sample = self ? scores.flat() : scores[0]
  if (self) {
    rows.push(breakdown('双方均值', parts[0].map((v, j) => v + parts[1][j]), sample.length))
    console.log(`自对弈双方共 ${sample.length} 个成绩，均分 ${mean(sample).toFixed(2)}，达到 55 分的比例为 ${reach(sample)}`)
  }
  console.table(rows)
  if (!self) {
    // The two games on one layout are correlated. Use a seed as the sampling unit.
    const [none, one, both] = [0, 1, 2].map((k) => pairedWins.filter((n) => n === k).length)
    const rate = wins[0] / games
    console.log(`换边胜率 ${percent(wins[0])}，同一开局两胜 ${both} 组、一胜 ${one} 组、零胜 ${none} 组`)
    const ss = pairedWins.reduce((sum, n) => sum + (n / 2 - rate) ** 2, 0)
    if (count >= 30 && ss > 0) {
      const delta = 1.96 * Math.sqrt(ss / (count * (count - 1)))
      console.log('按开局估计的近似 95% 置信区间',
        percent(Math.max(0, rate - delta), 1), '至', percent(Math.min(1, rate + delta), 1))
    }
  }
  if (self && !promo) {
    const x = mean(sample)
    console.log('均分目标 55，' + (x >= 55 ? '已达标' : '还差 ' + (55 - x).toFixed(2) + ' 分'))
  }
}
