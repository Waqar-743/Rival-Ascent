import test from 'node:test'
import assert from 'node:assert/strict'
import type { MatchConfig, Side } from '../contract'
import { FIGHTER_ORDER as ids } from '../data'
import { neutral } from '../sim/cpu'
import { fakeHotspot, type Hotspot } from './fake'
import { fightSettings, Lockstep } from './lockstep'
import { maxDelay, pack, packet, receive, unpack } from './inputs'

const config: MatchConfig = {
  mode: 'versus', fighters: ['ember', 'brass'], arena: 'shrine', difficulty: 2,
  target: 2, roundSeconds: 12, seed: 42,
}
function random(seed: number) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
}

test('compact samples round both players equally and reject malformed or stale datagrams', () => {
  const i = { ...neutral(), x: 0.78, y: -0.67, guard: true, kickReleased: true, low: true }
  const bytes = pack(i, -2.456)
  const reused = pack(neutral(), 0)
  assert.equal(pack(i, -2.456, reused), reused)
  assert.deepEqual(reused, bytes)
  assert.deepEqual([...pack({ ...neutral(), x: -1, kickReleased: true, sprint: true }, -Math.PI / 2)],
    [129, 0, 192, 0, 1, 1])
  const decoded = unpack(reused)
  assert.equal(unpack(pack(neutral(), 0), decoded), decoded)
  assert.deepEqual(decoded, { input: neutral(), yaw: 0 })
  const { input, yaw } = unpack(bytes)
  assert.ok(Math.hypot(input.x, input.y) <= 1.00000001)
  assert.ok(Math.abs(input.x - 0.76) < 0.01 && Math.abs(yaw + 2.456) < 0.0001)
  assert.deepEqual({ ...input, x: i.x, y: i.y }, i)
  assert.deepEqual(unpack(pack({ ...neutral(), x: NaN }, Infinity)), { input: neutral(), yaw: 0 })
  const remote = new Map<number, Uint8Array>()
  const good = packet(1, 2, 8, 0, new Map(Array.from({ length: 8 }, (_, i) => [i + 1, bytes])))
  const change = (i: number, value: number) => {
    const copy = good.slice()
    copy[i] = value
    return copy
  }
  for (const bad of [new Uint8Array(0), new Uint8Array(513), good.slice(1), good.slice(0,-1),
    change(0, 0), change(1, 255), change(8, 99), change(9, 5), change(9, 41), change(10, 7),
    change(17, 128), change(21, 4), change(17, 127)]) {
    assert.equal(receive(bad, 1, 0, 6, remote), 0)
    assert.equal(remote.size, 0)
  }
  assert.equal(receive(good, 1, 0, 6, remote), 2)
  receive(change(11, 0), 1, 0, 6, remote)
  assert.deepEqual(remote.get(8), bytes)
})

test('no guessing through silence, no activity after link loss', () => {
  const settings = fightSettings(config, 0, false, true)
  assert.equal(settings.delay, 6)
  assert.equal(fightSettings(config, 90, false, false).delay, 10)
  let sent = 0
  const fight = new Lockstep(settings, 1, { sendFast() { sent++ }, sendSure() { sent++ } })
  for (let i = 0; i < 50; i++) fight.frame(1/60, neutral, 0, 0)
  assert.equal(fight.step, 6) // reduced motion overrides hit stop
  assert.equal(fight.waitingForPeer, true)
  const before = fight.match.save()
  const bad = { seed: config.seed, type: 'fightHash', step: 120, hash: 1, end: false }
  for (const message of [null, 1, [], bad, { ...bad, step: NaN }, { ...bad, step: 1 },
    { ...bad, step: 1, end: true }, { ...bad, step: 1, end: true, seed: -1 }, { ...bad, type: 'fightReady', step: 2 },
    { ...bad, type: 'fightRepair', step: 6, text: before }, { ...bad, step: 1, end: true, hash: -1 }]) fight.sure(message)
  assert.equal(fight.mismatches.length, 0)
  fight.lost()
  const total = sent
  fight.frame(1, neutral, 0)
  fight.ready()
  assert.equal(fight.status, 'lost')
  assert.equal(sent, total)
  assert.equal(fight.match.save(), before)
})

type Fault = 'hp' | 'early' | 'late'
function run(pair: number, fault?: Fault) {
  const seed = 849 + pair
  const settings = fightSettings({ ...config, seed, fighters: [ids[2*pair], ids[2*pair+1]] }, 18, false, pair % 2 === 1)
  const rng = random(seed)
  let time = 0, bytes = 0, sent = 0, lost = 0, duplicates = 0, reordered = 0, repairs = 0
  const reliable = [0,0], latest = [0,0]
  const queue = new Map<number, (() => void)[]>()
  function deliver(at: number, run: () => void) {
    if (!queue.has(at)) queue.set(at, [])
    queue.get(at)!.push(run)
  }
  function wire(to: Side) {
    return {
      sendFast(data: Uint8Array) {
        assert.ok(data.length <= 512)
        bytes += data.length
        sent++
        if (rng() < 0.1) { lost++; return }
        const seq = sent
        // One coalesced packet per render, up to 60 Hz. Cross send intervals.
        deliver(time + 1 + Math.floor(rng()*7), () => {
          if (seq < latest[to]) reordered++
          latest[to] = Math.max(latest[to], seq)
          players[to].fast(data)
        })
        if (rng() < 0.08) { duplicates++; deliver(time + 9, () => players[to].fast(data)) }
      },
      sendSure(msg: object) {
        const json = JSON.stringify(msg)
        bytes += json.length
        if (json.includes('fightRepair')) {
          repairs++
          assert.ok(json.length < 8192)
        }
        const at = reliable[to] = Math.max(reliable[to], time + 1 + Math.floor(rng()*6))
        deliver(at, () => players[to].sure(JSON.parse(json)))
      },
    }
  }
  const players = [new Lockstep(settings, 0, wire(1)), new Lockstep(settings, 1, wire(0))]
  const pending = new Map<number,string>()
  const randoms = [random(seed + 1),random(seed + 2)]
  let compared = 0, injected = false
  const waiting = [0,0], films = [0,0], stop = [0,0]
  for (; time < 240 * 180; time++) {
    queue.get(time)?.forEach(fn => fn())
    queue.delete(time)
    if (players.every(p => p.status === 'finished')) break
    for (const side of [0,1] as const) {
      const p = players[side]
      const period = side === pair % 2 ? 8 : 2 // 240 Hz wall clock, 30 vs 120 fps
      if (time % period) continue
      if (p.status === 'round') {
        if (!waiting[side]) { waiting[side] = time + (side ? 110 : 12); films[side]++ }
        if (time >= waiting[side]) p.ready()
        continue
      }
      waiting[side] = 0
      const r = randoms[side]
      const yaw = (side ? Math.PI : 0) + 0.25 * Math.sin(p.step / 137)
      const scale = time < stop[side] ? 0 : p.match.state.phase === 'ko' ? 0.53 : 1
      p.frame(period/240, () => {
        const action = r()
        return {
          x: r() * 1.2 - 0.2, y: r() * 0.5 - 0.25, guard: r() < 0.06, sprint: r() < 0.24,
          punch: action < 0.025, low: action > 0.98, kickReleased: action > 0.025 && action < 0.05,
          kickHeld: r() < 0.12, special: r() < 0.02, jump: r() < 0.004, dodge: r() < 0.003,
        }
      }, yaw, scale, events => {
        if (events.some(e => e.type === 'hit')) stop[side] = time + 10
        if (!fault) {
          const other = pending.get(p.step)
          if (other === undefined) pending.set(p.step, p.match.save())
          else {
            assert.equal(p.match.save(), other, 'step ' + p.step)
            pending.delete(p.step)
            compared++
          }
        }
        if (side && !injected && fault) {
          if (fault === 'hp' && p.step === 419) {
            p.match.state.fighters[0].hp -= 8
            injected = true
          } else if (fault !== 'hp' && p.match.state.phase === 'ko' && p.match.state.phaseTime > 1.30) {
            p.match.state.phaseTime += fault === 'early' ? 0.05 : -0.05
            injected = true
          }
        }
      })
      const rival = players[1-side]
      const lead = Math.round(rival.diagnostics.delayMs * 120 / 1000)
      assert.ok(p.step - rival.step <= lead && lead <= maxDelay, 'peer input window')
    }
  }
  const [a,b] = players
  assert.equal(a.status, 'finished', JSON.stringify(players.map(p => [p.status,p.step,p.match.state.phase,p.mismatches])))
  assert.equal(b.status, 'finished')
  assert.equal(a.match.save(), b.match.save())
  assert.equal(a.step, b.step)
  assert.equal(a.match.state.wins[a.match.state.winner!], 2)
  assert.ok(films[0] > 0 && films[0] === films[1])
  assert.ok(duplicates && reordered && lost / sent > 0.07 && lost / sent < 0.13,
    JSON.stringify({ duplicates, reordered, lost, sent }))
  assert.deepEqual(a.mismatches,b.mismatches)
  assert.equal(repairs, fault ? 1 : 0)
  assert.equal(a.mismatches.length, repairs)
  if (!fault) assert.equal(compared, a.step)
  return { compared, bytes, sent, seconds: time/240, delay: settings.delay }
}

test('all fighters, every step of six matches at 30 vs 120 fps under loss, repeats and jitter', () => {
  let compared = 0, bytes = 0, seconds = 0, sent = 0
  for (let pair = 0; pair < ids.length / 2; pair++) {
    const result = run(pair)
    compared += result.compared
    bytes += result.bytes
    seconds += result.seconds
    sent += result.sent
  }
  console.log({ compared, bytesPerPhoneSecond: Math.round(bytes/2/seconds),
    packetsPerPhoneSecond: Math.round(sent/2/seconds), delayMs: fightSettings(config,18,false,false).delay * 1000/120 })
})

test('host repairs a changed health value and divergent round boundaries', () => {
  run(0, 'hp')
  run(1, 'early')
  run(2, 'late')
})

function hotspot(options: Hotspot, hz: [number, number], hiccup = 0, recover = false, hitchEvery = 0) {
  const network = fakeHotspot(options)
  // The lobby ping predates the load of the fight and any radio batching.
  const settings = fightSettings({ ...config, roundSeconds: 60 }, 14, false, false)
  const players = network.ports.map((link, side) => {
    const player = new Lockstep(settings, side as Side, link)
    link.onFast = data => player.fast(data)
    link.onSure = value => player.sure(value)
    return player
  })
  const previous = [0, 0], moved = [0, 0], pressed = [false, false], reaction = [0, 0]
  const hashes = new Map<number, number>()
  const peak = [0, 0]
  let comparisons = 0, freeze = 0
  const duration = 48000
  for (let ms = network.advance(); ms <= duration; ms = network.advance()) {
    if (recover && ms === 12000) options.batch = 0
    for (const side of [0, 1]) {
      const after = side === 1 && hitchEvery && ms > hitchEvery ? (ms - 1) % hitchEvery + 1 : 0
      // Resume immediately at the end of a 40 ms gap, even between vsyncs.
      if (after && after < hiccup) continue
      if ((!after || after !== hiccup) && Math.floor(ms * hz[side] / 1000) === Math.floor((ms - 1) * hz[side] / 1000)) continue
      if (side === 1 && !hitchEvery && ms >= 10000 && ms < 10000 + hiccup) continue
      const p = players[side]
      const steps = p.frame((ms - previous[side]) / 1000, () => {
        const punch = ms >= 4001 && !pressed[side]
        if (punch) pressed[side] = true
        return { ...neutral(), punch }
      }, side * Math.PI, 1, () => {
        if (p.step % 120) return
        const hash = p.match.fingerprint()
        if (hashes.has(p.step)) {
          assert.equal(hash, hashes.get(p.step))
          hashes.delete(p.step)
          comparisons++
        } else hashes.set(p.step, hash)
      })
      previous[side] = ms
      peak[side] = Math.max(peak[side], p.diagnostics.delayMs)
      if (!reaction[side] && p.match.state.fighters[side].attack) reaction[side] = ms - 4001
      if (steps) {
        freeze = Math.max(freeze, ms - moved[side])
        moved[side] = ms
      }
    }
  }
  const common = Math.min(...players.map(p => p.step))
  const speed = common * 1000 / (120 * duration)
  assert.equal(comparisons, Math.floor(common / 120))
  for (const p of players) {
    assert.equal(p.mismatches.length, 0)
    assert.equal(p.diagnostics.rttMs, options.rtt)
  }
  const delay = players.map(p => p.diagnostics.delayMs)
  const stalls = players.map(p => p.diagnostics.stalls)
  console.log({ ...options, hz, hiccup, hitchEvery, speedPercent: +(100 * speed).toFixed(2), stalls,
    reaction, freeze, comparisons, delayMs: delay, peakDelayMs: peak })
  return { speed, stalls, freeze, reaction, delay, peak }
}

test('a 30 Hz picture or a recurring 40 ms hitch keeps the 60 Hz peer at speed', () => {
  for (const hz of [[60, 60], [60, 30], [30, 60]] as [number, number][]) {
    const normal = hotspot({ rtt: 14 }, hz)
    assert.ok(normal.speed >= .999 && normal.speed <= 1.001)
    assert.deepEqual(normal.peak, [50, 50])
    assert.deepEqual(normal.stalls, [0, 0])
  }
  const rough = hotspot({ rtt: 14 }, [60, 60], 40, false, 1000)
  assert.equal(rough.freeze, 40)
  assert.ok(rough.speed >= .998 && rough.speed <= 1.001)
  assert.deepEqual(rough.peak, [50, 50])
  assert.deepEqual(rough.stalls, [0, 0])
})

test('short recurring hotspot gaps are smoothed whichever phone hosts', () => {
  for (const hz of [[60, 30], [30, 60]] as [number, number][]) {
    const result = hotspot({ rtt: 24, jitter: 6, batch: 50, loss: .05 }, hz)
    assert.ok(result.speed >= .999 && result.speed <= 1.001)
    assert.ok(result.stalls[0] + result.stalls[1] < 100)
    assert.ok(result.peak.every(ms => ms <= 125))
    assert.ok(result.reaction.every(ms => ms > 0 && ms <= 133))
  }
})

test('a 200 ms hotspot burst keeps its headroom with a 30 Hz host', () => {
  const result = hotspot({ rtt: 60, batch: 200, loss: .05, seed: 4 }, [30, 60])
  assert.ok(result.speed >= .999 && result.speed <= 1.001)
  assert.ok(result.stalls[0] + result.stalls[1] < 100)
  assert.ok(result.peak.every(ms => ms <= 275))
  assert.ok(result.reaction.every(ms => ms > 0 && ms <= 234))
})

test('hotspot clock survives batched delivery, asymmetric displays and missed frames', () => {
  const normal = hotspot({ rtt: 14, dropFast: 240 }, [45, 60])
  const busy = hotspot({ rtt: 80, jitter: 30, loss: .05 }, [30, 120], 500)
  const batched = hotspot({ rtt: 20, batch: 150, loss: .05 }, [45, 60])
  const severe = hotspot({ rtt: 150, jitter: 30, batch: 200, loss: .1 }, [90, 30], 100)
  const fast = hotspot({ rtt: 5 }, [120, 90])
  const recovered = hotspot({ rtt: 14, batch: 100, seed: 32 }, [60, 45], 0, true)
  for (const { speed } of [normal, busy, fast]) assert.ok(speed >= .97 && speed <= 1.01, 'speed ' + speed)
  for (const { speed } of [batched, severe, recovered]) assert.ok(speed >= .90, 'batched speed ' + speed)
  assert.ok(normal.freeze < 300, 'single packet gap ' + normal.freeze)
  for (const ms of normal.reaction) assert.ok(ms > 0 && ms <= 100, 'button reaction ' + ms)
  assert.ok(recovered.peak[0] > 50, 'queue should grow under sustained batching')
  assert.equal(recovered.peak[0], recovered.peak[1])
  assert.deepEqual(recovered.delay, [50, 50])
})
