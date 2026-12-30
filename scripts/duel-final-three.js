import { branch, choices, result, score } from '../web/engine.js'

// Keep only the actions a player can commit to before seeing a new face.
// On a complete line the beam's state already includes all but "end".
function prefixState(s, path, reviewPrefix, finished) {
  const ids = reviewPrefix(s, path).split(' ')
  if (finished && ids.at(-1) === 'end') return branch(finished, choices(finished, { exchanges: false })[0])
  return ids.reduce((z, id) => branch(z, choices(z).find(m => m.id === id)), s)
}

const worse = (a, b) => a.points < b.points || (a.points === b.points && a.margin < b.margin)
const worst = rows => rows.reduce((i, r, j) => worse(r, rows[i]) ? j : i, 0)

// Experimental turn 22 review. The opponent sees our reveals, but must
// choose a response before knowing what that response will uncover.
export function reviewFinalThree({
  s, options, seed, deadline, stats, rounds, sampleReveals, randomStream, turnPlans, reviewPrefix, plan,
}) {
  const random = randomStream(seed)
  const expired = () => deadline !== undefined && performance.now() >= deadline
  const menus = new Map(), continuations = new Map()
  const roots = options.map(({ plan: p }) => ({
    state: prefixState(s, p.path, reviewPrefix, p.s), points: 0, margin: 0,
  }))
  let completed = 0, turns = 0, fixed = false, cacheHits = 0

  function responses(board) {
    const key = JSON.stringify(board)
    if (menus.has(key)) {
      cacheHits++
      return menus.get(key)
    }
    const left = deadline === undefined ? undefined : deadline - performance.now()
    if (left !== undefined && left <= 0) return
    // Use the same fixed tree as the live penultimate player. Never run
    // a nested timed review or count those visits as root visits.
    let candidates
    const best = plan(board, 3, {
      version: 6, simulations: 40, timeMs: left,
      stats: { onCandidates: paths => { candidates = paths } },
    })
    if (expired()) return
    const seen = new Set(), replies = []
    function add(path) {
      const state = prefixState(board, path, reviewPrefix)
      // Upgrading the same two cards in reverse order has the same effect.
      const id = JSON.stringify({ ...state, ps: state.ps.map(p => ({ ...p, up: [...p.up].sort() })) })
      if (seen.has(id)) return
      seen.add(id)
      replies.push({ state, path, points: 0, margin: 0 })
    }
    for (const path of candidates || [best]) add(path)
    // The tree's first three lines can all be the same executable choice.
    if (replies.length === 1 && candidates && !expired()) {
      for (const p of turnPlans(board, 200, 11, { widen: true })) {
        add(p.path)
        if (replies.length === 3 || expired()) break
      }
    }
    if (menus.size < 1024) menus.set(key, replies)
    return replies
  }

  // A partial prefix resumes on the newly sampled public board. Cache
  // decisions on visible information only, never the sampled next reveal.
  function finish(state, turn, draws, observation) {
    let z = { ...state }, i = 0
    const draw = () => {
      if (observation) observation.random = true
      return draws[i++] ??= random()
    }
    for (;;) {
      if (expired()) return
      if (z.turn < 24) sampleReveals(z, draw)
      if (z.turn !== turn) return z
      const key = JSON.stringify(z)
      let next = continuations.get(key)
      if (next) cacheHits++
      else {
        const p = turnPlans(z, 200, 1)[0]
        if (!p || expired()) return
        next = prefixState(z, p.path, reviewPrefix, p.s)
        if (continuations.size < 1024) continuations.set(key, next)
      }
      z = { ...next }
    }
  }

  while (completed < rounds && !expired()) {
    const first = [], second = [], last = [], batch = []
    for (const root of roots) {
      const board = finish(root.state, 21, first)
      if (!board) break
      const replies = responses(board)
      if (!replies?.length) break
      const predicted = worst(replies)
      const outcomes = [], observation = { random: false }
      for (const reply of replies) {
        const next = finish(reply.state, 22, second, observation)
        if (!next) break
        turns++
        const end = finish(next, 23, last, observation)
        if (!end) break
        turns++
        const { winner, by } = result(end)
        outcomes.push({
          points: winner < 0 ? 0.5 : Number(winner === s.p),
          margin: score(end.ps[s.p]).total - score(end.ps[1 - s.p]).total,
          by,
        })
      }
      if (outcomes.length !== replies.length) break
      // Deterministic results can be compared immediately. Otherwise use
      // only earlier complete batches to choose, defaulting to tree order.
      const index = observation.random ? predicted : worst(outcomes)
      batch.push({ replies, outcomes, index })
    }
    if (batch.length !== roots.length || expired()) break
    const updated = new Set()
    for (const [i, { replies, outcomes, index }] of batch.entries()) {
      if (!updated.has(replies)) {
        for (const [j, row] of outcomes.entries()) {
          replies[j].points += row.points
          replies[j].margin += row.margin
        }
        updated.add(replies)
      }
      const root = roots[i], row = outcomes[index]
      root.points += row.points
      root.margin += row.margin
      root.reply = replies[index].path
      root.replyCount = replies.length
      root.by = row.by
    }
    completed++
    stats?.onRound?.(batch.map(({ outcomes, index }) => outcomes[index].margin))
    if (!first.length && !second.length && !last.length) {
      fixed = true
      break
    }
  }
  const best = roots.reduce((i, row, j) => worse(roots[i], row) ? j : i, 0)
  if (stats) Object.assign(stats, {
    completed, turns, changed: best !== 0, fixed, cacheHits,
    finalThree: roots.map(({ points, margin, reply, replyCount, by }) => ({
      winRate: completed ? points / completed : null,
      meanMargin: completed ? margin / completed : null,
      reply, replyCount, by,
    })),
  })
  return options[best].plan.path
}
