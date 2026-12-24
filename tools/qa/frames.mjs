import { chromium } from 'playwright-core'
const b = await chromium.launch({ channel: 'chrome', args: ['--ignore-gpu-blocklist', '--use-angle=d3d11'] })
try {
  const p = await b.newPage({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' })
  const c = await p.context().newCDPSession(p)
  p.on('pageerror', (e) => console.log(e.message))
  await p.goto('http://127.0.0.1:4413/#test')
  await p.waitForFunction(() => window.__game?.flow === 'title')
  await p.keyboard.press('Enter')
  const start = async (player, rival, arena) => {
    await p.evaluate(
      (cfg) => {
        window.g = __game
        g.begin(cfg)
      },
      { player, rival, arena, mode: 'versus', difficulty: 0 },
    )
    await p.waitForFunction(() => g.flow === 'walkout')
    await p.keyboard.press('Enter')
    await p.waitForFunction(() => g.flow === 'match')
    return p.evaluate(async () => {
      window.fast = (fn) => {
        let r = g.stage.render
        g.stage.render = () => {}
        try {
          fn()
        } finally {
          g.stage.render = r
        }
      }
      fast(() => g.advance(2.5))
      window.frame = () => new Promise(requestAnimationFrame)
      window.tap = (code) => {
        for (const type of ['keydown', 'keyup']) dispatchEvent(new KeyboardEvent(type, { code, key: code }))
      }
      await frame()
      await frame()
      return g.stage.renderer.info.render.triangles
    })
  }
  const ids = ['ember', 'tide', 'nova', 'basalt', 'kite'],
    arenas = ['shrine', 'fuji', 'falls', 'bluff', 'cinder']
  const counts = async (list) => {
    const out = []
    for (const [i, j] of list) out.push(await start(i, i, j))
    return out
  }
  const pairs = await counts(ids.map((i) => [i, 'shrine'])),
    hero = ids[pairs.indexOf(Math.max(...pairs))]
  const rings = await counts(arenas.map((a) => [hero, a])),
    arena = arenas[rings.indexOf(Math.max(...rings))]
  console.log(pairs, rings, hero, arena)
  await start(hero, hero, arena)
  await c.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  for (const q of ['low', 'medium', 'high'])
    console.log(
      q,
      await p.evaluate(async (q) => {
        g.stage.setQuality(q)
        const [a, b] = g.match.fighters
        let d = [],
          last = performance.now(),
          hit = -1,
          action = -1,
          latency = -1,
          pressed = 0
        for (let j = 0; j < 115; j++) {
          await frame()
          const now = performance.now()
          d.push(now - last)
          last = now
          if (j === 12) {
            a.pos.x = -0.5
            b.pos.x = 0.5
            a.pos.z = b.pos.z = 0
            a.yaw = Math.PI / 2
            b.yaw = -Math.PI / 2
            a.energy = b.hp = 100
            pressed = performance.now()
            tap('KeyU')
          }
          if (action < 0 && a.attack) {
            action = j
            latency = now - pressed
          }
          if (j > 12 && hit < 0 && b.hp < 100) hit = j
        }
        const windowMax = (i) => Math.max(...d.slice(i, i + 5)),
          frames = d.slice(10)
        fast(() => g.advance(3))
        return {
          fps: 105000 / frames.reduce((s, v) => s + v),
          p95: frames.sort((a, b) => a - b)[99],
          action,
          hit,
          latency,
          specialMax: windowMax(action),
          hitMax: windowMax(hit),
          max: Math.max(...frames),
        }
      }, q),
    )
  await c.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  for (const rival of ids) {
    await start('basalt', rival, 'shrine')
    await p.waitForTimeout(1200)
    console.log(
      rival,
      await p.evaluate(() => {
        const [a, b] = g.match.fighters
        fast(() => {
          a.pos.x = -0.49
          b.pos.x = 0.49
          for (let i = 0; i < 3; i++) {
            tap('KeyJ')
            g.advance(0.23)
          }
          g.advance(0.42)
        })
        g.stage.render(0)
        return [a.attack?.slot, b.mode, b.pos.y]
      }),
    )
    await p.screenshot({ path: '.shots/qa/heavy' + rival + '.jpg' })
  }
} finally {
  await b.close()
}
