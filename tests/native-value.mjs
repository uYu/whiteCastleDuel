import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { NativeClient } from '../scripts/native-client.js'
import { create, choices, play, publicState } from '../web/engine.js'

const client = new NativeClient(process.env.HIMEJI_NATIVE)
after(() => client.close())
const positions = JSON.parse(readFileSync(new URL('../scripts/native-positions.json', import.meta.url)))
const search = (state, options = {}) => client.request({
  op:'plan', state, reviewRounds:3, detail:true, ...options
})

test('模型只改变复核，在翻转行动顺序前后都按四手截断，且不读取暗牌', async () => {
  for (const turn of [0, 9, 10, 11, 12, 19]) {
    const {state} = positions.find(row => row.turn === turn)
    const base = await search(state)
    const model = await search(state, {valueModel:true})
    assert.deepEqual(model.candidates, base.candidates)
    assert.equal(base.stats.valueCalls, undefined)
    assert.ok(model.stats.valueCalls > 0)
    assert.equal(model.stats.valueCalls, 3 * model.candidates.length)
    assert.equal(model.stats.turns, model.stats.valueCalls * 3)
    assert.ok(model.batches.flat().every(Number.isFinite))
    const off = await search(state, {valueModel:false})
    assert.deepEqual(off.batches, base.batches)
    assert.deepEqual(off.path, base.path)
  }
  let s = create({seed:105,first:1})
  while (s.phase === 'start') s = play(s, choices(s)[0].id)
  const hidden = await search(s, {valueModel:true})
  const masked = await search(publicState(s), {valueModel:true})
  assert.deepEqual(masked.batches, hidden.batches)
  assert.deepEqual(masked.path, hidden.path)
  await assert.rejects(search(s, {valueModel:true, challenge:true}), /separate/)
})

test('剩余四手以内沿用完整推演和原版终局裁决', async () => {
  for (const {state} of positions.filter(r => r.turn >= 20)) {
    const base = await search(state)
    const model = await search(state, {valueModel:true})
    assert.equal(model.stats.valueCalls, 0)
    assert.ok(base.batches.length)
    assert.deepEqual(model.batches, base.batches)
    assert.deepEqual(model.path, base.path)
  }
})

test('训练取 end 前的局面，换边后双方特征互换且预测反号', async () => {
  const seed = 89001
  const {moves} = await client.request({op:'selfplay', seed, first:0, reviewRounds:0})
  const samples = (first, seq) => client.request({op:'valueSamples', seed, first, moves:seq})
  const a = await samples(0, moves)
  const b = await samples(1, moves)
  assert.deepEqual(a.points, b.points.slice().reverse())
  assert.equal(a.samples.length, 23)
  assert.ok(a.samples.some(r => Math.abs(r.prediction - r.margin) > 0.1))
  for (const [i, row] of a.samples.entries()) {
    assert.equal(row.turn, i)
    assert.equal(row.x[0][0] + row.x[1][0], 23 - i)
    assert.deepEqual(row.x, b.samples[i].x.slice().reverse())
    assert.equal(row.prediction + b.samples[i].prediction, 0)
  }
  await assert.rejects(samples(0, moves.slice(0,-1)), /complete game/)
})
