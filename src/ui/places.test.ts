import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanLayouts } from './layout'
import { ranking, record, scores, forget } from '../record'

const box = new Map<string, string>()
Object.assign(globalThis, { localStorage: { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => void box.set(k, v) } })

test('places of buttons from the storage stay on the screen', () => {
  assert.deepEqual(cleanLayouts({ touch: { kick: [2, -1, 9], punch: [0.5, 0.5, 0.1], low: ['a', 1, 1], move: [0.2, NaN, 1] }, evil: { kick: [0, 0, 1] }, wasd: 4 }), {
    touch: { kick: [1, 0, 1.8], punch: [0.5, 0.5, 0.6] },
  })
  assert.deepEqual(cleanLayouts('junk'), {})
})

test('the leaderboard counts wins and losses of every fighter', () => {
  assert.equal(scores().length, 12)
  for (const won of [true, true, false, true]) record('slate', won)
  record('dusk', false)
  for (const won of [true, true, true, true]) record('kite', won)
  assert.deepEqual(scores().find((s) => s.id === 'slate'), { id: 'slate', won: 3, lost: 1, row: 1, best: 2 })
  const order = ranking().map((s) => s.id)
  assert.deepEqual(order.slice(0, 3), ['kite', 'slate', 'dusk'])
  box.set('rival-ascent:record', '{"slate":{"won":-4,"lost":"x"}')
  assert.equal(scores().find((s) => s.id === 'slate')!.won, 0)
  forget()
  assert.equal(ranking()[0].won, 0)
})
