import { db, names, owners } from './engine.js'

const lineIcons = {
  menu: '<path d="M3 5h18M3 12h18M3 19h18"/>',
  table: '<path d="M3 4h18v15H3zM3 9h18M9 9v10M15 9v10"/>',
  room: '<circle cx="9" cy="8" r="3.4"/><path d="M2 20v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2m0-15a3.5 3.5 0 0 1 0 6.5m2 2a5 5 0 0 1 4 5V20"/>',
  log: '<path d="M6 3h14v18H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM4 17h16M9 8h7M9 12h5"/>',
  history: '<path d="M3 12a9 9 0 1 1 2.4 6.2M3 5v7h6m3-5v6l4 2"/>',
  book: '<path d="M2 5q5-3 10 0 5-3 10 0v15q-5-3-10 0-5-3-10 0zM12 5v15"/>',
  settings:
    '<path d="m4 8 4-4 3 1h2l3-1 4 4-1 3v2l1 3-4 4-3-1h-2l-3 1-4-4 1-3v-2z"/><circle cx="12" cy="12" r="3.3"/>',
  plus: '<path d="M12 4v16M4 12h16"/>',
  close: '<path d="M5 5l14 14M19 5 5 19"/>',
  arrow: '<path d="m9 5 7 7-7 7"/>',
  forward: '<path d="M3 12h17m-7-7 7 7-7 7"/>',
  well: '<path d="m2 8 10-6 10 6zM5 8v8M19 8v8M3 16h18v6H3zM3 19h18M12 8v5m-3-1h6l-1 4h-4z"/>',
  lamp: '<path d="M9 5a3 3 0 0 1 6 0M7 5h10a9 9 0 0 1 0 13H7A9 9 0 0 1 7 5Zm-2 4h14M5 14h14m-7 4v4m-2 0h4"/>',
  back: '<path d="M9 5 3 11l6 6M4 11h10q7 0 7 8"/>',
  hint: '<path d="M9 17c0-4-4-4-4-9a7 7 0 0 1 14 0c0 5-4 5-4 9zM10 21h4"/>',
  zoom: '<path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/>',
  trophy: '<path d="M6 3h12v5q0 7-6 8-6-1-6-8zM6 5H2q0 7 6 7m10-7h4q0 7-6 7m-4 4v4m-5 1h10"/>',
  cards: '<path d="m7 18-4-1 3-14 11 2m-7 2h11v14H10zM13 11h5m-5 4h3"/>',
  exchange: '<path d="M3 8h18l-5-5m5 13H3l5 5"/>',
  check: '<path d="M3 12l6 6L21 5"/>',
  dot: '<circle cx="12" cy="12" r="6" fill="currentColor"/>',
  play: '<path d="M6 4v16l14-8Z" fill="currentColor"/>',
  pause: '<path d="M8 4v16m8-16v16" stroke-width="5"/>',
  castle:
    '<path d="M3 21h18M5 20v-4m14 0v4M3 16l5-4m8 0 5 4M7 12V8m10 0v4M4 8l8-5 8 5M6 8h12M3 16h18M5 12h14m-9 8v-1h4v1"/>',
  eye: '<path d="M1.5 12Q12-3 22.5 12 12 27 1.5 12z"/><circle cx="12" cy="12" r="3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v.2"/>',
  save: '<path d="M4 15v5h16v-5M12 3v12m-5-5 5 5 5-5"/>',
}
export const ui = (k, size = 18) =>
  '<svg class="ui" aria-hidden="true" viewBox="0 0 24 24" width="' +
  size +
  '" height="' +
  size +
  '" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" fill="none">' +
  lineIcons[k] +
  '</svg>'
export const brand =
  '<svg class="brand" viewBox="0 0 78 62" fill="currentColor" aria-hidden="true"><path d="M38 1q2 6 18 10l8-1q-1 5-9 6H23q-8 0-9-6l8 1Q37 7 38 1M24 17h30v8H24zM18 31h42v10H18zM12 47h54l4 11H8z"/><path d="M7 23q13 3 31-9 18 12 33 9-2 6-12 6H19Q9 29 7 23M1 38q16 4 38-10 22 14 38 10-2 6-11 7H12Q3 45 1 38"/><path fill="#152b35" d="M28 17h3v5h-3zm19 0h3v5h-3zM22 31h4v6h-4zm8 0h3v6h-3zm22 0h4v6h-4zm-7 0h3v6h-3zM20 49h5v6h-5zm33 0h5v6h-5zM34 59V48h10v11z"/></svg>'
export function mon(i) {
  const leaf =
    i === 0
      ? '<path d="M-2-4C-14-9-10-24-3-24L0-19 3-24C11-24 14-9 2-4L0-14Z"/>'
      : '<path d="M0-4Q-11-8-1-25 10-16 0-4M2-4Q13-17 16-12 12-5 2-4Z"/>'
  return (
    '<svg viewBox="-31 -31 62 62" class="mon" fill="currentColor"><circle r="29" fill="none" stroke="currentColor" stroke-width="2"/>' +
    Array.from(
      { length: i ? 4 : 5 },
      (_, j) => '<g transform="rotate(' + j * (i ? 90 : 72) + ')">' + leaf + '</g>',
    ).join('') +
    '<circle r="3.5"/></svg>'
  )
}
export function pawn(i) {
  return `<i class="pawn ${i ? 'blue' : 'red'}">${mon(i)}</i>`
}

// The score view uses the very same slots as the board. Dim other players'
// crests there so it's clear which warriors count towards this score.
export function trainingTile(game, index, focusSeat) {
  const slots = [[18.3, 79.4], [51, 79.4], [82.7, 79.4]]
  if (!index) slots.unshift([33.9, 49], [67.4, 49])
  return tileArt(game.yards[index]) + owners(game, 'training', index).map((seat, i) => {
    const [x, y] = slots[i]
    const dim = focusSeat != null && focusSeat !== seat
    return `<span class="placed${dim ? ' otherSeat' : ''}" style="left:${x - 10}%;top:${y - 13.35}%;width:20%;height:26.7%">${pawn(seat)}</span>`
  }).join('')
}

const goodsArt = {
  food: '<path d="M4 18q-1-5 4-6 0-4 5-4 3-6 8-3 5-3 8 4 6 0 6 7" fill="#fff7dc"/><path d="M8 14l2-2m3 0 2 2m2-6 2 2m4 2 2-2m2 4 2-1" stroke="#b19869"/><path d="M2 17h36q-2 12-13 14v4H15v-4Q4 29 2 17" fill="#e1a33c"/><path d="M5 21h30m-25 6h20" stroke="#a26b28"/>',
  iron: '<path fill="#405665" d="M2 9h34v8h-5q-11 8 2 13v4H8v-4q13-6 2-13-8-1-8-8Z"/><path fill="#93a2a2" d="M2 9h34l-4-4H9zm6 21h25l-6-3H15z"/><path d="M11 13h22" stroke="#a8bec2"/>',
  pearl:
    '<path d="M20 35Q1 31 2 16 2 12 6 12q-1-6 6-6 4-6 8-2 5-4 9 2 6 0 6 6 4 0 3 6-1 13-18 17Z" fill="#faf5e3"/><path d="M20 31 6 12m14 20L12 6m8 27V4m0 29L29 6m-15 28L35 12" stroke="#7f8b9b"/><path d="M3 21q17 6 34 0-3 12-17 14Q6 33 3 21Z" fill="#b4c8ce"/><circle cx="20" cy="21" r="6.7" fill="#f6d88b"/><circle cx="18" cy="19" r="2.7" fill="white" stroke="none"/>',
  coin: '<circle cx="20" cy="20" r="17.5" fill="#648fa3"/><circle cx="20" cy="20" r="13.5" stroke="#e2ecdf" fill="#7ea6b4"/><path d="M15 15h10v10H15z" fill="#f8eaca"/><path d="M19 9h2m-2 22h2M9 19v2m22-2v2" stroke="#e3e1c7"/>',
  seal:
    '<circle cx="20" cy="20" r="17.5" fill="#ba552c"/><g fill="#fac166" stroke="#85371c">' +
    Array.from(
      { length: 5 },
      (_, j) => '<path transform="rotate(' + j * 72 + ' 20 20)" d="M20 20Q8 6 20 5 32 6 20 20Z"/>',
    ).join('') +
    '</g><circle cx="20" cy="20" r="4" fill="#ffe3a4"/>',
  swap: '<circle cx="20" cy="20" r="17" fill="#845c8b"/><path fill="#fff3d3" stroke="none" d="M7 20q0-14 17-12l1-4 7 9-12 4 2-5Q12 11 7 20m26 0q0 14-17 12l-1 4-7-9 12-4-2 5q10 1 15-8"/>',
  points:
    '<path d="M2 15Q20-7 38 15L20 35Z" fill="#cb5142"/><path d="M20 33 9 9m11 24V5m0 28L31 9"/><path d="M15 30q5-6 10 0l-5 6Z" fill="#f2bf5f"/>',
  flag: '<path d="M9 36V3h23v22H13" fill="#fffaf0" stroke-width="3"/><path d="M16 3v22"/>',
  katana:
    '<path d="m6 36 11-13-3-3L3 33ZM16 21Q27 7 37 3L19 25M10 17l13 11" fill="#ce5a40" stroke="#9d3423" stroke-width="2.8"/>',
  kabuto:
    '<path d="M9 21Q9-1 20 5q11-6 11 16l6 12H3z" fill="#ab4333"/><path d="M4 5q2 19 16 19Q35 24 36 5L20 19Z" fill="#f8c961"/>',
  white:
    '<path d="m4 3 14 10L31 8l7 1-5 3-6 10 7 14-16-10L6 35l5-17Z" fill="#fff8e6" stroke="#455580"/><path d="m4 3 17 18 10-13M11 18l16 4-9 4" stroke="#455580" fill="none"/>',
  clan: '<path d="m5 12 4-9 8 6h6l8-6 4 9-5 5 8 8-6 3-3 9-9-5-9 5-3-9-6-3 8-8Z" fill="#b58744"/>',
  any: '<path d="M20 3 37 20 20 37 3 20z" fill="#e6ba72"/><path d="M15 16q0-9 6-6 8 2-1 10v3M20 28v1" fill="none" stroke-width="3"/>',
}
goodsArt.blue = goodsArt.white.replace('#fff8e6', '#476ab8')
goodsArt.endPoints = goodsArt.points.replace('#cb5142', '#eeba40')
goodsArt.mixed = goodsArt.coin.replace('#7ea6b4', '#edac50')
export function icon(k, size = 22) {
  return (
    '<svg class="symbol" role="img" aria-label="' +
    (names[k] || '家徽') +
    '" width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 40 40" stroke="#423024" stroke-linejoin="round" stroke-width="1.75">' +
    goodsArt[k] +
    '</svg>'
  )
}
export const tokens = (obj, size = 21) =>
  Object.entries(obj)
    .map(([k, n]) => (n ? '<span class="num" title="' + names[k] + '">' + icon(k, size) + n + '</span>' : ''))
    .join('')
export function lantern(c) {
  const ink = c === 'black' ? '#ffe4a0' : c === 'ivory' ? '#644333' : '#ffedb0'
  return (
    '<svg class="lantern ' +
    c +
    '" aria-label="' +
    names[c] +
    '灯" viewBox="0 0 58 78"><path d="M21 13V8q8-12 16 0v5M29 63v11" fill="none" stroke="#33211c" stroke-width="3"/><path d="M10 18Q29 3 48 18C60 26 57 58 43 61Q29 68 15 61C2 56-2 26 10 18Z" fill="url(#lamp-' +
    c +
    ')" stroke="#32241e" stroke-width="1.5"/><g fill="none" stroke="#160f10" opacity=".35">' +
    Array.from(
      { length: 9 },
      (_, i) =>
        '<path d="M' +
        (i === 0 || i === 8 ? 10 : 5) +
        ' ' +
        (18 + i * 5) +
        'q' +
        (i === 0 || i === 8 ? 19 : 24) +
        ' 5 ' +
        (i === 0 || i === 8 ? 38 : 48) +
        ' 0"/>',
    ).join('') +
    '</g><path d="M15 9h28v7H15zm0 51h28v6H15z" fill="#241d17" stroke="#e6b96a" stroke-width="1.2"/><path d="M28 67h2l3 9h-8Z" fill="#da9c46"/><g fill="' +
    ink +
    '" transform="translate(29 38)">' +
    Array.from(
      { length: 5 },
      (_, i) => '<path d="M0 0Q-10-12-2-12L0-10 2-12Q10-12 0 0Z" transform="rotate(' + i * 72 + ')"/>',
    ).join('') +
    '<circle r="3" fill="#a98344"/></g></svg>'
  )
}
export const gradients =
  '<svg width="0" height="0" style="position:absolute"><defs>' +
  [
    ['coral', '#ff9770', '#dc4029', '#801e1e'],
    ['black', '#646475', '#262c39', '#080f15'],
    ['ivory', '#fffefa', '#fff1d3', '#ba995e'],
  ]
    .map(
      ([k, a, b, c]) =>
        '<radialGradient id="lamp-' +
        k +
        '" cx="42%" cy="34%" r="70%"><stop stop-color="' +
        a +
        '"/><stop offset=".6" stop-color="' +
        b +
        '"/><stop offset="1" stop-color="' +
        c +
        '"/></radialGradient>',
    )
    .join('') +
  '</defs></svg>'
// Cache one URL per embedded sprite sheet instead of reparsing base64 for every tile.
const urls = new Map()
function fileUrl(name) {
  if (typeof embedded === 'undefined') return 'art/' + name
  if (!urls.has(name)) {
    const [header, bytes] = embedded[name].split(',')
    const bin = Uint8Array.from(atob(bytes), (ch) => ch.charCodeAt(0))
    urls.set(name, URL.createObjectURL(new Blob([bin], { type: header.slice(5).split(';')[0] })))
  }
  return urls.get(name)
}
export const photo = (f) => fileUrl(f + '.jpg')

function sprite(sheet, cls, cols, rows, x, y) {
  const position = (n, count) => (100 * n) / (count - 1)
  return `<i aria-hidden="true" class="art ${cls}" style="background-image:url('${photo(sheet)}');background-size:${cols * 100}% ${rows * 100}%;background-position:${position(x, cols)}% ${position(y, rows)}%"></i>`
}

export function cardArt(id, back = false) {
  const c = db[id]
  const sheet = Math.floor(c.ttsCardId / 100)
  const face = back && c.kind !== 'lantern' ? 'B' : 'F'
  return sprite(
    sheet + face,
    c.price ? 'influence' : 'portrait',
    c.kind === 'lantern' ? 5 : 4,
    c.kind === 'start' ? 2 : c.kind === 'lantern' ? 4 : 3,
    c.sheetColumn - 1,
    c.sheetRow - 1,
  )
}

export const lanternFace = { coral: 'L04', black: 'L01', ivory: 'L02' }

export function tileArt(id, other = false) {
  const k = db[id].kind
  const index = Number(id.slice(1)) - 1
  switch (k) {
    case 'activation':
    case 'location':
      return sprite('act', 'act', 6, 2, index, k === 'location' ? 1 : 0)
    case 'basic':
    case 'elite':
      return sprite('train', 'train', 4, 2, index, k === 'elite' ? 1 : 0)
    case 'garden':
      return sprite('garden', 'garden', 4, 4, index % 4, Math.floor(index / 4) + (other ? 2 : 0))
    case 'climb':
      return sprite('asc', 'asc', 6, 2, index, other ? 1 : 0)
    case 'common':
    case 'luxury':
      return sprite('goods', 'goods', 4, 2, index, k === 'luxury' ? 1 : 0)
  }
}
