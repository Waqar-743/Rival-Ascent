// From game/, node tools/qa/speed.mjs [--base=aca53c2] [--quick] [--rates=4,6] [--lite=1]
// Or pass --url=http://127.0.0.1:4173/ for a separately served production build.
// Full runs on Colab only. Each line is JSON. CPU slowdown does not emulate a phone GPU.
import { execFileSync } from 'node:child_process'
import { closeSync, mkdirSync, openSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { createServer, normalizePath } from 'vite'
import { launch } from './browser.mjs'

const option = name => process.argv.find(a => a.startsWith('--' + name + '='))?.split('=')[1]
const quick = process.argv.includes('--quick'), base = option('base')
const lite = option('lite')
if (lite !== undefined && !/^[012]$/.test(lite)) throw Error('Use --lite=0, 1 or 2')
const rates = (option('rates') || '4,6').split(',').map(Number)
const arenas = ['shrine', 'bluff', 'cinder', 'falls', 'floe', 'fuji', 'harvest', 'relay', 'spire']
const report = row => console.log(JSON.stringify({ source: base || option('url') || 'current', ...row }))
const lock = '.shots/speed/browser.lock'
mkdirSync('.shots/speed', { recursive: true })
closeSync(openSync(lock, 'wx'))
let server, browser
try {
  // Serve previous source files in memory without changing the shared checkout.
  const overrides = new Map()
  if (base) {
    if (option('url') || !/^[a-f0-9]{7,40}$/i.test(base)) throw Error('Use a commit hash with the dev server')
    const git = (...args) => execFileSync('git', args, { encoding: 'utf8' })
    for (const name of git('diff', '--diff-filter=M', '--name-only', base, '--', 'src', 'index.html').trim().split('\n')) {
      if (!/\.(ts|css|html)$/.test(name)) continue
      overrides.set(normalizePath(resolve(name)), git('show', base + ':' + name))
    }
  }
  let url = option('url')
  if (!url) {
    server = await createServer({
      server: { host: '127.0.0.1', port: 0, hmr: false }, logLevel: 'error',
      plugins: [{ name: 'speed-baseline', enforce: 'pre', load(id) { return overrides.get(id) },
        transformIndexHtml: { order: 'pre', handler(html) { return overrides.get(normalizePath(resolve('index.html'))) || html } } }],
    })
    await server.listen()
    url = server.resolvedUrls.local[0]
  }
  for (const rate of rates) {
    browser = await launch()
    const context = await browser.newContext({ viewport: lite ? { width: 820, height: 360 } : { width: quick ? 640 : 1280, height: quick ? 360 : 720 },
      hasTouch: true, deviceScaleFactor: quick && !lite ? 1 : 2, serviceWorkers: 'block' })
    const page = await context.newPage(), cdp = await context.newCDPSession(page)
    page.setDefaultTimeout(quick ? 20000 : 240000)
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 500)) })
    await cdp.send('Emulation.setCPUThrottlingRate', { rate })
    await page.addInitScript(instrument)
    await page.goto(url + (lite ? '#test&lite=' + lite : '#test'), { waitUntil: 'domcontentloaded' })
    const wait = async () => {
      await page.waitForFunction(() => window.stats.done, null, { polling: 25 })
      report({ rate, ...await page.evaluate(() => window.stats.snapshot()) })
    }
    await wait()
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => window.__game.flow === 'menu', null, { polling: 25 })
    const fight = async (arena, quality, label) => {
      await page.evaluate(({ arena, quality, label }) => {
        if (quality) __game.stage.setQuality(quality)
        stats.begin(label)
        __game.begin({ mode: 'versus', difficulty: 1, player: 'ember', rival: 'tide', arena })
      }, { arena, quality, label })
      await wait()
    }
    await fight('shrine', null, 'fight')
    if (quick) {
      // No live rAF between the deterministic setup and the clock sample.
      const [scene, clock] = await page.evaluate(() => [stats.scene(), stats.clock()])
      report({ rate, quality: 'auto', arena: 'shrine', ...scene })
      report({ rate, ...clock })
      if (lite && scene.lite !== Number(lite)) throw Error('Wrong phone tier')
    }
    if (!quick) {
      await fight('shrine', null, 'rematch')
      if (rate === rates[0]) {
        for (const quality of ['low', 'medium', 'high']) for (const arena of arenas) {
          await fight(arena, quality, quality + '/' + arena)
          report({ rate, quality, arena, ...await page.evaluate(() => stats.scene()) })
        }
      }
    }
    report({ rate, audioMs: await page.evaluate(() => stats.audio()) })
    if (errors.length) { report({ errors }); process.exitCode = 1 }
    await browser.close()
    browser = null
  }
} finally {
  await browser?.close()
  await server?.close()
  unlinkSync(lock)
}

// Installed before any modules, also works on the uninstrumented release.
function instrument() {
  const now = () => performance.now(), round = n => Math.round(n * 10) / 10
  let start = 0, label = 'title', frames = [], game, stage, draw
  const events = [], sizes = new Map()
  function wrap(obj, name, hook) {
    const fn = obj[name]
    obj[name] = function (...args) {
      const t = now(), value = fn.apply(this, args)
      if (hook) {
        hook.call(this, args, value)
        return value
      }
      const end = () => events.push([name, t, now() - t])
      if (value?.then) value.then(end, end)
      else end()
      return value
    }
  }
  const gl = WebGL2RenderingContext.prototype
  let bound
  wrap(gl, 'bindTexture', ([kind, tex]) => { if (kind === gl.TEXTURE_2D) bound = tex })
  wrap(gl, 'texStorage2D', ([kind, levels, format, w, h]) => {
    if (kind !== gl.TEXTURE_2D || !bound) return
    let bytes = 0
    for (let i = 0; i < levels; i++) bytes += Math.max(1, w >> i) * Math.max(1, h >> i)
    sizes.set(bound, bytes * (format === gl.RGBA16F ? 8 : format === gl.R8 ? 1 : 4))
  })
  wrap(gl, 'deleteTexture', ([tex]) => sizes.delete(tex))
  for (const name of ['texSubImage2D', 'compileShader', 'linkProgram']) wrap(gl, name)
  wrap(window, 'createImageBitmap')
  wrap(BaseAudioContext.prototype, 'decodeAudioData')
  wrap(HTMLCanvasElement.prototype, 'getContext')
  const stats = window.stats = {
    done: false,
    begin(next) { label = next; start = now(); frames = []; stats.done = false },
    snapshot() {
      // Per-category totals include overlapping decodes. They must not be summed.
      const ms = {}, entries = performance.getEntriesByType('measure').filter(e => e.startTime >= start)
      for (const [key, t, dt] of [...events, ...entries.map(e => [e.name, e.startTime, e.duration])]) {
        if (t < start || ['bindTexture','texStorage2D','deleteTexture'].includes(key)) continue
        const row = ms[key] ??= { calls: 0, total: 0 }
        row.calls++
        row.total = round(row.total + dt)
      }
      const files = performance.getEntriesByType('resource').filter(e => e.startTime >= start && e.encodedBodySize > 1024 && /\.(avif|glb|mp3|js|bin)(\?|$)/.test(e.name))
        .map(e => [e.name.split('/').pop().split('?')[0], e.encodedBodySize, round(e.duration)])
      return { label, frames, files, ms, marks: performance.getEntries().filter(e =>
        (e.entryType === 'mark' || e.entryType === 'paint') && e.startTime >= start).map(e => [e.name, round(e.startTime - start)]) }
    },
    audio() {
      return events.filter(([key]) => key === 'decodeAudioData').map(([, t, dt]) => [round(t), round(dt)])
    },
    clock() {
      // Empty bounded time owed to a real rAF before starting synthetic frames.
      game.advance(.6)
      const before = game.match.clock
      for (let i = 0; i < 20; i++) game.advance(.05, .05)
      const elapsed = before - game.match.clock
      if (Math.abs(elapsed - 1) > .009) throw Error('Clock lost time: ' + elapsed)
      const result = { clockSeconds: elapsed }
      if (stage.pacing?.limited) {
        const real = stage.render
        result.cadence = []
        try {
          for (const hz of [60, 90, 120]) {
            const clock = game.match.clock
            let pictures = 0, previous = 0, i = 0
            stage.render = () => {
              if (previous && i - previous !== hz / 30) throw Error('Uneven picture interval at ' + hz)
              previous = i
              pictures++
            }
            for (i = 1; i <= hz; i++) game.advance(1 / hz, 1 / hz)
            const seconds = clock - game.match.clock
            if (pictures !== 30 || Math.abs(seconds - 1) > 1e-6) throw Error('Bad picture rate or clock at ' + hz)
            result.cadence.push({ hz, pictures, seconds })
          }
        } finally { stage.render = real }
      }
      if ('emergency' in stage.scene.userData) {
        const key = 'rival-ascent:picture' + (stage.scene.userData.lite ? ':lite' + stage.scene.userData.lite : '')
        const gl = stage.renderer.getContext(), pixel = new Uint8Array(4)
        // Include lazy framebuffer allocation and the cost of actually
        // drawing the resized picture. Read back only in this benchmark.
        const frame = () => {
          const start = now()
          draw.call(stage, 0)
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
          return round(now() - start)
        }
        const change = step => {
          localStorage.setItem(key, String(step - 1))
          const start = now()
          stage.setQuality('auto')
          const resizeMs = round(now() - start)
          const firstMs = frame(), repeatMs = frame()
          return { step, width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, resizeMs, firstMs, repeatMs }
        }
        frame()
        result.change = [change(1), change(0)]
        result.emergency = [this.scene(), this.scene()]
      }
      return result
    },
    scene() {
      const renderer = stage.renderer, render = renderer.render, info = renderer.info
      const real = stage.render
      stage.render = () => {}
      if (game.flow === 'walkout') game.director.skip()
      else game.advance(1/60)
      for (let i = 0; i < 300 && game.match?.phase !== 'fight'; i++) game.advance(1/60)
      if (game.match?.phase !== 'fight') throw Error('Fight did not start')
      const passes = [], restore = []
      const samples = renderer.getContext().getParameter(WebGL2RenderingContext.SAMPLES)
      let skinnedVertices = 0, shadowVertices = 0
      const vertices = new Map()
      // Count distinct submitted indices. Contact probes keep access to
      // the full vertex buffer even when a phone draws a lighter mesh.
      stage.scene.traverseVisible(o => {
        if (!o.isSkinnedMesh) return
        const g = o.geometry
        const count = g.index ? new Set(g.index.array).size : g.attributes.position.count
        vertices.set(o, count)
        skinnedVertices += count
      })
      renderer.render = function (scene, camera) {
        const t = renderer.getRenderTarget(), calls = info.render.calls, tris = info.render.triangles
        render.call(this, scene, camera)
        passes.push({ pixels: t ? t.width * t.height : renderer.domElement.width * renderer.domElement.height,
          target: !!t, samples: t ? t.samples : samples, calls: info.render.calls - calls, triangles: info.render.triangles - tris })
      }
      let shadowPixels = 0, shadowTriangles = 0, shadowCalls = 0
      stage.scene.traverse(o => {
        if (o.isDirectionalLight && o.castShadow) shadowPixels = o.shadow.mapSize.x ** 2
        if (!o.castShadow || !o.isMesh) return
        const shadow = o.onBeforeShadow
        restore.push(() => { o.onBeforeShadow = shadow })
        o.onBeforeShadow = function (...args) {
          shadowCalls++
          shadowVertices += vertices.get(o) || 0
          shadowTriangles += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3 * (o.count ?? 1)
          shadow.apply(this, args)
        }
      })
      draw.call(stage, 0)
      for (const undo of restore) undo()
      renderer.render = render
      stage.render = real
      // One write plus one read of RGBA8 between passes. Report this
      // separately from depth, shadows, MSAA resolves and driver compression.
      const targetColorBytes = passes.filter(p => p.target).reduce((n, p) => n + p.pixels * 8, 0)
      return { lite: stage.scene.userData.lite ?? 0, passes, targetColorBytes, skinnedVertices, shadowVertices,
        shadowTriangles, shadowCalls, shadowPixels: shadowCalls ? shadowPixels : 0, textures: info.memory.textures,
        textureMiB: round([...sizes.values()].reduce((a, b) => a + b, 0) / 1048576),
        programs: info.programs.length, calls: info.render.calls, triangles: info.render.triangles }
    },
  }
  Object.defineProperty(window, '__game', { configurable: true, get: () => game, set: value => {
    game = value
    stage = game.stage
    events.push(['modulesAndSetup', 0, now()])
    wrap(stage, 'warm')
    wrap(stage.renderer, 'compileAsync')
    const render = draw = stage.render
    stage.render = function (dt) {
      if (stats.done) return
      render.call(this, dt)
      if (game.flow !== (label === 'title' ? 'title' : 'walkout')) return
      const context = stage.renderer.getContext()
      // Include queued GPU work, not only CPU submission. Same fence for both revisions.
      context.readPixels(0, 0, 1, 1, context.RGBA, context.UNSIGNED_BYTE, new Uint8Array(4))
      frames.push(round(now() - start))
      if (frames.length === 2) stats.done = true
    }
  } })
}
