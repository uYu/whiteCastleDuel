import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const read = (path) => readFileSync(path, 'utf8')
const data = JSON.parse(read('data.json'))
writeFileSync('web/data.js', 'export const data = ' + JSON.stringify(data) + '\n')

// The small dependency graph uses named imports only, in dependency order.
// File URLs cannot rely on an HTTP module loader, so inline the script and art.
const art = {}
for (const f of readdirSync('web/art')) {
  if (!/\.(jpg|png)$/.test(f)) continue
  art[f] =
    'data:image/' +
    (f.endsWith('jpg') ? 'jpeg' : 'png') +
    ';base64,' +
    readFileSync('web/art/' + f).toString('base64')
}
const code = ['data', 'engine', 'policy-weights', 'policy', 'bot', 'art', 'guidance', 'motion', 'opponent', 'summary', 'app']
  .map((m) =>
    read('web/' + m + '.js')
      .replace(/^import\s*\{[^}]+\}\s*from\s*['"][^'"]+['"];?/gm, '')
      .replace(/^export /gm, ''),
  )
  .join('\n')
const css = read('web/style.css').replace(/url\(['"]?art\/([\w.]+)['"]?\)/g, (_, name) => {
  const url = art[name]
  if (!url) throw Error('找不到图片 ' + name)
  delete art[name]
  return 'url(' + url + ')'
})
const html = read('web/index.html')
  .replace(/<link rel="stylesheet" href="style.css"\s*\/?>/, () => '<style>' + css + '</style>')
  .replace(
    '<script type="module" src="app.js"></script>',
    () => '<script type="module">const embedded=' + JSON.stringify(art) + ';\n' + code + '</script>',
  )
if (!html.includes('const embedded=') || !html.includes('<style>')) throw Error('离线版打包失败')
writeFileSync('姬路城对决.html', html)
