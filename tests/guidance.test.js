import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  actor,
  choices,
  create,
  db,
  play,
  publicState,
  replay,
  scrollText,
  shortCard,
  sides,
  spec,
  top,
} from '../web/engine.js'
import { actionSummary, canUndoLastMove, choiceDetails, decision, lampReward, priceText, shortfall, sideOptions } from '../web/guidance.js'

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
  assert.equal(train.reason, '还差 1 块铁')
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
  assert.equal(shortfall(p, { mixed: 2, any: 2 }), '还差 1 枚钱币或大名印、1 份任意资源')
  const visible = publicState(s)
  const [deck] = sideOptions(visible, choices(visible))
  assert.equal(deck.reason, '还差 1 枚钱币或大名印')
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
  assert.equal(shortfall(actor(s), blocked[0].cost), '还差 3 份粮食')
  for (const m of blocked) assert.throws(() => play(s, m.id), /当前局面不能/)
  assert.equal(actor(play(s, available[0].id)).food, 0)
})

test('放灯提示和行动记录使用同一组棋盘方位，不把灯位编号当成数量', () => {
  const s = play(play(create({ seed: 583, first: 1 }), 'start:C204'), 'start:C202')
  const moves = choices(s)
  for (const [i, place] of ['最上方', '中排左侧', '中排右侧', '底排左侧', '底排中间', '底排右侧'].entries()) {
    const move = moves.find((m) => m.id.startsWith('put:' + i + ':'))
    assert.ok(move.title.startsWith('在' + place + '放下'))
    assert.ok(play(s, move.id).log.at(-1).text.startsWith(move.title))
  }
})

test('中排左侧放红灯或白灯都按黑灯领奖，只有买旗帜牌才扣钱', () => {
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
    assert.match(placed.log.at(-1).text, /在中排左侧放下/)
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
  assert.match(next.log.at(-1).text, /从中排左侧收回黑灯/)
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

test('武器牌将买牌费用、卷轴费用、升级效果分开表述', () => {
  const card = db.C1008
  assert.equal(shortCard(card.id), '武器牌')
  assert.equal(spec(card.price), '1 枚钱币或大名印')
  assert.equal(scrollText(card.id), '再支付 1 份任意资源，获得 3 枚大名印')
  assert.equal(spec(card.upgraded), '1 把武士刀')
  assert.equal(scrollText('C901'), '获得 2 枚大名印')
  for (const c of Object.values(db).filter((c) => c.price)) {
    assert.doesNotMatch(scrollText(c.id), /undefined|×|→|钱币或印/)
  }
})

test('买牌预览与支付时显示同一张公开牌，卷轴的额外费用和升级图标各自列出', () => {
  const s = action(1)
  s.decks[0][0] = 'C1008'
  Object.assign(actor(s), { coin: 1, seal: 1, food: 1, iron: 1 })
  const before = structuredClone(s)
  const move = choices(s).find((m) => m.id === 'act:d0')
  const detail = choiceDetails(s, move)
  assert.deepEqual(detail, {
    title: '武器牌',
    scroll: '再支付 1 份任意资源，获得 3 枚大名印',
    score: { katana: 1 },
  })
  assert.deepEqual(s, before)
  const pending = play(s, move.id)
  assert.deepEqual(choiceDetails(publicState(pending), pending.queue[0].move), detail)
  assert.deepEqual(actor(play(pending, 'back')), actor(s))
  const paid = play(pending, choices(pending).find((m) => m.bill?.coin).id)
  const scroll = play(paid, 'use')
  assert.deepEqual(choiceDetails(scroll, scroll.queue[0].move), { title: '武器牌的卷轴', effect: '获得 3 枚大名印' })
})

test('行动列表分别预告即时奖励、庭园图标和晋升后的旗帜分值', () => {
  const s = action()
  Object.assign(actor(s), { iron: 2, pearl: 2, food: 2 })
  for (const kind of ['train', 'garden', 'court']) {
    s.queue = [{ kind }]
    const { available, blocked } = decision(s)
    for (const m of [...available, ...blocked]) {
      const detail = choiceDetails(s, m)
      assert.ok(detail.effect)
      if (kind === 'garden') assert.equal(spec(detail.score), m.info)
      if (kind === 'court') assert.equal(detail.flagValue, 1)
      if (kind === 'train') assert.equal(detail.title, m.title)
    }
  }
})

test('贸易选项都不可用时，注明缺口对应的商品且考虑卷轴折扣', () => {
  const s = action()
  s.queue = [{ kind: 'trade' }]
  assert.equal(decision(s).reason, '换取普通商品还差 2 份任意资源')
  s.queue[0].less = true
  assert.equal(decision(s).reason, '换取普通商品还差 1 份任意资源')
  actor(s).food = 1
  assert.equal(decision(s).reason, '')
})

test('选好支付组合后才记录成交，费用和卷轴奖励各出现一次', () => {
  const s = action(1)
  s.decks[0][0] = 'C1008'
  Object.assign(actor(s), { coin: 1, seal: 1, food: 1, iron: 1, pearl: 0 })
  const price = play(s, 'act:d0')
  assert.equal(price.log.at(-1).intermediate, true)
  const paid = play(price, choices(price).find((m) => m.bill?.coin).id)
  const fee = play(paid, 'use')
  const used = play(fee, choices(fee).find((m) => m.bill?.food).id)
  assert.deepEqual(
    used.log.filter((l) => !l.intermediate).map((l) => [l.text, l.change]),
    [
      ['买下了武器牌', '支付 1 枚钱币'],
      ['使用了武器牌的卷轴', '支付 1 份粮食，获得 3 枚大名印'],
    ],
  )
  assert.equal(used.log.length, 4)
})

test('本机只能撤销当前玩家本回合内的操作', () => {
  const local = { config: { mode: 'local' } }
  const opening = play(play(create({ seed: 583, first: 1 }), 'start:C204'), 'start:C202')
  assert.equal(canUndoLastMove(opening, local), false)
  const placed = play(opening, 'put:1:coral')
  const bought = play(placed, 'act:d0')
  assert.equal(canUndoLastMove(placed, local), true)
  assert.equal(canUndoLastMove(bought, local), false)
  assert.equal(canUndoLastMove(placed, { config: { mode: 'bot' } }), false)
  assert.equal(canUndoLastMove(placed, { config: { mode: 'online' } }), false)
})

test('人机撤销不会退过电脑的行动、去程与归程的分界或终局', () => {
  const local = { config: { mode: 'bot' } }
  const s = create({ seed: 583, first: 1 })
  s.phase = 'move'
  s.turn = 11
  const placed = play(s, 'put:1:coral')
  assert.equal(canUndoLastMove(placed, local), true)
  placed.phase = 'finish'
  placed.queue = []
  const returning = play(placed, 'end')
  assert.equal(returning.p, placed.p)
  assert.equal(canUndoLastMove(returning, local), false)
  const collected = play(returning, 'collect:1')
  assert.equal(canUndoLastMove(collected, local), true)
  assert.equal(canUndoLastMove({ ...collected, phase: 'done' }, local), false)
  assert.equal(canUndoLastMove({ ...collected, p: 1 }, { config: { mode: 'local' } }), false)
})

test('先兑换再放灯，逐步撤销能退回大名印，但不能退到选起始牌', () => {
  const config = { mode: 'bot', seed: 1, first: 0 }
  const moves = ['start:C203', 'start:C205']
  const before = replay(config, moves)
  for (const key of ['food', 'iron', 'pearl']) {
    const local = { config, moves: [...moves, 'exchange:' + key, 'put:0:coral'] }
    const undo = () => {
      assert.equal(canUndoLastMove(replay(config, local.moves), local), true)
      local.moves.pop()
      return replay(config, local.moves)
    }
    const exchanged = undo()
    assert.equal(actor(exchanged).seal, actor(before).seal - 2)
    assert.equal(actor(exchanged)[key], actor(before)[key] + 1)
    local.undoUsed = true // Older saves carried this flag after one undo.
    const restored = undo()
    assert.deepEqual(restored, before)
    assert.equal(canUndoLastMove(restored, local), false)
  }
})

test('补牌后可撤销之后的兑换，但不能撤销已翻出新牌的购买', () => {
  const config = { mode: 'bot', seed: 3, first: 0 }
  const moves = ['start:C205', 'start:C203', 'put:5:coral', 'act:d2']
  const bought = replay(config, moves)
  assert.equal(canUndoLastMove(bought, { config }), false)
  const paid = play(bought, 'exchange:food')
  assert.equal(canUndoLastMove(paid, { config }), true)
  assert.equal(canUndoLastMove(replay(config, moves), { config }), false)
})

test('购买、换商品、取灯笼牌只在真正补出新牌时阻止撤销', () => {
  const local = { config: { mode: 'local' } }
  for (const [kind, move] of [['trade', 'buy:0'], ['trade', 'goods:0'], ['take', 'take:0']]) {
    for (const refill of [true, false]) {
      const s = action()
      s.queue = [{ kind }]
      Object.assign(actor(s), { food: 7, iron: 7, pearl: 7, coin: 5, seal: 5 })
      if (!refill) {
        s.decks[0].length = 1
        s.goods[0].length = 1
        s.supply = []
      }
      let next = play(s, move)
      if (kind === 'trade') {
        assert.equal(canUndoLastMove(next, local), true)
        next = play(next, 'pay:0')
      }
      assert.equal(canUndoLastMove(next, local), !refill, move)
    }
  }
})
