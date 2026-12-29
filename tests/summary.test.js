import { summaryView } from '../web/summary.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { choices, create, play, publicState, replay, resourcePoints, score } from '../web/engine.js'
import { activeAction, scoreBreakdown } from '../web/guidance.js'

test('每种资源独立计分，零个图标也有完整的来源明细', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map(resourcePoints), [0, 0, 0, 1, 1, 1, 1, 2])
  const game = create()
  Object.assign(game.ps[0], { food: 3, iron: 7, pearl: 2 })
  const summary = scoreBreakdown(game, 0)
  assert.equal(summary.score.total, 3)
  assert.deepEqual(summary.points, [])
  for (const row of Object.values(summary.icons)) {
    assert.deepEqual(row, { cards: 0, garden: 0, goods: 0, pending: 0 })
  }
})

test('区分已升级和待升级的牌，每枚庭园家徽、商品和金扇分别计入', () => {
  const game = create({ promo: true })
  const p = game.ps[1]
  Object.assign(p, {
    cards: ['C902', 'C1003', 'C802', 'C900', 'C1005', 'C800'],
    up: ['C902', 'C1003', 'C802'],
    garden: [2, 2, 3, 5],
    goods: ['M04', 'X01', 'M02', 'X02'],
    training: [0, 1, 1],
    step: 4,
  })
  const before = structuredClone(game)
  const summary = scoreBreakdown(publicState(game), 1)
  assert.deepEqual(game, before)
  assert.deepEqual(summary.icons, {
    flag: { cards: 3, garden: 2, goods: 2, pending: 2 },
    katana: { cards: 1, garden: 0, goods: 1, pending: 1 },
    kabuto: { cards: 1, garden: 0, goods: 1, pending: 1 },
    blue: { cards: 2, garden: 1, goods: 0, pending: 1 },
    white: { cards: 0, garden: 3, goods: 0, pending: 0 },
    endPoints: { cards: 0, garden: 0, goods: 10, pending: 0 },
  })
  assert.deepEqual(summary.score, score(p))
  assert.deepEqual(summary.score.parts, [0, 14, 2, 10, 9, 0, 0, 10])
  for (const [key, { cards, garden, goods }] of Object.entries(summary.icons)) {
    assert.equal(cards + garden + goods, summary.score[key])
  }
})

test('开局与取水所得的即时分按玩家和时间显示，重放可重建旧记录', () => {
  const config = { seed: 583, first: 1 }
  const moves = ['start:C204', 'start:C202', 'put:1:coral', 'well:a2', 'gain:points', 'well:d0', 'gain:points']
  const game = replay(config, moves)
  const expected = [
    { turn: 0, text: '从水井领取奖励', points: 1 },
    { turn: 0, text: '从水井领取奖励', points: 1 },
  ]
  assert.deepEqual(scoreBreakdown(game, 0).points, [{ turn: -1, text: '选择了红灯初始牌', points: 3 }])
  assert.deepEqual(scoreBreakdown(game, 1).points, expected)
  assert.equal('points' in game.log[2], false)
  delete game.log[4].points
  assert.deepEqual(scoreBreakdown(game, 1).points, expected.slice(1))
  assert.equal(scoreBreakdown(game, 1).score.parts[0], 2)
  assert.deepEqual(scoreBreakdown(replay(config, moves), 1).points, expected)
})

test('卷轴在选定支付方式后才加分，翻面后图标从待升级转为已计入', () => {
  const game = create({ first: 1 })
  game.phase = 'action'
  game.left = ['a0']
  game.queue = [{ kind: 'scroll', id: 'C900' }, { kind: 'up', n: 1 }]
  Object.assign(game.ps[0], { cards: ['C900'], iron: 1, food: 1 })
  const paying = play(game, 'use')
  assert.deepEqual(scoreBreakdown(paying, 0).points, [])
  const paid = play(paying, choices(paying).find((m) => m.bill?.iron).id)
  const before = scoreBreakdown(paid, 0)
  assert.deepEqual(before.points, [{ turn: 0, text: '使用了旗帜牌的卷轴', points: 3 }])
  assert.equal(before.icons.flag.pending, 2)
  assert.equal(before.score.total, 3)
  const after = scoreBreakdown(play(paid, 'up:C900'), 0)
  assert.deepEqual(after.points, before.points)
  assert.deepEqual(after.icons.flag, { cards: 2, garden: 0, goods: 0, pending: 0 })
  assert.equal(after.score.total, 5)
})

const opening = { seed: 583, first: 1 }
const placement = ['start:C204', 'start:C202', 'put:1:coral']

test('卷轴触发的基础训练记录原牌和折扣实付，不依赖翻出的新牌或日志中文', () => {
  const config = { first: 0, seed: 11, promo: true }
  const moves = [
    'start:C203', 'start:C201', 'put:4:coral', 'act:a5', 'buy:0', 'pay:0', 'use',
    'well:a4', 'gain:coin', 'end', 'put:5:ivory', 'act:d2', 'use', 'train:0:0',
  ]
  const game = replay(config, moves)
  const visible = JSON.parse(JSON.stringify(publicState(game)))
  for (const entry of visible.log) entry.text = entry.change = ''
  assert.deepEqual(scoreBreakdown(visible, 1).history.at(-1), {
    turn: 1, text: '', change: '', training: 0, paid: { iron: 1 }, gained: { coin: 2 },
    cause: '折纸牌卷轴', originCard: 'C806',
  })
  assert.notEqual(game.decks[2][0], 'C806')
  assert.equal(scoreBreakdown(game, 0).history.some((r) => r.training != null), false)
})

test('行动换位后仍能追溯训练、晋升和升级，兑换与另一侧行动不串入来源', () => {
  const game = replay(opening, placement)
  game.actions[2] = 'A05'
  game.yards[1] = 'E02'
  Object.assign(game.ps[1], { iron: 5, seal: 3, step: 6, cards: ['C905'] })
  const next = ['act:a2', 'exchange:food', 'train:1:0', 'climb:0:7', 'up:C905', 'well:d0', 'gain:food']
    .reduce(play, game)
  next.actions[2] = 'A06'
  const [exchange, train, climb, upgrade, well] = scoreBreakdown(next, 1).history.slice(2)
  assert.equal(exchange.cause, undefined)
  assert.deepEqual(exchange.paid, { seal: 2 })
  assert.deepEqual(exchange.gained, { food: 1 })
  assert.equal(train.training, 1)
  assert.equal(train.cause, '训练行动')
  assert.equal(climb.step, 7)
  assert.match(climb.cause, /精英训练奖励/)
  assert.equal(upgrade.upgrade, 'C905')
  assert.match(upgrade.cause, /精英训练奖励.*晋升到第 7 格/)
  assert.equal(well.cause, undefined)
})

test('两次选择付款并返回后只记实际收支，超出上限的弃币逐笔计入', () => {
  const game = replay(opening, placement)
  game.decks[0] = ['C1008', 'C906']
  Object.assign(game.ps[1], { coin: 5, seal: 5 })
  const next = [
    'act:d0', 'back', 'act:d0', 'pay:0', 'use', 'back', 'use', 'pay:0', 'discard:coin', 'discard:seal',
  ].reduce(play, game)
  const history = scoreBreakdown(next, 1).history.slice(2)
  assert.deepEqual(history.map((r) => [r.paid, r.gained]), [
    [{ seal: 1 }, {}], [{ pearl: 1 }, { seal: 3 }], [{ coin: 1 }, {}], [{ seal: 1 }, {}],
  ])
  assert.equal(history.at(-1).originCard, 'C1008')
})

test('旧日志只取可核对的即时分，重放后还原完整结构化收支', () => {
  const game = replay(opening, placement)
  const legacy = game.log.map(({ p, turn, text, change, points }) => ({ p, turn, text, change, points }))
  const old = { ...game, log: legacy }
  assert.deepEqual(scoreBreakdown(old, 1).history, [])
  assert.deepEqual(scoreBreakdown(old, 0).history[0].gained, { points: 3 })
  assert.deepEqual(scoreBreakdown(game, 0).history[0].gained, { points: 3, iron: 2, coin: 2, seal: 1 })
})

test('完整对局的每笔收支和每个计分来源按玩家逐一对得上', () => {
  for (const seed of [7, 8, 9]) {
    let game = create({ seed, promo: true })
    let x = seed
    while (game.phase !== 'done' && game.log.length < 500) {
      const moves = choices(game)
      x = (Math.imul(1664525, x) + 1013904223) >>> 0
      game = play(game, moves[Math.floor(x / 4294967296 * moves.length)].id)
    }
    assert.equal(game.phase, 'done')
    game.ps.forEach((p, seat) => {
      const { history } = scoreBreakdown(game, seat)
      for (const key of ['coin', 'seal', 'food', 'iron', 'pearl', 'points', 'swap']) {
        const net = history.reduce((sum, r) => sum + (r.gained[key] || 0) - (r.paid[key] || 0), 0)
        assert.equal(net, p[key], key)
      }
      const values = (k) => history.filter((r) => r[k] != null).map((r) => r[k])
      for (const key of ['training', 'garden', 'goods']) assert.deepEqual(values(key), p[key])
      assert.deepEqual(values('upgrade'), p.up)
      assert.equal(values('step').at(-1) || 0, p.step)
    })
  }
})

test('左侧行动板块保留到奖励处理完，返回、重新选择和完成后及时清除', () => {
  const game = replay(opening, placement)
  assert.equal(activeAction(game), null)
  const light = play(game, 'act:a2')
  const source = { ref: 'a2', side: '左侧', tile: 'A06', card: null, well: false, rootCard: null }
  assert.deepEqual(activeAction(light), source)
  assert.equal(activeAction(play(light, 'back')), null)
  assert.equal(activeAction(play(light, 'light:black')), null)
  Object.assign(light.ps[light.p], { coin: 5, seal: 5 })
  const discard = play(light, 'light:black')
  assert.deepEqual(activeAction(discard), source)
  assert.equal(activeAction(play(discard, 'discard:coin')), null)
})

test('牌堆补牌后仍指向已买的原牌，分步支付卷轴费用可返回重选', () => {
  const game = replay(opening, placement)
  game.decks[0] = ['C1008', 'C906']
  const source = { ref: 'd0', side: '右侧', tile: null, card: 'C1008', well: false, rootCard: 'C1008' }
  const price = play(game, 'act:d0')
  assert.deepEqual(activeAction(price), source)
  assert.equal(activeAction(play(price, 'back')), null)
  const scroll = play(price, 'pay:0')
  assert.equal(scroll.decks[0][0], 'C906')
  assert.deepEqual(activeAction(scroll), source)
  const fee = play(scroll, 'use')
  assert.deepEqual(activeAction(fee), source)
  assert.deepEqual(activeAction(play(fee, 'back')), source)
  assert.equal(activeAction(play(fee, 'pay:0')), null)
})

test('卷轴触发贸易再买牌时显示当前处理的牌，取消支付后恢复上一张牌', () => {
  const game = replay(opening, placement)
  game.decks[0] = ['C905', 'C1006', 'C1008']
  const trade = play(play(game, 'act:d0'), 'use')
  const original = { ref: 'd0', side: '右侧', tile: null, card: 'C905', well: false, rootCard: 'C905' }
  const nested = { ...original, card: 'C1006' }
  assert.deepEqual(activeAction(trade), original)
  const price = play(trade, 'buy:0')
  assert.deepEqual(activeAction(price), nested)
  assert.deepEqual(activeAction(play(price, 'back')), original)
  const scroll = play(price, 'pay:0')
  assert.deepEqual(activeAction(scroll), nested)
  const reward = play(scroll, 'use')
  assert.deepEqual(activeAction(publicState(reward)), nested)
  const left = play(reward, 'take:0')
  assert.equal(activeAction(left), null)
  assert.equal(activeAction(play(left, 'act:a2')).card, null)
})

test('用水井代替侧位和卷轴自带的两次取水有不同来源，回放与联机一致', () => {
  const history = [...placement, 'well:d0']
  const game = replay(opening, history)
  const well = { ref: 'd0', side: '右侧', tile: null, card: null, well: true, rootCard: null }
  assert.deepEqual(activeAction(JSON.parse(JSON.stringify(publicState(game)))), well)
  assert.equal(activeAction(play(game, 'gain:points')), null)
  const retry = play(game, 'back')
  assert.equal(activeAction(retry), null)
  retry.decks[0] = ['C906']
  const first = play(play(retry, 'act:d0'), 'use')
  const source = { ...well, card: 'C906', rootCard: 'C906', well: false }
  assert.deepEqual(activeAction(first), source)
  const second = play(first, 'gain:points')
  assert.deepEqual(activeAction(second), source)
  assert.equal(activeAction(play(second, 'gain:points')), null)
})

test('先做右侧后，左侧训练送的牌与两次自选奖励仍归到原训练板块', () => {
  const game = replay(opening, [...placement, 'well:d0', 'gain:points'])
  game.actions[2] = 'A05'
  game.yards[1] = 'E04'
  game.ps[game.p].iron = 5
  game.decks[0] = ['C1009', 'C901']
  const training = play(game, 'act:a2')
  const free = play(training, 'train:1:1')
  const source = { ref: 'a2', side: '左侧', tile: 'A05', card: null, well: false, rootCard: null }
  assert.deepEqual(activeAction(free), source)
  const scroll = play(free, 'buy:0')
  const first = play(scroll, 'use')
  const second = play(first, 'gain:food')
  for (const step of [scroll, first, second]) {
    assert.deepEqual(activeAction(step), { ...source, card: 'C1009' })
  }
  const done = play(second, 'gain:iron')
  assert.equal(done.phase, 'finish')
  assert.equal(activeAction(done), null)
  assert.equal(activeAction(play(done, 'end')), null)
})

test('总览列出当前图标、来源与未升级的牌，筛选后完整牌册仍可从同一页打开', () => {
  const s = create()
  Object.assign(s.ps[0], {
    cards: ['C902', 'C900', 'C802'], up: ['C902'], goods: ['M04'],
    lamps: ['C201'], step: 4, path: 0,
  })
  const view = (tab, seat = 0) => summaryView(s, { tab, seat, people: ['你', '电脑'], promo: true, largeMat: '' })
  assert.match(view('score'), /旗帜 5，查看来源/)
  assert.match(view('score'), /5 面旗帜 × 每面 2 分/)
  const filtered = view('flag')
  assert.match(filtered, /已升级的牌 \+3/)
  assert.match(filtered, /商品 \+2/)
  assert.match(filtered, /未升级的牌还可提供 2 面旗帜/)
  assert.match(filtered, /data-owned="C900"/)
  assert.doesNotMatch(filtered, /data-owned="C802"/)
  assert.match(filtered, /summary\|0\|cards/)
  for (const id of ['C902', 'C900', 'C802', 'C201']) assert.ok(view('cards').includes('data-owned="' + id + '"'))
  assert.match(view('endPoints', 1), /还没有金扇/)
  assert.match(view('compare'), /预计总分/)
  s.phase = 'done'
  assert.match(view('compare'), /最终总分/)
})
