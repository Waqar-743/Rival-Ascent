// node tools/qa/arenas.mjs <url> <outdir> [ids]: every place as seen in a fight, plus a full look around from the middle of the ring.
import { chromium } from 'playwright-core'
import sharp from 'sharp'
import { mkdirSync } from 'node:fs'
const [url, out, ids = 'shrine,fuji,falls,bluff,cinder,relay,spire,floe,harvest', pair = 'ember,nova'] = process.argv.slice(2)
const [player, rival] = pair.split(',')
mkdirSync(out, { recursive: true })
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] })
const p = await (await b.newContext({ viewport: { width: 1280, height: 720 } })).newPage()
p.on('pageerror', (e) => console.log('PAGE ERROR', e.message))
p.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.log(m.type(), m.text().slice(0, 600)))
await p.goto(url.replace(/#.*$/, '') + '#test')
await p.waitForFunction(() => window.__game?.flow === 'title', null, { timeout: 90000 })
await p.keyboard.press('Enter')
await p.evaluate(() => window.__game.stage.setQuality('medium'))
const shoot = (list) => p.evaluate((list) => {
  const { stage, director } = window.__game, { camera, renderer } = stage, draw = (window.__draw ??= stage.render), c = renderer.domElement
  stage.render = () => {}
  const keep = [camera.position.clone(), camera.quaternion.clone(), camera.fov, { ...stage.fx }]
  const shots = list.map(([x, y, z, yaw, pitch, fov]) => {
    Object.assign(stage.fx, { focus: 0, aperture: 0, letterbox: 0, fade: 0, radialBlur: 0, saturation: 0, flash: 0 })
    if (fov) { camera.position.set(x, y, z); camera.fov = fov; const a = (yaw * Math.PI) / 180, e = (pitch * Math.PI) / 180; camera.lookAt(x + Math.sin(a) * Math.cos(e), y + Math.sin(e), z - Math.cos(a) * Math.cos(e)); camera.updateProjectionMatrix() }
    camera.updateMatrixWorld(); draw.call(stage, 0)
    return c.toDataURL('image/jpeg', 0.9)
  })
  camera.position.copy(keep[0]); camera.quaternion.copy(keep[1]); camera.fov = keep[2]; camera.updateProjectionMatrix(); Object.assign(stage.fx, keep[3])
  stage.render = draw
  return shots
}, list)
const buf = (s) => Buffer.from(s.split(',')[1], 'base64')
for (const arena of ids.split(',')) {
  const t0 = Date.now()
  await p.evaluate((c) => void window.__game.begin({ mode: 'single', difficulty: 1, ...c }), { player, rival, arena })
  await p.waitForFunction(() => window.__game.flow === 'walkout', null, { timeout: 60000 })
  const load = Date.now() - t0
  await p.evaluate(() => window.__game.director.skip())
  await p.waitForFunction(() => window.__game.flow === 'match')
  await p.evaluate(() => window.__game.advance(2.6))
  await p.waitForTimeout(700)
  const info = await p.evaluate(() => { const i = window.__game.stage.renderer.info; return { calls: i.render.calls, tris: i.render.triangles, textures: i.memory.textures, geometries: i.memory.geometries } })
  const views = await shoot([[0, 0, 0, 0, 0, 0], ...[0, 45, 90, 135, 180, 225, 270, 315].map((a) => [0, 1.6, 0, a, 4, 52]), [0, 7, 9, 0, -32, 55]])
  const size = await sharp(buf(views[0])).metadata()
  await sharp(buf(views[0])).toFile(`${out}/${arena}-game.jpg`)
  const w = 640, h = 360, tile = await Promise.all([...views.slice(1), views[0]].map((v) => sharp(buf(v)).resize(w, h).toBuffer()))
  await sharp({ create: { width: w * 2, height: h * 5, channels: 3, background: '#111' } }).composite(tile.map((input, i) => ({ input, left: (i % 2) * w, top: Math.floor(i / 2) * h }))).jpeg({ quality: 86 }).toFile(`${out}/${arena}-around.jpg`)
  console.log(arena, `loaded in ${load} ms`, JSON.stringify(info), size.width + 'x' + size.height)
}
await b.close()
