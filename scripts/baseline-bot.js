import {
  actor,
  choices,
  simulate,
  score,
  publicState,
  remaining,
  unflipped,
  resources,
  db,
  phase,
  colors,
  top,
  sides,
  menu,
} from '../web/engine.js'

// Evaluate only public information. The search never learns the next draw.
function value(s, who) {
  const p = s.ps[who],
    v = score(p),
    future = Math.max(0, Math.floor((23 - s.turn) / 2))
  const last = !future,
    k = Math.min(1, future / 4)
  let x = v.total - (v.parts[5] + v.parts[6]) * 0.8 * k
  const stock = resources.reduce(
    (a, key) => a + p[key] * 0.49 + (p[key] >= 2 ? 0.35 : 0) + (p[key] >= 5 ? 0.32 : 0),
    0,
  )
  x += k * (stock + (p.coin + p.seal) * 0.49 + Math.min(p.seal, 3) * 0.16 + p.swap * 0.71)
  x += k * (p.step * 0.54 + (8 - remaining(p)) * 0.55 + v.basic * 0.55 + v.elite * 0.3)
  x += k * (Math.abs(v.white - v.blue) * 0.58 + v.katana * 0.31 + v.kabuto * 0.64 + v.flag * 0.28)
  for (const id of unflipped(p)) {
    const a = db[id].upgraded
    x +=
      k *
      (0.45 +
        (a.flag || 0) * (0.67 * v.flagRate + 0.25) +
        (a.kabuto || 0) * (0.74 * v.helmetRate + 0.72) +
        (a.katana || 0) * (0.72 * v.basic + 0.4) +
        (a.blue || 0) * (0.69 * v.white + 0.47))
  }
  for (const id of p.lamps) {
    const c = db[id].color
    const potential = s.spots.reduce(
      (n, q, i) => n + (top(s, i) === c && (s.turn < 12 || q.length > 0) ? 1 : 0),
      0,
    )
    x += future * (db[id].income.points ? 0.215 : 0.15) + k * (0.24 * potential + 0.18)
  }
  if (last) x += 0.001 * (8 - remaining(p) + p.step / 10)
  return x
}
function estimate(s, who) {
  const t = menu(s),
    k = phase(s)
  let x = value(s, who) + s.left.length * 2
  if (k === 'move') x += 4
  if (k === 'pay') x += 2.5
  if (['garden', 'train', 'court', 'trade', 'buy', 'scroll'].includes(k)) x += 1.95
  if (['light', 'take', 'combo', 'well', 'any', 'mixed', 'free'].includes(k)) x += 1.45
  if (k === 'up') x += Math.min(t.n, unflipped(actor(s)).length) * 1.75
  return x
}
// Beam search keeps multiple candidate sequences until both actions resolve.
// Exchange can repeat, but only toward a useful threshold. Never search a back/cancel loop.
export function plan(state, level = 2) {
  const s = publicState(state),
    who = s.p,
    width = [0, 5, 16, 42][level] || 16
  if (phase(s) === 'done') return []
  const ordinary = choices(s, { exchanges: false, swaps: false })
  if (phase(s) === 'start') {
    const sorted = ordinary.map((m) => [m.id, value(simulate(s, m), who)]).sort((a, b) => b[1] - a[1])
    return [sorted[level === 1 ? sorted.length - 1 : 0][0]]
  }
  const ranked = []
  let beam = [{ s, path: [], x: 0 }],
    back = ordinary.find((m) => m.id === 'back')
  for (let depth = 0; depth < 25 && beam.length; depth++) {
    const next = [],
      seen = new Set()
    for (const pos of beam) {
      const z = pos.s,
        kind = phase(z),
        p = actor(z)
      const allowExchange = level > 1 && ['garden', 'court', 'train', 'trade', 'action', 'scroll'].includes(kind)
      const ms = choices(z, { swaps: level > 1, exchanges: allowExchange })
      for (const m of ms) {
        if (m.id === 'back') continue
        if (m.id.startsWith('exchange:')) {
          if (!['trade', 'scroll'].includes(kind) && ![1, 4].includes(p[m.resource])) continue
          if (
            (kind === 'garden' && m.resource !== 'food') ||
            (kind === 'court' && m.resource !== 'pearl') ||
            (kind === 'train' && m.resource !== 'iron')
          )
            continue
        }
        const path = pos.path.concat(m.id)
        if (m.id === 'end') {
          ranked.push({ path, x: value(z, who) + (level === 1 ? Math.random() * 3 : 0) })
          continue
        }
        const n = simulate(z, m)
        const key = JSON.stringify([actor(n), n.spots, n.actions, n.left, n.queue, n.phase])
        if (seen.has(key)) continue
        seen.add(key)
        let x = estimate(n, who)
        if (level === 1) x += Math.random() * 1.65
        next.push({ s: n, path, x })
      }
    }
    next.sort((a, b) => b.x - a.x)
    beam = next.slice(0, width)
  }
  ranked.sort((a, b) => b.x - a.x || a.path.length - b.path.length)
  if (ranked.length) return ranked[0].path
  const fallback = ordinary.find((m) => m.id.startsWith('well:')) || back || ordinary[0]
  return fallback ? [fallback.id] : []
}
