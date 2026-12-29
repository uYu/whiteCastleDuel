import { createServer } from 'node:http'
import { randomBytes, randomInt } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { readFile, mkdir, rename, writeFile, readdir } from 'node:fs/promises'
import { join, resolve, extname } from 'node:path'
import { create, play, publicState, replay } from './web/engine.js'

const base = fileURLToPath(new URL('.', import.meta.url))
const allowed = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
}
function requireThat(ok, msg) {
  if (!ok) throw new Error(msg)
}
function opponentFrames({ moves, state, config }, seat, version) {
  if (!Number.isSafeInteger(version) || version < 0) return
  const count = moves.length - version
  if (count < 1 || count > 10) return
  if (!state.log.slice(version).every((entry) => entry.p === 1 - seat)) return

  // The last move uses the response state. A one-move poll needs no replay.
  const frames = []
  if (count > 1) {
    let current = replay(config, moves.slice(0, version))
    for (let i = version; i < moves.length - 1; i++) {
      current = play(current, moves[i])
      frames.push({ id: moves[i], state: publicState(current) })
    }
  }
  frames.push({ id: moves.at(-1) })
  return frames
}
export async function host(dir = join(base, '.rooms'), { createsPerMinute = 0 } = {}) {
  const rooms = new Map()
  // Each new room reserves memory and a persistent file. Limit creation only,
  // so a burst of requests cannot interrupt moves or reconnects.
  const recentCreates = []
  await mkdir(dir, { recursive: true, mode: 0o700 })
  for (const file of await readdir(dir)) {
    if (!/^[A-F0-9]{8}\.json$/.test(file)) continue
    const r = JSON.parse(await readFile(join(dir, file)))
    r.state = replay(r.config, r.moves)
    rooms.set(r.code, r)
  }
  // Serialize state changes within a room, including the durable rename.
  const busy = new Set()
  async function api(op, body) {
    const code = op === 'create' ? randomBytes(4).toString('hex').toUpperCase() : body.code
    requireThat(typeof code === 'string' && /^[A-F0-9]{8}$/.test(code), '请输入 8 位房间码')
    requireThat(!busy.has(code), '房间正在同步，请稍后重试')
    let r = rooms.get(code),
      seat = -1,
      changed = false
    if (op === 'create') {
      requireThat(!r, '房间码冲突，请重新创建')
      const config = { first: randomInt(2), seed: randomInt(2 ** 32), promo: body.promo === true, mode: 'online' }
      r = { code, config, seats: [], moves: [], state: create(config) }
    } else requireThat(r, '房间不存在')
    if (op === 'join' || op === 'create') {
      requireThat(r.seats.length < 2, '两个座位都已有人')
      seat = r.seats.length
      r = { ...r, seats: [...r.seats, randomBytes(24).toString('hex')] }
      changed = true
    } else {
      seat = r.seats.indexOf(body.token)
      requireThat(seat >= 0, '无法验证本机座位')
      if (op === 'move') {
        requireThat(r.seats.length === 2, '请等待对手加入')
        requireThat(body.version === r.moves.length, '棋桌已更新，请重新选择')
        requireThat(r.state.p === seat, '请等待对手行动')
        const state = play(r.state, body.id)
        r = { ...r, moves: r.moves.concat(body.id), state }
        changed = true
      } else requireThat(op === 'state', '未知操作')
    }
    if (changed) {
      busy.add(code)
      try {
        const { state, ...saved } = r,
          file = join(dir, code + '.json')
        await writeFile(file + '.tmp', JSON.stringify(saved), { mode: 0o600 })
        await rename(file + '.tmp', file)
        rooms.set(code, r)
      } finally {
        busy.delete(code)
      }
    }
    const ready = r.seats.length === 2
    if (!changed && body.ready === ready && body.version === r.moves.length) return { unchanged: true }
    const frames = op === 'state' && ready && body.ready === true && body.frames === true
      ? opponentFrames(r, seat, body.version)
      : undefined
    return {
      code,
      seat,
      token: r.seats[seat],
      ready,
      version: r.moves.length,
      promo: r.config.promo,
      state: ready ? publicState(r.state) : null,
      ...(frames && { frames }),
      archive: r.state.phase === 'done' ? { config: r.config, moves: r.moves } : null,
    }
  }
  return createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'no-store')
    const json = (status, value) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(value))
    }
    try {
      const path = req.url.split('?')[0]
      if (req.method === 'POST' && path.startsWith('/api/')) {
        requireThat(
          req.headers['content-type'] === 'application/json' &&
            (!req.headers.origin || new URL(req.headers.origin).host === req.headers.host),
          '无效请求来源',
        )
        let text = ''
        for await (const chunk of req) {
          text += chunk
          requireThat(text.length < 2048, '请求过长')
        }
        const body = JSON.parse(text)
        if (path === '/api/create' && createsPerMinute > 0) {
          const now = Date.now()
          while (recentCreates[0] <= now - 60000) recentCreates.shift()
          if (recentCreates.length >= createsPerMinute) {
            res.setHeader('Retry-After', Math.ceil((recentCreates[0] + 60000 - now) / 1000))
            return json(429, { error: '创建房间过于频繁，请稍后再试' })
          }
          recentCreates.push(now)
        }
        json(200, await api(path.slice(5), body))
        return
      }
      const file = path === '/' ? 'index.html' : path.slice(1)
      const type = allowed[extname(file)]
      if (req.method !== 'GET' || !type || !/^(art\/)?[\w-]+\.\w+$/.test(file))
        return json(404, { error: '找不到页面' })
      const contents = await readFile(join(base, 'web', file))
      res.writeHead(200, {
        'Content-Type': type,
        'Cache-Control': file.startsWith('art/') ? 'public, max-age=3600' : 'no-store',
      })
      res.end(contents)
    } catch (e) {
      json(400, { error: e.code ? '读写失败' : e.message })
    }
  })
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--port'),
    port = Number(i < 0 ? process.env.PORT || 5186 : process.argv[i + 1]),
    addr = process.env.HOST || '127.0.0.1'
  const server = await host(undefined, { createsPerMinute: Number(process.env.ROOM_CREATES_PER_MINUTE || 0) })
  server.listen(port, addr, () => console.log('姬路城对决  http://' + addr + ':' + server.address().port + '/'))
}
