import { data } from './data.js'
import { summaryView, scoreHint } from './summary.js'
import { prepareMotion, showRoute, stopMotion } from './motion.js'
import { opponentPace, opponentStep } from './opponent.js'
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
  rewardText,
  amountText,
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
import { plan, gameDifficulties } from './bot.js'
import { activeAction, actionSummary, canUndoLastMove, choiceDetails, decision, lampReward, priceText, shortfall, sideOptions } from './guidance.js'
import { ui, brand, mon, pawn, trainingTile, icon, tokens, lantern, lanternFace, cardArt, tileArt, photo, gradients } from './art.js'

const $ = (q) => document.querySelector(q),
  dialog = $('dialog'),
  app = $('#app')
const gameKey = 'himeji.duel.1.',
  hasServer = location.protocol.startsWith('http')
const clans = ['樱', '竹'],
  colorsTitle = { coral: '红灯', black: '黑灯', ivory: '白灯' }
const randomSeed = () => crypto.getRandomValues(new Uint32Array(1))[0]
const makeConfig = () => ({ mode: 'bot', level: 2, first: 1, promo: false, seed: randomSeed() })
const difficulty = ({ level }) => gameDifficulties[level].label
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
  reviewId = '',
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
let rival = null, paused = false, fastTurn = false, clearRoute, roomFrames = []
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
function namedGains(gains) {
  return Object.entries(gains)
    .filter(([, n]) => n)
    .map(
      ([k, n]) =>
        '<span class="namedGain"><span aria-hidden="true">' +
        icon(k, 19) +
        '</span>' +
        amountText(k, n) +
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
  court: '支付 2 份珍珠母前进 1 格，或支付 5 份前进 2 格。只领取落点的奖励，首次晋升时选定路线。',
  train: '每训练 1 名武士，就在相应训练场放 1 枚家徽，并选择一项奖励。基础训练花 2 块铁，每把武士刀和每顶头盔各加 1 分。精英训练花 5 块铁，每顶头盔加 2 分。',
  garden: '左边三列各需 2 份粮食，右边三列各需 5 份。放置家徽后立即领奖，该列的图标在终局计分。',
  trade: '用 2 份资源换普通商品，或用 5 份换贵重商品。也可以按牌价多付 1 份资源，购买一张影响力牌。',
  light: '选择一种颜色，领取基础奖励和所有同色灯笼牌的奖励。',
  up2: '最多翻转两张影响力牌。只有翻到背面的图标才计入总分。',
}
function toast(text) {
  clearTimeout(toastTimer)
  $('#toast').textContent = text
  $('#toast').classList.add('on')
  toastTimer = setTimeout(() => $('#toast').classList.remove('on'), 2600)
}
function clearLamp() {
  panelMode = ''
  reviewId = ''
  dragging = ''
  selected = ''
  targetSpot = -1
  hint = ''
}
function resetInput() {
  clearTimeout(aiTimer)
  clearRoute?.()
  rival = null
  roomFrames = []
  paused = fastTurn = false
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
  if (planned.length > 1 && game.log.at(-1).revealed) planned = []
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
function canUndo() {
  return !online && !watch && canUndoLastMove(game, local)
}
function undoBlockReason() {
  if (!mine() || online) return ''
  if (game.log.at(-1)?.revealed) return '刚翻出了新的牌或商品，不能撤销这一步。'
  return '本回合还没有可以撤销的操作。'
}
function undo() {
  if (!canUndo()) {
    const reason = undoBlockReason()
    if (reason) toast(reason)
    return
  }
  moves.pop()
  setupLocal()
  draw()
}
// Saved boards may contain old experimental budgets. Only the difficulty
// selects the search used for play and hints on the current table.
function tablePlan(level) {
  return plan(game, level, config.mode === 'bot' ? gameDifficulties[config.level].search : undefined)
}
const playbackSpeed = () => fastTurn ? 60 : pref.speed
function automate() {
  clearTimeout(aiTimer)
  clearRoute?.()
  if (dialog.open || (!isBot() && !roomFrames.length)) return
  if (rival && !rival.record && pref.motion && playbackSpeed() !== 60)
    clearRoute = showRoute(app, rival, paused)
  if (paused) return
  // Leave the resolved action on screen before planning the next one.
  const pace = opponentPace(playbackSpeed(), rival, rival?.record)
  const wait = online ? Math.round(pace * 0.65) : pace
  aiTimer = setTimeout(playOpponent, wait)
}
function playOpponent() {
  if (dialog.open || paused || (!isBot() && !roomFrames.length)) return
  const ms = baseMoves()
  if (!online && !ms.some((m) => m.id === planned[0])) planned = tablePlan(config.level)
  const id = online ? roomFrames[0].id : planned[0]
  if (!id) return
  const choice = ms.find((m) => m.id === id)
  if (playbackSpeed() !== 60 && id !== 'end' && choice && (!rival || rival.record)) {
    rival = opponentStep(game, choice)
    draw()
    return
  }
  if (id === 'end' || playbackSpeed() === 60) rival = null
  if (online) loadRoom(roomFrames.shift().room)
  else advance(planned.shift())
}
function tableTabs() {
  return [
    ['table', 'table', '对局棋桌'],
    ...(!online || online.ready ? [['summary', 'trophy', '得分总览']] : []),
    ['online', 'room', '双人联机'],
    ['log', 'log', '行动记录'],
    ['history', 'history', '历史对局'],
    ['help', 'book', '规则手册'],
  ]
}
function tableMenu() {
  const items = [
    ...tableTabs(),
    ['atlas', 'cards', '全部牌面'],
    ['zoom', 'zoom', '放大棋盘'],
    ['settings', 'settings', '操作设置'],
    ['new', 'plus', '新对局'],
  ]
  modal('棋桌菜单', '<div class="tableLinks">' + items.map(([key, image, name]) =>
    cmd(key, ui(image, 18) + name, key === 'new' ? 'primary' : 'secondary')
  ).join('') + '</div>')
}
function head() {
  const tabs = tableTabs()
  $('header').innerHTML =
    `<div class="topbar"> <div class="logo">${brand}<strong>姬路城</strong><b>对<br>决</b></div>${game && (!online || online.ready) ? roundInfo() : ''}<nav>${tabs.map(([key, ic, name]) => cmd(key, ui(ic) + '<span>' + name + '</span>', key === (online ? 'online' : watch ? 'history' : 'table') ? 'active' : '', `aria-label="${name}"`)).join('')}${game && (!online || online.ready) ? iconBtn('atlas', 'cards', '查看全部牌面', 'boardTool') + iconBtn('zoom', 'zoom', '切换棋盘缩放', 'boardTool') : ''}</nav>
      ${cmd('tableMenu', ui('menu', 18) + '菜单', 'tableMenu', 'aria-haspopup="dialog"')}
      <div class="toptools">${iconBtn('settings', 'settings', '操作设置', 'gear')}${cmd('new', ui('plus', 19) + '新对局', 'primary')}</div></div>`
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
  return names[a] + '\n' + descriptions[a]
}
function spotInfo(i) {
  const c = top(game, i),
    stack = game.spots[i]
  if (game.turn >= 12 && !stack.length) return places[i] + '的灯笼已全部收回'
  const color = colorsTitle[c]
  const stackInfo = stack.length
    ? '从下到上依次是' + stack.map((x) => colorsTitle[x]).join('、')
    : '底色为' + names[c] + '色'
  const actions = sides[i].map((r) => refName(game, r))
  return (
    places[i] +
    '，' +
    stackInfo +
    '\n点亮' +
    color +
    '可获得 ' +
    spec(income(actor(game), c)) +
    '\n左侧为' +
    actions[0] +
    '，右侧为' +
    actions[1]
  )
}
function cardNotes(id) {
  const { price, upgraded } = db[id]
  return [
    ['买牌', price.mixed > 1 ? '支付 ' + price.mixed + ' 枚钱币或大名印，可以混用' : '支付 ' + spec(price)],
    ['可选卷轴', scrollText(id)],
    ['升级后', '计分时算作 ' + spec(upgraded)],
  ]
}
function cardInfo(id) {
  return [shortCard(id), ...cardNotes(id).map((row) => row.join('　'))].join('\n')
}
function cardTooltip(id, status, reason) {
  const title = status ? status + ' · ' + shortCard(id) : shortCard(id)
  const warning = reason ? '<div>' + esc(reason) + '</div>' : ''
  return (
    warning +
    '<div class="cardNote"><strong>' +
    esc(title) +
    '</strong>' +
    cardNotes(id)
      .map(([label, value]) => '<b>' + label + '</b><span>' + esc(value) + '</span>')
      .join('') +
    '</div>'
  )
}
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

// Use the map's own coordinates so these short arcs stay on the castle when
// the map splits. Aim at the near top corner of a deck, clear of its count.
function lampLinks(i, refs) {
  if (!refs.length) return ''
  const [x, y] = locations[i]
  const paths = refs.map((ref) => {
    const deck = ref[0] === 'd'
    const [cx, cy] = (deck ? deckCells : actionCells)[ref[1]]
    const dir = Math.sign(cx - x)
    const endX = cx - dir * (deck ? 68 : 8)
    const endY = cy - (deck ? 74 : 49)
    return `M${x + dir * 23} ${y - 45} Q${x + dir * 54} ${endY - 61} ${endX} ${endY} m${-dir * 19} -4 l${dir * 19} 4 l${-dir * 1} -19`
  }).join(' ')
  return `<svg class="lampLinks" viewBox="0 0 1900 649" aria-hidden="true"><path d="${paths}"/><path d="${paths}"/></svg>`
}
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
    art + (legal ? lantern(c) : ''),
    'spot ' +
      (legal ? 'legal ' : '') +
      (game.spot === i || targetSpot === i ? 'chosen ' : '') +
      (filter.some((m) => m.id === hint) ? 'suggested' : ''),
    boardBox(...locations[i], 73) +
      ' ' +
      tip(spotInfo(i)) +
      ` aria-label="${places[i]}，${game.turn >= 12 && !stack.length ? '已收空' : colorsTitle[c]}"` +
      (legal && !selected ? ` aria-pressed="${targetSpot === i}"` : ''),
  )
}
function fieldRef(r, ms, adjacent, active) {
  const i = +r[1],
    deck = r[0] === 'd',
    id = deck ? game.decks[i][0] : game.actions[i]
  const m = ms.find((x) => x.id === 'act:' + r || (deck && x.id === 'buy:' + i))
  const reason = adjacent.find((item) => item.ref === r)?.reason
  const legal = mine() && ((!deck && swapMode) || (m && !reason))
  const hi =
    m?.id === hint || (!deck && hint.startsWith('swap:') && hint.split(':').slice(1).includes(String(i)))
  const warning = reason ? reason + '，可以改去水井。' : ''
  const inner = deck ? (id ? cardArt(id) + '<small>' + game.decks[i].length + ' 张</small>' : '') : tileArt(id)
  const box = deck ? boardBox(...deckCells[i], 210, 134) : boardBox(...actionCells[i], 98, 86)
  return cmd(
    'ref|' + r,
    inner,
    (deck ? 'deck' : 'actionTile') +
      (legal ? ' legal' : '') +
      (!deck && swapA === i ? ' chosen' : '') +
      (hi ? ' suggested' : '') +
      (active === r ? ' executing' : '') +
      (game.left.includes(r) ? ' near' : ''),
    box +
      (deck && id ? ' data-card="' + id + '" data-reason="' + esc(warning) + '" ' : ' ') +
      tip((warning ? warning + '\n' : '') + (deck ? (id ? cardInfo(id) : '牌堆已空') : tileInfo(i))) +
      ` aria-label="${refName(game, r)}${deck ? `，剩余 ${game.decks[i].length} 张` : ''}"`,
  )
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
    const label = `${i ? '右' : '左'}路 第 ${n} 格，每面旗帜值 ${data.board.climbing.flagMultiplierBySpace[n]} 分\n${rewardText(climbEffect(game, i, n))}`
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
      return asset(
        'train',
        i,
        boardBox(i ? 1764 : 1506, 192, 254, 189),
        trainingTile(game, i),
        names[db[id].kind] +
          ' · ' +
          spec(db[id].cost) +
          '\n' +
          '任选一项奖励\n' +
          db[id].chooseOne.map(rewardText).join('\n') +
          '\n' +
          (i ? '每顶头盔多得 2 分' : '每把武士刀、每顶头盔各多得 1 分'),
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
          rewardText(gardenEffect(game, i)) +
          '\n终局计分时算作 ' +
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
        id ? tileArt(id) + '<small>' + game.goods[i].length + ' 件</small>' : '',
        id
          ? names[db[id].kind] + '，剩余 ' + game.goods[i].length + ' 件\n需支付 ' + spec(db[id].cost) + '\n终局计分时算作 ' + spec(db[id].icons)
          : '售罄',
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
function gatePawns() {
  return game.ps
    .map((p, i) =>
      p.step === 0
        ? cmd(
            'road|' + (p.path ?? i),
            pawn(i),
            'courtier',
            boardBox(i ? 92 : 37, 580, 46) + ' ' + tip(nextName(i) + ' · 城门'),
          )
        : '',
    )
    .join('')
}
function board(ms, adjacent) {
  // Split views crop the two regions separately, with the same piece coordinates.
  const image = photo('43F')
  const guide = mine() && !swapMode && !panelMode
  const kind = phase(game)
  const source = guide && activeAction(game)
  // Once a card is bought its replacement is unrelated to the pending scroll.
  const active = source && !source.well &&
    (source.tile || (source.rootCard && game.decks[source.ref[1]]?.[0] === source.rootCard)) ? source.ref : ''
  const focus = guide && (targetSpot >= 0 || game.phase === 'action')
  const pendingRef = ms.find((m) => m.id === reviewId)?.ref
  const links = (i) => {
    if (!guide) return ''
    if (kind === 'move') return lampLinks(i, sides[i])
    if (i !== game.spot) return ''
    return lampLinks(i, pendingRef ? [pendingRef] : kind === 'action' ? game.left : active ? [active] : [])
  }
  return `<div class="field"><div class="board" ${focus ? `data-focus="${kind}"` : ''}><div class="boardScene">
  <div class="castleWindow"><div class="boardPlane">
  <img class="original" alt="姬路城公共版图" draggable="false" src="${image}">
  ${cmd('water', '', 'wellArea' + (mine() && kind === 'action' ? ' legal' : '') + (guide && kind === 'well' ? ' executing' : ''), boardBox(165, 131, 319, 126) + ' aria-label="水井" ' + tip('水井 · 可代替一项相邻行动'))}
  ${[0, 1].map((i) => road(i, ms)).join('')}${gatePawns()}
  ${actionCells.map((_, i) => fieldRef('a' + i, ms, adjacent, active)).join('')}
  ${deckCells.map((_, i) => fieldRef('d' + i, ms, adjacent, pendingRef || active)).join('')}
  ${locations.map((_, i) => spot(i, ms) + links(i)).join('')}
  </div></div>
  <div class="areasWindow"><div class="boardPlane">
    <img class="original" alt="" draggable="false" src="${image}">
    ${playAreas(ms)}
  </div></div>
  </div></div></div>`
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
      const label = '每次点亮' + colorsTitle[card.color] + '，额外获得 ' + spec(card.income)
      return cmd(
        'zone|lamps',
        lampFace(id) +
          '<span><span class="offerColor">' + colorsTitle[card.color] + '</span>' +
          tokens(card.income, 18) + namedGains(card.income) + '</span>',
        'shelfCard',
        peek(id, false, label),
      )
    })
    .join('')
  return (
    '<section class="lampShelf">' +
    cmd(
      'zone|lamps',
      '灯笼牌<span>牌库还剩 ' + game.supply.length + ' 张</span>' + ui('arrow', 15),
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
        `<span class="resourceCube" data-track="${k}" ${domainBox(409 + 136 * j, 964 - 71.5 * p[k], 60)} ${tip('现有 ' + amountText(k, p[k]))}></span>`,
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
        ' 盏\n' +
        (active
          ? targetSpot >= 0
            ? '放到' + places[targetSpot]
            : selected === c
              ? '再次点击取消'
              : '点击选择，或拖到城堡里的灯位上'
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
  ${cmd(canChange ? 'exchange' : 'player|' + i, '', 'convert', domainBox(518, 367, 249, 85) + ' aria-label="兑换资源" ' + tip('用 2 枚大名印换取 1 份任意资源'))}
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
  const details = lamp ? '点亮' + label + '共可获得 ' + spec(income(p, k)) : '已升级 ' + flipped + ' / ' + n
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
            peek(id, back, label + '牌每次额外提供 ' + spec(db[id].income) + '\n' + details),
          )
        }
        const up = p.up.includes(id),
          eligible = ready(id),
          status = eligible ? '点击升级' : up ? '已升级' : '未升级',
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
          peek(id, up, status + ' · ' + cardInfo(id)) + ' data-status="' + status + '"',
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
      return `<span data-resource="${k}" ${action ? '' : tip(label)}>${inner}</span>`
    })
    .join('')
  const playerName = nextName(i)
  return `<section class="player ${pc(i)} ${active ? 'turn' : ''}">
  <div class="playerTop">
  ${cmd('player|' + i, mon(i) + '<span><b>' + playerName + '</b><small>' + (status || level || '领地') + '</small></span>', 'domain', tip(playerName + ' ' + status + ' ' + level + '\n查看卡牌与领地 · ' + p.cards.length + ' 张影响力牌，' + p.goods.length + ' 件商品') + ' aria-label="' + playerName + '的领地 ' + status + '"')}
  <div class="resources">${counters}</div>
  ${point ? moveBtn(point, icon('points', 20) + '<em>' + v.total + '</em>', 'total counterPick', tip(point.title) + ' aria-label="领取 1 家族分"') : cmd('summary|' + i + '|score', icon('points', 20) + '<em>' + v.total + '</em>' + ui('arrow', 14), 'total', tip(scoreHint(v) + '\n点击查看得分来源、卡牌和双方对比') + ' aria-label="' + playerName + '的得分 ' + v.total + ' 分，查看明细" aria-haspopup="dialog"')}</div>
  <div class="estate" data-name="${playerName}"><div class="owned hand">${piles}</div>${domainBoard(i)}<div class="owned extras">${acquired}</div></div>
  </section>`
}
function lampYields(p, compact = false) {
  return colors
    .map((c) => {
      const { gains } = lampReward(p, c)
      const reward = compact ? tokens(gains, 16) : namedGains(gains)
      return `<div class="colorYield">${lantern(c)}<b>${colorsTitle[c]}</b><span class="gainList">${reward || '库存已满'}</span></div>`
    })
    .join('')
}
function sideArt(ref) {
  if (ref[0] === 'a') return tileArt(game.actions[ref[1]])
  const id = game.decks[ref[1]][0]
  return id ? cardArt(id) : ''
}
function landingInfo(i) {
  const p = actor(game)
  const putting = game.turn < 12
  if (i < 0) {
    return `<b>${putting ? '奖励由你盖住的灯色决定' : '按收回的灯的颜色领奖'}</b>${lampYields(p)}`
  }
  const c = top(game, i)
  const actions = sides[i]
    .map((ref, index) => {
      const { name, detail } = actionSummary(game, ref)
      return `<div class="nextSide"><span>${index ? '右侧' : '左侧'}</span>${sideArt(ref)}<b>${name}</b><span>${detail}</span></div>`
    })
    .join('')
  const source = (putting ? '盖住' : '收回') + colorsTitle[c]
  return `<div class="immediate"><b><span class="landingSpot">${places[i]} · </span>${source}后获得</b>${rewardDetail(p, c)}</div>
    <div class="upcoming"><b>接下来，左右两侧各行动一次</b>${actions}</div>`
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
  return `<div class="slotKeys" style="aspect-ratio:${w}/${h}" role="group" aria-label="城堡灯位，排列与棋盘相同">
    <div class="slotScene" ${crop}><img class="original" src="${photo('43F')}" alt="" draggable="false">${tiles}${decks}${slots}</div>
  </div>`
}

function placementControls(ms, exchange) {
  const p = actor(game),
    putting = game.turn < 12,
    locked = targetSpot >= 0
  const suggestion = ms.find((m) => m.id === hint)
  const label = locked
    ? places[targetSpot]
    : selected
      ? '已选' + colorsTitle[selected]
      : '点选灯位'
  const guide = locked
    ? '<div class="mapTools">' +
      exchange +
      cmd('clearLamp', ui('close', 15) + '取消', 'cancelSpot', 'aria-label="取消选择"') +
      '</div>'
    : '<span>' + (selected ? '点击高亮灯位即可放灯' : '点城堡里的灯笼查看奖励') + '</span>'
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
        '<span class="mapLamp">' + (empty ? '空' : lantern(top(game, i))) + '</span>',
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
          lantern(c) + '<span>' + title + '<small>还剩 ' + p.tokens[c] + ' 盏</small></span>',
          'quick lampKey',
          `aria-label="${title}到${places[targetSpot]}，手里有 ${p.tokens[c]} 盏"`,
        )
      })
      .join('')
    const rule = available.length > 1 ? '两种灯的奖励相同' : '只能放' + colorsTitle[available[0].c]
    controls = `<div class="placeStep"><b>放到${places[targetSpot]}</b><span>${rule}</span></div><div class="lampKeys">${buttons}</div>`
  } else if (locked) {
    const m = ms.find((x) => x.id === 'collect:' + targetSpot)
    controls =
      '<div class="lampKeys">' +
      moveBtn(m, lantern(m.c) + '收回' + colorsTitle[m.c], 'primary collectKey') +
      '</div>'
  }
  return `${advice}<div class="placeStep"><b${!locked && !selected ? ' class="selectPrompt"' : ''}>${label}</b>${guide}</div>
    ${castleMap(slots)}
    <div class="lampDecision"><div class="landing" aria-live="polite" aria-atomic="true">${landingInfo(targetSpot)}</div>${controls}</div>`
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
      const info = reason || (!deck && spec(cost) ? '至少需要 ' + priceText(cost) : detail)
      const art = sideArt(ref)
      const label = '<b>' + side + '侧</b>' + (deck && !id ? '空牌堆' : name)
      const price = reason ? '<em>' + reason + '</em>' : '<span class="sideDetail">' + info + '</span>'
      const effect = deck && id
        ? '<small class="sideEffect">可选卷轴　' + scrollText(id) + '<br>升级后计入 ' + spec(db[id].upgraded) + '</small>'
        : ''
      const choose = cmd(
        'ref|' + ref,
        art + '<span class="actionName">' + label + '</span>' + price + effect,
        'actionKey' + (reason ? ' limited' : '') + (move?.id === hint ? ' suggested' : ''),
        `aria-label="${side}侧${name} ${info}" ${deck && id ? 'data-card="' + id + '" data-reason="' + esc(reason) + '"' : ''} ` +
          tip((reason ? reason + '\n' : '') + tooltip),
      )
      const water = moveBtn(
        well,
        '去水井',
        'wellKey',
        `aria-label="用水井代替${side}侧${name}" ` + tip('放弃' + side + '侧行动，去水井自选一项奖励'),
      )
      return `<div class="sideChoice" data-ref="${ref}">${choose}${water}</div>`
    })
    .join('')
}

const pickTitles = {
  garden: '在庭园放置家徽',
  train: '选择训练奖励',
  court: '选择晋升步数',
  trade: '选择商品或牌',
  buy: '购买影响力牌',
  free: '免费取牌',
  up: '升级影响力牌',
  take: '取灯笼牌',
  combo: '拿灯笼牌并点灯',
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
  const title = names[color] + '灯笼牌'
  const info = Object.entries(bonus)
    .map(([k, n]) => icon(k, 22) + '<span><span class="gainPrefix">每次多得 </span>' + amountText(k, n) + '</span>')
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
    `data-offer="${m.card}" aria-label="${title}，${spec(bonus)}${total ? '，点亮共得' + (spec(total.gains) || '0') + total.note : ''}"`,
  )
}

// A purchase, its payment picker and its final preview all use the same face.
function priceLabel(cost) {
  const parts = Object.entries(cost).filter(([, n]) => n)
  if (!parts.length) return '免费'
  return parts.map(([k, n], i) =>
    '<span>' + (i ? '＋ ' : '支付 ') +
    (k === 'mixed' || k === 'any' ? '' : icon(k, 16)) + amountText(k, n) + '</span>'
  ).join('')
}

function choiceBody(m, kind, large = false) {
  const { title, effect, score, scroll, flagValue } = choiceDetails(game, m)
  const actual = large && m.ways.length === 1 ? m.ways[0] : m.cost
  const missing = shortfall(actor(game), m.cost)
  const art = pickArt(m, kind)
  const image = large && m.card
    ? cmd('source|' + m.card, art, 'choiceFace', 'aria-haspopup="dialog" aria-label="查看' + shortCard(m.card) + '"')
    : '<span class="choiceFace">' + art + '</span>'
  const payment = priceText(actual) || scroll ? '<span class="choiceCost">' + priceLabel(actual) + '</span>' : ''
  const result = score
    ? '<span class="choiceScore">' + (scroll ? '升级后' : '终局计入') + namedGains(score) + '</span>'
    : flagValue
      ? '<span class="choiceScore">' + icon('flag', 16) + '每面旗帜值 ' + flagValue + ' 分</span>'
      : ''
  const heading = '<b>' + title + '</b>'
  const caption = '<span class="choiceLabel">' + heading + result + '</span>'
  const scrollLine = scroll ? '<span class="optionalScroll">可选卷轴 · ' + scroll + '</span>' : ''
  if (kind === 'pay') {
    const payoff = effect ? '<span class="choiceGain">' + effect + '</span>' : scrollLine
    return `<div class="choiceReview">${image}${caption}
      <div class="choiceFlow" aria-live="polite">${payment}</div>${payoff}</div>`
  }
  const action = effect || (scroll ? '获得' + title : '')
  const benefits = action ? '<span class="choiceGain">' + action + '</span>' : result
  const warning = missing ? '<span class="choiceMissing">' + missing + '</span>' : ''
  const arrow = payment && benefits ? ui('forward', 15) : ''
  const flow = '<span class="choiceFlow">' + payment + arrow + benefits + '</span>'
  if (large)
    return '<div class="choiceReview">' + image + heading + flow + (action ? result : '') + scrollLine + '</div>'
  // On the list the card's name and upgrade value are next to its face.
  // Keep optional scroll costs separate from the price of acquiring it.
  return image + (action ? caption : heading) + scrollLine +
    (scroll ? payment : flow) + warning
}

function pickList(kind, items) {
  const rows = [...items.available, ...items.blocked]
    .map((m) => {
      if (kind === 'take' || kind === 'combo') return lampOffer(m, kind === 'combo')
      return moveBtn(m, choiceBody(m, kind), 'pickRow targetChoice', m.ways.length ? '' : 'disabled')
    })
    .join('')
  return '<div class="pickList">' + rows + '</div>'
}

function purchaseWarning(m) {
  const pile = m.tile ? game.goods[m.i] : game.decks[m.i ?? m.ref?.[1]]
  if (!pile || pile.length < 2) return ''
  return '<p class="revealNote">翻出' + (m.tile ? '新商品' : '新牌') + '后无法撤销</p>'
}

function paymentChoices(options) {
  return '<div class="payKeys" role="group" aria-label="选择支付方式">' + options.map((m) =>
    cmd('bill|' + m.id, tokens(m.bill, 19), 'quick billOption' + (m.id === hint ? ' suggested' : ''),
      'aria-pressed="false" aria-label="支付 ' + priceText(m.bill) + '" ' + tip(priceText(m.bill)))
  ).join('') + '</div>'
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
          icon(key, 24) + amountText(key, 1) + (m.info ? '<small>已满</small>' : ''),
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
          cardArt(m.card),
          'starter',
          peek(
            m.card,
            false,
            colorsTitle[card.color] +
              ' · ' +
              spec(card.initial) +
              '。此后每次点亮同色灯，额外获得 ' +
              spec(card.income),
          ),
        )
      })
      .join('') +
    '</div>'
  )
}

function stepText(entry) {
  return esc(entry.text) + (entry.change ? '<small>' + esc(entry.change) + '</small>' : '')
}

function recentMoves() {
  if (!pref.hints || (phase(game) === 'finish' && mine())) return ''
  const last = game.log.findLast((l) => !l.intermediate && l.turn === game.turn)
  if (!last) return ''
  return (
    '<div class="recent">' +
    cmd('log', '<span>上一步</span><span>' + stepText(last) + '</span>' + ui('arrow', 15)) +
    '</div>'
  )
}

function turnSummary() {
  const steps = game.log.filter((x) => x.turn === game.turn && !x.intermediate)
  return '<ol class="turnSteps">' + steps.map((x) => '<li>' + stepText(x) + '</li>').join('') + '</ol>'
}

function actionHeading(title, badge) {
  const source = mine() && !panelMode && activeAction(game)
  if (mine() && (reviewId || phase(game) === 'pay' || panelMode === 'exchange') && !source)
    return ui('exchange', 21) + '<h2 aria-live="polite">' + title + '</h2>'
  if (source?.well) return ui('well', 22) + '<h2 aria-live="polite">' + title + '</h2>'
  if (!source || !(source.card || source.tile)) {
    const symbol = mine() && !panelMode && !swapMode && { start: 'cards', move: 'lamp', action: 'castle', finish: 'check' }[phase(game)]
    return `${symbol ? ui(symbol, 22) : mon(game.p)}<h2 aria-live="polite">${title}</h2><span>${badge}</span>`
  }
  const { side, card, tile } = source
  const label = side + ' · ' + (card ? shortCard(card) : names[db[tile].action])
  const info = card ? peek(card, false, label) :
    'aria-label="' + label + '" ' + tip(descriptions[db[tile].action])
  const face = phase(game) === 'scroll' ? mon(game.p) :
    phase(game) === 'pay' && card === menu(game).move.card ? ui('exchange', 21) :
    cmd('source|' + (card || tile), card ? cardArt(card) : tileArt(tile),
      'sourceArt', 'aria-haspopup="dialog" ' + info)
  return face + '<div class="sourceTitle" aria-live="polite"><small>' + label + '</small><h2>' + title + '</h2></div>'
}

function opponentPanel() {
  const { card, tile, color, title, detail, record, op } = rival
  const art = card ? cardArt(card, op === 'up' && !!record) : tile ? tileArt(tile) : color ? lantern(color) : ''
  const image = art ? `<div class="rivalArt" data-card="${card || ''}">${art}</div>` : ''
  const change = record?.change || detail
  const status = paused ? '已暂停' : !record ? '准备行动' : record.intermediate ? '已选择' : '行动结果'
  const label = record && !record.intermediate && !record.change ? record.text : title
  return `<div class="rivalStep" role="status">${image}<div><small>${status}</small>
    <strong>${esc(label)}</strong>${change && change !== label ? '<p>' + esc(change) + '</p>' : ''}</div></div>`
}

function actionPanel(ms, adjacent) {
  const kind = phase(game),
    t = menu(game)
  const review = reviewId && ms.find((m) => m.id === reviewId)
  const options = ms.filter((m) => !m.id.startsWith('exchange:') && !['back', 'skip'].includes(m.id))
  const hm = ms.find((m) => m.id === hint)
  const exchangeButton = ms.some((m) => m.id.startsWith('exchange:'))
    ? cmd('exchange', icon('seal', 19) + '兑换资源', 'secondary', tip('用 2 枚大名印换取 1 份任意资源'))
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
    if (rival) {
      title = nextName(game.p) + '的回合'
      body = opponentPanel()
    } else if (isBot() && paused) title = '电脑已暂停'
  } else if (review) {
    mode = 'reviewing'
    title = review.tile ? '确认换取商品' : priceText(review.cost) ? '确认购买' : '确认取牌'
    body = choiceBody(review, kind, true)
    footer = purchaseWarning(review) + cmd('dismiss', '返回', 'secondary') + moveBtn(review, title, 'primary')
  } else if (panelMode) {
    const exchange = panelMode === 'exchange'
    title = exchange ? '兑换资源' : '改去水井'
    note = exchange ? '支付 2 枚大名印，换取 1 份资源。' : '选择要放弃的行动，改从水井领取奖励。'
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
      body = startingCards(options)
    } else if (kind === 'action') {
      const both = game.left.length === 2
      title = both ? '先做哪一项？' : '还剩一项行动'
      note = both ? '左右两侧各行动一次，顺序由你决定。' : ''
      body =
        '<div class="sideKeys">' +
        sideControls(adjacent) +
        '</div><div class="panelNote">也可以放弃该侧行动，去水井自选一项奖励。</div>'
    } else if (kind === 'finish') {
      title = '回合总结'
      if (game.turn === 11) note = '归程开始后由' + nextName(game.p) + '先手。'
      body = turnSummary()
      footer = moveBtn(options[0], ui('check', 20) + options[0].title, 'primary') + exchangeButton
    } else if (kind === 'pay') {
      mode = 'reviewing'
      title = '选择支付方式'
      body = choiceBody(t.move, kind, true) + paymentChoices(options)
      footer = purchaseWarning(t.move) + footer + cmd('confirmBill', '确认支付', 'primary', 'disabled')
    } else if (kind === 'scroll') {
      const card = db[t.id]
      title = '要使用卷轴吗？'
      body =
        '<div class="scrollCard">' +
        cmd('source|' + t.id, cardArt(t.id), 'scrollFace', peek(t.id, false, '查看' + shortCard(t.id)) + ' aria-haspopup="dialog"') +
        '<b>' +
        shortCard(t.id) +
        '的卷轴' +
        '</b><span class="choiceFlow">' +
        (spec(card.scrollCost) ? '<span class="choiceCost">' + priceLabel(card.scrollCost) + '</span>' + ui('forward', 17) : '') +
        '<span class="choiceGain">' +
        rewardText(card.scroll) +
        '</span></span></div>'
      if (options.length) footer += moveBtn(options[0], '使用卷轴', 'primary')
      else body += '<em class="choiceMissing">' + shortfall(actor(game), card.scrollCost) + '</em>'
    } else if (pickTitles[kind]) {
      const items = decision(game)
      note = items.reason
      if (!note) {
        if (t.less) note = '下方显示的是减免后的费用。'
        else if (kind === 'up') note = '还可以升级 ' + t.n + ' 张牌。升级后，牌背的图标才会计入总分。'
        else if (kind === 'take') note = '每次点亮同色灯，都能多得这份奖励。'
        else if (kind === 'combo') note = '立即点亮同色灯，新牌的奖励也算在内。'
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
        any: '选择一份资源',
        mixed: '选择货币',
        well: '选择水井奖励',
        discard: '弃掉一枚货币',
      }[kind]
      if (kind === 'well') note = '从下列奖励中选择一项。'
      if (kind === 'discard') note = '钱币和大名印合计最多保留 10 枚。'
      body = rewardControls(options)
    }
    if (kind !== 'finish' && !mode.includes('locked')) footer = exchangeButton + footer
    if (hm && kind !== 'start' && !mode.includes('placing'))
      note = `<span class="advice">${ui('hint', 16)}建议 · ${hm.title} ${hm.info || ''}</span>`
  }
  const tools = isBot()
    ? cmd('pauseBot', ui(paused ? 'play' : 'pause', 15) + (paused ? '继续' : '暂停')) +
      cmd('fastBot', fastTurn ? '正常速度' : '快进', '', tip('仅快进电脑的本回合'))
    : online
    ? cmd('leave', ui('back') + '<span>返回本机</span>', '', 'aria-label="返回本机"') + cmd('online', ui('room') + '房间')
    : cmd(
        'undo',
        ui('back') + '撤销<kbd>Z</kbd>',
        '',
        canUndo() ? tip('撤销本回合的上一步') : 'disabled ' + tip(undoBlockReason()),
      ) +
      cmd('hint', ui('hint') + (hint ? '收起建议' : '建议') + '<kbd>H</kbd>', '', mine() ? '' : 'disabled')
  const taking = mine() && !panelMode && ['take', 'combo'].includes(kind)
  const badge = taking
    ? '牌库剩余 ' + game.supply.length + ' 张'
    : kind === 'done'
      ? ''
      : nextName(game.p) + ' · ' + clanName(game.p)
  return `<aside class="actionPanel ${mode}" data-phase="${kind}" aria-label="对局行动">
    <div class="turnChoices">
      <div class="actionHead">${actionHeading(title, badge)}</div>
      <div class="prompt">${note ? '<div class="panelNote">' + note + '</div>' : ''}${body}</div>
      ${footer ? '<div class="actionFoot">' + footer + '</div>' : ''}
      ${rival ? '' : recentMoves()}
    </div>
    <div class="tableExtras">
      ${taking ? `<div class="offerNote"><b>${badge}</b><span>${note}</span>
        <div class="currentYields"><b>取牌前的点灯收益</b>${lampYields(actor(game), true)}</div>
      </div>` : market()}
      <div class="tableTools">${tools}${!taking ? cmd('zone|lamps', ui('cards') + '<span>灯笼牌</span><small>' + game.supply.length + '</small>', 'compactShelf', `aria-label="灯笼牌，牌库还剩 ${game.supply.length} 张"`) : ''}</div>
    </div>
  </aside>`
}

function draw() {
  stopMotion()
  clearRoute?.()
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
  const opponentMoved = rendered && !watch && (online ? rendered.p !== online.seat : config.mode === 'bot' && rendered.p === 1)
  if (rival && rendered !== game) {
    if (game.p !== rendered?.p || !opponentMoved || game.phase === 'done') rival = null
    else rival.record = game.log.at(-1)
  }
  const interval = opponentMoved && (rival || playbackSpeed() === 60)
    ? opponentPace(playbackSpeed(), rival, rival?.record) * (online ? 0.65 : 1) : Infinity
  const animate = pref.motion && !dialog.open && prepareMotion(app, rendered, game, interval)
  if (!isBot() || rendered?.turn !== game.turn) fastTurn = paused = false
  const oldX = $('.field')?.scrollLeft || 0
  if (watch) drawReplay(ms)
  else
    app.innerHTML = `<div class="layout liveTable">
      <div class="tableSurface">${board(ms, adjacent)}${actionPanel(ms, adjacent)}</div>
      ${playerPanel(0, ms)}${playerPanel(1, ms)}
    </div>`
  $('.field').scrollLeft = oldX
  if (targetSpot >= 0) showLanding(targetSpot)
  // On a short screen a previous decision can leave the castle offscreen.
  // Bring the lamps back at the start of the next local turn.
  if (mine() && game.turn !== rendered?.turn && $('.placing') && $('.castleWindow')?.offsetWidth)
    $('.castleWindow').scrollIntoView({ block: 'nearest' })
  if (animate) animate()
  rendered = game
  automate()
}
function modal(title, html, cls = '') {
  stopMotion()
  clearRoute?.()
  clearTimeout(aiTimer)
  $('#tip').hidden = true
  dialog.className = cls
  dialog.innerHTML = `<div class="modalHead"><h2 id="dialogTitle">${title}</h2>${iconBtn('close', 'close', '关闭')}</div><div class="modalBody">${html}</div>`
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
}
dialog.addEventListener('close', automate)
function revealScoreItem(item) {
  const content = item.closest('.summaryContent')
  const viewport = content.getBoundingClientRect()
  const bounds = item.getBoundingClientRect()
  if (bounds.top < viewport.top || bounds.bottom > viewport.bottom)
    content.scrollTop += bounds.top - viewport.top - 6
}
dialog.addEventListener('click', (e) => {
  const item = e.target.closest('summary.scoreLine, summary.balanceLabel')?.parentElement
  if (item && !item.open) requestAnimationFrame(() => {
    if (item.isConnected && item.open) revealScoreItem(item)
  })
  if (e.target === dialog) {
    const r = dialog.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close()
  }
})
function currentSeat() {
  if (online) return online.seat
  return config.mode === 'bot' ? 0 : game.p
}
function scoreDialog(seat = currentSeat(), tab = 'compare', face = '') {
  const done = game.phase === 'done'
  const v = done && result(game)
  const outcome = done && (v.winner < 0 ? '共享胜利' : nextName(v.winner) + '获胜 · ' + v.by + '领先')
  const wasOpen = dialog.open && dialog.classList.contains('scoreBook')
  const html = summaryView(game, {
    seat, tab, outcome,
    people: [nextName(0), nextName(1)],
    promo: config.promo,
    largeMat: tab === 'cards' ? `<div class="largeMat ${pc(seat)}">${domainBoard(seat, true)}</div>` : '',
  })
  modal(done ? '终局结算' : '得分总览', html, 'scoreBook')
  dialog.dataset.seat = seat
  dialog.dataset.tab = tab
  const target = face && dialog.querySelector(tab === 'score' ? '[data-source="' + face + '"]' : '[data-owned="' + face + '"]')
  if (target) {
    if (target.matches('details')) target.open = true
    if (tab === 'score') {
      target.querySelector('summary').focus({ preventScroll: true })
      revealScoreItem(target)
    } else {
      target.classList.add('inspected')
      target.scrollIntoView({ block: 'center' })
    }
  } else if (wasOpen) {
    dialog.querySelector('.summaryTabs [aria-pressed="true"]').focus({ preventScroll: true })
  }
}
function cardPreview(id, up = false, action = '') {
  return `<div class="cardPreview" data-owned="${id}">${cardArt(id, up)}<div><strong>${shortCard(id)} ${up ? '· 已升级' : ''}</strong><p>购买需要 ${spec(db[id].price)}</p><p>可选卷轴　${scrollText(id)}</p>升级后计入 ${spec(db[id].upgraded)}${action}</div></div>`
}
function zoneDialog(k) {
  let lines = [],
    title = ''
  if (k === 'garden') {
    title = '庭园'
    lines = game.gardens.map((id, i) => [
      tileArt(id, i < 3),
      '第 ' + (i + 1) + ' 列 · ' + data.board.gardenColumns[i].food + ' 份粮食',
      rewardText(gardenEffect(game, i)) + '<br>终局计入 ' + spec(data.board.gardenColumns[i].icons),
      crests('garden', i, 2),
    ])
  } else if (k === 'train') {
    title = '训练场'
    lines = game.yards.map((id, i) => [
      tileArt(id),
      names[db[id].kind] + ' · ' + spec(db[id].cost),
      db[id].chooseOne.map(rewardText).join('，或') + '<br>' + (i ? '每顶头盔多得 2 分' : '每把武士刀、每顶头盔各多得 1 分'),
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
    `<p>${descriptions.court}</p><div class="roadDetail"><div>${tileArt(game.paths[i][1])}${tileArt(game.paths[i][0], true)}</div><div>${Array.from({ length: 7 }, (_, k) => `<p>第 ${7 - k} 格　${spec(climbEffect(game, i, 7 - k))}　· 每面旗帜值 ${data.board.climbing.flagMultiplierBySpace[7 - k]} 分</p>`).join('')}</div></div>`,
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
      '点城堡里的灯笼就能预览奖励，同时亮起的两侧板块或牌堆是接下来可以选择的行动。每次行动开始可以花一枚换位标记，交换两块六角行动板块。去程选一枚灯笼放到灯位。空位不能与底色相同，叠放不能与堆中任何一枚同色。领取被盖住颜色的全部收益。归程从任意一摞拿走最上方的灯笼，不分原主，点亮拿回的颜色。',
    ],
    [
      '相邻行动与水井',
      '先领灯笼收益，再按任意顺序执行灯位左右的行动。每项都可以改取一次水井奖励。若牌堆为空，对应行动只可取水。连锁奖励或卷轴不能换成水井。',
    ],
    [
      '灯笼与资源',
      '红灯给粮食，黑灯给铁，白灯给珍珠母，再加所有同色牌的收益。每种资源上限 7，钱币与大名印共用 10 格，换位标记至多 2 枚。操作时可用 2 枚大名印换取 1 份任意资源。',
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
  <label id="level">电脑难度<select name="level">${Object.entries(gameDifficulties)
    .map(([id, { label }]) => `<option value="${id}">${label}</option>`)
    .join('')}</select></label>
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
  form.first.value = String(v.first)
  form.promo.checked = v.promo
  form.mode.onchange = () => {
    $('#level').hidden = form.mode.value !== 'bot'
  }
  form.mode.onchange()
  form.onsubmit = (e) => {
    e.preventDefault()
    const f = new FormData(form)
    const n = Number(f.get('first'))
    dialog.close()
    setupLocal({
      mode: f.get('mode'),
      level: Number(f.get('level')),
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
    `<form id="preferences"><label>对手行动速度<select name="speed"><option value="60">快速（跳过预览）</option><option value="310">标准</option><option value="850">慢速</option></select></label>
  <label>显示最近行动<input type="checkbox" name="hints"></label><label>动效<input type="checkbox" name="motion"></label>
  <p>${online ? '联机房间 ' + online.code : '牌局种子 ' + config.seed}　·　${config.promo ? '含金扇商品' : '基础版'}</p>
  <p>${online ? '联机时不能撤销或使用建议。' : '本机进度自动保存。本回合可以逐步撤销。翻出新牌或新商品后，只能撤销这之后的操作。'}</p>
  <p class="keyboardHelp">${online ? '' : '按 Z 撤销，按 H 获取建议。'}按 Esc 取消选择。</p><button class="primary wide">保存设置</button></form>`,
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
              `<div class="entry"><b class="${pc(l.p)}">${nextName(l.p)}</b><div><small>${l.turn < 0 ? '准备' : (l.turn >= 12 ? '归程' : '去程') + '第 ' + (Math.floor((l.turn % 12) / 2) + 1) + ' 回合'}</small> ${esc(l.text)}<div>${esc(l.change)}</div></div>${!online && !watch ? cmd('inspect|' + (game.log.length - i), ui('eye', 17), '', 'aria-label="回看这一步" ' + tip('回看这一步')) : ''}</div>`,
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
            return `<div class="entry"><div><b>${c.mode === 'online' ? '联机' : c.mode === 'bot' ? '人机 · ' + difficulty(c) : '同机双人'}　${end.ps.map((p) => score(p).total).join(' ∶ ')}</b><p>${new Date(date).toLocaleString('zh-CN')}</p></div>
              <span class="historyActions">${cmd('watch|' + i + '|score', '查看结算', 'secondary')}${cmd('watch|' + i, '逐步回看', 'secondary')}</span></div>`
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
  else if (dialog.open && dialog.classList.contains('scoreBook')) {
    const top = dialog.querySelector('.summaryContent').scrollTop
    const detailKey = (el) => el.dataset.owned || el.dataset.source || el.className
    const opened = new Set([...dialog.querySelectorAll('details[open]')].map(detailKey))
    scoreDialog(+dialog.dataset.seat, dialog.dataset.tab)
    for (const el of dialog.querySelectorAll('details')) {
      if (opened.has(detailKey(el))) el.open = true
    }
    dialog.querySelector('.summaryContent').scrollTop = top
  }
}
async function openRoom(op, code) {
  if (netLock) return
  netLock = true
  try {
    const saved = read('rooms', []).find((r) => r.code === code)
    const r = await api(saved ? 'state' : op, saved || { code, promo: !!$('#roomPromo')?.checked })
    dialog.close()
    netLock = false
    resetInput()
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
  if (!online || netLock || online.archive || roomFrames.length) return
  const { code, token, version, ready } = online
  try {
    const frames = ready && online.seat !== game.p && pref.speed !== 60 && !document.hidden && !dialog.open
    const r = await api('state', { code, token, version, ready, frames })
    if (!online || online.code !== code || online.version !== version || netLock || roomFrames.length) return
    if (!r.unchanged) {
      if (r.frames?.length && !dialog.open && !document.hidden) {
        const { frames, ...latest } = r
        roomFrames = frames.map(({ id, state }, i) => ({
          id, room: state ? { ...latest, state, version: version + i + 1, archive: null } : latest,
        }))
        onlineError = false
        playOpponent()
        return
      }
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
    panelMode = ''
    if ((game.turn >= 12 && !preview) || selected) return advance(options[0].id)
    targetSpot = i === targetSpot ? -1 : i
    if (targetSpot < 0 || !options.some((m) => m.id === hint)) hint = ''
    draw()
    return
  }
  modal(places[i], '<p>' + spotInfo(i).replaceAll('\n', '<br>') + '</p>')
}
// A single valid payment needs a preview too. Keep that selection local until
// confirmation. Multiple payment methods use the game's cancellable pay step.
function boardPurchase(m) {
  if (m.ways.length > 1) return advance(m.id)
  panelMode = ''
  reviewId = m.id
  draw()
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
    if (side.move.card) return boardPurchase(side.move)
    return advance(side.move.id)
  }
  const m = r[0] === 'd' && ms.find((x) => x.id === 'buy:' + i)
  if (mine() && m) return boardPurchase(m)
  inspectRef(r)
}
function run(key, touch = false) {
  const [op, a, b, source] = key.split('|'),
    i = Number(a),
    ms = baseMoves()
  switch (op) {
    case 'tableMenu':
      tableMenu()
      break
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
    case 'pauseBot':
      if (!isBot()) return
      paused = !paused
      draw()
      break
    case 'fastBot':
      if (!isBot()) return
      fastTurn = !fastTurn
      paused = false
      draw()
      break
    case 'source': {
      const card = db[a]
      if (card.price) modal('正在执行的' + shortCard(a), cardPreview(a))
      else modal(names[card.action], '<div class="item">' + tileArt(a) + '<p>' + descriptions[card.action] + '</p></div>')
      break
    }
    case 'log':
      logDialog()
      break
    case 'history':
      historyDialog()
      break
    case 'watch': {
      const entry = read('archive', [])[i]
      enterWatch(entry, b === 'score' ? entry.moves.length : 0)
      if (b === 'score') scoreDialog()
      break
    }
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
      reviewId = ''
      if (phase(game) === 'move') {
        targetSpot = -1
        selected = ''
        swapMode = false
        swapA = -1
      }
      hint = hint ? '' : tablePlan(3)[0]
      draw()
      break
    case 'dismiss':
      panelMode = ''
      reviewId = ''
      draw()
      break
    case 'exchange':
      if (!mine() || !ms.some((m) => m.id.startsWith('exchange:'))) return
      panelMode = 'exchange'
      reviewId = ''
      draw()
      break
    case 'bill': {
      const bill = ms.find((m) => m.id === a)?.bill
      if (!mine() || !bill) return
      for (const option of document.querySelectorAll('.billOption'))
        option.setAttribute('aria-pressed', String(option.dataset.cmd === key))
      const confirm = $('.actionFoot [data-cmd="confirmBill"]')
      confirm.disabled = false
      confirm.dataset.bill = a
      $('.choiceReview .choiceCost').innerHTML = priceLabel(bill)
      break
    }
    case 'confirmBill': {
      const id = $('.actionFoot [data-cmd="confirmBill"]')?.dataset.bill
      if (mine() && ms.some((m) => m.id === id && m.bill)) advance(id)
      break
    }
    case 'go': {
      const move = ms.find((m) => m.id === a)
      if (!mine() || !move) return
      if (a !== reviewId && /^(buy|goods):/.test(a) && !dialog.open) return boardPurchase(move)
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
      if (mine() && opts.length === 1 && a === 'goods') boardPurchase(opts[0])
      else if (mine() && opts.length === 1) advance(opts[0].id)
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
        reviewId = ''
        draw()
      } else
        modal(
          '水井',
          '<p>你可以放弃灯位左侧或右侧的行动，改去水井领取一份奖励。可选一份资源、一枚钱币、一枚大名印、一枚换位标记或一点家族分。</p>',
        )
      break
    }
    case 'zone':
      zoneDialog(a)
      break
    case 'summary':
      scoreDialog(a === undefined ? currentSeat() : i, b || 'score', source)
      break
    case 'score':
      scoreDialog()
      break
    case 'pile':
      pileDialog(i, b, ms)
      break
    case 'player':
      scoreDialog(i, 'cards', b)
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
      panelMode = ''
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
      dialog.close()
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
  const touch = e.pointerType === 'touch' || matchMedia('(pointer: coarse)').matches
  const field = b.closest('.board')
  const fromTable = b.closest('.liveTable')
  // Split boards have a display:contents wrapper. Use the visible castle width
  // so a desktop mouse still gets one-click actions on both regions.
  const smallBoard = field && (field.clientWidth || field.querySelector('.castleWindow').clientWidth) < 600
  run(b.dataset.cmd, touch || smallBoard)
  // A choice on the mat or zoomed castle can change a prompt outside the
  // viewport. Keep the next decision in sight without scrolling the desktop.
  if (fromTable && !b.isConnected && !dialog.open && mine() && e.detail && !watch) {
    const panel = $('.actionPanel')
    if (panel && getComputedStyle(panel).display !== 'flex') {
      const chooseSpot = panel.matches('.placing:not(.locked)') && $('.castleWindow')?.offsetWidth
      const target = chooseSpot
        ? $('.castleWindow')
        : panel.querySelector('.lampKeys') || panel.querySelector('.prompt')
      const rect = target.getBoundingClientRect()
      if (rect.top < 0 || rect.bottom > innerHeight) {
        target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      }
    }
  }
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
    if (panelMode || reviewId) return run('dismiss')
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
  if (!b || !b.dataset.tip || (b.matches('.spot.legal') && $('.placing') && (targetSpot < 0 || b.matches('.chosen')))) return
  const starter = b.matches('.starter')
  toolDelay = setTimeout(() => {
    if (dialog.open || dragging || !b.isConnected || !b.matches(':hover')) return
    const face = b.dataset.face
    tipBox.classList.toggle('starterPreview', starter)
    if (starter) tipBox.innerHTML = cardArt(face)
    else {
      const infoCard = b.dataset.card || (db[face]?.price ? face : '')
      const content = infoCard ? cardTooltip(infoCard, b.dataset.status, b.dataset.reason) : esc(b.dataset.tip)
      tipBox.innerHTML =
        (face ? '<div class="peek">' + cardArt(face, b.dataset.side === 'back') + '</div>' : '') + content
    }
    tipBox.hidden = false
    const r = b.getBoundingClientRect(),
      w = tipBox.offsetWidth,
      h = tipBox.offsetHeight
    // Leave all the choices visible when the cards are in the right column.
    const rail = starter && b.closest('.actionPanel').getBoundingClientRect()
    const beside = rail && rail.left > w + 18
    const x = beside ? rail.left - w - 12 : r.x + (r.width - w) / 2
    const y = beside ? r.y + (r.height - h) / 2 : r.y > h + 10 ? r.y - h - 7 : r.bottom + 7
    tipBox.style.left = Math.max(6, Math.min(innerWidth - w - 6, x)) + 'px'
    tipBox.style.top = Math.max(6, Math.min(innerHeight - h - 6, y)) + 'px'
  }, starter ? 150 : 350)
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
