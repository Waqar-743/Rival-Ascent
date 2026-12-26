import { length } from './math'
import type { FighterState as Fighter, Intent, Difficulty } from '../contract'
import { FIGHTERS } from '../data'
export function neutral(): Intent {
  return {
    x: 0,
    y: 0,
    punch: false,
    low: false,
    special: false,
    dodge: false,
    jump: false,
    sprint: false,
    guard: false,
    kickHeld: false,
    kickReleased: false,
  }
}

export function brain(level: Difficulty, random: () => number) {
  const i = neutral()
  let think = 0,
    ready = 0,
    orbit = 1,
    release = 0,
    seen: Fighter['attack'] = null,
    last = '',
    repeat = 0,
    retreat = 0
  function save(opponent: Fighter) {
    // Only equality with the opponent's current attack affects future thoughts.
    return { i, think, ready, orbit, release, seen: !!seen && seen === opponent.attack, last, repeat, retreat }
  }
  function restore(saved: ReturnType<typeof save>, opponent: Fighter) {
    Object.assign(i, saved.i)
    ;({ think, ready, orbit, release, last, repeat, retreat } = saved)
    seen = saved.seen ? opponent.attack : null
  }
  return Object.assign(decide, { save, restore })
  function decide(f: Fighter, b: Fighter, t: number) {
    i.punch = i.low = i.special = i.kickReleased = i.dodge = i.jump = false
    if (i.kickHeld) {
      if (t >= release || f.mode !== 'free') {
        i.kickHeld = false
        i.kickReleased = f.mode === 'free'
      }
      return i
    }
    if (t < think) return i
    const delay = [0.43, 0.31, 0.23, 0.16, 0.085][level] * (0.8 + 0.4 * random())
    think = t + delay
    i.x = i.y = 0
    i.guard = i.sprint = false
    if (f.mode !== 'free') {
      if (f.attack?.slot === 'punch' && f.attack.connected && random() < level * 0.13) i.punch = true
      if (f.attack?.move === 'kick' && f.attack.connected && random() < 0.06 + level * 0.08) i.kickReleased = true
      return i
    }
    const x = b.pos.x - f.pos.x,
      z = b.pos.z - f.pos.z,
      d = length(x, z) || 1
    const id = f.id,
      m = FIGHTERS[id].moves,
      a = b.attack
    if (random() < 0.18) orbit = -orbit
    let radial = 1,
      lateral = 0.23 * orbit
    if (b.bloom && level > 0 && length(f.pos.x-b.bloom.x, f.pos.z-b.bloom.z) < 1.15 && random() < 0.2*level) {
      i.x = orbit*z/d
      i.y = orbit*x/d
      if (b.bloom.age > 0.31) i.dodge = f.stamina >= 24
      return i
    }
    if (b.id === 'brass' && a?.slot === 'special' && a.u < a.hit && level >= 2) {
      if (d < m.low.range && (m.low.kind === 'low' || m.low.kind === 'throw')) i.low = true
      return i
    }
    const incomingKind = a && FIGHTERS[b.id].moves[a.move].kind
    if (id === 'brass' && f.energy === 100 && a && a.u < a.hit && !a.star && d < 2 &&
        (incomingKind === 'mid' || incomingKind === 'high') && random() < 0.13 + level * 0.1) {
      i.special = true
      return i
    }
    // A strike on its way is the best moment for the open hand.
    if (id === 'slate' && f.energy === 100 && a && a.u < a.hit && !a.star && a.slot !== 'special' && d < 2 &&
        (incomingKind === 'mid' || incomingKind === 'high') && random() < 0.08 + level * 0.07) {
      i.special = true
      return i
    }
    if (id === 'veil' && f.energy === 100 && d > 1.3 && d < 4.4 && (b.guarding || b.charge > 0.2 || b.mode === 'free') && random() < 0.05 + level * 0.04) {
      i.special = true
      ready = t + 1.2
      return i
    }
    if (id === 'flare' && f.energy === 100 && d > 1.3 && d < 2.35 && b.grounded && b.mode === 'free' && !b.guarding && random() < 0.05 + level * 0.04) {
      i.special = true
      return i
    }
    if (id === 'dusk' && f.energy === 100 && d > 1.75 && d < 3.56 && b.grounded && b.mode === 'free' && !b.guarding) {
      i.special = true
      ready = t + .93
      return i
    }
    const incoming = a?.slot === 'special' && b.id === 'rime'
    if (incoming && a !== seen && d < 5.4 && b.modeTime > delay && random() < 0.14 + level * 0.14) {
      seen = a
      if (level >= 2 && f.stamina >= 24 && random() < 0.48) {
        i.dodge = true
        i.x = z * orbit / d
        i.y = x * orbit / d
      } else {
        i.guard = true
        think = t + Math.max(0.1, (a.hit - a.u + d / 8.5) * b.modeDuration)
      }
      return i
    }
    if (a && a !== seen && b.modeTime > delay * 0.65 && a.u < a.hit && d < (b.id === 'dusk' && a.slot === 'special' ? 3.85 : 2.2)) {
      seen = a
      repeat = a.slot === last ? repeat + 1 : 0
      last = a.slot
      if (
        random() <
        [0.04, 0.22, 0.45, 0.64, 0.82][level] + Math.min(0.16, repeat * 0.06) + (id === 'tide' ? 0.09 : 0)
      ) {
        const kind = FIGHTERS[b.id].moves[a.move].kind
        if (a.star || kind === 'throw' || kind === 'low') {
          i.dodge = true
          i.x = (z / d) * orbit
          i.y = (x / d) * orbit
        } else if (kind === 'quake') i.jump = true
        else {
          i.guard = true
          think = t + (a.hit - a.u) * b.modeDuration + 0.04
        }
        ready = Math.min(ready, think)
        return i
      }
    }
    if (!f.grounded) {
      i.x = x / d
      i.y = -z / d
      if (d < 1.75 && random() < 0.4 + level * 0.14) i.punch = true
      return i
    }
    if (f.sprinting && d < 2.3 && t >= ready && random() < 0.3 + level * 0.1) {
      i.punch = true
      ready = t + [3.4, 2.7, 2.2, 1.6, 1.1][level]
      return i
    }
    if (d > 1.55 && d < 2.5 && t >= ready && b.mode === 'free' && random() < 0.025 + level * 0.02) {
      i.jump = true
      i.x = x / d
      i.y = -z / d
      think = t + 0.16
      ready = t + [3.2, 2.6, 2.1, 1.5, 1][level]
      return i
    }
    if (id === 'pollen' && f.energy === 100 && d < 1.95 && (b.mode === 'down' || b.guarding)) {
      i.special = true
      return i
    }
    if (id === 'rime' && f.energy === 100 && d > 1.8 && d < 4.7 && b.mode === 'free' && !b.guarding) {
      i.special = true
      return i
    }
    const greedy = b.charge > 0.35 && random() < level * 0.22
    const reach = id === 'nova' ? 1.65 : id === 'basalt' ? 1.24 : 1.43
    if ((t >= ready || greedy) && d < reach + 0.12 && b.mode !== 'down' && b.mode !== 'rising') {
      ready =
        t +
        [3.8, 3.05, 2.48, 1.72, 1.12][level] +
        random() * 0.62 -
        (id === 'basalt' ? 0.19 : id === 'ember' ? 0.29 : 0)
      const roll = random()
      if (id !== 'brass' && f.energy === 100 && random() < 0.18 + 0.14 * level) i.special = true
      else if (d < m.punch.range + 0.19 && (greedy || roll < (id === 'ember' ? 0.62 : 0.36))) i.punch = true
      else if (d < m.low.range + 0.26 && (roll < 0.54 || (id === 'basalt' && b.guarding))) i.low = true
      else if (!greedy && random() < 0.19) {
        i.kickHeld = true
        release = t + (random() < 0.15 * level ? 0.64 + random() * 0.07 : 0.32 + random() * 0.65)
      } else i.kickReleased = true
      if (id === 'kite') retreat = t + 1.22
      return i
    }
    if (d > 2.6) i.sprint = id !== 'basalt' && random() < 0.48
    if (d < reach + 0.35 && !greedy) {
      radial = t < retreat || (id === 'tide' && random() < 0.48) ? -0.8 : d < reach - 0.16 ? -0.28 : 0.24
      lateral = orbit * (id === 'nova' ? 0.89 : 0.56)
      if (random() < 0.06 + level * 0.053) i.guard = true
    }
    const scale = Math.max(1, length(radial, lateral)) * d
    i.x = (x * radial + z * lateral) / scale
    i.y = (x * lateral - z * radial) / scale
    return i
  }
}
