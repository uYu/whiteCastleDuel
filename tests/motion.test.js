import { test } from 'node:test'
import assert from 'node:assert/strict'
import { actor, create, play, publicState } from '../web/engine.js'
import { motionPlan } from '../web/motion.js'

function opening() {
  return play(play(create({ seed: 583, first: 1 }), 'start:C204'), 'start:C202')
}
function queued(kind) {
  const s = opening()
  Object.assign(actor(s), { iron: 7, food: 7, pearl: 7 })
  s.queue = [{ kind }]
  return s
}
function changes(plan) {
  return Object.fromEntries(plan.deltas.map((d) => [d.key, d.amount]))
}

test('只在正向走一步时播放，起始牌归入选牌一方', () => {
  const s = create({ seed: 583, first: 1 })
  const next = play(s, 'start:C204')
  const plan = motionPlan(s, next)
  assert.equal(plan.trips[0].kind, 'lanternCard')
  assert.match(plan.trips[0].to[0], /red .*C204/)
  assert.deepEqual(changes(plan), { iron: 2, coin: 2, seal: 1, total: 3 })
  for (const [a, b] of [
    [null, s],
    [s, s],
    [next, s],
    [s, opening()],
  ])
    assert.equal(motionPlan(a, b), null)
})

test('放灯和收灯都使用实际移动的颜色，资源按实际结算提示', () => {
  const s = opening()
  const placed = play(s, 'put:1:coral')
  const plan = motionPlan(s, placed)
  assert.match(plan.trips[0].from, /blue .miniLamp.coral/)
  assert.match(plan.trips[0].to, /spot\|1/)
  assert.deepEqual(changes(plan), { iron: 1, seal: 1 })
  placed.phase = 'move'
  placed.turn = 12
  const back = motionPlan(placed, play(placed, 'collect:1')).trips[0]
  assert.equal(back.from, plan.trips[0].to)
  assert.equal(back.to, plan.trips[0].from)
  assert.equal(back.id, plan.trips[0].id)
})

test('分步支付确认后才移动牌或商品，联机只需可见的牌堆信息', () => {
  for (const [move, kind, from] of [
    ['buy:0', 'card', 'ref|d0'],
    ['goods:1', 'goods', 'product|goods|1'],
  ]) {
    const s = queued('trade')
    const pending = play(s, move)
    assert.equal(motionPlan(s, pending), null)
    const paid = play(pending, 'pay:0')
    const plan = motionPlan(publicState(pending), publicState(paid))
    assert.deepEqual(plan, motionPlan(pending, paid))
    assert.equal(plan.trips.length, 1)
    assert.equal(plan.trips[0].kind, kind)
    assert.ok(plan.trips[0].from.includes(from))
    assert.ok(plan.deltas.some((d) => d.amount < 0))
  }
})

test('升级翻转已持有的牌，取得灯笼牌使用补牌前的牌面', () => {
  const s = queued('up')
  actor(s).cards = ['C903']
  const flip = motionPlan(s, play(s, 'up:C903')).trips[0]
  assert.equal(flip.kind, 'upgrade')
  assert.deepEqual(flip.from, flip.to)
  const market = queued('combo')
  const taken = motionPlan(market, play(market, 'take:1')).trips[0]
  assert.equal(taken.kind, 'lanternCard')
  assert.equal(taken.id, market.lamps[1])
})

test('庭园、训练和晋升的棋子落在对应列和路线', () => {
  for (const [kind, id, location] of [
    ['garden', 'plant:1', 'plant|1'],
    ['train', 'train:0:0', 'train|0'],
    ['court', 'climb:1:2', 'step|1|2'],
  ]) {
    const s = queued(kind)
    const plan = motionPlan(s, play(s, id))
    const trip = plan.trips[0]
    assert.equal(trip.kind, 'pawn')
    assert.ok(trip.to.includes(location))
    if (kind === 'court') assert.match(trip.from, /courtier/)
    else assert.equal(changes(plan).clan, -1)
  }
})

test('换位时两块板分别从对方的落点出发', () => {
  const s = opening()
  actor(s).swap = 1
  const plan = motionPlan(s, play(s, 'swap:1:4'))
  const [a, b] = plan.trips
  assert.equal(a.from, b.to)
  assert.equal(a.to, b.from)
  assert.equal(a.id, s.actions[4])
  assert.equal(b.id, s.actions[1])
  assert.deepEqual(changes(plan), { swap: -1 })
})
