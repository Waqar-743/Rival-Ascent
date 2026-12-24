// Packs dist/ into one offline HTML file and writes the service worker for hosted builds.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { createHash } from 'node:crypto'
const dist = 'dist'
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]))
const rel = (f) => relative(dist, f).replaceAll('\\', '/')
const files = walk(dist).filter((f) => !/sw\.js$/.test(f))
const b64 = (f) => readFileSync(f).toString('base64')
const mime = { woff2: 'font/woff2', webp: 'image/webp', svg: 'image/svg+xml', png: 'image/png', avif: 'image/avif' }

let html = readFileSync(join(dist, 'index.html'), 'utf8')
const js = files.filter((f) => f.endsWith('.js'))
if (js.length !== 1) throw new Error('expected one JS chunk, got ' + js.map(rel))
let css = files.filter((f) => f.endsWith('.css')).map((f) => readFileSync(f, 'utf8')).join('\n')
const inlined = new Set()
css = css.replace(/url\((['"]?)([^'")]+)\1\)/g, (all, _q, u) => {
  if (u.startsWith('data:')) return all
  const name = u.split(/[?#]/)[0].split('/').pop()
  const f = files.find((x) => rel(x).endsWith('/' + name))
  if (!f) throw new Error('css asset missing: ' + u)
  inlined.add(f)
  return `url(data:${mime[name.split('.').pop()]};base64,${b64(f)})`
})
html = html.replace(/<script type="module"[^>]*><\/script>/, '').replace(/<link rel="(stylesheet|modulepreload)"[^>]*>/g, '').replace(/<link rel="manifest"[^>]*>/, '')
  .replace('href="./icon.svg"', () => `href="data:image/svg+xml;base64,${b64(join(dist, 'icon.svg'))}"`)
const assets = files.filter((f) => rel(f).startsWith('assets/') && !/\.(js|css)$/.test(f) && !inlined.has(f))
const tags = assets.map((f) => `<script type="application/octet-stream" id="asset:${rel(f).split('/').pop()}">${b64(f)}</script>`).join('\n')
const code = readFileSync(js[0], 'utf8').replaceAll('</script', '<\\/script')
html = html.replace('</head>', () => `<style>${css}</style></head>`).replace('</body>', () => `${tags}\n<script type="module">${code}</script></body>`)
writeFileSync('../Rival Ascent 3D.html', html)

const list = ['./', ...files.map(rel)]
const version = createHash('sha1').update(files.map((f) => readFileSync(f)).reduce((a, b) => Buffer.concat([a, b]), Buffer.alloc(0))).digest('hex').slice(0, 10)
writeFileSync(join(dist, 'sw.js'), `const C='rival-ascent-${version}',F=${JSON.stringify(list)};
self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(F)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('rival-ascent-')&&x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{if(e.request.method==='GET'&&new URL(e.request.url).origin===location.origin)e.respondWith(caches.match(e.request,{ignoreSearch:true}).then(r=>r||fetch(e.request)))});
`)
const mb = (n) => (n / 1048576).toFixed(2) + ' MB'
console.log('dist', mb(files.reduce((n, f) => n + statSync(f).size, 0)), '| single file', mb(statSync('../Rival Ascent 3D.html').size))
