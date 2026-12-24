// node tools/qa/special-fps.mjs <url/#test> [ids] : frame times before and during each fighter's special.
import { chromium } from 'playwright-core'
const [url, ids = 'ember,nova,brass,ember'] = process.argv.slice(2)
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
for (const vp of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
  const p = await b.newPage({ viewport: vp })
  p.on('pageerror', (e) => console.log('ERR', e.message))
  await p.goto(url); await p.waitForFunction(() => window.__game?.flow === 'title', null, { timeout: 60000 }); await p.keyboard.press('Enter')
  for (const id of ids.split(',')) {
    await p.evaluate((id) => __game.begin({ mode: 'versus', difficulty: 0, player: id, rival: 'kite', arena: 'bluff' }), id)
    await p.waitForFunction(() => __game.flow === 'walkout', null, { timeout: 40000 }); await p.evaluate(() => __game.director.skip())
    await p.waitForFunction(() => __game.match?.phase === 'fight', null, { timeout: 40000 }); await p.waitForTimeout(1500)
    const run = (key) => p.evaluate((key) => new Promise((res) => {
      const programs = () => __game.stage.renderer.info.programs.length
      const [a, z] = __game.match.fighters; a.energy = 100; a.pos.x = -0.7; z.pos.x = 0.7; a.pos.z = z.pos.z = 0
      const t0 = performance.now(), p0 = programs(), gaps = []; let last = t0, used = false
      const f = () => { const t = performance.now(); gaps.push([Math.round(t - last), Math.round(t - t0)]); last = t; used ||= a.attack?.slot === 'special'; if (t - t0 < 2000) requestAnimationFrame(f); else res({ fps: +(gaps.length / 2).toFixed(1), worst: gaps.sort((x, y) => y[0] - x[0]).slice(0, 3).map((g) => g.join('@')), used, newPrograms: programs() - p0 }) }
      if (key) { dispatchEvent(new KeyboardEvent('keydown', { code: key })); setTimeout(() => dispatchEvent(new KeyboardEvent('keyup', { code: key })), 90) }
      requestAnimationFrame(f)
    }), key)
    console.log(vp.width, id, 'idle', JSON.stringify(await run('')), 'special', JSON.stringify(await run('KeyU')))
  }
  await p.close()
}
await b.close()
