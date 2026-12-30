import { test } from 'node:test'
import assert from 'node:assert/strict'
import { actor, branch, choices, create, phase, play, publicState, result, score, simulate } from '../web/engine.js'
import { gameDifficulties, plan, revealed, value, searchVersions } from '../web/bot.js'

function opening(seed) {
  let s = create({ seed, first: 0, promo: true })
  while (s.phase === 'start') s = play(s, choices(s)[0].id)
  return s
}

test('起始牌搜索会考虑剩余选牌和首回合，双方都只看明牌', () => {
  let s = create({ seed: 11 })
  const saved = structuredClone(s)
  const firstPick = plan(s, 3)
  assert.deepEqual(plan(s, 2), ['start:C202'])
  assert.deepEqual(firstPick, ['start:C203'])
  // Keep exactly the same initial cards but rotate the public actions.
  const rotated = { ...s, actions: [...s.actions.slice(4), ...s.actions.slice(0, 4)] }
  assert.deepEqual(plan(rotated, 2), plan(s, 2))
  assert.notDeepEqual(plan(rotated, 3), firstPick)
  assert.deepEqual(plan(publicState(s), 3), firstPick)
  assert.deepEqual(s, saved)
  s = firstPick.reduce(play, s)
  const secondPick = plan(s, 3)
  assert.deepEqual(plan(publicState(s), 3), secondPick)
  assert.equal(phase(secondPick.reduce(play, s)), 'move')
})

test('两席最后一手只按引擎计分和同分规则估值', () => {
  const s = opening(11)
  const p = actor(s)
  Object.assign(p, { points: 5, training: [0], step: 2, cards: ['C807'] })
  assert.equal(value(s), value(publicState(s)))
  for (const turn of [22, 23]) {
    s.turn = turn
    assert.equal(value(s), score(p).total + 0.01 + 0.002)
  }
})

test('高手只看已公开的牌，换序、遮牌和重复建议得到相同操作', () => {
  const s = opening(9)
  const original = structuredClone(s)
  const shuffled = structuredClone(s)
  for (const pile of [...shuffled.decks, ...shuffled.goods]) pile.push(...pile.splice(1).reverse())
  shuffled.supply.reverse()
  const path = plan(s, 3)
  assert.equal(path.at(-1), 'end')
  assert.deepEqual(plan(publicState(s), 3), path)
  assert.deepEqual(plan(shuffled, 3), path)
  assert.deepEqual(plan(s, 3), path)
  assert.deepEqual(s, original)
})

test('计时搜索单独启用，超时仍返回合法走法，原版默认保持固定次数', () => {
  const s = opening(9)
  const stats = {}
  const baseline = plan(s, 3, { stats })
  assert.equal(stats.visits, 13)
  assert.deepEqual(plan(s, 3, { simulations: 13 }), baseline)
  const timed = plan(s, 3, { timeMs: 0.001, stats })
  assert.equal(timed.at(-1), 'end')
  assert.equal(timed.reduce(play, s).turn, 1)
  assert.throws(() => plan(s, 3, { timeMs: Infinity }), RangeError)
  assert.deepEqual(plan(s, 3), baseline)
})

test('各版逐步开放行动、补牌和深度，不改变默认 V3 或隐藏牌信息', () => {
  const s = opening(9)
  const saved = structuredClone(s)
  const metrics = {}
  assert.deepEqual(plan(s, 3), plan(s, 3, { version: 3 }))
  for (const version of Object.keys(searchVersions).map(Number)) {
    const stats = {}
    const options = { version, simulations: 128 }
    const path = plan(s, 3, { ...options, stats })
    assert.deepEqual(path, plan(publicState(s), 3, options))
    assert.equal(path.reduce(play, s).turn, 1)
    assert.equal(stats.visits, 128)
    assert.ok(stats.maxDepth <= 24 - s.turn)
    metrics[version] = stats
    const small = {}
    plan(s, 3, { version, simulations: 13, stats: small })
    if (version >= 4) assert.ok(stats.rootMoves > small.rootMoves)
    const fast = plan(s, 3, { version, timeMs: 0.001, stats: small })
    assert.equal(fast.reduce(play, s).turn, 1)
    assert.equal(small.visits, 0)
  }
  assert.equal(metrics[3].rootMoves, 6)
  assert.ok(metrics[4].rootMoves > metrics[3].rootMoves)
  assert.equal(metrics[4].maxOutcomes, 2)
  assert.ok(metrics[5].maxOutcomes > 2)
  assert.equal(metrics[5].maxDepth, 3)
  assert.ok(metrics[6].maxDepth > 3 && metrics[7].maxDepth > 3)
  assert.deepEqual(s, saved)
  assert.throws(() => plan(s, 3, { version: 8 }), RangeError)
  assert.throws(() => plan(s, 3, { simulations: Infinity }), RangeError)
})

test('v0.6 终局复核只用明牌，根搜索保留原预算，跨连续行动仍按座位比较', () => {
  let s = opening(18)
  while (s.turn < 11) s = plan(s, 2).reduce(play, s)
  const before = structuredClone(s)
  const swapped = { ...s, first: 1 - s.first, p: 1 - s.p, ps: [...s.ps].reverse(), log: [] }
  const options = { version: 6, reviewRounds: 2 }
  const stats = {}
  const path = plan(s, 3, { ...options, stats })
  assert.equal(stats.visits, 13)
  assert.equal(stats.completed, 2)
  assert.equal(stats.turns, 2 * Math.min(3, stats.rootMoves) * (23 - s.turn))
  assert.deepEqual(path, plan(publicState(s), 3, options))
  assert.deepEqual(path, plan(swapped, 3, options))
  assert.equal(path.reduce(play, s).turn, 12)
  assert.deepEqual(s, before)
  plan(s, 3, { version: 6, stats })
  assert.equal(stats.completed, 0)
  assert.equal(stats.changed, false)
})

test('v0.6 复核超时只采纳完整轮次，无完整轮时沿用原选择', (t) => {
  const s = opening(9)
  const baseline = plan(s, 3, { version: 6 })
  const once = {}
  const reviewed = plan(s, 3, { version: 6, reviewRounds: 1, stats: once })
  assert.equal(once.completed, 1)
  let ticks
  // The first clock call starts the deadline. Expire just after the first
  // candidate in the next batch, regardless of machine speed.
  t.mock.method(performance, 'now', () => ticks-- > 0 ? 0 : 101)
  for (const completed of [0, 1]) {
    ticks = 1 + once.visits + completed * once.turns + (23 - s.turn)
    const stats = {}
    const path = plan(s, 3, { version: 6, timeMs: 100, reviewRounds: 'timed', stats })
    assert.equal(stats.completed, completed)
    assert.equal(stats.turns, completed * once.turns + (23 - s.turn))
    assert.deepEqual(path, completed ? reviewed : baseline)
  }
})

test('前两手加宽只看明牌，连续行动按真实座位，固定轮数可以重放', () => {
  let s = opening(18)
  while (s.turn < 11) s = plan(s, 2).reduce(play, s)
  const saved = structuredClone(s)
  const options = { version: 6, reviewRounds: 2, wideReplies: 2 }
  const stats = {}
  const path = plan(s, 3, { ...options, stats })
  assert.equal(stats.completed, 2)
  assert.equal(stats.wide + stats.hits, 2 * stats.completed * Math.min(3, stats.rootMoves))
  assert.equal(stats.turns, 12 * stats.completed * Math.min(3, stats.rootMoves))
  assert.deepEqual(plan(publicState(s), 3, options), path)
  const swapped = { ...s, first: 1 - s.first, p: 1 - s.p, ps: [...s.ps].reverse(), log: [] }
  assert.deepEqual(plan(swapped, 3, options), path)
  assert.equal(path.reduce(play, s).p, s.p)
  assert.deepEqual(s, saved)
})

test('确定性前缀只在本次复核中复用，最后一手不会越界', () => {
  let s = opening(18)
  while (s.turn < 20) s = plan(s, 2).reduce(play, s)
  const stats = {}
  const opts = { version: 6, reviewRounds: 2, wideReplies: 2, stats }
  const path = plan(s, 3, opts)
  assert.ok(stats.hits > 0)
  assert.equal(stats.wide + stats.hits, 12)
  assert.deepEqual(plan(s, 3, opts), path)
  plan(s, 3, { ...opts, reviewRounds: 1 })
  assert.equal(stats.wide, 6)
  assert.equal(stats.hits, 0)
  while (s.turn < 22) s = plan(s, 2).reduce(play, s)
  plan(s, 3, opts)
  assert.equal(stats.wide, 6)
  assert.equal(stats.turns, 6)
  const original = plan(s, 3, { version: 6, reviewRounds: 2 })
  assert.deepEqual(plan(s, 3, { ...opts, wideReplies: 0 }), original)
  assert.equal(stats.wide, 0)
  assert.equal(stats.hits, 0)
})

test('自适应复核先跑两轮快速模拟，第三轮未完成时不改变原选择', (t) => {
  const s = opening(18)
  const stats = {}
  const base = { version: 6, reviewRounds: 2 }
  const initial = plan(s, 3, base)
  const options = { ...base, wideReplies: 'adaptive', stats }
  assert.deepEqual(plan(s, 3, options), initial)
  assert.equal(stats.completed, 2)
  assert.equal(stats.wide, 0)
  const ticks = 1 + stats.visits + stats.turns
  const third = plan(s, 3, { ...options, reviewRounds: 3 })
  assert.equal(stats.wideRounds, 1)
  assert.equal(stats.wide, 6)
  assert.deepEqual(plan(publicState(s), 3, { ...options, reviewRounds: 3 }), third)
  let left = ticks + 2
  t.mock.method(performance, 'now', () => left-- > 0 ? 0 : 1001)
  assert.deepEqual(plan(s, 3, { ...options, reviewRounds: 'timed', timeMs: 1000 }), initial)
  assert.equal(stats.completed, 2)
  assert.equal(stats.wide, 2)
  assert.equal(stats.wideRounds, 0)
})

test('自适应复核能在加宽与快速模拟间切换，明确的局面保持快速模拟', () => {
  let s = opening(18)
  while (s.turn < 12) s = plan(s, 2).reduce(play, s)
  const stats = {}
  const opts = { version: 6, reviewRounds: 6, wideReplies: 'adaptive', stats }
  const path = plan(s, 3, opts)
  assert.ok(stats.wideRounds > 0 && stats.wideRounds < stats.completed - 2)
  assert.equal(stats.wide + stats.hits, 6 * stats.wideRounds)
  const swapped = { ...s, first: 1 - s.first, p: 1 - s.p, ps: [...s.ps].reverse(), log: [] }
  assert.deepEqual(plan(swapped, 3, opts), path)
  while (s.turn < 20) s = plan(s, 2).reduce(play, s)
  assert.deepEqual(plan(s, 3, opts), plan(s, 3, { version: 6, reviewRounds: 6 }))
  assert.equal(stats.wideRounds, 0)
  assert.equal(stats.wide, 0)
  assert.equal(stats.hits, 0)
})

test('胜率复核优先争取胜局，保持原候选、隐藏信息和座位对称', () => {
  let s = opening(18)
  while (s.turn < 17) s = plan(s, 2).reduce(play, s)
  s.ps[1 - s.p].points += 3
  const saved = structuredClone(s)
  const base = { version: 6, reviewRounds: 8 }
  const margin = {}, win = {}
  const oldPath = plan(s, 3, { ...base, stats: margin })
  const options = { ...base, winRate: true }
  const path = plan(s, 3, { ...options, stats: win })
  // On the same eight samples the three candidates win 0, 1, 0 games.
  // The third has the smallest average loss. The second can still win.
  assert.equal(oldPath[0], 'swap:1:3')
  assert.equal(path[0], 'swap:0:3')
  for (const key of ['visits', 'rootMoves', 'nodes', 'completed', 'turns'])
    assert.equal(win[key], margin[key])
  assert.equal(win.completed, 8)
  assert.equal(win.wide, 0)
  assert.deepEqual(path, plan(publicState(s), 3, options))
  const swapped = { ...s, first: 1 - s.first, p: 1 - s.p, ps: [...s.ps].reverse(), log: [] }
  assert.deepEqual(plan(swapped, 3, options), path)
  assert.deepEqual(plan(s, 3, { ...base, winRate: false }), oldPath)
  assert.equal(path.reduce(play, s).turn, 18)
  assert.deepEqual(s, saved)
})

test('平滑胜率先逐个映射终局再取均值，保留树搜索首选的改选门槛', () => {
  let s = opening(18)
  while (s.turn < 17) s = plan(s, 2).reduce(play, s)
  const base = { version: 6, reviewRounds: 8 }
  const stats = {}
  const options = { ...base, winRate: 'sigmoid', stats }
  const rival = s.ps[1 - s.p]
  rival.points += 3
  // The three plans win 0, 1, 0 samples. At this deficit the third plan
  // has slightly higher total sigmoid utility (1.454 vs 1.410).
  assert.equal(plan(s, 3, options)[0], 'swap:1:3')
  rival.points++
  const saved = structuredClone(s)
  const path = plan(s, 3, options)
  // One point farther behind, the second edges ahead (1.257 vs 1.255).
  // Applying sigmoid to the mean margin would still choose the third.
  assert.equal(path[0], 'swap:0:3')
  assert.equal(plan(s, 3, base)[0], 'swap:1:3')
  assert.equal(stats.completed, 8)
  assert.equal(stats.turns, 8 * 3 * 6)
  assert.equal(stats.wide, 0)
  assert.equal(stats.changed, true)
  assert.deepEqual(plan(publicState(s), 3, options), path)
  const swapped = { ...s, first: 1 - s.first, p: 1 - s.p, ps: [...s.ps].reverse(), log: [] }
  assert.deepEqual(plan(swapped, 3, options), path)
  assert.deepEqual(s, saved)
  rival.points += 3
  // The best lead is now 0.442, below the 6 * sqrt(8) / 36 threshold.
  assert.deepEqual(plan(s, 3, options), plan(s, 3, { version: 6 }))
  assert.equal(stats.changed, false)
})

for (const winRate of [true, 'sigmoid']) test((winRate === true ? '胜率' : '平滑胜率') + '复核只使用完整的配对轮次，无样本则保留树搜索首选', (t) => {
  let s = opening(18)
  while (s.turn < 20) s = plan(s, 2).reduce(play, s)
  const opts = { version: 6, winRate }
  const one = {}
  const path = plan(s, 3, { ...opts, reviewRounds: 1, stats: one })
  const tree = plan(s, 3, { version: 6 })
  let ticks
  t.mock.method(performance, 'now', () => ticks-- > 0 ? 0 : 1001)
  for (const completed of [0, 1]) {
    ticks = 1 + one.visits + completed * one.turns + 23 - s.turn
    const stats = {}
    const timed = plan(s, 3, { ...opts, reviewRounds: 'timed', timeMs: 1000, stats })
    assert.equal(stats.completed, completed)
    assert.deepEqual(timed, completed ? path : tree)
  }
})

test('v0.8 复核保留首选，优先补入翻牌前真正不同的已访问走法', () => {
  let s = opening(18)
  while (s.turn < 21) s = plan(s, 2).reduce(play, s)
  const saved = structuredClone(s)
  const base = { version: 6, reviewRounds: 1 }
  const original = {}, stats = {}
  const old = plan(s, 3, { ...base, stats: original })
  const opts = { ...base, distinctReview: true, stats }
  const path = plan(s, 3, opts)
  // The original three lines all reveal the next card after these two actions.
  assert.deepEqual(old.slice(0, 2), ['collect:3', 'act:d1'])
  const before = play(s, old[0])
  assert.ok(revealed(before, play(before, old[1])))
  assert.equal(stats.originalPrefixes, 1)
  assert.equal(stats.reviewPrefixes, 3)
  assert.deepEqual(stats.reviewRanks, [0, 3, 4])
  assert.equal(stats.selectedRank, 4)
  assert.equal(path[0], 'swap:2:4')
  for (const k of ['visits', 'nodes', 'rootMoves', 'maxOutcomes', 'maxDepth', 'completed', 'turns'])
    assert.equal(stats[k], original[k])
  assert.deepEqual(plan(publicState(s), 3, opts), path)
  const swapped = { ...s, first: 1 - s.first, p: 1 - s.p, ps: [...s.ps].reverse(), log: [] }
  assert.deepEqual(plan(swapped, 3, opts), path)
  assert.equal(path.reduce(play, s).turn, 22)
  assert.deepEqual(s, saved)
  assert.deepEqual(plan(s, 3, { ...opts, distinctReview: false }), old)
  assert.equal(stats.reviewRanks, undefined)
  // Drawing the last card reveals nothing. The rest of each line matters.
  const lastCard = structuredClone(s)
  lastCard.decks[1] = lastCard.decks[1].slice(0, 1)
  const lastPath = plan(lastCard, 3, opts)
  assert.deepEqual(stats.reviewRanks, [0, 1, 2])
  assert.equal(stats.originalPrefixes, 3)
  assert.deepEqual(lastPath, plan(lastCard, 3, base))
})

test('v0.8 在候选无重复时与原版相同，未完成复核时退回树首选', (t) => {
  let s = opening(18)
  while (s.turn < 20) s = plan(s, 2).reduce(play, s)
  const stats = {}
  const opts = { version: 6, reviewRounds: 1, distinctReview: true, stats }
  const path = plan(s, 3, opts)
  assert.deepEqual(stats.reviewRanks, [0, 1, 2])
  assert.equal(stats.originalPrefixes, 3)
  assert.deepEqual(path, plan(s, 3, { version: 6, reviewRounds: 1 }))
  s = plan(s, 2).reduce(play, s)
  const tree = plan(s, 3, { version: 6, stats })
  let ticks = 1 + stats.visits + 23 - s.turn
  t.mock.method(performance, 'now', () => ticks-- > 0 ? 0 : 1001)
  assert.deepEqual(plan(s, 3, { ...opts, reviewRounds: 'timed', timeMs: 1000 }), tree)
  assert.equal(stats.completed, 0)
  assert.equal(stats.turns, 2)
  assert.equal(stats.selectedRank, 0)
})

test('v0.9 确定性快算后加深一次，仍无抽样时停止重复计数', (t) => {
  let s = opening(6)
  while (s.turn < 22) s = plan(s, 2).reduce(play, s)
  const stats = {}
  const opts = { version: 6, reviewVariant: 'refine', reviewRounds: 10, stats }
  const deep = plan(s, 3, opts)
  assert.equal(stats.fixed, true)
  assert.equal(stats.completed, 1)
  assert.equal(stats.wideRounds, 1)
  assert.equal(stats.turns, 6)
  assert.deepEqual(deep, plan(s, 3, { version: 6, wideReplies: 23, reviewRounds: 1 }))
  const quick = plan(s, 3, { version: 6, reviewRounds: 1 })
  let ticks = 1 + stats.visits + 3 + 1
  t.mock.method(performance, 'now', () => ticks-- > 0 ? 0 : 1001)
  const path = plan(s, 3, { ...opts, reviewRounds: 'timed', timeMs: 1000 })
  assert.deepEqual(path, quick)
  assert.equal(stats.completed, 1)
  assert.equal(stats.fixed, false)
  assert.equal(stats.wide, 1)
  assert.equal(stats.wideRounds, 0)
})

test('v0.9 遇到正常补牌沿用原版，加深后出现随机事件只统计新策略', () => {
  let s = opening(18)
  while (s.turn < 19) s = plan(s, 2).reduce(play, s)
  const base = { version: 6, reviewRounds: 3 }
  const stats = {}
  const opts = { ...base, reviewVariant: 'refine', stats }
  assert.deepEqual(plan(s, 3, opts), plan(s, 3, base))
  assert.equal(stats.refine, false)
  assert.equal(stats.wideRounds, 0)
  s = plan(s, 2).reduce(play, s)
  const path = plan(publicState(s), 3, opts)
  assert.equal(stats.refine, true)
  assert.equal(stats.fixed, false)
  assert.equal(stats.completed, 3)
  assert.equal(stats.wideRounds, 3)
  assert.equal(stats.turns, 4 * 3 * 3)
  assert.equal(stats.wide + stats.hits, 3 * 3 * 3)
  assert.deepEqual(path, plan(s, 3, { ...base, wideReplies: 23 }))
})

test('v0.10 只改变配对改选门槛，少于三轮保留原规则', () => {
  let s = opening(9)
  while (s.turn < 16) s = plan(s, 2).reduce(play, s)
  for (const reviewRounds of [1, 2, 6]) {
    const stats = {}, old = {}
    const base = { version: 6, reviewRounds }
    const original = plan(s, 3, { ...base, stats: old })
    const path = plan(publicState(s), 3, { ...base, reviewVariant: 'paired', stats })
    assert.equal(stats.marginChange, old.changed)
    for (const k of ['visits', 'nodes', 'rootMoves', 'turns', 'completed', 'wide', 'hits'])
      assert.equal(stats[k], old[k])
    if (reviewRounds < 3) assert.deepEqual(path, original)
    else {
      assert.equal(stats.marginChange, false)
      assert.equal(stats.changed, true)
      assert.equal(path[0], 'swap:1:3')
      assert.equal(original[0], 'collect:0')
    }
  }
})

test('v0.11 用同一预算按排名分配访问，换座与隐藏牌序不影响结果', () => {
  let s = opening(18)
  while (s.turn < 15) s = plan(s, 2).reduce(play, s)
  const saved = structuredClone(s)
  const stats = {}
  const opts = { version: 6, reviewVariant: 'puct', reviewRounds: 3, stats }
  const path = plan(s, 3, opts)
  assert.equal(stats.visits, 13)
  assert.equal(stats.rootVisits.reduce((a, b) => a + b, 0), stats.visits)
  assert.deepEqual(stats.rootVisits, [10, 2, 1, 0, 0, 0, 0])
  assert.equal(stats.completed, 3)
  assert.equal(stats.wide, 0)
  assert.deepEqual(plan(publicState(s), 3, opts), path)
  const swapped = { ...s, first: 1 - s.first, p: 1 - s.p, ps: [...s.ps].reverse(), log: [] }
  assert.deepEqual(plan(swapped, 3, opts), path)
  assert.deepEqual(s, saved)
})

test('终局复核要求有界预算，避免误用到其它策略', () => {
  const s = opening(9)
  for (const reviewRounds of [-1, 0.5, Infinity, 'timed', true])
    assert.throws(() => plan(s, 3, { version: 6, reviewRounds }), RangeError)
  assert.throws(() => plan(s, 3, { reviewRounds: 1 }), RangeError)
  assert.throws(() => plan(s, 3, { version: 6, simulations: 64, reviewRounds: 1 }), RangeError)
  assert.throws(() => plan(s, 2, { version: 6, reviewRounds: 1 }), RangeError)
  for (const wideReplies of [-1, 0.5, 24, Infinity, '2'])
    assert.throws(() => plan(s, 3, { version: 6, reviewRounds: 1, wideReplies }), RangeError)
  assert.throws(() => plan(s, 3, { version: 6, wideReplies: 2 }), RangeError)
  assert.throws(() => plan(s, 3, { version: 6, wideReplies: 'adaptive' }), RangeError)
  assert.throws(() => plan(s, 3, { version: 6, winRate: true }), RangeError)
  assert.throws(() => plan(s, 3, { version: 6, winRate: 'sigmoid' }), RangeError)
  assert.throws(() => plan(s, 3, { version: 6, reviewRounds: 1, winRate: 'true' }), RangeError)
  assert.throws(() => plan(s, 3, { version: 6, distinctReview: true }), RangeError)
  assert.throws(() => plan(s, 3, { version: 6, reviewRounds: 1, distinctReview: 1 }), RangeError)
  assert.throws(() => plan(s, 3, { version: 6, reviewVariant: 'paired' }), RangeError)
  assert.throws(() => plan(s, 3, { version: 6, finalReply: true }), RangeError)
  assert.throws(() => plan(s, 3, { version: 6, reviewRounds: 1, finalReply: 1 }), RangeError)
  assert.throws(() => plan(s, 3, { version: 6, reviewRounds: 1, finalReply: true, winRate: true }), RangeError)
  for (const extra of [{ reviewVariant: 'unknown' }, { winRate: true }, { wideReplies: 2 }, { distinctReview: true }])
    assert.throws(() => plan(s, 3, { version: 6, reviewRounds: 1, reviewVariant: 'refine', ...extra }), RangeError)
})

test('新版不改变低难度、选起始牌和已结束局面的处理', () => {
  const s = create({seed: 11})
  const normal = plan(s, 2)
  const expert = plan(s, 3)
  for (const version of [4, 5, 6, 7]) {
    const stats = { maxDepth: 8 }
    assert.deepEqual(plan(s, 2, { version }), normal)
    assert.deepEqual(plan(s, 3, { version }), expert)
    assert.deepEqual(plan({ ...s, phase: 'done', turn: 24 }, 3, { version, stats }), [])
    assert.equal(stats.maxDepth, 0)
  }
})

test('v0.7 的分差按实际座位回传，换座后跨去程归程的决策保持一致', () => {
  let s = opening(18)
  while (s.turn < 11) s = plan(s, 2).reduce(play, s)
  const who = s.p
  for (const turn of [11, 12]) {
    assert.equal(s.turn, turn)
    assert.equal(s.p, who)
    const swapped = { ...s, first: 1 - s.first, p: 1 - s.p, ps: [...s.ps].reverse(), log: [] }
    const options = { version: 7, simulations: 64 }
    const path = plan(s, 3, options)
    assert.deepEqual(plan(swapped, 3, options), path)
    s = path.reduce(play, s)
  }
  assert.notEqual(s.p, who)
})

test('两张牌当前得分相同，对手占据的共享位置会改变升级选择', () => {
  const s = create({ first: 1 })
  s.phase = 'action'
  s.turn = 8
  s.queue = [{ kind: 'up', n: 1 }]
  const p = actor(s)
  Object.assign(p, { cards: ['C807', 'C1000'], training: [0], garden: [2] })
  s.decks = s.decks.map((d) => d.filter((id) => !p.cards.includes(id)))
  const [blue, sword] = p.cards.map((id) => score({ ...p, up: [id] }).total)
  assert.equal(blue, sword)

  const rival = s.ps[1 - s.p]
  rival.training = [0, 0, 0]
  assert.equal(plan(s, 3)[0], 'up:C807')
  rival.training = []
  rival.garden = [2, 5, 5]
  assert.equal(plan(s, 3)[0], 'up:C1000')
})

test('最后一手比较实际晋升倍率，不给未兑现的路线加分', () => {
  const s = create()
  s.phase = 'action'
  s.turn = 23
  s.actions = ['A01', 'A02', 'A03', 'A04', 'A05', 'A06']
  s.left = ['a0']
  s.paths[0][1] = 'S02'
  const p = actor(s)
  Object.assign(p, { path: 0, pearl: 2, cards: ['C903'], up: ['C903'] })
  // The well can score either directly or via the third pearl.
  for (const [step, expectedStep, total] of [[3, 4, 6], [6, 7, 9], [5, 5, 7]]) {
    p.step = step
    const final = actor(plan(s, 3).reduce(play, s))
    assert.equal(final.step, expectedStep)
    assert.equal(score(final).total, total)
  }
})

test('归程倒数第二手放弃一分，抢走能让对手双升级的灯位', () => {
  const s = create({ first: 1 })
  s.phase = 'move'
  s.turn = 22
  s.spots = [['coral'], ['ivory'], [], [], [], []]
  s.actions = ['A02', 'A04', 'A03', 'A01', 'A06', 'A05']
  Object.assign(s.ps[0], { points: 1, lamps: ['C611'] })
  Object.assign(s.ps[1], { cards: ['C903', 'C902'], step: 7 })
  const greedy = plan(s, 3, { simulations: 0 })
  assert.equal(greedy[0], 'collect:1')
  function finish(path) {
    const next = path.reduce(play, s)
    return plan(next, 3).reduce(play, next)
  }
  assert.equal(result(finish(greedy)).winner, 1)
  for (const version of [3, 4, 5, 6, 7]) {
    const stats = {}
    const search = plan(s, 3, { version, stats })
    assert.equal(stats.maxDepth, 2)
    assert.equal(search[0], 'collect:0')
    assert.equal(result(finish(search)).winner, 0)
  }
})

function closingPosition(seed, turn = 22) {
  let s = opening(seed)
  while (s.turn < turn) s = plan(s, 2).reduce(play, s)
  return s
}

test('高级限时复核在无补牌且首选已确定时提前结束，固定轮数仍可重放', t => {
  const s = closingPosition(11, 21)
  const stats = {}
  const options = { ...gameDifficulties[3].search, stats }
  const fixed = plan(s, 3, { ...options, timeMs: undefined, reviewRounds: 4 })
  assert.equal(stats.completed, 4)
  assert.ok(stats.cacheHits >= 18)
  let ticks = 100
  t.mock.method(performance, 'now', () => ticks-- > 0 ? 0 : options.timeMs + 1)
  assert.deepEqual(plan(s, 3, options), fixed)
  assert.equal(stats.fixed, true)
  assert.equal(stats.completed, 1)
  assert.equal(stats.turns, 6)
  assert.ok(stats.cacheHits < stats.turns)
  assert.ok(ticks > 0)
})

test('高级倒数第二手逐一复核可能翻出的牌，优先选稳胜路线', () => {
  const s = closingPosition(22)
  const saved = structuredClone(s)
  const options = { ...gameDifficulties[3].search, reviewRounds: 32, timeMs: undefined }
  let paths
  const batches = []
  const stats = { onCandidates: ps => { paths = ps }, onRound: b => batches.push(b) }
  const path = plan(s, 3, { ...options, stats })
  assert.equal(stats.visits, 40)
  assert.equal(stats.policyCalls, 0)
  assert.equal(stats.fixed, true)
  assert.equal(stats.completed, 16)
  assert.deepEqual(stats.replyCounts, [16, 16, 1])
  assert.equal(stats.turns, 33)
  assert.deepEqual(path, paths[2])
  assert.equal(path.at(-2), 'skip')
  // Check every possible replacement against the actual last player's plan.
  const hidden = s.decks.flatMap(pile => pile.slice(1))
  const next = paths[1].reduce(play, publicState(s))
  const reference = hidden.map(id => {
    const view = structuredClone(next)
    view.decks[0][0] = id
    const reply = plan(view, 3).slice(0, -1).reduce(play, view)
    return value(view, s.p) - value(reply)
  })
  assert.deepEqual(batches.map(b => b[1]).sort(), reference.sort())
  assert.equal(reference.filter(x => x > 0).length, 15)
  assert.ok(batches.every(b => b[2] > 0))
  assert.ok(batches.reduce((sum, b) => sum + b[1] - b[2], 0) > 0)
  const old = plan(s, 3, { ...options, finalReply: false })
  assert.deepEqual(old, paths[1])
  const finish = moves => {
    const last = moves.reduce(play, s)
    return result(plan(last, 3).reduce(play, last)).winner
  }
  assert.equal(finish(old), 1 - s.p)
  assert.equal(finish(path), s.p)
  assert.deepEqual(plan(publicState(s), 3, options), path)
  const swapped = { ...s, p: 1 - s.p, first: 1 - s.first, ps: [...s.ps].reverse(), log: [] }
  assert.deepEqual(plan(swapped, 3, options), path)
  assert.deepEqual(s, saved)
})

test('末手应对只采纳完整轮次，确定局面一次算完，多种补牌受预算限制', t => {
  const s = closingPosition(2)
  const stats = {}
  const opts = { version: 6, finalReply: true, stats }
  const tree = plan(s, 3, { version: 6 })
  const one = plan(s, 3, { ...opts, reviewRounds: 1 })
  assert.equal(stats.fixed, false)
  const visits = stats.visits
  plan(s, 3, { ...opts, reviewRounds: 3 })
  assert.deepEqual(stats.replyCounts, [1, 3, 3])
  assert.equal(stats.turns, 7)
  const known = closingPosition(1)
  plan(known, 3, { ...opts, reviewRounds: 64 })
  assert.equal(stats.completed, 1)
  assert.equal(stats.fixed, true)
  assert.deepEqual(stats.replyCounts, [1, 1, 1])
  let ticks
  t.mock.method(performance, 'now', () => ticks-- > 0 ? 0 : 101)
  for (const completed of [0, 1]) {
    ticks = 1 + visits + completed * 3 + 1
    const path = plan(s, 3, { ...opts, reviewRounds: 'timed', timeMs: 100 })
    assert.equal(stats.completed, completed)
    assert.equal(stats.turns, completed * 3 + 1)
    assert.deepEqual(path, completed ? one : tree)
  }
})

test('最后一手用剩余大名印跨过资源计分线，保留价值相同的钱印', () => {
  const s = create()
  s.turn = 23
  s.phase = 'finish'
  Object.assign(actor(s), { iron: 2, seal: 2 })
  assert.deepEqual(plan(s, 3), ['exchange:iron', 'end'])
  const final = plan(s, 3).reduce(play, s)
  assert.equal(score(actor(final)).total, 1)
  assert.deepEqual(plan(final, 3), [])
  actor(s).coin = 3
  assert.deepEqual(plan(s, 3), ['end'])
})

test('可连续换两次铁，基础训练场满时不再兑换', () => {
  const s = create()
  s.phase = 'action'
  s.queue = [{ kind: 'train', origin: 'a0' }]
  s.turn = 23
  s.yards[0] = 'B03'
  actor(s).seal = 4
  assert.deepEqual(plan(s, 3), ['exchange:iron', 'exchange:iron', 'train:0:1', 'end'])
  s.ps[1].training = [0, 0, 0, 0, 0]
  assert.deepEqual(plan(s, 3), ['back'])
})

test('逐步推演和真实结算一致，新公开的牌会触发重新规划', () => {
  let s = opening(18)
  const stages = new Set()
  let draws = 0
  while (s.phase !== 'done') {
    const path = plan(s, 3)
    assert.equal(path.at(-1), 'end')
    if ([11, 20].includes(s.turn) && phase(s) === 'move') assert.deepEqual(plan(publicState(s), 3), path)
    for (const [i, id] of path.entries()) {
      stages.add(phase(s))
      const was = structuredClone(s)
      const move = choices(s).find((m) => m.id === id)
      const next = branch(s, move)
      assert.deepEqual(next, simulate(s, move))
      assert.deepEqual(s, was)
      s = play(s, id)
      if (revealed(was, s)) {
        draws++
        assert.ok(['cards', 'lamps', 'goods'].some((k) => s.ps[was.p][k].length > actor(was)[k].length))
        if (i + 2 < path.length) break
      }
    }
  }
  assert.ok(draws > 0)
  assert.ok(stages.has('pay') && stages.has('scroll'))
  assert.equal(s.turn, 24)
})
