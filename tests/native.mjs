import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { NativeClient } from '../scripts/native-client.js'
import { actor, choices, create, db, phase, play, publicState, result, score } from '../web/engine.js'
import { plan, revealed } from '../web/bot.js'

const engine = new NativeClient(process.env.HIMEJI_NATIVE)
after(() => engine.close())

// Log entries and the descriptions inside a pending payment are UI only.
// JSON round-tripping also removes omitted properties (e.g. origin: undefined).
function frame(s) {
  const state = JSON.parse(JSON.stringify({ ...s, log: [] }))
  for (const pending of state.queue) {
    if (pending.move) {
      delete pending.move.title
      delete pending.move.info
    }
  }
  return { state, choices: choices(s).map(m => m.id), scores: s.ps.map(score), result: result(s) }
}

async function trace(initial, moves, label) {
  const { trace } = await engine.request({ op: 'trace', ...initial, moves })
  assert.equal(trace.length, moves.length + 1)
  let s = initial.state ?? create(initial)
  for (const [i, step] of trace.entries()) {
    if (i) s = play(s, moves[i - 1])
    assert.deepEqual(step, frame(s), label + ' step ' + i + ' ' + (moves[i - 1] ?? 'setup'))
  }
  return s
}

function opening(seed, promo = false) {
  let s = create({ seed, first: 0, promo })
  while (s.phase === 'start') s = play(s, choices(s)[0].id)
  return s
}

test('C++ 规则逐步重放整局，对照全局面、合法动作顺序、计分与胜负', async t => {
  const visited = new Set(), outcomes = new Set()
  let total = 0
  // A separate stream samples legal actions, including back/skip/exchange.
  // Both engines receive identical move IDs. Neither AI guides this check.
  for (let i = 0; i < 16; i++) {
    const seed = i === 0 ? 0 : i === 1 ? 0xffffffff : i - 1
    const config = { seed, first: i % 2, promo: Boolean(i & 2) }
    let x = seed ^ 0x439facb, s = create(config)
    const moves = []
    while (s.phase !== 'done') {
      assert.ok(moves.length < 600)
      x = (Math.imul(x, 1664525) + 1013904223) >>> 0
      const options = choices(s)
      const id = options[Math.floor(options.length * x / 4294967296)].id
      visited.add(id.split(':')[0])
      if (phase(s) === 'pay') {
        const key = 'pay-' + s.queue[0].move.id.split(':')[0]
        if (id === 'back') visited.add('pay-back')
        else if (!visited.has(key)) {
          // Resume in the middle of each type of split payment via JSON.
          const state = publicState(s)
          assert.deepEqual(await engine.request({ op: 'play', state, id }), frame(play(state, id)), key)
          visited.add(key)
        }
      }
      moves.push(id)
      s = play(s, id)
      outcomes.add(result(s).by)
    }
    const final = await trace(config, moves, 'seed ' + seed)
    assert.equal(final.turn, 24)
    total += moves.length
  }
  const ops = 'start swap put collect act well exchange discard gain use plant train climb buy goods light take up skip end pay back pay-back pay-act pay-buy pay-use pay-goods'
  for (const name of ops.split(' ')) assert.ok(visited.has(name), name)
  assert.equal(outcomes.size, 4)
  t.diagnostic('16 局共 ' + total + ' 次操作，覆盖所有操作类型和支付返回')
})

test('C++ 逐张结算全部影响力牌，含卷轴另付与连锁奖励', async () => {
  for (const { id } of Object.values(db).filter(c => c.price)) {
    const state = opening(2, true)
    state.phase = 'action'
    state.left = ['a1']
    state.queue = [{ kind: 'free' }]
    Object.assign(actor(state), { food: 5, iron: 5, pearl: 5, coin: 3, seal: 3 })
    const pile = state.decks.find(d => d.includes(id))
    const at = pile.indexOf(id)
    ;[pile[at], state.decks[0][0]] = [state.decks[0][0], id]
    const moves = ['buy:0', 'use']
    let s = moves.reduce(play, state)
    while (phase(s) !== 'action') {
      assert.ok(moves.length < 25)
      const options = choices(s, { exchanges: false })
      const next = options.find(m => m.id === 'skip') ?? options[0]
      moves.push(next.id)
      s = play(s, next.id)
    }
    await trace({ state }, moves, id)
  }
})

test('C++ 跨请求保留支付队列和可见信息，非法选择不影响后续请求', async () => {
  const config = { seed: 31, first: 1, promo: true }
  const first = create(config)
  const id = choices(first)[1].id
  assert.deepEqual(await engine.request({ op: 'create', ...config }), frame(first))
  assert.deepEqual(await engine.request({ op: 'replay', ...config, moves: [id] }), frame(play(first, id)))
  const s = opening(7)
  s.phase = 'action'
  s.queue = [{ kind: 'buy' }]
  s.left = ['a1']
  Object.assign(actor(s), { coin: 2, seal: 2 })
  const pile = s.decks.find(d => d.includes('C1010'))
  const at = pile.indexOf('C1010')
  ;[pile[at], s.decks[0][0]] = [s.decks[0][0], 'C1010']
  const pending = play(publicState(s), 'buy:0')
  const response = await engine.request({ op: 'play', state: publicState(s), id: 'buy:0' })
  assert.deepEqual(response, frame(pending))
  assert.equal(phase(pending), 'pay')
  await assert.rejects(engine.request({ op: 'play', state: response.state, id: 'pay:99' }))
  assert.deepEqual(await engine.request({ op: 'choices', state: response.state }), frame(pending))
  const next = await trace({ state: response.state }, ['pay:1', 'use', 'up:C1010'], 'payment')
  assert.deepEqual(await engine.request({ op: 'score', state: next }), frame(next))
})

function jsPlan(state, reviewRounds, timeMs) {
  const batches = []
  let candidates = []
  const stats = { onRound: batch => batches.push(batch), onCandidates: ps => { candidates = ps } }
  const path = plan(state, 3, { version: 6, reviewRounds, timeMs, stats })
  return { path, candidates, batches, stats }
}

const statsKeys = ['visits', 'nodes', 'rootMoves', 'maxDepth', 'maxOutcomes', 'turns', 'completed', 'changed']

function compareSearch(actual, expected, label) {
  assert.deepEqual(actual.candidates, expected.candidates, label + ' candidates')
  assert.deepEqual(actual.batches, expected.batches, label + ' paired margins')
  for (const key of statsKeys) assert.equal(actual.stats[key], expected.stats[key], label + ' ' + key)
  assert.deepEqual(actual.path, expected.path, label + ' path')
}

const search = (state, reviewRounds) => engine.request({ op: 'plan', state, reviewRounds, detail: true })

test('C++ v0.6 固定轮数实走 24 手并在翻牌后重算，逐轮分差与 JS 相同', async t => {
  // With FP contraction enabled on arm64, the first review after C204/C202
  // diverges at candidate 3 even though all three root candidates match.
  let s = create({ seed: 18, first: 0, promo: true })
  let calls = 0, replans = 0, rounds = 0
  const turns = new Set(), visits = new Set()
  while (s.phase !== 'done') {
    const n = s.turn >= 21 ? 8 : 2
    const expected = jsPlan(s, n)
    const actual = await search(publicState(s), n)
    compareSearch(actual, expected, 'turn ' + s.turn + ' call ' + calls)
    if (s.phase !== 'start') turns.add(s.turn)
    visits.add(actual.stats.visits)
    rounds += actual.stats.completed
    calls++
    assert.ok(actual.path.length && calls < 120)
    for (const [i, id] of actual.path.entries()) {
      const prev = s
      s = play(s, id)
      if (i + 2 < actual.path.length && revealed(prev, s)) {
        replans++
        break
      }
    }
  }
  assert.equal(turns.size, 24)
  assert.ok(replans > 0 && visits.has(13) && visits.has(40))
  compareSearch(await search(s, 2), jsPlan(s, 2), 'done')
  t.diagnostic(calls + ' 次规划，含 ' + replans + ' 次重算，' + rounds + ' 轮完整复核')
})

test('C++ 原版树及复核均只看明牌，暗牌换序或换座不影响结果', async () => {
  const state = opening(9)
  const shuffled = structuredClone(state)
  for (const pile of [...shuffled.decks, ...shuffled.goods]) pile.push(...pile.splice(1).reverse())
  shuffled.supply.reverse()
  const swapped = { ...state, p: 1 - state.p, first: 1 - state.first, ps: [...state.ps].reverse(), log: [] }
  for (const n of [0, 4]) {
    const expected = jsPlan(state, n)
    for (const s of [state, publicState(state), shuffled, swapped])
      compareSearch(await search(s, n), expected, 'rounds ' + n)
  }
})

test('纯 C++ 自对弈与 JS 逐次规划使用相同的翻牌重算时机', async () => {
  const config = { seed: 321, first: 1 }
  const game = await engine.request({ op: 'selfplay', ...config, reviewRounds: 1 })
  let s = create(config), at = 0, replans = 0
  for (const call of game.calls) {
    assert.deepEqual([call.p, call.turn, call.offset], [s.p, s.turn, at])
    const { path, stats } = jsPlan(s, 1)
    assert.equal(call.completed, stats.completed)
    assert.equal(call.changed, stats.changed)
    for (const [i, id] of path.entries()) {
      const before = s
      assert.equal(game.moves[at++], id)
      s = play(s, id)
      if (i + 2 < path.length && revealed(before, s)) {
        replans++
        break
      }
    }
  }
  assert.equal(at, game.moves.length)
  assert.equal(s.turn, 24)
  assert.ok(replans > 0)
  assert.equal(game.replans, replans)
  assert.deepEqual(game.final, frame(s))
  await assert.rejects(engine.request({ op: 'selfplay', state: publicState(create(config)) }))
  await assert.rejects(engine.request({ op: 'plan', ...config, timeMs: 0 }))
  await assert.rejects(engine.request({ op: 'plan', ...config, reviewRounds: 0, timeMs: 50 }))
})

test('原版 1 秒软时限仅计完整轮次，两端的公共抽样前缀和各自改选均可重放', async t => {
  const s = opening(18, true)
  const js = jsPlan(s, 'timed', 1000)
  const native = await engine.request({ op: 'plan', state: s, detail: true })
  assert.ok(native.ms >= 990)
  const shared = Math.min(js.stats.completed, native.stats.completed)
  assert.ok(shared > 0)
  assert.deepEqual(js.candidates, native.candidates)
  assert.deepEqual(js.batches.slice(0, shared), native.batches.slice(0, shared))
  for (const timed of [js, native]) {
    const { completed, rootMoves, turns } = timed.stats
    const steps = (23 - s.turn) * Math.min(3, rootMoves)
    const full = completed * steps
    assert.ok(full <= turns && turns < full + steps)
    const replay = await search(s, completed)
    // A timed run can spend part of a last round without committing its result.
    compareSearch(replay, { ...timed, stats: { ...timed.stats, turns: full } }, 'timed replay ' + completed)
  }
  t.diagnostic('JS ' + js.stats.completed + ' 轮，C++ ' + native.stats.completed + ' 轮，共享前 ' + shared + ' 轮')
})

test('限时扩树与复核共享总时限，仍从树的前三名中选择', async () => {
  const request = { op: 'plan', state: publicState(opening(18, true)), detail: true, timeMs: 500 }
  const { path, candidates, stats, batches } = await engine.request({ ...request, treeMs: 200 })
  assert.ok(stats.treeMs >= 200 && stats.visits > 13 && stats.rootMoves > 7)
  assert.equal(candidates.length, 3)
  assert.ok(stats.completed > 0)
  assert.equal(batches.length, stats.completed)
  assert.ok(batches.every(b => b.length === candidates.length))
  const sums = candidates.map((_, i) => batches.reduce((acc, b) => acc + b[i], 0))
  const best = sums.indexOf(Math.max(...sums))
  const change = sums[best] - sums[0] > (23 - request.state.turn) * Math.sqrt(batches.length)
  assert.equal(stats.changed, change)
  assert.deepEqual(path, candidates[change ? best : 0])
  for (const treeMs of [-1, 500, 501])
    await assert.rejects(engine.request({ ...request, treeMs }), /treeMs/)
  await assert.rejects(engine.request({ ...request, treeMs: 200, reviewRounds: 1 }), /treeMs/)
})

test('置换表只缓存生成结果，保留抽样、访问次数和每轮分差', async () => {
  const request = { op: 'plan', state: publicState(opening(18, true)), detail: true, reviewRounds: 16 }
  const cached = await engine.request({ ...request, transpositions: true })
  const plain = await engine.request(request)
  assert.ok(cached.stats.ttProbes >= cached.stats.ttHits && cached.stats.ttHits > 0)
  assert.equal(plain.stats.ttProbes, 0)
  assert.equal(plain.stats.ttHits, 0)
  compareSearch(cached, plain, 'transpositions')
})

test('自适应扩树比较前三名集合，换序可提前停，换人则继续搜', async () => {
  const request = { op: 'plan', first: 0, timeMs: 1000, treeMs: 500, adaptiveTree: true, transpositions: true }
  // Recorded root indices [0,1,6] -> [0,6,1] and [7,8,1] -> [1,0,7].
  for (const [seed, moves, stable] of [
    [82001, ['start:C200', 'start:C202'], true],
    [82025, ['start:C201', 'start:C203'], false],
  ]) {
    const { stats } = await engine.request({ ...request, seed, moves })
    assert.equal(stats.stable, stable)
    if (stable) assert.equal(stats.visits, 512)
    else assert.ok(stats.visits > 512 && stats.treeMs >= 500)
    assert.ok(stats.completed && stats.ttHits)
  }
  await assert.rejects(engine.request({ ...request, treeMs: 0 }), /treeMs/)
  await assert.rejects(engine.request({ ...request, adaptiveTree: 1 }))
})

test('双层复核保留原版候选和快速样本，只用完整的配对轮校正分差', async () => {
  const state = opening(18, true)
  const request = { op: 'plan', state, timeMs: 1000, mlmc: true, transpositions: true, detail: true }
  const { candidates, path, batches, deltas, stats } = await engine.request(request)
  assert.equal(stats.visits, 13)
  assert.ok(!('stable' in stats) && !('treeMs' in stats))
  assert.equal(batches.length, stats.completed)
  assert.equal(deltas.length, stats.corrections)
  assert.ok(stats.completed && stats.corrections && stats.ttProbes > 0)
  assert.ok(stats.strongCalls >= deltas.length * candidates.length)
  assert.ok(stats.strongCalls <= (deltas.length + 1) * candidates.length)
  assert.ok(deltas.every(row => row.length === candidates.length))
  const prefix = await search(publicState(state), Math.min(4, batches.length))
  assert.deepEqual(candidates, prefix.candidates)
  assert.deepEqual(batches.slice(0, prefix.batches.length), prefix.batches)
  const sums = rows => candidates.map((_, i) => rows.reduce((acc, row) => acc + row[i], 0))
  const fast = sums(batches), delta = sums(deltas)
  const pick = totals => {
    const i = totals.indexOf(Math.max(...totals))
    return totals[i] - totals[0] > (23 - state.turn) * Math.sqrt(stats.completed) ? i : 0
  }
  const winner = pick(fast.map((x, i) => x + delta[i] * stats.completed / stats.corrections))
  assert.deepEqual(path, candidates[winner])
  assert.equal(stats.corrected, winner !== pick(fast))
  assert.equal(stats.changed, winner !== 0)
  // The same paired prefix must survive removal of both the cache and
  // the true hidden deck, irrespective of how many rounds fit in time.
  const uncached = await engine.request({ ...request, state: publicState(state), transpositions: false })
  const n = Math.min(stats.corrections, uncached.stats.corrections)
  assert.ok(n > 0)
  assert.deepEqual(uncached.deltas.slice(0, n), deltas.slice(0, n))
  assert.equal(uncached.stats.strongHits, 0)
  await assert.rejects(engine.request({ ...request, treeMs: 100 }), /mlmc/)
  await assert.rejects(engine.request({ ...request, reviewRounds: 5 }), /mlmc/)
})
