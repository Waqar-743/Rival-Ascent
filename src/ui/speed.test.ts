import assert from 'node:assert/strict'
import test from 'node:test'
import { Speed } from './speed'
import { meter } from '../render/meter'

test('fight summary skips old frame gaps, samples once a second and survives a replay', () => {
  const speed = new Speed()
  const m = { ...meter, gpu: 'Test GPU', lite: 2, step: 1, fps: 30, jsMs: 8, drawMs: 5,
    worstMs: 800, width: 640, height: 288 }
  const n = { speed: 1, delayMs: 50, rttMs: 16, stalls: 0 }
  speed.resume(100)
  assert.equal(speed.summary(), '')
  assert.equal(speed.sample(200, m, n), false)
  assert.ok(speed.sample(1100, m, n))
  assert.match(speed.line, /30 fps .*Script 8 ms .*Draw 5 ms .*640×288 .*Lite 2 .*Step 1 .*Game 100%/)
  assert.equal(speed.sample(1200, m, n), false)
  speed.sample(5200, { ...m, worstMs: 41 }, n)
  speed.resume(15000)
  speed.sample(16000, { ...m, fps: 60 }, { ...n, speed: .7, rttMs: 22, stalls: 2 })
  assert.equal(speed.summary(), 'Average 40.0 fps · Slowest frame 41 ms\n640×288 · Lite 2 · Step 1\nGPU Test GPU\nGame 90% · Input 50 ms · Ping 18 ms · Stalls 2')
})

test('solo speed has no network counters and waits for a picture', () => {
  const speed = new Speed()
  speed.resume(0)
  assert.equal(speed.sample(1000, meter), false)
  assert.ok(speed.sample(6000, { ...meter, width: 640, fps: 30, worstMs: 35 }))
  assert.doesNotMatch(speed.line + speed.summary(), /Ping|Stalls/)
})
