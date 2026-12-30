import { data } from './data.js'

export const db = Object.fromEntries([...data.cards, ...data.tiles].map((x) => [x.id, x]))
export const colors = ['coral', 'black', 'ivory']
export const resources = ['food', 'iron', 'pearl']
export const money = ['coin', 'seal']
export const names = {
  ...data.labels,
  coral: '红',
  black: '黑',
  ivory: '白',
  points: '家族分',
  garden: '庭园',
  train: '训练',
  court: '晋升',
  trade: '贸易',
  light: '点灯',
  up2: '升级',
  swap: '换位',
  any: '资源',
  mixed: '钱币或大名印',
  endPoints: '金扇分',
  origami: '折纸',
  weapon: '武器',
}
export const places = ['最上方', '中排左侧', '中排右侧', '底排左侧', '底排中间', '底排右侧']
export const sides = [
  ['a0', 'a1'],
  ['a2', 'd0'],
  ['d0', 'a3'],
  ['d1', 'a4'],
  ['a4', 'a5'],
  ['a5', 'd2'],
]
export const stacks = ['中', '左', '右']
export const effects = {
  ...data.descriptions,
  blackLight: '点亮黑灯',
  whiteLight: '点亮白灯',
  redLight: '点亮红灯',
  take: '拿一张灯笼牌',
  combo: '拿一张灯笼牌，再点亮同色的灯',
  up: '升级一张影响力牌',
  up2: '最多升级两张影响力牌',
  buy: '按原价购买一张影响力牌',
  free: '免费拿一张影响力牌',
  light: '任选一种颜色点灯',
  well: '从水井领取一份奖励',
  well2: '从水井领取两次奖励，可以重复选择',
  trainLess: '训练一次，少花 1 块铁',
  courtLess: '晋升一次，少花 1 份珍珠母',
  gardenLess: '在庭园放置一枚家徽，少花 1 份粮食',
  tradeLess: '贸易一次，少花 1 份资源',
  garden: '在庭园放置一枚家徽',
  trade: '进行一次贸易',
  empty: '这一格没有奖励',
}
const unitNames = {
  food: '份粮食',
  iron: '块铁',
  pearl: '份珍珠母',
  coin: '枚钱币',
  seal: '枚大名印',
  swap: '枚换位标记',
  points: '点家族分',
  endPoints: '点金扇分',
  flag: '面旗帜',
  katana: '把武士刀',
  kabuto: '顶头盔',
  blue: '只蓝鹤',
  white: '只白鹤',
  mixed: '枚钱币或大名印',
  any: '份任意资源',
}
export const amountText = (k, n) => n + ' ' + (unitNames[k] || names[k])
export const spec = (x) =>
  typeof x === 'string'
    ? effects[x]
    : Array.isArray(x)
      ? x.map(spec).join('，再')
      : Object.entries(x)
          .filter(([, n]) => n)
          .map(([k, n]) => amountText(k, n))
          .join('、')
export function rewardText(effect) {
  if (Array.isArray(effect)) return effect.map(rewardText).join('，再')
  return typeof effect === 'string' ? spec(effect) : '获得 ' + spec(effect)
}
export const shortCard = (id) => names[db[id].kind] + '牌'
export function scrollText(id) {
  const card = db[id],
    extra = spec(card.scrollCost)
  return (extra ? '再支付 ' + extra + '，' : '') + rewardText(card.scroll)
}
export const refName = (s, r) =>
  r[0] === 'a'
    ? names[db[s.actions[+r[1]]].action]
    : s.decks[r[1]][0]
      ? '购买' + shortCard(s.decks[r[1]][0])
      : '空牌堆'
export const actor = (s) => s.ps[s.p]
export const top = (s, i) => s.spots[i].at(-1) || db[s.bases[i]].color
export const gardenEffect = (s, i) => db[s.gardens[i]][data.board.gardenColumns[i].face]
export const climbEffect = (s, i, n) =>
  n === 7 ? 'up' : db[s.paths[i][n > 3 ? 1 : 0]][n > 3 ? 'upper' : 'lower'][(n - 1) % 3]
export const remaining = (p) => 8 - p.garden.length - p.training.length
const count = (xs, v) => xs.filter((x) => x === v).length
function plus(a, b) {
  for (const k in b) a[k] = (a[k] || 0) + b[k]
  return a
}
export function income(p, c) {
  const total = { ...data.board.lanternBase[c] }
  for (const id of p.lamps) if (db[id].color === c) plus(total, db[id].income)
  return total
}
// Count any subset of sources, preserving repeated crests in the same garden column.
export function scoreIcons({ up = [], garden = [], goods = [] }) {
  const v = { flag: 0, katana: 0, kabuto: 0, blue: 0, white: 0, endPoints: 0 }
  for (const id of up) plus(v, db[id].upgraded)
  for (const col of garden) plus(v, data.board.gardenColumns[col].icons)
  for (const id of goods) plus(v, db[id].icons)
  return v
}
export function resourcePoints(n) {
  return n === 7 ? 2 : n >= 3 ? 1 : 0
}
export function score(p) {
  const v = scoreIcons(p)
  const basic = count(p.training, 0),
    elite = count(p.training, 1)
  const flagRate = data.board.climbing.flagMultiplierBySpace[p.step],
    helmetRate = basic + 2 * elite
  const parts = [
    p.points,
    v.flag * flagRate,
    v.katana * basic,
    v.kabuto * helmetRate,
    v.blue * v.white,
    Math.floor((p.coin + p.seal) / 5),
    resources.reduce((n, k) => n + resourcePoints(p[k]), 0),
    v.endPoints,
  ]
  return { ...v, flagRate, helmetRate, basic, elite, parts, total: parts.reduce((a, b) => a + b) }
}
export function result(s) {
  const [a, b] = s.ps
  const diffs = [score(a).total - score(b).total, remaining(b) - remaining(a), a.step - b.step]
  const by = diffs.findIndex((n) => n !== 0)
  return {
    winner: by < 0 ? -1 : Number(diffs[by] < 0),
    by: ['家族总分', '已放家徽数', '晋升高度'][by] || '共享胜利',
  }
}
function player() {
  return {
    food: 0,
    iron: 0,
    pearl: 0,
    coin: 0,
    seal: 0,
    points: 0,
    swap: 0,
    tokens: { coral: 2, black: 2, ivory: 2 },
    lamps: [],
    cards: [],
    up: [],
    goods: [],
    garden: [],
    training: [],
    path: null,
    step: 0,
  }
}
// Shuffles depend only on the saved seed. No random calls are made while resolving a move.
export function create({ seed = 1, first = 1, promo = false } = {}) {
  let x = seed >>> 0
  function shuffle(kind, n) {
    const a = Object.values(db)
      .filter((o) => (kind === 'deck' ? o.price : o.kind === kind) && (promo || o.edition !== 'promo1'))
      .map((o) => o.id)
    for (let i = a.length - 1; i > 0; i--) {
      x = (Math.imul(1664525, x) + 1013904223) >>> 0
      const j = Math.floor((x / 4294967296) * (i + 1))
      ;[a[i], a[j]] = [a[j], a[i]]
    }
    return a.slice(0, n)
  }
  const cards = shuffle('deck'),
    lantern = shuffle('lantern'),
    path = shuffle('climb', 4)
  return {
    p: 1 - first,
    first,
    ps: [player(), player()],
    turn: 0,
    phase: 'start',
    swapped: false,
    spot: -1,
    left: [],
    queue: [],
    log: [],
    starts: shuffle('start', 3),
    actions: shuffle('activation'),
    bases: shuffle('location'),
    spots: Array.from({ length: 6 }, () => []),
    decks: [0, 12, 24].map((i) => cards.slice(i, i + 12)),
    lamps: lantern.splice(0, 3),
    supply: lantern,
    paths: [path.slice(0, 2), path.slice(2)],
    yards: [shuffle('basic', 1)[0], shuffle('elite', 1)[0]],
    gardens: shuffle('garden', 6),
    goods: [shuffle('common'), shuffle('luxury')],
  }
}
export function publicState(s) {
  const hide = (a) => a.map((x, i) => (i ? null : x))
  return { ...s, decks: s.decks.map(hide), goods: s.goods.map(hide), supply: s.supply.map(() => null) }
}
// Only a newly exposed face counts. Taking the last face-up card reveals nothing.
export function revealsNewInformation(before, after) {
  return (
    after.decks.some(([id], i) => id && id !== before.decks[i][0]) ||
    after.goods.some(([id], i) => id && id !== before.goods[i][0]) ||
    after.lamps.some((id, i) => id && id !== before.lamps[i])
  )
}

export const phase = (s) => s.queue[0]?.kind || s.phase
export const menu = (s) => s.queue[0] || {}
export const unflipped = (p) => p.cards.filter((id) => !p.up.includes(id))
export const owners = (s, kind, i) => s.ps.flatMap((p, j) => p[kind].filter((x) => x === i).map(() => j))
export const lightColor = { redLight: 'coral', blackLight: 'black', whiteLight: 'ivory' }
const alt = (k) => (k === 'any' ? resources : money)
// Enumerate exact mixed payments, so choices cannot overspend, underpay, or auto-consume seals.
function payments(p, bill) {
  let ways = [{}]
  for (const [k, n] of Object.entries(bill)) {
    if (!n) continue
    if (k !== 'mixed' && k !== 'any') {
      if (p[k] < n) return []
      for (const x of ways) x[k] = n
      continue
    }
    const next = []
    function split(cost, left, i) {
      if (!left) {
        next.push(cost)
        return
      }
      const key = alt(k)[i]
      if (!key) return
      for (let j = 0; j <= Math.min(left, p[key]); j++)
        split(j ? { ...cost, [key]: j } : cost, left - j, i + 1)
    }
    ways.forEach((w) => split(w, n, 0))
    ways = next
  }
  return ways
}
export function choices(s, { exchanges = true, swaps = true, blocked } = {}) {
  const moves = [],
    p = actor(s),
    t = menu(s),
    kind = phase(s),
    discount = Number(!!t.less)
  function add(id, title, info = '', extra = {}, cost = {}) {
    const ways = payments(p, cost)
    if (ways.length) moves.push({ id, title, info, cost, ways, ...extra })
    // The table can show prices for unaffordable options without making them playable.
    else if (blocked) blocked.push({ id, title, info, cost, ways, ...extra })
  }
  if (kind === 'done') return []
  if (exchanges && !['start', 'discard', 'pay'].includes(kind) && p.seal >= 2)
    for (const k of resources)
      if (p[k] < 7) add('exchange:' + k, '换取' + names[k], '', { resource: k }, { seal: 2 })
  switch (kind) {
    case 'start':
      for (const id of s.starts)
        add('start:' + id, names[db[id].color] + '灯', spec(db[id].initial), { card: id })
      break
    case 'move':
      if (swaps && p.swap && !s.swapped)
        for (let a = 0; a < 5; a++)
          for (let b = a + 1; b < 6; b++)
            add(
              'swap:' + a + ':' + b,
              refName(s, 'a' + a) + ' ⇄ ' + refName(s, 'a' + b),
              '',
              { a, b },
              { swap: 1 },
            )
      s.spots.forEach((pile, i) => {
        const c = top(s, i),
          info = sides[i].map((r) => refName(s, r)).join(' · ')
        if (s.turn >= 12) {
          if (pile.length) add('collect:' + i, '收回' + names[c] + '灯 · ' + places[i], info, { i, c })
        } else
          for (const color of colors)
            if (p.tokens[color] && (pile.length ? !pile.includes(color) : color !== c))
              add('put:' + i + ':' + color, '在' + places[i] + '放下' + names[color] + '灯', info, {
                i,
                c: color,
              })
      })
      break
    case 'action':
      for (const r of s.left) {
        const a = r[0] === 'a',
          card = a ? null : s.decks[r[1]][0]
        if (a || card)
          add(
            'act:' + r,
            refName(s, r),
            a ? effects[db[s.actions[r[1]]].action] : scrollText(card),
            { ref: r, card },
            a ? {} : db[card].price,
          )
        add('well:' + r, '水井', '代替' + refName(s, r), { ref: r })
      }
      break
    case 'scroll':
      add('use', '使用卷轴', spec(db[t.id].scroll), { card: t.id }, db[t.id].scrollCost)
      break
    case 'pay':
      payments(p, t.move.cost).forEach((bill, i) => add('pay:' + i, spec(bill), '', { bill }))
      break
    case 'discard':
      for (const k of money) if (p[k]) add('discard:' + k, '弃掉 ' + amountText(k, 1), '', { resource: k })
      break
    case 'any':
    case 'mixed':
    case 'well':
      for (const k of kind === 'well' ? [...resources, ...money, 'swap', 'points'] : alt(kind))
        add(
          'gain:' + k,
          '领取 ' + amountText(k, 1),
          p[k] >= (k === 'swap' ? 2 : resources.includes(k) ? 7 : Infinity) ? '已达上限，无法再获得' : '',
          { resource: k },
        )
      break
    case 'garden':
      if (remaining(p))
        data.board.gardenColumns.forEach(({ food, icons, capacity }, i) => {
          if (owners(s, 'garden', i).length < capacity)
            add(
              'plant:' + i,
              '第 ' + (i + 1) + ' 列 · ' + spec(gardenEffect(s, i)),
              spec(icons),
              { i },
              { food: food - discount },
            )
        })
      break
    case 'train':
      if (remaining(p))
        s.yards.forEach((id, i) => {
          const yard = db[id]
          if (owners(s, 'training', i).length < yard.capacity)
            yard.chooseOne.forEach((eff, j) =>
              add(
                'train:' + i + ':' + j,
                i ? '精英训练' : '基础训练',
                spec(eff),
                { i, j },
                { iron: yard.cost.iron - discount },
              ),
            )
        })
      break
    case 'court':
      for (let i = 0; i < 2; i++)
        if (p.path === null || i === p.path)
          for (const { pearl, move } of data.board.climbing.steps) {
            const n = p.step + move
            if (n <= 7)
              add(
                'climb:' + i + ':' + n,
                (i ? '右' : '左') + '路 · 第 ' + n + ' 格',
                spec(climbEffect(s, i, n)),
                { i, n },
                { pearl: pearl - discount },
              )
          }
      break
    case 'trade':
    case 'buy':
    case 'free':
      s.decks.forEach(([id], i) => {
        if (id)
          add(
            'buy:' + i,
            shortCard(id),
            scrollText(id),
            { i, card: id },
            { ...(kind === 'trade' ? { any: 1 - discount } : {}), ...(kind === 'free' ? {} : db[id].price) },
          )
      })
      if (kind === 'trade')
        s.goods.forEach(([id], i) => {
          if (id)
            add(
              'goods:' + i,
              names[db[id].kind],
              spec(db[id].icons),
              { i, tile: id },
              { any: db[id].cost.any - discount },
            )
        })
      break
    case 'light':
      for (const c of colors) add('light:' + c, '点亮' + names[c] + '灯', spec(income(p, c)), { c })
      break
    case 'take':
    case 'combo':
      s.lamps.forEach((id, i) => {
        if (id) add('take:' + i, names[db[id].color] + '灯笼牌', spec(db[id].income), { card: id, i })
      })
      break
    case 'up':
      for (const id of unflipped(p)) add('up:' + id, shortCard(id), spec(db[id].upgraded), { card: id })
      break
    case 'finish':
      add('end', s.turn === 23 ? '结算本局' : s.turn === 11 ? '进入归程' : '结束回合')
      break
    default:
      throw Error('未识别的行动 ' + kind)
  }
  if (t.origin || kind === 'pay') add('back', '重新选择')
  else if (
    ['scroll', 'garden', 'court', 'train', 'trade', 'buy', 'free', 'up', 'light', 'take', 'combo'].includes(
      kind,
    )
  )
    add('skip', kind === 'scroll' ? '跳过卷轴' : kind === 'up' ? '结束升级' : '放弃此奖励')
  return moves
}
// A pending action is a stack frame. A nested purchase always finishes before control
// is returned to the rest of the scroll or to the second adjacent action.
function enqueue(s, eff, origin) {
  if (Array.isArray(eff)) {
    for (let j = eff.length - 1; j >= 0; j--) enqueue(s, eff[j])
    return
  }
  if (typeof eff === 'object') {
    const { any = 0, mixed = 0, ...fixed } = eff
    for (let j = 0; j < mixed; j++) s.queue.unshift({ kind: 'mixed' })
    for (let j = 0; j < any; j++) s.queue.unshift({ kind: 'any' })
    if (Object.keys(fixed).length) s.queue.unshift({ kind: 'credit', fixed })
  } else if (eff === 'well2') enqueue(s, ['well', 'well'])
  else if (eff === 'up2' || eff === 'up') s.queue.unshift({ kind: 'up', n: eff === 'up' ? 1 : 2, origin })
  else if (lightColor[eff]) s.queue.unshift({ kind: 'lit', c: lightColor[eff] })
  else if (eff !== 'empty')
    s.queue.unshift({ kind: eff.replace('Less', ''), less: eff.endsWith('Less'), origin })
}
function settle(s) {
  const p = actor(s)
  while (true) {
    const t = menu(s)
    if (p.coin + p.seal > 10) {
      if (t.kind !== 'discard') s.queue.unshift({ kind: 'discard' })
      break
    }
    if (t.kind === 'lit' || t.kind === 'credit') {
      s.queue.shift()
      plus(p, t.fixed || income(p, t.c))
      for (const k of resources) p[k] = Math.min(p[k], 7)
      p.swap = Math.min(2, p.swap)
    } else if (
      !t.origin &&
      ((t.kind === 'up' && !unflipped(p).length) ||
        (['take', 'combo'].includes(t.kind) && !s.lamps.some(Boolean)))
    )
      s.queue.shift()
    else break
  }
  if (!s.queue.length && s.phase === 'action' && !s.left.length) s.phase = 'finish'
}
function purchase(s, i) {
  const id = s.decks[i][0]
  s.decks = s.decks.slice()
  s.decks[i] = s.decks[i].slice(1)
  actor(s).cards = actor(s).cards.concat(id)
  s.queue.unshift({ kind: 'scroll', id })
}
function applyMove(s, m, paid) {
  const [op, a, b] = m.id.split(':'),
    p = actor(s)
  if (!paid && m.ways.length > 1) {
    s.queue.unshift({ kind: 'pay', move: { ...m, ways: [] } })
    return
  }
  for (const [k, n] of Object.entries(paid || m.ways[0])) p[k] -= n
  if (op === 'exchange') {
    p[a]++
    return
  }
  const t = s.queue.shift() || {}
  if (op === 'pay') return applyMove(s, t.move, m.bill)
  if (op === 'back') {
    if (t.origin) s.left = sides[s.spot].filter((r) => s.left.includes(r) || r === t.origin)
    return
  }
  switch (op) {
    case 'start':
      p.lamps = p.lamps.concat(a)
      s.starts = s.starts.filter((id) => id !== a)
      plus(p, db[a].initial)
      if (s.p === s.first) {
        s.phase = 'move'
        s.starts = []
      } else s.p = s.first
      break
    case 'swap':
      s.actions = s.actions.slice()
      ;[s.actions[a], s.actions[b]] = [s.actions[b], s.actions[a]]
      s.swapped = true
      break
    case 'put':
    case 'collect': {
      const c = top(s, +a)
      p.tokens = { ...p.tokens }
      s.spots = s.spots.slice()
      s.spots[a] = s.spots[a].slice()
      if (op === 'put') {
        p.tokens[b]--
        s.spots[a].push(b)
      } else p.tokens[s.spots[a].pop()]++
      enqueue(s, income(p, c))
      s.spot = +a
      s.left = [...sides[a]]
      s.phase = 'action'
      break
    }
    case 'act':
    case 'well':
      s.left = s.left.filter((r) => r !== a)
      if (op === 'well') enqueue(s, 'well', a)
      else if (a.startsWith('a')) enqueue(s, db[s.actions[a[1]]].action, a)
      else purchase(s, +a[1])
      break
    case 'discard':
      p[a]--
      break
    case 'gain':
      enqueue(s, { [a]: 1 })
      break
    case 'use':
      enqueue(s, db[t.id].scroll)
      break
    case 'plant':
      p.garden = p.garden.concat(+a)
      enqueue(s, gardenEffect(s, +a))
      break
    case 'train':
      p.training = p.training.concat(+a)
      enqueue(s, db[s.yards[a]].chooseOne[b])
      break
    case 'climb':
      p.path = +a
      s.ps[1 - s.p] = { ...s.ps[1 - s.p], path: 1 - p.path }
      p.step = +b
      enqueue(s, climbEffect(s, p.path, p.step))
      break
    case 'buy':
      purchase(s, +a)
      break
    case 'goods':
      p.goods = p.goods.concat(s.goods[a][0])
      s.goods = s.goods.slice()
      s.goods[a] = s.goods[a].slice(1)
      break
    case 'light':
      enqueue(s, income(p, a))
      break
    case 'take': {
      const id = s.lamps[a]
      p.lamps = p.lamps.concat(id)
      s.lamps = s.lamps.slice()
      s.lamps[a] = s.supply[0] || null
      s.supply = s.supply.slice(1)
      if (t.kind === 'combo') enqueue(s, income(p, db[id].color))
      break
    }
    case 'up':
      p.up = p.up.concat(a)
      if (t.n > 1) enqueue(s, 'up')
      break
    case 'skip':
      break
    case 'end':
      s.turn++
      if (s.turn === 24) {
        s.phase = 'done'
        return
      }
      s.swapped = false
      s.spot = -1
      s.phase = 'move'
      if (s.turn !== 12) s.p = 1 - s.p
      break
    default:
      throw Error('无效指令')
  }
  settle(s)
}
// Only the active player's scalars and the queue change on most branches.
// applyMove copies nested collections and the opposing player on first write.
export function branch(s, m) {
  const ps = s.ps.slice()
  ps[s.p] = { ...actor(s) }
  const next = { ...s, ps, log: [], queue: s.queue.slice() }
  applyMove(next, m)
  return next
}
// A payment choice resolves the original action. Record its actual payment
// separately so spending and receiving the same resource cannot cancel out.
function moveRecord(s, m, next) {
  const t = menu(s)
  const pending = m.ways.length > 1
  const move = m.bill ? t.move : m
  const [op] = move.id.split(':')
  const bill = pending ? {} : m.bill || move.ways[0]
  const before = actor(s),
    after = next.ps[s.p]
  const paid = {},
    gained = {}
  for (const k of [...resources, ...money, 'swap', 'points']) {
    const cost = bill[k] || 0
    const delta = after[k] - before[k] + cost
    if (cost || delta < 0) paid[k] = cost - Math.min(0, delta)
    if (delta > 0) gained[k] = delta
  }
  let text = move.title
  const intermediate = pending || op === 'back' || op === 'well' || (op === 'act' && !move.card)
  const card = db[move.card]
  switch (op) {
    case 'start':
      text = '选择了' + names[card.color] + '灯初始牌'
      break
    case 'put':
      text = '在' + places[move.i] + '放下' + names[move.c] + '灯，点亮' + names[top(s, move.i)] + '灯'
      break
    case 'collect':
      text = '从' + places[move.i] + '收回' + names[move.c] + '灯'
      break
    case 'swap':
      text = '交换了「' + refName(s, 'a' + move.a) + '」和「' + refName(s, 'a' + move.b) + '」的位置'
      break
    case 'exchange':
      text = '用大名印兑换资源'
      break
    case 'act':
    case 'buy':
      text = card ? (pending ? '准备购买' : '买下了') + shortCard(card.id) : '选择了「' + move.title + '」'
      if (op === 'buy' && t.kind === 'free') text = '免费拿到一张' + shortCard(card.id)
      break
    case 'use':
      text = pending ? '准备使用卷轴' : '使用了' + shortCard(card.id) + '的卷轴'
      break
    case 'plant':
      text = '在庭园第 ' + (move.i + 1) + ' 列放置家徽'
      break
    case 'climb':
      text = '沿' + (move.i ? '右' : '左') + '路晋升到第 ' + move.n + ' 格'
      break
    case 'train':
      text = '完成了' + move.title
      break
    case 'take':
      text = '拿到一张' + names[card.color] + '灯笼牌' + (t.kind === 'combo' ? '，并点亮同色的灯' : '')
      break
    case 'goods':
      text = (pending ? '准备换取' : '换取了') + move.title + '（' + move.info + '）'
      break
    case 'up':
      text = '升级了' + shortCard(card.id)
      break
    case 'well':
      text = '选择从水井领取奖励'
      break
    case 'gain':
      text = t.kind === 'well' ? '从水井领取奖励' : '领取自选奖励'
      break
    case 'discard':
      text = '超出货币上限'
      break
  }
  const payment = spec(paid),
    reward = spec(gained)
  const change = [
    op === 'up' && '计分时算作 ' + move.info,
    payment && (op === 'discard' ? '弃掉 ' : '支付 ') + payment,
    reward && '获得 ' + reward,
  ]
    .filter(Boolean)
    .join('，')
  if (op === 'gain' && !change) text = names[move.resource] + '已满，未获得奖励'
  // Preserve the face that started this side before the deck refills. These
  // display hints belong to the public log, not the search or payment queue.
  const source = op === 'act' || op === 'well'
    ? { ref: move.ref, well: op === 'well', rootCard: move.card || null }
    : null
  // Save the tile before later swaps. Keep acquisitions on the same record
  // as their cost and immediate reward, including free or discounted actions.
  if (op === 'act' && !move.card) source.tile = s.actions[move.ref[1]]
  const acquired = {}
  if (!intermediate) {
    if (op === 'train') acquired.training = move.i
    if (op === 'climb') acquired.step = move.n
    if (op === 'plant') acquired.garden = move.i
    if (op === 'goods') acquired.goods = move.tile
    if (op === 'up') acquired.upgrade = move.card
  }
  const account = payment || reward || Object.keys(acquired).length
  return {
    p: s.p,
    turn: s.phase === 'start' ? -1 : s.turn,
    text,
    change,
    ...(gained.points ? { points: gained.points } : {}),
    ...(account ? { account: { paid, gained, ...acquired } } : {}),
    ...(op === 'exchange' ? { exchange: true } : {}),
    ...(op === 'use' && !pending ? { scroll: move.card } : {}),
    ...(source ? { source } : {}),
    ...(op === 'buy' && !pending ? { purchased: move.card } : {}),
    intermediate,
    revealed: revealsNewInformation(s, next),
  }
}

export function simulate(s, m, record = false) {
  const next = structuredClone({ ...s, log: [] })
  applyMove(next, m)
  if (record) next.log = [...s.log, moveRecord(s, m, next)]
  return next
}
export function play(s, id) {
  const move = choices(s).find((m) => m.id === id)
  if (!move) throw Error('当前局面不能执行这一操作')
  return simulate(s, move, true)
}
export function replay(config, moves) {
  return moves.reduce(play, create(config))
}
