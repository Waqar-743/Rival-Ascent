import { chromium } from 'playwright-core'
const b = await chromium.launch({ channel: 'chrome', args: ['--ignore-gpu-blocklist'] })
try {
  const p = await b.newPage({ serviceWorkers: 'block', viewport: { width: 960, height: 540 } })
  const ev = (f) => p.evaluate(f),
    key = (k) => p.keyboard.press(k),
    wait = (f) => p.waitForFunction(f)
  p.on('pageerror', (e) => console.log('error', e.message))
  await p.addInitScript(() => {
    localStorage.setItem(
      'rival-ascent:settings',
      location.search ? '{"master":"broken","quality":"bad"}' : '{"master":0}',
    )
    window.AudioContext = class extends AudioContext {
      constructor(...a) {
        super(...a)
        window.ac = this
      }
    }
  })
  const url = 'http://127.0.0.1:4413/'
  await p.goto(url + '#test')
  await wait(() => window.__game?.flow === 'title')
  await key('Enter')
  await ev(() => {
    window.g = __game
    window.click = (id) => document.querySelector('[data-id="' + id + '"]').click()
    window.press = (code) => {
      for (const type of ['keydown', 'keyup'])
        dispatchEvent(new KeyboardEvent(type, { code, key: code, bubbles: true }))
    }
    window.fast = (fn) => {
      const r = g.stage.render
      g.stage.render = () => {}
      try {
        return fn()
      } finally {
        g.stage.render = r
      }
    }
    click('single')
    for (let i = 0; i < 18; i++) press('ArrowRight')
    click('go')
    click('go')
    for (let i = 0; i < 14; i++) press('ArrowRight')
    click('go')
    for (let i = 0; i < 10; i++) {
      press('Enter')
      press('Escape')
    }
  })
  await wait(() => __game.flow === 'walkout')
  await key('Escape')
  await wait(() => g.flow === 'match')
  console.log(await ev(() => [g.settings.master, g.config, g.arena]))
  console.log(
    'pause',
    await ev(() =>
      fast(() => {
        const result = []
        function pause() {
          const t = g.match.time
          press('Escape')
          g.advance(0.25)
          result.push([g.match.phase, g.match.time === t])
          press('Escape')
        }
        pause()
        g.advance(2.4)
        pause()
        g.match.fighters[1].hp = 0
        g.advance(0.1)
        pause()
        for (let i = 0; i < 100 && g.match.phase === 'ko'; i++) g.advance(0.05)
        pause()
        return result
      }),
    ),
  )
  await ev(() => {
    press('Escape')
    click('quit')
    g.begin({ mode: 'versus', player: 'basalt', rival: 'nova', arena: 'falls', difficulty: 0 })
  })
  await wait(() => g.flow === 'walkout')
  await key('Enter')
  await wait(() => g.flow === 'match')
  await ev(() => fast(() => g.advance(3.5)))
  await p.keyboard.down('KeyK')
  await p.waitForTimeout(180)
  console.log('hold', await ev(() => g.match.fighters[0].charge))
  await ev(() => dispatchEvent(new Event('blur')))
  await p.waitForTimeout(100)
  console.log('blur', await ev(() => g.match.fighters[0].charge))
  await p.keyboard.up('KeyK')
  console.log(
    'visibility',
    await ev(async () => {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
      await new Promise((r) => setTimeout(r, 100))
      const state = ac.state
      delete document.hidden
      document.dispatchEvent(new Event('visibilitychange'))
      await new Promise((r) => setTimeout(r, 100))
      return [state, ac.state]
    }),
  )
  await p.waitForTimeout(1250)
  await ev(() => {
    const [a, b] = g.match.fighters
    a.pos.x = -0.49
    b.pos.x = 0.49
    press('KeyL')
    fast(() => g.advance(0.46))
    g.stage.render(0)
  })
  await p.screenshot({ path: '.shots/qa/grip.jpg' })
  console.log(
    'rotation',
    await ev(() =>
      fast(() => {
        let max = 0,
          min = 1,
          last = g.director.cameraYaw
        for (let i = 0; i < 720; i++) {
          const [a, b] = g.match.fighters,
            t = i * 0.015
          a.pos.x = -2 * Math.cos(t)
          a.pos.z = -2 * Math.sin(t)
          b.pos.x = -a.pos.x
          b.pos.z = -a.pos.z
          g.advance(0.016)
          const yaw = g.director.cameraYaw,
            d = yaw - last
          last = yaw
          max = Math.max(max, Math.abs(Math.atan2(Math.sin(d), Math.cos(d))))
          const v = g.stage.camera.getWorldDirection(g.stage.camera.position.clone())
          min = Math.min(min, (-v.x * Math.sin(yaw) - v.z * Math.cos(yaw)) / Math.hypot(v.x, v.z))
        }
        return [max, min]
      }),
    ),
  )
  await p.goto(url + '?corrupt#test')
  await wait(() => window.__game?.flow === 'title')
  await key('Enter')
  await ev(() => {
    for (const id of ['settings', 'master']) document.querySelector('[data-id="' + id + '"]').click()
  })
  console.log(await ev(() => __game.settings))
} finally {
  await b.close()
}
