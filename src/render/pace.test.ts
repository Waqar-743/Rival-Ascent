import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Pace } from './pace'

test('stable refresh rates and mixed 90 Hz cadence do not lower quality', () => {
  for (const times of [[1/60], [1/90], [1/120], [1/90, 2/90]]) {
    const pace = new Pace()
    let rung = 2
    for (let i = 0; i < 2000; i++) {
      rung = pace.sample(rung, times[i % times.length])
      assert.ok(rung >= 2 && rung < 7)
    }
    assert.ok(rung > 2)
  }
})

test('sustained overload reaches emergency quality quickly, including long frames', () => {
  for (const dt of [1/20, 1/30, .25]) {
    const pace = new Pace()
    let rung = 2
    for (let i = 0; i < 14; i++) rung = pace.sample(rung, dt)
    assert.equal(rung, 0)
    for (let i = 0; i < 3500; i++) rung = pace.sample(rung, 1/60)
    assert.equal(rung, 0)
  }
})

test('one long frame does not cause a quality change', () => {
  const pace = new Pace()
  for (let i = 0; i < 240; i++) assert.equal(pace.sample(4, i === 60 ? .27 : 1/60), 4)
})
