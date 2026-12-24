// node tools/tour.mjs <url> <outdir>: live fights in every arena, plus phone view.
import { chromium } from 'playwright-core'
const [url, out] = process.argv.slice(2)
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
const open = async (o) => { const p = await (await b.newContext(o)).newPage(); p.on('pageerror', (e) => console.log('ERR', e.message)); await p.goto(url + '#test'); await p.waitForFunction(() => window.__game?.flow === 'title', null, { timeout: 30000 }); return p }
const p = await open({ viewport: { width: 1280, height: 720 } })
await p.keyboard.press('Enter')
const cards = [['ember', 'kite', 'shrine'], ['nova', 'basalt', 'fuji'], ['tide', 'ember', 'falls'], ['kite', 'nova', 'bluff'], ['basalt', 'tide', 'cinder'], ['nova', 'nova', 'falls']]
for (const [player, rival, arena] of cards) {
  await p.evaluate((c) => window.__game.begin({ mode: 'single', difficulty: 2, ...c }), { player, rival, arena })
  await p.waitForFunction(() => window.__game.flow === 'walkout', null, { timeout: 20000 })
  await p.evaluate(() => window.__game.director.skip()); await p.waitForFunction(() => window.__game.flow === 'match')
  await p.evaluate(() => { window.__game.advance(2.4); for (const f of window.__game.match.fighters) f.energy = 100 })
  await p.waitForFunction(() => { const [a, c] = window.__game.match.fighters; return Math.hypot(a.pos.x - c.pos.x, a.pos.z - c.pos.z) < 1.6 }, null, { timeout: 15000 }).catch(() => console.log('no contact', arena))
  await p.keyboard.down('KeyE'); await p.waitForTimeout(50); await p.keyboard.up('KeyE')
  for (let i = 0; i < 2; i++) { await p.waitForTimeout(i ? 650 : 620); await p.screenshot({ path: `${out}/${arena}-${player}-${i}.jpg`, type: 'jpeg', quality: 85 }) }
}
await p.context().close()
const m = await open({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
await m.touchscreen.tap(400, 200); await m.waitForTimeout(900); await m.screenshot({ path: `${out}/zphone-0.jpg`, type: 'jpeg' })
await m.evaluate(() => window.__game.begin({ mode: 'single', difficulty: 1, player: 'kite', rival: 'basalt', arena: 'bluff' }))
await m.waitForFunction(() => window.__game.flow === 'walkout', null, { timeout: 20000 }); await m.evaluate(() => window.__game.director.skip()); await m.waitForTimeout(3500)
await m.screenshot({ path: `${out}/zphone-1.jpg`, type: 'jpeg' })
await b.close()
