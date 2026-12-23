// GitHub project Pages shares an origin with other projects. Keep URLs and offline caches scoped.
import { build } from 'vite'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { render } from '../site/pages/index.mjs'

const base = '/tevin-mind/'
const origin = 'https://pages.xiaotangtevin.top'
const outDir = '.pages-build' + base
const write = (file, data) => writeFileSync(outDir + file, data)
const read = file => readFileSync(outDir + file, 'utf8')

await build({
  mode: 'pages', base, publicDir: false, build: { outDir, emptyOutDir: true },
  plugins: [{
    name: 'pages-app',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return html.replace('<html lang="en">', '<html lang="zh-CN">')
          .replace(/<title>[\s\S]*?(?=<script src="\/theme.js")/,
          '<title>Tevin Mind</title><meta name="robots" content="noindex, follow" />')
          .replace(/<noscript>[\s\S]*?<\/noscript>/, '<noscript>请启用 JavaScript · Please enable JavaScript</noscript>')
          .replaceAll('href="/', 'href="%BASE_URL%').replace('src="/theme.js"', 'data-vite-ignore src="%BASE_URL%theme.js"')
      },
    },
  }],
})
mkdirSync(outDir + 'app')
mkdirSync(outDir + 'en')
renameSync(outDir + 'index.html', outDir + 'app/index.html')
const resources = ['apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'favicon.svg', 'theme.js']
for (const name of resources) copyFileSync('public/' + name, outDir + name)
const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'))
Object.assign(manifest, {
  name: 'Tevin Mind', short_name: 'Tevin Mind', description: '本地优先的思维导图工具 · Local-first mind mapping',
  start_url: base + 'app/', scope: base,
})
for (const icon of manifest.icons) icon.src = base + icon.src.slice(1)
write('manifest.webmanifest', JSON.stringify(manifest, null, 2))
const assets = readdirSync(outDir + 'assets').map(file => 'assets/' + file)
const precache = ['app/', 'manifest.webmanifest', ...resources, ...assets].map(path => base + path)
const hash = createHash('sha256').update(JSON.stringify(precache)).update(read('app/index.html'))
for (const file of [...resources, 'manifest.webmanifest']) hash.update(readFileSync(outDir + file))
write('sw.js', readFileSync('public/sw.js', 'utf8')
  .replace('/*__PRECACHE__*/ []', JSON.stringify(precache)).replace('__BUILD__', hash.digest('hex').slice(0, 12)))
for (const lang of ['zh', 'en']) {
  write(lang === 'zh' ? 'index.html' : 'en/index.html', render(lang, base, origin))
  for (const view of ['canvas', 'outline']) {
    const file = view + '-' + lang + '.png'
    copyFileSync('docs/screenshots/' + file, outDir + file)
  }
  const example = 'sound-walk-' + lang + '.json'
  copyFileSync('examples/' + example, outDir + example)
}
copyFileSync('site/pages/style.css', outDir + 'style.css')
write('.nojekyll', '')
console.log('Pages ready in ' + outDir)
