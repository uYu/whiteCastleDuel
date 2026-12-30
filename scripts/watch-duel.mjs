// Freeze both module graphs before starting any workers. Each game has
// its own referee. Only the visible board crosses the planner boundary.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Worker, isMainThread, parentPort } from 'node:worker_threads'

const versions12 = ['v1.1', 'v1.2']
const versions34 = ['v1.3', 'v1.4']
const expert = { version: 6, timeMs: 3000, reviewRounds: 'timed', policy: true, finalReply: true }
const read = path => readFileSync(path, 'utf8')
const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex')
const at = path => new URL(path, import.meta.url)
const modules = ['bot.js', 'data.js', 'engine.js', 'policy.js', 'policy-weights.js']

async function run() {
  const [name, n = '50', seed = '118001', jobs = '10', series, ...extra] = process.argv.slice(2)
  if (!name || extra.length || (series && series !== '--v13-v14'))
    throw Error('node scripts/watch-duel.mjs 输出目录 [开局数 起始种子 桌数 [--v13-v14]] 或 输出目录 --resume')
  const dir = resolve(name)
  const file = path => join(dir,path)
  const manifest = file('manifest.json')
  const log = file('results.jsonl')
  const resume = n === '--resume'
  let config
  if (resume) {
    config = JSON.parse(read(manifest))
    for (const [path, hash] of Object.entries(config.hashes)) assert.equal(digest(file(path)), hash, path)
  } else {
    const count = Number(n), start = Number(seed), tables = Number(jobs)
    assert.ok([count,start,tables].every(Number.isSafeInteger) && count > 0 && tables > 0 && start >= 0 && start+count <= 2**32)
    for (const path of [manifest, log, file('match.js'), file('index.html'), file('web'), file('scripts')])
      if (existsSync(path)) throw Error('已有对战文件，请换目录或使用 --resume')
    const frozen = existsSync(file('baseline'))
    if (!frozen) mkdirSync(file('baseline'), {recursive:true})
    for (const folder of ['web','scripts']) mkdirSync(file(folder))
    const hashes = {}
    for (const module of modules) {
      if (!frozen) copyFileSync(at('../web/'+module),file('baseline/'+module))
      copyFileSync(at('../web/'+module),file('web/'+module))
      for(const side of ['baseline','web']) hashes[side+'/'+module] = digest(file(side+'/'+module))
      if (module !== 'bot.js') assert.equal(hashes['web/'+module],hashes['baseline/'+module])
    }
    for (const script of ['duel-final-three.js','duel-linked.js','duel-iterative.js','watch-duel.mjs','duel-monitor.html']) {
      copyFileSync(at(script), file('scripts/'+script))
      hashes['scripts/'+script] = digest(file('scripts/'+script))
    }
    const versions = series ? versions34 : versions12
    config = {count,start,tables,versions,expert,promo:false,hashes,node:process.version,since:Date.now()}
    writeFileSync(manifest, JSON.stringify(config,null,2)+'\n', {flag:'wx'})
    writeFileSync(log, '', {flag:'wx'})
  }
  const {count,start,tables,since,versions} = config
  assert.deepEqual(config.expert,expert)
  const template = read(file('scripts/duel-monitor.html'))
  assert.ok(template.includes('/*SNAPSHOT*/'))
  const total = count * 4
  const data = {count,start,tables,since,versions,timeMs:expert.timeMs,done:false,live:Array(Math.min(total,tables)).fill(null),finished:[]}
  const key = game => game.version+'/'+game.index
  const completed = new Set()
  if (resume) {
    for (const line of read(log).trim().split('\n').filter(Boolean)) {
      const {seq,timing,...game} = JSON.parse(line)
      assert.ok(seq && timing && !completed.has(key(game)))
      completed.add(key(game))
      data.finished.push(game)
    }
  }
  const runs = []
  for (let index=0; index<2*count; index++) {
    for (const version of versions) {
      const game = {index, version, first:index%2, seed:start+Math.floor(index/2)}
      if (!completed.has(key(game))) runs.push(game)
    }
  }
  assert.equal(runs.length+data.finished.length,total)
  function save(path, content) {
    writeFileSync(file(path+'.tmp'),content)
    renameSync(file(path+'.tmp'),file(path))
  }
  function publish() {
    data.updated = Date.now()
    const snapshot = 'window.updateBoard('+JSON.stringify(data).replaceAll('<','\\u003c')+')'
    save('match.js',snapshot)
    if (data.done || data.error) save('index.html',template.replace('/*SNAPSHOT*/',()=>snapshot))
  }
  const workers = []
  const timer = setInterval(publish,1000)
  function finish(err) {
    if(data.done || data.error) return
    clearInterval(timer)
    if (err) {
      console.error(err)
      data.error = String(err)
      process.exitCode = 1
      for (const worker of workers) worker.terminate()
    } else data.done = true
    publish()
  }
  let next = 0
  save('index.html',template)
  publish()
  console.log('监控',file('index.html'),'剩余',runs.length,'局')
  if (!runs.length) return finish()
  for (let table=0; table<Math.min(tables,runs.length); table++) {
    const w = new Worker(pathToFileURL(file('scripts/watch-duel.mjs')))
    workers.push(w)
    function dispatch() {
      if (next === runs.length) return w.postMessage(null)
      const game = {table,...runs[next++],points:[0,0],history:[[0,0]]}
      data.live[table] = game
      w.postMessage(game)
    }
    w.on('error',finish)
    w.on('exit',code=>{ if(code || data.live[table]) finish(Error('第 '+(table+1)+' 桌异常退出 '+code)) })
    w.on('message',({game,seq,timing})=>{
      if (data.error) return
      data.live[table] = game
      if (!seq) return
      appendFileSync(log, JSON.stringify({...game,seq,timing})+'\n')
      data.finished.push(game)
      data.live[table] = null
      if (data.finished.length%10===0) console.log(new Date().toISOString(),data.finished.length,'/',total)
      if (data.finished.length===total) finish()
      dispatch()
    })
    dispatch()
  }
}

async function games() {
  const baseline = await import('../baseline/bot.js')
  const candidate = await import('../web/bot.js')
  const { create, publicState, play, score, result, sides } = await import('../baseline/engine.js')
  const { reviewFinalThree } = await import('./duel-final-three.js')
  const { reviewLinked } = await import('./duel-linked.js')
  const { deepen } = await import('./duel-iterative.js')
  for (const hook of [reviewFinalThree,reviewLinked,deepen]) assert.equal(typeof hook,'function')
  const flags = { 'v1.1': {defensive:true}, 'v1.2': {reviewFinalThree}, 'v1.3': {reviewLinked}, 'v1.4': {deepen} }
  for (const bot of [candidate,baseline]) assert.deepEqual(bot.gameDifficulties[3].search,expert)
  parentPort.on('message',game=>{
    if (!game) return parentPort.close()
    const seq = [], timing = []
    let s = create({seed:game.seed, first:game.first, promo:false})
    const points = () => s.ps.map(p=>score(p).total)
    while (s.phase!=='done') {
      const who=s.p, turn=s.turn
      const bot = who===0 ? candidate : baseline
      const stats = {}
      const options = {...bot.gameDifficulties[3].search,stats}
      if (who===0) Object.assign(options, flags[game.version])
      Object.assign(game,{turn,who,points:points(),planning:Date.now()})
      parentPort.postMessage({game})
      const visible = publicState({...s,log:[]})
      const t = performance.now()
      const path = bot.plan(visible,3,options)
      const ms = +(performance.now()-t).toFixed(3)
      assert.ok(path.length && seq.length<2000)
      if (path[0].startsWith('swap:') && /^(put|collect):/.test(path[1])) {
        const [_,a,b]=path[0].split(':')
        stats.remoteSwap=!sides[path[1].split(':')[1]].some(ref=>ref==='a'+a||ref==='a'+b)
      }
      timing.push({who,turn,opening:s.phase==='start',offset:seq.length,ms,timeMs:options.timeMs,...stats})
      for (const [i,id] of path.entries()) {
        const before=s
        s=play(s,id)
        seq.push(id)
        if (i+2<path.length && bot.revealed(before,s)) break
      }
      if (s.turn!==turn) game.history.push(points())
    }
    Object.assign(game,{turn:s.turn,points:points(),parts:s.ps.map(p=>score(p).parts),...result(s)})
    parentPort.postMessage({game,seq,timing})
  })
}

if (isMainThread) await run()
else await games()
