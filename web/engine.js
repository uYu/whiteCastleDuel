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
  mixed: '钱币或印',
  endPoints: '金扇分',
  origami: '折纸',
  weapon: '武器',
}
export const places = Array.from({ length: 6 }, (_, i) => i + 1 + ' 号位')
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
  blackLight: '点黑灯',
  whiteLight: '点白灯',
  redLight: '点红灯',
  take: '取灯笼牌',
  combo: '取灯笼牌并点亮同色灯',
  up: '升级一张牌',
  up2: '升级至多两张牌',
  buy: '按牌价购牌',
  free: '免费取牌',
  light: '任选一色点灯',
  empty: '无奖励',
}
export const spec = (x) =>
  typeof x === 'string'
    ? effects[x]
    : Array.isArray(x)
      ? x.map(spec).join('，再')
      : Object.entries(x)
          .filter(([, n]) => n)
          .map(([k, n]) => names[k] + '×' + n)
          .join('、')
export const shortCard = (id) => names[db[id].kind] + ' ' + id.slice(1)
export const scrollText = (id) =>
  (spec(db[id].scrollCost) ? '另付' + spec(db[id].scrollCost) + ' → ' : '') + spec(db[id].scroll)
export const refName = (s, r) =>
  r[0] === 'a'
    ? names[db[s.actions[+r[1]]].action]
    : s.decks[r[1]][0]
      ? '购入' + shortCard(s.decks[r[1]][0])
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
export function score(p) {
  const v = { flag: 0, katana: 0, kabuto: 0, blue: 0, white: 0, endPoints: 0 }
  for (const id of p.up) plus(v, db[id].upgraded)
  for (const col of p.garden) plus(v, data.board.gardenColumns[col].icons)
  for (const id of p.goods) plus(v, db[id].icons)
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
    resources.reduce((n, k) => n + (p[k] === 7 ? 2 : +(p[k] >= 3)), 0),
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
      for (let j = 0; j <= Math.min(left, p[key]); j++) split(j ? { ...cost, [key]: j } : cost, left - j, i + 1)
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
      for (const id of s.starts) add('start:' + id, names[db[id].color] + '灯', spec(db[id].initial), { card: id })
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
              add('put:' + i + ':' + color, names[color] + '灯 → ' + places[i], info, { i, c: color })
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
      add('use', '执行卷轴', spec(db[t.id].scroll), { card: t.id }, db[t.id].scrollCost)
      break
    case 'pay':
      payments(p, t.move.cost).forEach((bill, i) => add('pay:' + i, spec(bill), '', { bill }))
      break
    case 'discard':
      for (const k of money) if (p[k]) add('discard:' + k, '弃 1 ' + names[k], '', { resource: k })
      break
    case 'any':
    case 'mixed':
    case 'well':
      for (const k of kind === 'well' ? [...resources, ...money, 'swap', 'points'] : alt(kind))
        add(
          'gain:' + k,
          names[k] + ' +1',
          p[k] >= (k === 'swap' ? 2 : resources.includes(k) ? 7 : Infinity) ? '已满，溢出丢弃' : '',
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
        if (id) add('take:' + i, names[db[id].color] + '灯笼', spec(db[id].income), { card: id, i })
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
    ['scroll', 'garden', 'court', 'train', 'trade', 'buy', 'free', 'up', 'light', 'take', 'combo'].includes(kind)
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
  else if (eff !== 'empty') s.queue.unshift({ kind: eff.replace('Less', ''), less: eff.endsWith('Less'), origin })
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
      ((t.kind === 'up' && !unflipped(p).length) || (['take', 'combo'].includes(t.kind) && !s.lamps.some(Boolean)))
    )
      s.queue.shift()
    else break
  }
  if (!s.queue.length && s.phase === 'action' && !s.left.length) s.phase = 'finish'
}
function purchase(s, i) {
  const id = s.decks[i].shift()
  actor(s).cards.push(id)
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
      p.lamps.push(a)
      s.starts = s.starts.filter((id) => id !== a)
      plus(p, db[a].initial)
      if (s.p === s.first) {
        s.phase = 'move'
        s.starts = []
      } else s.p = s.first
      break
    case 'swap':
      ;[s.actions[a], s.actions[b]] = [s.actions[b], s.actions[a]]
      s.swapped = true
      break
    case 'put':
    case 'collect': {
      const c = top(s, +a)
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
      p.garden.push(+a)
      enqueue(s, gardenEffect(s, +a))
      break
    case 'train':
      p.training.push(+a)
      enqueue(s, db[s.yards[a]].chooseOne[b])
      break
    case 'climb':
      p.path = +a
      s.ps[1 - s.p].path = 1 - p.path
      p.step = +b
      enqueue(s, climbEffect(s, p.path, p.step))
      break
    case 'buy':
      purchase(s, +a)
      break
    case 'goods':
      p.goods.push(s.goods[a].shift())
      break
    case 'light':
      enqueue(s, income(p, a))
      break
    case 'take': {
      const id = s.lamps[a]
      p.lamps.push(id)
      s.lamps[a] = s.supply.shift() || null
      if (t.kind === 'combo') enqueue(s, income(p, db[id].color))
      break
    }
    case 'up':
      p.up.push(a)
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
// Search shares immutable board data and queue entries. Copy every collection
// applyMove can mutate, including the other player's route on the first climb.
export function branch(s, m) {
  const ps = s.ps.map((p) => ({ ...p }))
  const p = ps[s.p]
  p.tokens = { ...p.tokens }
  for (const key of ['lamps', 'cards', 'up', 'goods', 'garden', 'training']) p[key] = p[key].slice()
  const next = {
    ...s,
    ps,
    log: [],
    actions: s.actions.slice(),
    spots: s.spots.map((pile) => pile.slice()),
    decks: s.decks.map((pile) => pile.slice()),
    goods: s.goods.map((pile) => pile.slice()),
    lamps: s.lamps.slice(),
    supply: s.supply.slice(),
    queue: s.queue.slice(),
  }
  applyMove(next, m)
  return next
}
export function simulate(s, m, record = false) {
  const next = structuredClone({ ...s, log: [] })
  applyMove(next, m)
  if (record) {
    const p = actor(s),
      after = next.ps[s.p]
    const changes = [...resources, ...money, 'swap', 'points'].flatMap((k) => {
      const diff = after[k] - p[k]
      return diff ? [names[k] + (diff > 0 ? '+' : '') + diff] : []
    })
    let text = m.title
    if (
      m.id.startsWith('well:') ||
      m.id.startsWith('train:') ||
      m.id.startsWith('take:') ||
      m.id.startsWith('goods:')
    )
      text += ' · ' + m.info
    if (m.id.startsWith('pay:')) text = '支付 ' + text
    if (m.id.startsWith('put:') || m.id.startsWith('collect:')) text += '，点亮' + names[top(s, m.i)] + '灯'
    if (m.id.startsWith('start:')) text = '选择' + text + '初始牌'
    if (m.id === 'use') text += ' · ' + m.info
    next.log = [...s.log, { p: s.p, turn: s.phase === 'start' ? -1 : s.turn, text, change: changes.join('  ') }]
  }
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
