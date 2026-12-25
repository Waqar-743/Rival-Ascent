// node tools/qa/full.mjs <outdir> [url]: every fighter and every arena, live, in the packed offline file.
import { launch, quick } from './browser.mjs'
import { mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
const [out, url = pathToFileURL('../Rival Ascent 3D.html').href] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const b = await launch()
const c = await b.newContext({ viewport: { width: 1280, height: 720 }, offline: true })
const p = await c.newPage()
let errors = 0
p.on('pageerror', (e) => { errors++; console.log('ERR', e.message) })
p.on('console', (m) => m.type() === 'error' && (errors++, console.log('CONSOLE', m.text().slice(0, 200))))
await p.goto(url + '#test'); await p.waitForFunction(() => window.__game?.flow === 'title', null, { timeout: 300000 }); await quick(p); await p.keyboard.press('Enter')
const all = [['rime', 'brass', 'harvest'], ['brass', 'dusk', 'relay'], ['pollen', 'rime', 'spire'], ['dusk', 'pollen', 'floe'], ['ember', 'rime', 'shrine'], ['tide', 'brass', 'fuji'], ['nova', 'pollen', 'falls'], ['basalt', 'dusk', 'bluff'], ['kite', 'kite', 'cinder'], ['veil', 'slate', 'shrine'], ['flare', 'flare', 'bluff'], ['slate', 'veil', 'fuji']]
const only = process.argv[4]?.split(',')
const cards = only ? all.filter((q) => only.includes(q[0])) : all
for (const [player, rival, arena] of cards) {
  await p.evaluate((q) => window.__game.begin({ mode: 'single', difficulty: 2, ...q }), { player, rival, arena })
  await p.waitForFunction(() => window.__game.flow === 'walkout', null, { timeout: 300000 })
  await p.waitForTimeout(2600); await p.screenshot({ path: `${out}/${player}-0walk.jpg`, type: 'jpeg', quality: 85 })
  await p.evaluate(() => window.__game.director.skip()); await p.waitForFunction(() => window.__game.flow === 'match'); await p.evaluate(() => window.__game.advance(2.4))
  await p.evaluate(() => { const g = window.__game, [a, r] = g.match.fighters; a.hp = r.hp = 100; a.energy = 100; window.__f = []; window.__dc = 0; let l = performance.now(); const id = ++window.__run || (window.__run = 1); const f = (t) => { if (id !== window.__run) return; window.__f.push(t - l); l = t; window.__dc = Math.max(window.__dc, g.stage.renderer.info.render.calls); requestAnimationFrame(f) }; requestAnimationFrame(f) })
  await p.waitForFunction(() => { const [a, r] = window.__game.match.fighters; return a.mode === 'free' && Math.hypot(a.pos.x - r.pos.x, a.pos.z - r.pos.z) < 1.9 }, null, { timeout: 9000 }).catch(() => {})
  await p.keyboard.down('KeyE'); await p.waitForTimeout(60); await p.keyboard.up('KeyE')
  await p.waitForTimeout(620); await p.screenshot({ path: `${out}/${player}-1special.jpg`, type: 'jpeg', quality: 85 })
  for (const k of ['KeyS', 'KeyD', 'KeyA', 'KeyS', 'KeyS', 'KeyS', 'KeyD']) { await p.keyboard.down(k); await p.waitForTimeout(70); await p.keyboard.up(k); await p.waitForTimeout(430) }
  const r = await p.evaluate(() => { window.__run++; const f = window.__f.slice(5).filter((x) => x < 1000).sort((x, y) => x - y); return { fps: +(1000 / (f.reduce((s, x) => s + x, 0) / f.length)).toFixed(1), p95: +f[Math.floor(f.length * 0.95)].toFixed(1), calls: window.__dc, q: window.__game.stage.quality } })
  await p.evaluate(() => { const g = window.__game; g.match.fighters[1].hp = 1; g.match.wins[0] = g.config.target - 1 })
  const t = Date.now(); let flow = ''
  while (Date.now() - t < 45000) { flow = await p.evaluate(() => window.__game.flow); if (flow === 'victory' || flow === 'result') break; if (flow === 'match') { await p.keyboard.press('KeyS', { delay: 40 }) } await p.waitForTimeout(180) }
  await p.waitForTimeout(1900); await p.screenshot({ path: `${out}/${player}-2end.jpg`, type: 'jpeg', quality: 85 })
  console.log(player, 'v', rival, arena, JSON.stringify(r), 'end:', flow)
}
console.log('errors', errors); await b.close()
