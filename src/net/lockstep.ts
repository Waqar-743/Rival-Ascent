/**
 * Host sends fightSettings(config, link.rtt, hostReduced, joinReduced) in the
 * reliable start message. Use a fresh 32-bit seed per match, host on side 0.
 * Both construct new Lockstep(settings, side, link) before starting the films.
 * Route link.onFast to fast(bytes), onSure to sure(message) alongside lobby
 * messages, and onState('lost'/'off') to lost(). The lobby owns the link.
 *
 * Each frame call frame(rawSeconds, () => input.read(ownControls), cameraYaw,
 * directorScale, events => pending.push(...events)). It returns steps played.
 * Use match.state for drawing, settings.reducedMotion for the director. Never
 * call match.step/drain separately. Skip frame when paused. At status 'round'
 * play the replay and call ready() when done, keeping messages routed. Resume
 * frame when 'playing'. Show results only at 'finished'. 'lost' is terminal.
 */
import { STEP, type GameEvent, type Intent, type MatchConfig, type Side } from '../contract'
import { createMatch, type Simulation } from '../sim'
import { fingerprint } from '../sim/snapshot'
import type { Link } from './link'
import { blank, maxDelay, pack, packet, receive, unpack } from './inputs'

function initialDelay(rtt: number) {
  // One way, plus a render frame and some jitter. Six ticks = 50 ms.
  const measured = Number.isFinite(rtt) && rtt > 0 ? rtt : 0
  return Math.min(18, Math.max(6, Math.ceil((measured / 2 + 36) / (STEP * 1000))))
}

export function fightSettings(config: MatchConfig, rtt: number, hostReduced: boolean, joinReduced: boolean) {
  const delay = initialDelay(rtt)
  return { config: { ...config, mode: 'versus' as const }, delay, reducedMotion: hostReduced || joinReduced }
}

type Settings = ReturnType<typeof fightSettings>
type Status = 'playing' | 'round' | 'finished' | 'lost'
type Mismatch = { step: number, host: number, join: number }
type Check = { text: string, hash: number }
const history = 240
const uint = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 0xffffffff
const boundary = (match: Simulation) => match.state.phaseTime === 0 && ['roundEnd', 'matchEnd'].includes(match.state.phase)

export class Lockstep {
  readonly match: Simulation
  readonly mismatches: Mismatch[] = []
  status: Status = 'playing'
  step = 0
  private local = new Map<number, Uint8Array>()
  private remote = new Map<number, Uint8Array>()
  // The simulation consumes both intents synchronously. Keep the encoded
  // history for repairs and recycle a sample only after it ages out.
  private own = unpack(blank)
  private other = unpack(blank)
  private spare: Uint8Array[] = []
  private peer = 0
  private budget = 0
  private resend = 0
  private sampled: number
  private delay: number
  private seconds = 0
  private played = 0
  private blocked = 0
  private waits = 0
  private quiet = 0
  private sinceTrim = Infinity
  private settle = 1.5
  private roughWindows = 0
  private peerWait = 0
  private lastPeerWait = 0
  private stalled = false
  readonly diagnostics = { speed: 0, delayMs: 0, stalls: 0, rttMs: 0 }
  private checks = new Map<number, Check>()
  private pending = new Map<number, { hash: number, end: boolean }>()
  private repairAt = 0
  private compared = 0
  private stopped = 0
  private localReady = false
  private peerReady = false

  constructor(readonly settings: Settings, readonly side: Side,
              private link: Pick<Link, 'sendFast' | 'sendSure'> & Partial<Pick<Link, 'rtt'>>) {
    if (!Number.isInteger(settings.delay) || settings.delay < 6 || settings.delay > 18 ||
        settings.config.mode !== 'versus') throw new RangeError('Invalid fight settings')
    this.match = createMatch(settings.config)
    this.sampled = this.delay = settings.delay
    this.diagnostics.delayMs = this.delay * STEP * 1000
    for (let i = 1; i <= this.delay; i++) {
      this.local.set(i, blank)
      this.remote.set(i, blank)
    }
    this.remember(0)
  }

  private get active() { return this.status !== 'lost' && this.status !== 'finished' }

  /** Only network waits count. A slow lens or a local film can also hold a step. */
  get waitingForPeer() {
    if (this.status === 'round') return this.localReady
    return this.status === 'playing' && (!!this.stopped || !this.remote.has(this.step + 1))
  }

  lost() {
    if (this.active) this.status = 'lost'
  }

  fast(bytes: Uint8Array) {
    if (!this.active) return
    this.peer = Math.max(this.peer, receive(bytes, this.settings.config.seed, this.step, this.sampled, this.remote, this.spare))
  }

  private send(type: string, step: number, fields: object = {}) {
    this.link.sendSure({ type, seed: this.settings.config.seed, step, ...fields })
  }

  private play(match: Simulation, n: number) {
    const own = unpack(this.local.get(n)!, this.own)
    const other = unpack(this.remote.get(n)!, this.other)
    const a = this.side ? other : own, b = this.side ? own : other
    match.step(a.input, a.yaw, b.input, b.yaw)
    return match.drain()
  }

  private expire(samples: Map<number, Uint8Array>, n: number) {
    const sample = samples.get(n)
    if (sample && sample !== blank) this.spare.push(sample)
    samples.delete(n)
  }

  // Only the host changes the shared target. Increasing it queues more real
  // samples. Decreasing it drains the queue without dropping or retiming taps.
  private measure(elapsed: number, played: number, waiting: boolean) {
    const stats = this.diagnostics
    stats.delayMs = (this.sampled - this.step) * STEP * 1000
    stats.rttMs = this.link.rtt ?? 0
    if (waiting && (!this.stalled || played)) {
      stats.stalls++
      this.waits++
    }
    this.stalled = waiting
    if (waiting) this.blocked += elapsed
    this.seconds += elapsed
    this.played += played
    if (this.seconds < .5) return
    stats.speed = this.played * STEP / this.seconds
    if (this.side && this.waits && this.active && !this.stopped && this.peer) {
      // Only the guest can see stalls on the host-to-guest path. Report
      // at most once per sample, never once per missed input.
      this.send('fightWait', this.step, { delay: this.delay })
    } else if (!this.side && this.active && !this.stopped && this.peer) {
      const floor = initialDelay(stats.rttMs)
      // A late packet every half second used to count as a quiet link,
      // shrinking the queue even while a 30 Hz peer kept running dry.
      const rough = this.waits || this.peerWait > this.lastPeerWait
      this.lastPeerWait = this.peerWait
      this.quiet = rough ? 0 : this.quiet + this.seconds
      this.sinceTrim += this.seconds
      this.roughWindows = rough ? this.roughWindows + 1 : 0
      let next = this.delay
      if (this.waits > 1 && this.blocked >= .08 && stats.speed < 1.05) next += this.blocked >= .2 ? 6 : 2
      // Two consecutive samples with shorter gaps warrant one display
      // refresh of headroom. Never add delay for an isolated hiccup.
      else if (this.roughWindows >= 2 && stats.speed < 1.05) next += 2
      else if (this.quiet >= this.settle) { next--; this.quiet = 0 }
      next = Math.min(maxDelay, Math.max(floor, next))
      if (next !== this.delay) {
        // A radio delivering in bursts can be quiet precisely because the
        // queue fits the gap. If a trim immediately starved the peer, wait
        // longer before trying again. Resume normal draining after success.
        if (next < this.delay) {
          this.sinceTrim = 0
          this.settle = 1.5
        } else if (this.sinceTrim < 2) {
          // Within the normal lobby range, undo just the last tick for
          // small gaps. Longer radio batches still need a full frame.
          if (this.blocked < .08 && this.delay <= 18) next = this.delay + 1
          this.settle = 5
        }
        this.roughWindows = 0
        this.delay = next
        this.send('fightDelay', this.step, { delay: next })
      }
    }
    this.seconds = this.played = this.blocked = this.waits = 0
  }

  frame(raw: number, read: () => Intent, yaw: number, scale = 1, onStep?: (events: GameEvent[]) => void) {
    if (!this.active || !Number.isFinite(raw) || raw <= 0) return 0
    const { config, reducedMotion } = this.settings
    const elapsed = Math.min(raw, .6)
    const speed = reducedMotion ? 1 : Number.isFinite(scale) ? Math.min(1, Math.max(0, scale)) : 0
    // Keep time owed through packet gaps. Limit work per render separately.
    // A phone that started late may catch up to the peer's confirmed clock.
    this.budget = Math.min(120, this.budget + elapsed * speed / STEP)
    if (speed === 1) this.budget = Math.max(this.budget, this.peer - this.step)
    this.resend += elapsed
    let played = 0
    while (speed && this.budget >= 1 && played < 12 && !this.stopped && this.active) {
      const n = this.step + 1
      if (!this.remote.has(n)) break
      this.budget--
      while (this.sampled < n + this.delay) this.local.set(++this.sampled, pack(read(), yaw, this.spare.pop()))
      this.step = n
      const events = this.play(this.match, n)
      played++
      if (n >= history) {
        this.expire(this.local, n - history)
        this.expire(this.remote, n - history)
        this.checks.delete(n - history)
      }
      const end = events.length > 0 && events.some(e => e.type === 'roundEnd' || e.type === 'matchEnd')
      if (end) this.stopped = n
      if (end || n % 120 === 0) this.checkpoint(n)
      this.compare(n)
      onStep?.(events)
      if (events.length && events.some(e => e.type === 'hit' || e.type === 'block' || e.type === 'grab' || e.type === 'parry')) break
    }
    if (this.stopped) this.budget = 0
    this.measure(elapsed, played, speed > 0 && this.budget >= 1 && !this.remote.has(this.step + 1))
    if (this.active && this.step && this.resend >= 1 / 60 && this.sampled > this.peer) {
      this.link.sendFast(packet(config.seed, this.step, this.sampled, this.peer, this.local))
      // Retain fractional time on uneven displays. Never send a backlog
      // of packets from the same frame across the WebView bridge.
      this.resend = Math.min(1 / 60, this.resend - 1 / 60)
    }
    return played
  }

  private remember(n: number) {
    const text = this.match.save()
    const check = { text, hash: fingerprint(text) }
    this.checks.set(n, check)
    return check
  }

  private checkpoint(n: number) {
    const check = this.remember(n)
    this.send('fightHash', n, { hash: check.hash, end: this.stopped === n })
  }

  // A divergence can itself change the step of a round boundary. Reconstruct
  // that exact step if we already passed it without taking a checkpoint.
  private at(n: number) {
    const known = this.checks.get(n)
    if (known) return known
    const start = n - n % 120
    const prev = this.checks.get(start)
    if (!prev) return
    const copy = createMatch(this.settings.config)
    if (!copy.restore(prev.text)) return
    for (let i = start + 1; i <= n; i++) this.play(copy, i)
    const text = copy.save()
    return { text, hash: fingerprint(text) }
  }

  private compare(n: number) {
    const report = this.pending.get(n)
    if (!report || n > this.step || n <= this.compared) return
    this.pending.delete(n)
    const peer = report.hash
    const check = this.at(n)
    if (!check) return
    if (!this.checks.has(n)) this.send('fightHash', n, { hash: check.hash, end: false })
    this.compared = n
    const differs = check.hash !== peer || report.end !== (this.stopped === n)
    if (differs) {
      const host = this.side ? peer : check.hash, join = this.side ? check.hash : peer
      this.mismatches.push({ step: n, host, join })
      console.warn('Fight state mismatch', this.mismatches.at(-1))
      if (this.mismatches.length > 8) this.mismatches.shift()
      if (this.side) this.repairAt = n
      else this.send('fightRepair', n, { hash: host, text: check.text })
    }
    if (n === this.stopped && (!this.side || !differs)) this.confirm()
  }

  private confirm() {
    this.status = this.match.state.phase === 'matchEnd' ? 'finished' : 'round'
  }

  ready() {
    if (this.status !== 'round' || this.localReady) return
    this.localReady = true
    this.send('fightReady', this.step)
    this.resume()
  }

  private resume() {
    if (!this.localReady || !this.peerReady) return
    this.localReady = this.peerReady = false
    this.stopped = 0
    this.status = 'playing'
  }

  sure(message: unknown) {
    if (!this.active || !message || typeof message !== 'object') return
    const { type, seed, step: n, hash, text, end, delay } = message as Record<string, unknown>
    if (seed !== this.settings.config.seed || !uint(n) || !n || n > this.sampled) return
    const fields = Object.keys(message).length
    // Reliable delivery is ordered. A delayed change still applies to future
    // samples even if its original tick is outside the snapshot window.
    if (type === 'fightDelay' && this.side && fields === 4 && uint(delay) && delay >= 6 && delay <= maxDelay) {
      this.delay = delay
      return
    }
    if (type === 'fightWait' && !this.side && fields === 4 && delay === this.delay &&
        n > this.peerWait && n > this.step - 120 && !this.stopped) {
      this.peerWait = n
      return
    }
    if (type === 'fightReady' && fields === 3 && n === this.stopped) {
      this.peerReady = true
      this.resume()
    }
    if (n <= this.step - 120 || fields !== 5 || !uint(hash)) return
    // The host's true boundary may already be in flight when the guest
    // stops a tick early. Keep that report for the step after repair.
    if (end === true && !['ko','roundEnd','matchEnd'].includes(this.match.state.phase)) return
    if (type === 'fightHash' && typeof end === 'boolean' && (n % 120 === 0 || end || n === this.stopped) &&
        (!this.stopped || n <= this.stopped || (this.side && end)) && n > this.compared && !this.pending.has(n)) {
      this.pending.set(n, { hash, end })
      this.compare(n)
    }
    const mismatch = this.mismatches.at(-1)
    if (type === 'fightRepair' && this.side && this.repairAt === n && mismatch?.step === n && mismatch.host === hash &&
        typeof text === 'string' && text.length <= 8192 && fingerprint(text) === hash &&
        this.match.restore(text, n)) {
      this.repairAt = 0
      this.checks.set(n, { text, hash })
      const latest = this.step
      this.step = n
      this.stopped = boundary(this.match) ? n : 0
      while (this.step < latest && !this.stopped) {
        const events = this.play(this.match, ++this.step)
        if (events.some(e => e.type === 'roundEnd' || e.type === 'matchEnd')) this.stopped = this.step
      }
      if (this.stopped === n) this.confirm()
      else if (this.stopped) this.checkpoint(this.step)
    }
  }
}
