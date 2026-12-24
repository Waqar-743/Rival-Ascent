// Plays the web build, publishes a newer version on the same address and comes back, as on GitHub Pages.
//   npm run build && node tools/qa/update.mjs
import { createServer } from 'node:http'
import { readFileSync, readdirSync } from 'node:fs'
import { extname } from 'node:path'
import { launch } from './browser.mjs'

const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.png': 'image/png', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2' }
const one = new Map([...readdirSync('dist').filter((f) => f !== 'assets'), ...readdirSync('dist/assets').map((f) => 'assets/' + f)].map((f) => [f, readFileSync('dist/' + f)]))
if (process.argv[2]) one.set('sw.js', readFileSync(process.argv[2])) // try another worker
// The newer version: another program and another picture, both under new names. The old names are gone from the server.
const script = [...one.keys()].find((f) => /^assets\/index-.*\.js$/.test(f)), sky = [...one.keys()].find((f) => /^assets\/fuji-sky/.test(f))
const rename = (s) => s.replaceAll(script, 'assets/index-NEWER000.js').replaceAll(sky.slice(7), 'fuji-sky-NEWER000.avif')
const two = new Map([...one].map(([f, b]) => [rename(f), /\.(js|html)$/.test(f) ? Buffer.from(rename(String(b)).replace(/rival-ascent-[0-9a-f]{10}|(?<=VERSION = ')[0-9a-f]{10}/, (v) => v.slice(0, -5) + 'newer')) : b]))
two.set('assets/index-NEWER000.js', Buffer.concat([two.get('assets/index-NEWER000.js'), Buffer.from('\nwindow.newer=true')]))

let site = one, asked = []
const server = createServer((q, r) => {
  const f = decodeURIComponent(q.url.split('?')[0]).replace(/^\/game\//, '') || 'index.html', b = site.get(f)
  asked.push(f)
  r.writeHead(b ? 200 : 404, b ? { 'cache-control': 'max-age=600', 'content-type': mime[extname(f)] ?? 'application/octet-stream' } : {}).end(b)
}).listen(0, '127.0.0.1')
await new Promise((ok) => server.once('listening', ok))
const url = `http://127.0.0.1:${server.address().port}/game/#test`

const browser = await launch(), context = await browser.newContext({ viewport: { width: 960, height: 540 } }), bad = []
const check = (ok, text) => { console.log(ok ? 'ok  ' : 'BAD ', text); if (!ok) bad.push(text) }
const open = async () => {
  const p = await context.newPage(), errors = []
  p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await p.goto(url).catch((e) => errors.push(e.message))
  const runs = await p.waitForFunction(() => window.__game, null, { timeout: 90000 }).then(() => true, () => false)
  return { p, runs, errors, newer: await p.evaluate(() => !!window.newer).catch(() => false) }
}
const stored = (p) => p.evaluate(async () => { await navigator.serviceWorker.ready; const out = {}; for (const k of await caches.keys()) out[k] = (await (await caches.open(k)).keys()).length; return out })
const until = async (p, test) => { for (let i = 0; i < 120; i++) { const s = await stored(p); if (test(s)) return s; await p.waitForTimeout(500) } return stored(p) }
const total = one.size // all files and './', without the worker

let v = await open()
check(v.runs && !v.newer, 'the first version starts')
await until(v.p, (s) => Object.values(s)[0] === total)
await v.p.close()

site = two; asked = []
v = await open()
check(v.runs, 'the game starts after an update')
const s = await until(v.p, (s) => Object.entries(s).some(([k, n]) => k.endsWith('newer') && n === total))
check(Object.keys(s).some((k) => k.endsWith('newer')), 'the newer version is stored: ' + JSON.stringify(s))
await v.p.waitForTimeout(1500)
check(await v.p.evaluate((f) => fetch(f).then((r) => r.ok), sky), 'the open page still finds a file of its own version')
check(asked.filter((f) => f.startsWith('assets/')).length <= 4, 'only changed files are downloaded: ' + asked.filter((f) => f.startsWith('assets/')).join(' '))
await v.p.close()

v = await open()
check(v.runs && v.newer, 'the next visit shows the newer version ' + v.errors.slice(0, 2).join(' | '))
if (v.runs) check(Object.keys(await until(v.p, (s) => Object.keys(s).length === 1)).length === 1, 'the older version is removed')
await v.p.close()

await context.setOffline(true); server.close(); server.closeAllConnections()
v = await open()
check(v.runs && v.newer && !v.errors.length, 'it starts without internet ' + v.errors.slice(0, 2).join(' | '))
await browser.close()
console.log(bad.length ? bad.length + ' BAD' : 'ALL OK')
process.exit(bad.length ? 1 : 0)
