import { data } from './data.js'
import { amountText, colors, db, income, names, remaining, resources, resourcePoints, scrollText, shortCard, spec } from './engine.js'
import { scoreBreakdown } from './guidance.js'
import { cardArt, tileArt, trainingTile, mon, lantern, icon, ui } from './art.js'

const scoringSymbols = ['flag', 'katana', 'kabuto', 'blue', 'white']
// Not every symbol is available from all three sources. In particular,
// white cranes are never on an upgraded card and blue cranes aren't goods.
const symbolGuide = {
  flag: '升级旗帜牌、在庭园第 1 或第 4 列放置家徽，或换取带旗帜的商品。',
  katana: '升级带武士刀的武器牌、在庭园第 2 列放置家徽，或换取带武士刀的商品。',
  kabuto: '升级带头盔的武器牌、在庭园第 5 列放置家徽，或换取带头盔的贵重商品。',
  blue: '升级折纸牌，或在庭园第 6 列放置家徽，就能获得蓝鹤。',
  white: '在庭园第 3 或第 6 列放置家徽，或换取带白鹤的商品，就能获得白鹤。',
  endPoints: '在贸易港换取带金扇的商品，就能获得金扇分。',
}
const iconGroup = (keys, size = 22) =>
  '<span class="scoreArt" aria-hidden="true">' + keys.map((k) => icon(k, size)).join('') + '</span>'
const iconAmounts = (obj) =>
  Object.entries(obj)
    .filter(([, n]) => n)
    .map(([k, n]) => '<span class="scoreAmount">' + icon(k, 20) + '<b>' + n + '</b></span>')
    .join('')

export function scoreHint(s) {
  const keys = s.endPoints ? [...scoringSymbols, 'endPoints'] : scoringSymbols
  return keys.map((k) => names[k] + ' ' + s[k]).join('　')
}

function symbolBar(seat, info, filter, gold) {
  const keys = gold ? [...scoringSymbols, 'endPoints'] : scoringSymbols
  return `<div class="symbolTitle"><b>计分图标</b>${
    filter ? `<button data-cmd="summary|${seat}|cards">查看全部卡牌 ${ui('arrow', 14)}</button>` : '<small>点图标查看来源</small>'
  }</div>
    <div class="symbolBar">${keys.map((k) => {
      const n = info.score[k]
      const active = filter === k
      return `<button aria-label="${names[k]} ${n}，${active ? '取消筛选' : '查看来源'}" aria-pressed="${active}"
          data-cmd="summary|${seat}|${active ? 'cards' : k}">${icon(k, 24)}<span>${names[k]}</span><b>${n}</b></button>`
    }).join('')}</div>`
}

function scoreRows(p, s, gold) {
  const treasury = p.coin + p.seal
  const stock = resources.map((k) => `${amountText(k, p[k])}得 ${resourcePoints(p[k])} 分`)
  const warriors = [
    s.basic && `${s.basic} 名基础武士加 ${s.basic} 分`,
    s.elite && `${s.elite} 名精英武士加 ${2 * s.elite} 分`,
  ].filter(Boolean)
  const rows = [
    [['points'], '即时得分', '初始牌、点灯和行动中直接获得的分数', '', ''],
    [['flag'], '旗帜', `${s.flag} 面旗帜 × 每面 ${s.flagRate} 分`, p.step ? '已沿' + (p.path ? '右路' : '左路') + '晋升到第 ' + p.step + ' 格。' : '还在城门，每面旗帜值 1 分。', `${s.flag} × ${s.flagRate}`],
    [['katana'], '武士刀', `${s.katana} 把武士刀 × 每把 ${s.basic} 分`, s.basic ? `在左侧训练场放了 ${s.basic} 枚家徽，代表 ${s.basic} 名基础武士。` : '还没有基础武士。每完成一次基础训练，每把刀多得 1 分。', `${s.katana} × ${s.basic}`],
    [['kabuto'], '头盔', `${s.kabuto} 顶头盔 × 每顶 ${s.helmetRate} 分`, warriors.length ? warriors.join('，') + '。' : '还没有武士。每名基础武士让每顶头盔多得 1 分，每名精英武士多得 2 分。', `${s.kabuto} × ${s.helmetRate}`],
    [['blue', 'white'], '折纸', `${s.blue} 只蓝鹤 × ${s.white} 只白鹤`, '每只蓝鹤都能和所有白鹤分别配对，每对得 1 分。', `${s.blue} × ${s.white}`],
    [['coin', 'seal'], '货币', `钱币 ${p.coin} 枚，大名印 ${p.seal} 枚`, `共 ${treasury} 枚，每满 5 枚得 1 分。`, `${treasury} 枚`],
    [['food', 'iron', 'pearl'], '剩余资源', stock.join('，'), '三种资源分别计分。每种剩 3 至 6 个得 1 分，剩 7 个得 2 分。', resources.map((k) => resourcePoints(p[k])).join(' + ')],
  ]
  if (gold) rows.push([['endPoints'], '商品金扇', '商品上的金扇直接计分', '普通商品的金扇值 3 分，贵重商品的金扇值 7 分。', ''])
  return rows.map(([keys, label, formula, hint, comparison], j) =>
    ({ keys, label, formula, hint, comparison, value: s.parts[j] }))
}

function scoreWhen(turn) {
  return turn < 0 ? '开局' : (turn < 12 ? '去程' : '归程') + '第 ' + (Math.floor(turn % 12 / 2) + 1) + ' 回合'
}

function scoreEvent(entry, title, amount, art = '') {
  const caption = [entry && scoreWhen(entry.turn), entry?.cause].filter(Boolean).join(' · ')
  const clean = (str) => str.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  return `<div class="scoreEvent">${art}<div>${caption ? '<small>' + clean(caption) + '</small>' : ''}${clean(title)}</div>
    <b>${amount}</b></div>`
}

function trainingProof(game, seat, info, sword) {
  const { basic, elite } = info.score
  const rows = info.history.filter((e) => e.training === 0 || (!sword && e.training === 1))
  const camps = (sword ? [0] : [0, 1]).map((index) => {
    const n = index ? elite : basic
    return `<div class="scoreCamp"><div class="campArt" aria-hidden="true">${trainingTile(game, index, seat)}</div>
      <div><b>${index ? '右侧精英训练场' : '左侧基础训练场'}</b>
      <span>${n} 名武士 × ${index + 1} 分</span></div></div>`
  }).join('')
  const guide = sword
    ? '选灯位旁的训练图标，或通过卷轴和奖励触发训练。在左侧放 1 枚家徽通常花 2 块铁，每把刀多得 1 分。精英武士只给头盔加分。'
    : '选灯位旁的训练图标，或通过卷轴和奖励触发训练。每放 1 枚家徽就多 1 名武士。基础训练通常花 2 块铁，精英训练通常花 5 块铁。'
  return `<div class="proofHeading">${tileArt('A05')}<b>武士从哪里来</b></div>
    <div class="campRow">${camps}</div><p>${guide}</p>` + rows.map((e) => {
      const cost = e.paid.iron ? '，花了 ' + amountText('iron', e.paid.iron) : ''
      return scoreEvent(e, (e.training ? '精英训练' : '基础训练') + cost,
        (sword ? '每把' : '每顶') + ' +' + (e.training + 1) + ' 分', e.originCard ? cardArt(e.originCard) : '')
    }).join('')
}

function flagProof(p, info) {
  const rates = data.board.climbing.flagMultiplierBySpace
  const route = p.step ? (p.path ? '右路' : '左路') + '第 ' + p.step + ' 格' : '城门'
  return `<div class="proofHeading">${tileArt('A01')}<b>${p.step ? '晋升到' + route : '尚未晋升'}，每面 ${info.score.flagRate} 分</b></div>
    <p>选择晋升行动，通常花 2 份珍珠母前进 1 格，或花 5 份前进 2 格。每面旗帜起初值 1 分，到第 4 格升至 2 分，到第 7 格升至 3 分。</p>` +
    info.history.filter((e) => e.step != null).map((e) =>
      scoreEvent(e, '到第 ' + e.step + ' 格，花了 ' + amountText('pearl', e.paid.pearl || 0),
        '每面 ' + rates[e.step] + ' 分', e.originCard ? cardArt(e.originCard) : '')
    ).join('')
}

// Use the player's actual inventory for quantities. A missing log must never
// turn a scored item into zero or give it an invented acquisition date.
function iconProof(p, info, key, seat) {
  const { cards, garden, goods, pending } = info.icons[key]
  const lines = []
  for (const id of p.up) {
    const n = db[id].upgraded[key]
    if (n) lines.push(scoreEvent(info.history.find((e) => e.upgrade === id), '升级' + shortCard(id),
      '+' + amountText(key, n), cardArt(id, true)))
  }
  const visits = info.history.filter((e) => e.garden != null)
  p.garden.forEach((index, j) => {
    const { position, icons } = data.board.gardenColumns[index]
    if (icons[key]) lines.push(scoreEvent(visits[j]?.garden === index ? visits[j] : null,
      '庭园第 ' + position + ' 列放置家徽', '+' + amountText(key, icons[key]), icon('clan', 22)))
  })
  for (const id of p.goods) {
    const n = db[id].icons[key]
    if (n) lines.push(scoreEvent(info.history.find((e) => e.goods === id), names[db[id].kind],
      '+' + amountText(key, n), tileArt(id)))
  }
  const count = amountText(key, cards + garden + goods)
  const title = lines.length ? count + '的来源' : '怎么获得' + names[key]
  const link = lines.length || pending ? `<button data-cmd="summary|${seat}|${key}">查看牌面${ui('arrow', 14)}</button>` : ''
  return `<div class="proofHeading">${icon(key, 21)}<b>${title}</b>${link}</div>` +
    (lines.join('') || '<p>' + symbolGuide[key] + '</p>') +
    (pending ? '<p>未升级的牌上还有 ' + amountText(key, pending) + '，未计入。</p>' : '')
}

function balanceProof(p, history, key) {
  const entries = history.filter((e) => e.paid[key] || e.gained[key])
  const total = (what) => entries.reduce((n, e) => n + (e[what][key] || 0), 0)
  const received = total('gained'), spent = total('paid')
  const balance = received - spent === p[key] ? '获得 ' + received + ' − 用掉 ' + spent + ' = ' : '剩余 '
  const label = icon(key, 19) + '<b>' + names[key] + '</b>' + balance + p[key]
  if (!entries.length) return '<div class="balanceLabel">' + label + '</div>'
  return `<details class="balanceBook" data-source="${key}Ledger">
    <summary class="balanceLabel">${label}${ui('arrow', 14)}</summary>` + entries.map((e) => {
      const amount = [e.gained[key] && '+' + e.gained[key], e.paid[key] && '−' + e.paid[key]].filter(Boolean).join('　')
      return scoreEvent(e, e.text, amount)
    }).join('') + '</details>'
}

function scoreProof(game, seat, info, keys) {
  const key = keys[0], p = game.ps[seat]
  if (key === 'points') {
    const entries = info.history.filter((e) => e.gained.points)
    return entries.map((e) => scoreEvent(e, e.text, '+' + e.gained.points + ' 分', e.originCard ? cardArt(e.originCard) : '')).join('') ||
      (p.points ? '<p>这份棋谱没有保留逐笔得分记录。</p>' :
        '<p>还没有即时得分。到水井选择家族分，或领取带红扇图标的奖励，都能直接得分。</p>')
  }
  if (key === 'food' || key === 'coin') return keys.map((k) => balanceProof(p, info.history, k)).join('')
  let lead = ''
  if (key === 'flag') lead = flagProof(p, info)
  if (key === 'katana' || key === 'kabuto') lead = trainingProof(game, seat, info, key === 'katana')
  return lead + keys.map((k) => iconProof(p, info, k, seat)).join('')
}

function scoreLines(game, seat, info, gold, done) {
  const p = game.ps[seat]
  const pending = p.cards.length - p.up.length
  const note = pending ? `还有 ${pending} 张影响力牌未升级，牌背图标尚未计入。` : ''
  return `<p class="scoreNote">${done ? '' : '按当前局面估算。'}${note}点下方各项查看得分来源。</p>
    <div class="scoreLines">${scoreRows(p, info.score, gold).map(({ keys, label, formula, hint, value }) =>
      `<details class="scoreItem" data-source="${keys[0]}">
        <summary class="scoreLine"><b>${iconGroup(keys)}${label}</b><span>${formula}${hint ? '<small>' + hint + '</small>' : ''}</span>
          <strong>${value} 分${ui('arrow', 16)}</strong></summary>
        <div class="scoreProof">${scoreProof(game, seat, info, keys)}</div>
      </details>`
    ).join('')}</div>`
}

function compareScores(players, reports, people, gold, done) {
  const rows = players.map((p, i) => scoreRows(p, reports[i].score, gold))
  const header = ['计分项', ...people]
  return `<p class="compareGuide">点任一分项的分数，查看这位玩家是怎么得分的。</p>
    <table class="scoreCompare">
    <thead><tr>${header.map((label) => `<th scope="col">${label}</th>`).join('')}</tr></thead>
    <tbody>${rows[0].map(({ keys, label }, j) => `<tr><th scope="row"><span>${iconGroup(keys, 20)}${label}</span></th>
      ${rows.map((items, seat) => {
        const { value, comparison } = items[j]
        return `<td><button aria-label="${people[seat]}的${label}，${value} 分，查看来源" data-cmd="summary|${seat}|score|${keys[0]}">${comparison ? '<small>' + comparison + '</small>' : ''}<b>${value} 分</b></button></td>`
      }).join('')}</tr>`).join('')}
    <tr class="scoreSum"><th scope="row">${done ? '最终总分' : '预计总分'}</th>${reports.map(({ score }) => `<td>${score.total} 分</td>`).join('')}</tr>
    </tbody></table>
    <p>总分相同时，先比已放置的家徽数，再比晋升高度。两项都相同则共享胜利。</p>
    <div class="tieStats">${players.map((p, i) => `<span><b>${people[i]}</b>　已放 ${8 - remaining(p)} 枚家徽，晋升 ${p.step} 格</span>`).join('')}</div>`
}

function inventorySection(title, entries, count = '') {
  if (!entries.length) return ''
  return `<section class="inventorySet"><h3>${title}<small>${count}</small></h3><div class="inventoryList">${entries.join('')}</div></section>`
}

function influenceEntry(id, up) {
  const card = db[id]
  return `<details data-owned="${id}" class="inventoryEntry">
    <summary>${cardArt(id, up)}<span><b>${shortCard(id)}</b><small class="${up ? 'included' : 'pending'}">${up ? '已计入' : '升级后计入'}${iconAmounts(card.upgraded)}</small></span>${ui('arrow', 16)}</summary>
    <div class="inventoryFace">${cardArt(id, !up)}<div>牌价为 ${spec(card.price)}<small>使用卷轴时，${scrollText(id)}</small></div></div>
  </details>`
}

function sourceInventory(p, info, filter, largeMat, seat) {
  const matches = (icons) => !filter || icons[filter]
  const cards = p.cards.filter((id) => matches(db[id].upgraded))
  const ready = cards.filter((id) => p.up.includes(id))
  const later = cards.filter((id) => !p.up.includes(id))
  const s = info.score
  let html = ''
  if (filter) {
    const link = {
      katana: `每把 ${s.basic} 分，查看武士来源`,
      kabuto: `每顶 ${s.helmetRate} 分，查看武士来源`,
      flag: `每面 ${s.flagRate} 分，查看晋升记录`,
      blue: `与 ${s.white} 只白鹤配对，查看两种鹤的来源`,
      white: `与 ${s.blue} 只蓝鹤配对，查看两种鹤的来源`,
      endPoints: '查看金扇得分记录',
    }
    const { cards: n, garden, goods, pending } = info.icons[filter]
    const totals = [['已升级的牌', n], ['庭园', garden], ['商品', goods]]
    html += `<div class="symbolSources"><b>${names[filter]}来源</b>${totals.filter(([, count]) => count)
      .map(([label, count]) => '<span>' + label + ' +' + count + '</span>').join('') || '尚未获得'}</div>`
    html += `<button class="sourceRate" data-cmd="summary|${seat}|score|${filter === 'white' ? 'blue' : filter}">${link[filter]}${ui('arrow', 15)}</button>`
    if (!s[filter]) html += '<p>还没有' + (filter === 'endPoints' ? '金扇' : names[filter]) + '。' + symbolGuide[filter] + '</p>'
    if (pending) html += `<p>未升级的牌还可提供 ${spec({ [filter]: pending })}，暂不计入。</p>`
  }
  html += inventorySection('影响力牌', [...ready, ...later].map((id) => influenceEntry(id, p.up.includes(id))),
    `共 ${cards.length} 张，已升级 ${ready.length} 张`)
  const plots = data.board.gardenColumns.flatMap(({ icons, position }, index) => {
    const count = p.garden.filter((i) => i === index).length
    if (!count || !matches(icons)) return []
    const total = Object.fromEntries(Object.entries(icons).map(([k, n]) => [k, n * count]))
    return [`<div class="inventoryRow"><span>第 ${position} 列 · ${count} 枚家徽</span>${iconAmounts(total)}</div>`]
  })
  html += inventorySection('庭园', plots)
  const goods = p.goods.filter((id) => matches(db[id].icons))
  html += inventorySection('商品', goods.map((id) =>
    `<div class="inventoryRow">${tileArt(id)}<span>${names[db[id].kind]}</span>${iconAmounts(db[id].icons)}</div>`), `共 ${goods.length} 件`)
  if (filter) return html
  if (!cards.length && !plots.length && !goods.length) html += '<p>还没有影响力牌、庭园家徽或商品。</p>'
  const lamps = colors.map((c) => `<div>${lantern(c)}<b>${names[c]}灯</b>剩 ${p.tokens[c]} 盏<span>${iconAmounts(income(p, c))}</span></div>`).join('')
  html += `<h3>每次点灯的收益</h3><div class="lampTotals">${lamps}</div>`
  html += inventorySection('灯笼牌与初始牌', p.lamps.map((id) => {
    const card = db[id]
    return `<div class="inventoryRow" data-owned="${id}">${cardArt(id)}<div><b>${names[card.color]}灯${card.initial ? '初始牌' : '笼牌'}</b>
      <small>点亮时多得 ${iconAmounts(card.income)}</small>${card.initial ? '<small>开局已领取 ' + iconAmounts(card.initial) + '</small>' : ''}</div></div>`
  }), `共 ${p.lamps.length} 张`)
  const route = p.path === null ? '尚未晋升' : `${p.path ? '右' : '左'}路第 ${p.step} 格`
  return html + `<h3>家徽与晋升</h3><p>庭园 ${p.garden.length} 枚，基础训练 ${s.basic} 枚，精英训练 ${s.elite} 枚，还剩 ${remaining(p)} 枚家徽。</p>
    <p>${route}，每面旗帜值 ${s.flagRate} 分。</p>
    <details class="matFold"><summary>查看个人版图</summary>${largeMat}</details>`
}

export function summaryView(game, { seat, tab, people, promo, largeMat, outcome }) {
  const done = game.phase === 'done'
  const reports = game.ps.map((p, i) => scoreBreakdown(game, i))
  const gold = promo || reports.some((r) => r.score.endPoints)
  const filter = [...scoringSymbols, 'endPoints'].includes(tab) ? tab : ''
  const page = filter ? 'cards' : tab
  const tabs = [['score', '得分明细'], ['cards', '卡牌与领地'], ['compare', '双方对比']]
  const buttons = reports.map(({ score }, i) => `<button data-cmd="summary|${i}|${page === 'compare' ? 'score' : tab}" class="${i ? 'blue' : 'red'}" aria-pressed="${page !== 'compare' && seat === i}">
    ${mon(i)}<b>${people[i]}</b><small>${done ? '总分' : '预计'}</small><strong>${score.total}</strong>分</button>`).join('')
  const nav = tabs.map(([key, label]) => `<button data-cmd="summary|${seat}|${key}" aria-pressed="${key === page}">${label}</button>`).join('')
  const p = game.ps[seat], info = reports[seat]
  const content = page === 'compare' ? compareScores(game.ps, reports, people, gold, done)
    : symbolBar(seat, info, filter, gold) + (page === 'cards' ? sourceInventory(p, info, filter, largeMat, seat) : scoreLines(game, seat, info, gold, done))
  return `<div class="summaryPlayers">${buttons}</div><div class="summaryTabs">${nav}</div>
    <div class="summaryContent">${outcome && page === 'compare' ? '<div class="summaryOutcome">' + outcome + '</div>' : ''}${content}
    ${done && page === 'compare' ? '<button class="primary wide" data-cmd="new">新对局</button>' : ''}</div>`
}
