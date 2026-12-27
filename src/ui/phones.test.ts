import test from 'node:test'
import assert from 'node:assert/strict'
import { makePhones, type PhoneHost } from './phones'
import { newFight } from '../net/phoneFight'
import { createLink, phoneCode, type Bridge } from '../net/link'

function screen() {
  const commands: string[] = [], draws: (string | undefined)[] = []
  const bridge: Bridge = { onmessage: null, postMessage: command => commands.push(command) }
  const link = createLink(bridge)
  let exits = 0
  const lobby = makePhones(link, {
    previewArena() {}, previewFighter() {}, quit() { exits++ },
  }, id => draws.push(id))
  const emit = (data: string) => bridge.onmessage!({ data })
  return { commands, draws, lobby, emit, exits: () => exits }
}

test('opening once starts discovery, and returning from either Settings page resumes once', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { lobby, commands, draws, exits } = screen()
  assert.match(lobby.panel(), /Looking for your friend/)
  assert.doesNotMatch(lobby.panel(), /data-id="(host|join|manual)"/)
  assert.deepEqual(commands, ['A'])
  for (const page of ['hotspot', 'wifi']) {
    lobby.act(page)
    lobby.background(true)
    lobby.background(true)
    t.mock.timers.tick(30000)
    lobby.background(false)
    lobby.background(false)
  }
  assert.deepEqual(commands, ['A', 'Th', 'X', 'A', 'Tw', 'X', 'A'])
  lobby.act('back')
  const n = draws.length
  t.mock.timers.tick(30000)
  assert.equal(draws.length, n)
  assert.equal(exits(), 1)
  assert.equal(commands.at(-1), 'X')
})

test('wrong Wi-Fi offers help at 15 seconds and updates when the network or version changes', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { lobby, commands, emit } = screen()
  lobby.panel()
  emit('N192.168.0.11,192.168.0.1')
  t.mock.timers.tick(14999)
  assert.doesNotMatch(lobby.panel(), /No reply/)
  t.mock.timers.tick(1)
  assert.match(lobby.panel(), /No reply on this Wi-Fi/)
  emit('N10.2.3.1,ap')
  assert.match(lobby.panel(), /Ask your friend to open Two phones/)
  emit('N10.2.3.1,ap;10.2.3.4,10.2.3.1,0')
  assert.match(lobby.panel(), /Different game versions/)
  lobby.act('pick-10.2.3.4')
  t.mock.timers.tick(1000)
  assert.deepEqual(commands, ['A'])
  emit('N10.2.3.1,ap;10.2.3.4,10.2.3.1,1')
  assert.match(lobby.panel(), /Found! Connecting/)
  assert.doesNotMatch(lobby.panel(), /Tap your friend|Different game/)
  t.mock.timers.tick(500)
  emit('C')
  assert.match(lobby.panel(), /Pick a fighter/)
  assert.equal(JSON.parse(commands.at(-1)!.slice(1)).fighter, 'ember')
  lobby.reset()
})

test('the guest can press Ready immediately, with a starting side for matching fighters', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { lobby, draws, commands, emit } = screen()
  lobby.panel()
  emit('N10.2.3.5,10.2.3.1;10.2.3.8,10.2.3.1,1')
  assert.match(lobby.panel(), new RegExp(phoneCode('10.2.3.5')))
  assert.match(lobby.panel(), new RegExp(phoneCode('10.2.3.8')))
  lobby.act('pick-10.2.3.8')
  assert.equal(commands.at(-1), 'KH10.2.3.8')
  lobby.act('again')
  emit('N10.2.3.8,10.2.3.1;10.2.3.5,10.2.3.1,1')
  lobby.act('pick-10.2.3.5')
  emit('C')
  emit('S{"type":"pick","fighter":"tide","ready":false,"reduced":false,"revision":0,"arena":"shrine"}')
  assert.equal(draws.at(-1), 'ready')
  assert.match(lobby.panel(), /You · Start left/)
  lobby.act('ready')
  assert.equal(JSON.parse(commands.at(-1)!.slice(1)).ready, true)
  lobby.reset()
})

test('manual controls remain available with keyboard entry and Back', () => {
  const { lobby, commands, emit } = screen()
  lobby.panel()
  lobby.act('hand')
  assert.match(lobby.panel(), /data-id="host"/)
  lobby.act('manual')
  for (const c of '10.1.1.3') assert.ok(lobby.keyboard(c === '.' ? 'Period' : 'Digit' + c))
  assert.ok(lobby.keyboard('Enter'))
  assert.deepEqual(commands, ['A', 'X', 'J10.1.1.3'])
  emit('Lversion')
  assert.match(lobby.panel(), /Different game versions/)
  lobby.act('back')
  assert.match(lobby.panel(), /Looking for your friend/)
  lobby.reset()
})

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
