import type { MatchConfig, Side } from '../contract'
import { ARENA_ORDER, FIGHTER_ORDER } from '../data'
import type { Link } from './link'
import { fightSettings, Lockstep } from './lockstep'

type Settings = ReturnType<typeof fightSettings>
type Picks = Pick<MatchConfig, 'fighters' | 'arena'>
const rules = { difficulty: 1, target: 2, roundSeconds: 60, mode: 'versus' } as const

export function newFight(picks: Picks, rtt: number, hostReduced: boolean, joinReduced: boolean, previous?: number) {
  let seed = crypto.getRandomValues(new Uint32Array(1))[0]
  if (seed === previous) seed = (seed + 1) >>> 0
  return fightSettings({ ...picks, ...rules, seed }, rtt, hostReduced, joinReduced)
}

// These are the only round settings offered in the lobby. Check consent as
// well as types and ranges before constructing a simulation from the wire.
export function validStart(value: unknown, picks: Picks, reduced: boolean, previous?: number): value is Settings {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 3) return false
  const { config: c, delay, reducedMotion } = value as Settings
  return Number.isInteger(delay) && delay >= 6 && delay <= 18 && reducedMotion === reduced &&
    !!c && typeof c === 'object' && Object.keys(c).length === 7 &&
    c.mode === rules.mode && c.difficulty === rules.difficulty && c.target === rules.target &&
    c.roundSeconds === rules.roundSeconds && Number.isInteger(c.seed) && c.seed >= 0 &&
    c.seed <= 0xffffffff && c.seed !== previous &&
    ARENA_ORDER.includes(c.arena) && c.arena === picks.arena &&
    Array.isArray(c.fighters) && c.fighters.length === 2 &&
    c.fighters.every((id, i) => FIGHTER_ORDER.includes(id) && id === picks.fighters[i])
}

/** Construct synchronously on begin. The scene and walkout may take much
 * longer on either phone, but input and reliable messages already have a home. */
export class PhoneFight {
  readonly sync: Lockstep
  private loaded = false
  private peerLoaded = false
  private mine = false
  private theirs = false
  away = false
  peerAway = false
  vote: 'rematch' | 'change' | null = null
  peerVote: 'rematch' | 'change' | null = null

  constructor(settings: Settings, readonly side: Side, private link: Link) {
    this.sync = new Lockstep(settings, side, link)
  }

  get seed() { return this.sync.settings.config.seed }
  get diagnostics() { return this.sync.diagnostics }
  get canPlay() { return this.loaded && this.peerLoaded && !this.paused && this.sync.status === 'playing' }
  get waitingForPeer() { return this.loaded && (!this.peerLoaded || this.sync.waitingForPeer) }
  get paused() { return this.mine || this.theirs || this.away || this.peerAway }
  get reason() {
    if (this.away) return 'You left the app'
    if (this.peerAway) return 'Your rival left the app'
    if (this.theirs) return 'Your rival paused'
    return this.mine ? 'You paused' : ''
  }

  finishWalkout() {
    if (this.loaded) return
    this.loaded = true
    this.link.sendSure({ type: 'loaded', seed: this.seed })
  }

  pause(on: boolean) {
    if (this.mine === on) return
    this.mine = on
    this.link.sendSure({ type: 'pause', seed: this.seed, on })
  }

  choose(type: 'rematch' | 'change') {
    if (this.vote || this.sync.status !== 'finished') return
    this.vote = type
    this.link.sendSure({ type, seed: this.seed })
  }

  receive(message: Record<string, unknown>) {
    if (message.seed !== this.seed) return
    const fields = Object.keys(message).length
    if (message.type === 'loaded' && fields === 2) this.peerLoaded = true
    else if (message.type === 'pause' && fields === 3 && typeof message.on === 'boolean') this.theirs = message.on
    else if ((message.type === 'rematch' || message.type === 'change') && fields === 2 &&
        this.sync.status === 'finished' && !this.peerVote) this.peerVote = message.type
    else this.sync.sure(message)
  }
}
