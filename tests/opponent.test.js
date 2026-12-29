import { test } from 'node:test'
import assert from 'node:assert/strict'
import { choices, play, publicState, replay } from '../web/engine.js'
import { opponentStep, opponentPace } from '../web/opponent.js'
import { arrowPath } from '../web/motion.js'

const config = { first: 0, seed: 11, promo: true }
const moves = ['start:C203', 'start:C201', 'put:4:coral', 'act:a5', 'buy:0', 'pay:0',
  'use', 'well:a4', 'gain:coin', 'end', 'put:5:ivory', 'act:d2', 'use', 'train:0:0']
const guide = (s, id) => opponentStep(s, choices(s).find(m => m.id === id))

test('箭头从灯位到原牌，再从已购牌到训练场。联机只需公开牌面', () => {
  let s = replay(config, [])
  const steps = moves.map(id => {
    const step = guide(s, id)
    assert.deepEqual(guide(publicState(s), id), step)
    s = play(s, id)
    return step
  })
  assert.match(steps[10].to, /spot\|5/)
  assert.equal(steps[11].from, steps[10].to)
  assert.match(steps[11].to, /ref\|d2/)
  assert.match(steps[11].title, /右侧/)
  assert.equal(steps[11].card, 'C806')
  assert.notEqual(steps[11].card, s.decks[2][0])
  assert.equal(steps[12].card, steps[11].card)
  assert.ok(steps[13].from[0].includes('C806'))
  assert.match(steps[13].to, /train\|0/)
  assert.equal(steps[13].card, 'C806')
  assert.match(steps[7].to, /water/)
  assert.equal(steps[8].from, steps[7].to)
  assert.match(steps[8].to, /coin/)
})

test('支付阶段显示费用和原始牌面，付款后才播放移动', () => {
  const s = replay(config, moves.slice(0, 4))
  const buy = guide(s, 'buy:0')
  const pending = play(s, 'buy:0')
  const payment = guide(pending, 'pay:0')
  assert.match(buy.from, /ref\|a5/)
  assert.equal(buy.card, payment.card)
  assert.equal(buy.to, payment.to)
  assert.equal(buy.from, payment.from)
  assert.match(payment.detail, /支付 1 份珍珠母、1 枚大名印/)
  assert.ok(opponentPace(310, buy, pending.log.at(-1)) < opponentPace(310, payment))
  assert.ok(opponentPace(310, payment, play(pending, 'pay:0').log.at(-1)) > 1000)
  assert.ok(opponentPace(850, buy) > opponentPace(310, buy))
  assert.equal(opponentPace(60, buy), 60)
})

test('接壤的格子由上方绕行，远端箭头停在目标外沿，同位置没有虚假箭头', () => {
  const a = { x: 40, y: 100, width: 40, height: 40 }
  assert.equal(arrowPath(a, a), '')
  assert.match(arrowPath(a, { ...a, x: 80 }), / C.*80,68$/)
  for (const p of [{ ...a, x: 240 }, { ...a, y: 260 }, { ...a, x: 0, y: 240 }]) {
    const line = arrowPath(a, p)
    assert.match(line, / q/)
    assert.doesNotMatch(line, /NaN|Infinity/)
  }
})
