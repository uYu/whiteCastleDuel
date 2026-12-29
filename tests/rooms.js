import { test } from 'node:test'
import assert from 'node:assert/strict'
import { host } from '../server.js'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { choices } from '../web/engine.js'
import { plan } from '../web/bot.js'

test('限制新建房间的频率时，已有房间仍可加入和同步', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'himeji-limit-'))
  const server = await host(dir, { createsPerMinute: 1 })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const post = (path, body = {}) =>
    fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  const { code, token } = await (await post('create')).json()
  const limited = await post('create')
  assert.equal(limited.status, 429)
  assert.ok(Number(limited.headers.get('retry-after')) > 0)
  assert.equal((await post('join', { code })).status, 200)
  assert.equal((await (await post('state', { code, token })).json()).ready, true)
})

test('联机座位、版本锁、隐藏信息、重启恢复、两席结算一致', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'himeji-check-'))
  let url, server
  async function start() {
    server = await host(dir)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    url = 'http://127.0.0.1:' + server.address().port + '/'
  }
  async function stop() {
    if (server.listening) {
      server.close()
      await once(server, 'close')
    }
  }
  await start()
  t.after(stop)
  async function post(path, body = {}, status = 200) {
    const r = await fetch(url + 'api/' + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = await r.json()
    assert.equal(r.status, status, JSON.stringify(data.error))
    return data
  }
  const { code, token, state } = await post('create')
  assert.equal(state, null)
  await post('move', { code, token, id: 'end', version: 0 }, 400)
  const joined = await post('join', { code })
  const players = [
    { code, token },
    { code, token: joined.token },
  ]
  assert.notEqual(token, joined.token)
  await post('join', { code }, 400)
  await post('state', { code, token: 'no' }, 400)
  assert.equal((await fetch(url + '.rooms/' + code + '.json')).status, 404)
  const id = choices(joined.state)[0].id,
    p = joined.state.p
  await post('move', { ...players[1 - p], version: 0, id }, 400)
  await post('move', { ...players[p], version: 0, id: 'end' }, 400)
  const valid = { ...players[p], id, version: 0 }
  const first = await post('move', valid)
  await post('move', valid, 400)
  assert.equal(first.version, 1)
  assert.ok(!first.state.decks[0][1])
  assert.equal(first.archive, null)
  const poll = { ...players[1 - p], version: 0, ready: true, frames: true }
  assert.deepEqual((await post('state', poll)).frames, [{ id }])
  assert.deepEqual(await post('state', { ...poll, version: 1 }), { unchanged: true })
  for (const override of [
    players[p], // Same seat on another device.
    { frames: undefined }, { ready: undefined }, { ready: false },
    { version: undefined }, { version: -1 }, { version: '0' }, { version: 0.5 }, { version: 2 },
  ]) {
    const result = await post('state', { ...poll, ...override })
    assert.ok(!('frames' in result))
    assert.deepEqual(result.state, first.state)
  }
  await stop()
  await start()
  let active = await post('state', players[0])
  assert.deepEqual(active.state, first.state)
  assert.deepEqual(await post('state', { ...players[1], version: 1, ready: true }), { unchanged: true })
  // Repeat a reversible choice to exercise both sides of the frame limit.
  const watch = { ...players[p], ready: true, frames: true }
  const steps = []
  for (const prefix of ['start:', 'put:', ...Array(4).fill(['well:', 'back']).flat(), 'well:']) {
    const id = choices(active.state).find((move) => move.id.startsWith(prefix)).id
    active = await post('move', { ...players[1 - p], id, version: active.version })
    steps.push({ id, state: active.state })
    if (steps.length === 1) assert.ok(!('frames' in await post('state', { ...watch, version: 0 })))
  }
  assert.ok(!('frames' in await post('state', { ...watch, version: 1 })))
  const batch = await post('state', { ...watch, version: 2 })
  assert.deepEqual(batch.state, active.state)
  assert.deepEqual(batch.frames, [...steps.slice(1, -1), { id: steps.at(-1).id }])
  for (const { state } of batch.frames.slice(0, -1)) {
    assert.ok(!('seed' in state))
    assert.ok(state.supply.every((id) => id === null))
    for (const pile of [...state.decks, ...state.goods]) assert.ok(pile.slice(1).every((id) => id === null))
  }
  while (active.state.phase !== 'done') {
    assert.ok(active.version < 500)
    const path = plan(active.state, 2)
    assert.ok(path.length)
    for (const id of path) active = await post('move', { ...players[active.state.p], id, version: active.version })
  }
  const other = await post('state', players[1 - active.seat])
  assert.deepEqual(other.state, active.state)
  assert.equal(other.archive.moves.length, other.version)
  assert.equal(other.archive.config.mode, 'online')
  assert.equal(active.state.turn, 24)
})
