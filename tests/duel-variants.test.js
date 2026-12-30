import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { create, play, publicState, result, score } from '../web/engine.js'
import { gameDifficulties, plan, turnPlans, upgradeOutcomeKey } from '../web/bot.js'
import { reviewFinalThree } from '../scripts/duel-final-three.js'
import { reviewLinked } from '../scripts/duel-linked.js'
import { deepen } from '../scripts/duel-iterative.js'

const fixed = { ...gameDifficulties[3].search, timeMs: undefined, reviewRounds: 3 }
const linked = { ...fixed, reviewFinalThree }

// Public board at the start of turn 22. Only deck lengths and visible faces
// are stored. This regression is independent of the ignored match directory.
const endgame = {
  p: 0,
  first: 0,
  ps: [
    {
      food: 0, iron: 1, pearl: 1, coin: 0, seal: 0, points: 3, swap: 0,
      tokens: { coral: 1, black: 1, ivory: 2 }, lamps: ['C202','C602'],
      cards: ['C801','C906','C1010','C1002','C802','C807','C805'],
      up: ['C906','C1010','C802','C801','C1002','C807','C805'],
      goods: ['X04','M01'], garden: [2,2], training: [0,0,1], path: 1, step: 1,
    },
    {
      food: 0, iron: 0, pearl: 4, coin: 1, seal: 0, points: 7, swap: 1,
      tokens: { coral: 1, black: 3, ivory: 1 }, lamps: ['C204','C606','C608'],
      cards: ['C808','C1005','C1001','C803','C903','C910','C1004'],
      up: ['C1001','C1005','C903'],
      goods: [], garden: [4,1,1], training: [0,0,0,1,1], path: 0, step: 1,
    },
  ],
  turn: 21,
  phase: 'move',
  swapped: false,
  spot: -1,
  left: [],
  queue: [],
  log: [],
  starts: [],
  actions: ['A04','A01','A03','A02','A06','A05'],
  bases: ['L05','L01','L02','L03','L04','L06'],
  spots: [[],['ivory'],[],['coral'],[],['coral']],
  decks: [['C905',null,null,null,null,null,null,null],['C810',null,null,null],['C800',null,null,null,null,null,null,null,null,null]],
  lamps: ['C613','C604','C605'],
  supply: [null,null,null,null,null,null,null,null,null],
  paths: [['S03','S02'],['S04','S06']],
  yards: ['B02','E04'],
  gardens: ['G04','G08','G07','G05','G06','G01'],
  goods: [['M04',null],['X03',null]],
}

function crafted() {
  const s = create({ seed: 4, first: 1 })
  Object.assign(s, {
    phase: 'move', turn: 22, spots: [['coral'],['ivory'],[],[],[],[]],
    actions: ['A05','A01','A02','A03','A04','A06'], starts: [],
  })
  Object.assign(s.ps[0], {
    lamps: ['C203'], tokens: { coral: 1, black: 2, ivory: 2 },
    cards: ['C902','C903','C1000','C1007'], up: ['C902','C903','C1000','C1007'],
    swap: 1, iron: 2, pearl: 2, step: 3, path: 0, points: 30,
  })
  Object.assign(s.ps[1], {
    lamps: ['C202'], tokens: { coral: 2, black: 2, ivory: 1 },
    cards: ['C906','C909'], step: 7, path: 1, points: 43,
  })
  s.decks = s.decks.map(p => p.filter(id => !s.ps.some(q => q.cards.includes(id))))
  return s
}

test('v1.1 保留自己的训练和晋升，也能用不相邻的庭园换走升级', () => {
  const start = crafted()
  const saved = structuredClone(start)
  for (const defensive of [false, true]) {
    const path = plan(start, 3, { ...fixed, defensive })
    assert.deepEqual(path, plan(publicState(start), 3, { ...fixed, defensive }))
    assert.deepEqual(path.slice(0, 2), [defensive ? 'swap:2:3' : 'swap:0:2', 'collect:0'])
    const reply = path.reduce(play, start)
    const end = plan(reply, 3, fixed).reduce(play, reply)
    assert.equal(end.log.some(entry => entry.revealed), false)
    assert.deepEqual(end.ps.map(p => score(p).total), [defensive ? 47 : 43, 45])
    assert.equal(result(end).winner, defensive ? 0 : 1)
  }
  assert.deepEqual(start, saved)
})

test('v1.1 只合并未翻牌且升级次序不同的完整终点，保留支付与翻牌差异', () => {
  const s = plan(endgame, 3, fixed).reduce(play, endgame)
  const stats = {}
  const plans = turnPlans(s, 200, 11, { widen: true, defensive: true, stats })
  assert.equal(plans.length, 11)
  assert.ok(stats.equivalentSkipped > 0)
  const keys = plans.map(p => upgradeOutcomeKey(s, p.s)).filter(x => x !== null)
  assert.equal(keys.length, new Set(keys).size)
  assert.ok(keys.length < plans.length)
  const a = plans[0].s
  const b = structuredClone(a)
  b.ps[s.p].up.reverse()
  assert.notEqual(upgradeOutcomeKey(s, a), null)
  assert.equal(upgradeOutcomeKey(s, a), upgradeOutcomeKey(s, b))
  b.ps[s.p].coin++
  assert.notEqual(upgradeOutcomeKey(s, a), upgradeOutcomeKey(s, b))
  b.decks[0].shift()
  assert.equal(upgradeOutcomeKey(s, b), null)
  assert.equal(upgradeOutcomeKey(s, s), null)
})

test('v1.2 在 117034 第 22 手看见右下收灯的反击，48 平按家徽落败', () => {
  const stats = {}, saved = structuredClone(endgame)
  const path = plan(endgame, 3, { ...linked, stats })
  assert.equal(stats.visits, 40)
  assert.equal(stats.finalThree.length, 3)
  assert.ok(stats.completed > 0)
  const row = stats.finalThree[0]
  assert.ok(row.replyCount >= 2)
  assert.deepEqual(row.reply.slice(0, 2), ['swap:3:5', 'collect:5'])
  assert.equal(row.winRate, 0)
  assert.equal(row.meanMargin, 0)
  assert.equal(row.by, '已放家徽数')
  const last = row.reply.reduce(play, path.reduce(play, endgame))
  const end = plan(last, 3, linked).reduce(play, last)
  assert.deepEqual(end.ps.map(p => score(p).total), [48, 48])
  assert.deepEqual(result(end), { winner: 1, by: '已放家徽数' })
  assert.deepEqual(endgame, saved)
})

test('v1.2 隐藏牌顺序不影响固定轮数复核，换座不改变行动', () => {
  const concealed = structuredClone(endgame)
  for (const pile of [...concealed.decks, ...concealed.goods]) {
    for (let i = 1; i < pile.length; i++) pile[i] = 'hidden' + i
  }
  concealed.supply.fill('hidden')
  const swapped = { ...endgame, p: 1, first: 1, ps: endgame.ps.slice().reverse() }
  const a = {}, b = {}, c = {}
  const path = plan(endgame, 3, { ...linked, stats: a })
  assert.deepEqual(plan(concealed, 3, { ...linked, stats: b }), path)
  assert.deepEqual(plan(swapped, 3, { ...linked, stats: c }), path)
  assert.deepEqual(b.finalThree, a.finalThree)
  assert.deepEqual(c.finalThree, a.finalThree)
})

test('v1.2 共享根截止时间，没有完整批次时沿用根首选', t => {
  let expired = false, first
  t.mock.method(performance, 'now', () => expired ? 4000 : 0)
  const stats = { onCandidates: paths => { first = paths[0]; expired = true } }
  const path = plan(endgame, 3, { ...gameDifficulties[3].search, reviewFinalThree, stats })
  assert.equal(stats.completed, 0)
  assert.ok(stats.finalThree.every(v => v.winRate === null))
  assert.deepEqual(path, first)
})

test('两种策略独立，v1.2 对最后两手保留原高级行为', () => {
  assert.throws(() => plan(endgame, 3, { ...linked, defensive: true }), /分别/)
  const s = crafted()
  const a = {}, b = {}
  assert.deepEqual(plan(s, 3, { ...linked, stats: a }), plan(s, 3, { ...fixed, stats: b }))
  assert.deepEqual(a.replyCounts, b.replyCounts)
  assert.equal(a.finalThree, undefined)
  assert.equal(a.equivalentSkipped, undefined)
})

const positions = JSON.parse(readFileSync(new URL('../scripts/native-positions.json', import.meta.url)))
const position = turn => positions.find(p => p.turn === turn).state

test('v1.3 复核到自己的下一手结束，去程转归程时按实际顺序连走', () => {
  for (const [turn, order] of [[10,[1,0,0,1]], [11,[1,1]], [15,[1,0,1]]]) {
    const stats = {}
    plan(position(turn), 3, { ...fixed, reviewLinked, stats, reviewRounds: 5 })
    assert.deepEqual(stats.linked.seats, order)
    assert.equal(stats.linked.screenRounds, 2)
    assert.equal(stats.linked.batches, 3)
    assert.equal(stats.completed, 5)
    assert.ok(stats.linked.distinct > 0)
  }
})

test('v1.3 和 v1.4 不读取隐藏牌序，不改最后三手', () => {
  for (const hook of [{ reviewLinked }, { deepen }]) {
    const before = position(15), hidden = structuredClone(before)
    for (const pile of [...hidden.decks, ...hidden.goods]) pile.fill('hidden', 1)
    hidden.supply.fill('hidden')
    const run = state => {
      const rounds = []
      const path = plan(state, 3, { ...fixed, ...hook, stats: { onRound: r => rounds.push(r) } })
      return { path, rounds }
    }
    assert.deepEqual(run(before), run(hidden))
    assert.deepEqual(run(endgame).path, plan(endgame, 3, fixed))
  }
  assert.throws(() => plan(position(15), 3, { ...fixed, deepen, reviewLinked }), /分别/)
})

test('v1.4 逐层加深，稳定时提前交给终局复核', () => {
  const stats = {}
  plan(position(10), 3, { ...fixed, deepen, stats })
  assert.deepEqual(stats.iterative.layers.map(l => l.depth), [3,5])
  assert.equal(stats.iterative.reason, 'stable')
  assert.equal(stats.iterative.totalVisits, 39)
  assert.equal(stats.completed, fixed.reviewRounds)
})

test('v1.4 下一层超时时仍选上一层完整比较的首选', t => {
  let clock = 0
  t.mock.method(performance, 'now', () => clock)
  const root = {
    s: { turn: 9 }, visits: 0,
    moves: ['A','B'].map(id => ({ plan:{path:[id]}, sum:0, visits:0, outcomes:[] })),
  }
  const visit = (node, d) => {
    node.visits++
    node.moves[d === 3 ? 0 : 1].visits++
    if (d === 5) clock = 500
  }
  const stats = {}
  const out = deepen({ root, visit, depth:3, simulations:13, deadline:1000, timeMs:1000,
    stats, reviewPrefix: (s, path) => path[0] })
  assert.equal(stats.iterative.reason, 'cutoff')
  assert.equal(stats.iterative.layers.length, 1)
  assert.equal(out.moves[0].plan.path[0], 'A')
  assert.equal(out.visits, 13)
})
