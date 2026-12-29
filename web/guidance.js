import {
  amountText,
  actor,
  choices,
  climbEffect,
  db,
  gardenEffect,
  income,
  menu,
  money,
  names,
  phase,
  remaining,
  resources,
  rewardText,
  score,
  scoreIcons,
  scrollText,
  shortCard,
  sides,
  simulate,
  unflipped,
} from './engine.js'
import { data } from './data.js'

// The payment step retains the original move. Describe it from the same
// visible face as the list, without simulating a draw or an optional scroll.
export function choiceDetails(s, move) {
  const { id, i, j, n, tile, card } = move
  const op = id.split(':')[0]
  if (op === 'plant')
    return {
      title: '庭园第 ' + (i + 1) + ' 列',
      effect: rewardText(gardenEffect(s, i)),
      score: data.board.gardenColumns[i].icons,
    }
  if (op === 'train')
    return { title: move.title, effect: rewardText(db[s.yards[i]].chooseOne[j]) }
  if (op === 'climb')
    return {
      title: (i ? '右路' : '左路') + '前进 ' + (n - actor(s).step) + ' 格',
      effect: rewardText(climbEffect(s, i, n)),
      flagValue: data.board.climbing.flagMultiplierBySpace[n],
    }
  if (op === 'use')
    return { title: shortCard(card) + '的卷轴', effect: rewardText(db[card].scroll) }
  if (tile) return { title: move.title, score: db[tile].icons }
  if (card) {
    const upgrade = op === 'up'
    return {
      title: shortCard(card),
      scroll: upgrade ? '' : scrollText(card),
      score: db[card].upgraded,
    }
  }
  return { title: move.title, effect: move.info }
}

// The queue retains the current decision but drops its origin as rewards
// chain. Look back only as far as the start of this side of this turn.
export function activeAction(game) {
  if (game.phase !== 'action' || !game.queue.length) return null
  const frame = menu(game)
  let card = frame.kind === 'scroll' ? frame.id : frame.move?.card
  let source
  for (let i = game.log.length - 1; i >= 0; i--) {
    const entry = game.log[i]
    if (entry.turn !== game.turn || entry.p !== game.p) break
    if (entry.source) {
      source = entry.source
      break
    }
    // A pending purchase can be cancelled. Only a completed purchase
    // replaces the current scroll for subsequent reward decisions.
    card ||= entry.purchased
  }
  const ref = source?.ref || frame.move?.ref || frame.origin
  if (!ref || !sides[game.spot]?.includes(ref)) return null
  const side = sides[game.spot][0] === ref ? '左侧' : '右侧'
  const well = source?.well ?? frame.kind === 'well'
  const tile = !well && ref[0] === 'a' ? game.actions[ref[1]] : null
  const rootCard = source ? source.rootCard : frame.move?.card || null
  return { ref, side, tile, card: card || rootCard, well, rootCard }
}

// A side can lead to several decisions, e.g. a scroll grants training,
// training grants a climb, and climbing grants an upgrade. Seals may be
// exchanged between those decisions without becoming their source.
function scoreHistory(game, seat) {
  const history = []
  let lastTurn, originCard
  let chain = []
  for (const entry of game.log) {
    if (entry.p !== seat) continue
    const { turn, text, change, source, scroll } = entry
    if (turn !== lastTurn || source) {
      lastTurn = turn
      originCard = null
      chain = []
      if (source?.tile) chain.push(names[db[source.tile].action] + '行动')
    }
    // Older records contain only immediate points. Never infer amounts or
    // game pieces from the localized text.
    const account = entry.account || (entry.points && { paid: {}, gained: { points: entry.points } })
    if (account) {
      const { paid, gained, ...items } = account
      const row = { turn, text, change, paid: { ...paid }, gained: { ...gained }, ...items }
      if (!entry.exchange) {
        if (chain.length) row.cause = chain.join(' → ')
        if (scroll || originCard) row.originCard = scroll || originCard
      }
      history.push(row)
      if (items.training != null) chain.push(items.training ? '精英训练奖励' : '基础训练奖励')
      if (items.step != null) chain.push('晋升到第 ' + items.step + ' 格的奖励')
      if (items.garden != null) chain.push('庭园第 ' + (items.garden + 1) + ' 列的奖励')
    }
    if (scroll) {
      originCard = scroll
      chain = [shortCard(scroll) + '卷轴']
    }
  }
  return history
}

// Build the source columns only for the summary view. The pending column
// previews the backs of cards without counting them towards the score.
export function scoreBreakdown(game, seat) {
  const p = game.ps[seat]
  const cards = scoreIcons({ up: p.up })
  const garden = scoreIcons({ garden: p.garden })
  const goods = scoreIcons({ goods: p.goods })
  const pending = scoreIcons({ up: unflipped(p) })
  const icons = {}
  for (const k in cards) {
    icons[k] = { cards: cards[k], garden: garden[k], goods: goods[k], pending: pending[k] }
  }
  const points = game.log
    .filter((entry) => entry.p === seat && entry.points > 0)
    .map(({ turn, text, points }) => ({ turn, text, points }))
  return { score: score(p), icons, points, history: scoreHistory(game, seat) }
}

// The same player can act twice at the return boundary. Check the turn too.
export function canUndoLastMove(s, { config }) {
  if (s.phase === 'done' || s.phase === 'start') return false
  if (config.mode !== 'local' && !(config.mode === 'bot' && s.p === 0)) return false
  const last = s.log.at(-1)
  return last?.p === s.p && last.turn === s.turn && !last.revealed
}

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
  return Object.entries(cost)
    .filter(([, n]) => n)
    .map(([k, n]) => amountText(k, n))
    .join('和 ')
}

// Use the same descriptions before and after a placement. Only the face-up
// card is known, and the other action can change what the player can afford.
export function actionSummary(s, ref) {
  if (ref[0] === 'd') {
    const card = db[s.decks[ref[1]][0]]
    if (!card) return { name: '取水', detail: '牌堆已空，可改去水井' }
    return { name: '买' + names[card.kind] + '牌', detail: '付 ' + priceText(card.price) }
  }
  const key = db[s.actions[ref[1]]].action
  const detail = {
    light: '任选一种颜色点灯',
    train: '用铁训练，任选一项奖励',
    court: '用珍珠母前进 1 或 2 格',
    garden: '用粮食在庭园放置家徽',
    trade: '用资源换商品或买牌',
    up2: '最多升级两张牌',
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
    if (need > 0) missing.push(amountText(key, need))
  }
  return missing.length ? '还差 ' + missing.join('、') : ''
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
      // A port can have several unrelated prices. Name the option the
      // shortfall is for, instead of implying one price applies to all.
      const example = blocked.find((m) => m.tile) || blocked[0]
      const missing = shortfall(actor(s), example.cost)
      reason = kind === 'trade' || kind === 'buy'
        ? (example.tile ? '换取' : '购买') + example.title + missing
        : missing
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
