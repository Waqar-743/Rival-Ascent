import test from 'node:test'
import assert from 'node:assert/strict'
import { phoneTier, testTier, initialStep } from './tier'

test('WebGL GPU strings distinguish entry phones from strong GPUs and computers', () => {
  for (const gpu of ['ANGLE (ARM, Mali-G52 MC2, OpenGL ES 3.2)', 'Mali-G51', 'Mali-T880', 'Adreno (TM) 506', 'Adreno 610']) {
    assert.equal(phoneTier(true, gpu, 8, 4), 1)
    assert.equal(phoneTier(false, gpu, 4, 2), 0)
  }
  for (const gpu of ['PowerVR Rogue GE8320', 'Imagination PowerVR GE8300', 'Mali-G31', 'Mali-T720'])
    assert.equal(phoneTier(true, gpu, 8, 4), 2)
  for (const gpu of ['Mali-G710', 'Mali-G78 MP20', 'Adreno (TM) 740', 'Apple GPU', 'Immortalis-G715'])
    assert.equal(phoneTier(true, gpu, 8), 0)
  assert.equal(phoneTier(true, 'WebKit WebGL', 8), 1)
  assert.equal(phoneTier(true, 'WebKit WebGL', 4), 2)
  assert.equal(phoneTier(true, 'Adreno 610', 8, 2), 2)
  assert.equal(phoneTier(false, 'WebKit WebGL', 4), 0)
})

test('test overrides include zero and reject out of range values', () => {
  assert.equal(testTier('#test&lite=0'), 0)
  assert.equal(testTier('#lite=2'), 2)
  assert.equal(testTier('#test'), undefined)
  assert.equal(testTier('#lite=22'), undefined)
})

test('fresh lite profiles start small while existing full profiles keep their step', () => {
  assert.equal(initialStep(1, true, null), 1)
  assert.equal(initialStep(2, true, null), 0)
  assert.equal(initialStep(1, true, '-1'), 0)
  assert.equal(initialStep(2, true, '4'), 0)
  assert.equal(initialStep(0, true, '4'), 5)
  assert.equal(initialStep(0, false, null), 4)
})
