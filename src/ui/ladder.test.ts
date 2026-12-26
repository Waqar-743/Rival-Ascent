import test from 'node:test'
import assert from 'node:assert/strict'
import { ARENA_ORDER, FIGHTER_ORDER, ladderRivals } from '../data'
import { createLadder, fillRivals, ladderFight, ladderResult, placeRival, validRivals, type Slots } from '../ladder'
import type { FightChoice } from '../contract'

const choice: FightChoice = { mode: 'ladder', player: 'ember', rival: 'nova', arena: 'harvest', difficulty: 1 }

test('old choices and missing or invalid lists get the original four', () => {
  const original = ['tide', 'basalt', 'kite', 'nova']
  assert.deepEqual(ladderRivals(choice.player), original)
  assert.deepEqual(createLadder(choice).rivals, original)
  for (const bad of [null, undefined, 'ember', [], [null], ['unknown'], ['ember', 'ember'], [...FIGHTER_ORDER, 'ember']]) {
    assert.equal(validRivals(bad), false)
  }
  assert.deepEqual(createLadder({ ...choice, rivals: ['kite', 'kite'] }).rivals, original)
})

test('swap, move and fill keep the chosen places, including a mirror fight', () => {
  const slots: Slots = ['ember', 'flare', null, 'brass', null]
  placeRival(slots, 1, 'brass')
  placeRival(slots, 2, 'flare')
  assert.deepEqual(slots, ['ember', 'brass', 'flare', null, null])
  for (let count = 5; count <= 12; count++) {
    const filled = fillRivals(slots)
    assert.equal(filled.length, count)
    assert.ok(validRivals(filled))
    assert.deepEqual(filled.slice(0, 3), ['ember', 'brass', 'flare'])
    slots.push(null)
  }
})

for (const count of [1, 4, 12]) {
  test(`ladder of ${count} in order, Champion only on the last win`, () => {
    const rivals = [...FIGHTER_ORDER].reverse().slice(0, count)
    const ladder = createLadder({ ...choice, rivals })
    for (let i = 0; i < count; i++) {
      const last = i === count - 1
      ladder.index = i
      assert.deepEqual(ladderFight(ladder, 1), {
        rival: rivals[i], difficulty: last && count > 1 ? 2 : 1,
        arena: ARENA_ORDER[(ARENA_ORDER.indexOf(choice.arena) + i) % ARENA_ORDER.length],
      })
      assert.equal(ladderFight(ladder, 4).difficulty, 4)
      assert.equal(ladderResult(ladder, false).cleared, false)
      assert.equal(ladderResult(ladder, true).cleared, last)
    }
  })
}
