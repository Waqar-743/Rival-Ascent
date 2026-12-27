// node --import tsx tools/qa/phones.mjs
// Exercise the actual panel markup and styles without loading the 3D engine.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { createLink } from '../../src/net/link.ts'
import { makePhones } from '../../src/ui/phones.ts'
import { sprite, icon } from '../../src/ui/art.ts'

const bridge = { postMessage() {}, onmessage: null }
const emit = data => bridge.onmessage({ data })
const ui = makePhones(createLink(bridge), { previewFighter() {}, quit() {} }, () => {})
const panels = { opening: ui.panel() }
emit('N10.0.0.1,ap;10.0.0.7,10.0.0.1,0')
panels.version = ui.panel()
emit('N10.0.0.5,10.0.0.1;10.0.0.7,10.0.0.1,1;10.0.0.9,10.0.0.1,1')
panels.choose = ui.panel()
ui.act('pick-10.0.0.7')
emit('C')
emit('R290')
emit('S{"type":"pick","fighter":"ember","revision":0,"ready":true,"reduced":false}')
panels.fighters = ui.panel()
ui.act('back')
ui.act('hand')
panels.manual = ui.panel()
ui.act('manual')
ui.act('connect')
panels.address = ui.panel()
ui.reset()

const asset = name => readFileSync('src/ui/' + name)
const css = ['controls','bench','ui','places','thumbs','board','ladder','phones','speed'].map(name => asset(name + '.css')).join('\n')
  .replace(/url\(\.\/(\w+.woff2)\)/g, (_, name) => 'url(data:font/woff2;base64,' + asset(name).toString('base64') + ')')
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })
try {
  const page = await browser.newPage({ hasTouch: true })
  await page.setContent('<style>' + css + '</style><div class="ra finger">' + sprite +
    '<main class="phones"><article></article></main></div>')
  const problems = []
  for (const [width, height] of [[568,320],[640,360],[800,360],[844,390],[915,412],[1024,600]]) {
    await page.setViewportSize({ width, height })
    for (const [name, html] of Object.entries(panels)) {
      const result = await page.locator('article').evaluate(async (article, html) => {
        article.innerHTML = html
        void article.offsetHeight
        await document.fonts.ready
        const back = article.lastElementChild.getBoundingClientRect()
        const overlap = [...article.querySelectorAll('h1, small, button:not(.back)')].some(node => {
          const b = node.getBoundingClientRect()
          return b.left < back.right && b.right > back.left && b.top < back.bottom && b.bottom > back.top
        })
        return { overlap, extraX: article.scrollWidth - article.clientWidth, extraY: article.scrollHeight - article.clientHeight }
      }, html + '<button class="back">' + icon('back') + ' Back</button>')
      if (result.overlap || result.extraX > 1 || result.extraY > 1) problems.push({ width, height, name, ...result })
    }
  }
  assert.deepEqual(problems, [])
  console.log('36 landscape panels fit without scrolling or Back overlap')
  await checkSpeed(browser)
} finally {
  await browser.close()
}

// Bundle only the real menus, HUD and mixer with local fixture data. No server or GPU.
async function checkSpeed(browser) {
  const { build } = await import('esbuild')
  const { outputFiles } = await build({
    stdin: { resolveDir: process.cwd(), contents: `
      export { createUI } from './src/ui'
      export { meter } from './src/render/meter'
      export { mixer } from './src/audio'
    ` },
    globalName: 'lab', bundle: true, write: false, define: { 'import.meta.env.DEV': 'false' },
    loader: { '.css': 'empty', '.webp': 'dataurl', '.mp3': 'empty' },
    plugins: [{ name: 'fixtures', setup(b) {
      b.onLoad({ filter: /[\\/]assets\.ts$/ }, () => ({ contents: `
        export async function loadObjectURL(url) { return url }
        export async function loadBytes() { return new Uint8Array(1) }
        export function releaseBytes() {}
        export function measured() {}
      ` }))
    } }],
  })
  const page = await browser.newPage({ hasTouch: true, viewport: { width: 800, height: 360 },
    userAgent: 'RivalAscentApp/test' })
  const dir = '.shots/speed'
  mkdirSync(dir, { recursive: true })
  const shot = name => page.screenshot({ path: dir + '/speed-' + name + '.png' })
  await page.route('https://phone.invalid/', route => route.fulfill({ contentType: 'text/html',
    body: '<style>body{margin:0;background:#344454}#ui{position:fixed;inset:0}' + css + '</style><div id="ui"></div>' }))
  await page.goto('https://phone.invalid/')
  await page.addScriptTag({ content: outputFiles[0].text })
  await page.evaluate(async () => {
    window.rivalLink = { postMessage() {} }
    const settings = { quality: 'auto', master: .9, sfx: .9, voice: 1, music: .6, captions: true,
      shake: 1, reducedMotion: false, leftHanded: false, scheme: 'arrows' }
    window.menu = lab.createUI(document.querySelector('#ui'), {
      settings, sound() {}, previewFighter() {}, previewArena() {}, quit() {},
      input: { touch: { button() {}, stick() {} } },
      settingsChanged() { localStorage.setItem('rival-ascent:settings', JSON.stringify(settings)) },
    })
    menu.show('menu')
    window.testSettings = settings
    await document.fonts.ready
  })
  const click = id => page.locator('[data-id="' + id + '"]').click({ timeout: 2500 })
  await click('settings')
  await page.evaluate(() => { testSettings.reducedMotion = true })
  assert.match(await page.locator('[data-id="showSpeed"]').innerText(), /off/i)
  await click('showSpeed')
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('rival-ascent:settings')).showSpeed), true)
  await shot('settings')
  assert.ok(await page.locator('article').evaluate(el => el.scrollHeight <= el.clientHeight + 1))
  await click('back')
  await click('phones')
  await click('hand')
  await click('host')
  await page.evaluate(() => {
    for (const data of ['Cb', 'R16', 'S{"type":"pick","fighter":"tide","revision":0,"ready":true,"reduced":true}'])
      rivalLink.onmessage({ data })
  })
  await click('ready')
  const stats = await page.evaluate(() => {
    const fight = menu.phones.fight
    const m = fight.sync.match.state, c = fight.sync.settings.config
    m.phase = 'fight'
    m.fighters[0].energy = 100
    m.fighters[0].charge = .77
    Object.assign(fight.diagnostics, { speed: .98, delayMs: 50, rttMs: 16, stalls: 2 })
    Object.assign(lab.meter, { fps: 30, worstMs: 45, jsMs: 12, drawMs: 7, gpu: 'ANGLE (ARM, Mali-G52, OpenGL ES 3.2)',
      lite: 2, step: 1, width: 640, height: 288 })
    let now = 0
    performance.now = () => now
    const frame = () => menu.hud(m, c, 1 / 30)
    testSettings.reducedMotion = false
    testSettings.showSpeed = false
    menu.show('match')
    frame()
    if (document.querySelector('.speedLine')) throw Error('Speed appeared when off')
    const jump = () => document.querySelector('.act.jump').getBoundingClientRect().top
    const original = jump()
    menu.show('loading')
    testSettings.showSpeed = true
    menu.show('match')
    now = 6000
    frame()
    if (jump() !== original || document.querySelector('.s0 .charge').getBoundingClientRect().bottom > jump())
      throw Error('Speed moved or covered a touch button')
    const watch = new MutationObserver(() => {})
    watch.observe(document.querySelector('main'), { subtree: true, attributes: true, childList: true, characterData: true })
    for (let i = 0; i < 60; i++) frame()
    const writes = watch.takeRecords().length
    const line = document.querySelector('.speedLine')
    const special = document.querySelector('.act.special')
    const lite = getComputedStyle(special).animationName
    const portrait = document.querySelector('.avatar .face')
    const liteHeight = portrait.offsetHeight
    lab.meter.lite = 0
    frame()
    const ring = getComputedStyle(special, ':before').display
    if (getComputedStyle(special).animationName !== 'ready') throw Error('Full effects missing')
    const fullHeight = portrait.offsetHeight
    lab.meter.lite = 2
    frame()
    return { writes, lite, ring, extra: line.scrollWidth - line.clientWidth, portraits: fullHeight > 30 && liteHeight > 30 }
  })
  await shot('fight')
  await page.evaluate(() => {
    testSettings.reducedMotion = true
    menu.show('film')
    menu.result({ won: true, player: 'ember', rival: 'tide', score: [2, 1], mode: 'versus' })
    menu.show('result')
  })
  await shot('result')
  assert.match(await page.locator('.speedReport').innerText(), /Average 30.0 fps .*Slowest frame 45 ms.*GPU .*Mali-G52.*Game 98% .*Stalls 2/s)
  assert.equal(await page.evaluate(() => {
    const report = document.querySelector('.speedReport').getBoundingClientRect()
    return report.left >= document.querySelector('article').getBoundingClientRect().right && report.bottom <= innerHeight
  }), true)
  assert.deepEqual(stats, { writes: 0, lite: 'none', ring: 'block', extra: 0, portraits: true })
  console.log('800×360 settings, fight and result passed', stats)
  const audio = await page.evaluate(async () => {
    const results = []
    for (const tier of [0, 1, 2]) {
      const ctx = new OfflineAudioContext(2, 800, 8000)
      let decodes = 0, stopped = 0, filters = 0
      ctx.decodeAudioData = async () => { decodes++; return ctx.createBuffer(1, 8000 * 60, 8000) }
      const filter = ctx.createBiquadFilter.bind(ctx)
      ctx.createBiquadFilter = () => { filters++; return filter() }
      const mix = lab.mixer(ctx, () => tier)
      await mix.unlock()
      const before = decodes
      mix.setMusic('walkout', 'relay')
      mix.setMusic('fight', 'relay')
      mix.setMusic('final', 'relay')
      const source = ctx.createBufferSource.bind(ctx)
      ctx.createBufferSource = () => {
        const node = source()
        node.stop = () => { stopped++ }
        return node
      }
      for (let i = 0; i < 24; i++) mix.audition('fx', 'jab')
      await mix.preload()
      results.push([before, decodes, filters, 24 - stopped])
    }
    return results
  })
  assert.deepEqual(audio, [[4,4,1,22],[4,4,0,8],[4,4,0,5]])
  console.log('Audio banks before and after, filters and simultaneous effects', audio)
}
