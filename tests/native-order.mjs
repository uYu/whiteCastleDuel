import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { NativeClient } from '../scripts/native-client.js'
import { create, play, publicState } from '../web/engine.js'

const ai = new NativeClient(process.env.HIMEJI_NATIVE)
after(() => ai.close())
const moves = ['start:C203','start:C202']
const state = moves.reduce(play,create())
const search = options => ai.request({ op:'plan', state, detail:true, reviewRounds:4, ...options })

test('复搜按同一批终局样本比较两个回应策略，只能维持或否决原复核改选', async () => {
  const base = await search({})
  const check = await search({ challenge:true, state:publicState(state) })
  assert.equal(base.stats.changed, true)
  assert.deepEqual(check.candidates, base.candidates)
  assert.deepEqual(check.batches, base.batches)
  const {stats,challengeBatches:rows} = check
  assert.equal(stats.challenged,true)
  assert.equal(stats.challengeRounds,4)
  assert.equal(rows.length,4)
  assert.ok(stats.challengeReplies > 0 && stats.challengeReplies <= rows.length*2)
  assert.ok(rows.every(r => r.length===4))
  const sum = [0,1,2,3].map(i => rows.reduce((n,row) => n+row[i],0))
  const reject = Math.min(sum[2],sum[3]) <= Math.min(sum[0],sum[1])
  assert.equal(stats.challengeRejected,reject)
  assert.deepEqual(check.path,reject ? base.candidates[0] : base.path)
  const disabled = await search({ challenge:true,reviewRounds:0 })
  assert.equal(disabled.stats.challenged,false)
  assert.deepEqual(disabled.path,base.candidates[0])
  await assert.rejects(search({challenge:true,historyHeuristic:true}),/separate/)
})

test('历史启发只在本局累计，冷启动与原版相同，新游戏选牌清空历史', async () => {
  const reset = () => search({historyHeuristic:true,state:create()})
  const plain = await search({})
  const hist = () => search({historyHeuristic:true})
  await reset()
  const first = await hist()
  assert.ok(first.stats.historyUpdates>0)
  assert.equal(first.stats.historyReorders,0)
  assert.deepEqual(first.path,plain.path)
  assert.deepEqual(first.batches,plain.batches)
  const second = await hist()
  assert.ok(second.stats.historyReorders>0)
  assert.equal(second.stats.visits,plain.stats.visits)
  assert.deepEqual((await search({})).batches,plain.batches)
  await reset()
  const fresh = await hist()
  assert.deepEqual(fresh.stats,first.stats)
  assert.deepEqual(fresh.batches,first.batches)
})
