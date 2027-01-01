import test from 'node:test'
import assert from 'node:assert/strict'
import { neutral } from './cpu'
import { createInput } from './input'
import { createMatch } from './index'
import type { Intent, FighterId, GameEvent } from '../contract'
import { FIGHTERS } from '../data'
function setup(id: FighterId = 'ember') {
  const m = createMatch({
    mode: 'versus',
    difficulty: 2,
    fighters: [id, 'tide'],
    target: 1,
    roundSeconds: 90,
    arena: 'fuji',
    seed: 123,
  })
  const [a, b] = m.state.fighters,
    events: GameEvent[] = []
  function run(n: number, x: Partial<Intent> = {}, y: Partial<Intent> = {}) {
    const l = { ...neutral(), ...x },
      r = { ...neutral(), ...y }
    while (n-- > 0) {
      m.step(l, 0, r)
      events.push(...m.drain())
    }
  }
  run(264)
  a.pos.x = -0.48
  b.pos.x = 0.48
  return { m, a, b, run, events }
}
test('seed, bounds and separation through corner pressure', () => {
  function trial() {
    const { m, a, b } = setup('basalt')
    const x = neutral(),
      y = neutral()
    for (let i = 0; i < 6500; i++) {
      x.x = 1
      x.sprint = true
      y.x = i < 400 ? 1 : -1
      y.y = Math.sin(i * 0.035) * 0.4
      x.punch = y.punch = i % 77 === 0
      m.step(x, i * 0.0004, y)
      for (const f of [a, b]) assert.ok(Math.hypot(f.pos.x, f.pos.z) <= 6.000001)
      assert.ok(
        Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z) >=
          FIGHTERS[a.id].radius + FIGHTERS[b.id].radius - 1e-6,
      )
    }
    return [m.state, m.drain()]
  }
  assert.deepEqual(trial(), trial())
})
test('chain to heavy', () => {
  const { a, b, run } = setup()
  for (let k = 0; k < 3; k++) {
    run(1, { punch: true })
    assert.equal(a.attack?.chain, k)
    run(27)
  }
  assert.equal(a.attack?.slot, 'heavy')
  run(14)
  assert.equal(b.mode, 'down')
})
test('charge thresholds, guard crush and overhold', () => {
  for (const n of [0, 73, 74, 87, 88, 125]) {
    const { a, b, run } = setup()
    run(n, { kickHeld: true }, { guard: true })
    run(1, { kickReleased: true }, { guard: true })
    const star = n >= 74 && n <= 87
    assert.equal(a.attack?.star, star)
    run(52, {}, { guard: true })
    assert.equal(b.mode === 'down', star)
  }
})
test('guard just before contact parries', () => {
  const { run, a, b, events } = setup()
  run(1, { punch: true })
  run(14)
  run(9, {}, { guard: true })
  assert.equal(a.mode, 'stun')
  assert.equal(b.hp, 100)
  assert.ok(b.energy && events.some((e) => e.type === 'parry'))
})
test('throw holds, lifts and slams through guard', () => {
  const { run, b } = setup('basalt')
  run(1, { low: true }, { guard: true })
  run(55, {}, { guard: true })
  assert.equal(b.mode, 'grabbed')
  assert.ok(b.pos.y > 0)
  run(34)
  assert.equal(b.mode, 'down')
  assert.ok(b.hp < 100)
})
test('KO ends match, tied time-up repeats round', () => {
  const { run, b, m, events } = setup()
  m.config.roundSeconds = 0.1
  run(300)
  assert.equal(m.state.round, 2)
  assert.ok(events.some((e) => e.type === 'timeUp' && e.winner === null))
  m.config.roundSeconds = 90
  run(264)
  b.hp = 1
  b.pos.x = -1
  run(1, { punch: true })
  run(310)
  assert.equal(m.state.phase, 'matchEnd')
  assert.equal(m.state.winner, 0)
  assert.ok(events.some((e) => e.type === 'hit' && e.final))
  assert.ok(events.some((e) => e.type === 'ko' && e.perfect))
})
test('input press and release between ticks, two pads, touch, blur', () => {
  const buttons = Array.from({ length: 16 }, () => ({ pressed: false }))
  const pads = [null, { buttons, axes: [0.12, 0] }] as unknown[]
  const win = Object.assign(new EventTarget(), { performance, navigator: { getGamepads: () => pads } })
  const input = createInput(win as unknown as Window)
  function key(code: string, type = 'keydown') {
    win.dispatchEvent(Object.assign(new Event(type), { code }))
  }
  for (const k of ['KeyS', 'KeyD']) {
    key(k)
    key(k, 'keyup')
  }
  const o = input.read(0)
  assert.ok(o.punch && o.kickReleased && !o.kickHeld)
  assert.equal(o.x, 0)
  assert.ok(!input.read(0).punch && !input.read(0).kickReleased)
  input.touch.button('kick', true)
  input.touch.stick(1, 1)
  assert.ok(input.read(0).kickHeld)
  input.touch.button('kick', false)
  assert.ok(input.read(0).kickReleased)
  pads[0] = { buttons: [], axes: [0, 0] }
  buttons[2].pressed = true
  assert.ok(input.read(1).punch && !input.read(1).punch)
  input.versus = true
  key('KeyJ')
  assert.ok(input.read(0).punch)
  input.clear()
  assert.ok(!input.read(1).punch)
  assert.equal(input.read(0).x, 0)
})
test('a quick tap is a dodge even when the frame comes late', () => {
  let t = 0
  const win = Object.assign(new EventTarget(), { performance: { now: () => t }, navigator: {} })
  const input = createInput(win as unknown as Window)
  const key = (type: string, timeStamp: number) => win.dispatchEvent(Object.defineProperty(Object.assign(new Event(type), { code: 'ShiftLeft' }), 'timeStamp', { value: timeStamp }))
  t = 1000
  key('keydown', 940)
  t = 1400 // the page was busy for 400 ms; the key itself was down for 70
  key('keyup', 1010)
  assert.ok(input.read(0).dodge)
  key('keydown', 2000)
  key('keyup', 2400)
  assert.ok(!input.read(0).dodge)
})
test('first tick acceleration and braking', () => {
  const { a, run } = setup()
  run(1, { y: 1 })
  assert.ok(a.pos.z < 0 && a.vel.z > -0.2)
  run(14, { y: 1 })
  assert.equal(a.vel.z, -1.97)
  run(10)
  assert.equal(a.vel.z, 0)
})
test('three timed taps reach the finisher for the whole roster', () => {
  for (const id of Object.keys(FIGHTERS) as FighterId[]) {
    for (const ms of [120, 150, 180, 200, 250]) {
      const { a, run } = setup(id)
      const taps = [0, Math.round(ms * 0.12), Math.round(ms * 0.24)]
      for (let i = 0; i < 120 && a.attack?.slot !== 'heavy'; i++) run(1, { punch: taps.includes(i) })
      assert.equal(a.attack?.slot, 'heavy', id + ' at ' + ms + 'ms')
    }
  }
})

test('two kicks in a row end in the 360 degree kick, for the whole roster', () => {
  for (const id of Object.keys(FIGHTERS) as FighterId[]) {
    const { a, run } = setup(id)
    // the second tap comes when the first kick has just landed
    const tap = () => { run(6, { kickHeld: true }); run(1, { kickReleased: true }) },
      now = () => a.attack?.move as string | undefined
    tap()
    assert.equal(now(), 'kick', id)
    for (let i = 0; i < 150 && !a.attack?.connected; i++) run(1)
    run(3)
    tap()
    for (let i = 0; i < 90 && now() !== 'spin'; i++) run(1)
    assert.equal(now(), 'spin', id)
  }
  // two very quick taps count too, also when nobody is there to be hit
  const { a, b, run } = setup('slate'),
    tap = () => { run(4, { kickHeld: true }); run(1, { kickReleased: true }) }
  b.pos.x = a.pos.x > 0 ? -6 : 6
  tap()
  run(8)
  tap()
  for (let i = 0; i < 150 && a.attack?.move !== 'spin'; i++) run(1)
  assert.equal(a.attack?.move, 'spin')
})

test('every fighter has a turning kick on the ground and a kick in the air', () => {
  for (const f of Object.values(FIGHTERS)) {
    assert.match(String(f.moves.spin.clip), /back-kick|hook-kick|spin-crescent|twist-kick|tornado/, f.id)
    assert.match(String(f.moves.air.clip), /^air-.*kick$/, f.id)
  }
})

test('a pad wakes touch-only input immediately and disconnect clears held buttons', () => {
  let calls = 0, connected = false
  const events = new EventTarget()
  const input = createInput(Object.assign(events, {
    ongamepadconnected: null,
    performance: { now: () => 123 },
    navigator: { getGamepads() {
      calls++
      return connected ? [{ connected, buttons: { 5: { pressed: true } }, axes: [] }] : [null]
    } },
  }) as unknown as Window)
  for (let i = 0; i < 120; i++) input.read(0)
  assert.equal(calls, 1)
  connected = true
  events.dispatchEvent(new Event('gamepadconnected'))
  assert.equal(input.read(0).guard, true)
  connected = false
  assert.equal(input.read(0).guard, false)
  assert.equal(input.device, 'keyboard')
})

test('arrows on the screen run only when they are told to', () => {
  let t = 0
  const input = createInput({ performance: { now: () => t }, navigator: {}, addEventListener() {} } as unknown as Window)
  input.touch.stick(1, 0, false, 0, false)
  t = 900
  assert.equal(input.read(0).sprint, false)
  input.touch.stick(1, 0, false, 0, true)
  assert.equal(input.read(0).sprint, true)
  input.touch.stick(0, 0, false, 0, false)
  assert.equal(input.read(0).sprint, false)
})

test('touch sprint requires sustained extension and resets on release or clear', () => {
  let t = 0
  const input = createInput({
    performance: { now: () => t },
    navigator: {},
    addEventListener() {},
  } as unknown as Window)
  const stick = input.touch.stick
  stick(1, 0)
  t = 249
  assert.equal(input.read(0).sprint, false)
  stick(0.96, 0)
  t = 250
  stick(0, 0.97)
  t = 499
  assert.equal(input.read(0).sprint, false)
  t = 500
  assert.equal(input.read(0).sprint, true)
  assert.equal(input.read(1).sprint, false)
  stick(0.85, 0)
  assert.equal(input.read(0).sprint, true)
  stick(0.849, 0)
  assert.equal(input.read(0).sprint, false)
  stick(1, 0)
  t = 800
  input.clear()
  assert.equal(input.read(0).sprint, false)
})
