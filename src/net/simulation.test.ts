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

test('restore includes pending events, CPU reaction memory, RNG and signed zero', () => {
  for (const mode of ['versus', 'demo'] as const) {
    const a = createMatch({ ...config, mode }), b = createMatch({ ...config, mode })
    const stick = { ...neutral(), x: 1 }
    for (let n = 1; n <= 3000; n++) {
      stick.dodge = n % 181 === 0
      stick.punch = n % 39 === 0
      a.step(stick, 0, stick, Math.PI)
      if (n === 1) a.state.fighters[0].vel.z = -0
      if (n % 83 === 1) {
        assert.ok(b.restore(a.save()))
        assert.deepEqual(b.state, a.state)
        assert.equal(b.fingerprint(), a.fingerprint())
      } else b.step(stick, 0, stick, Math.PI)
      if (n % 83 === 0) {
        assert.equal(b.save(), a.save())
        assert.deepEqual(b.drain(), a.drain())
      }
    }
  }
})

test('network restores validate every part before changing the match', () => {
  const m = createMatch(config)
  m.drain()
  const text = m.save()
  const original = m.fingerprint()
  const changed = JSON.parse(text)
  changed.mem[1].inv++
  assert.ok(m.restore(JSON.stringify(changed), 0))
  assert.notEqual(m.fingerprint(), original)
  assert.ok(m.restore(text, 0))
  assert.ok(!m.restore(text, 1))
  for (const bad of ['{', text.replace('"hp":100', '"hp":1e999'), text.replace('"key":""', '"key":"__proto__"'),
    text.replace('"events":[]', '"events":[{}]'), text.replace('"attack":null', '"attack":{}')]) {
    assert.ok(!m.restore(bad, 0))
    assert.equal(m.save(), text)
  }
})
