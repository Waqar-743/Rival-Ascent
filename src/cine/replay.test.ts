import test from 'node:test'
import assert from 'node:assert/strict'
import type { FighterView, GameEvent, MatchState } from '../contract'
import { recorder } from './replay'

test('the replay shows the impact pose and emits the stored contact once across a hold', () => {
  const tape = recorder()
  let frame = 0, shown = 0
  const actor = {
    capture(out = new Float32Array(1)) {
      out[0] = frame
      return out
    },
    apply(a: Float32Array, b: Float32Array, t: number) {
      shown = a[0] + t * (b[0] - a[0])
    },
  } as FighterView
  const views = [actor, actor]
  const state = { time: 0, fighters: [{}, {}] } as MatchState
  const impact: GameEvent = {
    type: 'hit', slot: 'punch', move: 'cross', kind: 'high', side: 1, target: 0, final: true,
    damage: 7, combo: 1, power: .4, counter: false, star: false,
    pos: {x: -.25, y: 1.39, z: .08}, dir: {x: -1, y: 0, z: 0},
  }
  tape.reset(actor, actor)
  tape.record(state, views)
  frame++
  state.time += 1/120
  tape.push(impact)
  tape.record(state, views)
  frame++
  state.time += .05
  tape.record(state, views)
  assert.equal(tape.lead, 1/120)
  const events: GameEvent[] = []
  for (const t of [-tape.lead, 0, 0, 0]) {
    tape.sample(t, views, e => events.push(e))
    assert.equal(shown, t < 0 ? 0 : 1)
  }
  assert.deepEqual(events, [impact])
  tape.reset(actor, actor)
  assert.equal(tape.ready, false)
})
