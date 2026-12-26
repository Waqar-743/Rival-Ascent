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
import { blank, pack, packet, receive, unpack } from './inputs'

export function fightSettings(config: MatchConfig, rtt: number, hostReduced: boolean, joinReduced: boolean) {
  // One way, plus a render frame and some jitter. Six ticks = 50 ms.
  const measured = Number.isFinite(rtt) && rtt > 0 ? rtt : 0
  const delay = Math.min(18, Math.max(6, Math.ceil((measured / 2 + 36) / (STEP * 1000))))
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
  private peer = 0
  private budget = 0
  private resend = 0
  private pace = 1
  private checks = new Map<number, Check>()
  private pending = new Map<number, { hash: number, end: boolean }>()
  private repairAt = 0
  private compared = 0
  private stopped = 0
  private localReady = false
  private peerReady = false

  constructor(readonly settings: Settings, readonly side: Side, private link: Pick<Link, 'sendFast' | 'sendSure'>) {
    if (!Number.isInteger(settings.delay) || settings.delay < 6 || settings.delay > 18 ||
        settings.config.mode !== 'versus') throw new RangeError('Invalid fight settings')
    this.match = createMatch(settings.config)
    this.remember(0)
  }

  private get active() { return this.status !== 'lost' && this.status !== 'finished' }

  /** Only network waits count. A slow lens or a local film can also hold a step. */
  get waitingForPeer() {
    if (this.status === 'round') return this.localReady
    const next = this.step + 1 - this.settings.delay
    return this.status === 'playing' && (!!this.stopped || (next > 0 && !this.remote.has(next)))
  }

  lost() {
    if (this.active) this.status = 'lost'
  }

  fast(bytes: Uint8Array) {
    if (!this.active) return
    const { config, delay } = this.settings
    this.peer = Math.max(this.peer, receive(bytes, config.seed, this.step, delay, this.remote))
  }

  private send(type: string, step: number, fields: object = {}) {
    this.link.sendSure({ type, seed: this.settings.config.seed, step, ...fields })
  }

  private play(match: Simulation, n: number) {
    const k = n - this.settings.delay
    const own = unpack(k > 0 ? this.local.get(k)! : blank)
    const other = unpack(k > 0 ? this.remote.get(k)! : blank)
    const a = this.side ? other : own, b = this.side ? own : other
    match.step(a.input, a.yaw, b.input, b.yaw)
    return match.drain()
  }

  frame(raw: number, read: () => Intent, yaw: number, scale = 1, onStep?: (events: GameEvent[]) => void) {
    if (!this.active || !Number.isFinite(raw) || raw <= 0) return 0
    const { delay, config, reducedMotion } = this.settings
    const elapsed = Math.min(raw, 0.1)
    const speed = reducedMotion ? 1 : Number.isFinite(scale) ? Math.min(1, Math.max(0, scale)) : 0
    // Ease off as the input reserve empties. Never accrue a burst of debt
    // during a stall. Wall time affects pacing only, never a fight step.
    const reserve = delay + this.peer - this.step
    const target = reserve <= 1 ? 0.9 : reserve >= delay + 2 ? 1.05 : 1
    this.pace += (target - this.pace) * elapsed * 6
    this.budget = Math.min(12, this.budget + elapsed * speed * this.pace / STEP)
    this.resend += elapsed
    let played = 0
    while (speed && this.budget >= 1 && !this.stopped && this.active) {
      const n = this.step + 1
      if (n > delay && !this.remote.has(n - delay)) break
      this.budget--
      if (!this.local.has(n)) this.local.set(n, pack(read(), yaw))
      this.step = n
      const events = this.play(this.match, n)
      played++
      if (n % 2 === 0) {
        this.link.sendFast(packet(config.seed, n, delay, this.local))
        this.resend = 0
      }
      this.local.delete(n - history - delay)
      this.remote.delete(n - history - delay)
      this.checks.delete(n - history)
      const end = events.some(e => e.type === 'roundEnd' || e.type === 'matchEnd')
      if (end) this.stopped = n
      if (end || n % 120 === 0) this.checkpoint(n)
      this.compare(n)
      onStep?.(events)
      if (events.some(e => e.type === 'hit' || e.type === 'block' || e.type === 'grab' || e.type === 'parry')) break
    }
    if (this.stopped) this.budget = 0
    else if (this.step >= delay && !this.remote.has(this.step + 1 - delay)) this.budget = Math.min(1, this.budget)
    if (this.active && this.step && this.resend >= 1 / 60) {
      this.link.sendFast(packet(config.seed, this.step, delay, this.local))
      this.resend = 0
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
    const { type, seed, step: n, hash, text, end } = message as Record<string, unknown>
    if (seed !== this.settings.config.seed || !uint(n) || !n ||
        n > this.step + this.settings.delay || n <= this.step - 120) return
    const fields = Object.keys(message).length
    if (type === 'fightReady' && fields === 3 && n === this.stopped) {
      this.peerReady = true
      this.resume()
    }
    if (fields !== 5 || !uint(hash)) return
    // A genuine early boundary can lead the other phone by only a few
    // steps. KO lasts over a second, spanning at least one checkpoint.
    if (end === true && !['ko','roundEnd','matchEnd'].includes(this.match.state.phase)) return
    if (type === 'fightHash' && typeof end === 'boolean' && (n % 120 === 0 || end || n === this.stopped) &&
        (!this.stopped || n <= this.stopped) && n > this.compared && !this.pending.has(n)) {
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
