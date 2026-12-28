import { test } from 'node:test'
import assert from 'node:assert/strict'
import { actor, choices, create, play, publicState, sides, top } from '../web/engine.js'
import { actionSummary, decision, lampReward, priceText, shortfall, sideOptions } from '../web/guidance.js'

function action(spot = 0) {
  const s = create({ seed: 113 })
  s.phase = 'action'
  s.spot = spot
  s.left = [...sides[spot]]
  return s
}

test('两侧预览不消耗行动，缺资源的板块仍可兑换，取水只替代所选一侧', () => {
  const s = action()
  Object.assign(actor(s), { iron: 1, seal: 2 })
  const before = structuredClone(s)
  const [train, light] = sideOptions(s, choices(s))
  assert.deepEqual(s, before)
  assert.equal(train.reason, '差 1 铁')
  assert.equal(train.convertible, true)
  assert.equal(light.reason, '')
  const paid = play(s, 'exchange:iron')
  assert.deepEqual(sideOptions(paid, choices(paid))[0].cost, { iron: 2 })
  const well = play(s, train.well.id)
  assert.deepEqual(well.left, [light.ref])
  assert.deepEqual(play(well, 'back').left, s.left)
})

test('没有牌、家徽用尽及训练场已满显示不同原因', () => {
  const s = action(4)
  actor(s).training = Array(8).fill(0)
  assert.deepEqual(
    sideOptions(s, choices(s)).map((item) => item.reason),
    ['没有可升级的牌', '家徽用尽'],
  )
  const t = action()
  t.ps[t.first].training = [0, 0, 0, 0, 0, 1, 1, 1]
  assert.equal(sideOptions(t, choices(t))[0].reason, '训练场已满')
})

test('混付费用按资源池计算，未翻开的牌不影响费用提示', () => {
  const s = action(2)
  s.decks[0][0] = 'C1010'
  const p = actor(s)
  Object.assign(p, { seal: 1, coin: 0, pearl: 1 })
  assert.equal(shortfall(p, { mixed: 2, any: 2 }), '差 1 钱币或印、1 资源')
  const visible = publicState(s)
  const [deck] = sideOptions(visible, choices(visible))
  assert.equal(deck.reason, '差 1 钱币或印')
  assert.equal(deck.move, undefined)
  assert.equal(deck.well.id, 'well:d0')
  assert.deepEqual(sideOptions(visible, choices(visible)), sideOptions(s, choices(s)))
  s.decks[0] = []
  assert.equal(sideOptions(s, choices(s))[0].reason, '牌堆已空')
})

test('费用列表显示折扣，资源不足的选项不能提交', () => {
  const s = action()
  s.queue = [{ kind: 'garden', less: true }]
  actor(s).food = 1
  const { available, blocked } = decision(s)
  assert.deepEqual(
    available.map((m) => m.cost.food),
    [1, 1, 1],
  )
  assert.deepEqual(
    blocked.map((m) => m.cost.food),
    [4, 4, 4],
  )
  assert.equal(shortfall(actor(s), blocked[0].cost), '差 3 粮食')
  for (const m of blocked) assert.throws(() => play(s, m.id), /当前局面不能/)
  assert.equal(actor(play(s, available[0].id)).food, 0)
})

test('2 号位放红灯或白灯都按黑灯领奖，只有买旗帜牌才扣钱', () => {
  const s = play(play(create({ seed: 583, first: 1 }), 'start:C204'), 'start:C202')
  const before = structuredClone(s)
  const visible = publicState(s)
  const reward = lampReward(actor(visible), top(visible, 1))
  assert.deepEqual(reward, { gains: { iron: 1, seal: 1 }, note: '' })
  const [left, right] = sides[1].map((ref) => actionSummary(visible, ref))
  assert.equal(left.name, '点灯')
  assert.deepEqual(right, { name: '买旗帜牌', detail: '付 3 枚钱币' })
  for (const color of ['coral', 'ivory']) {
    const placed = play(s, 'put:1:' + color)
    assert.match(placed.log.at(-1).text, /2 号位/)
    assert.equal(top(placed, 1), color)
    for (const [k, n] of Object.entries(reward.gains)) assert.equal(actor(placed)[k] - actor(s)[k], n)
    assert.equal(actor(placed).coin, 3)
    assert.equal(actor(play(placed, 'act:d0')).coin, 0)
  }
  assert.deepEqual(s, before)
})

test('收灯预览计入资源上限，钱币和大名印超限时提示弃掉的数量', () => {
  const s = create({ seed: 583 })
  s.phase = 'move'
  s.turn = 12
  s.spots[1] = ['coral', 'black']
  Object.assign(actor(s), { iron: 7, coin: 7, seal: 3, lamps: ['C202'] })
  const { gains, note } = lampReward(actor(s), top(s, 1))
  assert.deepEqual(gains, { iron: 0, seal: 1 })
  assert.match(note, /铁最多存 7/)
  assert.match(note, /弃掉 1 枚/)
  const next = play(s, 'collect:1')
  assert.match(next.log.at(-1).text, /2 号位/)
  assert.equal(actor(next).iron, 7)
  assert.equal(actor(next).seal, 4)
  assert.equal(next.queue[0].kind, 'discard')
})

test('预览只读公开牌面，混付、折扣和空牌堆都有文字提示', () => {
  const s = action(2)
  s.decks[0][0] = 'C1010'
  assert.deepEqual(actionSummary(publicState(s), 'd0'), { name: '买武器牌', detail: '付 2 枚钱币或大名印' })
  assert.equal(priceText({ any: 1, mixed: 2 }), '1 份任意资源和 2 枚钱币或大名印')
  assert.equal(priceText({ any: 0, seal: 1 }), '1 枚大名印')
  s.decks[0] = []
  assert.equal(actionSummary(s, 'd0').name, '取水')
  for (let i = 0; i < 6; i++) assert.ok(actionSummary(s, 'a' + i).detail)
})
