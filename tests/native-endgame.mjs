import assert from 'node:assert/strict'
import {after, test} from 'node:test'
import {isDeepStrictEqual} from 'node:util'
import {NativeClient} from '../scripts/native-client.js'
import {create, play, publicState} from '../web/engine.js'

const engine = new NativeClient(process.env.HIMEJI_NATIVE)
after(() => engine.close())
const plan = (state, options) => engine.request({
  op:'plan', state, detail:true, reviewRounds:4, policy:true, ...options
})

test('残局复核仅加宽第 19～21 手向后模拟的最后两手，候选与树不变', async () => {
  const seed = 94012, first = 1
  const {moves} = await engine.request({op:'selfplay', seed, first, policy:true, reviewRounds:0})
  let state = create({seed,first}), differences = 0
  const hit = new Set()
  for (const id of moves) {
    state = play(state,id)
    if (id !== 'end' || state.turn < 17 || state.turn >= 24) continue
    const base = await plan(state)
    const on = await plan(state,{endgame:true})
    assert.deepEqual(on.candidates,base.candidates)
    const {wideReplies, changed, ...stats} = on.stats
    const {changed:originalChange, ...original} = base.stats
    assert.deepEqual(stats,original)
    const active = state.turn >= 18 && state.turn <= 20
    assert.equal(wideReplies,active ? 2 * on.candidates.length * stats.completed : 0)
    if (!active) {
      assert.deepEqual(on.path,base.path)
      assert.deepEqual(on.batches,base.batches)
      assert.equal(changed,originalChange)
    } else {
      if (wideReplies) hit.add(state.turn)
      if (!isDeepStrictEqual(on.batches,base.batches)) differences++
      const view = await plan(publicState(state),{endgame:true})
      assert.deepEqual(view.batches,on.batches)
      assert.deepEqual(view.path,on.path)
      const tree = await plan(state,{endgame:true, reviewRounds:0})
      assert.equal(tree.stats.wideReplies,0)
      assert.deepEqual(tree.candidates,base.candidates)
    }
  }
  assert.deepEqual([...hit],[18,19,20])
  assert.ok(differences > 0)
})

test('残局实验必须显式启用高级版，不能叠加其他实验', async () => {
  const s = create()
  await assert.rejects(plan(s,{policy:false,endgame:true}),/requires policy/)
  await assert.rejects(plan(s,{transpositions:true,endgame:true}),/separate/)
  const normal = await plan(s)
  const off = await plan(s,{endgame:false})
  assert.deepEqual(normal.stats,off.stats)
  assert.equal('wideReplies' in normal.stats,false)
})
