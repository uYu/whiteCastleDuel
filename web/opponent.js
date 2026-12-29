import { db, menu, names, phase, refName, shortCard, sides, spec, top } from './engine.js'
import { activeAction } from './guidance.js'

// Resolve every face and location before the move. Buying a card, for example,
// immediately replaces the public face on that deck.
export function opponentStep(s, choice) {
  const move = choice.bill ? menu(s).move : choice
  const [op, a, b] = move.id.split(':')
  const own = '.player.' + (s.p ? 'blue ' : 'red ')
  const field = (key) => '.board [data-cmd="' + key + '"]'
  const counter = (k) => own + (k === 'points' ? '.total' : '[data-resource="' + k + '"]')
  const lamp = (color) => [own + '.miniLamp.' + color, '.rivalArt']
  const owned = (id) => [
    own + '[data-face="' + id + '"]',
    own + '[data-cmd="pile|' + s.p + '|' + (db[id].color || db[id].kind) + '"]',
    '.rivalArt[data-card="' + id + '"]',
  ]
  const source = activeAction(s)
  const ref = move.ref || source?.ref
  const side = ref && (sides[s.spot][0] === ref ? '左侧' : '右侧')
  const spot = field('spot|' + s.spot)
  const held = source?.card && s.ps[s.p].cards.includes(source.card)
  const origin = source?.well ? field('water') : held ? owned(source.card)
    : ref ? field('ref|' + ref) : s.spot >= 0 ? spot : null
  let from = origin, to, title = move.title, detail = '', card = move.card, tile = move.tile, color
  switch (op) {
    case 'start':
      title = '选择' + move.title + '初始牌'
      detail = '开局获得 ' + move.info
      from = '.rivalArt'
      to = lamp(db[card].color)[0]
      break
    case 'put':
    case 'collect':
      color = move.c
      detail = op === 'put' ? '点亮这里的' + names[top(s, move.i)] + '灯' : '放回个人版图'
      from = lamp(color)
      to = field('spot|' + a)
      if (op === 'collect') [from, to] = [to, from]
      break
    case 'swap':
      title = '交换行动板块'
      detail = move.title
      from = field('ref|a' + a)
      to = field('ref|a' + b)
      break
    case 'act':
      from = spot
      to = field('ref|' + ref)
      title = side + ' · ' + refName(s, ref)
      if (!card) tile = s.actions[ref[1]]
      break
    case 'well':
      title = '放弃' + side + '行动，改去水井'
      from = field('ref|' + ref)
      to = field('water')
      break
    case 'buy':
      title = (phase(s) === 'free' ? '免费拿取' : '购买') + shortCard(card)
      to = field('ref|d' + a)
      break
    case 'use':
      title = '使用' + shortCard(card) + '的卷轴'
      detail = move.info
      from = '.rivalArt'
      to = owned(card)
      break
    case 'train':
      tile = s.yards[a]
      detail = '选择奖励 · ' + move.info
      to = field('product|train|' + a)
      break
    case 'plant':
      title = '在庭园第 ' + (+a + 1) + ' 列放置家徽'
      detail = '计入 ' + move.info
      to = field('product|plant|' + a)
      break
    case 'climb':
      title = '沿' + (move.i ? '右路' : '左路') + '晋升到第 ' + b + ' 格'
      detail = '落点奖励 · ' + move.info
      to = field('step|' + a + '|' + b)
      break
    case 'goods':
      title = '换取' + move.title
      detail = '计入 ' + move.info
      to = field('product|goods|' + a)
      break
    case 'up':
      title = '升级' + move.title
      detail = '计入 ' + move.info
      to = owned(card)
      break
    case 'take':
      title = '拿取' + move.title
      detail = '以后每次点亮同色灯，多得 ' + move.info
      from = ['.shelfCard[data-face="' + card + '"]', '.rivalArt']
      to = lamp(db[card].color)[0]
      break
    case 'light':
      color = a
      to = lamp(a)
      break
    case 'exchange':
      title = '用大名印' + move.title
      from = counter('seal')
      to = counter(a)
      break
    case 'discard':
    case 'gain':
      to = counter(a)
      break
    case 'skip':
      from = null
      break
  }
  if (!card && !color) {
    if (held) card = source.card
    else tile ||= source?.tile
  }
  if (choice.bill) detail = '支付 ' + spec(choice.bill)
  else if (!detail && spec(move.cost)) detail = '需要 ' + spec(move.cost)
  return { id: choice.id, title, detail, from, to, card, tile, color, op }
}

// Keep the old saved speed values. Intermediate prompts need only a short
// transition. A resource change stays up through the flight and a reading beat.
export function opponentPace(speed, step, record) {
  if (speed === 60) return 60
  const scale = speed === 850 ? 1.7 : 1
  if (!step) return 400
  if (record) return Math.round(scale * (record.intermediate ? 330 : step.op === 'skip' ? 520 : 1330))
  return Math.round(scale * (step.id.startsWith('pay:') ? 580 : step.op === 'skip' ? 300 : 1050))
}
