// Reuse the sampled positions, and search the previous principal line first.
// Recompute values at each depth instead of averaging different horizons.
const rank = (a, b) => b.visits - a.visits || b.sum - a.sum
function prepare(node) {
  node.moves.sort(rank)
  node.visits = 0
  for (const edge of node.moves) {
    edge.visits = edge.sum = 0
    for (const child of edge.outcomes) prepare(child)
  }
}

// The remaining time always belongs to the standard paired endgame review.
// A partially explored deeper layer never displaces the last complete one.
export function deepen({ root, visit, depth, simulations, deadline, timeMs, stats, reviewPrefix }) {
  const start = performance.now()
  const timed = deadline !== undefined
  const available = timed ? Math.max(0, deadline - start) : Infinity
  const cap = timed ? start + Math.min(available * .50, timeMs * .45) : Infinity
  const end = 24 - root.s.turn
  let last, previous, stable = 0, switches = 0, total = 0, reason = 'horizon'
  const layers = []
  for (let d = depth, target = simulations; ; d = Math.min(end, d + 2), target += simulations) {
    const begin = performance.now()
    if (last) prepare(root)
    const stop = last ? cap : deadline ?? Infinity
    while (root.visits < target && (!timed || performance.now() < stop)) {
      visit(root, d)
      total++
    }
    if (root.visits < target || (last && timed && performance.now() > stop)) {
      reason = 'cutoff'
      break
    }
    // Save only the root ranking. Descendants remain available for reordering.
    const moves = root.moves.map(({plan, visits, sum}) => ({plan, visits, sum})).sort(rank)
    last = { moves, visits: root.visits }
    const keys = moves.slice(0, 3).map(m => reviewPrefix(root.s, m.plan.path))
    const choice = keys[0], set = [...new Set(keys)].sort().join('|')
    const changed = previous && choice !== previous.choice
    if (changed) switches++
    stable = previous && !changed && set === previous.set ? stable + 1 : 0
    previous = { choice, set }
    const elapsed = performance.now() - begin
    layers.push({ depth:d, visits:root.visits, lead:moves[0].visits - moves[1].visits })
    if (d === end) break
    // A stable, clear leader releases the budget early. If the preferred
    // line changes or two moves are close, allow a larger share for depth.
    const close = layers.at(-1).lead <= Math.max(1, target * .08)
    if (stable >= 2 || (stable && !close)) {
      reason = 'stable'
      break
    }
    if (timed) {
      const soft = start + available * (changed || close ? .45 : .29)
      const nextCost = elapsed * ((target + simulations) / target) * (Math.min(end,d + 2) / d)
      if (performance.now() + nextCost > Math.min(soft, cap)) {
        reason = 'reserve'
        break
      }
    } else if (layers.length >= 4) {
      reason = 'fixed'
      break
    }
  }
  if (stats) stats.iterative = {
    layers, totalVisits:total, switches, reason, treeMs:+(performance.now()-start).toFixed(3),
  }
  return last || root
}
