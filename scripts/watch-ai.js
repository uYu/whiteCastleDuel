// Local match runner. The HTML reads only the sibling snapshot, so the
// display stays responsive while each worker spends its budget in search.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { readFileSync, writeFileSync, mkdirSync, appendFileSync, renameSync, existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { create, play, publicState, result, score } from '../web/engine.js'
import * as candidate from '../web/bot.js'
import { NativeClient } from './native-client.js'

if (isMainThread) {
  const [ref, dir, ...args] = process.argv.slice(2)
  const adaptiveTree = ref?.startsWith('--native-adaptive=')
  const treeMs = adaptiveTree || ref?.startsWith('--native-tree=') ? Number(ref.slice(ref.indexOf('=')+1)) : undefined
  const mlmc = ref === '--native-mlmc'
  const openingMultiPV = ref === '--native-opening'
  const challenge = ref === '--native-challenge'
  const historyHeuristic = ref === '--native-history'
  const native = ref === '--native' || treeMs !== undefined || mlmc || openingMultiPV || challenge || historyHeuristic
  const series = ref === '--versions' || ref?.startsWith('--versions=')
  const review = ref === '--review' || ref?.startsWith('--review=')
  const reviewVariant = args.at(-1)?.startsWith('--variant=') ? args.pop().slice('--variant='.length) : undefined
  if (reviewVariant !== undefined && (!review || !Object.hasOwn(candidate.reviewVariants, reviewVariant)))
    throw Error('在 --review 命令末尾选择 --variant=refine、--variant=paired 或 --variant=puct')
  const distinctReview = args.at(-1) === '--v08'
  const winRate = args.at(-1) === '--sigmoid' ? 'sigmoid' : args.at(-1) === '--win-rate'
  if (winRate || distinctReview) {
    if (!review) throw Error('--win-rate、--sigmoid 和 --v08 仅适用于 --review')
    args.pop()
  }
  const v6 = native || review || ref === '--tree'
  const opponentMs = ref?.startsWith('--review=') ? Number(ref.slice('--review='.length)) : undefined
  if (opponentMs !== undefined && !(Number.isSafeInteger(opponentMs) && opponentMs > 0))
    throw Error('--review=100 指定同一复核策略的对手时限，单位为毫秒')
  const versions = ref?.startsWith('--versions=')
    ? [3, ...ref.slice('--versions='.length).split(',').map(Number)]
    : Object.keys(candidate.searchVersions).map(Number)
  if (versions.some(v => !candidate.searchVersions[v]) || new Set(versions).size !== versions.length)
    throw Error('用 --versions 或 --versions=4,5,6,7 选择新版，V3 自动加入')
  const [count = 50, start = 40001, timeMs = series ? 0 : 1000, tables = 8] = args.map(Number)
  if (treeMs !== undefined && !(Number.isSafeInteger(treeMs) && treeMs > 0 && treeMs < timeMs))
    throw Error('--native-tree=500 或 --native-adaptive=500 指定扩树毫秒数，必须小于每次规划的总时限')
  const wideReplies = args[4] === 'adaptive' ? 'adaptive' : Number(args[4] ?? 0)
  if (reviewVariant && (wideReplies || winRate || distinctReview)) throw Error('复核实验每次只能选择一项')
  if (distinctReview && wideReplies) throw Error('v0.8 沿用原版复核宽度')
  if (args.length > 5 || (wideReplies !== 'adaptive' && !(Number.isSafeInteger(wideReplies) && wideReplies >= 0 && wideReplies <= 23)) ||
      (wideReplies && !review))
    throw Error('仅 --review 支持在桌数后加实验方的加宽手数，可用 0 至 23 或 adaptive')
  if (!ref || !dir || ![count,start,timeMs,tables].every(Number.isSafeInteger) ||
      count < 1 || start < 0 || start + count > 2 ** 32 || timeMs < (series ? 0 : 1) || tables < 1)
    throw Error('用法 node scripts/watch-ai.js 对照模块或--versions或--review或--tree或--native或--native-mlmc或--native-opening或--native-challenge或--native-history 输出目录 [开局数 起始种子 毫秒 桌数]')
  const url = series || v6 ? new URL('../web/bot.js', import.meta.url).href : pathToFileURL(resolve(ref)).href
  const other = await import(url)
  if (typeof other.plan !== 'function' || typeof other.revealed !== 'function') throw Error('对手模块需要导出 plan 和 revealed')
  mkdirSync(dir, {recursive:true})
  if (['match.js', 'index.html', 'match.js.tmp', 'index.html.tmp'].some(f => existsSync(join(dir, f))))
    throw Error('输出目录中已有文件，请选用新目录')
  // Fixed-budget self-play is deterministic. Play each layout once, then
  // switch first player in the two head-to-head games on the same layout.
  const games = series
    ? versions.flatMap(v => [
        { sides:[v,v], first:0 },
        ...(v === 3 ? [] : [0,1].map(first => ({ sides:[v,3], first }))),
      ])
    : [{first:0}, {first:1}]
  const data = { start, timeMs, total: count*games.length, since: Date.now(), finished: [], live: [] }
  if (series) data.versions = Object.fromEntries(versions.map(v => [v, candidate.searchVersions[v]]))
  if (v6) data.method = review || native ? 'v0.6 终局复核' : 'v0.6 限时扩树'
  if (winRate) data.winRate = winRate
  if (distinctReview) data.distinctReview = true
  if (reviewVariant) Object.assign(data, { reviewVariant, method: candidate.reviewVariants[reviewVariant] })
  if (wideReplies) data.wideReplies = wideReplies
  if (opponentMs) data.opponentMs = opponentMs
  const budgets = v6
    ? [{ version: 6, timeMs, reviewRounds: review ? 'timed' : 0, wideReplies, winRate, distinctReview, reviewVariant },
       opponentMs ? { version: 6, timeMs: opponentMs, reviewRounds: 'timed' } : { version: 6 }]
    : [{ timeMs }, {}]
  let template = readFileSync(new URL(series ? './series.html' : './scoreboard.html', import.meta.url), 'utf8')
  if (native) {
    data.native = true
    data.opponentMs = timeMs
    for (const side of [0, 1]) budgets[side] = {version:6, timeMs, reviewRounds:'timed'}
    if (treeMs) {
      data.treeMs = budgets[0].treeMs = treeMs
      data.method = '扩树 ' + treeMs + ' ms 后复核'
    }
    if (adaptiveTree) {
      data.adaptiveTree = budgets[0].adaptiveTree = true
      data.method = '置换表 + 自适应扩树 ≤ ' + treeMs + ' ms'
    }
    if (mlmc) {
      data.mlmc = budgets[0].mlmc = true
      data.method = '置换表 + 多层蒙特卡洛复核'
    }
    if (openingMultiPV) {
      data.openingMultiPV = true
      data.method = '起始牌 MultiPV，之后沿用原版'
    }
    if (challenge) {
      data.challenge = budgets[0].challenge = true
      data.method = '挑战者复搜'
    }
    if (historyHeuristic) {
      data.historyHeuristic = budgets[0].historyHeuristic = true
      data.method = '历史启发'
    }
    if (adaptiveTree || mlmc) {
      budgets[0].transpositions = true
      budgets[1].transpositions = false
    }
    const label = challenge || historyHeuristic ? 'C++ ' + data.method : openingMultiPV ? 'C++ 选牌 MultiPV' : mlmc ? 'C++ 多层 MC' : adaptiveTree ? 'C++ 自适应' : treeMs ? 'C++ 扩树' : 'C++'
    template = template.replaceAll('限时组', label)
      .replaceAll('对照组', treeMs || mlmc || openingMultiPV || challenge || historyHeuristic ? 'C++ 原版' : 'JS')
  }
  const save = (name, text) => {
    const path = join(dir, name)
    writeFileSync(path + '.tmp', text)
    renameSync(path + '.tmp', path)
  }
  const log = join(dir, 'results.jsonl')
  writeFileSync(log, '', {flag:'wx'})
  let next = 0
  function publish() {
    data.updated = Date.now()
    const json = JSON.stringify(data).replaceAll('<', '\\u003c')
    save('match.js', 'window.updateBoard(' + json + ')')
    if (data.done || data.error) save('index.html', template.replace('/*SNAPSHOT*/', 'updateBoard(' + json + ')'))
  }
  save('index.html', template)
  const ticker = setInterval(publish, 400)
  const workers = []
  for (let table = 0; table < Math.min(tables, data.total); table++) {
    const w = new Worker(new URL(import.meta.url), {workerData:{url,timeMs,budgets,native,treeMs,mlmc,openingMultiPV,challenge,historyHeuristic}})
    workers.push(w)
    const dispatch = () => {
      if (next === data.total) return w.postMessage(null)
      const index = next++
      const game = { table, index, seed:start + Math.floor(index/games.length), ...games[index%games.length] }
      data.live[table] = {...game, history:[[0,0]], points:[0,0]}
      w.postMessage(game)
    }
    w.on('message', ({game, timing, seq}) => {
      data.live[table] = game
      if (!timing) return
      appendFileSync(log, JSON.stringify({...game,timing,seq}) + '\n')
      data.finished.push(game)
      data.live[table] = null
      if (data.finished.length === data.total) {
        data.done = true
        clearInterval(ticker)
        publish()
        console.log('完赛', data.finished.length, '局')
      }
      dispatch()
    })
    w.on('error', err => {
      data.error = String(err)
      clearInterval(ticker)
      publish()
      for (const worker of workers) worker.terminate()
      process.exitCode = 1
      console.error(err)
    })
    dispatch()
  }
  publish()
} else {
  const bots = [candidate, await import(workerData.url)]
  const frozen = workerData.mlmc || workerData.openingMultiPV || workerData.challenge || workerData.historyHeuristic
  const engines = [
    workerData.native && new NativeClient(process.env.HIMEJI_NATIVE),
    (workerData.treeMs || frozen) && new NativeClient(process.env.HIMEJI_RIVAL ||
      (frozen ? fileURLToPath(new URL('../build/native/himeji-v06', import.meta.url)) : process.env.HIMEJI_NATIVE)),
  ]
  parentPort.on('message', async game => {
    if (game === null) {
      await Promise.all(engines.filter(Boolean).map(e => e.close()))
      return parentPort.close()
    }
    let s = create({seed:game.seed,first:game.first})
    const timing = [], seq = []
    game.history = [[0,0]]
    const points = () => s.ps.map(p => score(p).total)
    while (s.phase !== 'done') {
      const who = s.p, turn = s.turn, bot = bots[who]
      Object.assign(game, {who,turn,points:points(),planning:Date.now()})
      parentPort.postMessage({game})
      const stats = {}
      const t = performance.now()
      const options = game.sides
        ? { version:game.sides[who], timeMs:workerData.timeMs || undefined, stats }
        : { ...workerData.budgets[who], stats }
      let path
      // In the opening experiment both seats play all later turns on the frozen engine.
      const opening = workerData.openingMultiPV && who === 0 && s.phase === 'start'
      const engine = workerData.openingMultiPV && !opening ? engines[1] : engines[who]
      if (engine) {
        const reply = await engine.request({op:'plan', state:publicState({...s,log:[]}),
          timeMs:options.timeMs, reviewRounds:options.reviewRounds, treeMs:options.treeMs,
          adaptiveTree:options.adaptiveTree, transpositions:options.transpositions, mlmc:options.mlmc,
          openingMultiPV:opening || undefined, challenge:options.challenge, historyHeuristic:options.historyHeuristic})
        if (workerData.challenge || workerData.historyHeuristic) {
          const v = reply.stats
          const validChallenge = options.challenge ? typeof v.challenged === 'boolean' : !('challenged' in v)
          const validHistory = options.historyHeuristic ? Number.isInteger(v.historyUpdates) : !('historyUpdates' in v)
          if (!validChallenge || !validHistory || (who === 1 && 'ttProbes' in v) || v.ttProbes ||
              ['stable','treeMs','corrections','openingRounds','openingLines'].some(k => k in v))
            throw Error('挑战者复搜和历史启发必须单独参赛，右侧必须使用冻结的 C++ 原版')
        }
        if (workerData.openingMultiPV) {
          const v = reply.stats
          if (opening) {
            if (!Number.isInteger(v.openingRounds) || v.openingLines !== (s.starts.length === 3 ? 6 : 2) ||
                typeof v.openingOriginal !== 'string' || !Number.isInteger(v.openingDepth) ||
                v.openingChanged !== (v.openingOriginal !== reply.path[0]))
              throw Error('实验方起始牌 MultiPV 统计与参赛设定不符')
          } else if (['ttProbes','stable','treeMs','corrections','openingRounds','openingLines'].some(k => k in v))
            throw Error('原版对手及选牌后双方必须使用冻结的 C++ 原版')
        }
        if (options.transpositions !== undefined && reply.stats.nodes &&
            (Boolean(reply.stats.ttProbes) !== options.transpositions ||
             ('stable' in reply.stats) !== Boolean(options.adaptiveTree) ||
             Number.isInteger(reply.stats.corrections) !== Boolean(options.mlmc)))
          throw Error('原生引擎的置换表、自适应扩树或多层复核配置与参赛设定不符')
        path = reply.path
        Object.assign(stats, reply.stats, {searchMs:reply.ms})
      } else path = bot.plan(s, 3, options)
      timing.push({who,turn,opening:s.phase==='start',ms:+(performance.now()-t).toFixed(3),...stats})
      if (!path.length) throw Error('无可用行动 '+game.seed)
      for (const [i,id] of path.entries()) {
        const before = s
        s = play(s,id)
        seq.push(id)
        if (i+2 < path.length && bot.revealed(before,s)) break
      }
      if (s.turn !== turn) game.history.push(points())
    }
    const {winner,by} = result(s)
    Object.assign(game, {turn:s.turn,points:points(),winner,by})
    parentPort.postMessage({game,timing,seq})
  })
}
