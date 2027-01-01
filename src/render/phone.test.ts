import test from 'node:test'
import assert from 'node:assert/strict'
import { PhonePace } from './phone'
import { contactPose } from './contact'
import { fightSettings, Lockstep } from '../net/lockstep'
import { neutral } from '../sim/cpu'
import { createMatch } from '../sim'

const config = fightSettings({ mode: 'versus', fighters: ['ember', 'tide'], arena: 'shrine',
  target: 2, difficulty: 1, roundSeconds: 60, seed: 42 }, 0, false, false)

test('30 pictures per second on 60, 90 and 120 Hz displays, including timestamp noise', () => {
  for (const hz of [60, 90, 120]) {
    const pace = new PhonePace(2)
    let last = 0
    for (let i = 1; i <= hz * 60; i++) {
      if (pace.draw(1 / hz + (i % 2 ? .001 : -.001))) {
        assert.equal(i - last, hz / 30)
        last = i
      }
    }
    assert.equal(last, hz * 60)
  }
})

function second(pace: PhonePace, hz: number, jsMs = 5, drawMs = 2, rung = 1, fighting = true) {
  let fps = 0
  for (let i = 0; i < hz; i++) if (pace.draw(1 / hz)) fps++
  pace.observe({ fps, jsMs, drawMs }, rung, fighting)
  return fps
}

test('lite 1 stays unlocked near 50 Hz and ignores slow menus and brief dips', () => {
  const pace = new PhonePace(1)
  for (let i = 0; i < 8; i++) second(pace, 32, 5, 2, 1, false)
  for (const hz of [50, 51, 52, 55, 56, 45, 44, 50, 49, 50]) {
    assert.equal(second(pace, hz), hz)
    assert.ok(!pace.limited)
  }
  assert.equal(pace.next(1, true), 1)
})

test('lite 1 tries fewer pixels at a cut before locking, and measures the new step afresh', () => {
  const pace = new PhonePace(1)
  for (let i = 0; i < 4; i++) {
    second(pace, 44)
    assert.equal(pace.next(1, false), 1)
    assert.ok(!pace.limited)
  }
  assert.equal(pace.next(1, true), 0)
  for (let i = 0; i < 2; i++) second(pace, 45, 5, 2, 0)
  assert.ok(!pace.limited)
  second(pace, 45, 5, 2, 0)
  assert.ok(pace.limited)
})

test('lite 1 bounds the wait for a cut and skips the trial for fixed quality', () => {
  for (const auto of [true, false]) {
    const pace = new PhonePace(1, false, auto)
    for (let i = 0; i < (auto ? 6 : 3); i++) second(pace, 42)
    assert.ok(pace.limited)
  }
})

test('CPU overload locks, requires sustained headroom and a cut, and stops retrying a failed rate', () => {
  const pace = new PhonePace(1)
  second(pace, 45, 20)
  second(pace, 45, 20)
  assert.ok(!pace.limited)
  second(pace, 45, 20)
  assert.ok(pace.limited)
  assert.equal(second(pace, 45), 30)
  for (let i = 0; i < 29; i++) {
    assert.equal(second(pace, 60), 30)
    assert.equal(pace.next(1, true), 1)
    assert.ok(pace.limited)
  }
  second(pace, 60)
  pace.next(1, false)
  assert.ok(pace.limited)
  pace.next(1, true)
  assert.ok(!pace.limited)
  for (let i = 0; i < 3; i++) second(pace, 45, 20)
  for (let i = 0; i < 90; i++) { second(pace, 60); pace.next(1, true) }
  assert.ok(pace.limited)
})

test('a slow spell cannot build up extra pictures to repay during recovery', () => {
  const pace = new PhonePace(1, true)
  assert.equal(second(pace, 25), 25)
  assert.equal(second(pace, 60), 30)
  assert.equal(second(pace, 90), 30)
  let pictures = 0
  for (let i = 0; i < 40; i++) if (pace.draw(i % 2 ? 2/60 : 1/60)) pictures++
  assert.equal(pictures, 30)
})

test('only reduce pixels during a fight for sustained overload with room on the CPU', () => {
  for (const [js, draw, next] of [[8, 3, 0], [39, 4, 1], [28, 25, 1]]) {
    const pace = new PhonePace(1)
    second(pace, 20, js, draw)
    assert.equal(pace.next(1, false), 1)
    second(pace, 20, js, draw)
    assert.equal(pace.next(1, false), next)
  }
})

test('a saved contact pose is independent of the next simulation tick', () => {
  const { state } = createMatch(config.config)
  const f = state.fighters[0]
  f.attack = { slot: 'punch', move: 'punch', clip: 0, travel: 1, u: .4, hit: .4,
    power: 0, star: false, chain: 0, connected: true }
  const pose = contactPose(state)
  assert.deepEqual(pose, state)
  f.attack.u = .6
  f.pos.x++
  assert.equal(pose.fighters[0].attack?.u, .4)
  assert.notEqual(pose.fighters[0].pos.x, f.pos.x)
})

test('30 Hz pictures leave all input samples, 60 packets per second and the match clock intact', () => {
  for (const hz of [60, 90, 120]) {
    const pace = new PhonePace(2)
    let packets = 0, reads = 0, frames = 0
    const sync = new Lockstep(config, 0, {
      sendFast(bytes) { packets++; sync.fast(bytes) },
      sendSure() {},
    })
    const read = () => { reads++; return neutral() }
    for (let i = 0; i < 5 * hz; i++) {
      const draw = pace.draw(1 / hz)
      sync.frame(1 / hz, read, 0)
      if (draw) frames++
    }
    assert.equal(frames, 150)
    assert.equal(packets, 300)
    assert.equal(reads, 600)
    assert.equal(sync.step, 600)
    assert.equal(sync.match.state.clock, 57.2)
  }
})
