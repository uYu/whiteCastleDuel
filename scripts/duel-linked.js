import { branch, choices, db, publicState, remaining, score } from '../web/engine.js'

// The three influence piles come from a single shuffled pack. Deal it
// once per batch, so even lines visiting the piles in a different order
// see the same cards at the same depths. Only the simulator gets a deal.
function dealer(s, random) {
  const owned = s.ps.flatMap(p => [...p.cards, ...p.lamps, ...p.goods])
  const seen = new Set([...owned, ...s.decks.flat(), ...s.goods.flat(), ...s.lamps])
  const promo = s.goods.flat().length + s.ps[0].goods.length + s.ps[1].goods.length === 8
  const packs = { deck: [], lantern: [], common: [], luxury: [] }
  for (const c of Object.values(db)) {
    if (seen.has(c.id) || (!promo && c.edition === 'promo1')) continue
    packs[c.price ? 'deck' : c.kind]?.push(c.id)
  }
  function shuffle(pack) {
    const cards = pack.slice()
    for (let i = cards.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[cards[i], cards[j]] = [cards[j], cards[i]]
    }
    return cards
  }
  return () => {
    const deck = shuffle(packs.deck)
    const fill = (pile, pack) => pile.map(id => id ?? pack.pop())
    return {
      ...s,
      decks: s.decks.map(pile => fill(pile, deck)),
      supply: fill(s.supply, shuffle(packs.lantern)),
      goods: s.goods.map((pile, i) => fill(pile, shuffle(i ? packs.luxury : packs.common))),
    }
  }
}

// Returns are stored in the acting player's perspective, even if the
// player also took the previous turn or is resolving another reward.
function choose(arms) {
  const fresh = arms.find(a => !a.visits)
  if (fresh) return fresh
  const n = arms.reduce((sum, a) => sum + a.visits, 0)
  const scale = 6 * Math.sqrt(Math.log(1 + n))
  const priority = a => a.sum / a.visits + scale / Math.sqrt(a.visits)
  return arms.reduce((best, a) => priority(a) > priority(best) ? a : best)
}

function applyPrefix(world, ids) {
  for (const id of ids) world = branch(world, choices(world).find(m => m.id === id))
  return world
}

export function reviewLinked({
  s, options, seed, deadline, stats, rounds, randomStream, turnPlans, reviewPrefix, reviewCandidates,
}) {
  const now = deadline === undefined ? 0 : performance.now()
  const screenDeadline = deadline === undefined ? undefined : now + (deadline - now) * 0.4
  const expired = () => deadline !== undefined && performance.now() >= deadline
  const totals = options.map(() => 0)
  const screen = {
    onRound(batch) {
      for (let i = 0; i < batch.length; i++) totals[i] += batch[i]
      stats?.onRound?.(batch)
    },
  }
  const path = reviewCandidates(s, options, seed, screenDeadline, screen, Math.floor(rounds * 0.4), 0, false)
  const incumbent = options.findIndex(m => m.plan.path === path)
  const roots = options.map(m => reviewPrefix(s, m.plan.path))
  const deal = dealer(s, randomStream(seed ^ 0x40f71a23))
  const menus = new Map(), tail = new Map()
  let turns = screen.turns, cacheHits = screen.cacheHits
  let batches = 0, seats = [], distinct = 0, revisits = 0
  const sums = options.map(() => 0), squares = options.map(() => 0)

  // A visible board determines the menu. Stop each arm at a reveal,
  // then select the next action from the new observation.
  function menu(view, linked) {
    const cache = linked ? menus : tail
    const key = JSON.stringify(view)
    if (cache.has(key)) {
      cacheHits++
      return cache.get(key)
    }
    const plans = linked ? turnPlans(view, 36, 5, { widen: true }) : turnPlans(view, 12, 1)
    const prefixes = new Set(plans.map(p => reviewPrefix(view, p.path)))
    const arms = [...prefixes].map(p => ({ ids: p.split(' '), visits: 0, sum: 0 }))
    if (cache.size < 1024) cache.set(key, arms)
    return arms
  }

  function simulate(world, prefix) {
    let z = applyPrefix(world, prefix.split(' '))
    const decisions = [], order = [s.p]
    let linked = true
    while (z.phase !== 'done') {
      if (expired()) return
      const turn = z.turn, seat = z.p
      const arms = menu(publicState(z), linked)
      if (!arms.length || expired()) return
      const arm = linked ? choose(arms) : arms[0]
      if (linked) decisions.push({ arm, seat })
      z = applyPrefix(z, arm.ids)
      if (z.turn !== turn && turn > s.turn) {
        turns++
        if (linked) {
          order.push(seat)
          if (seat === s.p) linked = false
        }
      }
    }
    const us = z.ps[s.p], them = z.ps[1 - s.p]
    const margin = score(us).total - score(them).total +
      (remaining(them) - remaining(us)) * 0.01 + (us.step - them.step) * 0.001
    return { decisions, order, margin }
  }

  while (screen.completed + batches < rounds && !expired()) {
    const world = deal(), samples = new Map()
    for (const prefix of roots) {
      if (samples.has(prefix)) continue
      const sample = simulate(world, prefix)
      if (!sample) break
      samples.set(prefix, sample)
    }
    if (expired() || !roots.every(p => samples.has(p))) break
    // Commit learning and paired deltas only after every candidate has
    // played to the real final score on this same deal.
    const batch = roots.map(p => samples.get(p).margin)
    for (const { decisions, order, margin } of samples.values()) {
      seats = order
      for (const { arm, seat } of decisions) {
        if (arm.visits++) revisits++
        else distinct++
        arm.sum += seat === s.p ? margin : -margin
      }
    }
    for (let i = 0; i < batch.length; i++) {
      const delta = batch[i] - batch[incumbent]
      sums[i] += delta
      squares[i] += delta * delta
    }
    batches++
    stats?.onRound?.(batch)
    if (rounds === Infinity && samples.size === 1) break
  }

  // As in whiteCastle's linked review, keep the screening choice unless
  // the paired advantage survives a noise penalty and a bounded prior.
  let best = incumbent, gain = 0
  if (batches >= 3) {
    const weight = Math.min(6, Math.sqrt(screen.completed))
    for (let i = 0; i < roots.length; i++) {
      if (roots[i] === roots[incumbent]) continue
      const variance = Math.max(0, (squares[i] - sums[i] ** 2 / batches) / (batches - 1))
      const prior = (totals[i] - totals[incumbent]) / Math.max(1, screen.completed)
      const adjusted = (sums[i] - Math.sqrt(batches * variance) + weight * prior) / (batches + weight)
      if (adjusted > gain) { best = i; gain = adjusted }
    }
  }
  if (stats) Object.assign(stats, {
    completed: screen.completed + batches, turns, cacheHits, changed: best !== 0,
    linked: { screenRounds: screen.completed, batches, seats, distinct, revisits,
      incumbent, selected: best, changed: best !== incumbent, gain },
  })
  return options[best].plan.path
}
