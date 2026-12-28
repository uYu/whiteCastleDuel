import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  create,
  choices,
  play,
  publicState,
  replay,
  result,
  phase,
  score,
  actor,
  db,
  colors,
  income,
  top,
  remaining,
  sides,
} from '../web/engine.js'
import { plan } from '../web/bot.js'

const run = (s, ...moves) => moves.reduce(play, s)
const has = (s, id) => choices(s).some((m) => m.id === id)
function start(seed = 1) {
  let s = create({ seed, first: 0 })
  for (let i = 0; i < 2; i++) s = play(s, choices(s)[0].id)
  return s
}
function request(kind, items = {}) {
  const s = start()
  s.phase = 'action'
  s.left = ['a1']
  s.queue = [{ kind }]
  Object.assign(actor(s), items)
  return s
}
test('99 个组件、可选扩展、牌堆可见性、后手先选', () => {
  assert.equal(Object.keys(db).length, 99)
  const s = create({ first: 0 })
  assert.equal(s.p, 1)
  const card = s.starts[0],
    selected = play(s, 'start:' + card)
  assert.deepEqual(selected.ps[1].lamps, [card])
  for (const [k, n] of Object.entries(db[card].initial)) assert.equal(selected.ps[1][k], n)
  assert.equal(s.starts.length, 3)
  assert.equal(selected.p, 0)
  assert.equal(selected.starts.length, 2)
  assert.deepEqual(
    s.goods.map((g) => g.length),
    [3, 3],
  )
  assert.deepEqual(
    create({ promo: true }).goods.map((g) => g.length),
    [4, 4],
  )
  const visible = publicState(s)
  assert.equal(visible.supply.filter(Boolean).length, 0)
  assert.deepEqual(
    visible.decks.map((d) => d.filter(Boolean).length),
    [1, 1, 1],
  )
  assert.equal(visible.decks.flat().length, 36)
  assert.equal(visible.seed, undefined)
})
test('去程空位与叠放、被覆盖颜色、反向收灯与相邻顺序', () => {
  let s = start()
  s.bases[0] = 'L01'
  actor(s).lamps = []
  actor(s).iron = 0
  assert.throws(() => play(s, 'put:0:black'))
  const next = play(s, 'put:0:coral')
  assert.equal(actor(next).iron, 1)
  assert.deepEqual(next.left, sides[0])
  assert.equal(actor(next).tokens.coral, 1)
  s.spots[0] = ['ivory']
  assert.ok(has(s, 'put:0:black'))
  s.spots[0].push('coral')
  assert.ok(!has(s, 'put:0:ivory'))
  assert.ok(!has(s, 'put:0:coral'))
  s.spots[0].push('black')
  assert.ok(!choices(s).some((x) => x.id.startsWith('put:0:')))
  s.turn = 12
  const r = play(s, 'collect:0')
  assert.equal(top(r, 0), 'coral')
  assert.equal(actor(r).tokens.black, 3)
  assert.equal(actor(r).iron, 1)
  assert.throws(() => play(s, 'collect:2'))
})
test('换位每回合限一次，进水井后可返回，放弃两侧分别领奖', () => {
  let s = start()
  actor(s).swap = 2
  const copy = s.actions.slice()
  s = play(s, 'swap:1:5')
  assert.equal(s.actions[5], copy[1])
  assert.equal(actor(s).swap, 1)
  assert.throws(() => play(s, 'swap:0:3'))
  s = play(s, choices(s).find((x) => x.id.startsWith('put:0')).id)
  const before = actor(s).points
  s = run(s, 'well:a1', 'back', 'well:a1', 'gain:points', 'well:a0', 'gain:points')
  assert.equal(actor(s).points, before + 2)
  assert.equal(phase(s), 'finish')
  s.turn = 11
  assert.equal(play(s, 'end').p, s.p)
})
test('购买、混合支付与卷轴另付分开，升级含刚买到的牌', () => {
  let s = request('buy', { coin: 2, seal: 2 })
  s.decks[0] = ['C1010']
  s = play(s, 'buy:0')
  assert.equal(phase(s), 'pay')
  assert.equal(choices(s).filter((m) => m.bill).length, 3)
  const bill = choices(s).find((x) => x.bill?.coin === 1)
  s = run(s, bill.id, 'use', 'up:C1010')
  assert.equal(actor(s).coin, 1)
  assert.equal(actor(s).seal, 0)
  assert.deepEqual(actor(s).up, ['C1010'])
  assert.equal(score(actor(s)).kabuto, 1)
  assert.equal(phase(s), 'action')
})
test('多选资源、钱印上限、灯笼补牌与立即激活', () => {
  let s = request('combo', { lamps: [], food: 6, coin: 6, seal: 4 })
  s.lamps[0] = 'C603'
  s.supply = ['C601']
  s = play(s, 'take:0')
  assert.equal(actor(s).food, 7)
  assert.equal(phase(s), 'discard')
  assert.equal(s.lamps[0], 'C601')
  s = play(s, 'discard:seal')
  assert.equal(actor(s).coin, 7)
  assert.equal(actor(s).seal, 3)
  assert.deepEqual(income(actor(s), 'coral'), { food: 1, coin: 1 })
  s = request('free', { seal: 0, coin: 1, iron: 0, food: 6, pearl: 0 })
  s.decks[1] = ['C802']
  s = run(s, 'buy:1', 'use', 'gain:food', 'gain:iron', 'gain:pearl')
  assert.deepEqual([actor(s).food, actor(s).iron, actor(s).pearl], [7, 1, 1])
})
test('庭园同列双占、家徽耗尽、训练场共享容量、首登锁定路线', () => {
  let s = request('garden', { food: 7, garden: [0] })
  s.gardens[0] = 'G08'
  s = play(s, 'plant:0')
  assert.deepEqual(actor(s).garden, [0, 0])
  s.queue = [{ kind: 'garden' }]
  assert.ok(!has(s, 'plant:0'))
  actor(s).training = [0, 0, 0, 1, 1, 1]
  assert.equal(remaining(actor(s)), 0)
  assert.ok(!has(s, 'plant:1'))
  s = request('train', { iron: 7, training: [1] })
  s.ps[1].training = [1, 1]
  assert.ok(!has(s, 'train:1:0'))
  s = request('court', { pearl: 7, swap: 0 })
  s.paths[1] = ['S02', 'S03']
  s = play(s, 'climb:1:2')
  assert.equal(s.ps[1].path, 0)
  assert.equal(phase(s), 'take')
  assert.equal(actor(s).pearl, 2)
  assert.equal(actor(s).swap, 0)
  s.queue = [{ kind: 'court' }]
  assert.ok(!has(s, 'climb:0:3'))
})
test('精英训练连锁折扣、贸易资源混付、商品耗尽', () => {
  let s = request('train', { iron: 6, food: 2, pearl: 1, seal: 0, coin: 0 })
  s.yards[1] = 'E01'
  s.goods[1] = ['X01']
  s = run(s, 'train:1:0', 'goods:1')
  if (phase(s) === 'pay') s = play(s, 'pay:0')
  assert.deepEqual(actor(s).goods, ['X01'])
  assert.equal(actor(s).iron + actor(s).pearl + actor(s).food, 0)
  s.queue = [{ kind: 'trade' }]
  actor(s).food = 7
  assert.ok(!has(s, 'goods:1'))
})
test('每张影响力牌都能从卷轴结算到下一项行动', () => {
  for (const x of Object.values(db).filter((x) => x.price)) {
    let s = request('free', { coin: 3, seal: 3, food: 5, iron: 5, pearl: 5 })
    s.decks[0] = [x.id]
    s = run(s, 'buy:0', 'use')
    for (let n = 0; n < 20 && phase(s) !== 'action'; n++) {
      const m = choices(s).find((x) => x.id === 'skip') || choices(s, { exchanges: false })[0]
      s = play(s, m.id)
    }
    assert.equal(phase(s), 'action', x.id)
    assert.equal(actor(s).cards[0], x.id)
  }
})
test('旗帜、武器、折纸、资源和金扇分，平手依次比较家徽与晋升', () => {
  const s = start()
  const p = actor(s)
  Object.assign(p, {
    points: 6,
    food: 7,
    iron: 2,
    pearl: 3,
    coin: 3,
    seal: 2,
    training: [0, 0, 1],
    step: 4,
    up: ['C902', 'C903', 'C1003', 'C1005', 'C802', 'C807', 'C800'],
    goods: ['X04', 'M01', 'M02'],
    garden: [2, 2],
  })
  assert.deepEqual(score(p).parts, [6, 12, 4, 8, 25, 1, 3, 3])
  assert.equal(score(p).total, 62)
  s.ps[1] = structuredClone(p)
  assert.equal(result(s).winner, -1)
  s.ps[1].step = 5
  assert.equal(result(s).winner, 1)
  p.training.push(0)
  s.ps[1].points += 4
  assert.equal(result(s).winner, 0)
})
test('不同 AI 难度与开局设置均能完成 24 回合并逐步重放', () => {
  for (let seed = 0; seed < 9; seed++) {
    const config = { seed, first: seed % 2, promo: seed % 3 === 1 }
    let s = create(config),
      moves = []
    const turns = [0, 0]
    for (let n = 0; n < 40 && s.phase !== 'done'; n++) {
      const path = plan(s, (seed % 3) + 1)
      assert.ok(path.length)
      for (const id of path) {
        if (id === 'end') turns[s.p]++
        moves.push(id)
        s = play(s, id)
        for (const c of colors)
          assert.equal(s.spots.filter((q) => q.includes(c)).length + s.ps[0].tokens[c] + s.ps[1].tokens[c], 4)
        for (const p of s.ps) {
          for (const k of ['iron', 'food', 'pearl']) assert.ok(p[k] >= 0 && p[k] <= 7)
          assert.ok(remaining(p) >= 0 && p.swap <= 2 && p.coin >= 0 && p.seal >= 0)
          if (phase(s) !== 'discard') assert.ok(p.coin + p.seal <= 10)
        }
      }
    }
    assert.deepEqual(turns, [12, 12])
    assert.equal(s.phase, 'done')
    assert.equal(s.spots.flat().length, 0)
    assert.deepEqual(replay(config, moves), s)
  }
})
