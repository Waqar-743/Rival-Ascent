// node tools/qa/controls.mjs <url/#test> <outdir> : drives the on-screen controls with a real mouse and with two fingers.
import { launch, quick } from './browser.mjs'
import { mkdirSync } from 'node:fs'
const [url, out] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const b = await launch()
let bad = 0
const ok = (n, v, d = '') => { if (!v) bad++; console.log(v ? 'ok  ' : 'FAIL', n, d) }
async function open(size, set = {}, mode = 'training', touch = false) {
  const [width, height] = size
  const c = await b.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch })
  const p = await c.newPage()
  p.on('pageerror', (e) => ok('page error', false, e.message))
  await p.goto(url)
  await p.waitForFunction(() => window.__game?.flow === 'title', null, { timeout: 300000 }); await quick(p)
  await p.waitForTimeout(1500)
  await p.evaluate(async ([set, mode]) => {
    Object.assign(__game.settings, set)
    __game.begin({ mode, player: 'ember', rival: 'tide', arena: 'shrine', difficulty: 1 })
  }, [set, mode])
  for (let i = 0; i < 60; i++) {
    if (await p.evaluate(() => __game.match?.phase === 'fight')) break
    await p.keyboard.press('Enter'); await p.waitForTimeout(400)
  }
  // the rival is held at the far side: this run is about the controls, not about winning
  if (mode === 'training') await p.evaluate(() => setInterval(() => { const m = __game.match, r = m?.fighters[1]; if (r && m.phase === 'fight') { r.attack = null; r.pos.x = m.fighters[0].pos.x > 0 ? -6 : 6 } }, 8))
  await p.waitForTimeout(500)
  return p
}
const st = (p) => p.evaluate(() => { const a = __game.match.fighters[0]; return { x: a.pos.x, z: a.pos.z, v: Math.hypot(a.vel.x, a.vel.z), mode: a.mode, attack: a.attack && { ...a.attack }, guard: a.guarding, charge: a.charge, sprint: a.sprinting, g: a.grounded, phase: __game.match.phase } })
const mid = async (p, q) => { await p.locator(q).first().waitFor({ timeout: 15000 }); const r = await p.locator(q).first().boundingBox(); return r && [r.x + r.width / 2, r.y + r.height / 2, r.width] }
const calm = async (p) => { await p.evaluate(() => { const m = __game.match; m.phaseTime = Math.min(m.phaseTime, 5); for (const f of m.fighters) f.hp = 100 }); await p.waitForFunction(() => { const a = __game.match.fighters[0]; return a.mode === 'free' && a.grounded && Math.hypot(a.vel.x, a.vel.z) < 0.1 }, null, { timeout: 6000 }).catch(() => {}); await p.waitForTimeout(250) }
const watch = (p) => p.evaluate(() => { const s = (window.__seen = new Set()); clearInterval(window.__iv); window.__iv = setInterval(() => { const a = __game.match.fighters[0]; s.add(a.mode); if (a.attack) s.add('atk:' + (a.attack.slot)); if (a.attack?.star) s.add('star'); if (!a.grounded) s.add('air'); if (a.guarding) s.add('guarding'); if (a.sprinting) s.add('sprinting') }, 8) })
/** A busy machine may need seconds for what takes a moment on a real one. */
const soon = (p, f) => p.waitForFunction(f, null, { timeout: 8000, polling: 50 }).catch(() => {})
const seen = (p) => p.evaluate(() => [...window.__seen])
for (const scheme of ['arrows', 'wasd']) {
  const p = await open([1280, 720], { scheme })
  ok(scheme + ' visible', await p.locator('.deck .keys').isVisible())
  await p.screenshot({ path: `${out}/${scheme}.png` })
  for (const a of ['punch', 'kick', 'low', 'special', 'guard', 'jump']) {
    await calm(p); await p.evaluate(() => { __game.match.fighters[0].energy = 100 })
    await watch(p); const [x, y] = await mid(p, `.deck .cap.${a}`)
    await p.mouse.move(x, y); await p.mouse.down(); await p.waitForTimeout(140)
    const lit = await p.locator(`.deck .cap.${a}`).evaluate((e) => e.classList.contains('pressed') || e.closest('.deck').hidden)
    await p.mouse.up(); await soon(p, () => [...__seen].some((q) => q !== 'free')); await p.waitForTimeout(400)
    const s = await seen(p); ok(`${scheme} ${a}`, lit && s.some((q) => q !== 'free'), s.join())
    await p.waitForFunction(() => __game.match.phase === 'fight', null, { timeout: 15000 }).catch(() => {}); await p.waitForTimeout(a === 'special' ? 3500 : 300)
  }
  await calm(p); await watch(p)
  { const [x, y] = await mid(p, '.deck [data-code=ShiftLeft]'); await p.mouse.click(x, y, { delay: 60 }); await p.waitForTimeout(300); ok(scheme + ' dodge', (await seen(p)).includes('dodge'), (await seen(p)).join()) }
  await calm(p); await watch(p)
  { const [x, y] = await mid(p, '.deck .cap.kick'); await p.mouse.move(x, y); await p.mouse.down()
    await p.waitForFunction(() => document.querySelector('.s0 .charge').classList.contains('green'), null, { timeout: 4000, polling: 'raf' }).catch(() => {})
    await p.screenshot({ path: `${out}/${scheme}-charge.png` , timeout: 9000 }).catch(() => {})
    await p.mouse.up()
    for (let i = 0; i < 5 && !(await seen(p)).includes('star'); i++) { // the green moment is short: a slow machine gets more tries
      await calm(p); await p.mouse.down()
      await p.waitForFunction(() => document.querySelector('.s0 .charge').classList.contains('green'), null, { timeout: 4000, polling: 'raf' }).catch(() => {})
      await p.mouse.up(); await p.waitForTimeout(300)
    }
    ok(scheme + ' star kick', (await seen(p)).includes('star'), (await seen(p)).join()) }
  await calm(p)
  let [x, y, w] = await mid(p, '.deck .stick'), a = await st(p)
  await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x - w * 0.22, y, { steps: 4 }); await p.waitForTimeout(500)
  let c = await st(p); ok(scheme + ' stick moves', c.v > 0.2 && !c.sprint, JSON.stringify([c.v, c.sprint]))
  await p.mouse.move(x - w * 0.6, y, { steps: 4 }); await p.waitForTimeout(500); c = await st(p); ok(scheme + ' edge sprints', c.sprint, c.v)
  await p.mouse.move(-20, y); await p.mouse.up(); await p.waitForTimeout(500); ok(scheme + ' release far away stops', (await st(p)).v < 0.2)
  { const [kx, ky] = await mid(p, '.deck .keep'); await p.mouse.click(kx, ky)
    await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + w * 0.25, y, { steps: 3 }); await p.mouse.up(); await p.waitForTimeout(350)
    ok(scheme + ' keeps moving', (await st(p)).v > 0.2); await p.screenshot({ path: `${out}/${scheme}-keep.png` })
    await watch(p); const [px, py] = await mid(p, '.deck .cap.punch'); await p.mouse.click(px, py, { delay: 50 }); await p.waitForTimeout(250); ok(scheme + ' attacks while moving', (await seen(p)).some((q) => q.startsWith('atk')), (await seen(p)).join())
    const [sx, sy] = await mid(p, '.deck .stop'); await p.mouse.click(sx, sy); await calm(p); ok(scheme + ' stop', (await st(p)).v < 0.2); await p.mouse.click(kx, ky) }
  { const [dx, dy] = await mid(p, '.deck .cap.right'); await p.mouse.move(dx, dy); await p.mouse.down(); await p.waitForTimeout(300); ok(scheme + ' direction cap', (await st(p)).v > 0.2); await p.mouse.up() }
  await calm(p); await p.keyboard.down(scheme === 'wasd' ? 'KeyA' : 'ArrowLeft'); await p.waitForTimeout(200)
  ok(scheme + ' real key lights cap', await p.locator('.deck .cap.left').evaluate((e) => e.classList.contains('pressed'))); await p.keyboard.up(scheme === 'wasd' ? 'KeyA' : 'ArrowLeft')
  { await calm(p); const [gx, gy] = await mid(p, '.deck .cap.guard'); await p.mouse.move(gx, gy); await p.mouse.down(); await p.keyboard.down('Space'); await p.waitForTimeout(100); await p.mouse.up(); await p.waitForTimeout(150); const g1 = (await st(p)).guard; await p.keyboard.up('Space'); await p.waitForTimeout(200); ok(scheme + ' shared hold', g1 && !(await st(p)).guard)
    await p.mouse.down(); await p.waitForTimeout(80); await p.evaluate(() => dispatchEvent(new Event('blur'))); await p.waitForTimeout(200); ok(scheme + ' blur releases', !(await st(p)).guard); await p.mouse.up() }
  ok(scheme + ' device wording', await p.evaluate(() => document.activeElement === document.body))
  await p.context().close()
}
for (const [n, size, set, touch] of [['1366', [1366, 768], {}], ['1920', [1920, 1080], {}], ['swap', [1280, 720], { leftHanded: true }], ['phone', [844, 390], {}, true], ['phone-swap', [844, 390], { leftHanded: true }, true], ['portrait', [390, 844], {}, true]]) {
  const p = await open(size, set, 'training', !!touch)
  await p.screenshot({ path: `${out}/${n}.png` })
  if (n.startsWith('phone')) {
    const s = await mid(p, '.touch .stick'), k = await mid(p, '.touch .punch'), cdp = await p.context().newCDPSession(p)
    ok(n + ' sides', (s[0] > k[0]) === !set.leftHanded)
    await watch(p)
    const sp = { x: s[0], y: s[1], id: 1 }, mv = { x: s[0] - 30, y: s[1], id: 1 }, kp = { x: k[0], y: k[1], id: 2 }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [sp] }); await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [mv] }); await p.waitForTimeout(300)
    const v = (await st(p)).v
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [mv, kp] }); await p.waitForTimeout(150)
    ok(n + ' two fingers', v > 0.2 && (await seen(p)).some((q) => q.startsWith('atk')), v)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  await p.context().close()
}
{ // two players on one phone: four fingers at once, two on each half
  const p = await open([915, 412], {}, 'versus', true), cdp = await p.context().newCDPSession(p)
  await p.screenshot({ path: `${out}/two.png` })
  const at = async (n, q) => { const r = await p.locator('.duo .touch').nth(n).locator(q).boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2] }
  await p.evaluate(() => { const s = (window.__two = [new Set(), new Set()]); setInterval(() => { const m = __game.match; m.phaseTime = Math.min(m.phaseTime, 5); m.fighters.forEach((f, i) => { f.hp = 100; if (f.attack) s[i].add(f.attack.slot); if (Math.hypot(f.vel.x, f.vel.z) > 0.3) s[i].add('moves') }) }, 8) })
  const s1 = await at(0, '.stick'), s2 = await at(1, '.stick'), b1 = await at(0, '.punch'), b2 = await at(1, '.kick')
  ok('two halves', s1[0] < 457 && b1[0] < 457 && s2[0] > 457 && b2[0] > 457, [s1[0], b1[0], s2[0], b2[0]].map(Math.round).join())
  const pt = ([x, y], id, dx = 0) => ({ x: x + dx, y, id })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt(s1, 1), pt(s2, 2)] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [pt(s1, 1, -30), pt(s2, 2, 30)] }); await p.waitForTimeout(400)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt(s1, 1, -30), pt(s2, 2, 30), pt(b1, 3), pt(b2, 4)] }); await p.waitForTimeout(90)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await p.waitForTimeout(400)
  const two = await p.evaluate(() => __two.map((s) => [...s].join('+')))
  ok('two players', two[0].includes('moves') && two[0].includes('punch') && two[1].includes('moves') && two[1].includes('kick'), two.join(' | '))
  // a pad hides only the buttons of its player, a finger brings them back
  await p.evaluate(() => { const g = { connected: true, axes: [0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false })) }; g.buttons[2].pressed = true; navigator.getGamepads = () => [g] }); await soon(p, () => document.querySelector('.duo .touch').hidden)
  const shown = () => p.evaluate(() => [...document.querySelectorAll('.duo .touch')].map((e) => !e.hidden).join())
  ok('pad hides one side', (await shown()) === 'false,true', await shown())
  await p.evaluate(() => { navigator.getGamepads()[0].buttons[2].pressed = false }); await p.touchscreen.tap(200, 200); await soon(p, () => !document.querySelector('.duo .touch').hidden); ok('finger brings it back', (await shown()) === 'true,true', await shown())
  await p.context().close()
}
{ // a tap leaves the button in its own colour; a thumb that stays on the stick walks on in the next round
  const p = await open([915, 412], {}, 'single', true), cdp = await p.context().newCDPSession(p), s = await mid(p, '.touch .stick')
  const look = (a) => p.evaluate((a) => { const c = getComputedStyle(document.querySelector('.touch .' + a)); return c.backgroundImage.slice(0, 15) + c.backgroundColor }, a), before = await look('punch')
  await p.locator('.touch .punch').tap(); await p.waitForTimeout(300); ok('own colour after a tap', before === await look('punch') && before.startsWith('radial-gradient'), await look('punch'))
  const held = { x: s[0] + 40, y: s[1], id: 1 }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...held, x: s[0] }] }); await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [held] })
  await p.evaluate(() => { __game.match.fighters[1].hp = 0; window.__round = __game.match.round })
  await p.waitForFunction(() => { document.querySelector('[data-id=skip]')?.click(); return __game.match.round > __round && __game.match.phase === 'fight' }, null, { timeout: 60000 }); await p.waitForTimeout(350)
  ok('held stick walks on', (await st(p)).v > 0.2 || (await st(p)).mode !== 'free', JSON.stringify(await st(p)))
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await p.waitForTimeout(500); ok('letting go stops', (await p.evaluate(() => [__game.flow, document.querySelector('.touch .stick i').style.transform].join())).endsWith('translate(0%, 0%)'), await p.evaluate(() => document.querySelector('.touch .stick i').style.transform))
  await p.context().close()
}
{ // arrows instead of the stick: slide between them, tap twice and hold to run
  const p = await open([844, 390], { walk: 'arrows' }, 'training', true), cdp = await p.context().newCDPSession(p), [x, y, w] = await mid(p, '.touch .dpad')
  await p.screenshot({ path: `${out}/dpad.png` })
  const touch = (type, dx = 0, dy = 0) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: x + dx * w, y: y + dy * w, id: 1 }] })
  const lit = () => p.evaluate(() => document.querySelector('.touch .dpad').dataset.way)
  await calm(p); await touch('touchStart', -0.34); await p.waitForTimeout(350); let c = await st(p); ok('arrow walks', c.v > 0.2 && !c.sprint && (await lit()) === 'l', JSON.stringify([c.v, c.sprint, await lit()]))
  await touch('touchMove', 0.3, -0.3); await p.waitForTimeout(150); ok('slides to a corner', (await lit()) === 'ur', await lit())
  await touch('touchEnd'); await p.waitForTimeout(500); ok('arrow stops', (await st(p)).v < 0.2)
  await touch('touchStart', 0.34); await touch('touchEnd'); await p.waitForTimeout(60); await touch('touchStart', 0.34); await p.waitForTimeout(350); c = await st(p); ok('two taps run', c.sprint && c.v > 1, JSON.stringify([c.v, c.sprint])); await touch('touchEnd')
  await p.context().close()
}
for (const touch of [true, false]) { // every button goes where the player drags it, and stays there
  const n = touch ? 'phone' : 'laptop', size = touch ? [844, 390] : [1280, 720], c = await b.newContext({ viewport: { width: size[0], height: size[1] }, hasTouch: touch, isMobile: touch }), p = await c.newPage()
  p.on('pageerror', (e) => ok('page error', false, e.message))
  const start = async () => { await p.goto('about:blank'); await p.goto(url); await p.waitForFunction(() => window.__game?.flow === 'title', null, { timeout: 300000 }); await quick(p) }
  const go = (id) => p.locator(`[data-id="${id}"]`).first().click(), kick = touch ? '[data-spot=kick]' : '[data-spot=KeyD]'
  const box = async (q) => { const r = await p.locator(q).first().boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2, r.width].map(Math.round) }
  const drag = async (q, x, y) => { const [a, b] = await box(q); await p.mouse.move(a, b); await p.mouse.down(); await p.mouse.move((a + x) / 2, (b + y) / 2, { steps: 3 }); await p.mouse.move(x, y, { steps: 3 }); await p.mouse.up() }
  await start(); await p.keyboard.press('Enter'); await go('settings'); await go('layout')
  await drag('.bench ' + kick, 420, 200); let k = await box('.bench ' + kick); ok(n + ' drag', Math.abs(k[0] - 420) < 3 && Math.abs(k[1] - 200) < 3, k.join())
  await go('more'); await go('more'); const big = await box('.bench ' + kick); ok(n + ' bigger', big[2] > k[2] * 1.15, big.join())
  await drag('.bench ' + kick, size[0] + 50, 200); const edge = await box('.bench ' + kick); ok(n + ' stays on the screen', edge[0] + edge[2] / 2 <= size[0] + 1, edge.join())
  await drag('.bench ' + kick, 420, 200); await drag('.bench [data-spot=move]', touch ? 180 : 300, 230)
  await p.screenshot({ path: `${out}/${n}-layout.png` }); await go('done'); ok(n + ' back to settings', await p.locator('[data-id=layout]').isVisible())
  await start() // the page is opened again, the places are still there
  await p.evaluate(() => void __game.begin({ mode: 'training', player: 'ember', rival: 'tide', arena: 'shrine', difficulty: 1 }))
  for (let i = 0; i < 60; i++) { if (await p.evaluate(() => __game.match?.phase === 'fight')) break; await p.keyboard.press('Enter'); await p.waitForTimeout(400) }
  await p.waitForTimeout(500); k = await box(kick); ok(n + ' kept after a restart', Math.abs(k[0] - 420) < 4 && Math.abs(k[1] - 200) < 4, k.join())
  await watch(p); if (touch) await p.touchscreen.tap(k[0], k[1]); else await p.mouse.click(k[0], k[1], { delay: 50 }); await soon(p, () => __seen.has('atk:kick')); ok(n + ' moved button kicks', (await seen(p)).includes('atk:kick'), (await seen(p)).join())
  await p.screenshot({ path: `${out}/${n}-own.png` })
  await p.evaluate(() => { __game.settings.layouts = {} }); await c.close()
}
{ // a second tap turns the kick into the 360 degree one; wins and losses are counted
  const p = await open([1280, 720], {}, 'single'), [kx, ky] = await mid(p, '.deck .cap.kick')
  await p.evaluate(() => { const m = __game.match, [a, r] = m.fighters; r.pos.x = a.pos.x; r.pos.z = a.pos.z + (r.pos.z > a.pos.z ? 1.2 : -1.2); window.__moves = new Set(); setInterval(() => { const m = __game.match; if (m?.fighters[0].attack) __moves.add(m.fighters[0].attack.move); if (m) m.fighters[1].attack = null }, 5) })
  await p.mouse.move(kx, ky); let m = ''
  for (let n = 0; n < 5 && !m.includes('spin'); n++) { // the rival may parry the first kick, or the machine may stop between the taps
    for (let i = 0; i < 2; i++) { await p.mouse.down(); await p.waitForTimeout(60); await p.mouse.up(); await p.waitForTimeout(110) }
    await soon(p, () => __moves.has('spin')); m = await p.evaluate(() => [...__moves].join())
  }
  ok('two taps spin', m.includes('kick') && m.includes('spin'), m)
  const count = () => p.evaluate(() => JSON.parse(localStorage.getItem('rival-ascent:record') ?? '{}').ember ?? { won: 0, lost: 0 }), was = await count()
  await p.evaluate(() => { __game.match.wins[0] = __game.config.target - 1; __game.match.fighters[1].hp = 0 })
  await p.waitForFunction(() => { document.querySelector('[data-id=skip]')?.click(); return __game.flow === 'result' }, null, { timeout: 90000 }); await p.waitForTimeout(400)
  const now = await count(); ok('win counted', now.won === was.won + 1 && now.lost === was.lost, JSON.stringify(now)); await p.screenshot({ path: `${out}/result.png` })
  await p.locator('[data-id=board]').first().click(); await p.waitForTimeout(400); ok('leaderboard leads with the winner', (await p.locator('.ranks .line:not(.top) strong').first().textContent()) === 'Ember'); await p.screenshot({ path: `${out}/board.png` })
  await p.locator('[data-id=back]').first().click(); ok('back to the result', await p.locator('[data-id=board]').first().isVisible())
  await p.context().close()
}
{ // leaving the page pauses the fight
  const p = await open([915, 412], {}, 'training', true)
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { get: () => true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')) }); await p.waitForTimeout(200)
  ok('hidden pauses', await p.evaluate(() => document.querySelector('#ui').dataset.page) === 'pause'); await p.context().close()
}
{ const p = await open([1280, 720], {}, 'versus'); ok('versus hidden', !(await p.locator('.deck').isVisible())); await p.context().close() }
{ const p = await open([1280, 720], { onScreen: false }); ok('setting off hides', !(await p.locator('.deck').isVisible())); await p.context().close() }
await b.close(); console.log(bad ? bad + ' FAILED' : 'ALL OK'); process.exit(bad ? 1 : 0)
