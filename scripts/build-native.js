// Native C++17 executable. The data table is generated from the browser's card definitions.
import {execFileSync} from 'node:child_process'
import {existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const dir = 'build/native'
mkdirSync(dir, {recursive: true})
const data = execFileSync(process.execPath, ['scripts/native-data.js'])
writeFileSync(dir + '/game_data.inc', data)

const sanitize = process.argv.includes('--sanitize')
const pgo = process.argv.includes('--pgo')
if (sanitize && pgo) throw Error('Choose either --sanitize or --pgo')
const target = dir + '/himeji-ai' + (sanitize ? '-san' : pgo ? '-pgo' : '')
const compiler = process.env.CXX || (pgo || process.platform === 'darwin' ? 'clang++' : 'c++')
// Combining multiplication and addition changes close ties and entire subsequent rollouts.
const flags = ['-std=c++17', '-ffp-contract=off', '-Wall', '-Wextra', '-Wpedantic', '-I' + dir]
if (process.platform === 'darwin') {
  const sdk = execFileSync('xcrun', ['--show-sdk-path'], {encoding: 'utf8'}).trim()
  const headers = sdk + '/usr/include/c++/v1'
  if (existsSync(headers + '/vector')) flags.push('-isystem', headers)
}
flags.push(...sanitize ? ['-O1', '-g', '-fsanitize=address,undefined', '-fno-omit-frame-pointer'] : ['-O3', '-DNDEBUG'])
function compile(output, extra = []) {
  execFileSync(compiler, [...flags, ...extra, 'cpp/game.cpp', 'cpp/search.cpp', 'cpp/bridge.cpp',
    '-o', output], {stdio: 'inherit'})
}
const temporary = target + '.' + process.pid
if (pgo) {
  // Collect Clang execution counts on short self-play games, with fixed weights.
  const work = mkdtempSync(resolve(dir, 'profile-'))
  try {
    compile(work + '/engine', ['-fprofile-instr-generate'])
    const input = [0, 1].map(first => JSON.stringify({
      op:'selfplay', seed:95201 + first, first, promo:!!first, policy:true, reviewRounds:8,
    })).join('\n') + '\n'
    const raw = work + '/games.profraw', profile = work + '/games.profdata'
    const lines = execFileSync(work + '/engine', [], {
      input, encoding:'utf8', env:{...process.env, LLVM_PROFILE_FILE:raw},
    }).trim().split('\n')
    if (lines.length !== 2 || lines.some(line => !JSON.parse(line).moves?.length))
      throw Error('Self-play profiling failed')
    const tool = process.platform === 'darwin' ? ['xcrun', 'llvm-profdata'] : ['llvm-profdata']
    execFileSync(tool[0], [...tool.slice(1), 'merge', '-o', profile, raw], {stdio:'inherit'})
    compile(temporary, ['-fprofile-instr-use=' + profile, '-flto'])
  } finally {
    rmSync(work, {recursive:true, force:true})
  }
} else compile(temporary)
renameSync(temporary, target)
console.log('Built', target)
