// Native C++17 executable. The data table is generated from the browser's card definitions.
import {execFileSync} from 'node:child_process'
import {existsSync, mkdirSync, renameSync, writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const dir = 'build/native'
mkdirSync(dir, {recursive: true})
const data = execFileSync(process.execPath, ['scripts/native-data.js'])
writeFileSync(dir + '/game_data.inc', data)

const sanitize = process.argv.includes('--sanitize')
const target = dir + '/himeji-ai' + (sanitize ? '-san' : '')
const compiler = process.env.CXX || (process.platform === 'darwin' ? 'clang++' : 'c++')
// Combining multiplication and addition changes close ties and entire subsequent rollouts.
const flags = ['-std=c++17', '-ffp-contract=off', '-Wall', '-Wextra', '-Wpedantic', '-I' + dir]
if (process.platform === 'darwin') {
  const sdk = execFileSync('xcrun', ['--show-sdk-path'], {encoding: 'utf8'}).trim()
  const headers = sdk + '/usr/include/c++/v1'
  if (existsSync(headers + '/vector')) flags.push('-isystem', headers)
}
flags.push(...sanitize ? ['-O1', '-g', '-fsanitize=address,undefined', '-fno-omit-frame-pointer'] : ['-O3', '-DNDEBUG'])
execFileSync(compiler, [...flags, 'cpp/game.cpp', 'cpp/search.cpp', 'cpp/bridge.cpp',
  '-o', target + '.' + process.pid], {stdio: 'inherit'})
renameSync(target + '.' + process.pid, target)
console.log('Built', target)
