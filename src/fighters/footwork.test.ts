import assert from 'node:assert/strict'
import test from 'node:test'
import { FIGHTER_ORDER } from '../data'
import { createMatch } from '../sim'
import { neutral } from '../sim/cpu'
import { Footwork } from './footwork'

test('movement starts on input and planted targets stay fixed through changes of gait and facing', () => {
  for (const id of FIGHTER_ORDER) {
    const match = createMatch({
      mode: 'versus', difficulty: 2, fighters: [id, 'tide'], target: 1,
      roundSeconds: 90, arena: 'shrine', seed: 17,
    })
    const actor = match.state.fighters[0]
    const gait = new Footwork(id, .21, .22)
    const input = neutral()
    while (match.state.phase === 'intro') match.step(input, 0)
    const contacts = [0, 0]
    const last = gait.feet.map(() => ({ x: 0, z: 0, down: false }))
    for (let frame = 0; frame < 240; frame++) {
      input.x = frame === 0 || frame >= 153 ? 0 : frame < 48 ? 1 : -1
      input.y = frame >= 153 && frame < 204 ? 1 : 0
      input.sprint = frame >= 48 && frame < 94
      input.guard = frame >= 120 && frame < 180
      match.step(input, 0)
      match.step(input, 0)
      const { pos, vel, yaw, sprinting, guarding } = actor
      const c = Math.cos(yaw), sn = Math.sin(yaw), speed = Math.hypot(vel.x, vel.z)
      gait.update(1 / 60, pos.x, pos.z, yaw, speed, (c * vel.x - sn * vel.z) / (speed || 1),
        (sn * vel.x + c * vel.z) / (speed || 1), sprinting, guarding, false)
      if (frame === 1) assert.ok(gait.feet.some(f => f.lift > .015), id)
      for (const [i, foot] of gait.feet.entries()) {
        const x = pos.x + c * foot.localX + sn * foot.localZ
        const z = pos.z - sn * foot.localX + c * foot.localZ
        const down = foot.lift === 0
        if (down && last[i].down) {
          assert.ok(Math.hypot(x - last[i].x, z - last[i].z) < 1e-6, id)
          contacts[i]++
        }
        last[i] = { x, z, down }
      }
    }
    assert.ok(contacts.every(n => n > 60), id)
    assert.ok(last.every(f => f.down), id)
  }
})

test('walkout plants alternate on the dust cues and stay fixed until toe-off', () => {
  for (const id of FIGHTER_ORDER) {
    const gait = new Footwork(id, .21, .22)
    const interval = gait.style.stride / 2.5
    for (let i = 0; i < 4; i++) {
      const foot = gait.feet[i % 2]
      gait.entrance(i * interval)
      const start = foot.localZ
      assert.ok(foot.lift < 1e-6)
      gait.entrance((i + .9) * interval)
      assert.ok(Math.abs(foot.localZ + .9 * interval * 1.25 - start) < 1e-6, id)
      assert.ok(gait.feet[1 - i % 2].lift > .02, id)
    }
  }
})

test('idle adjusts footing periodically unless reduced motion is enabled', () => {
  for (const quiet of [false, true]) {
    const gait = new Footwork('ember', .21, .22)
    let peak = 0
    for (let i = 0; i < 180; i++) {
      gait.update(1 / 60, 0, 0, 0, 0, 0, 0, false, false, quiet)
      peak = Math.max(peak, gait.feet[0].lift)
    }
    assert.equal(peak > .03, !quiet)
  }
})
