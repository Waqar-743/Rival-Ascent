import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanLayouts } from './layout'

test('places of buttons from the storage stay on the screen', () => {
  assert.deepEqual(cleanLayouts({ touch: { kick: [2, -1, 9], punch: [0.5, 0.5, 0.1], low: ['a', 1, 1], move: [0.2, NaN, 1] }, evil: { kick: [0, 0, 1] }, wasd: 4 }), {
    touch: { kick: [1, 0, 1.8], punch: [0.5, 0.5, 0.6] },
  })
  assert.deepEqual(cleanLayouts('junk'), {})
})
