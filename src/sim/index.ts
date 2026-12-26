import {
  STEP as dt,
  type Match,
  type MatchConfig,
  type FighterState as F,
  type Intent,
  type MatchState,
  type Side,
  type GameEvent,
  type MoveKey,
  type Difficulty,
} from '../contract'
import { ARENAS, FIGHTERS } from '../data'
import { flurry, lanceDistance, parry, steps, vanish } from './powers'
import { atan2, cos, length, sin, sqrt } from './math'
import { decode, encode, fingerprint, sameShape, validState } from './snapshot'
import { brain, neutral } from './cpu'

export interface Simulation extends Match {
  step(p1: Intent, yaw: number, p2?: Intent, yaw2?: number): void
  save(): string
  /** Pass the expected step for untrusted versus snapshots, taken after drain(). */
  restore(text: string, networkStep?: number): boolean
  fingerprint(): number
}

export const STAR_MIN = 0.72,
  STAR_MAX = 0.86,
  CHARGE_SECONDS = 0.85
const EMPTY: GameEvent[] = []
Object.freeze(EMPTY)
const sides = [0, 1] as const
const vec = (x = 0, y = 0, z = 0) => ({ x, y, z })
const clamp = (x: number, max: number) => Math.min(max, Math.max(-max, x))
function memory() {
  return {
    inv: 0,
    guard: -1,
    held: false,
    until: 0,
    key: '' as 'punch' | 'kick' | 'low' | 'special' | 'jump' | 'dodge' | '',
    /** Last moment of a sprint at speed, and whether this jump was already used for an attack. */
    ran: -1,
    leapt: false,
    power: 0,
    followUp: false,
    chain: 0,
    chainEnd: 0,
    /** Until then a second tap on kick turns into the 360° kick. */
    turnEnd: 0,
    comboEnd: 0,
    stride: 0,
    tired: false,
  }
}
function mode(f: F, m: F['mode'], duration = 0) {
  f.mode = m
  f.modeTime = 0
  f.modeDuration = duration
  f.attack = null
  f.sprinting = f.guarding = false
  f.charge = -1
}
function energy(f: F, n: number, events: GameEvent[]) {
  if (f.energy === 100) return
  f.energy = Math.min(100, f.energy + n)
  if (f.energy === 100) events.push({ type: 'energyFull', side: f.side })
}
function edge(f: F, r: number) {
  const p = f.pos,
    v = f.vel,
    square = p.x * p.x + p.z * p.z
  if (square <= (r - 0.45) * (r - 0.45)) return
  const d = sqrt(square)
  const x = p.x / d,
    z = p.z / d,
    out = Math.max(0, x * v.x + z * v.z) * Math.min(1, (d - r + 0.45) * 0.23)
  v.x -= x * out
  v.z -= z * out
  if (d > r) {
    p.x = x * r
    p.z = z * r
  }
}
// Project the shared midpoint into the ring while retaining the separation vector.
/** Arm's length for the wind-up of a rushing special, so the bodies do not overlap at contact. */
function room(f: F) {
  const h = f.attack
  return h?.slot === 'special' && h.u < h.hit ? 0.1 * Math.min(1, (2 * h.u) / h.hit) : 0
}
function separate(a: F, b: F, r: number) {
  edge(a, r)
  edge(b, r)
  const p = a.pos,
    q = b.pos,
    x = q.x - p.x,
    z = q.z - p.z,
    s = FIGHTERS[a.id].radius + FIGHTERS[b.id].radius + room(a) + room(b)
  if (x * x + z * z >= s * s) return
  const d = length(x, z),
    u = d ? x / d : 1,
    v = d ? z / d : 0
  const normal = clamp(((p.x + q.x) * u + (p.z + q.z) * v) / 2, r - s / 2)
  const extent = Math.abs(normal) + s / 2
  const tangent = clamp(
    ((p.z + q.z) * u - (p.x + q.x) * v) / 2,
    sqrt(Math.max(0, r * r - extent * extent)),
  )
  p.x = (normal - s / 2) * u - tangent * v
  p.z = (normal - s / 2) * v + tangent * u
  q.x = p.x + s * u
  q.z = p.z + s * v
}
export function createMatch(config: MatchConfig, demoLeft: Difficulty = config.difficulty): Simulation {
  let seed = config.seed | 0
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  const training = config.mode === 'training',
    r = ARENAS[config.arena].radius
  const cpu = [brain(demoLeft, rand), brain(config.difficulty, rand)]
  const blank = neutral(),
    mem = [memory(), memory()]
  let events: GameEvent[] = []
  const fighter = (side: Side): F => ({
    side,
    id: config.fighters[side],
    pos: vec(side ? 2 : -2),
    vel: vec(),
    yaw: side ? -Math.PI / 2 : Math.PI / 2,
    hp: 100,
    energy: training ? 100 : 0,
    stamina: 100,
    mode: 'free',
    modeTime: 0,
    modeDuration: 0,
    attack: null,
    guarding: false,
    charge: -1,
    grounded: true,
    hitDir: vec(),
    hitForce: 0,
    hitKind: 'mid',
    hitTurn: 1,
    combo: 0,
    sprinting: false,
    bloom: undefined,
  })
  const state: MatchState = {
    time: 0,
    phase: 'intro',
    phaseTime: 0,
    round: 1,
    clock: config.roundSeconds,
    wins: [0, 0],
    winner: null,
    fighters: [fighter(0), fighter(1)],
  }
  const [a, b] = state.fighters
  function intro() {
    events.push({
      type: 'roundIntro',
      round: state.round,
      final: Math.min(...state.wins) === config.target - 1,
    })
  }
  intro()
  function phase(p: MatchState['phase']) {
    state.phase = p
    state.phaseTime = 0
  }
  function tick(f: F, o: F, i: Intent, yaw: number) {
    const side = f.side,
      m = mem[side],
      def = FIGHTERS[f.id],
      p = f.pos,
      v = f.vel,
      t = state.time
    f.modeTime += dt
    if (t > m.comboEnd) f.combo = 0
    if (f.mode === 'down' && f.modeTime >= f.modeDuration) {
      mode(f, 'rising', 0.38)
      m.inv = t + 0.55
      events.push({ type: 'rise', side, pos: { ...p } })
    }
    if (f.modeDuration && f.modeTime >= f.modeDuration && f.mode !== 'grabbed') mode(f, 'free')
    if (i.guard && !m.held) m.guard = t
    m.held = i.guard
    const key = i.dodge
      ? 'dodge'
      : i.special
        ? 'special'
        : i.kickReleased
          ? 'kick'
          : i.punch
            ? 'punch'
            : i.low
              ? 'low'
              : i.jump
                ? 'jump'
                : ''
    if (key) {
      // Preserve three distinct taps through the slower opening punches.
      const human = config.mode === 'versus' || (!side && config.mode !== 'demo'),
        punch = key === 'punch' && f.attack?.slot === 'punch' && human ? f.attack : null,
        // a second tap on kick counts however quick it is
        again = key === 'kick' && f.attack?.move === 'kick' && human ? f.modeDuration - f.modeTime + 2 * dt : 0
      m.followUp = punch?.chain === 0 && m.key === 'punch' && t <= m.until
      m.key = key
      m.until = t + (punch ? Math.max(0.2, f.modeDuration * (punch.hit + 0.065) - f.modeTime + 2 * dt) : Math.max(0.2, again))
      m.power = Math.max(0, f.charge)
    }
    if (t > m.until) m.key = ''
    if ((!i.kickHeld && f.charge >= 0 && !i.kickReleased) || (f.charge >= 0 && i.guard)) {
      f.charge = -1
      events.push({ type: 'chargeCancel', side })
    }
    const prev = f.attack
    const cancel =
      prev?.connected &&
      prev.u > prev.hit + 0.065 &&
      ((prev.slot === 'punch' && (m.key === 'punch' || m.key === 'kick' || i.kickHeld)) ||
        (prev.move === 'kick' && m.key === 'kick') ||
        (prev.slot === 'kick' && prev.move !== 'air' && m.key === 'special' && f.energy === 100))
    if (!prev || (prev.u >= prev.hit && !prev.connected)) m.followUp = false
    if (cancel) mode(f, 'free')
    // Attacks, stuns and falls don't steer. Only actions and sprints
    // need distance to the opponent; ordinary walking uses the heading.
    const free = f.mode === 'free'
    const c = free && yaw ? cos(yaw) : 1,
      s = free && yaw ? sin(yaw) : 0,
      x = i.x * c - i.y * s,
      z = -i.x * s - i.y * c,
      amount = free && (x || z) ? length(x, z) : 0
    const dx = o.pos.x - p.x,
      dz = o.pos.z - p.z,
      d = free && (m.key || i.sprint) ? length(dx, dz) || 1 : 1
    if (f.grounded) m.leapt = false
    if (f.mode === 'free' && !f.grounded && !m.leapt && (m.key === 'punch' || m.key === 'kick' || m.key === 'low')) {
      const mov = def.moves.air
      m.key = ''
      m.leapt = true
      mode(f, 'attack', mov.duration)
      f.attack = { slot: mov.slot, move: 'air', clip: mov.clip, travel: 0, u: 0, hit: mov.hit, power: 0, star: false, chain: 0, connected: false }
      if (sin(f.yaw) * dx + cos(f.yaw) * dz > -0.45 * d) f.yaw = atan2(dx, dz)
      // a little steering, so a jump that starts too early still arrives
      const push = Math.max(0, Math.min(1.5, d - mov.near))
      v.x = v.x * 0.72 + sin(f.yaw) * push
      v.z = v.z * 0.72 + cos(f.yaw) * push
    }
    if (f.mode === 'free' && f.grounded) {
      const action = m.key
      m.key = ''
      if (action === 'jump') {
        v.y = 4.85
        f.grounded = false
        f.charge = -1
        events.push({ type: 'jump', side, pos: { ...p } })
      } else if (action === 'dodge') {
        if (f.stamina >= 24) {
          mode(f, 'dodge', 0.29)
          m.inv = t + 0.18
          f.stamina -= 24
          v.x = 5.4 * (amount ? x / amount : dz / d)
          v.z = 5.4 * (amount ? z / amount : -dx / d)
          events.push({ type: 'dodge', side, pos: { ...p } })
        }
      } else if (action === 'special' && f.energy < 100) events.push({ type: 'notReady', side })
      else if (action) {
        const chain = action === 'punch' && t < m.chainEnd ? m.chain : 0
        const power = action === 'kick' ? m.power : 0,
          star = power >= STAR_MIN && power <= STAR_MAX,
          running = t - m.ran < 0.24 && d > 1.1 && (action === 'punch' || (action === 'kick' && power < 0.5))
        const turning = action === 'kick' && t < m.turnEnd && power < 0.5
        const move: MoveKey = running ? 'dash' : star ? 'star' : turning ? 'spin' : chain === 2 ? 'heavy' : chain === 1 ? 'cross' : action,
          mov = def.moves[move],
          slot = mov.slot
        m.ran = -1
        m.chain = slot === 'punch' ? chain + 1 : 0
        m.chainEnd = t + mov.duration + 0.19
        m.turnEnd = move === 'kick' ? t + mov.duration * 1.18 + 0.24 : 0
        if (m.followUp && chain === 1) {
          m.key = 'punch'
          m.until = t + mov.duration * (mov.hit + 0.065) + 2 * dt
        }
        m.followUp = false
        if (slot === 'special') {
          f.energy = 0
          events.push({ type: 'specialStart', side, id: f.id })
        }
        mode(f, 'attack', mov.duration * (move === 'kick' ? 0.84 + 0.34 * power : 1))
        // The lunge covers what is missing to the distance the move was made for.
        const planted = f.id === 'rime' || f.id === 'brass' || f.id === 'pollen' || f.id === 'dusk' || f.id === 'veil'
        const lunge = move === 'special' ? (planted ? 0 : 0.68) : move === 'dash' ? 1.05 : slot === 'punch' ? 0.21 : star || move === 'spin' ? 0.61 : 0.32
        // Where the rival will be: still sliding from the last blow, or walking.
        const ahead = d + ((o.vel.x * dx + o.vel.z * dz) / d) * 0.12
        f.attack = { slot, move, clip: mov.clip, travel: mov.near ? Math.max(-0.16, Math.min(lunge, ahead - mov.near)) : lunge, u: 0, hit: mov.hit, power, star, chain, connected: false }
        const aim = amount > 0.35 ? (x * dx + z * dz) / amount / d : 1
        if (aim < -0.55) {
          f.yaw = atan2(x, z)
          f.attack.travel = lunge
        }
        else if (sin(f.yaw) * dx + cos(f.yaw) * dz > -0.45 * d) f.yaw = atan2(dx, dz)
        v.x = v.z = 0
      } else if (i.kickHeld && !i.guard) {
        if (f.charge < 0) {
          f.charge = 0
          events.push({ type: 'chargeStart', side })
        }
        if (f.charge < 1) {
          f.charge = Math.min(1, f.charge + dt / CHARGE_SECONDS + 1e-12)
          if (f.charge === 1) events.push({ type: 'chargeFull', side })
        }
      }
    }
    if (f.mode === 'free') {
      f.guarding = i.guard && f.grounded
      if (f.stamina > 18) m.tired = false
      f.sprinting = i.sprint && !m.tired && amount > 0.15 && f.charge < 0 && !f.guarding && f.grounded
      if (f.sprinting) {
        const run = length(v.x, v.z)
        if (run > def.speed * 1.3 && v.x * dx + v.z * dz > 0.4 * d * run) m.ran = t
      }
      const speed = def.speed * (f.guarding ? 0.24 : f.charge >= 0 ? 0.42 : f.sprinting ? 1.94 : 1)
      const ax = x * speed - v.x,
        az = z * speed - v.z,
        limit = dt * (!f.grounded ? 6 : amount ? 19 : 26),
        square = ax * ax + az * az,
        k = square > limit * limit ? limit / sqrt(square) : 1
      v.x += k * ax
      v.z += k * az
      const turn = (f.sprinting ? atan2(v.x, v.z) : atan2(dx, dz)) - f.yaw
      f.yaw += clamp(Math.abs(turn) <= Math.PI ? turn : atan2(sin(turn), cos(turn)), dt * (f.sprinting ? 9 : 17))
      if (f.grounded && (m.stride += length(v.x, v.z) * dt) > (f.sprinting ? 0.88 : 0.64)) {
        m.stride = 0
        events.push({ type: 'step', side, pos: { ...p }, running: f.sprinting })
      }
    } else if (f.attack) {
      const h = f.attack,
        old = h.u
      h.u = f.modeTime / f.modeDuration
      if (old < h.hit - 0.16 && h.u >= h.hit - 0.16)
        events.push({ type: 'whoosh', side, slot: h.slot, move: h.move, power: h.power })
      const cast = h.slot === 'special'
      if (cast && f.id === 'pollen' && old < h.hit && h.u >= h.hit) {
        const range = def.moves.special.range
        f.bloom = { x: p.x + sin(f.yaw)*range, z: p.z + cos(f.yaw)*range, age: 0 }
      }
      if (cast && f.id === 'veil' && h.u > vanish.from && h.u <= vanish.safe) otherSide(f, o, h.u <= vanish.to)
      const quick = cast && flurry[f.id]
      if (quick) quick.at.forEach((at, n) => { if (old < at && h.u >= at) tap(f, o, quick.reach, quick.damage, ((quick.at[n + 1] ?? h.hit) - at) * f.modeDuration + 0.06) })
      if (f.attack !== h) return integrate(f)
      if (h.move !== 'air') {
        const ways = cast && steps[f.id]
        let speed = 0
        if (ways) {
          for (const [from, to, want, most] of ways) {
            if (old <= from && h.u > from) h.travel = Math.max(-0.12, Math.min(most, length(o.pos.x - p.x, o.pos.z - p.z) - want))
            if (h.u > from && h.u < to) speed = (sin((Math.PI * (h.u - from)) / (to - from)) * h.travel * Math.PI) / (2 * (to - from) * f.modeDuration)
          }
        } else if (h.u < h.hit) speed = (sin((Math.PI * h.u) / h.hit) * h.travel * Math.PI) / (2 * h.hit * f.modeDuration)
        v.x = speed && sin(f.yaw) * speed
        v.z = speed && cos(f.yaw) * speed
      }
    } else if (f.mode !== 'dodge' || f.modeTime > 0.16) {
      v.x *= 0.935
      v.z *= 0.935
    }
    f.stamina = Math.min(100, Math.max(0, f.stamina + dt * (f.sprinting ? -22 : f.mode === 'dodge' ? 0 : 13)))
    if (!f.stamina) m.tired = true
    if (f.mode !== 'grabbed') integrate(f)
  }
  function integrate(f: F) {
    const { pos: p, vel: v } = f
    p.x += v.x * dt
    p.z += v.z * dt
    if (!f.grounded) {
      v.y -= 14 * dt
      p.y += v.y * dt
      if (p.y <= 0) {
        p.y = v.y = 0
        f.grounded = true
        if (f.attack?.move === 'air') mode(f, 'free')
        events.push({ type: 'land', side: f.side, pos: { ...p } })
      }
    }
  }
  /** Out of sight and out of reach, he takes the place behind his rival. */
  function otherSide(f: F, o: F, turn: boolean) {
    mem[f.side].inv = state.time + 2 * dt
    const h = f.attack!,
      gap = FIGHTERS.veil.moves.special.near
    if (h.travel !== 1) {
      h.travel = 1
      const back = atan2(o.pos.x - f.pos.x, o.pos.z - f.pos.z)
      // straight behind, or as far round as the ring allows
      for (const round of [0, 0.7, -0.7, 1.4, -1.4, 2.1, -2.1]) {
        const x = o.pos.x + sin(back + round) * gap,
          z = o.pos.z + cos(back + round) * gap
        if (length(x, z) > r - 0.3 && round !== -2.1) continue
        f.pos.x = x
        f.pos.z = z
        break
      }
    }
    if (turn) f.yaw = atan2(o.pos.x - f.pos.x, o.pos.z - f.pos.z)
  }
  /** One quick blow of a combination. It staggers but never ends a round. */
  function tap(f: F, o: F, reach: number, damage: number, hold: number) {
    const m = mem[o.side],
      t = state.time,
      dx = o.pos.x - f.pos.x,
      dz = o.pos.z - f.pos.z,
      d = length(dx, dz) || 1,
      dir = vec(dx / d, 0, dz / d)
    if (t < m.inv || !o.hp || o.mode === 'down' || o.mode === 'rising' || o.mode === 'grabbed' || d > reach || o.pos.y > 0.9 ||
        sin(f.yaw) * dir.x + cos(f.yaw) * dir.z < 0.56) return
    const pos = vec(o.pos.x - 0.19 * dir.x, o.pos.y + 1.4, o.pos.z - 0.19 * dir.z)
    if (o.guarding) {
      if (t - m.guard <= 0.13) {
        mode(f, 'stun', 0.47)
        energy(o, 26, events)
        events.push({ type: 'parry', side: o.side, target: f.side, pos })
      } else events.push({ type: 'block', side: f.side, target: o.side, slot: 'punch', pos, dir })
      return
    }
    const before = o.hp
    o.hp = Math.max(1, before - damage)
    if (before > 25 && o.hp <= 25) events.push({ type: 'lowHealth', side: o.side })
    energy(o, damage * 1.23, events)
    if (o.charge >= 0) events.push({ type: 'chargeCancel', side: o.side })
    f.combo++
    mem[f.side].comboEnd = t + 0.96
    o.combo = 0
    m.chain = 0
    o.vel.x = dir.x * 1.1
    o.vel.z = dir.z * 1.1
    mode(o, 'stun', hold)
    o.hitDir = dir
    o.hitKind = 'high'
    o.hitTurn = f.combo % 2 ? -1 : 1
    o.hitForce = 0.4
    events.push({ type: 'hit', side: f.side, target: o.side, slot: 'punch', move: 'cross', kind: 'high', damage: before - o.hp, pos, dir, power: 0.4, star: false, combo: f.combo, counter: false, final: false })
  }
  function bloom(f: F, o: F) {
    const flower = f.bloom
    if (!flower) return
    flower.age += dt
    if (flower.age > 2.35) { f.bloom = undefined; return }
    if (flower.age < 0.56 || f.mode === 'grabbed' || o.mode === 'down' || o.mode === 'rising' ||
        state.time < mem[o.side].inv || !o.grounded || !o.hp || !f.hp) return
    if (length(o.pos.x - flower.x, o.pos.z - flower.z) <= 0.86) {
      f.bloom = undefined
      contact(f, o, false, true)
    }
  }
  function contact(f: F, o: F, reflected = false, flower = false) {
    const h = flower ? { slot: 'special' as const, move: 'special' as const, star: false, power: 0, connected: false, u: 1, hit: 1 } : f.attack
    if (!flower && f.id === 'pollen' && h?.slot === 'special') return
    if (f.id === 'brass' && h?.slot === 'special' && !reflected) return
    const lance = h?.slot === 'special' && f.id === 'rime'
    if (!h || h.u < h.hit || (o.mode !== 'grabbed' && (h.connected || (!flower && !lance && h.u - dt / f.modeDuration >= h.hit))))
      return
    const side = f.side,
      target = o.side,
      { slot, star } = h,
      mov = FIGHTERS[f.id].moves[h.move],
      { kind } = mov,
      t = state.time,
      m = mem[target]
    const dx = o.pos.x - f.pos.x,
      dz = o.pos.z - f.pos.z,
      d = length(dx, dz) || 1,
      dir = vec(dx / d, 0, dz / d)
    const slam = o.mode === 'grabbed'
    if (slam) {
      const lift = Math.max(0, Math.min(1, (h.u - h.hit) * 6, (0.68 - h.u) * 8))
      const hold = FIGHTERS[f.id].radius + FIGHTERS[o.id].radius + 0.04 * (1 - lift)
      o.pos.x = f.pos.x + sin(f.yaw) * hold
      o.pos.z = f.pos.z + cos(f.yaw) * hold
      separate(f, o, r)
      o.pos.y = lift * (slot === 'heavy' ? 1.24 : 0.48)
      o.grounded = false
      if (h.u < 0.68) return
      o.pos.y = 0
      o.grounded = true
    } else {
      if (lance) {
        const x = sin(f.yaw), z = cos(f.yaw)
        const along = dx * x + dz * z - lanceDistance(h.u)
        if (along < -0.25 || along > 0.22 || Math.abs(dx * z - dz * x) > 0.36 || d > mov.range) return
        // A dodge or jump lets the projectile pass once without a second collision.
        h.connected = true
      }
      if (kind === 'quake') events.push({ type: 'quake', side, pos: { ...f.pos } })
      if (
        t < m.inv ||
        o.mode === 'down' ||
        o.mode === 'rising' ||
        (!flower && d > mov.range) ||
        (slot === 'special' && f.id === 'dusk' && Math.abs(dx*cos(f.yaw) - dz*sin(f.yaw)) > 0.62) ||
        (!flower && kind !== 'quake' && sin(f.yaw) * dir.x + cos(f.yaw) * dir.z < 0.56) ||
        o.pos.y > (kind === 'high' ? 1.2 : kind === 'mid' ? 0.76 : 0.18)
      ) {
        events.push({ type: 'miss', side, slot })
        return
      }
      h.connected = true
      const shell = o.attack
      if (!reflected && o.id === 'brass' && shell?.slot === 'special' && shell.u >= 0.08 && shell.u < shell.hit &&
          (kind === 'mid' || kind === 'high') && !star && !shell.connected) {
        shell.u = shell.hit
        o.modeTime = shell.hit * o.modeDuration
        o.yaw = atan2(-dx, -dz)
        contact(o, f, true)
        return
      }
      if (o.id === 'slate' && shell?.slot === 'special' && shell.u >= parry.from && shell.u < parry.to && (kind === 'mid' || kind === 'high') && !star) {
        // The strike is wiped aside, and the answer starts at once.
        shell.u = parry.to
        o.modeTime = parry.to * o.modeDuration
        o.yaw = atan2(-dx, -dz)
        if (!flower) mode(f, 'stun', 0.62)
        events.push({ type: 'parry', side: target, target: side, pos: vec(o.pos.x - 0.35 * dir.x, o.pos.y + 1.42, o.pos.z - 0.35 * dir.z) })
        return
      }
      if (kind === 'throw') {
        mode(o, 'grabbed', (0.68 - h.hit) * f.modeDuration)
        o.vel = vec()
        events.push({ type: 'grab', side, target })
        return
      }
    }
    const pos = vec(
      o.pos.x - 0.19 * dir.x,
      o.pos.y + (kind === 'high' ? 1.42 : kind === 'mid' ? 1.1 : kind === 'throw' ? 0.48 : 0.26),
      o.pos.z - 0.19 * dir.z,
    )
    const guard = o.guarding && !slam && !star
    if (guard && kind !== 'quake' && t - m.guard <= 0.13) {
      if (!flower) mode(f, 'stun', 0.47)
      energy(o, 26, events)
      events.push({ type: 'parry', side: target, target: side, pos })
      return
    }
    const block = guard && kind !== 'low' && kind !== 'quake',
      counter = (!!o.attack && o.attack.u < o.attack.hit) || o.charge >= 0
    const special = slot === 'special',
      before = o.hp
    const damage = block
      ? special
        ? 6
        : slot === 'punch'
          ? 0
          : 2
      : Math.round(
          (mov.damage + (star ? 0 : h.power * 5)) *
            (counter ? 1.16 : 1) *
            Math.max(0.52, 1 - f.combo * 0.1) *
            (guard ? 0.55 : 1),
        )
    o.hp = Math.max(0, before - damage)
    if (before > 25 && o.hp <= 25) events.push({ type: 'lowHealth', side: target })
    energy(o, damage * 1.23 + 3, events)
    if (!special) energy(f, block ? 6 : 14, events)
    const pull = special && f.id === 'dusk' && !block && o.hp > 0
    // Integrate the damped velocity toward arm's length without teleporting.
    const force = pull ? -Math.max(0,d-0.88)*8.45 : block ? 1.23 : special || star ? 6 : slot === 'punch' ? 1.29 : 3.21
    o.vel.x = dir.x * force
    o.vel.z = dir.z * force
    if (block && o.hp) {
      events.push({ type: 'block', side, target, slot, pos, dir })
      return
    }
    f.combo++
    mem[side].comboEnd = t + 0.96
    o.combo = 0
    m.chain = 0
    const down = slam || star || (special && !pull) || slot === 'heavy' || f.combo >= 5 || !o.hp
    if (o.charge >= 0) events.push({ type: 'chargeCancel', side: target })
    mode(o, down ? 'down' : 'stun', down ? 0.83 : pull ? 0.68 : slot === 'punch' ? 0.235 : 0.32)
    o.hitDir = dir
    o.hitKind = kind
    o.hitTurn = mov.limb.endsWith('L') ? 1 : -1
    o.hitForce = Math.min(1, damage / 26)
    events.push({
      type: 'hit',
      side,
      target,
      slot,
      move: h.move,
      kind,
      damage,
      pos,
      dir,
      power: o.hitForce,
      star,
      combo: f.combo,
      counter,
      final: !o.hp && !training,
    })
    if (down) {
      o.vel.y = star ? 4 : special ? 3 : 1.3
      o.grounded = false
      events.push({ type: 'down', side: target, pos: { ...o.pos } })
    }
  }
  function snapshot() {
    const { mode, fighters, difficulty, arena, target, roundSeconds } = config
    return {
      rules: [mode, fighters, difficulty, arena, target, roundSeconds, config.seed, demoLeft],
      state, seed, mem, events,
      brains: mode === 'versus' ? [] : [cpu[0].save(b), cpu[1].save(a)],
    }
  }
  function save() { return encode(snapshot()) }
  function restore(text: string, networkStep?: number) {
    let data: ReturnType<typeof snapshot>
    try {
      data = decode(text)
      const current = snapshot()
      if (!data || encode(data.rules) !== encode(current.rules) ||
          !Number.isInteger(data.seed) || data.seed < -2147483648 || data.seed > 4294967295 ||
          !validState(data.state, state, config) || !Array.isArray(data.events) ||
          !sameShape(data.brains, current.brains) || !sameShape(data.mem, [memory(), memory()]) ||
          data.mem.some(m => !['','punch','kick','low','special','jump','dodge'].includes(m.key))) return false
      if (networkStep !== undefined && (config.mode !== 'versus' || data.events.length ||
          Math.round(data.state.time / dt) !== networkStep)) return false
    } catch {
      return false
    }
    // The frame loop and the simulation both hold references to these fighters.
    const { fighters, ...rest } = data.state
    Object.assign(state, rest)
    for (const j of sides) {
      Object.assign(state.fighters[j], { bloom: undefined }, fighters[j])
      mem[j] = data.mem[j]
    }
    seed = data.seed
    events = data.events
    data.brains.forEach((brain, j) => cpu[j].restore(brain, state.fighters[1 - j]))
    return true
  }
  return {
    config,
    state,
    save,
    restore,
    fingerprint: () => fingerprint(save()),
    drain() {
      if (!events.length) return EMPTY
      const out = events
      events = []
      return out
    },
    step(p1, yaw, p2 = blank, yaw2 = yaw) {
      if (state.phase === 'matchEnd') return
      state.time += dt
      state.phaseTime += dt
      if (state.phase === 'intro') {
        if (state.phaseTime >= 2.2 - 1e-9) {
          phase('fight')
          events.push({ type: 'fight' })
        }
        return
      }
      if (state.phase === 'fight') {
        const left = config.mode === 'demo' ? cpu[0](a, b, state.time) : p1,
          right = config.mode === 'versus' ? p2 : cpu[1](b, a, state.time)
        tick(a, b, left, config.mode === 'demo' ? 0 : yaw)
        tick(b, a, right, config.mode === 'versus' ? yaw2 : 0)
        separate(a, b, r)
        if (a.attack && b.attack && rand() < 0.5) {
          contact(b, a)
          contact(a, b)
        } else {
          contact(a, b)
          contact(b, a)
        }
        if (a.bloom) bloom(a, b)
        if (b.bloom) bloom(b, a)
        if (training) {
          for (const f of state.fighters) {
            if (!f.hp || (f.mode === 'free' && state.time > mem[1 - f.side].comboEnd + 2)) f.hp = 100
            if (f.mode === 'free') f.energy = 100
          }
          return
        }
        state.clock = Math.max(0, config.roundSeconds - Math.round(state.phaseTime / dt) * dt)
        if (a.hp && b.hp && state.clock > 0) return
        const winner = (state.winner = a.hp === b.hp ? null : a.hp > b.hp ? 0 : 1)
        if (winner !== null) state.wins[winner]++
        if (winner !== null && (!a.hp || !b.hp))
          events.push({
            type: 'ko',
            winner,
            loser: winner ? 0 : 1,
            perfect: state.fighters[winner].hp === 100,
          })
        else events.push({ type: 'timeUp', winner })
        phase('ko')
        for (const f of state.fighters) {
          f.guarding = f.sprinting = false
          f.charge = -1
          if (f.mode === 'grabbed') mode(f, 'free')
        }
      } else if (state.phase === 'ko') {
        for (const f of state.fighters) {
          f.modeTime += dt
          if (f.attack) f.attack.u = Math.min(1, f.modeTime / f.modeDuration)
          f.vel.x *= 0.935
          f.vel.z *= 0.935
          integrate(f)
        }
        separate(a, b, r)
        if (state.phaseTime >= 1.32) {
          phase('roundEnd')
          events.push({ type: 'roundEnd', winner: state.winner })
          for (const f of state.fighters)
            mode(f, state.winner === null ? 'free' : state.winner === f.side ? 'win' : 'lose')
        }
      } else if (state.phaseTime >= 0.9) {
        const winner = state.winner
        if (winner !== null && state.wins[winner] >= config.target) {
          phase('matchEnd')
          events.push({ type: 'matchEnd', winner })
          return
        }
        state.round++
        state.clock = config.roundSeconds
        state.winner = null
        for (const j of sides) {
          Object.assign(state.fighters[j], fighter(j))
          mem[j] = memory()
        }
        phase('intro')
        intro()
      }
    },
  }
}
