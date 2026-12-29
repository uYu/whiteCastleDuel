import { db, money, resources, remaining, score } from './engine.js'
import { cardArt, tileArt, lanternFace } from './art.js'

// Derive movement from committed state. This also works for public room snapshots,
// including purchases that take a separate move to confirm payment.
export function motionPlan(before, after) {
  if (!before || after.phase === 'done' || after.log.length !== before.log.length + 1) return null
  const seat = before.p,
    p = before.ps[seat],
    q = after.ps[seat]
  const side = seat ? 'blue' : 'red'
  const own = '.player.' + side + ' '
  const field = (cmd) => '.board [data-cmd="' + cmd + '"]'
  const counter = (key) => own + '[data-resource="' + key + '"]'
  const trips = [],
    deltas = []
  for (const key of [...resources, ...money, 'swap', 'clan', 'total']) {
    const count = (x) => (key === 'clan' ? remaining(x) : key === 'total' ? score(x).total : x[key])
    const amount = count(q) - count(p)
    if (amount)
      deltas.push({
        key,
        amount,
        at: key === 'total' ? own + '.total' : counter(key),
        track: resources.includes(key) ? own + '[data-track="' + key + '"]' : null,
      })
  }

  after.spots.forEach((stack, i) => {
    const old = before.spots[i]
    if (stack.length === old.length) return
    const placing = stack.length > old.length
    const color = (placing ? stack : old).at(-1)
    const reserve = own + '.miniLamp.' + color
    const cap = field('spot|' + i) + ' .cap'
    trips.push({
      kind: 'lamp',
      id: lanternFace[color],
      from: placing ? reserve : cap,
      to: placing ? cap : reserve,
      hide: placing,
    })
  })

  const added = (key) => q[key].length > p[key].length
  if (added('cards') || added('lamps') || added('up')) {
    const upgrade = added('up'),
      lamp = added('lamps')
    const id = (upgrade ? q.up : lamp ? q.lamps : q.cards).at(-1)
    const group = lamp ? db[id].color : db[id].kind
    const to = [own + '[data-face="' + id + '"]', own + '[data-cmd="pile|' + seat + '|' + group + '"]']
    const from = upgrade
      ? to
      : lamp
        ? [
            '[data-offer="' + id + '"] .lampFace',
            '.shelfCard[data-face="' + id + '"] .lampFace',
            '.starter[data-face="' + id + '"] .art',
            '.rivalArt[data-card="' + id + '"] .art',
          ]
        : field('ref|d' + before.decks.findIndex((pile) => pile[0] === id))
    trips.push({ kind: upgrade ? 'upgrade' : lamp ? 'lanternCard' : 'card', id, from, to, hide: true })
  }
  if (added('goods')) {
    const id = q.goods.at(-1)
    trips.push({
      kind: 'goods',
      id,
      from: field('product|goods|' + before.goods.findIndex((pile) => pile[0] === id)),
      to: own + '.domain',
    })
  }
  if (added('garden') || added('training')) {
    const place = added('garden') ? 'plant|' + q.garden.at(-1) : 'train|' + q.training.at(-1)
    trips.push({
      kind: 'pawn',
      from: counter('clan'),
      to: field('product|' + place) + ' .placed .pawn.' + side,
      hide: true,
    })
  }
  if (q.step !== p.step) {
    const at = (player) => field('step|' + player.path + '|' + player.step) + ' .pawn'
    trips.push({ kind: 'pawn', from: p.step ? at(p) : '.courtier .pawn.' + side, to: at(q), hide: true })
  }
  after.actions.forEach((id, i) => {
    if (id !== before.actions[i])
      trips.push({
        kind: 'swap',
        id,
        from: field('ref|a' + before.actions.indexOf(id)),
        to: field('ref|a' + i),
        hide: true,
      })
  })
  return trips.length || deltas.length ? { trips, deltas } : null
}

// A tray may collapse to one pile on narrow screens. Use the first visible
// representation, and never fly from a hidden or scrolled-out board cell.
function motionAnchor(app, selectors) {
  for (const selector of [selectors].flat()) {
    const el = [...app.querySelectorAll(selector)].at(-1)
    if (!el) continue
    const { left, top, width, height } = el.getBoundingClientRect()
    const x = left + width / 2,
      y = top + height / 2
    if (!width || !height || x < 0 || x >= innerWidth || y < 0 || y >= innerHeight) continue
    const field = el.closest('.field')?.getBoundingClientRect()
    // Split boards use display: contents on the horizontal scroll wrapper.
    if (field?.width && (x < field.left || x >= field.right || y < field.top || y >= field.bottom)) continue
    return { el, x, y, width, height }
  }
}

let cancelMotion
export function stopMotion() {
  cancelMotion?.()
}

export function prepareMotion(app, before, after, interval) {
  if (document.hidden || !Element.prototype.animate || matchMedia('(prefers-reduced-motion: reduce)').matches)
    return
  const plan = motionPlan(before, after)
  if (!plan) return
  const anchor = (selectors) => motionAnchor(app, selectors)
  for (const trip of plan.trips) trip.start = anchor(trip.from)
  for (const delta of plan.deltas) if (delta.track) delta.start = anchor(delta.track)
  return () => {
    const layer = document.createElement('div')
    layer.className = 'motionLayer'
    layer.setAttribute('aria-hidden', 'true')
    const animations = []
    const play = (el, frames, duration) => {
      animations.push(el.animate(frames, { duration, easing: 'ease-in-out', fill: 'both' }))
    }
    const duration = Math.min(Number.isFinite(interval) ? 690 : 480, interval)
    const pulse = (el) =>
      play(el, [{ scale: 1 }, { scale: 1.16, filter: 'brightness(1.3)' }, { scale: 1 }], duration)
    for (const trip of plan.trips) {
      const end = anchor(trip.to)
      if (!end) {
        const source = anchor(trip.from)
        if (source) pulse(source.el)
        continue
      }
      if (!trip.start || interval < 150) {
        pulse(end.el)
        continue
      }
      flyPiece(layer, trip, end, play, duration)
    }
    for (const { key, amount, at, track, start } of plan.deltas) {
      const target = anchor(at)
      if (target) {
        pulse(target.el)
        if (interval >= 150) floatDelta(layer, target, key, amount, play, Math.min(Number.isFinite(interval) ? 1170 : 820, interval))
      }
      const end = track && start && anchor(track)
      if (end) play(end.el, [{ translate: `0 ${start.y - end.y}px` }, { translate: '0 0' }], duration)
    }
    if (!animations.length) return
    document.body.append(layer)
    const events = new AbortController()
    const clear = () => {
      events.abort()
      for (const a of animations) a.cancel()
      layer.remove()
      if (cancelMotion === clear) cancelMotion = null
    }
    cancelMotion = clear
    const field = app.querySelector('.field')
    const left = field?.scrollLeft
    // Restoring the zoomed board's horizontal offset also queues a scroll event.
    window.addEventListener(
      'scroll',
      (e) => {
        if (e.target !== field || field.scrollLeft !== left) clear()
      },
      { capture: true, signal: events.signal },
    )
    window.addEventListener('resize', clear, { signal: events.signal })
    document.addEventListener('visibilitychange', clear, { signal: events.signal })
    Promise.allSettled(animations.map((a) => a.finished)).then(clear)
  }
}

function flyPiece(layer, { kind, id, start, hide }, end, play, duration) {
  const piece = document.createElement('div')
  piece.className = 'inFlight'
  piece.dataset.kind = kind
  const card = ['card', 'upgrade', 'lanternCard'].includes(kind)
  const width = card ? Math.min(148, innerWidth * 0.28) : kind === 'swap' ? end.width : 42
  const height = card ? width * 0.64 : kind === 'swap' ? end.height : width
  piece.style.width = width + 'px'
  piece.style.height = height + 'px'
  if (kind === 'pawn') piece.append(end.el.cloneNode(true))
  else if (kind === 'lamp') piece.innerHTML = '<span class="pieceFace">' + tileArt(id) + '</span>'
  else if (kind === 'lanternCard') piece.innerHTML = '<span class="lampFace">' + cardArt(id, true) + '</span>'
  else if (card) piece.innerHTML = cardArt(id) + (kind === 'upgrade' ? cardArt(id, true) : '')
  else piece.innerHTML = tileArt(id)
  layer.append(piece)
  const pos = (x, y, s) => `translate(${x - width / 2}px,${y - height / 2}px) scale(${s})`
  const fit = (a) => Math.min(a.width / width, a.height / height)
  // Separate the two tiles perpendicular to their path, even on vertical swaps.
  const dx = end.x - start.x,
    dy = end.y - start.y
  const bend = Math.max(30, width * 0.7) / (Math.hypot(dx, dy) || 1)
  const arcX = kind === 'swap' ? dy * bend : 0
  const arcY = kind === 'swap' ? -dx * bend : -32
  const midX = Math.max(width / 2, Math.min(innerWidth - width / 2, (start.x + end.x) / 2 + arcX))
  const midY = Math.max(height / 2, Math.min(innerHeight - height / 2, (start.y + end.y) / 2 + arcY))
  play(
    piece,
    [
      { transform: pos(start.x, start.y, fit(start)) },
      { transform: pos(midX, midY, Math.max(1, fit(start), fit(end)) * 1.08), offset: 0.46 },
      { transform: pos(end.x, end.y, fit(end)), opacity: hide ? 1 : 0.25, offset: 0.9 },
      { transform: pos(end.x, end.y, fit(end)), opacity: 0, offset: 1 },
    ],
    duration,
  )
  if (kind === 'upgrade') {
    for (const [i, face] of [...piece.children].entries()) {
      play(
        face,
        [
          { transform: `perspective(450px) rotateY(${-180 * i}deg)` },
          { transform: `perspective(450px) rotateY(${180 - 180 * i}deg)` },
        ],
        duration,
      )
    }
  }
  if (hide && !end.el.classList.contains('cardPile')) {
    play(end.el, [{ opacity: 0 }, { opacity: 0, offset: 0.82 }, { opacity: 1 }], duration)
  }
}

function floatDelta(layer, target, key, amount, play, duration) {
  const tag = document.createElement('span')
  const estimate = key === 'total'
  tag.className = 'motionDelta' + (estimate ? ' scoreDelta' : amount < 0 ? ' costDelta' : '')
  tag.textContent = (estimate ? '预估分 ' : '') + (amount > 0 ? '+' : '−') + Math.abs(amount)
  const margin = estimate ? 46 : 18
  tag.style.left = Math.max(margin, Math.min(innerWidth - margin, target.x)) + 'px'
  const above = target.y - target.height / 2
  tag.style.top = (above < 42 ? target.y + target.height / 2 + 48 : above) + 'px'
  layer.append(tag)
  play(
    tag,
    [
      { opacity: 0, transform: 'translate(-50%,-50%) scale(.75)' },
      { opacity: 1, transform: 'translate(-50%,-110%)', offset: 0.2 },
      { opacity: 1, transform: 'translate(-50%,-128%)', offset: 0.7 },
      { opacity: 0, transform: 'translate(-50%,-165%)' },
    ],
    duration,
  )
}

// Neighbouring tiles can touch. Reach around their top edges in that case,
// keeping the arrowhead outside the art even on the split phone board.
export function arrowPath(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y
  const distance = Math.hypot(dx, dy)
  if (distance < 20) return ''
  const edge = (r) => Math.min(r.width / Math.abs(dx), r.height / Math.abs(dy)) / 2
  const start = edge(a) + 6 / distance
  const end = 1 - edge(b) - 12 / distance
  if ((end - start) * distance < 32) {
    if (Math.abs(dx) < 23) return ''
    const y1 = a.y - a.height / 2 - 5, y2 = b.y - b.height / 2 - 12
    const y = Math.min(y1, y2) - Math.min(46, Math.abs(dx) * 0.55)
    return 'M' + a.x + ',' + y1 + ' C' + a.x + ',' + y + ' ' + b.x + ',' + y + ' ' + b.x + ',' + y2
  }
  const x = a.x + start * dx, y = a.y + start * dy
  const bend = Math.min(46 / distance, 0.12) * (dx < 0 ? -1 : 1)
  return 'M' + x + ',' + y + ' q' + ((end-start)*dx/2 + dy*bend) + ',' + ((end-start)*dy/2 - dx*bend) +
    ' ' + (end-start)*dx + ',' + (end-start)*dy
}

export function showRoute(app, step, paused) {
  if (!step?.to) return
  const layer = document.createElement('div')
  layer.className = 'motionLayer routeGuide' + (paused ? ' paused' : '')
  layer.setAttribute('aria-hidden', 'true')
  layer.innerHTML = '<svg width="100%" height="100%"><defs><marker id="routeHead" viewBox="0 0 10 12" refX="6" refY="6" markerWidth="5" markerHeight="5" orient="auto"><path d="M1 1L9 6L1 11L3 6Z" fill="#ffcb51" stroke="#402211" stroke-width=".8"/></marker></defs><path class="routeBorder"/><path class="routeLine" marker-end="url(#routeHead)"/></svg><i></i><i></i>'
  const paths = layer.querySelectorAll('svg > path')
  const pins = layer.querySelectorAll('i')
  const position = () => {
    const a = step.from && motionAnchor(app, step.from)
    const b = motionAnchor(app, step.to)
    const path = a && b ? arrowPath(a, b) : ''
    for (const line of paths) line.setAttribute('d', path)
    for (const [i, r] of [a, b].entries()) {
      pins[i].hidden = !r || (!i && a.el === b?.el)
      if (pins[i].hidden) continue
      Object.assign(pins[i].style, {
        left: r.x - r.width / 2 - 3 + 'px', top: r.y - r.height / 2 - 3 + 'px',
        width: r.width + 6 + 'px', height: r.height + 6 + 'px',
        borderRadius: r.el.matches('.spot,.miniLamp,.actionTile,.symbol') ? '50%' : '7px',
      })
    }
  }
  position()
  document.body.append(layer)
  const events = new AbortController()
  window.addEventListener('scroll', position, { capture: true, passive: true, signal: events.signal })
  window.addEventListener('resize', position, { signal: events.signal })
  return () => {
    events.abort()
    layer.remove()
  }
}
