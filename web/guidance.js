import { actor, choices, db, income, money, names, phase, remaining, resources, simulate } from './engine.js'

// Income is based on the exposed color, regardless of the piece being placed.
// Resource overflow is lost, while excess money requires a separate decision.
export function lampReward(p, color) {
  const gains = income(p, color)
  const capped = []
  for (const k of resources) {
    if (p[k] + (gains[k] || 0) > 7) {
      gains[k] = 7 - p[k]
      capped.push(names[k])
    }
  }
  const excess = money.reduce((sum, k) => sum + p[k] + (gains[k] || 0), 0) - 10
  const notes = []
  if (capped.length) notes.push(capped.join('、') + '最多存 7 份，多余的会丢弃。')
  if (excess > 0) notes.push('钱币和大名印合计超出上限，需弃掉 ' + excess + ' 枚。')
  return { gains, note: notes.join('') }
}

export function priceText(cost) {
  const units = {
    coin: '枚钱币',
    seal: '枚大名印',
    mixed: '枚钱币或大名印',
    any: '份任意资源',
    iron: '块铁',
    food: '份粮食',
    pearl: '份珍珠母',
  }
  return Object.entries(cost)
    .filter(([, n]) => n)
    .map(([k, n]) => n + ' ' + (units[k] || names[k]))
    .join('和 ')
}

// Use the same descriptions before and after a placement. Only the face-up
// card is known, and the other action can change what the player can afford.
export function actionSummary(s, ref) {
  if (ref[0] === 'd') {
    const card = db[s.decks[ref[1]][0]]
    if (!card) return { name: '取水', detail: '牌已拿完，改领奖励' }
    return { name: '买' + names[card.kind] + '牌', detail: '付 ' + priceText(card.price) }
  }
  const key = db[s.actions[ref[1]]].action
  const detail = {
    light: '任选一色再领奖',
    train: '花铁选一份奖励',
    court: '花珍珠母前进领奖',
    garden: '花粮食占一格领奖',
    trade: '用资源换商品或买牌',
    up2: '翻开最多两张牌用于计分',
  }[key]
  return { name: names[key], detail }
}

// Use the same currency pools as the printed prices. The trade surcharge and
// the card price draw from separate pools and may both be short.
export function shortfall(p, cost) {
  const missing = []
  for (const [key, n] of Object.entries(cost)) {
    const pool = key === 'mixed' ? money : key === 'any' ? resources : [key]
    const need = n - pool.reduce((sum, k) => sum + p[k], 0)
    if (need > 0) missing.push(need + ' ' + names[key])
  }
  return missing.length ? '差 ' + missing.join('、') : ''
}

// Peek only at the current decision. Never execute a purchase or draw a card.
export function decision(s) {
  const blocked = []
  const available = choices(s, { exchanges: false, swaps: false, blocked }).filter(
    (m) => m.id !== 'back' && m.id !== 'skip',
  )
  const kind = phase(s)
  let reason = ''
  if (!available.length) {
    if (blocked.length) {
      reason = kind === 'trade' || kind === 'buy' ? '费用不足' : shortfall(actor(s), blocked[0].cost)
    } else if ((kind === 'garden' || kind === 'train') && !remaining(actor(s))) reason = '家徽用尽'
    else
      reason =
        {
          up: '没有可升级的牌',
          garden: '庭园已满',
          train: '训练场已满',
          court: '已到顶层',
          trade: '商品和牌堆已空',
          buy: '牌堆已空',
          free: '牌堆已空',
        }[kind] || '没有可选项'
  }
  return { available, blocked, reason }
}

export function sideOptions(s, moves) {
  return s.left.map((ref) => {
    const move = moves.find((m) => m.id === 'act:' + ref)
    const well = moves.find((m) => m.id === 'well:' + ref)
    const card = ref[0] === 'd' && s.decks[ref[1]][0]
    let reason = '',
      cost = {},
      convertible = false
    if (card) {
      reason = shortfall(actor(s), db[card].price)
      cost = db[card].price
    } else if (!move) reason = '牌堆已空'
    else {
      const next = decision(simulate(s, move))
      reason = next.reason
      convertible = next.blocked.some((m) => m.cost.any || resources.some((k) => m.cost[k]))
      if (next.available.length && db[s.actions[ref[1]]].action !== 'trade') cost = next.available[0].cost
    }
    return { ref, move, well, reason, cost, convertible }
  })
}
