import {
  actor,
  branch,
  choices,
  result,
  score,
  publicState,
  revealsNewInformation,
  remaining,
  unflipped,
  resources,
  db,
  phase,
  top,
  sides,
  menu,
} from './engine.js'
import { policyLogit } from './policy.js'

// The fixed opponent in docs/policy-training.md. Keep the benchmark API's
// defaults separate from the three levels offered at the game table.
export const gameDifficulties = {
  1: { label: '初级' },
  2: { label: '中级' },
  3: { label: '高级', search: { version: 6, timeMs: 1000, reviewRounds: 'timed', policy: true } },
}

// Widen the shortlist with four turns left. Once a normal search can
// reach the final score, spend more visits on the opponent's replies.
const closingTurn = 20
const horizon = 3
const terminalTurn = 24 - horizon
const expertWidth = turn => turn >= closingTurn ? 200 : 128

// Each step includes its predecessors. Benchmarks default to V3.
export const searchVersions = {
  3: 'V3 · 原版',
  4: 'v0.4 · 行动渐进加宽',
  5: 'v0.5 · 补牌渐进加宽',
  6: 'v0.6 · 动态深度',
  7: 'v0.7 · 双方分差回传',
}

export const reviewVariants = {
  refine: 'v0.9 · 确定局面加深',
  paired: 'v0.10 · 配对标准误',
  puct: 'v0.11 · 排名 PUCT',
}

function actionCount(visits) {
  return 2 + Math.floor(1.5 * Math.sqrt(visits))
}

// A single prior for recurring income, shared across all cards.
const incomeRates = { coin: 0.2, seal: 0.48, food: 0.32, iron: 0.56, pearl: 0.25, points: 0.58 }
const lampRates = Object.fromEntries(
  Object.values(db).filter((c) => c.income).map(({ id, income }) => [
    id,
    Object.entries(income).reduce((sum, [key, n]) => sum + n * (incomeRates[key] ?? 0.38), 0),
  ]),
)

// Evaluate the player who is taking this turn, before passing control.
export function value(s, who = s.p) {
  const p = s.ps[who],
    v = score(p),
    future = Math.floor((23 - s.turn) / 2)
  // Fractions preserve the engine's tie-break order without outweighing a point.
  const exact = v.total + (8 - remaining(p)) * 0.01 + p.step * 0.001
  if (!future) return exact

  // Shared multipliers compete for space. Use the same bounded estimate for
  // both, and prefer the investment where we have a relative head start.
  const other = score(s.ps[1 - who])
  const balance = v.white - v.basic
  const lead = Math.max(-3, Math.min(3, balance - (other.white - other.basic)))
  const growth = (mine, theirs) => Math.max(0, 2.75 - 0.35 * mine - 0.85 * theirs)
  const swords = growth(v.basic, other.basic)
  const helmets = swords + 1.35
  const blue = growth(v.white, other.white)
  // Smooth the gaps between promotions without counting a multiplier twice.
  const flags = Math.max(0, 1.7 + 0.15 * p.step - v.flagRate)

  // Estimate only the upside over score(). Apply the same marginal rates
  // to icons already in play and to cards waiting for an upgrade.
  let potential = 3.5 * v.basic + 3.9 * v.white + 2.5 * p.step + 1.8 * v.elite
  potential += 4 * Math.min(2, v.basic) + 1.28 * balance * lead
  potential += v.katana * swords + v.kabuto * helmets + v.blue * blue + v.flag * flags
  const cash = p.coin + p.seal
  potential -= (v.parts[5] + v.parts[6]) * 0.8
  potential += Math.min(3, cash) * 1.2 + Math.max(0, cash - 3) * 0.4 + Math.min(2, p.seal) * 0.2
  for (const key of resources)
    potential += p[key] * 0.5 + Math.min(3, p[key]) * 0.45 + (p[key] >= 2 ? 0.5 : 0)

  // One upgrade action can flip two cards. Discount a backlog that would
  // need several more actions, especially on the way back.
  const upgrades = unflipped(p).map((id) => {
    const a = db[id].upgraded
    return (
      (a.flag || 0) * (v.flagRate + flags) +
      (a.kabuto || 0) * (v.helmetRate + helmets) +
      (a.katana || 0) * (v.basic + swords) +
      (a.blue || 0) * (v.white + blue)
    )
  })
  upgrades.sort((a, b) => b - a)
  for (let i = 0; i < upgrades.length; i++)
    potential += (0.25 + upgrades[i] * 0.8) * (i < 2 ? 1 : i < 4 ? 0.65 : 0.15)

  // A swap can still secure an upgrade even with just one turn left.
  const swap = Math.min(1, p.swap) * 1.8 + p.swap * 0.3
  const k = Math.min(1, future / 3)
  potential += Math.min(2, p.iron) * 0.36 + Math.min(2, p.food) * 0.1 + Math.min(2, p.seal) * 0.33
  let x = exact + k * potential + swap * (1 - 0.55 * Math.min(1, future / 10))
  for (const id of p.lamps) {
    const c = db[id].color
    const accessible = s.spots.reduce(
      (n, q, i) => n + (top(s, i) === c && (s.turn < 12 ? q.length < 3 : q.length > 0) ? 1 : 0),
      0,
    )
    const matching = p.lamps.filter((q) => db[q].color === c).length - 1
    x += future * (lampRates[id] + 0.125 * Math.min(2, matching)) + k * (0.23 * accessible + 0.18)
  }
  return x
}

// Compare unfinished lines by the work still pending. Avoid preferring
// particular tiles or card families before resolving their rewards.
function estimate(s) {
  const kind = phase(s)
  let x = value(s) + s.left.length * 3 + s.queue.length * 1.8
  if (kind === 'move') x += 7
  if (kind === 'pay' || kind === 'scroll') x += 1.4
  if (kind === 'up') x += 1.8 * (Math.min(menu(s).n, unflipped(actor(s)).length) - 1)
  return x
}

// Only exchange toward a legal but unaffordable payment. A full training
// yard, for example, cannot be opened by converting more seals to iron.
function usefulExchange(p, key, blocked) {
  return blocked.some(({ cost }) => {
    const need = cost.any ? cost.any - p.food - p.iron - p.pearl : (cost[key] || 0) - p[key]
    const seals = p.seal - need * 2
    return (
      need > 0 &&
      seals >= (cost.seal || 0) &&
      p.coin >= (cost.coin || 0) &&
      seals + p.coin >= (cost.mixed || 0)
    )
  })
}

// On the last personal turn, spend leftover seals only when crossing a
// resource scoring threshold is worth more than retaining the currency.
function cashOut(s, path) {
  if (s.turn < 22 || actor(s).seal < 2) return { s, path }
  const p = actor(s)
  const costs = resources.map((key) => ({ key, n: (p[key] < 3 ? 3 : 7) - p[key] }))
  costs.sort((a, b) => a.n - b.n)
  let best = { s, path }
  for (const { key, n } of costs) {
    if (!n || actor(s).seal < 2 * n) continue
    for (let i = 0; i < n; i++) {
      const move = choices(s).find((m) => m.id === 'exchange:' + key)
      s = branch(s, move)
      path = path.concat(move.id)
    }
    if (value(s) > value(best.s)) best = { s, path }
  }
  return best
}

// Match cpp/search.cpp: keep two choices by evaluation, then take one
// unused choice by cumulative log probability. Sort ties in generation order.
function policyOrder(generated, ranked) {
  const prior = generated.sort((a, b) => b.logPrior - a.logPrior)
  const mixed = new Set()
  let h = 0, p = 0
  while (mixed.size < prior.length) {
    if (mixed.size % 3 === 2) mixed.add(prior[p++])
    else mixed.add(ranked[h++])
  }
  return [...mixed]
}

// Shortlist complete turns, not individual clicks. Score finished paths
// immediately so a longer, still unresolved reward cannot crowd them out.
export function turnPlans(s, width, limit, { easy = false, swaps = true, widen = false, policy = false, stats } = {}) {
  const ranked = []
  function finish(z, path, logPrior = 0) {
    const end = easy ? { s: z, path } : cashOut(z, path)
    ranked.push({ ...end, logPrior, x: value(end.s) + (easy ? Math.random() * 3 : 0) })
  }
  let beam = [{ s, path: [], logPrior: 0 }]
  if (phase(s) === 'finish') finish(s, [])
  for (let depth = 0; depth < 25 && beam.length; depth++) {
    const next = [],
      seen = new Set()
    let expanded = 0
    for (const pos of beam) {
      const z = pos.s,
        kind = phase(z)
      if (kind === 'finish') continue
      const exchanges = !easy && actor(z).seal >= 2 && ['garden', 'train', 'court', 'trade', 'scroll'].includes(kind)
      const blocked = exchanges ? [] : undefined
      // Limit swaps to tiles adjacent to the intended placement or collection.
      const swap = pos.swap
      const ms = choices(z, { swaps, exchanges, blocked }).filter((m) => {
        if (m.id === 'back') return false
        if (swap && !sides[m.i].some((ref) => ref === 'a' + swap.a || ref === 'a' + swap.b)) return false
        return !m.id.startsWith('exchange:') || usefulExchange(actor(z), m.resource, blocked)
      })
      const infer = policy && ms.length > 1
      const startNext = next.length, startRank = ranked.length
      let logZ = -Infinity
      for (const m of ms) {
        const path = pos.path.concat(m.id)
        const n = branch(z, m)
        let logPrior = pos.logPrior
        if (infer) {
          const logit = policyLogit(z, m, n)
          logPrior += logit
          logZ = Math.max(logit, logZ) + Math.log1p(Math.exp(-Math.abs(logit - logZ)))
          if (stats) stats.policyCalls++
        }
        if (phase(n) === 'finish') {
          finish(n, path, logPrior)
          continue
        }
        const key = JSON.stringify([actor(n), n.spots, n.actions, n.left, n.queue])
        if (seen.has(key)) continue
        seen.add(key)
        next.push({ s: n, path, logPrior, swap: phase(n) === 'move' ? m : null, x: estimate(n) + (easy ? Math.random() * 1.65 : 0) })
      }
      // Normalize across all legal siblings, including transpositions.
      if (infer) {
        for (let j = startNext; j < next.length; j++) next[j].logPrior -= logZ
        for (let j = startRank; j < ranked.length; j++) ranked[j].logPrior -= logZ
      }
      // An unaffordable tile with only a back button must not use a beam slot.
      if (ms.length && ++expanded >= width) break
    }
    const generationOrder = policy && next.length > width ? next.slice() : null
    next.sort((a, b) => b.x - a.x)
    beam = generationOrder ? policyOrder(generationOrder, next) : next
  }

  const generationOrder = policy && ranked.length > limit ? ranked.slice() : null
  ranked.sort((a, b) => b.x - a.x || a.path.length - b.path.length)
  // Keep the highest-ranked lines, then introduce distinct destinations
  // before their variations. The endgame already prioritizes coverage in V3.
  if ((widen || s.turn >= terminalTurn) && phase(s) === 'move' && limit > 1) {
    const spots = new Set()
    const keep = s.turn >= terminalTurn ? 0 : 2
    const first = ranked.filter(({ s: z }, i) => {
      if (spots.has(z.spot)) return false
      spots.add(z.spot)
      return i >= keep
    })
    ranked.splice(keep, 0, ...first)
  }
  const selected = [],
    seen = new Set()
  for (const item of generationOrder ? policyOrder(generationOrder, ranked) : ranked) {
    const z = item.s,
      p = actor(z)
    // Avoid filling the shortlist with payment permutations of one move.
    const key = JSON.stringify([z.spots, z.actions, p.cards, p.up, p.training, p.garden, p.path, p.step, p.goods, p.lamps])
    if (seen.has(key)) continue
    seen.add(key)
    selected.push({ ...item, path: item.path.concat('end') })
    if (selected.length === limit) break
  }
  return selected
}

// Sample only newly exposed slots. All inputs have already passed through
// publicState, and cards on either player's board cannot be drawn again.
function sampleReveals(s, random) {
  const hidden = [...s.decks, ...s.goods].some((pile) => pile[0] === null) || s.lamps.includes(null)
  if (!hidden) return false
  const owned = s.ps.flatMap((p) => [...p.cards, ...p.lamps, ...p.goods])
  const seen = new Set([...owned, ...s.lamps, ...s.decks.flat(), ...s.goods.flat()])
  const promo = s.goods.flat().length + s.ps[0].goods.length + s.ps[1].goods.length === 8
  const pool = Object.values(db).filter((c) => !seen.has(c.id) && (promo || c.edition !== 'promo1'))
  function draw(kind) {
    const cards = pool.filter((c) => (kind === 'deck' ? c.price : c.kind === kind) && !seen.has(c.id))
    const id = cards[Math.floor(random() * cards.length)]?.id
    if (id) seen.add(id)
    return id || null
  }
  for (const pile of s.decks) if (pile[0] === null) pile[0] = draw('deck')
  for (let i = 0; i < 2; i++)
    if (s.goods[i][0] === null) s.goods[i][0] = draw(i ? 'luxury' : 'common')
  s.lamps = s.lamps.map((id) => id || draw('lantern'))
  return true
}

function passTurn(z) {
  return branch(z, choices(z, { exchanges: false })[0])
}

// At setup the second player picks first. Compare the worst reply to each
// offer, looking one move ahead per seat using only the visible cards.
function openingValue(s, who) {
  if (s.phase === 'start') return Math.min(...choices(s).map((m) => openingValue(branch(s, m), who)))
  const first = turnPlans(s, 32, 1)[0]
  const base = value(s)
  const opening = base + (first.x - base) * 0.55
  if (s.p === who) return opening
  const next = passTurn(first.s)
  const reply = turnPlans(next, 32, 1)[0]
  const start = value(next)
  return 0.4 * (reply.x - start) + start - 0.24 * opening
}

function randomStream(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

// Compare paired differences: a draw that helps both moves equally adds no
// uncertainty to their ranking. The incumbent gets the same head start as
// in the final choice. Two standard errors are a scheduling heuristic only.
function closeReview(scores, squares, n, prior) {
  if (n < 2) return false
  const adjusted = scores.slice()
  adjusted[0] += prior * Math.sqrt(n)
  const best = adjusted.indexOf(Math.max(...adjusted))
  return adjusted.some((sum, i) => {
    if (i === best) return false
    const sumSq = squares[Math.max(i, best)][Math.min(i, best)]
    const variance = (sumSq - (scores[best] - scores[i]) ** 2 / n) / (n - 1)
    return variance > 1e-10 && adjusted[best] - sum <= 2 * Math.sqrt(n * variance)
  })
}

// The live player replans after a reveal unless only "end" remains.
// On a public board the new face is masked, so detect the draw by pile size.
export function reviewPrefix(s, path) {
  const drawn = (before, after) => after.some((pile, j) => pile.length && pile.length < before[j].length)
  for (let i = 0; i + 2 < path.length; i++) {
    const next = branch(s, choices(s).find(m => m.id === path[i]))
    if (next.supply.length < s.supply.length || drawn(s.decks, next.decks) || drawn(s.goods, next.goods))
      return path.slice(0, i + 1).join(' ')
    s = next
  }
  return path.join(' ')
}

// Retain the incumbent and one representative per executable prefix.
// Fill any remaining slots from the original shortlist, keeping rank order.
function distinctCandidates(s, moves, stats) {
  const selected = new Set(), seen = new Set()
  const limit = Math.min(3, moves.length)
  for (const [i, move] of moves.entries()) {
    if (i >= limit && (!move.visits || selected.size === limit)) break
    const key = reviewPrefix(s, move.plan.path)
    if (!seen.has(key)) selected.add(i)
    seen.add(key)
    if (stats && i === limit - 1) stats.originalPrefixes = seen.size
  }
  if (stats) stats.reviewPrefixes = seen.size
  for (let i = 0; selected.size < limit; i++) selected.add(i)
  const ranks = [...selected].sort((a, b) => a - b)
  if (stats) stats.reviewRanks = ranks
  return ranks.map(i => moves[i])
}

// Draw one stream of public reveals per turn and use it for all candidates.
// A round counts only when every candidate reaches the actual final score.
function reviewCandidates(s, options, seed, deadline, stats, rounds, wideReplies, winRate, reviewVariant) {
  const scores = options.map(() => 0)
  // Convert the incumbent's head start using the RMS ratios of paired
  // differences on the development set (36.23 for sigmoid, 22.98 for wins).
  const smooth = winRate === 'sigmoid'
  const prior = (23 - s.turn) / (smooth ? 36 : winRate ? 23 : 1)
  const random = randomStream(seed)
  // A repeated deterministic prefix is identical across samples. Never
  // reuse a position after drawing a card, or across planning calls.
  const cache = wideReplies || reviewVariant === 'refine' ? new WeakMap() : null
  const adaptive = wideReplies === 'adaptive'
  const paired = reviewVariant === 'paired'
  const squares = adaptive || paired ? scores.map((_, i) => Array(i).fill(0)) : null
  let refine = false, fixed = false
  let completed = 0, turns = 0, wide = 0, hits = 0, wideRounds = 0
  while (completed < rounds) {
    const depth = refine ? 23 : adaptive ? (closeReview(scores, squares, completed, prior) ? 2 : 0) : wideReplies
    const draws = []
    const batch = []
    for (const move of options) {
      let z = move.plan.s
      while (z.turn < 23) {
        if (deadline !== undefined && performance.now() >= deadline) break
        const near = z.turn - s.turn < depth
        const cached = near && cache.get(z)
        if (cached) {
          z = cached
          hits++
          turns++
          continue
        }
        const next = passTurn(z)
        const shared = draws[next.turn] ??= []
        let i = 0
        const sampled = sampleReveals(next, () => (shared[i++] ??= random()))
        // Use the live player's beam for nearby decisions on either seat.
        // Distant decisions only need the fast rollout policy.
        const reply = turnPlans(next, near ? expertWidth(next.turn) : 12, 1)[0]
        if (!reply) break
        if (near) wide++
        if (near && !sampled && next.turn < 23) cache.set(z, reply.s)
        z = reply.s
        turns++
      }
      if (z.turn !== 23) break
      if (winRate === true) {
        const { winner } = result(z)
        batch.push(winner < 0 ? 0.5 : Number(winner === s.p))
      } else {
        const margin = value(z, s.p) - value(z, 1 - s.p)
        batch.push(smooth ? 1 / (1 + Math.exp(-margin / 5)) : margin)
      }
    }
    if (batch.length < options.length) break
    stats?.onRound?.(batch)
    // Commit a stronger policy only after all candidates have finished.
    // An interrupted first wide batch leaves the cheap result intact.
    if (refine && !wideRounds) {
      scores.fill(0)
      completed = 0
    }
    for (let i = 0; i < scores.length; i++) {
      scores[i] += batch[i]
      if (squares) for (let j = 0; j < i; j++) squares[i][j] += (batch[i] - batch[j]) ** 2
    }
    if (depth) wideRounds++
    completed++
    if (reviewVariant === 'refine' && !draws.some(row => row.length)) {
      if (refine) {
        fixed = true
        break
      }
      refine = true
    }
  }
  // Keep the tree choice unless the mean lead beats prior / sqrt(N).
  // This is a conservative heuristic, not a statistical confidence bound.
  const best = scores.indexOf(Math.max(...scores))
  const lead = scores[best] - scores[0]
  let threshold = prior * Math.sqrt(completed)
  if (paired && best && completed >= 3) {
    const variance = (squares[best][0] - lead ** 2 / completed) / (completed - 1)
    // One standard error in sum units. Fall back on scant or constant data.
    if (variance > 1e-10) threshold = Math.sqrt(variance * completed)
  }
  const change = lead > threshold
  if (stats && reviewVariant === 'refine') Object.assign(stats, { refine, fixed })
  if (stats && paired) stats.marginChange = lead > prior * Math.sqrt(completed)
  if (stats) Object.assign(stats, { completed, turns, changed: change, wide, hits, wideRounds })
  if (stats?.reviewRanks) stats.selectedRank = stats.reviewRanks[change ? best : 0]
  return options[change ? best : 0].plan.path
}

// UCT operates on complete turns. A move may expose several unknown cards,
// so keep a small set of sampled public positions under that move.
function searchTurns(s, turns, { simulations, deadline, stats, version, reviewRounds, wideReplies, winRate, distinctReview, reviewVariant }) {
  // Local, repeatable simulations keep H and the computer in agreement.
  const seed = s.actions.reduce((x, id) => x * 7 + Number(id.slice(1)), s.turn + 1)
  const random = randomStream(seed)
  const endgame = s.turn >= terminalTurn
  const replyWidth = s.turn >= closingTurn ? 38 : 16
  const widen = version >= 4
  let nodes = 0, maxOutcomes = 0, maxDepth = 0
  function node(z, plans) {
    nodes++
    maxDepth = Math.max(maxDepth, z.turn - s.turn + 1)
    return {
      s: z,
      base: version === 7 ? 0 : value(z),
      visits: 0,
      plans,
      moves: [],
    }
  }
  function expand(n) {
    const count = widen ? Math.min(actionCount(n.visits), n.plans.length) : n.plans.length
    while (n.moves.length < count) {
      n.moves.push({ plan: n.plans[n.moves.length], visits: 0, sum: 0, outcomes: [] })
    }
  }
  function successor(move) {
    const samples = move.outcomes
    // v0.5 opens another chance outcome at 1, 4, 9, ... edge visits.
    if (!samples.length || (move.chance && (version >= 5 ? samples.length ** 2 <= move.visits : samples.length < 2))) {
      const next = passTurn(move.plan.s)
      // Share quantiles across sibling plans. Give each pair of new samples
      // a separate block of 24 turns without changing V3's first two draws.
      const index = next.turn * 2 + samples.length % 2 + 48 * Math.floor(samples.length / 2)
      const sample = seed + Math.imul(index, 0x9e3779b1)
      move.chance = sampleReveals(next, randomStream(sample))
      const last = next.turn === 23
      const limit = last ? 1 : widen ? Math.min(replyWidth, actionCount(simulations)) : 3
      const plans = turnPlans(next, last ? 52 : replyWidth, limit, { swaps: widen || next.turn >= closingTurn, widen })
      const child = node(next, plans)
      samples.push(child)
      maxOutcomes = Math.max(maxOutcomes, samples.length)
      return child
    }
    return samples[move.visits % samples.length]
  }
  function select(n) {
    if (reviewVariant === 'puct') {
      // A rank prior needs no additional evaluation or trained policy.
      const parent = n.moves.reduce((sum, m) => sum + m.sum, 0) / Math.max(1, n.visits)
      const norm = n.moves.reduce((sum, _, i) => sum + 1 / (i + 1), 0)
      const bonus = 2.5 * Math.sqrt(Math.max(1, n.visits)) / norm
      let best = -Infinity, choice
      for (const [i, m] of n.moves.entries()) {
        const q = m.visits ? m.sum / m.visits : parent - 0.5
        const u = q + bonus / ((i + 1) * (1 + m.visits))
        if (u > best) { best = u; choice = m }
      }
      return choice
    }
    const unvisited = n.moves.find((m) => m.visits === 0)
    if (unvisited) return unvisited
    const bonus = 2.5 * Math.sqrt(Math.log(n.visits))
    const uct = (m) => m.sum / m.visits + bonus / Math.sqrt(m.visits)
    return n.moves.reduce((best, m) => (uct(m) > uct(best) ? m : best))
  }
  function visit(n, depth, rollout = false) {
    // After expanding one edge, simulate the rest with a mostly greedy policy.
    expand(n)
    if (!n.moves.length) return [0, 0]
    const move = rollout ? n.moves[random() < 0.8 ? 0 : Math.floor(random() * n.moves.length)] : select(n)
    const who = n.s.p, other = 1 - who
    // Back up a pair, indexed by seat, so consecutive moves by one player
    // and the trade-off between own points and denial need no sign flips.
    // v0.6 extends a revisited frontier by another pair of turns. A rollout
    // cannot extend itself. Stop at the actual game boundary in all versions.
    const extend = version >= 6 && depth === 1 && !rollout && n.visits > 0
    const descend = (depth > 1 || extend) && n.s.turn < 23
    const gains = descend ? visit(successor(move), extend ? 2 : depth - 1, rollout || move.visits === 0) : [0, 0]
    let reward
    if (version === 7) {
      // Evaluate both seats on the same leaf exactly once. The active seat
      // selects its own differential even when it gets two turns in a row.
      if (!descend) {
        gains[who] = move.plan.x
        gains[other] = value(move.plan.s, other)
      }
      reward = gains[who] - gains[other]
    } else if (endgame) {
      // Terminal scores already include the entire path and tie-breaks.
      if (n.s.turn === 23) {
        gains[who] = move.plan.x
        gains[other] = value(move.plan.s, other)
      }
      const outcome = Math.sign(gains[who] - gains[other])
      reward = gains[who] - 0.55 * gains[other] + 9 * outcome
    } else {
      if (n === root) {
        gains[0] *= 0.12
        gains[1] *= 0.12
      }
      gains[who] += move.plan.x - n.base
      reward = gains[who] - 0.5 * gains[other]
    }
    if (!rollout) {
      n.visits++
      move.visits++
      move.sum += reward
    }
    return gains
  }

  const root = node(s, turns)
  expand(root)
  const depth = Math.min(horizon, 24 - s.turn)
  for (let i = 0; i < simulations; i++) {
    if (deadline !== undefined && performance.now() >= deadline) break
    visit(root, depth)
  }
  if (stats) Object.assign(stats, { visits: root.visits, nodes, rootMoves: root.moves.length, maxOutcomes, maxDepth })
  root.moves.sort((a, b) => b.visits - a.visits || b.sum - a.sum)
  if (stats && reviewVariant === 'puct') stats.rootVisits = root.moves.map(m => m.visits)
  stats?.onCandidates?.(root.moves.slice(0, 3).map(m => m.plan.path))
  if (reviewRounds) {
    const options = distinctReview ? distinctCandidates(s, root.moves, stats) : root.moves.slice(0, 3)
    return reviewCandidates(s, options, seed, deadline, stats, reviewRounds, wideReplies, winRate, reviewVariant)
  }
  return root.moves[0].plan.path
}

// A replacement card is public now. Reconsider the rest of a cached turn
// even if the previous sequence of choices is still legal.
export const revealed = revealsNewInformation

export function plan(state, level = 2, { timeMs, simulations, stats, version = 3, reviewRounds = 0, wideReplies = 0, winRate = false, distinctReview = false, reviewVariant, policy = false } = {}) {
  if (!Number.isInteger(version) || !searchVersions[version]) throw RangeError('未知的搜索版本')
  if (simulations !== undefined && (!Number.isSafeInteger(simulations) || simulations < 0))
    throw RangeError('模拟次数必须为非负整数')
  if (timeMs !== undefined && (!Number.isFinite(timeMs) || timeMs <= 0)) throw RangeError('搜索时间必须为正数')
  if (reviewRounds === 'timed' && timeMs !== undefined) reviewRounds = Infinity
  else if (!Number.isSafeInteger(reviewRounds) || reviewRounds < 0)
    throw RangeError('复核轮数必须为非负整数，或在给定时限时使用 timed')
  if (reviewRounds && (version !== 6 || level !== 3 || simulations !== undefined))
    throw RangeError('终局复核仅适用于默认模拟次数的 v0.6 高手')
  if (policy && (level !== 3 || version !== 6 || simulations !== undefined || (timeMs && !reviewRounds) ||
      wideReplies || winRate || distinctReview || reviewVariant))
    throw RangeError('固定策略网络只用于 v0.6 原版搜索和分差复核')
  if (typeof distinctReview !== 'boolean' || (distinctReview && !reviewRounds))
    throw RangeError('候选去重仅适用于终局复核，须用布尔值')
  if (reviewVariant !== undefined && (typeof reviewVariant !== 'string' || !Object.hasOwn(reviewVariants, reviewVariant) ||
      !reviewRounds || wideReplies || winRate || distinctReview))
    throw RangeError('复核实验须单独选择 refine、paired 或 puct，沿用原版分差复核')
  if ((typeof winRate !== 'boolean' && winRate !== 'sigmoid') || (winRate && !reviewRounds))
    throw RangeError('胜率目标仅适用于终局复核，须用布尔值或 sigmoid')
  if ((wideReplies !== 'adaptive' && !(Number.isSafeInteger(wideReplies) && wideReplies >= 0 && wideReplies <= 23)) ||
      (wideReplies && !reviewRounds))
    throw RangeError('加宽手数须为 0 至 23 的整数或 adaptive，仅适用于终局复核')
  const deadline = timeMs === undefined ? undefined : performance.now() + timeMs
  simulations ??= reviewRounds || deadline === undefined ? (state.turn >= terminalTurn ? 40 : 13) : Infinity
  if (stats) Object.assign(stats, {
    visits: 0, nodes: 0, rootMoves: 0, maxOutcomes: 0, maxDepth: 0, policyCalls: 0,
    completed: 0, turns: 0, changed: false, wide: 0, hits: 0, wideRounds: 0,
    originalPrefixes: 0, reviewPrefixes: 0, reviewRanks: undefined, selectedRank: undefined,
    refine: undefined, fixed: undefined, marginChange: undefined, rootVisits: undefined,
  })
  const s = publicState(state)
  if (phase(s) === 'done') return []
  const ordinary = choices(s, { exchanges: false, swaps: false })
  if (phase(s) === 'start') {
    const sorted = ordinary.map((m) => {
      const next = branch(s, m)
      return [m.id, level === 3 ? openingValue(next, s.p) : value(next, s.p)]
    }).sort((a, b) => b[1] - a[1])
    return [sorted[level === 1 ? sorted.length - 1 : 0][0]]
  }
  const search = level === 3 && simulations > 0 && s.turn < 23
  const closing = s.turn >= closingTurn
  const width = [0, 5, 18, expertWidth(s.turn)][level] || 18
  const widen = search && version >= 4
  const limit = widen ? Math.min(width, actionCount(simulations)) : search ? (closing ? 9 : 6) : 1
  const turns = turnPlans(s, width, limit, {
    easy: level === 1, swaps: level !== 1, widen, policy: policy && s.turn < terminalTurn, stats,
  })
  if (search && turns.length > 1)
    return searchTurns(s, turns, { simulations, deadline, stats, version, reviewRounds, wideReplies, winRate, distinctReview, reviewVariant })
  if (turns.length) return turns[0].path
  const fallback = ordinary.find((m) => m.id.startsWith('well:')) || ordinary.find((m) => m.id === 'back') || ordinary[0]
  return fallback ? [fallback.id] : []
}
