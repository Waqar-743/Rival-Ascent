import test from 'node:test'
import assert from 'node:assert/strict'
import { makePhones, type PhoneHost } from './phones'
import { newFight } from '../net/phoneFight'
import { createLink, type Bridge } from '../net/link'

function fixture(role: 'host' | 'join') {
  const sent: string[] = []
  const starts: Parameters<NonNullable<PhoneHost['startLinked']>>[0][] = []
  const bridge: Bridge = { onmessage: null, postMessage: command => sent.push(command) }
  const emit = (data: string) => bridge.onmessage!({ data })
  const link = createLink(bridge)
  const lobby = makePhones(link, {
    previewArena() {}, previewFighter() {}, quit() {},
    startLinked(game) { starts.push(game) },
  }, () => {})
  lobby.act(role)
  emit('C')
  return { emit, sent, starts, lobby }
}

test('the host only starts once both fighters commit to the current arena', () => {
  const { emit, sent, starts, lobby } = fixture('host')
  const pick = (revision: number) => emit('S' + JSON.stringify({ type: 'pick', revision, fighter: 'slate', ready: true, reduced: true }))
  pick(0)
  lobby.act('dusk')
  lobby.act('place')
  lobby.act('ready')
  pick(0)
  assert.equal(starts.length, 0)
  emit('P1')
  pick(1)
  assert.equal(starts.length, 0)
  emit('P0')
  pick(1)
  assert.equal(starts.length, 1)
  assert.deepEqual(starts[0].sync.settings.config.fighters, ['dusk', 'slate'])
  assert.equal(starts[0].sync.settings.config.arena, 'fuji')
  assert.equal(starts[0].side, 0)
  assert.deepEqual(JSON.parse(sent.at(-1)!.slice(1)), { type: 'begin', revision: 1, settings: starts[0].sync.settings })
  assert.equal(starts[0].sync.settings.reducedMotion, true)
})

test('a guest must confirm a changed arena and only starts on the host signal', () => {
  const { emit, starts, lobby } = fixture('join')
  emit('S{"type":"pick","fighter":"unknown","ready":true,"reduced":false,"revision":0,"arena":"shrine"}')
  assert.doesNotMatch(lobby.panel(), /data-id="ready"/)
  emit('S{"type":"pick","fighter":"veil","ready":false,"reduced":false,"revision":0,"arena":"shrine"}')
  lobby.act('ready')
  emit('S{"type":"pick","fighter":"veil","ready":true,"reduced":false,"revision":1,"arena":"falls"}')
  emit('S{"type":"begin","revision":1}')
  assert.equal(starts.length, 0)
  lobby.act('ready')
  emit('S{"type":"begin","revision":0}')
  assert.equal(starts.length, 0)
  emit('S{"type":"begin","revision":1}')
  assert.equal(starts.length, 0)
  const settings = newFight({ fighters: ['veil', 'tide'], arena: 'falls' }, 12, false, false)
  emit('S' + JSON.stringify({ type: 'begin', revision: 1, settings }))
  assert.deepEqual(starts[0].sync.settings.config.fighters, ['veil', 'tide'])
  assert.equal(starts[0].side, 1)
  emit('Lleft')
  assert.match(lobby.panel(), /Your rival left/)
  assert.equal(starts[0].sync.status, 'lost')
  assert.equal(lobby.fight, null)
})

test('background, native pause and menu pause are independent, and rematches require both votes', () => {
  const { emit, lobby, starts } = fixture('host')
  const receive = (message: object) => emit('S' + JSON.stringify(message))
  receive({ type: 'pick', fighter: 'tide', revision: 0, ready: true, reduced: false })
  lobby.act('ready')
  const game = starts[0]
  game.finishWalkout()
  receive({ type: 'loaded', seed: game.seed })
  assert.ok(game.canPlay)
  emit('P1')
  assert.equal(game.reason, 'Your rival left the app')
  receive({ type: 'away', on: true })
  emit('P0')
  assert.ok(game.paused)
  game.pause(true)
  receive({ type: 'away', on: false })
  assert.equal(game.reason, 'You paused')
  game.pause(false)
  assert.ok(game.canPlay)
  receive({ type: 'rematch', seed: game.seed })
  assert.equal(game.peerVote, null)
  game.sync.status = 'finished'
  lobby.choose('rematch')
  receive({ type: 'rematch', seed: game.seed + 1 })
  assert.equal(starts.length, 1)
  receive({ type: 'rematch', seed: game.seed })
  assert.equal(starts.length, 2)
  assert.notEqual(starts[1].seed, game.seed)
  receive({ type: 'pause', on: true, seed: game.seed })
  assert.ok(!starts[1].paused)
  starts[1].sync.status = 'finished'
  receive({ type: 'change', seed: starts[1].seed })
  lobby.choose('rematch')
  assert.equal(lobby.fight, null)
  assert.match(lobby.panel(), /Pick a fighter/)
  assert.equal(starts.length, 2)
})
