import assert from 'node:assert/strict'
import test from 'node:test'
import { fakeLink } from './fake'
import { createLink, validAddress, type Bridge } from './link'

test('the bridge limits packets and ignores malformed data and stale replies', () => {
  const commands: string[] = [], received: unknown[] = []
  const bridge: Bridge = { onmessage: null, postMessage: text => commands.push(text) }
  const link = createLink(bridge)
  const emit = (data: string) => bridge.onmessage!({ data })
  link.onFast = link.onSure = value => received.push(value)
  link.host()
  emit('W192.168.43.1')
  emit('C')
  emit('R24')
  assert.equal(link.rtt, 24)
  link.sendFast(new Uint8Array(513))
  link.sendSure({ text: 'é'.repeat(33000) })
  assert.deepEqual(commands, ['H'])
  for (const raw of ['S{', 'Snull', 'S1', 'F&&&', 'F' + 'A'.repeat(684), 'S{"type":"peerPaused"}']) emit(raw)
  emit('P1')
  link.leave()
  emit('C')
  emit('S{}')
  assert.equal(link.state, 'off')
  assert.deepEqual(received, [{ type: 'peerPaused', paused: true }])
  for (const raw of ['a.b.c.d', '192.168.1.256', '8.8.8.8', '172.32.0.5', '127.0.0.1']) assert.ok(!validAddress(raw))
})

test('two fake links exchange binary, JSON and departure events', { timeout: 2000 }, async t => {
  const host = fakeLink(), join = fakeLink()
  t.after(() => { host.leave(); join.leave() })
  const binary = new Promise(resolve => { host.onFast = resolve })
  const sure = new Promise(resolve => { join.onSure = resolve })
  const left = new Promise(resolve => {
    join.onState = (state, reason) => {
      if (state === 'connected') join.sendFast(new Uint8Array([0, 255]))
      if (state === 'lost') resolve(reason)
    }
  })
  host.onState = state => { if (state === 'connected') host.sendSure({ fighter: 'ember' }) }
  host.host()
  join.join('192.168.43.1')
  assert.deepEqual(await binary, new Uint8Array([0, 255]))
  assert.deepEqual(await sure, { fighter: 'ember' })
  host.leave()
  assert.equal(await left, 'left')
})
