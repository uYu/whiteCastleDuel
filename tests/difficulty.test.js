import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gameDifficulties, plan } from '../web/bot.js'
import { create } from '../web/engine.js'

test('棋桌只有三档难度，高级使用固定策略和三秒分差复核', () => {
  assert.deepEqual(Object.values(gameDifficulties).map(d => d.label), ['初级', '中级', '高级'])
  assert.equal(gameDifficulties[1].search, undefined)
  assert.equal(gameDifficulties[2].search, undefined)
  assert.deepEqual(gameDifficulties[3].search, {
    version: 6, timeMs: 3000, reviewRounds: 'timed', policy: true, finalReply: true,
  })
})

test('高级使用固定对手的根候选顺序，选起始牌和最后三手跳过策略网络', () => {
  const positions = JSON.parse(readFileSync(new URL('../scripts/native-positions.json', import.meta.url)))
  const { state } = positions.find(p => p.seed === 76001 && p.turn === 15)
  let candidates
  const stats = { onCandidates: paths => { candidates = paths } }
  // Match the frozen 32-unit C++ opponent with a fixed amount of work.
  const options = { ...gameDifficulties[3].search, timeMs: undefined, reviewRounds: 2, stats }
  const path = plan(state, 3, options)
  assert.equal(stats.policyCalls, 4234)
  assert.deepEqual(candidates.map(p => p.slice(0, 2)), [
    ['collect:4', 'act:a5'], ['collect:4', 'act:a5'], ['swap:2:4', 'collect:1'],
  ])
  assert.deepEqual(path, candidates[0])
  assert.equal(stats.completed, 2)
  for (const s of [create(), positions.find(p => p.turn >= 21).state]) {
    const actual = plan(s, 3, options)
    assert.equal(stats.policyCalls, 0)
    assert.deepEqual(actual, plan(s, 3, { version: 6, reviewRounds: 2 }))
  }
})
