import { data } from './data.js'
import {
  db,
  colors,
  resources,
  money,
  names,
  places,
  sides,
  stacks,
  effects,
  spec,
  shortCard,
  scrollText,
  refName,
  actor,
  top,
  gardenEffect,
  climbEffect,
  remaining,
  income,
  score,
  result,
  create,
  phase,
  menu,
  owners,
  choices,
  play,
  replay,
} from './engine.js'
import { plan, revealed, searchVersions, reviewVariants } from './bot.js'
import { actionSummary, decision, lampReward, priceText, shortfall, sideOptions } from './guidance.js'
import { ui, brand, mon, icon, tokens, lantern, cardArt, tileArt, photo, gradients } from './art.js'

const $ = (q) => document.querySelector(q),
  dialog = $('dialog'),
  app = $('#app')
const gameKey = 'himeji.duel.1.',
  hasServer = location.protocol.startsWith('http')
const levels = ['', '轻松', '标准', '高手'],
  clans = ['樱', '竹'],
  colorsTitle = { coral: '红灯', black: '黑灯', ivory: '白灯' }
const randomSeed = () => crypto.getRandomValues(new Uint32Array(1))[0]
const makeConfig = () => ({ mode: 'bot', level: 2, first: 1, promo: false, seed: randomSeed() })
const searchLabel = c => c.reviewVariant ? reviewVariants[c.reviewVariant] :
  c.distinctReview ? 'v0.8 候选去重' : searchVersions[c.version ?? 3].split(' · ')[0] +
  (c.winRate === 'sigmoid' ? ' 平滑胜率复核' : c.winRate ? ' 胜率复核' :
    c.wideReplies === 'adaptive' ? ' 自适应复核' : c.wideReplies ? ' 加宽复核' : c.reviewRounds ? ' 复核' : '')
const difficulty = c => levels[c.level] + (c.level === 3 ? ' ' + searchLabel(c) : '')
function read(k, def) {
  try {
    return JSON.parse(localStorage.getItem(gameKey + k)) ?? def
  } catch {
    return def
  }
}
function save(k, v) {
  try {
    localStorage.setItem(gameKey + k, JSON.stringify(v))
  } catch {
    toast('浏览器存储空间不足，本次进度无法保存')
  }
}
const pref = read('pref', { speed: 310, hints: true, motion: true })
let local = read('local', null),
  game,
  config,
  moves,
  online = null,
  watch = null,
  netLock = false,
  onlineError = false
let panelMode = '',
  selected = '',
  targetSpot = -1,
  dragging = '',
  swapMode = false,
  swapA = -1,
  planned = [],
  hint = '',
  aiTimer,
  toastTimer,
  replayTimer,
  rendered = null
const esc = (x) =>
  String(x).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const tip = (t) => `data-tip="${esc(t)}"`
const cmd = (key, label, cls = '', props = '') =>
  `<button type="button" class="${cls}" data-cmd="${key}" ${props}>${label}</button>`
const sep = '<span class="sep"></span>'
const pc = (i) => (i === 0 ? 'red' : 'blue')
const nextName = (i) =>
  config.mode === 'online'
    ? online?.seat === i
      ? '你'
      : online
        ? '对手'
        : '玩家' + (i + 1)
    : config.mode === 'bot'
      ? i
        ? '电脑'
        : '你'
      : '玩家' + (i + 1)
const clanName = (i) => clans[i] + '家'
const isBot = () => !watch && !online && config.mode === 'bot' && game.p === 1 && game.phase !== 'done'
const mine = () =>
  !watch &&
  !isBot() &&
  !netLock &&
  (!online || (online.ready && online.seat === game.p)) &&
  game.phase !== 'done'
const baseMoves = () => choices(game)
const moveBtn = (m, html, cls = '', props = '') =>
  cmd('go|' + m.id, html || m.title, 'move ' + cls + (m.id === hint ? ' suggested' : ''), props)
const iconBtn = (k, ico, label, cls = '') => cmd(k, ui(ico), cls, `aria-label="${label}" ${tip(label)}`)
function costLine(cost) {
  const price = priceText(cost)
  return price ? '<span class="cost">付 ' + price + '</span>' : ''
}
function namedGains(gains) {
  return Object.entries(gains)
    .filter(([, n]) => n)
    .map(
      ([k, n]) =>
        '<span class="namedGain"><span aria-hidden="true">' +
        icon(k, 19) +
        '</span>' +
        names[k] +
        ' +' +
        n +
        '</span>',
    )
    .join('')
}
function rewardDetail(p, color) {
  const { gains, note } = lampReward(p, color)
  return (
    '<span class="gainList">' +
    (namedGains(gains) || '库存已满，无法再领') +
    '</span>' +
    (note ? '<small class="rewardWarning">' + note + '</small>' : '')
  )
}
const descriptions = {
  court: '花 2 或 5 珍珠母前进 1 或 2 格，只得落点奖励。首次晋升时选择路线。',
  train: '花 2 或 5 铁放置家徽，从该训练场的两项奖励中选择一项。',
  garden: '花 2 或 5 粮食放置家徽，获得该列奖励与终局图标。每列最多两枚。',
  trade: '花 1 资源再按牌价购牌，或花 2 / 5 资源换普通 / 贵重商品。',
  light: '任选一种颜色，领取其基础收益与全部同色灯笼牌的奖励。',
  up2: '翻面至多两张自己的影响力牌，使牌背图标参与计分。',
}
function toast(text) {
  clearTimeout(toastTimer)
  $('#toast').textContent = text
  $('#toast').classList.add('on')
  toastTimer = setTimeout(() => $('#toast').classList.remove('on'), 2600)
}
function clearLamp() {
  panelMode = ''
  dragging = ''
  selected = ''
  targetSpot = -1
  hint = ''
}
function resetInput() {
  rendered = null
  clearLamp()
  swapMode = false
  swapA = -1
  planned = []
}
function setupLocal(configIn) {
  online = null
  watch = null
  clearInterval(replayTimer)
  resetInput()
  if (configIn) local = { config: configIn, moves: [], id: Date.now() }
  config = local.config
  moves = local.moves
  game = replay(config, moves)
  save('local', local)
  save('activeRoom', null)
}
function archive(entry) {
  const old = read('archive', []).filter((x) => x.id !== entry.id)
  save('archive', [{ ...entry, date: Date.now() }, ...old].slice(0, 60))
}
function advance(id) {
  if (online) return sendMove(id)
  const was = game
  game = play(game, id)
  if (planned.length > 1 && revealed(was, game)) planned = []
  moves.push(id)
  save('local', local)
  clearLamp()
  swapMode = false
  swapA = -1
  if (was.turn === 11 && game.turn === 12) toast('归程开始 · ' + nextName(game.p) + '接任先手')
  if (game.phase === 'done') {
    archive(local)
    draw()
    scoreDialog()
    return
  }
  draw()
}
function undo() {
  if (online || watch || !moves.length) return
  let n = moves.length - 1
  if (config.mode === 'bot') while (n >= 0 && game.log[n].p === 1) n--
  if (n < 0) {
    toast('还没有可以撤回的操作')
    return
  }
  moves.splice(n)
  setupLocal()
  draw()
}
function automate() {
  clearTimeout(aiTimer)
  if (!isBot() || dialog.open) return
  aiTimer = setTimeout(() => {
    if (!isBot() || dialog.open) return
    if (!planned.length || !baseMoves().some((m) => m.id === planned[0])) planned = plan(game, config.level, config)
    const id = planned.shift()
    if (!id) return
    advance(id)
  }, pref.speed)
}
function head() {
  const tabs = [
    ['table', 'table', '对局棋桌'],
    ['online', 'room', '双人联机'],
    ['log', 'log', '行动记录'],
    ['history', 'history', '历史对局'],
    ['help', 'book', '规则手册'],
  ]
  $('header').innerHTML =
    `<div class="topbar"> <div class="logo">${brand}<strong>姬路城</strong><b>对<br>决</b></div>${game && (!online || online.ready) ? roundInfo() : ''}<nav>${tabs.map(([key, ic, name]) => cmd(key, ui(ic) + '<span>' + name + '</span>', key === (online ? 'online' : watch ? 'history' : 'table') ? 'active' : '', `aria-label="${name}"`)).join('')}${game && (!online || online.ready) ? iconBtn('atlas', 'cards', '查看全部牌面', 'boardTool') + iconBtn('zoom', 'zoom', '切换棋盘缩放', 'boardTool') : ''}</nav><div class="toptools">${iconBtn('settings', 'settings', '操作设置', 'gear')}${cmd('new', ui('plus', 19) + '新对局', 'primary')}</div></div>`
}
function roundInfo() {
  const start = game.phase === 'start',
    count = Math.min(6, 1 + Math.floor((game.turn % 12) / 2)),
    done = game.phase === 'done'
  return `<div class="round"><b>${done ? '终局' : game.turn < 12 ? '去程' : '归程'}</b>${sep}<span>${start ? '开局准备' : done ? '计分完成' : '第 ' + count + ' / 6 回合'}</span>${online ? '<small>房间 ' + online.code + '</small>' : ''}<div class="pips">${Array.from({ length: 6 }, (_, i) => '<i class="' + (done || (!start && i < count) ? 'lit' : '') + '"></i>').join('')}</div></div>`
}
const tileInfo = (i) => {
  const id = game.actions[i],
    a = db[id].action
  return names[a] + ' · ' + id + '\n' + descriptions[a]
}
function spotInfo(i) {
  const c = top(game, i),
    stack = game.spots[i]
  if (game.turn >= 12 && !stack.length) return positionLabel(i) + ' · 已收空'
  return (
    positionLabel(i) +
    ' · ' +
    (stack.length ? '自下而上 ' + stack.map((x) => names[x]).join('、') : '空位 · ' + names[c] + '底') +
    '\n' +
    sides[i].map((r) => refName(game, r)).join(' ＋ ') +
    '\n点亮' +
    names[c] +
    '灯可得 ' +
    spec(income(actor(game), c))
  )
}
const cardInfo = (id) =>
  shortCard(id) +
  ' · ' +
  spec(db[id].price) +
  '\n卷轴　' +
  scrollText(id) +
  '\n升级　' +
  spec(db[id].upgraded)
// Match the SVG coordinate system in both the regular and zoomed views.
const frame =
  (W, H) =>
  (x, y, w, h = w) =>
    `style="left:${(100 * (x - w / 2)) / W}%;top:${(100 * (y - h / 2)) / H}%;width:${(100 * w) / W}%;height:${(100 * h) / H}%"`
const boardBox = frame(1900, 649),
  domainBox = frame(1061, 1150)
const locations = [
  [717, 181],
  [552, 331],
  [889, 332],
  [511, 531],
  [715, 532],
  [918, 532],
]
const directions = ['最上方', '中排左边', '中排右边', '底排左边', '底排中间', '底排右边']
const positionLabel = (i) => places[i] + '，' + directions[i]
const spotNumber = (i) => '<span class="spotNumber" aria-hidden="true">' + (i + 1) + '</span>'
const actionCells = [
  [615, 181],
  [818, 185],
  [451, 332],
  [989, 333],
  [612, 533],
  [817, 533],
]
const deckCells = [
  [717, 333],
  [346, 530],
  [1086, 533],
]
const gardenX = [1432, 1506, 1579, 1711, 1784, 1857]
const lanternFace = { coral: 'L04', black: 'L01', ivory: 'L02' }
function spot(i, ms) {
  const stack = game.spots[i],
    c = top(game, i)
  const filter = ms.filter((m) => m.i === i && /^(put|collect):/.test(m.id))
  const legal = mine() && !swapMode && filter.some((m) => !selected || m.c === selected)
  const disks = stack.map((x, n) => `<i class="chip ${x}" style="bottom:${-9 + n * 6}%"></i>`).join('')
  const art =
    tileArt(game.bases[i]) +
    (stack.length
      ? `<div class="tower">${disks}<div class="cap">${tileArt(lanternFace[c])}</div></div><div class="pile">${stack.map((x) => `<i class="${x}"></i>`).join('')}</div>`
      : '')
  return cmd(
    'spot|' + i,
    art + (phase(game) === 'move' || game.spot === i ? spotNumber(i) : ''),
    'spot ' +
      (legal ? 'legal ' : '') +
      (game.spot === i || targetSpot === i ? 'chosen ' : '') +
      (filter.some((m) => m.id === hint) ? 'suggested' : ''),
    boardBox(...locations[i], 73) +
      ' ' +
      tip(spotInfo(i)) +
      ` aria-label="${positionLabel(i)}，${game.turn >= 12 && !stack.length ? '已收空' : colorsTitle[c]}"` +
      (legal && game.turn < 12 && !selected ? ` aria-pressed="${targetSpot === i}"` : ''),
  )
}
function fieldRef(r, ms, adjacent) {
  const i = +r[1],
    deck = r[0] === 'd',
    id = deck ? game.decks[i][0] : game.actions[i]
  const m = ms.find((x) => x.id === 'act:' + r || (deck && x.id === 'buy:' + i))
  const reason = adjacent.find((item) => item.ref === r)?.reason
  const legal = mine() && ((!deck && swapMode) || (m && !reason))
  const hi =
    m?.id === hint || (!deck && hint.startsWith('swap:') && hint.split(':').slice(1).includes(String(i)))
  const inner = deck ? (id ? cardArt(id) + '<small>' + game.decks[i].length + '</small>' : '') : tileArt(id)
  const box = deck ? boardBox(...deckCells[i], 210, 134) : boardBox(...actionCells[i], 98, 86)
  return cmd(
    'ref|' + r,
    inner,
    (deck ? 'deck' : 'actionTile') +
      (legal ? ' legal' : '') +
      (!deck && swapA === i ? ' chosen' : '') +
      (hi ? ' suggested' : '') +
      (game.left.includes(r) ? ' near' : ''),
    box +
      ' ' +
      tip(
        (reason ? reason + '，可改取水井\n' : '') + (deck ? (id ? cardInfo(id) : '牌堆已空') : tileInfo(i)),
      ) +
      ` aria-label="${refName(game, r)}"`,
  )
}
function pawn(i) {
  return `<i class="pawn ${pc(i)}">${mon(i)}</i>`
}
function road(i, ms) {
  const pos = i
    ? [
        [1253, 533],
        [1089, 334],
        [924, 202],
      ]
    : [
        [186, 526],
        [352, 331],
        [511, 201],
      ]
  const seat = game.ps.findIndex((p) => p.path === i)
  let html = game.paths[i]
    .map((id, j) => `<div class="pathArt" ${boardBox(...pos[j], 86, 171)}>${tileArt(id, !j)}</div>`)
    .join('')
  for (let n = 1; n <= 7; n++) {
    const [x, y] = pos[Math.floor((n - 1) / 3)],
      isHere = seat >= 0 && game.ps[seat].step === n
    const action = ms.find((m) => m.id === 'climb:' + i + ':' + n)
    const label = `${i ? '右' : '左'}路 第 ${n} 格 · 旗帜 ×${data.board.climbing.flagMultiplierBySpace[n]}\n${spec(climbEffect(game, i, n))}`
    html += cmd(
      'step|' + i + '|' + n,
      isHere ? pawn(seat) : '',
      'step' + (mine() && action ? ' legal' : '') + (action?.id === hint ? ' suggested' : ''),
      (n === 7 ? boardBox(x, y, 68, 47) : boardBox(x, y + 54 * (1 - ((n - 1) % 3)), 82, 53)) +
        ' ' +
        tip(label) +
        ` aria-label="${label}"`,
    )
  }
  return html
}
function playAreas(ms) {
  function asset(op, i, box, art, text) {
    const valid = mine() && ms.some((m) => m.id.startsWith(op + ':') && m.i === i)
    return cmd(
      'product|' + op + '|' + i,
      art,
      'product ' + op + (valid ? ' legal' : '') + (hint.startsWith(op + ':' + i) ? ' suggested' : ''),
      box + ' ' + tip(text) + ` aria-label="${text}"`,
    )
  }
  const yards = game.yards
    .map((id, i) => {
      const coords = i
        ? [
            [0.183, 0.794],
            [0.51, 0.794],
            [0.827, 0.794],
          ]
        : [
            [0.339, 0.49],
            [0.674, 0.49],
            [0.183, 0.794],
            [0.51, 0.794],
            [0.827, 0.794],
          ]
      const marks = owners(game, 'training', i)
        .map(
          (seat, j) => `<span class="placed" ${frame(1, 1)(...coords[j], 0.2, 0.267)}>${pawn(seat)}</span>`,
        )
        .join('')
      return asset(
        'train',
        i,
        boardBox(i ? 1764 : 1506, 192, 254, 189),
        tileArt(id) + marks,
        names[db[id].kind] +
          ' · ' +
          spec(db[id].cost) +
          '\n' +
          db[id].chooseOne.map(spec).join(' 或 ') +
          '\n' +
          (i ? '头盔倍率 +2' : '武士刀、头盔倍率各 +1'),
      )
    })
    .join('')
  const plots = game.gardens
    .map((id, i) => {
      const x = data.board.gardenColumns[i]
      const marks = owners(game, 'garden', i)
        .map(
          (seat, j) =>
            `<span class="placed" ${frame(74, 204)(37, j ? 174 : 107, 52, 52)}>${pawn(seat)}</span>`,
        )
        .join('')
      return asset(
        'plant',
        i,
        boardBox(gardenX[i], 404, 74, 204),
        tileArt(id, i < 3) + marks,
        '第 ' +
          (i + 1) +
          ' 列 · ' +
          spec({ food: x.food }) +
          '\n' +
          spec(gardenEffect(game, i)) +
          '\n终局 ' +
          spec(x.icons),
      )
    })
    .join('')
  const wares = game.goods
    .map(([id], i) =>
      asset(
        'goods',
        i,
        boardBox(i ? 1841 : 1636, 600, 71),
        id ? tileArt(id) + '<small>' + game.goods[i].length + '</small>' : '',
        id ? names[db[id].kind] + ' · ' + spec(db[id].cost) + '\n' + spec(db[id].icons) : '售罄',
      ),
    )
    .join('')
  return (
    yards +
    plots +
    wares +
    [
      ['train', 1346, 172],
      ['garden', 1347, 421],
      ['trade', 1346, 595],
    ]
      .map(([k, x, y]) =>
        cmd(
          'zone|' + k,
          '',
          'areaLink',
          boardBox(x, y, 59, 89) + ' ' + tip(descriptions[k]) + ` aria-label="${names[k]}"`,
        ),
      )
      .join('')
  )
}
function track() {
  return game.ps
    .map((p, i) => {
      const total = game.phase === 'done' ? score(p).total : p.points
      const label = nextName(i) + ' · ' + (game.phase === 'done' ? '终局总分 ' : '即时分 ') + total
      const pos = (total - 1) % 40
      const same = game.ps.every(
        (q) => ((game.phase === 'done' ? score(q).total : q.points) - 1) % 40 === pos,
      )
      const mark = total
        ? cmd(
            'score',
            pawn(i) + (total > 40 ? '<small>+' + Math.floor((total - 1) / 40) * 40 + '</small>' : ''),
            'scorePiece',
            boardBox(
              29 + pos * 47.28 + (same ? (i ? 9 : -9) : 0),
              same ? (i ? 32 : 18) : 25,
              same ? 30 : 38,
            ) +
              ' ' +
              tip(label),
          )
        : ''
      return (
        mark +
        (p.step === 0
          ? cmd(
              'road|' + (p.path ?? i),
              pawn(i),
              'courtier',
              boardBox(i ? 92 : 37, 580, 46) + ' ' + tip(nextName(i) + ' · 城门'),
            )
          : '')
      )
    })
    .join('')
}
function board(ms, adjacent) {
  return `<div class="field"><div class="board"><img class="original" alt="姬路城公共版图" draggable="false" src="${photo('43F')}">
  ${cmd('score', '', 'strip', boardBox(950, 25, 1896, 50) + ' aria-label="计分轨" ' + tip('查看双方得分'))}
  ${cmd('water', '', 'wellArea' + (mine() && phase(game) === 'action' ? ' legal' : ''), boardBox(165, 131, 319, 126) + ' aria-label="水井" ' + tip('水井 · 可代替一项相邻行动'))}
  ${[0, 1].map((i) => road(i, ms)).join('')}${track()}
  ${actionCells.map((_, i) => fieldRef('a' + i, ms, adjacent)).join('')}
  ${deckCells.map((_, i) => fieldRef('d' + i, ms, adjacent)).join('')}
  ${locations.map((_, i) => spot(i, ms)).join('')}
  ${playAreas(ms)}
  </div></div>`
}
function crests(kind, i, n) {
  const used = owners(game, kind, i)
  return (
    '<div class="slots">' +
    Array.from({ length: n }, (_, j) => (j < used.length ? pawn(used[j]) : '<b></b>')).join('') +
    '</div>'
  )
}
function lampFace(id) {
  return '<span class="lampFace">' + cardArt(id) + '</span>'
}
function market() {
  const cards = game.lamps
    .map((id) => {
      if (!id) return '<span class="emptyOffer">已取完</span>'
      const card = db[id]
      const label = colorsTitle[card.color] + ' · ' + spec(card.income)
      return cmd(
        'zone|lamps',
        lampFace(id) + '<span>' + names[card.color] + '灯 ' + tokens(card.income, 18) + '</span>',
        'shelfCard',
        peek(id, false, label),
      )
    })
    .join('')
  return (
    '<section class="lampShelf">' +
    cmd(
      'zone|lamps',
      '灯笼牌<span>牌库余 ' + game.supply.length + ' 张</span>' + ui('arrow', 15),
      'shelfTitle',
    ) +
    '<div class="shelfCards">' +
    cards +
    '</div></section>'
  )
}
function domainBoard(i, preview = false) {
  const p = game.ps[i]
  const treasury = Array.from({ length: Math.min(10, p.coin + p.seal) }, (_, j) => {
    const type = j < p.coin ? 'coin' : 'seal'
    return `<span class="treasure" ${domainBox(147 + 155 * (j % 5), 91 + 153 * Math.floor(j / 5), 145)}>${icon(type)}</span>`
  }).join('')
  const cubes = resources
    .map(
      (k, j) =>
        `<span class="resourceCube" ${domainBox(409 + 136 * j, 964 - 71.5 * p[k], 60)} ${tip(names[k] + ' × ' + p[k])}></span>`,
    )
    .join('')
  const swaps = Array.from(
    { length: p.swap },
    (_, j) => `<span class="treasure" ${domainBox(196, 558 + 211 * j, 158)}>${icon('swap')}</span>`,
  ).join('')
  const canSwap = mine() && game.p === i && phase(game) === 'move' && p.swap && !game.swapped
  const canChange = mine() && game.p === i && baseMoves().some((m) => m.id.startsWith('exchange:'))
  const puts =
    !preview && mine() && game.p === i && phase(game) === 'move' && game.turn < 12 && !swapMode
      ? baseMoves().filter((m) => m.id.startsWith('put:') && (targetSpot < 0 || m.i === targetSpot))
      : null
  const lamps = colors
    .map((c, j) => {
      const active = puts?.some((m) => m.c === c)
      const canLight = !preview && mine() && game.p === i && phase(game) === 'light'
      const key = active ? 'color|' + c : canLight ? 'go|light:' + c : 'player|' + i
      const info =
        colorsTitle[c] +
        '剩余 ' +
        p.tokens[c] +
        ' 枚\n' +
        (active
          ? targetSpot >= 0
            ? '放到' + places[targetSpot]
            : selected === c
              ? '再次点击取消'
              : '选择或拖到城中灯位'
          : '点亮可得 ' + spec(income(p, c)))
      return cmd(
        key,
        `<b>${p.tokens[c]}</b>`,
        'miniLamp ' +
          c +
          (active && selected === c ? ' chosen' : '') +
          (canLight || (active && (!selected || selected === c)) ? ' legal' : '') +
          (active && hint.endsWith(':' + c) ? ' suggested' : ''),
        domainBox(912, 84 + 361 * j, 117) +
          ' ' +
          tip(info) +
          (active ? ` draggable="true" aria-pressed="${selected === c}"` : puts ? ' disabled' : '') +
          ` aria-label="${info}"`,
      )
    })
    .join('')
  return `<div class="mat" ${preview ? 'inert' : ''}><img class="original" src="${photo('53F')}" alt="${nextName(i)}的个人版图" draggable="false">
  ${cmd('player|' + i, '', 'matDetails', 'aria-label="查看领地"')}
  ${treasury}${cubes}${swaps}${lamps}
  ${cmd(canChange ? 'exchange' : 'player|' + i, '', 'convert', domainBox(518, 367, 249, 85) + ' aria-label="兑换资源" ' + tip('2 大名印兑换 1 资源'))}
  ${cmd(canSwap ? 'swap' : 'player|' + i, '', 'swapZone', domainBox(194, 664, 172, 375) + ' aria-label="交换行动板块" ' + tip('换位标记 × ' + p.swap + (canSwap ? ' · 点击交换两块行动板块' : '')))}
  </div>`
}
const peek = (id, back, description) =>
  `data-face="${id}" data-side="${back ? 'back' : 'front'}" aria-label="${esc(description)}" ${tip(description)}`

const influenceKinds = ['flag', 'weapon', 'origami']
const kindMark = { flag: 'flag', weapon: 'kabuto', origami: 'blue' }
function pileCards(p, k) {
  if (colors.includes(k)) return p.lamps.filter((id) => db[id].color === k)
  return p.cards
    .filter((id) => db[id].kind === k)
    .reverse()
    .sort((a, b) => Number(p.up.includes(a)) - Number(p.up.includes(b)))
}

// A slot always occupies one of the three painted bands. Keep at most
// two individual targets on the board, and the full list in the dialog.
function pileRow(i, k, ms) {
  const p = game.ps[i],
    lamp = colors.includes(k),
    ids = pileCards(p, k),
    n = ids.length
  const label = lamp ? colorsTitle[k] : names[k]
  const flipped = lamp ? 0 : ids.filter((id) => p.up.includes(id)).length
  const ready = (id) => game.p === i && mine() && ms.some((m) => m.id === 'up:' + id)
  const canUpgrade = !lamp && ids.some(ready)
  const details = lamp ? '点亮共得 ' + spec(income(p, k)) : '已升级 ' + flipped + ' / ' + n
  const info =
    label +
    '牌 · ' +
    n +
    ' 张\n' +
    details +
    (n ? '\n' + (canUpgrade ? '点击选择要升级的牌' : '点击展开牌堆') : '')
  const compact = `<span class="pileMini">${lamp ? lantern(k) : icon(kindMark[k], 16)}<b>${n}</b></span>`
  let loose = '',
    stack = ''
  if (n <= 2) {
    if (!lamp && !n) loose = cmd('player|' + i, label, 'vacancy', tip('尚未获得' + label + '牌'))
    loose += ids
      .map((id) => {
        if (lamp) {
          const back = db[id].kind === 'start'
          return cmd(
            'player|' + i + '|' + id,
            cardArt(id, back),
            'heldLamp',
            peek(id, back, label + '牌 · ' + spec(db[id].income) + '\n' + details),
          )
        }
        const up = p.up.includes(id),
          eligible = ready(id),
          move = 'up:' + id
        const marks = Object.entries(db[id].upgraded)
          .map(([s, q]) => icon(s, 17).repeat(q))
          .join('')
        return cmd(
          eligible ? 'go|' + move : 'player|' + i + '|' + id,
          cardArt(id, up) + `<span class="edge">${marks}</span>${up ? '<span class="flipped">✓</span>' : ''}`,
          'held' +
            (up ? ' upgraded' : '') +
            (eligible ? ' eligible' : '') +
            (eligible && hint === move ? ' suggested' : ''),
          peek(id, up, (eligible ? '点击升级 · ' : up ? '已升级 · ' : '未升级 · ') + cardInfo(id)),
        )
      })
      .join('')
  } else if (lamp) {
    // Every card grants exactly one resource. The base income remains on the mat.
    const marks = ids.map((id) => icon(Object.keys(db[id].income)[0], 18)).join('')
    stack = `<span class="pileFace"><b>× ${n}</b><span class="pileIcons">${marks}</span></span>`
  } else {
    stack = `<span class="pileFace">${cardArt(ids[0], p.up.includes(ids[0]))}<b>×${n}</b><small>已升 ${flipped}</small></span>`
  }
  const summary = cmd(
    'pile|' + i + '|' + k,
    compact + stack,
    'cardPile' +
      (canUpgrade ? ' eligible' : '') +
      (canUpgrade && ids.some((id) => hint === 'up:' + id) ? ' suggested' : ''),
    tip(info) + ' aria-label="' + esc(info) + '"' + (n ? ' aria-haspopup="dialog"' : ' disabled'),
  )
  return `<div class="${lamp ? 'ribbons' : 'fan'} ${k} ${n > 2 ? 'grouped' : ''}" role="group" data-count="${n}" aria-label="${label} ${n} 张">${loose}${summary}</div>`
}

function pileDialog(i, k, ms) {
  const p = game.ps[i],
    ids = pileCards(p, k),
    lamp = colors.includes(k)
  if (!ids.length) return
  const title = nextName(i) + ' · ' + (lamp ? colorsTitle[k] : names[k]) + '牌 × ' + ids.length
  if (lamp) {
    modal(title, `<div class="pileTotal">点亮共得 ${tokens(income(p, k))}</div>${lampList(ids)}`, 'pileView')
    return
  }
  const flipped = ids.filter((id) => p.up.includes(id)).length
  const choicesById = new Map(ms.filter((m) => m.id.startsWith('up:')).map((m) => [m.card, m]))
  const cards = ids
    .map((id) => {
      const m = game.p === i && mine() && choicesById.get(id)
      const action = m ? moveBtn(m, '升级这张牌', 'primary upgradeHere') : ''
      return cardPreview(id, p.up.includes(id), action)
    })
    .join('')
  modal(title, `<div class="pileTotal">已升级 ${flipped} / ${ids.length}</div>${cards}`, 'pileView')
}
function lampList(ids) {
  return (
    '<div class="lampInventory">' +
    ids
      .map(
        (id) =>
          `<div data-owned="${id}">${cardArt(id, db[id].kind === 'start')}<small>${colorsTitle[db[id].color]} · ${spec(db[id].income)}</small></div>`,
      )
      .join('') +
    '</div>'
  )
}
function playerPanel(i, ms) {
  const p = game.ps[i],
    v = score(p),
    active = game.p === i && game.phase !== 'done'
  const piles = influenceKinds.map((k) => pileRow(i, k, ms)).join('')
  const acquired = colors.map((c) => pileRow(i, c, ms)).join('')
  const status = active ? (game.phase === 'start' ? '选牌中' : '行动中') : ''
  const level = config.mode === 'bot' && i ? difficulty(config) : ''
  const pick = (k) => active && mine() && ms.find((m) => m.id === 'gain:' + k || m.id === 'discard:' + k)
  const point = pick('points')
  const counters = [...resources, ...money, 'swap', 'clan']
    .map((k) => {
      const detail = resources.includes(k)
        ? ' · 上限 7'
        : money.includes(k)
          ? ' · 钱币和大名印合计上限 10'
          : k === 'swap'
            ? ' · 上限 2'
            : ''
      const action = pick(k)
      const contents = icon(k, 22) + '<b>' + (k === 'clan' ? remaining(p) : p[k]) + '</b>'
      const label = (names[k] || '剩余家徽') + detail
      const actionLabel = action && action.title + (action.info ? ' · ' + action.info : '')
      const inner = action
        ? moveBtn(action, contents, 'counterPick', tip(actionLabel) + ` aria-label="${actionLabel}"`)
        : contents
      return `<span ${action ? '' : tip(label)}>${inner}</span>`
    })
    .join('')
  const playerName = nextName(i)
  return `<section class="player ${pc(i)} ${active ? 'turn' : ''}">
  <div class="playerTop">
  ${cmd('player|' + i, mon(i) + '<span><b>' + playerName + '</b><small>' + (status || level || '领地') + '</small></span>', 'domain', tip(playerName + ' ' + status + ' ' + level + '\n领地 · ' + p.cards.length + ' 张影响力牌，' + p.goods.length + ' 件商品') + ' aria-label="' + playerName + '的领地 ' + status + '"')}
  <div class="resources">${counters}</div>
  ${point ? moveBtn(point, icon('points', 20) + '<em>' + v.total + '</em>', 'total counterPick', tip(point.title) + ' aria-label="领取 1 家族分"') : cmd('score', icon('points', 20) + '<em>' + v.total + '</em>' + ui('arrow', 14), 'total', tip('当前预计总分 · 即时分 ' + p.points + '\n点击对比双方计分'))}</div>
  <div class="estate"><div class="owned hand">${piles}</div>${domainBoard(i)}<div class="owned extras">${acquired}</div></div>
  </section>`
}
function landingInfo(i) {
  const p = actor(game)
  const putting = game.turn < 12
  if (i < 0) {
    const list = colors
      .map((c) => {
        const { gains } = lampReward(p, c)
        return `<div class="colorYield">${lantern(c)}<b>${colorsTitle[c]}</b><span class="gainList">${namedGains(gains) || '库存已满'}</span></div>`
      })
      .join('')
    return `<b>${putting ? '盖住什么颜色，就领哪份奖励' : '收回什么颜色，就领哪份奖励'}</b>${list}`
  }
  const c = top(game, i)
  const actions = sides[i]
    .map((ref, index) => {
      const { name, detail } = actionSummary(game, ref)
      return `<div class="nextSide"><span>${index ? '右侧' : '左侧'}</span><b>${name}</b><span>${detail}</span></div>`
    })
    .join('')
  const source = (putting ? '盖住' : '收回') + colorsTitle[c]
  return `<div class="immediate"><b>${places[i]} · ${source}后立即获得</b>${rewardDetail(p, c)}</div>
    <div class="upcoming"><b>接着，左右两侧各行动一次</b>${actions}</div>`
}

// The inset is a window onto the same 1900 × 649 coordinate system as the board.
// Keep action tiles and face-up decks as landmarks, with only the six lamps clickable.
function castleMap(slots) {
  const [x, y, w, h] = [237, 70, 960, 570]
  const crop = frame(w, h)(1900 / 2 - x, 649 / 2 - y, 1900, 649)
  const tiles = actionCells
    .map(
      (xy, i) =>
        `<span aria-hidden="true" class="mapTile" ${boardBox(...xy, 98, 86)}>${tileArt(game.actions[i])}</span>`,
    )
    .join('')
  const decks = deckCells
    .map((xy, i) => {
      const id = game.decks[i][0]
      return id
        ? `<span aria-hidden="true" class="mapDeck" ${boardBox(...xy, 210, 134)}>${cardArt(id)}</span>`
        : ''
    })
    .join('')
  return `<div class="slotKeys" style="aspect-ratio:${w}/${h}" role="group" aria-label="城堡灯位，编号与棋盘相同">
    <div class="slotScene" ${crop}><img class="original" src="${photo('43F')}" alt="" draggable="false">${tiles}${decks}${slots}</div>
  </div>`
}

function placementControls(ms, exchange) {
  const p = actor(game),
    putting = game.turn < 12,
    locked = targetSpot >= 0
  const suggestion = ms.find((m) => m.id === hint)
  const label = locked
    ? places[targetSpot] + ' · ' + directions[targetSpot]
    : selected
      ? '已选' + colorsTitle[selected]
      : '点选灯位'
  const guide = locked
    ? '<div class="mapTools">' +
      exchange +
      cmd('clearLamp', ui('close', 15) + '取消', 'cancelSpot', 'aria-label="取消选择"') +
      '</div>'
    : '<span>' + (selected ? '点亮起的编号直接放灯' : '编号与棋盘一致') + '</span>'
  const advice =
    suggestion && !locked
      ? '<span class="advice">' + ui('hint', 16) + '建议 · ' + suggestion.title + '</span>'
      : ''
  const slots = locations
    .map((xy, i) => {
      const options = ms.filter(
        (m) => m.i === i && /^(put|collect):/.test(m.id) && (!selected || m.c === selected),
      )
      const empty = game.turn >= 12 && !game.spots[i].length
      const cls = 'slotKey' + (options.some((m) => m.id === hint) ? ' suggested' : '')
      return cmd(
        'locate|' + i,
        '<span class="mapLamp">' + (empty ? '空' : lantern(top(game, i))) + spotNumber(i) + '</span>',
        cls,
        boardBox(...xy, 160, 150) +
          ` aria-label="${spotInfo(i)}" aria-pressed="${targetSpot === i}"` +
          (options.length ? '' : ' disabled'),
      )
    })
    .join('')
  let controls = ''
  if (locked && putting) {
    const available = ms.filter((m) => m.id.startsWith('put:') && m.i === targetSpot)
    const buttons = available
      .map((m) => {
        const c = m.c
        const title = '放' + colorsTitle[c]
        return moveBtn(
          m,
          lantern(c) + '<span>' + title + '<small>手里有 ' + p.tokens[c] + ' 盏</small></span>',
          'quick lampKey',
          `aria-label="${title}到 ${places[targetSpot]}，手里有 ${p.tokens[c]} 盏"`,
        )
      })
      .join('')
    const rule = available.length > 1 ? '两种颜色奖励相同' : '只能放' + colorsTitle[available[0].c]
    controls = `<div class="placeStep"><b>放到 ${places[targetSpot]}</b><span>${rule}</span></div><div class="lampKeys">${buttons}</div>`
  } else if (locked) {
    const m = ms.find((x) => x.id === 'collect:' + targetSpot)
    controls =
      '<div class="lampKeys">' +
      moveBtn(m, lantern(m.c) + '收回' + colorsTitle[m.c], 'primary collectKey') +
      '</div>'
  }
  return `${advice}<div class="placeStep"><b>${label}</b>${guide}</div>
    ${castleMap(slots)}
    <div class="landing" aria-live="polite" aria-atomic="true">${landingInfo(targetSpot)}</div>${controls}`
}

// Hover changes only the readout and the two neighboring highlights.
// Keep the board nodes in place during pointer, focus and drag events.
function showLanding(i) {
  const line = $('.placing')
  if (!line || line.dataset.preview === String(i)) return
  line.dataset.preview = String(i)
  document.querySelectorAll('.board .spot, .slotKey').forEach((el) => {
    el.classList.toggle('previewing', el.dataset.cmd.split('|')[1] === String(i))
  })
  line.querySelector('.landing').innerHTML = landingInfo(i)
  document.querySelectorAll('.board .neighbor').forEach((el) => el.classList.remove('neighbor'))
  if (i >= 0) for (const r of sides[i]) $('.board [data-cmd="ref|' + r + '"]').classList.add('neighbor')
}

function sideControls(adjacent) {
  return adjacent
    .map(({ ref, move, well, reason, cost }) => {
      const left = sides[game.spot][0] === ref
      const side = left ? '左' : '右'
      const deck = ref[0] === 'd'
      const id = deck ? game.decks[ref[1]][0] : game.actions[ref[1]]
      const { name, detail } = actionSummary(game, ref)
      const tooltip = deck ? (id ? cardInfo(id) : '牌堆已空') : tileInfo(+ref[1])
      const info = reason || (!deck && spec(cost) ? '至少付 ' + priceText(cost) : detail)
      const art = deck ? (id ? cardArt(id) : '') : tileArt(id)
      const label = '<b>' + side + '侧</b>' + (deck && !id ? '空牌堆' : name)
      const price = reason ? '<em>' + reason + '</em>' : '<span class="sideDetail">' + info + '</span>'
      const choose = cmd(
        'ref|' + ref,
        art + '<span class="actionName">' + label + '</span>' + price,
        'actionKey' + (reason ? ' limited' : '') + (move?.id === hint ? ' suggested' : ''),
        `aria-label="${side}侧${name} ${info}" ` + tip((reason ? reason + '\n' : '') + tooltip),
      )
      const water = moveBtn(
        well,
        '改取水',
        'wellKey',
        `aria-label="用水井代替${side}侧${name}" ` +
          tip('用水井代替' + side + '侧' + name + '，自选一项奖励'),
      )
      return `<div class="sideChoice" data-ref="${ref}">${choose}${water}</div>`
    })
    .join('')
}

const pickTitles = {
  garden: '选择庭园列',
  train: '选择训练奖励',
  court: '选择晋升落点',
  trade: '选择商品或牌',
  buy: '购买影响力牌',
  free: '免费取牌',
  up: '升级影响力牌',
  take: '取灯笼牌',
  combo: '取牌并点灯',
}

function pickArt(m, kind) {
  if (m.card) return cardArt(m.card, kind === 'up')
  if (m.tile) return tileArt(m.tile)
  if (kind === 'garden') return tileArt(game.gardens[m.i], m.i < 3)
  if (kind === 'train') return tileArt(game.yards[m.i])
  return icon('flag', 28)
}

function lampOffer(m, combo) {
  const p = actor(game)
  const { color, income: bonus } = db[m.card]
  const total = combo ? lampReward({ ...p, lamps: [...p.lamps, m.card] }, color) : null
  const title = names[color] + '灯笼'
  const info = Object.entries(bonus)
    .map(([k, n]) => icon(k, 22) + names[k] + ' +' + n)
    .join('')
  const gain = total
    ? '<small>这次共得 ' +
      (namedGains(total.gains) || '0') +
      '</small>' +
      (total.note ? '<small class="rewardWarning">' + total.note + '</small>' : '')
    : ''
  return moveBtn(
    m,
    lampFace(m.card) +
      `<span class="pickDetail"><b>${title}</b><span class="lampGain">${info}</span>${gain}</span>` +
      ui('arrow'),
    'pickRow lampOffer',
    `aria-label="${title}，${spec(bonus)}${total ? '，点亮共得' + (spec(total.gains) || '0') + total.note : ''}"`,
  )
}

const panelCardName = (id) => names[db[id].kind] + '牌 · 编号 ' + id.slice(1)

function pickList(kind, items) {
  const rows = [...items.available, ...items.blocked]
    .map((m) => {
      if (kind === 'take' || kind === 'combo') return lampOffer(m, kind === 'combo')
      const missing = shortfall(actor(game), m.cost)
      const name = m.card ? panelCardName(m.card) : m.title
      let info = m.info
      if (kind === 'up') info = '牌背　' + info
      if (kind === 'garden' || m.tile) info = '终局 ' + info
      if (kind === 'court') info += ' · 旗帜倍率 ×' + data.board.climbing.flagMultiplierBySpace[m.n]
      if (m.id.startsWith('buy:')) info = '卷轴 ' + info + ' · 升级 ' + spec(db[m.card].upgraded)
      return moveBtn(
        m,
        `<span class="pickArt">${pickArt(m, kind)}</span><span class="pickDetail"><b>${name}</b><small>${info}</small></span><span class="pickPrice">${costLine(m.cost)}${missing || ui('arrow', 16)}</span>`,
        'pickRow',
        m.ways.length ? '' : 'disabled',
      )
    })
    .join('')
  return '<div class="pickList">' + rows + '</div>'
}

function rewardControls(options) {
  return (
    '<div class="rewardKeys">' +
    options
      .map((m) => {
        const label = m.title + (m.info ? ' · ' + m.info : '')
        const key = m.resource
        return moveBtn(
          m,
          icon(key, 24) + names[key] + (m.info ? '<small>已满</small>' : ''),
          'quick' + (m.info ? ' limited' : ''),
          tip(label) + ` aria-label="${label}"`,
        )
      })
      .join('') +
    '</div>'
  )
}

function startingCards(options) {
  return (
    '<div class="startKeys">' +
    options
      .map((m) => {
        const card = db[m.card]
        return moveBtn(
          m,
          cardArt(m.card) +
            '<span class="openingGains">' +
            namedGains(card.initial) +
            '</span>' +
            '<span class="bonus">' +
            names[card.color] +
            '灯额外 ' +
            namedGains(card.income) +
            '</span>' +
            ui('arrow'),
          'starter',
          peek(
            m.card,
            false,
            colorsTitle[card.color] + ' · ' + spec(card.initial) + '，此后点亮额外获得' + spec(card.income),
          ),
        )
      })
      .join('') +
    '</div>'
  )
}

function recentMoves() {
  if (!pref.hints || !game.log.length) return ''
  const lines = game.log
    .slice(-3)
    .reverse()
    .map(
      (l) =>
        `<div class="recentMove ${pc(l.p)}"><b>${nextName(l.p)}</b><span>${esc(l.text)}${l.change ? '<small>' + esc(l.change) + '</small>' : ''}</span></div>`,
    )
    .join('')
  return '<div class="recent">' + cmd('log', '最近行动' + ui('arrow', 14)) + lines + '</div>'
}

function actionPanel(ms, adjacent) {
  const kind = phase(game),
    t = menu(game)
  const options = ms.filter((m) => !m.id.startsWith('exchange:') && !['back', 'skip'].includes(m.id))
  const hm = ms.find((m) => m.id === hint)
  const exchangeButton = ms.some((m) => m.id.startsWith('exchange:'))
    ? cmd('exchange', icon('seal', 19) + '兑换', 'secondary', tip('2 大名印兑换 1 资源'))
    : ''
  let title = pickTitles[kind],
    note = '',
    body = '',
    mode = ''
  let footer = ms
    .filter((m) => ['back', 'skip'].includes(m.id))
    .map((m) => moveBtn(m, null, 'secondary'))
    .join('')
  if (kind === 'done') {
    const v = result(game)
    title = '终局结算'
    note = v.winner < 0 ? '双方共享胜利' : nextName(v.winner) + '获胜'
    body = cmd('score', ui('trophy') + '查看结算', 'primary')
  } else if (!mine()) {
    mode = 'waitingTurn'
    footer = ''
    title = onlineError ? '正在重新连接…' : netLock ? '正在提交…' : isBot() ? '电脑正在行动' : '等待对手'
  } else if (panelMode) {
    const exchange = panelMode === 'exchange'
    title = exchange ? '兑换资源' : '水井替代'
    note = exchange ? '支付 2 枚大名印，换取 1 份资源。' : '选择要改为取水的一侧。'
    body = exchange
      ? rewardControls(ms.filter((m) => m.id.startsWith('exchange:')))
      : adjacent
          .map(({ well, ref }) =>
            moveBtn(well, (sides[game.spot][0] === ref ? '左侧 · ' : '右侧 · ') + well.info, 'quick'),
          )
          .join('')
    footer = cmd('dismiss', '返回', 'secondary')
  } else {
    if (kind === 'move') {
      if (swapMode) {
        title = '交换行动板块'
        note = swapA < 0 ? '选择要交换的两块板块。' : '已选' + refName(game, 'a' + swapA) + '，再选一块。'
        body =
          '<div class="swapKeys">' +
          game.actions
            .map((id, i) =>
              cmd('ref|a' + i, tileArt(id) + names[db[id].action], 'quick', `aria-pressed="${swapA === i}"`),
            )
            .join('') +
          '</div>'
        footer = cmd('swap', '取消换位', 'secondary')
      } else {
        title = game.turn < 12 ? '放置灯笼' : '收回灯笼'
        mode = 'placing' + (targetSpot >= 0 ? ' locked' : '')
        body = placementControls(ms, exchangeButton)
        if (selected) footer = cmd('clearLamp', ui('close', 16) + '取消选择', 'secondary')
        else if (targetSpot < 0 && ms.some((m) => m.id.startsWith('swap:')))
          footer = cmd('swap', icon('swap', 21) + '换位', 'secondary', tip('用 1 枚换位标记交换两块行动板块'))
      }
    } else if (kind === 'start') {
      title = '选择初始资源'
      note = '选一张牌拿资源。以后每次点亮同色灯，还能多领一份奖励。'
      body = startingCards(options)
    } else if (kind === 'action') {
      const both = game.left.length === 2
      title = both ? '先做哪一项？' : '还剩一项行动'
      const change = game.log.at(-1)?.change
      note =
        (change ? '<div class="lastChange">上一步　' + esc(change) + '</div>' : '') +
        (both ? '左右各做一次，顺序由你决定。' : '做完这一项，就能结束回合。')
      body =
        '<div class="sideKeys">' +
        sideControls(adjacent) +
        '</div>' +
        '<div class="panelNote">不想做或付不起？点「改取水」，用这一侧的行动换一份自选奖励。</div>'
    } else if (kind === 'finish') {
      title = '回合完成'
      if (game.turn === 11) note = '归程开始后由' + nextName(game.p) + '先手。'
      const gains = game.log.filter((x) => x.turn === game.turn && x.change).map((x) => esc(x.change))
      body =
        (gains.length ? cmd('log', gains.join('<br>'), 'turnChanges') : '') +
        moveBtn(options[0], ui('check', 20) + options[0].title, 'primary')
    } else if (kind === 'pay') {
      title = '选择支付组合'
      note = t.move.title
      body =
        '<div class="payKeys">' +
        options.map((m) => moveBtn(m, priceText(m.bill), 'quick')).join('') +
        '</div>'
    } else if (kind === 'scroll') {
      const card = db[t.id]
      title = '使用卷轴？'
      body =
        '<div class="scrollCard">' +
        cardArt(t.id) +
        '<b>' +
        panelCardName(t.id) +
        '</b><span>' +
        spec(card.scroll) +
        '</span></div>' +
        (options.length
          ? moveBtn(
              options[0],
              '使用卷轴' + (spec(card.scrollCost) ? '，另付 ' + priceText(card.scrollCost) : ''),
              'primary',
            )
          : '<em>使用卷轴需另付 ' +
            priceText(card.scrollCost) +
            '，还' +
            shortfall(actor(game), card.scrollCost) +
            '</em>')
    } else if (pickTitles[kind]) {
      const items = decision(game)
      note = items.reason
      if (!note) {
        if (t.less) note = '费用已减免 1 资源'
        else if (kind === 'up') note = '还可升级 ' + t.n + ' 张。升级后才计分。'
        else if (kind === 'take') note = '选一张牌。以后每次点亮同色灯，都能多领这份奖励。'
        else if (kind === 'combo') note = '选一张牌，立即领取该颜色的全部奖励，包括新牌的奖励。'
      }
      body = pickList(kind, items)
    } else if (kind === 'light') {
      title = '选择点灯颜色'
      note = '任选一种颜色领奖，无需再放灯。'
      body = options
        .map((m) =>
          moveBtn(
            m,
            '<span aria-hidden="true">' +
              lantern(m.c) +
              '</span><b>' +
              colorsTitle[m.c] +
              '</b><span>' +
              rewardDetail(actor(game), m.c) +
              '</span>',
            'quick lightKey',
          ),
        )
        .join('')
    } else {
      title = {
        any: '领取 1 资源',
        mixed: '选择货币',
        well: '取水领奖',
        discard: '弃掉 1 枚',
      }[kind]
      if (kind === 'well' || kind === 'mixed') note = '任选一项，数量加 1。'
      if (kind === 'discard') note = '钱币和大名印合计最多保留 10 枚。'
      body = rewardControls(options)
    }
    if (!mode.includes('locked')) footer = exchangeButton + footer
    if (hm && !mode.includes('placing'))
      note = `<span class="advice">${ui('hint', 16)}建议 · ${hm.title} ${hm.info || ''}</span>`
  }
  const tools = online
    ? cmd('leave', ui('back') + '本机桌') + cmd('online', ui('room') + '房间')
    : cmd('undo', ui('back') + '撤销<kbd>Z</kbd>', '', moves.length ? '' : 'disabled') +
      cmd('hint', ui('hint') + (hint ? '收起建议' : '建议') + '<kbd>H</kbd>', '', mine() ? '' : 'disabled')
  const taking = mine() && !panelMode && ['take', 'combo'].includes(kind)
  const badge = taking
    ? '牌库余 ' + game.supply.length + ' 张'
    : kind === 'done'
      ? ''
      : nextName(game.p) + ' · ' + clanName(game.p)
  return `<aside class="actionPanel ${mode}" data-phase="${kind}" aria-label="对局行动">
    <div class="actionHead">${mon(game.p)}<h2 aria-live="polite">${title}</h2><span>${badge}</span></div>
    <div class="prompt">${note ? '<div class="panelNote">' + note + '</div>' : ''}${body}</div>
    ${footer ? '<div class="actionFoot">' + footer + '</div>' : ''}
    ${recentMoves()}${taking ? '' : market()}
    <div class="tableTools">${tools}${mode.includes('locked') ? cmd('zone|lamps', '灯笼牌', 'compactShelf') : ''}</div>
  </aside>`
}

function showChanges(previous) {
  if (
    !previous ||
    !pref.motion ||
    !Element.prototype.animate ||
    matchMedia('(prefers-reduced-motion: reduce)').matches ||
    watch
  )
    return
  if (game.log.length <= previous.log.length) return
  const seat = previous.p,
    p = previous.ps[seat],
    q = game.ps[seat]
  const boardNode = $('.player.' + pc(seat))
  const pulse = (el) =>
    el?.animate(
      [
        { background: '#ffde81', transform: 'scale(1.23)' },
        { background: 'transparent', transform: 'scale(1)' },
      ],
      { duration: 590, easing: 'ease-out' },
    )
  ;[...resources, ...money, 'swap', 'clan'].forEach((k, i) => {
    if (k === 'clan' ? remaining(p) !== remaining(q) : p[k] !== q[k])
      pulse(boardNode.querySelectorAll('.resources span')[i])
  })
  if (score(p).total !== score(q).total) pulse(boardNode.querySelector('.total'))
  if (
    p.cards.length !== q.cards.length ||
    p.up.length !== q.up.length ||
    p.lamps.length !== q.lamps.length ||
    p.goods.length !== q.goods.length
  )
    pulse(boardNode.querySelector('.domain'))
  const loc = game.spots.findIndex((a, i) => a.length !== previous.spots[i].length)
  if (loc >= 0) {
    const giving = game.spots[loc].length > previous.spots[loc].length
    const color = top(giving ? game : previous, loc)
    const at = $('[data-cmd="spot|' + loc + '"]')
    const from = boardNode.querySelector('.miniLamp.' + color)
    const start = from.getBoundingClientRect()
    const end = at.getBoundingClientRect()
    const [a, b] = giving ? [start, end] : [end, start]
    const piece = document.createElement('div')
    piece.innerHTML = '<span class="pieceFace">' + tileArt(lanternFace[color]) + '</span>'
    piece.className = 'flying'
    document.body.append(piece)
    const pos = (r, z) =>
      'translate(' +
      (r.left + r.width / 2 - 18) +
      'px,' +
      (r.top + r.height / 2 - 18) +
      'px) scale(' +
      z +
      ')'
    const anim = piece.animate(
      [
        { transform: pos(a, a.width / 36) },
        {
          transform: pos(
            { left: (a.left + b.left) / 2, top: (a.top + b.top) / 2 - 32, width: 35, height: 45 },
            1.25,
          ),
        },
        { transform: pos(b, b.width / 36) },
      ],
      { duration: 340, easing: 'ease-in-out' },
    )
    anim.onfinish = () => piece.remove()
    at.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 390 })
  }
}
function draw() {
  head()
  $('#tip').hidden = true
  if (online && !online.ready) {
    rendered = null
    app.innerHTML = `<section class="waiting"><h2>等待对手加入</h2><p>请将房间码发给对手</p><strong>${online.code}</strong><p>${onlineError ? '连接中断，正在重试…' : '双方连接到同一服务后，用房间码加入。'}</p>${cmd('leave', '返回本机棋桌', 'secondary')}</section>`
    return
  }
  const ms = baseMoves()
  const adjacent = mine() && phase(game) === 'action' ? sideOptions(game, ms) : []
  document.body.classList.toggle('quiet', !pref.motion)
  const oldX = $('.field')?.scrollLeft || 0
  if (watch) drawReplay(ms)
  else
    app.innerHTML = `<div class="layout liveTable">${board(ms, adjacent)}${actionPanel(ms, adjacent)}${playerPanel(0, ms)}${playerPanel(1, ms)}</div>`
  $('.field').scrollLeft = oldX
  if (targetSpot >= 0) showLanding(targetSpot)
  showChanges(rendered)
  rendered = game
  automate()
}
function modal(title, html, cls = '') {
  clearTimeout(aiTimer)
  $('#tip').hidden = true
  dialog.className = cls
  dialog.innerHTML = `<div class="modalHead"><h2 id="dialogTitle">${title}</h2>${iconBtn('close', 'close', '关闭')}</div><div class="modalBody">${html}</div>`
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
}
dialog.addEventListener('close', automate)
dialog.addEventListener('click', (e) => {
  if (e.target === dialog) {
    const r = dialog.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close()
  }
})
function scoreDialog() {
  const [a, b] = game.ps.map(score),
    v = result(game),
    done = game.phase === 'done'
  const line = (name, f) =>
    '<tr><th>' + name + '</th>' + [a, b].map((x, i) => '<td>' + f(x, i) + '</td>').join('') + '</tr>'
  const math = [
    null,
    (x) => x.flag + ' × ' + x.flagRate,
    (x) => x.katana + ' × ' + x.basic,
    (x) => x.kabuto + ' × ' + x.helmetRate,
    (x) => x.white + ' × ' + x.blue,
  ]
  modal(
    done ? '终局结算' : '预计得分',
    `<div class="outcome">${done ? (v.winner < 0 ? '共享胜利' : nextName(v.winner) + '获胜 · ' + v.by + '领先') : '按目前的领地与库存结算'}</div>
  <table><thead>${line('计分项', (x, i) => nextName(i))}</thead><tbody>
  ${['即时分', '旗帜', '武士刀', '头盔', '折纸', '钱币与大名印', '剩余资源', '商品金扇'].map((n, j) => line(n, (x) => (math[j] ? '<small>' + math[j](x) + ' = </small>' : '') + '<b>' + x.parts[j] + '</b>')).join('')}
  ${line('总分', (x) => '<strong>' + x.total + '</strong>')}${line('已放家徽', (x, i) => 8 - remaining(game.ps[i]))}${line('晋升高度', (x, i) => game.ps[i].step)}</tbody></table>
  <p>同分依次比较已放家徽数和晋升高度，再平分则共享胜利。</p>${done ? cmd('new', '新对局', 'primary wide') : ''}`,
  )
}
function cardPreview(id, up = false, action = '') {
  return `<div class="cardPreview" data-owned="${id}">${cardArt(id, up)}<div><strong>${shortCard(id)} ${up ? '· 已升级' : ''}</strong><p>${spec(db[id].price)}　→　${spec(db[id].upgraded)}</p>${scrollText(id)}${action}</div></div>`
}
function playerDialog(i, face) {
  const p = game.ps[i],
    s = score(p)
  modal(
    nextName(i) + ' · 领地',
    `<div class="largeMat ${pc(i)}">${domainBoard(i, true)}</div><h3>灯笼收益</h3><div class="lampChoice">${colors.map((c) => '<div>' + lantern(c) + '<b>' + colorsTitle[c] + ' × ' + p.tokens[c] + '</b><div>' + tokens(income(p, c)) + '</div></div>').join('')}</div>
    ${lampList(p.lamps)}
    <h3>影响力牌 · ${p.up.length} / ${p.cards.length} 已升级</h3>${
      influenceKinds
        .flatMap((k) => p.cards.filter((id) => db[id].kind === k))
        .map((id) => cardPreview(id, p.up.includes(id)))
        .join('') || '尚未购入'
    }
    <h3>商品</h3><div class="collection">${p.goods.map((id) => tileArt(id) + spec(db[id].icons)).join('') || '尚未购入'}</div>
    <h3>家徽与晋升</h3><p>庭园 ${p.garden.map((x) => x + 1).join('、') || '无'}　基础 ${s.basic}　精英 ${s.elite}　剩余 ${remaining(p)} 枚</p><p>${p.path == null ? '路线未定' : p.path ? '右路' : '左路'} · 第 ${p.step} 格</p>${cmd('score', '对比双方得分', 'secondary wide')}`,
  )
  if (face) {
    const target = dialog.querySelector('[data-owned="' + face + '"]')
    if (target) {
      target.classList.add('inspected')
      target.scrollIntoView({ block: 'center' })
    }
  }
}
function zoneDialog(k) {
  let lines = [],
    title = ''
  if (k === 'garden') {
    title = '庭园'
    lines = game.gardens.map((id, i) => [
      tileArt(id, i < 3),
      '第 ' + (i + 1) + ' 列 · ' + data.board.gardenColumns[i].food + ' 粮食',
      spec(gardenEffect(game, i)) + '　终局 ' + spec(data.board.gardenColumns[i].icons),
      crests('garden', i, 2),
    ])
  } else if (k === 'train') {
    title = '训练场'
    lines = game.yards.map((id, i) => [
      tileArt(id),
      names[db[id].kind] + ' · ' + spec(db[id].cost),
      db[id].chooseOne.map(spec).join(' 或 ') + '<br>' + (i ? '头盔倍率 +2' : '武士刀、头盔倍率各 +1'),
      crests('training', i, db[id].capacity),
    ])
  } else if (k === 'trade') {
    title = '贸易港'
    lines = game.goods.map(([id], i) =>
      id
        ? [
            tileArt(id),
            names[db[id].kind] + ' · ' + spec(db[id].cost),
            spec(db[id].icons),
            '余 ' + game.goods[i].length,
          ]
        : ['', '售罄', '', ''],
    )
  } else {
    title = '灯笼牌'
    lines = game.lamps
      .filter(Boolean)
      .map((id) => [lampFace(id), colorsTitle[db[id].color], spec(db[id].income), ''])
  }
  modal(
    title,
    (k === 'lamps' ? '' : `<p>${descriptions[k]}</p>`) +
      lines
        .map(
          ([art, h, txt, owner]) =>
            `<div class="item">${art}<div><strong>${h}</strong><p>${txt}</p>${owner}</div></div>`,
        )
        .join(''),
  )
}
function roadDialog(i) {
  const j = game.ps.findIndex((p) => p.path === i)
  modal(
    (i ? '右' : '左') + '路晋升 · ' + (j < 0 ? '尚未选择' : nextName(j)),
    `<p>${descriptions.court}</p><div class="roadDetail"><div>${tileArt(game.paths[i][1])}${tileArt(game.paths[i][0], true)}</div><div>${Array.from({ length: 7 }, (_, k) => `<p>第 ${7 - k} 格　${spec(climbEffect(game, i, 7 - k))}　· 旗帜 ×${data.board.climbing.flagMultiplierBySpace[7 - k]}</p>`).join('')}</div></div>`,
  )
}
function helpDialog() {
  const topics = [
    [
      '一局如何进行',
      '后手先选一张初始资源牌，先手再选，翻面后加入同色灯区。去程和归程各 6 回合，每回合双方各行动一次。归程交换先手，因此去程后手会连续行动两次。',
    ],
    [
      '如何放灯与收灯',
      '城堡里的六个灯位和行动栏小图一一对应。从上往下，顶排是 1 号，中排从左到右是 2、3 号，底排是 4、5、6 号。每次行动开始可以花一枚换位标记，交换两块六角行动板块。去程选一枚灯笼放到灯位。空位不能与底色相同，叠放不能与堆中任何一枚同色。领取被盖住颜色的全部收益。归程从任意一摞拿走最上方的灯笼，不分原主，点亮拿回的颜色。',
    ],
    [
      '相邻行动与水井',
      '先领灯笼收益，再按任意顺序执行灯位左右的行动。每项都可以改取一次水井奖励。若牌堆为空，对应行动只可取水。连锁奖励或卷轴不能换成水井。',
    ],
    [
      '灯笼与资源',
      '红灯给粮食，黑灯给铁，白灯给珍珠母，再加所有同色牌的收益。每种资源上限 7，钱币与大名印共用 10 格，换位标记至多 2 枚。操作时可用 2 大名印兑换 1 资源。',
    ],
    [
      '买牌与升级',
      '折纸牌付大名印，旗帜牌付钱币，武器牌可混付。购牌后可以执行卷轴，卷轴左侧红字是额外费用。购入的牌须升级才计入终局图标，升级也可以选刚买到的牌。',
    ],
    ...Object.entries(descriptions).map(([k, v]) => [names[k], v]),
    [
      '终局计分',
      '即时分加上商品金扇分。旗帜乘晋升倍率，0 至 3 格为一倍，4 至 6 格为两倍，顶层为三倍。武士刀乘基础训练家徽数，头盔乘基础家徽数加两倍精英家徽数。蓝鹤数量乘白鹤数量。钱币与大名印合计每 5 枚 1 分，每种资源剩 3 至 6 得 1 分，剩 7 得 2 分。同分比已放家徽，再比晋升高度。',
    ],
  ]
  modal(
    '规则手册',
    `<div class="legend">${[...resources, ...money, 'swap', 'points', 'clan', 'flag', 'katana', 'kabuto', 'blue', 'white', 'any'].map((k) => '<span>' + icon(k, 20) + (names[k] || '家徽') + '</span>').join('')}</div>${topics.map(([k, v], i) => '<details ' + (!i ? 'open' : '') + '><summary>' + k + '</summary><p>' + v + '</p></details>').join('')}<p><a href="${data.sources.text}" target="_blank" rel="noopener">英文规则原文</a>　<a href="${data.sources.rules}" target="_blank" rel="noopener">BGG 规则页</a></p>${cmd('atlas', '查看牌表与原版图', 'secondary wide')}`,
  )
}
function showAtlas() {
  const faces = data.cards.filter((x) => x.price)
  modal(
    '牌表与板块',
    `<div class="scans"><img src="${photo('43F')}" alt="姬路城主版图"><details><summary>个人板与初始资源牌</summary>${['53F', '2F', '2B'].map((x) => '<img loading="lazy" src="' + photo(x) + '">').join('')}</details>${[
      ['灯笼牌', '6F'],
      ['行动与地点', 'act'],
      ['晋升路线', 'asc'],
      ['训练场', 'train'],
      ['庭园', 'garden'],
      ['商品', 'goods'],
    ]
      .map(
        ([title, f]) =>
          '<details><summary>' + title + '</summary><img loading="lazy" src="' + photo(f) + '"></details>',
      )
      .join('')}${['origami', 'flag', 'weapon']
      .map(
        (k) =>
          '<details><summary>' +
          names[k] +
          ' · 12 张</summary><div class="allCards">' +
          faces
            .filter((x) => x.kind === k)
            .map((x) => cardPreview(x.id))
            .join('') +
          '</div></details>',
      )
      .join('')}</div>`,
    'atlas',
  )
}
function newDialog() {
  modal(
    '新对局',
    `<form id="newForm"><label>对战方式<select name="mode"><option value="bot">人机对局</option><option value="local">同机双人</option></select></label>
  <label id="level">电脑难度<select name="level">${levels
    .slice(1)
    .map((x, i) => '<option value="' + (i + 1) + '">' + x + '</option>')
    .join('')}</select></label>
  <label id="version">高手搜索<select name="version">${Object.entries(searchVersions)
    .map(([v, name]) => '<option value="' + v + '">' + name + '</option>')
    .join('')}</select></label>
  <label id="simulations">每次规划<select name="simulations"><option value="">默认 · 13 / 40 次</option><option value="64">64 次模拟</option><option value="128">128 次模拟</option>
  <optgroup id="reviewOptions" label="终局复核（实验）">
  <option value="ms100">复核 · 100 毫秒</option><option value="ms300">复核 · 300 毫秒</option>
  <option value="ms1000">复核 · 1 秒</option><option value="ms1000+2">复核 · 1 秒 · 前两手加宽</option>
  <option value="ms1000+adaptive">复核 · 1 秒 · 自适应</option>
  <option value="ms1000+win">复核 · 1 秒 · 胜率</option>
  <option value="ms1000+sigmoid">复核 · 1 秒 · 平滑胜率</option>
  <option value="ms1000+v08">复核 · 1 秒 · v0.8 候选去重</option>
  ${Object.entries(reviewVariants).map(([key, label]) =>
    '<option value="ms1000+' + key + '">复核 · 1 秒 · ' + label + '</option>').join('')}
  </optgroup></select></label>
  <label>去程先手<select name="first"><option value="0">樱家 · 玩家 1</option><option value="1">竹家 · 玩家 2 / 电脑</option><option value="-1">随机决定</option></select></label>
  <label>牌局种子<input name="seed" placeholder="留空随机" type="number" min="0" max="4294967295"></label>
  <label>金扇商品扩展 · Promo 1<input type="checkbox" name="promo"></label>
  <p>后手先选初始资源牌。新对局会替换本机的进行中进度，已完成的棋谱仍会保留。</p>
  <button class="primary wide">开始对局</button></form>${cmd('online', ui('room') + '双人联机', 'secondary wide')}`,
  )
  const form = $('#newForm'),
    v = local.config
  form.mode.value = v.mode
  form.level.value = String(v.level)
  form.version.value = String(v.version ?? 3)
  const variant = v.reviewVariant ?? (v.distinctReview ? 'v08' : v.winRate === true ? 'win' : v.winRate || v.wideReplies)
  form.simulations.value = v.reviewRounds === 'timed'
    ? 'ms' + v.timeMs + (variant ? '+' + variant : '')
    : String(v.simulations ?? '')
  form.first.value = String(v.first)
  form.promo.checked = v.promo
  form.mode.onchange = form.level.onchange = form.version.onchange = () => {
    const bot = form.mode.value === 'bot'
    $('#level').hidden = !bot
    $('#version').hidden = $('#simulations').hidden = !bot || form.level.value !== '3'
    const review = $('#reviewOptions')
    review.hidden = review.disabled = form.version.value !== '6'
    if (review.disabled && form.simulations.value.startsWith('ms')) form.simulations.value = ''
  }
  form.mode.onchange()
  form.onsubmit = (e) => {
    e.preventDefault()
    const f = new FormData(form)
    const n = Number(f.get('first'))
    const advanced = f.get('mode') === 'bot' && f.get('level') === '3'
    const budget = advanced && f.get('simulations')
    const timed = budget && budget.startsWith('ms')
    const [ms, option] = timed ? budget.slice(2).split('+') : []
    const wideReplies = option === 'adaptive' ? option : option === '2' ? 2 : undefined
    const winRate = option === 'sigmoid' ? option : option === 'win'
    const reviewVariant = Object.hasOwn(reviewVariants, option) ? option : undefined
    dialog.close()
    setupLocal({
      mode: f.get('mode'),
      level: Number(f.get('level')),
      version: advanced ? Number(f.get('version')) : 3,
      simulations: budget && !timed ? Number(budget) : undefined,
      ...(timed && { timeMs: Number(ms), wideReplies, winRate, distinctReview: option === 'v08', reviewVariant, reviewRounds: 'timed' }),
      first: n < 0 ? randomSeed() % 2 : n,
      promo: f.has('promo'),
      seed: f.get('seed') === '' ? randomSeed() : Number(f.get('seed')),
    })
    draw()
  }
}
function settingsDialog() {
  modal(
    '操作设置',
    `<form id="preferences"><label>电脑操作间隔<select name="speed"><option value="60">快速</option><option value="310">标准</option><option value="850">慢速</option></select></label>
  <label>显示最近行动<input type="checkbox" name="hints"></label><label>动效<input type="checkbox" name="motion"></label>
  <p>${online ? '联机房间 ' + online.code : '牌局种子 ' + config.seed}　·　${config.promo ? '含金扇商品' : '基础版'}</p>
  <p>本机进度自动保存在当前浏览器。按 Z 撤销，按 H 获取建议，按 Esc 取消选择。</p><button class="primary wide">保存设置</button></form>`,
  )
  const f = $('#preferences')
  f.speed.value = pref.speed
  f.hints.checked = pref.hints
  f.motion.checked = pref.motion
  f.onsubmit = (e) => {
    e.preventDefault()
    Object.assign(pref, { speed: Number(f.speed.value), hints: f.hints.checked, motion: f.motion.checked })
    save('pref', pref)
    dialog.close()
    draw()
  }
}
function logDialog() {
  modal(
    '行动记录',
    game.log.length
      ? game.log
          .slice()
          .reverse()
          .map(
            (l, i) =>
              `<div class="entry"><b class="${pc(l.p)}">${nextName(l.p)}</b><div><small>${l.turn < 0 ? '准备' : (l.turn >= 12 ? '归程' : '去程') + ' ' + (Math.floor((l.turn % 12) / 2) + 1)}</small> ${esc(l.text)}<div>${l.change}</div></div>${!online && !watch ? cmd('inspect|' + (game.log.length - i), ui('eye', 17), '', tip('回看这一步')) : ''}</div>`,
          )
          .join('')
      : '暂无行动。选择初始牌后将记录每一步。',
  )
}
function historyDialog() {
  const past = read('archive', [])
  modal(
    '历史对局',
    past.length
      ? past
          .map(({ config: c, date, moves: ids }, i) => {
            const end = replay(c, ids)
            return `<div class="entry"><div><b>${c.mode === 'online' ? '联机' : c.mode === 'bot' ? '人机 · ' + difficulty(c) : '同机双人'}　${end.ps.map((p) => score(p).total).join(' ∶ ')}</b><p>${new Date(date).toLocaleString('zh-CN')}</p></div>${cmd('watch|' + i, '逐步回看', 'secondary')}</div>`
          })
          .join('')
      : '暂无完赛记录。对局结束时会自动保存棋谱，最多保留最近 60 局。',
  )
}
function drawReplay(ms) {
  // Keep the range input mounted so a drag survives every board update.
  if (!$('.playback')) {
    app.innerHTML = `<div class="layout"><div class="tableLine playback">
      ${cmd('prev', '上一步')}${cmd('autoplay', '')}${cmd('next', '下一步')}
      <div class="scrubber"><input type="range" min="0" aria-label="回看进度" id="seek"><output for="seek"></output></div>
      ${cmd('leave', '退出回看', 'primary')}<small></small></div></div>`
  }
  const line = $('.playback'),
    slider = $('#seek'),
    last = game.log.at(-1)
  $('.field')?.remove()
  document.querySelectorAll('.layout > .player').forEach((el) => el.remove())
  line.insertAdjacentHTML('beforebegin', board(ms, []))
  line.insertAdjacentHTML('afterend', playerPanel(0, ms) + playerPanel(1, ms))
  slider.max = watch.moves.length
  slider.value = watch.at
  line.querySelector('output').value = watch.at + ' / ' + watch.moves.length
  line.querySelector('[data-cmd="prev"]').disabled = watch.at === 0
  line.querySelector('[data-cmd="next"]').disabled = watch.at === watch.moves.length
  line.querySelector('[data-cmd="autoplay"]').innerHTML =
    ui(replayTimer ? 'pause' : 'play') + (replayTimer ? '暂停' : '播放')
  line.querySelector('small').textContent = last
    ? nextName(last.p) + ' · ' + last.text + ' ' + last.change
    : '初始局面'
}
function seek(n, automatic = false) {
  if (!watch) return
  watch.at = Math.max(0, Math.min(n, watch.moves.length))
  if (!automatic || watch.at === watch.moves.length) {
    clearInterval(replayTimer)
    replayTimer = 0
  }
  game = automatic ? play(game, watch.moves[watch.at - 1]) : replay(config, watch.moves.slice(0, watch.at))
  draw()
}
function enterWatch(entry, n) {
  dialog.close()
  resetInput()
  online = null
  save('activeRoom', null)
  watch = { ...entry }
  config = watch.config
  seek(n)
}
async function api(op, payload) {
  const res = await fetch('api/' + op, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(8000),
  })
  const body = await res.json()
  if (!res.ok) throw Error(body.error)
  return body
}
function roomDialog() {
  if (!hasServer)
    return modal(
      '双人联机',
      '<p>当前是离线版。请在项目目录运行 <code>npm run dev</code>，从服务地址打开棋桌即可创建或加入房间。</p><p>同一设备可直接使用新对局中的「同机双人」。</p>',
    )
  const rooms = read('rooms', [])
  modal(
    '双人联机',
    `<p>由一方创建房间，另一方在同一服务器上输入房间码。座位保存在当前浏览器，联机时关闭建议与撤销。</p>
  ${online ? '<p>当前房间 <b>' + online.code + '</b> · ' + clanName(online.seat) + '</p>' + cmd('leave', '返回本机棋桌', 'secondary wide') : ''}
  <label>金扇商品扩展<input type="checkbox" id="roomPromo"></label>${cmd('create', '创建房间', 'primary wide')}
  <div class="join"><input id="code" placeholder="8 位房间码" maxlength="8">${cmd('join', '加入', 'secondary')}</div>
  ${rooms.length ? '<h3>最近房间</h3>' + rooms.map((r) => cmd('resume|' + r.code, r.code + ' · ' + clanName(r.seat) + ui('arrow', 16), 'secondary wide')).join('') : ''}`,
  )
}
function loadRoom(r) {
  const old = online
  if (!old || old.code !== r.code) {
    clearInterval(replayTimer)
    watch = null
    resetInput()
  }
  online = r
  onlineError = false
  planned = []
  const { code, token, seat } = r
  save('rooms', [{ code, token, seat }, ...read('rooms', []).filter((x) => x.code !== code)].slice(0, 30))
  save('activeRoom', code)
  config = { mode: 'online', promo: r.promo }
  if (r.ready) game = r.state
  else game = create()
  if (r.archive) archive({ ...r.archive, id: 'online' + code })
  draw()
  if (r.archive && !old?.archive) scoreDialog()
}
async function openRoom(op, code) {
  if (netLock) return
  netLock = true
  try {
    const saved = read('rooms', []).find((r) => r.code === code)
    const r = await api(saved ? 'state' : op, saved || { code, promo: !!$('#roomPromo')?.checked })
    dialog.close()
    netLock = false
    loadRoom(r)
  } catch (e) {
    netLock = false
    toast(e.message)
  }
}
async function sendMove(id) {
  if (netLock) return
  const { code, token, version } = online
  netLock = true
  try {
    const r = await api('move', { code, token, version, id })
    if (online?.code !== code) return
    const prev = rendered
    resetInput()
    rendered = prev
    netLock = false
    loadRoom(r)
  } catch (e) {
    toast(e.message)
  } finally {
    netLock = false
  }
}
setInterval(async () => {
  if (!online || netLock || online.archive) return
  const { code, token, version, ready } = online
  try {
    const r = await api('state', { code, token, version, ready })
    if (!online || online.code !== code || online.version !== version || netLock) return
    if (!r.unchanged) {
      const prev = rendered
      resetInput()
      rendered = prev
      loadRoom(r)
    } else if (onlineError) {
      onlineError = false
      draw()
    }
  } catch {
    if (online?.code === code && !onlineError) {
      onlineError = true
      draw()
      toast('网络中断，正在尝试重连')
    }
  }
}, 1150)
function inspectRef(r, unavailable) {
  const i = +r[1],
    d = r[0] === 'd',
    id = d ? game.decks[i][0] : game.actions[i]
  modal(
    refName(game, r),
    (d
      ? id
        ? cardPreview(id) + '<p>剩余 ' + game.decks[i].length + ' 张</p>'
        : '此处可取水井奖励。'
      : `<div class="item">${tileArt(id)}<p>${descriptions[db[id].action]}</p></div>`) +
      (unavailable
        ? '<p>' + unavailable.reason + '</p>' + moveBtn(unavailable.well, '改取水井奖励', 'primary wide')
        : ''),
  )
}
function selectSpot(i, ms, preview) {
  const options = ms.filter(
    (m) => /^(put|collect):/.test(m.id) && m.i === i && (!selected || m.c === selected),
  )
  if (mine() && phase(game) === 'move' && !swapMode) {
    if (!options.length)
      return toast(game.turn < 12 ? '请选择亮起的灯位，不能叠放相同颜色' : '此处已没有灯笼')
    if ((game.turn >= 12 && !preview) || selected) return advance(options[0].id)
    targetSpot = i === targetSpot ? -1 : i
    if (targetSpot < 0 || !options.some((m) => m.id === hint)) hint = ''
    draw()
    return
  }
  modal(positionLabel(i), '<p>' + spotInfo(i).replaceAll('\n', '<br>') + '</p>')
}
function selectRef(r, ms) {
  const i = Number(r[1])
  if (mine() && swapMode && r[0] === 'a') {
    if (swapA === -1 || swapA === i) {
      swapA = swapA === i ? -1 : i
      return draw()
    }
    return advance('swap:' + Math.min(i, swapA) + ':' + Math.max(i, swapA))
  }
  if (mine() && phase(game) === 'action' && game.left.includes(r)) {
    const side = sideOptions(game, ms).find((item) => item.ref === r)
    // Still allow going into a tile to exchange seals for the missing resources.
    const canExchange = side.convertible && ms.some((x) => x.id.startsWith('exchange:'))
    if (side.reason && !canExchange) return inspectRef(r, side)
    return advance(side.move.id)
  }
  const m = r[0] === 'd' && ms.find((x) => x.id === 'buy:' + i)
  if (mine() && m) return advance(m.id)
  inspectRef(r)
}
function run(key, touch = false) {
  const [op, a, b] = key.split('|'),
    i = Number(a),
    ms = baseMoves()
  switch (op) {
    case 'table':
    case 'leave':
      dialog.close()
      if (online || watch) {
        setupLocal()
        replayTimer = 0
      }
      document.body.classList.remove('zoomed')
      draw()
      break
    case 'new':
      newDialog()
      break
    case 'help':
      helpDialog()
      break
    case 'online':
      roomDialog()
      break
    case 'resume':
      openRoom('state', a)
      break
    case 'join':
      openRoom('join', $('#code').value.trim().toUpperCase())
      break
    case 'create':
      openRoom('create')
      break
    case 'settings':
      settingsDialog()
      break
    case 'log':
      logDialog()
      break
    case 'history':
      historyDialog()
      break
    case 'watch':
      enterWatch(read('archive', [])[i], 0)
      break
    case 'inspect':
      enterWatch(local, i)
      break
    case 'autoplay':
      if (replayTimer) {
        clearInterval(replayTimer)
        replayTimer = 0
      } else {
        if (watch.at === watch.moves.length) seek(0)
        replayTimer = setInterval(() => {
          if (!dialog.open) seek(watch.at + 1, true)
        }, 650)
      }
      draw()
      break
    case 'prev':
      seek(watch.at - 1)
      break
    case 'next':
      seek(watch.at + 1)
      break
    case 'undo':
      undo()
      break
    case 'hint':
      if (!mine() || online) return
      panelMode = ''
      if (phase(game) === 'move') {
        targetSpot = -1
        selected = ''
        swapMode = false
        swapA = -1
      }
      hint = hint ? '' : plan(game, 3, config)[0]
      draw()
      break
    case 'dismiss':
      panelMode = ''
      draw()
      break
    case 'exchange':
      if (!mine() || !ms.some((m) => m.id.startsWith('exchange:'))) return
      panelMode = 'exchange'
      draw()
      break
    case 'go': {
      const move = ms.find((m) => m.id === a)
      if (!mine() || !move) return
      if (a.startsWith('gain:') && move.info && !dialog.open)
        return modal(
          names[move.resource] + '已满',
          '<p>继续会用掉这次选择，但库存不会增加。</p>' +
            cmd('close', '重新选择', 'primary wide') +
            moveBtn(move, '仍然领取并丢弃', 'secondary wide'),
        )
      dialog.close()
      advance(a)
      break
    }
    case 'product': {
      const opts = ms.filter((m) => m.id.startsWith(a + ':') && m.i === Number(b))
      if (mine() && opts.length === 1) advance(opts[0].id)
      else if (mine() && opts.length) {
        const row = $('.pickList [data-cmd="go|' + opts[0].id + '"]')
        row?.focus()
        row?.scrollIntoView({ block: 'nearest' })
      } else zoneDialog({ plant: 'garden', train: 'train', take: 'lamps', goods: 'trade' }[a])
      break
    }
    case 'water': {
      const actions = ms.filter((m) => m.id.startsWith('well:'))
      if (mine() && actions.length === 1) advance(actions[0].id)
      else if (mine() && actions.length) {
        panelMode = 'water'
        draw()
      } else
        modal(
          '水井',
          '<p>在结算相邻行动时，可用水井代替其中一项，领取 1 资源、钱币、大名印、换位标记或家族分。</p>',
        )
      break
    }
    case 'zone':
      zoneDialog(a)
      break
    case 'score':
      scoreDialog()
      break
    case 'pile':
      pileDialog(i, b, ms)
      break
    case 'player':
      playerDialog(i, b)
      break
    case 'road':
      roadDialog(i)
      break
    case 'step': {
      const move = ms.find((m) => m.id === 'climb:' + a + ':' + b)
      if (mine() && move) advance(move.id)
      else roadDialog(i)
      break
    }
    case 'detail':
      inspectRef(a)
      break
    case 'swap':
      swapMode = !swapMode
      swapA = -1
      clearLamp()
      draw()
      break
    case 'clearLamp':
      clearLamp()
      draw()
      break
    case 'color':
      if (!mine() || swapMode || !ms.some((m) => m.c === a && m.id.startsWith('put:'))) return
      if (targetSpot >= 0) {
        const move = ms.find((m) => m.id === 'put:' + targetSpot + ':' + a)
        if (move) advance(move.id)
        return
      }
      hint = ''
      selected = selected === a ? '' : a
      draw()
      break
    case 'spot':
    case 'locate':
      selectSpot(i, ms, op === 'locate' || touch)
      break
    case 'ref':
      selectRef(a, ms)
      break
    case 'zoom':
      document.body.classList.toggle('zoomed')
      if ($('.field')) $('.field').scrollLeft = ($('.board').offsetWidth - $('.field').offsetWidth) * 0.32
      break
    case 'atlas':
      showAtlas()
      break
    case 'close':
      dialog.close()
      break
  }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-cmd]')
  if (!b || b.disabled) return
  $('#tip').hidden = true
  run(b.dataset.cmd, e.pointerType === 'touch' || matchMedia('(pointer: coarse)').matches)
  if (e.detail === 0 && !dialog.open && mine() && !b.isConnected) {
    // Keep keyboard navigation inside the current choice across redraws.
    if (!panelMode && targetSpot >= 0) $('.lampKeys button')?.focus()
    else if (!panelMode && selected) $('.board .spot.legal')?.focus()
    else
      (
        $(
          '.prompt .pickRow:enabled, .actionKey:not(.limited), .wellKey, .prompt .move:enabled:not(.secondary, .limited)',
        ) || $('.prompt button:enabled, .actionFoot button:enabled')
      )?.focus()
  }
})
document.addEventListener('input', (e) => {
  if (e.target.id === 'seek') seek(Number(e.target.value))
})
document.addEventListener('keydown', (e) => {
  if (dialog.open || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return
  if (e.key === 'Escape') {
    if (panelMode) return run('dismiss')
    if (selected || targetSpot >= 0 || swapMode || hint) {
      clearLamp()
      swapMode = false
      swapA = -1
    } else if (document.body.classList.contains('zoomed')) document.body.classList.remove('zoomed')
    else if (mine() && baseMoves().some((m) => m.id === 'back')) return advance('back')
    else return
    draw()
  }
  if (e.key.toLowerCase() === 'z') undo()
  if (e.key.toLowerCase() === 'h') run('hint')
})
function previewSpot(e) {
  const pair = e.target.closest('[data-ref]')
  if (pair) $('.board [data-cmd="ref|' + pair.dataset.ref + '"]')?.classList.add('neighbor')
  if (dragging || targetSpot >= 0 || dialog.open || e.pointerType === 'touch') return
  const slot = e.target.closest('.spot.legal, .slotKey:enabled')
  if (slot) showLanding(+slot.dataset.cmd.split('|')[1])
}
function leaveSpot(e) {
  const pair = e.target.closest('[data-ref]')
  if (pair && !pair.contains(e.relatedTarget))
    $('.board [data-cmd="ref|' + pair.dataset.ref + '"]')?.classList.remove('neighbor')
  if (dragging || targetSpot >= 0 || e.pointerType === 'touch') return
  const slot = e.target.closest('.spot.legal, .slotKey:enabled')
  if (slot && !slot.contains(e.relatedTarget)) showLanding(-1)
}
document.addEventListener('pointerover', previewSpot)
document.addEventListener('pointerout', leaveSpot)
document.addEventListener('focusin', previewSpot)
document.addEventListener('focusout', leaveSpot)

document.addEventListener('dragstart', (e) => {
  const c = e.target.closest('.miniLamp[draggable="true"]')
  if (!c || c.disabled || !$('.placing')) return
  dragging = c.dataset.cmd.split('|')[1]
  e.dataTransfer.setData('text/plain', dragging)
  e.dataTransfer.effectAllowed = 'move'
  $('#tip').hidden = true
  const ms = baseMoves()
  document.querySelectorAll('.board .spot').forEach((el) => {
    el.classList.toggle(
      'legal',
      ms.some((m) => m.id === 'put:' + el.dataset.cmd.split('|')[1] + ':' + dragging),
    )
  })
})
document.addEventListener('dragover', (e) => {
  if (!dragging) return
  const b = e.target.closest('.spot.legal')
  if (b) e.preventDefault()
  showLanding(b ? +b.dataset.cmd.split('|')[1] : targetSpot)
})
document.addEventListener('dragend', () => {
  if (!dragging) return
  dragging = ''
  draw()
})
document.addEventListener('drop', (e) => {
  const b = e.target.closest('.spot.legal')
  if (!b || !dragging || !mine() || swapMode || phase(game) !== 'move' || game.turn >= 12) return
  e.preventDefault()
  const id = 'put:' + b.dataset.cmd.split('|')[1] + ':' + dragging
  if (!baseMoves().some((m) => m.id === id)) return
  dragging = ''
  advance(id)
})
let toolDelay, pointed
// Replacing the board under a stationary pointer must not summon a new tooltip.
document.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'touch' || dialog.open || dragging) return
  const b = e.target.closest('[data-tip]'),
    tipBox = $('#tip')
  if (pointed === b) return
  pointed = b
  clearTimeout(toolDelay)
  tipBox.hidden = true
  if (!b || (b.matches('.spot.legal') && $('.placing') && (targetSpot < 0 || b.matches('.chosen')))) return
  toolDelay = setTimeout(() => {
    if (dialog.open || dragging || !b.isConnected || !b.matches(':hover')) return
    const face = b.dataset.face
    tipBox.innerHTML = face
      ? '<div class="peek">' + cardArt(face, b.dataset.side === 'back') + '</div>' + esc(b.dataset.tip)
      : esc(b.dataset.tip)
    tipBox.hidden = false
    const r = b.getBoundingClientRect(),
      w = tipBox.offsetWidth,
      h = tipBox.offsetHeight
    tipBox.style.left = Math.max(6, Math.min(innerWidth - w - 6, r.x + (r.width - w) / 2)) + 'px'
    tipBox.style.top =
      Math.max(6, Math.min(innerHeight - h - 6, r.y > h + 10 ? r.y - h - 7 : r.bottom + 7)) + 'px'
  }, 350)
})
function hideTip() {
  clearTimeout(toolDelay)
  pointed = null
  $('#tip').hidden = true
}
document.addEventListener('pointerleave', hideTip)
window.addEventListener('scroll', hideTip, { capture: true, passive: true })
document.body.insertAdjacentHTML('afterbegin', gradients)
const savedRoom = read('activeRoom', null)
try {
  local ? setupLocal() : setupLocal(makeConfig())
} catch {
  setupLocal(makeConfig())
}
draw()
if (savedRoom && hasServer) openRoom('state', savedRoom)
