import test from 'node:test'
import assert from 'node:assert/strict'
import { createMatch } from './index'
import { neutral } from './cpu'
import { recordDecision, scores } from '../record'

const box = new Map<string, string>()
Object.assign(globalThis, { localStorage: {
  getItem: (key: string) => box.get(key) ?? null,
  setItem: (key: string, value: string) => box.set(key, value),
} })

function finish(won: boolean, previousWins = 1, timeout = false) {
  const match = createMatch({
    mode: 'cpu', fighters: ['ember', 'tide'], difficulty: 1, arena: 'shrine',
    seed: 42, target: 2, roundSeconds: 60,
  })
  const state = match.state
  state.phase = 'fight'
  state.wins[won ? 0 : 1] = previousWins
  state.fighters[won ? 1 : 0].hp = timeout ? 50 : 0
  if (timeout) state.phaseTime = 60
  match.step(neutral(), 0)
  assert.ok(match.drain().some(e => e.type === (timeout ? 'timeUp' : 'ko')))
  return match
}

test('a win survives closing during replay, and a rematch loss counts once at the bell', () => {
  box.set('rival-ascent:record', '{"ember":{"won":2,"lost":0,"row":2,"best":2}}')
  const first = finish(true)
  recordDecision(first, 'single')
  assert.equal(first.state.phase, 'ko')
  // Read the persisted score without running any replay or result callbacks.
  assert.deepEqual(scores()[0], { id: 'ember', won: 3, lost: 0, row: 3, best: 3 })
  recordDecision(first, 'single')
  const rematch = finish(false, 1, true)
  recordDecision(rematch, 'single')
  recordDecision(rematch, 'single')
  assert.deepEqual(scores()[0], { id: 'ember', won: 3, lost: 1, row: 0, best: 3 })
})

test('a full ladder counts each fight and ignores abandoned rounds and other modes', () => {
  box.clear()
  recordDecision(finish(true, 0), 'ladder')
  recordDecision(finish(false, 0), 'single')
  recordDecision(finish(true), 'training')
  recordDecision(finish(false), 'versus')
  assert.equal(box.size, 0)
  for (let i = 0; i < 4; i++) recordDecision(finish(true), 'ladder')
  assert.deepEqual(scores()[0], { id: 'ember', won: 4, lost: 0, row: 4, best: 4 })
})
