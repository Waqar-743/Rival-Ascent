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

function second(pace: PhonePace, hz: number, jsMs = 5, drawMs = 2) {
  let fps = 0
  for (let i = 0; i < hz; i++) if (pace.draw(1 / hz)) fps++
  pace.observe({ fps, jsMs, drawMs }, 1)
  return fps
}

test('45 fps locks, requires sustained headroom and a cut, and stops retrying a failed rate', () => {
  const pace = new PhonePace(1)
  second(pace, 45)
  assert.ok(!pace.limited)
  second(pace, 45)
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
  second(pace, 50)
  second(pace, 50)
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
