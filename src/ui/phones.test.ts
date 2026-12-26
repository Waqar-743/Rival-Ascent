import test from 'node:test'
import assert from 'node:assert/strict'
import { makePhones, type PhoneHost } from './phones'
import { createLink, type Bridge } from '../net/link'

function fixture(role: 'host' | 'join') {
  const sent: string[] = []
  const starts: Parameters<NonNullable<PhoneHost['startLinked']>>[0][] = []
  const bridge: Bridge = { onmessage: null, postMessage: command => sent.push(command) }
  const emit = (data: string) => bridge.onmessage!({ data })
  const link = createLink(bridge)
  const lobby = makePhones(link, {
    previewArena() {}, previewFighter() {}, quit() {},
    startLinked(game) { starts.push(game); return 'Connected.' },
  }, () => {})
  lobby.act(role)
  emit('C')
  return { emit, sent, starts, lobby }
}

test('the host only starts once both fighters commit to the current arena', () => {
  const { emit, sent, starts, lobby } = fixture('host')
  const pick = (revision: number) => emit('S' + JSON.stringify({ type: 'pick', revision, fighter: 'slate', ready: true }))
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
  assert.deepEqual(starts[0].fighters, ['dusk', 'slate'])
  assert.equal(starts[0].arena, 'fuji')
  assert.equal(starts[0].side, 0)
  assert.equal(sent.at(-1), 'S{"type":"begin","revision":1}')
})

test('a guest must confirm a changed arena and only starts on the host signal', () => {
  const { emit, starts, lobby } = fixture('join')
  emit('S{"type":"pick","fighter":"unknown","ready":true,"revision":0,"arena":"shrine"}')
  assert.doesNotMatch(lobby.panel(), /data-id="ready"/)
  emit('S{"type":"pick","fighter":"veil","ready":false,"revision":0,"arena":"shrine"}')
  lobby.act('ready')
  emit('S{"type":"pick","fighter":"veil","ready":true,"revision":1,"arena":"falls"}')
  emit('S{"type":"begin","revision":1}')
  assert.equal(starts.length, 0)
  lobby.act('ready')
  emit('S{"type":"begin","revision":0}')
  assert.equal(starts.length, 0)
  emit('S{"type":"begin","revision":1}')
  assert.deepEqual(starts[0].fighters, ['veil', 'tide'])
  assert.equal(starts[0].side, 1)
  emit('Lleft')
  assert.match(lobby.panel(), /Your rival left/)
})
