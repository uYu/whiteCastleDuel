import { test } from 'node:test'
import assert from 'node:assert/strict'
import { create, publicState, replay } from '../web/engine.js'
import { summaryView } from '../web/summary.js'

function view(game, tab, seat = 0) {
  return summaryView(publicState(game), { seat, tab, people: ['你', '对手'], promo: true, largeMat: '' })
}

function item(game, key, seat = 0) {
  return view(game, 'score', seat).split('data-source="' + key + '"')[1].split('</details>')[0]
}

test('5 把刀和 3 名基础武士得 15 分，精英武士只增加头盔的分值', () => {
  const game = create()
  const cards = ['C1000', 'C1007', 'C1001']
  Object.assign(game.ps[0], { cards, up: cards, training: [0, 0, 0, 1], garden: [4] })
  game.ps[1].training = [0]
  game.phase = 'done'
  const sword = item(game, 'katana')
  assert.match(sword, /5 把武士刀 × 每把 3 分/)
  assert.match(sword, /15 分/)
  assert.match(sword, /3 枚家徽，代表 3 名基础武士/)
  assert.equal(sword.match(/class="placed"/g).length, 3)
  assert.equal(sword.match(/class="placed otherSeat"/g).length, 1)
  assert.doesNotMatch(sword, /右侧精英训练场/)
  assert.equal(sword.match(/升级武器牌/g).length, 3)
  const helmet = item(game, 'kabuto')
  assert.match(helmet, /1 顶头盔 × 每顶 5 分/)
  assert.match(helmet, /右侧精英训练场/)
  assert.match(helmet, /庭园第 5 列/)
  assert.match(view(game, 'katana'), /每把 3 分，查看武士来源/)
  assert.match(view(game, 'compare'), /你.*武士刀，15 分，查看来源" data-cmd="summary\|0\|score\|katana"/)
  assert.match(view(game, 'compare'), /对手的头盔，0 分，查看来源" data-cmd="summary\|1\|score\|kabuto"/)
})

test('卷轴训练可在武士刀、头盔、资源和货币记录中交叉核对', () => {
  const game = replay({ seed: 11, first: 0, promo: true }, [
    'start:C203', 'start:C201', 'put:4:coral', 'act:a5', 'buy:0', 'pay:0', 'use',
    'well:a4', 'gain:coin', 'end', 'put:5:ivory', 'act:d2', 'use', 'train:0:0',
  ])
  for (const key of ['katana', 'kabuto']) {
    const row = item(game, key, 1)
    assert.match(row, /去程第 1 回合 · 折纸牌卷轴/)
    assert.match(row, /基础训练，花了 1 块铁/)
    assert.match(row, /每[把顶] \+1 分/)
    assert.doesNotMatch(item(game, key), /折纸牌卷轴/)
  }
  const html = view(game, 'score', 1)
  assert.match(html, /data-source="ironLedger"[^]*?完成了基础训练<\/div>\s*<b>−1<\/b>/)
  assert.match(html, /data-source="coinLedger"[^]*?完成了基础训练<\/div>\s*<b>\+2<\/b>/)
})

test('旗帜显示晋升落点，折纸分别说明两色鹤的实际获取渠道', () => {
  const game = create()
  const cards = ['C902']
  Object.assign(game.ps[0], { cards, up: cards, step: 7, path: 1 })
  const flag = item(game, 'flag')
  assert.match(flag, /3 面旗帜 × 每面 3 分/)
  assert.match(flag, /右路第 7 格/)
  assert.match(flag, /升级旗帜牌/)
  assert.match(view(game, 'white'), /庭园第 3 或第 6 列.*白鹤的商品/)
  assert.doesNotMatch(view(game, 'white'), /升级折纸牌/)
  assert.match(view(game, 'blue'), /升级折纸牌.*庭园第 6 列/)
  assert.doesNotMatch(view(game, 'blue'), /商品/)
  assert.match(view(game, 'white'), /summary\|0\|score\|blue/)
})
