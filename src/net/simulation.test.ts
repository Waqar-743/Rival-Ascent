import test from 'node:test'
import assert from 'node:assert/strict'
import { createMatch } from '../sim'
import { neutral } from '../sim/cpu'
import { atan2, cos, length, sin } from '../sim/math'
import type { MatchConfig } from '../contract'

const config: MatchConfig = {
  mode: 'versus', arena: 'shrine', fighters: ['slate', 'rime'],
  seed: -1, target: 2, roundSeconds: 60, difficulty: 3,
}

test('shared math stays close to native math over arena distances and camera turns', () => {
  for (let k = -5000; k <= 5000; k++) {
    const x = k / 97, y = (k % 317) / 41
    assert.ok(Math.abs(sin(x) - Math.sin(x)) < 1e-14)
    assert.ok(Math.abs(cos(x) - Math.cos(x)) < 1e-14)
    assert.ok(Math.abs(atan2(y, x) - Math.atan2(y, x)) < 1e-15)
    assert.ok(Math.abs(length(x, y) - Math.hypot(x, y)) < 3e-14)
  }
  assert.equal(atan2(-0, -1), -Math.PI)
})

test('each stick follows its own camera, and omitting yaw2 still shares yaw1', () => {
  const shared = createMatch(config), same = createMatch(config), split = createMatch(config)
  const right = { ...neutral(), x: 1 }
  for (let k = 0; k < 300; k++) {
    shared.step(right, 0, right)
    same.step(right, 0, right, 0)
    split.step(right, 0, right, Math.PI)
  }
  assert.deepEqual(shared.state, same.state)
  assert.ok(shared.state.fighters[1].pos.x > 2)
  assert.ok(split.state.fighters[1].pos.x < 2)
})
