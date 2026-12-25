// node tools/qa/soak.mjs [rounds] [url] : many matches in a row in one page. Reports crashes, page errors and growing memory.
import { pathToFileURL } from 'node:url'
import { launch, quick } from './browser.mjs'
const [rounds = '3', url = pathToFileURL('../Rival Ascent 3D.html').href] = process.argv.slice(2)
const b = await launch(), p = await (await b.newContext({ viewport: { width: 1280, height: 720 }, offline: true })).newPage(), t0 = Date.now()
let bad = 0
p.on('crash', () => { console.log('CRASH'); process.exit(1) })
p.on('pageerror', (e) => { bad++; console.log('ERR', e.message) })
await p.goto(url + '#test'); await p.waitForFunction(() => window.__game?.flow === 'title', null, { timeout: 300000 }); await quick(p); await p.keyboard.press('Enter')
const cdp = await p.context().newCDPSession(p), start = []
const ids = ['ember', 'tide', 'nova', 'basalt', 'kite', 'rime', 'brass', 'pollen', 'dusk', 'veil', 'flare', 'slate'], arenas = ['shrine', 'fuji', 'falls', 'bluff', 'cinder', 'relay', 'spire', 'floe', 'harvest']
const n = ids.length
for (let i = 0; i < rounds * n; i++) {
  const [player, rival, arena] = [ids[i % n], ids[(i + 1 + (i / n | 0)) % n], arenas[(i * 4) % 9]]
  await p.evaluate((c) => void __game.begin({ mode: 'versus', difficulty: 0, ...c }), { player, rival, arena })
  await p.waitForFunction(() => __game.flow === 'walkout', null, { timeout: 300000 }); await p.evaluate(() => __game.director.skip())
  await p.waitForFunction(() => __game.match?.phase === 'fight', null, { timeout: 60000 })
  await p.evaluate(() => { __game.match.fighters[0].energy = 100; window.__used = false; clearInterval(window.__iv); window.__iv = setInterval(() => { window.__used ||= __game.match?.fighters[0].attack?.slot === 'special' }, 5) })
  await p.keyboard.press('KeyU', { delay: 60 }); await p.waitForTimeout(1500)
  await cdp.send('HeapProfiler.collectGarbage')
  const h = await cdp.send('Runtime.getHeapUsage'), m = await p.evaluate(() => ({ used: window.__used, ...__game.stage.renderer.info.memory, programs: __game.stage.renderer.info.programs.length })), mb = Math.round((h.usedSize + (h.backingStorageSize ?? 0)) / 1e6)
  if (i < n) start.push(mb)
  if (!m.used) bad++
  console.log(`${Math.round((Date.now() - t0) / 1000)} s  ${i + 1}  ${player} against ${rival} in ${arena}: special ${m.used ? 'works' : 'MISSING'}, ${mb} MB, ${m.textures} textures, ${m.geometries} shapes, ${m.programs} programs`)
}
await b.close(); console.log(bad ? bad + ' PROBLEMS' : 'ALL OK'); process.exit(bad ? 1 : 0)
