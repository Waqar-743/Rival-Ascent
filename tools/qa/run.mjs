import { chromium } from 'playwright-core'
const b = await chromium.launch({
  channel: 'chrome',
  args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11'],
})
try {
  const p = await b.newPage({
    hasTouch: true,
    viewport: { width: 844, height: 390 },
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  })
  const c = await p.context().newCDPSession(p)
  const print = console.log,
    ev = (f) => p.evaluate(f),
    key = (k) => p.keyboard.press(k),
    wait = (f) => p.waitForFunction(f, null, { timeout: 12000 }),
    shot = (name) => p.screenshot({ path: '.shots/qa/' + name + '.jpg', quality: 85 })
  p.on('pageerror', (e) => print('ERROR', e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') print(m.text())
  })
  await p.addInitScript(() => {
    window.audioCount = 0
    const frame = requestAnimationFrame
    window.requestAnimationFrame = (fn) =>
      frame(function loop(t) {
        if (window.freeze && fn.name !== 'loop') frame(loop)
        else fn(t)
      })
    for (const proto of [AudioBufferSourceNode.prototype, OscillatorNode.prototype]) {
      const start = proto.start
      proto.start = function (...args) {
        audioCount++
        this.addEventListener('ended', () => audioCount--)
        return start.apply(this, args)
      }
    }
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new Error('blocked')
      },
    })
  })
  await p.goto((process.argv[2] ?? 'http://127.0.0.1:4413/') + '#test')
  await wait(() => window.__game?.flow === 'title')
  await ev(() => {
    window.g = __game
    window.fast = (fn) => {
      let r = g.stage.render
      g.stage.render = () => {}
      try {
        return fn()
      } finally {
        g.stage.render = r
      }
    }
    window.until = (fn) =>
      fast(() => {
        for (let i = 0; i < 240 && !fn(); i++) g.advance(0.05)
        if (!fn()) throw Error(g.flow + ' ' + g.match?.phase)
      })
    window.click = (id) => document.querySelector('[data-id="' + id + '"]').click()
  })
  print('reduced', await ev(() => g.settings.reducedMotion))
  await key('Enter')
  await ev(() => {
    click('ladder')
    click('go')
    click('go')
  })
  const start = async () => {
    await wait(() => ['match', 'walkout'].includes(g.flow))
    if (await ev(() => g.flow === 'walkout')) await key('Enter')
    await wait(() => g.flow === 'match')
    await ev(() => until(() => g.match.phase === 'fight'))
  }
  const end = async (rounds) => {
    print(
      await p.evaluate((rounds) => {
        let arr = []
        for (const w of rounds) {
          let m = g.match
          if (w === null) m.phaseTime = 59.999
          else m.fighters[1 - w].hp = 0
          until(() => m.phase !== 'fight')
          arr.push([m.round, m.winner, ...m.wins])
          until(() => g.flow === 'replay')
          if (Math.max(...m.wins) < g.config.target) {
            click('skip')
            until(() => g.flow === 'match' && m.phase === 'fight')
          }
        }
        return [g.config.fighters, arr, g.flow]
      }, rounds),
    )
    for (const film of ['replay', 'victory']) {
      await p.waitForFunction((f) => g.flow === f, film, { timeout: 3000 })
      await key('Enter')
      await ev(() => g.advance(0.02))
    }
    print(await ev(() => [g.flow, document.body.innerText.slice(0, 70)]))
  }
  for (let i = 0; i < 5; i++) {
    await start()
    await end(i ? [0, 0] : [1, 1])
    await ev(() =>
      click(
        document.querySelector('[data-id=next]')
          ? 'next'
          : document.body.innerText.includes('REMATCH') && g.match.winner
            ? 'restart'
            : 'quit',
      ),
    )
  }
  const begin = async (player, rival, arena, mode = 'versus') => {
    await p.evaluate((cfg) => g.begin(cfg), { player, rival, arena, mode, difficulty: 0 })
    await start()
  }
  await begin('ember', 'ember', 'fuji')
  await p.keyboard.down('KeyD')
  await p.keyboard.down('ArrowLeft')
  await p.waitForTimeout(170)
  await key('KeyJ')
  await key('Numpad1')
  print('versus', await ev(() => g.match.fighters.map((f) => [f.pos.x, f.attack?.slot])))
  await p.keyboard.up('KeyD')
  await p.keyboard.up('ArrowLeft')
  await shot('mirror')
  await ev(() => {
    for (const f of g.match.fighters) f.hp = 100
  })
  await end([null, 0, 1, 0])
  await begin('nova', 'tide', 'falls', 'training')
  await shot('touch')
  const [s, k, h] = await ev(() =>
    ['.stick', 'button.kick', 'button.guard'].map((q, id) => {
      let r = document.querySelector(q).getBoundingClientRect()
      return { x: r.x + r.width * (id ? 0.5 : 0.94), y: r.y + r.height / 2, id }
    }),
  )
  const touch = (type, ...touchPoints) => c.send('Input.dispatchTouchEvent', { type, touchPoints })
  const state = () =>
    ev(() => {
      const f = g.match.fighters[0]
      return [f.sprinting, f.charge, f.guarding, f.attack?.slot, f.attack?.star]
    })
  await touch('touchStart', s)
  await p.waitForTimeout(500)
  print('sprint', await state())
  await touch('touchStart', s, k)
  await touch('touchMove', s, { ...k, x: 420 })
  await wait(() => g.match.fighters[0].charge >= 0.72)
  print('slide', await state())
  await touch('touchEnd', k)
  await p.waitForTimeout(50)
  print('release', await state())
  await touch('touchEnd')
  await ev(() => fast(() => g.advance(1)))
  await touch('touchStart', s, k, h)
  await p.waitForTimeout(100)
  print('guard', await state())
  await touch('touchEnd')
  await p.setViewportSize({ width: 390, height: 844 })
  await shot('portrait')
  await p.setViewportSize({ width: 1280, height: 720 })
  await key('Escape')
  await ev(() => {
    click('settings')
    click('master')
    click('reducedMotion')
  })
  await key('Escape')
  await key('Escape')
  print('settings', await ev(() => [g.settings.master, g.settings.reducedMotion, g.match.phase]))
  await key('Escape')
  await ev(() => click('quit'))
  const ids = ['ember', 'tide', 'nova', 'basalt', 'kite'],
    arenas = ['shrine', 'fuji', 'falls', 'bluff', 'cinder']
  for (let i = 0; i < 20; i++) {
    const j = i % 5
    await begin(i < 5 ? 'basalt' : ids[j], ids[j], arenas[j])
    if (i < 5) {
      await p.waitForTimeout(850)
      await ev(() => {
        window.freeze = true
        const [a, b] = g.match.fighters
        a.pos.x = -0.49
        b.pos.x = 0.49
      })
      await ev(() => {
        dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyL' }))
        dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyL' }))
        fast(() => g.advance(0.32))
        console.log(g.match.fighters[1].mode)
      })
      print(
        'grab',
        j,
        await ev(() => {
          fast(() => g.advance(0.1))
          g.stage.render(0)
          return g.match.fighters.map((f) => [f.mode, f.pos.y])
        }),
      )
      await shot('grab' + j)
      await ev(() => {
        fast(() => g.advance(0.4))
        g.stage.render(0)
      })
      await shot('slam' + j)
      await ev(() => (window.freeze = false))
    }
    if (i >= 5 && i < 10) await shot('mirror' + j)
    if (i % 5 === 4) {
      await p.waitForTimeout(1500)
      await c.send('HeapProfiler.collectGarbage')
      print(
        i + 1,
        await ev(() => [g.stage.renderer.info.memory, audioCount]),
        await c.send('Memory.getDOMCounters'),
        (await c.send('Runtime.getHeapUsage')).usedSize,
      )
    }
  }
  await begin('basalt', 'basalt', 'falls')
  print(
    'latency',
    await ev(async () => {
      const a = g.match.fighters[0],
        start = performance.now()
      dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyJ' }))
      dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyJ' }))
      while (!a.attack) await new Promise(requestAnimationFrame)
      return performance.now() - start
    }),
  )
  await c.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  for (const q of ['low', 'medium', 'high']) {
    print(
      q,
      await p.evaluate(async (q) => {
        g.stage.setQuality(q)
        let a = [],
          last = performance.now()
        for (let i = 0; i < 135; i++) {
          await new Promise(requestAnimationFrame)
          let now = performance.now()
          if (i >= 15) a.push(now - last)
          last = now
          if (i === 20) {
            let [f, o] = g.match.fighters
            f.energy = 100
            f.pos.x = -0.6
            o.pos.x = 0.6
            dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyU' }))
            dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyU' }))
          }
        }
        const r = g.stage.renderer.info.render
        return [
          120000 / a.reduce((x, y) => x + y),
          Math.max(...a.slice(6, 12)),
          Math.max(...a),
          a.sort((x, y) => x - y)[114],
          r.calls,
          r.triangles,
        ]
      }, q),
    )
  }
  await c.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  await ev(() => {
    window.ext = g.stage.renderer.getContext().getExtension('WEBGL_lose_context')
    ext.loseContext()
  })
  await p.waitForTimeout(400)
  await ev(() => ext.restoreContext())
  await p.waitForTimeout(1200)
  await shot('restore')
} finally {
  await b.close()
}
