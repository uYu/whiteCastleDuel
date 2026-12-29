import { actor, colors, db, phase, remaining, score } from './engine.js'
import { policyWeights } from './policy-weights.js'

// These orders are part of the trained model. Keep them in sync with the
// Op, Phase and Player definitions in cpp/game.hpp and cpp/policy.hpp.
const policyOps = [
  'start', 'swap', 'put', 'collect', 'act', 'well', 'exchange', 'discard', 'gain', 'use', 'plant',
  'train', 'climb', 'buy', 'goods', 'light', 'take', 'up', 'skip', 'end', 'pay', 'back',
]
const policyPhases = [
  'start', 'move', 'action', 'finish', 'done', 'scroll', 'pay', 'discard', 'any', 'mixed', 'well',
  'garden', 'train', 'court', 'trade', 'buy', 'free', 'light', 'take', 'combo', 'up', 'lit', 'credit',
]
const policyStock = ['food', 'iron', 'pearl', 'coin', 'seal', 'swap', 'points']
const policyProfile = ['flag', 'flagRate', 'katana', 'kabuto', 'basic', 'elite', 'blue', 'white', 'helmetRate', 'total']
const policyIcons = ['flag', 'katana', 'kabuto', 'blue', 'white', 'endPoints']

export function policyFeatures(z, m, child) {
  const x = Array(133).fill(0)
  x[policyOps.indexOf(m.id.split(':', 1)[0])] = 1
  x[policyOps.length + policyPhases.indexOf(phase(child))] = 1

  // Count pending effects, including both sides of a newly chosen lamp.
  // Each activation tile queues one frame. Upgrading twice is one 'up' with n=2.
  let i = policyOps.length + policyPhases.length
  for (const frame of child.queue) x[i + policyPhases.indexOf(frame.kind)]++
  for (const ref of child.left) {
    const action = ref[0] === 'd' ? 'buy' : db[child.actions[ref[1]]].action
    x[i + policyPhases.indexOf(action === 'up2' ? 'up' : action)]++
  }
  i += policyPhases.length

  const p = actor(z), q = actor(child)
  for (const key of policyStock) x[i++] = p[key]
  for (const key of policyStock) x[i++] = q[key] - p[key]
  for (const color of colors) x[i++] = q.tokens[color]

  const before = score(p), other = score(z.ps[1 - z.p]), after = score(q)
  for (const key of policyProfile) x[i++] = before[key]
  for (const key of policyProfile) x[i++] = other[key]
  for (const key of policyProfile) x[i++] = after[key] - before[key]

  x[i++] = z.turn
  x[i++] = Number(z.turn >= 12)
  x[i++] = p.step
  x[i++] = q.step - p.step
  x[i++] = remaining(q)
  x[i++] = q.cards.length - p.cards.length
  x[i++] = q.up.length - p.up.length
  x[i++] = q.lamps.length - p.lamps.length
  x[i++] = q.goods.length - p.goods.length
  x[i++] = q.garden.length - p.garden.length
  x[i++] = child.left.length
  x[i++] = child.queue.length
  if (q.cards.length > p.cards.length) {
    const upgraded = db[q.cards.at(-1)].upgraded
    for (const key of policyIcons) x[i++] = upgraded[key] ?? 0
  }
  return x
}

// The fixed 32-unit policy uses one row per input, then bias and output.
// Preserve the native summation order for comparisons between sibling moves.
export function policyLogit(z, m, child) {
  const x = policyFeatures(z, m, child)
  const hidden = policyWeights[x.length].slice()
  for (let i = 0; i < x.length; i++) {
    if (!x[i]) continue
    const row = policyWeights[i]
    for (let j = 0; j < 32; j++) hidden[j] += row[j] * x[i]
  }
  const output = policyWeights[x.length + 1]
  let result = 0
  for (let j = 0; j < 32; j++) result += Math.max(0, hidden[j]) * output[j]
  return result
}
