// node tools/playtest.mjs <outdir>: opens the packed offline file and plays a full single fight.
import { chromium } from 'playwright-core'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const out = process.argv[2]
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] })
const ctx = await b.newContext({ viewport: { width: 1280, height: 720 }, offline: !process.argv[3] })
const p = await ctx.newPage()
const errors = []
p.on('pageerror', (e) => { errors.push(e.message); console.log('ERR', e.message, e.stack?.split('\n')[1]) })
p.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.log(m.type(), m.text().slice(0, 300)))
let n = 0
const shot = async (name) => { await p.screenshot({ path: `${out}/${String(n++).padStart(2, '0')}-${name}.jpg`, type: 'jpeg', quality: 82 }) }
const flow = () => p.evaluate(() => window.__game?.flow)
const until = async (f, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if ((await flow()) === f) return true; await p.waitForTimeout(100) } console.log('TIMEOUT waiting for', f, 'still', await flow()); return false }
const t0 = Date.now()
await p.goto((process.argv[3] ?? pathToFileURL(resolve('../Rival Ascent 3D.html')).href) + '#test')
await until('title', 30000); console.log('title after', Date.now() - t0, 'ms')
await p.waitForTimeout(1500); await shot('title')
await p.keyboard.press('Enter'); await p.waitForTimeout(1500); await shot('menu')
await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await p.waitForTimeout(2500); await shot('fighter')
for (let i = 0; i < 4 && (await flow()) === 'menu'; i++) { await p.keyboard.press('Enter'); await p.waitForTimeout(1500); await shot('step' + i) }
await until('walkout', 15000); await p.waitForTimeout(2500); await shot('walkout')
await p.keyboard.press('Enter'); await p.waitForTimeout(600)
await until('match', 14000); await p.waitForTimeout(700); await shot('round')
await p.waitForTimeout(1900)
const fps = p.evaluate(() => new Promise((r) => { const d = []; let l = performance.now(); const f = (t) => { d.push(t - l); l = t; d.length < 900 ? requestAnimationFrame(f) : (d.sort((a, b) => a - b), r({ avg: 1000 / (d.reduce((a, b) => a + b) / d.length), p95ms: d[Math.floor(d.length * 0.95)], p99ms: d[Math.floor(d.length * 0.99)] })) }; requestAnimationFrame(f) }))
const key = async (k, ms = 60) => { await p.keyboard.down(k); await p.waitForTimeout(ms); await p.keyboard.up(k) }
await p.keyboard.down('ArrowRight'); await p.waitForTimeout(700); await shot('advance'); await p.keyboard.up('ArrowRight')
await p.keyboard.down('KeyD'); await p.waitForTimeout(560); await shot('charge'); await p.waitForTimeout(90); await p.keyboard.up('KeyD'); await p.waitForTimeout(330); await shot('kick')
for (let i = 0; i < 70 && (await flow()) === 'match'; i++) {
  const d = await p.evaluate(() => { const m = window.__game.match, [a, c] = m.fighters; return { d: Math.hypot(a.pos.x - c.pos.x, a.pos.z - c.pos.z), e: a.energy, phase: m.phase } })
  if (d.d > 1.3) await key('ArrowRight', 160)
  else await key(d.e >= 100 ? 'KeyE' : ['KeyS', 'KeyS', 'KeyS', 'KeyD', 'KeyA'][i % 5], 45)
  await p.waitForTimeout(130)
  if (i % 9 === 4) await shot('fight')
}
console.log('fps', JSON.stringify(await fps), JSON.stringify(await p.evaluate(() => { const i = window.__game.stage.renderer.info; return { calls: i.render.calls, tris: i.render.triangles, q: window.__game.stage.quality } })))
await p.keyboard.press('Escape'); await p.waitForTimeout(500); await shot('pause'); await p.keyboard.press('Escape'); await p.waitForTimeout(300)
for (let i = 0; i < 40 && (await flow()) === 'match'; i++) { await p.evaluate(() => { const f = window.__game.match.fighters; f[1].hp = Math.min(f[1].hp, 4) }); await key('ArrowRight', 260); await key('KeyS'); await p.waitForTimeout(250) }
console.log('after ko flow', await flow(), JSON.stringify(await p.evaluate(() => window.__game.match?.wins)))
await until('replay', 12000); await p.waitForTimeout(1600); await shot('replay')
await until('victory', 12000); await p.waitForTimeout(2200); await shot('victory')
await until('result', 12000); await p.waitForTimeout(900); await shot('result')
console.log('errors', errors.length)
await b.close()
