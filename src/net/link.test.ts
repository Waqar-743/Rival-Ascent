import assert from 'node:assert/strict'
import test from 'node:test'
import { fakeLink } from './fake'
import { createLink, phoneCode, validAddress, type Bridge } from './link'

function handset() {
  const commands: string[] = []
  const bridge: Bridge = { onmessage: null, postMessage: text => commands.push(text) }
  const link = createLink(bridge)
  link.look()
  return { commands, link, emit: (data: string) => bridge.onmessage!({ data }) }
}

test('hotspot and Wi-Fi can arrive late, including after a change of network', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const host = handset(), guest = handset()
  host.emit('Lwifi')
  guest.emit('N192.168.0.10,192.168.0.1')
  guest.emit('Lsearch')
  t.mock.timers.tick(1000)
  for (const phone of [host, guest]) assert.deepEqual(phone.commands, ['A', 'A'])
  host.emit('N172.28.16.91,ap;172.28.16.5,172.28.16.91,1')
  guest.emit('N172.28.16.5,172.28.16.91;172.28.16.91,ap,1')
  t.mock.timers.tick(500)
  assert.equal(host.commands.at(-1), 'KH172.28.16.5')
  assert.equal(guest.commands.at(-1), 'KJ172.28.16.91')
  for (const phone of [host, guest]) {
    assert.equal(phone.link.state, 'pairing')
    phone.emit('N10.0.0.2,ap') // late list after selection
    phone.emit('C')
    assert.equal(phone.link.state, 'connected')
  }
  assert.equal(host.link.role, 'host')
  assert.equal(guest.link.role, 'join')
})

test('two apparent hosts or two guests agree on one host after code selection', () => {
  for (const route of ['ap', '10.0.0.1', '-']) {
    const one = handset(), two = handset()
    one.emit(`N10.0.0.9,${route};10.0.0.20,${route},1`)
    two.emit(`N10.0.0.20,${route};10.0.0.9,${route},1`)
    one.link.select('10.0.0.20')
    two.link.select('10.0.0.9')
    assert.deepEqual(one.commands, ['A', 'KH10.0.0.20'])
    assert.deepEqual(two.commands, ['A', 'KJ10.0.0.9'])
  }
})

test('automatic pairing retries after a route change and reports a protocol mismatch', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { link, commands, emit } = handset()
  const list = 'N10.0.0.22,ap;10.0.0.4,10.0.0.22,1'
  emit(list)
  t.mock.timers.tick(500)
  emit('Lsearch')
  t.mock.timers.tick(1000)
  emit(list)
  t.mock.timers.tick(500)
  assert.deepEqual(commands, ['A', 'KH10.0.0.4', 'A', 'KH10.0.0.4'])
  let failure = ''
  link.onState = (state, reason) => { if (state === 'lost') failure = reason! }
  emit('Wversion')
  assert.equal(failure, 'version')
  link.leave()
})

test('two games on one router select only their own rival and ignore unrelated traffic', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const ips = [7, 11, 90, 205].map(n => '192.168.2.' + n)
  assert.equal(new Set(ips.map(phoneCode)).size, 4)
  const phones = ips.map(ip => {
    const phone = handset()
    phone.emit('N' + ip + ',192.168.2.1' + ips.filter(a => a !== ip).map(a => ';' + a + ',192.168.2.1,1').join(''))
    phone.link.select('192.168.2.230')
    phone.emit('C')
    return phone
  })
  t.mock.timers.tick(16000)
  phones.forEach((phone, i) => {
    assert.deepEqual(phone.commands, ['A'])
    assert.equal(phone.link.state, 'looking')
    phone.link.select(ips[3 - i])
    assert.equal(phone.commands.at(-1), (i < 2 ? 'KH' : 'KJ') + ips[3 - i])
  })
})

test('a second guest cancels the automatic choice, and leaving cancels lookup and retry', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { emit, commands, link } = handset()
  const list = 'N10.8.0.1,ap;10.8.0.2,10.8.0.1,1'
  emit(list)
  emit(list + ';10.8.0.3,10.8.0.1,1')
  t.mock.timers.tick(500)
  assert.deepEqual(commands, ['A'])
  emit(list)
  link.leave()
  emit('C')
  t.mock.timers.tick(1000)
  link.look()
  emit('Llost')
  link.leave()
  t.mock.timers.tick(3000)
  assert.deepEqual(commands, ['A', 'X', 'A', 'X'])
  assert.equal(link.state, 'off')
})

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

test('binary WebView messages carry only the input bytes and reconnect can fall back to text', () => {
  const out: (string | ArrayBuffer)[] = [], received: Uint8Array[] = []
  const bridge: Bridge<string | ArrayBuffer> = { onmessage: null, postMessage: data => out.push(data) }
  const link = createLink(bridge)
  link.onFast = data => received.push(data)
  const emit = (data: string | ArrayBuffer) => bridge.onmessage!({ data })
  link.host()
  emit('Cb')
  const payload = new Uint8Array([0, 255, 1, 2]).subarray(1, 3)
  link.sendFast(payload)
  link.sendFast(new Uint8Array(513))
  assert.deepEqual(out, ['H', payload.slice().buffer])
  emit(out[1])
  emit(new ArrayBuffer(513))
  link.leave()
  emit(out[1])
  link.join()
  emit('C')
  link.sendFast(payload)
  assert.equal(out.at(-1), 'F/wE=')
  emit(out.at(-1)!)
  assert.deepEqual(received, [payload, payload])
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
