import assert from 'node:assert/strict'
import test from 'node:test'
import { createLink, type Bridge } from './link'
import { newFight, PhoneFight, validStart } from './phoneFight'
import { neutral } from '../sim/cpu'

const picks = { fighters: ['ember', 'tide'] as ['ember', 'tide'], arena: 'shrine' as const }

test('start requires the agreed fighters, arena, motion, legal timing and a fresh seed', () => {
  const s = newFight(picks, 70, false, true)
  assert.ok(validStart(s, picks, true))
  assert.equal(validStart(s, picks, false), false)
  assert.equal(validStart(s, picks, true, s.config.seed), false)
  for (const change of [{ delay: 5 }, { delay: 19 }, { delay: 7.5 }, { reducedMotion: 1 }, { config: null }, { extra: 1 }])
    assert.ok(!validStart({ ...s, ...change }, picks, true))
  for (const change of [{ fighters: ['ember'] }, { fighters: ['ember','unknown'] }, { fighters: ['tide','ember'] },
    { fighters: null }, { mode: 'cpu' }, { difficulty: -1 }, { arena: 'fuji' }, { arena: '__proto__' },
    { target: 0 }, { roundSeconds: 999 }, { seed: 0x100000000 }, { seed: 3.1 }, { seed: -1 }, { seed: '0' }])
    assert.ok(!validStart({ ...s, config: { ...s.config, ...change } }, picks, true))
})

test('load barrier retains early packets, pause ownership is independent, old messages are ignored', () => {
  const out: string[] = []
  const bridge: Bridge = { onmessage: null, postMessage: m => out.push(m) }
  const link = createLink(bridge)
  link.join()
  bridge.onmessage!({ data: 'C' })
  const s = newFight(picks, 0, false, false)
  const fight = new PhoneFight(s, 1, link)
  const seed = fight.seed
  const other = new PhoneFight(s, 0, { ...link, sendFast: data => fight.sync.fast(data) })
  other.sync.frame(.1, neutral, 0)
  fight.receive({ type: 'loaded', seed: seed + 1 })
  assert.equal(fight.canPlay, false)
  fight.receive({ type: 'loaded', seed })
  assert.equal(fight.canPlay, false)
  fight.finishWalkout()
  assert.equal(fight.canPlay, true)
  assert.equal(fight.waitingForPeer, false)
  bridge.onmessage!({ data: 'R17' })
  assert.ok(fight.sync.frame(.1, neutral, 0) > s.delay)
  assert.deepEqual(fight.diagnostics, { speed: 0, delayMs: 50, stalls: 0, rttMs: 17 })
  fight.pause(true)
  fight.receive({ type: 'pause', seed, on: true })
  fight.pause(false)
  assert.equal(fight.reason, 'Your rival paused')
  assert.equal(fight.canPlay, false)
  fight.receive({ type: 'pause', seed, on: false })
  assert.equal(fight.canPlay, true)
  assert.equal(out.filter(x => x.includes('loaded')).length, 1)
})
