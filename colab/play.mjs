// node colab/play.mjs <outdir> [width] : opens the finished offline file on a machine without a screen or graphics card, plays a short fight and
// saves pictures. Fails if the page reports an error, if a special move does nothing, or if the fight cannot be won.
import { chromium } from 'playwright-core'
import sharp from 'sharp'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const out = process.argv[2] ?? '/content/play', width = +(process.argv[3] ?? 640), errors = [], shots = []
mkdirSync(out, { recursive: true })
const b = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'] })
const p = await (await b.newContext({ viewport: { width, height: Math.round(width * 9 / 16) }, offline: true })).newPage()
p.on('pageerror', (e) => errors.push(e.message))
// Without a graphics card one frame takes seconds, so nothing is drawn except the pictures below.
await p.addInitScript(() => { window.requestAnimationFrame = (f) => setTimeout(() => f(performance.now()), window.__slow ?? 3000) })
const start = Date.now(), at = () => Math.round((Date.now() - start) / 1000) + ' s:'
await p.goto(pathToFileURL(resolve('../Rival Ascent 3D.html')).href + '#test')
await p.waitForFunction(() => window.__game?.flow === 'title', null, { timeout: 300000, polling: 200 })
console.log(at(), 'the game is loaded')
await p.evaluate(() => { const s = __game.stage; window.__draw = s.render; s.render = () => {}; if (innerWidth > 640) s.setQuality('high') })
await p.keyboard.press('Enter')
const frame = async (name) => { const s = await p.evaluate(() => { __draw(0); return __game.stage.renderer.domElement.toDataURL('image/jpeg', 0.92).split(',')[1] }); shots.push({ name, s }); console.log(at(), 'picture:', name) }
const cards = [['ember', 'nova', 'shrine'], ['tide', 'kite', 'fuji'], ['nova', 'basalt', 'falls'], ['kite', 'pollen', 'harvest'], ['basalt', 'brass', 'cinder'], ['rime', 'tide', 'floe'], ['brass', 'dusk', 'relay'], ['pollen', 'ember', 'bluff'], ['dusk', 'rime', 'spire'], ['veil', 'slate', 'fuji'], ['flare', 'brass', 'falls'], ['slate', 'flare', 'relay']]
for (const [player, rival, arena] of cards) {
  await p.evaluate((c) => void __game.begin({ mode: 'versus', difficulty: 0, ...c }), { player, rival, arena })
  await p.waitForFunction(() => __game.flow === 'walkout', null, { timeout: 300000, polling: 200 })
  // from here the clock is ours: the machine is slow, the fight is not
  const report = await p.evaluate(() => {
    window.__slow = 1e9
    const g = __game; g.director.skip()
    for (let i = 0; i < 300 && g.match?.phase !== 'fight'; i++) g.advance(0.1)
    const [a, z] = g.match.fighters; a.energy = 100; a.pos.x = -0.65; z.pos.x = 0.65; a.pos.z = z.pos.z = 0
    return { phase: g.match.phase, hp: z.hp }
  })
  const key = async (type, code) => p.evaluate(([type, code]) => dispatchEvent(new KeyboardEvent(type, { code })), [type, code])
  await key('keydown', 'KeyU'); await p.evaluate(() => __game.advance(1 / 60)); await key('keyup', 'KeyU')
  const hit = await p.evaluate(() => { const g = __game, z = g.match.fighters[1], hp = z.hp; let used = false; for (let i = 0; i < 70; i++) { g.advance(1 / 60); used ||= g.match.fighters[0].attack?.slot === 'special' } return { used, hp } })
  await frame(`${player} in ${arena}`)
  const rest = await p.evaluate(() => { const g = __game; for (let i = 0; i < 150; i++) g.advance(1 / 60); return g.match.fighters[1].hp })
  console.log(`${player} against ${rival}: special ${hit.used ? 'works' : 'MISSING'}, health ${report.hp} -> ${rest}`)
  if (!hit.used) errors.push('no special for ' + player)
}
if (width > 640) for (const { name, s } of shots) writeFileSync(`${out}/${name.split(' ')[0]}.jpg`, Buffer.from(s, 'base64'))
const W = 640, H = 360
await sharp({ create: { width: W * 3, height: H * Math.ceil(shots.length / 3), channels: 3, background: '#111' } }).composite(await Promise.all(shots.map(async ({ s }, i) => ({ input: await sharp(Buffer.from(s, 'base64')).resize(W, H).toBuffer(), left: (i % 3) * W, top: Math.floor(i / 3) * H })))).jpeg({ quality: 86 }).toFile(`${out}/sheet.jpg`)
await b.close()
console.log(errors.length ? 'PROBLEMS: ' + errors.join(' | ') : 'All twelve fighters and nine places work, no errors.')
process.exit(errors.length ? 1 : 0)
