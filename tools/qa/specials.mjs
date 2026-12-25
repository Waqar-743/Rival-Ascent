// node tools/qa/specials.mjs <url> <outdir> [ids] : each special as the player sees it, then the same instants from all round.
import { chromium } from 'playwright-core'
import sharp from 'sharp'
import { mkdirSync } from 'node:fs'
const [url, out, ids = 'ember,tide,nova,basalt,kite,rime,brass,pollen,dusk,veil,flare,slate'] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
const p = await b.newPage({ viewport: { width: 1280, height: 720 } })
p.on('pageerror', (e) => console.log('ERR', e.message))
await p.goto(url + '#test'); await p.waitForFunction(() => window.__game?.flow === 'title', null, { timeout: 40000 }); await p.keyboard.press('Enter')
const W = 480, H = 270
// The live camera, frame by frame, from the button press.
async function film(id) {
  const cells = []
  for (let i = 0; i < 16; i++) {
    const d = await p.evaluate(() => { __game.advance(0.15); __game.stage.render(0); return __game.stage.renderer.domElement.toDataURL('image/jpeg', 0.9).split(',')[1] })
    cells.push({ input: await sharp(Buffer.from(d, 'base64')).resize(W, H).toBuffer(), left: (i % 4) * W, top: Math.floor(i / 4) * H })
  }
  await sharp({ create: { width: W * 4, height: H * 4, channels: 3, background: '#222' } }).composite(cells).jpeg({ quality: 88 }).toFile(`${out}/${id}-film.jpg`)
}
const filmOnly = process.argv[5] === 'film'
for (const id of ids.split(',')) {
  await p.evaluate((id) => __game.begin({ mode: 'versus', difficulty: 0, player: id, rival: id === 'ember' ? 'nova' : 'ember', arena: 'bluff' }), id)
  await p.waitForFunction(() => __game.flow === 'walkout', null, { timeout: 120000 })
  await p.evaluate(() => { window.requestAnimationFrame = () => 0; __game.director.skip() })
  await p.evaluate(() => { for (let i = 0; i < 40 && __game.match?.phase !== 'fight'; i++) __game.advance(0.25) })
  const shots = []
  const grab = async (col, row, label) => { const d = await p.evaluate(() => { __game.stage.render(0); return __game.stage.renderer.domElement.toDataURL('image/jpeg', 0.9).split(',')[1] }); shots.push({ input: await sharp(Buffer.from(d, 'base64')).resize(W, H).toBuffer(), left: col * W, top: row * H }) }
  await p.evaluate((id) => { const [a, r] = __game.match.fighters; a.energy = 100; const gap = { rime: 2.7, dusk: 2.7, veil: 1.9, flare: 2.1 }[id] ?? 1.3; a.pos.x = -gap / 2; r.pos.x = gap / 2; a.pos.z = r.pos.z = 0; __game.advance(0.6) }, id)
  await p.keyboard.down('KeyU'); await p.evaluate(() => __game.advance(0.017)); await p.keyboard.up('KeyU')
  if (filmOnly) { await film(id); console.log(id); continue }
  const marks = { veil: [0.16, 0.3, 0.4, 0.5, 0.64, 0.73, 0.8], flare: [0.15, 0.31, 0.45, 0.58, 0.66, 0.71, 0.74, 0.82], slate: [0.12, 0.35, 0.54, 0.66, 0.78, 0.85] }[id] ?? [0.16, 0.36, 0.52, 0.68, 0.84]
  for (let i = 0; i < marks.length; i++) {
    const u = await p.evaluate((u) => { const a = __game.match.fighters[0]; for (let i = 0; i < 400 && a.attack && a.attack.u < u; i++) __game.advance(0.017); return a.attack?.u }, marks[i])
    await grab(0, i)
    for (let k = 0; k < 3; k++) {
      await p.evaluate((k) => { const g = __game, c = g.stage.camera, [a, r] = g.match.fighters.map((f) => f.pos), x = (a.x + r.x) / 2, z = (a.z + r.z) / 2, t = [0.8, 2.2, 4][k]; if (!k) window.__cam = [c.position.clone(), c.quaternion.clone(), c.fov]; c.position.set(x + 5 * Math.sin(t), 1.7, z + 5 * Math.cos(t)); c.lookAt(x, 1, z); c.fov = 38; c.near = 0.1; c.updateProjectionMatrix(); c.updateMatrixWorld() }, k)
      await grab(k + 1, i)
    }
    await p.evaluate(() => { const c = __game.stage.camera, s = window.__cam; c.position.copy(s[0]); c.quaternion.copy(s[1]); c.fov = s[2]; c.updateProjectionMatrix() })
    if (u === undefined) console.log(id, 'ended before', marks[i])
  }
  await sharp({ create: { width: W * 4, height: H * marks.length, channels: 3, background: '#222' } }).composite(shots).jpeg({ quality: 88 }).toFile(`${out}/${id}.jpg`)
  console.log(id, 'hp', await p.evaluate(() => __game.match.fighters.map((f) => f.hp)))
}
await b.close()
