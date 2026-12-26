import * as T from 'three'
import type {
  Director,
  ArenaView,
  FighterView,
  FighterState,
  FilmCue,
  GameEvent,
  MatchState,
  Stage,
  Vec3,
  Side,
  MoveKey,
  MoveSlot,
} from '../contract'
import { gaitStyles } from '../fighters/footwork'
import { FIGHTERS } from '../data'
import { gone } from '../sim/powers'
import { effects } from './effects'
import { recorder } from './replay'
const { PI, sin, cos, max, min, abs, hypot, exp, atan2 } = Math
const clamp = (x: number) => max(0, min(1, x))
function ease(x: number) {
  x = clamp(x)
  return x * x * (3 - 2 * x)
}
const stories: Partial<Record<FighterState['id'], string>> = {
  rime: 'Courier of the frozen pass',
  brass: 'The shrine bell that awoke',
  pollen: 'Keeper of the last seed bank',
  dusk: 'Guide to the moonless roads',
  veil: 'The scout who switched sides',
  flare: 'Every rooftop is his dojo',
  slate: 'One name left on file',
}
/** Real seconds the lens spends circling a fighter who gathers a special. */
const HERO = 1.35
type Mode = 'arena' | 'title' | 'walkout' | 'match' | 'select' | 'replay' | 'victory'
export function createDirector(stage: Stage, deferMatchFrame = false): Director & { dispose(): void } {
  const { camera: cam, fx } = stage,
    vfx = effects(stage),
    tape = recorder(),
    near = cam.near
  const aim = new T.Vector3(),
    point = new T.Vector3(),
    dir = new T.Vector3(),
    mid = new T.Vector3()
  const views: FighterView[] = [],
    cues: FilmCue[] = [],
    empty: FilmCue[] = []
  const attack = {
    slot: 'kick' as MoveSlot,
    u: 0,
    clip: 0 as number | string,
    move: 'kick' as MoveKey,
    travel: 0,
    hit: 0,
    power: 0,
    chain: 0,
    connected: false,
    star: false,
  }
  const actor: FighterState = {
    side: 0,
    id: 'ember',
    pos: new T.Vector3(),
    vel: new T.Vector3(),
    yaw: 0,
    hp: 100,
    stamina: 100,
    energy: 0,
    mode: 'free',
    modeTime: 0,
    modeDuration: 1,
    attack: null,
    guarding: false,
    charge: -1,
    grounded: true,
    hitDir: new T.Vector3(),
    hitKind: 'mid',
    hitTurn: 1,
    hitForce: 0,
    combo: 0,
    sprinting: false,
  }
  let mode: Mode = 'match',
    arena: ArenaView,
    t = 0,
    dt = 0,
    prev = 0,
    done = false,
    caption: Director['caption'] = null,
    disposed = false
  let yaw = 0,
    axis = 0,
    span = 0,
    trauma = 0,
    punch = 0,
    stop = 0,
    slow = 0,
    cut = 0,
    pitch = 0.57,
    orbit = 0.18,
    ko = 0,
    sign = 1,
    flash = 0,
    hitSide = -1,
    focusSide = 0,
    hero = 0,
    gloom = 0,
    quiet = false
  const inset = { left: 0, bottom: 0 }
  let left = 0,
    bottom = 0
  const resetLens = () => {
    if (mode === 'match' || mode === 'walkout' || mode === 'replay' || disposed) left = bottom = 0
    cam.zoom = 1
    cam.updateProjectionMatrix()
    fx.focus = fx.aperture = fx.letterbox = fx.fade = fx.flash = fx.radialBlur = fx.saturation = 0
    cam.near = near
  }
  function start(next: Mode, a: FighterView, b?: FighterView, place?: ArenaView) {
    for (const v of views) {
      v.root.visible = true
      v.setFlash(0)
      v.setVeil(0)
    }
    mode = next
    t = prev = dt = axis = yaw = span = trauma = punch = stop = slow = cut = ko = flash = hero = gloom = 0
    sign = 1
    hitSide = -1
    views[0] = a
    views.length = b ? 2 : 1
    if (b) views[1] = b
    if (place) {
      arena = place
      vfx.surface(place)
    }
    done = false
    caption = null
    cues.length = 0
    vfx.clear()
    resetLens()
  }
  const crossed = (at: number) => prev < at && t >= at
  function cue(at: number, c: FilmCue) {
    if (crossed(at)) cues.push(c)
  }
  // Frame height is measured at the focus plane. Offset is a fraction of screen width.
  function shot(
    o: Vec3,
    y: number,
    angle: number,
    height: number,
    spanY: number,
    fov = 33,
    offset = 0,
    aperture = 0.32,
    clip = 0,
  ) {
    // Crane above the perimeter as separation increases, keeping the pitch continuous.
    if (clip) height += max(0, spanY - 3.6) * 0.91
    const distance = spanY / (2 * Math.tan((fov * PI) / 360)),
      lift = max(-distance * 0.8, min(distance * 0.8, height - y))
    const radius = Math.sqrt(distance * distance - lift * lift)
    const drift = quiet || mode === 'match' ? 0 : 0.0035 * sin(t * 3.2) + 0.002 * sin(t * 7)
    aim.set(o.x, y + drift, o.z)
    if (mode === 'title') offset *= 1 - ease((left + bottom) * 5)
    aim.x -= cos(angle) * offset * spanY * cam.aspect
    aim.z += sin(angle) * offset * spanY * cam.aspect
    cam.position.set(aim.x + sin(angle) * radius, aim.y + lift, aim.z + cos(angle) * radius)
    yaw = angle
    cam.lookAt(aim)
    cam.fov = fov
    // Keep the bottom ray on the floor while culling scenery between the camera and the ring.
    const floorDepth = (cam.position.y * distance) / (lift + (spanY * 0.5 * radius) / distance)
    cam.near = clip ? max(near, min(distance - clip, floorDepth > 0 ? floorDepth * 0.96 : distance)) : near
    // Shift the optical centre without rotating the camera away from the subject.
    cam.zoom = Math.min(1 - bottom, (1 - left) * max(1, cam.aspect / (mode === 'arena' ? 0.4 : 0.94)))
    cam.updateProjectionMatrix()
    if (left || bottom) {
      cam.projectionMatrix.elements[8] = -left
      cam.projectionMatrix.elements[9] = -bottom
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert()
    }
    fx.focus = distance
    fx.aperture = aperture
  }
  function place(v: FighterView, x: number, z: number, angle: number) {
    v.root.position.set(x, 0, z)
    v.root.rotation.set(0, angle, 0)
  }
  function act(v: FighterView, slot: MoveKey | null, u: number, delta: number) {
    actor.id = v.id
    actor.yaw = v.root.rotation.y
    actor.pos = v.root.position
    actor.mode = slot ? 'attack' : 'free'
    actor.attack = slot ? attack : null
    if (slot) {
      const m = FIGHTERS[v.id].moves[slot]
      attack.slot = m.slot
      attack.move = slot
      attack.u = u
      attack.clip = m.clip
      attack.hit = m.hit
    }
    v.update(actor, null, delta)
  }
  /** Veil leaves the picture in the middle of his special. thin: how far the body gives way to the lens anyway. */
  function cloak(v: FighterView, move: MoveKey | null | undefined, u: number, thin = 0) {
    const k = v.id === 'veil' && move === 'special' ? gone(u) : 0
    v.root.visible = k < 1
    v.setVeil(max(k, thin))
  }
  function walk(v: FighterView, s: number, delta: number) {
    const { from, to } = arena.entrance
    dir.subVectors(to, from).normalize()
    v.root.position.copy(from).addScaledVector(dir, s * 1.25)
    v.root.rotation.set(0, atan2(dir.x, dir.z), 0)
    v.perform('walkout', s, delta)
    const interval = gaitStyles[v.id].stride / 2.5,
      step = Math.floor(s / interval)
    if (step > Math.floor((s - delta) / interval)) {
      cues.push('step')
      v.socket(step % 2 ? 'footR' : 'footL', point)
      vfx.dust(point, mode === 'title' && t < 3 ? 23 : 7)
      if (mode === 'title' && t < 3) vfx.petals(point)
    }
  }
  function title(v: FighterView) {
    const big = v.id === 'basalt',
      portrait = cam.aspect < 1,
      o = v.root.position
    const wide = max(big ? 3.16 : 2.86, (big ? 1.62 : 1.26) / cam.aspect)
    fx.letterbox = portrait ? 0.39 : 0.72
    fx.fade = max(1 - ease(t / 0.48), ease((t - 26.2) / 0.8))
    if (t < 15) {
      const s = gaitStyles[v.id].stride / 2.5 - 0.178 + 0.13 * min(t, 2.6) + 0.38 * max(0, t - 2.6)
      walk(v, s, dt * (t < 2.6 ? 0.13 : 0.38))
      const h = v.socket('head', point).y
      cue(2.6, 'cloth')
      cue(6.6, 'breath')
      cue(9.6, 'cloth')
      cue(11.4, 'breath')
      cue(14.2, 'riser')
      if (quiet) shot(o, h * 0.61, PI + 0.24, 0.84, wide, 36)
      else if (t < 2.6) {
        v.socket('footR', point)
        point.z -= 0.06
        shot(point, 0.225, PI + 0.83 + t * 0.16, 0.085, max(0.68, 0.59 / cam.aspect), 31, 0, 0.37)
      } else if (t < 5.7) {
        const u = ease((t - 2.6) / 3.1)
        shot(o, 1.09 + 0.12 * u, 0.18 - 0.43 * u, 1.26 + 0.41 * u, wide - 0.46 * u, 43, 0, 0.19)
      } else if (t < 9.5) {
        const u = ease((t - 5.7) / 3.8)
        shot(
          o,
          h - 0.29 + 0.19 * u,
          PI - 0.21 + 0.29 * u,
          0.57 + 0.22 * u,
          max(1.94 - 0.48 * u, (big ? 1.24 : 0.84) / cam.aspect),
          23,
          0,
          0.46,
        )
      } else if (t < 11.5) {
        v.socket('fistR', point)
        shot(
          point,
          point.y + 0.035,
          PI + (v.id === 'kite' ? 2.34 : 1.13) + 0.23 * (t - 9.5),
          point.y - 0.15,
          max(0.78, 0.51 / cam.aspect),
          28,
          0,
          0.43,
        )
      } else if (t < 13.55) {
        v.socket('head', point)
        shot(
          point,
          h + 0.09,
          PI - 1.35 + 0.24 * (t - 11.5),
          h - 0.084,
          max(big ? 1.04 : 0.87, 0.57 / cam.aspect),
          24,
          -0.065,
          0.38,
        )
      } else shot(o, 1.04, PI + 1.36 + 0.21 * (t - 13.55), 0.61, wide, 36, 0, 0.23)
      if (t >= 2.6) vfx.motif(v, dt * 0.55)
      return t < 2.6 ? 0.25 : 0.55
    }
    place(v, 0, 0, 0.98)
    const moves = FIGHTERS[v.id].moves
    const move = moves.kick
    // Back-time both lead-in strikes so their active frames play at clip speed.
    const heavyAt = 16.7 - Math.min(0.94, moves.heavy.duration)
    const jabAt = heavyAt - moves.punch.duration - 0.08
    let slot: MoveSlot | null = null,
      u = 0,
      rate = 1
    if (quiet && t >= 16.7) {
      if (t < 17.8) {
        slot = 'kick'
        u = (t - 16.7) / 1.1
      }
    } else if (t < heavyAt) {
      if (t >= jabAt) {
        slot = 'punch'
        u = clamp((t - jabAt) / moves.punch.duration)
      }
    } else if (t < 16.7) {
      slot = 'heavy'
      u = (t - heavyAt) / (16.7 - heavyAt)
    } else if (t < 22.4) {
      slot = 'kick'
      const x = clamp((t - 16.7) / 1.1),
        y = clamp((t - 20.9) / 1.5)
      u = move.hit * (1 - (1 - x) ** 2) + 0.008 * clamp((t - 17.8) / 3.1) + (1 - move.hit - 0.008) * y * y
      rate = quiet ? 1 : max(0.022, 1 - x, y)
    }
    act(v, slot, u, dt * rate)
    cue(jabAt + moves.punch.duration * moves.punch.hit, 'whoosh')
    cue(heavyAt + (16.7 - heavyAt) * moves.heavy.hit, 'whoosh')
    cue(17.23, 'whoosh')
    cue(17.8, 'bass')
    cue(21.25, 'cloth')
    cue(23.4, 'breath')
    if (!quiet && crossed(17.8)) vfx.burst(v.socket(move.limb, point), 'warm', true)
    const arc = ease((t - 17.3) / 4.5),
      finish = ease((t - 21.8) / 4.7)
    point.set(0.31 * (1 - finish), 0, 0.18 * (1 - finish))
    shot(
      point,
      1.02,
      quiet ? 0.32 : -1.04 + arc * 1.84 - 0.45 * finish,
      0.58 + 0.48 * sin(arc * PI),
      max(wide, (2.22 - 0.83 * finish) / cam.aspect) + 0.18 - 0.22 * finish,
      portrait ? 49 : 35,
      portrait ? 0 : 0.16 * finish,
      0.26,
    )
    vfx.begin(t, quiet)
    vfx.limb(v, 0, slot, u, -1, false, dt * rate)
    return quiet ? 1 : rate
  }
  function walkout() {
    const side: Side = t < 3.85 ? 0 : 1,
      local = t - side * 3.85,
      v = views[side],
      def = FIGHTERS[v.id]
    const portrait = cam.aspect < 1
    fx.letterbox = (portrait ? 0.38 : 0.73) * (1 - ease((t - 9.2) / 2))
    if (t < 7.7) {
      views[1 - side].root.visible = false
      v.root.visible = true
      const u = local / 3.85
      walk(v, 0.075 + local * 0.602, dt * 0.602)
      shot(
        v.root.position,
        1.04 + ease(u) * 0.31,
        PI + (side ? -1 : 1) * (0.67 - 0.61 * ease(u)),
        0.54 + 0.32 * u,
        max(
          (v.id === 'basalt' ? 3.32 : 2.94) - 1.32 * ease(u),
          (v.id === 'basalt' ? 1.55 : 1.14) / cam.aspect,
        ),
        32,
        portrait ? 0 : side ? -0.128 : 0.128,
        0.31,
      )
      if (local > 0.29 && local < 3.61) {
        if (!caption || caption.side !== side)
          caption = {
            kicker: def.style,
            title: def.name,
            detail: stories[v.id] ?? def.moves.special.name,
            side,
            color: def.color,
          }
      } else caption = null
      cue(side * 3.85 + 0.25, 'bass')
      cue(side * 3.85 + 1, 'cloth')
      cue(side * 3.85 + 2.8, 'breath')
      vfx.motif(v, dt)
      return 0.602
    }
    caption = null
    for (let i = 0; i < 2; i++) {
      const a = views[i]
      a.root.visible = true
      place(a, i ? 2 : -2, 0, i ? -PI / 2 : PI / 2)
      act(a, null, 0, dt)
    }
    cue(7.71, 'impact')
    cue(9.29, 'riser')
    const u = ease((t - 7.7) / 3.5)
    point.set(0, 0, 0)
    shot(
      point,
      1.12,
      0.62 * (1 - u),
      1.92 + max(0, 5.76 / cam.aspect - 3.55) * 0.26 + 1.34 * (1 - u),
      max(3.55, 5.76 / cam.aspect) + 1.65 * (1 - u),
      39,
      0,
      0.19 * (1 - u),
      1.52 + 1.5 * (1 - u),
    )
    done = t >= 11.2
    return 1
  }
  function panorama(v: FighterView) {
    // Where the sight of each place stands (degrees to the right of straight ahead). It rests beside the fighter.
    const sight = { shrine: 12.5, fuji: 0, falls: 4, bluff: 14.5, cinder: 2, relay: 12, spire: 10.5, floe: -7, harvest: 11 }[arena.def.id]
    const angle = 0.17 - (sight * PI) / 180 + (quiet ? 0 : sin(t * 0.124) * 0.4)
    place(v, 0, 0, 0.42)
    act(v, null, 0, dt)
    const height = 1.5 + (quiet ? 0 : 0.3 * sin(0.19 * t))
    point.set(0, 0, 0)
    shot(point, 2.05, angle, height, 6.9, 54, 0, 0)
    vfx.begin(t, quiet)
  }
  const shown: MoveKey[] = ['star', 'spin', 'heavy', 'kick', 'special', 'dash']
  let knockout = false
  function solo(v: FighterView) {
    const win = mode === 'victory'
    place(v, 0, 0, -0.18)
    // On the choice page they show what they can do, one technique after the other.
    const cycle = t % 3.4,
      key = shown[Math.floor(t / 3.4) % shown.length],
      length = FIGHTERS[v.id].moves[key].duration * (key === 'special' ? 1.3 : 1.12),
      part = (cycle - 1.5) / length,
      slot = !win && !quiet && part > 0 && part < 1 ? key : null
    if (win) {
      const l = views[1]
      place(l, -1.84, -2.45, 0.67)
      l.perform(knockout ? 'fallen' : 'defeat', t + 2, dt)
      v.perform('victory', t * .82, dt)
      done = t >= 5.4
      cue(0.52, 'riser')
      cue(1.14, 'bass')
      cue(2.76, 'breath')
      fx.letterbox = 0.6 * (1 - ease((t - 4.6) / 0.8))
    } else act(v, slot, part, dt)
    const u = win ? ease(t / 5.4) : 1
    const widen = win || quiet ? 0 : ease((t - 1.2) / 0.52)
    shot(
      v.root.position,
      win ? 1.2 - 0.19 * ease((t - 4.65) / 0.75) : 1.01,
      (quiet ? 0 : 0.36 * sin(t * 0.48)) - 0.66 * (1 - u),
      0.89 - 0.55 * (1 - u),
      max(v.id === 'basalt' ? 3.15 : 2.86, (1.48 + 0.77 * widen) / cam.aspect) + 0.32 * (1 - u),
      32,
      0,
      0.36,
    )
    vfx.begin(t, quiet)
    cloak(v, slot, part)
    vfx.limb(v, 0, slot, part, -1, slot === 'star', dt)
  }
  function impact(e: GameEvent) {
    vfx.event(e, 'side' in e ? views[e.side] : undefined)
    if (api.reducedMotion) return
    if (e.type === 'hit') {
      const heavy = e.star || e.slot === 'special'
      if (e.target === focusSide) hero = 0
      sign = Math.sign(e.dir.x * cos(yaw) - e.dir.z * sin(yaw)) || 1
      trauma = min(1, 0.32 + e.damage * 0.021)
      // Both bodies hold still at contact, longer for harder blows.
      stop = e.final ? .105 : heavy ? .117 : e.slot === 'heavy' ? 0.125 : min(0.105, 0.038 + e.damage * 0.0036)
      if (heavy || e.slot === 'heavy' || e.final) punch = 1
      else punch = max(punch, e.slot === 'punch' ? 0.18 : 0.45)
      slow = e.final ? 1.64 : heavy ? 0.46 : e.counter ? 0.26 : 0
      flash = e.slot === 'special' ? 0.1 : heavy || e.final ? 0.19 : 0.046
      if (hitSide >= 0) views[hitSide].setFlash(0)
      hitSide = e.target
      views[e.target]?.setFlash(heavy ? 0.42 : 0.24)
    } else if (e.type === 'parry') {
      stop = 0.081
      slow = 0.32
      flash = 0.14
      trauma = 0.53
    } else if (e.type === 'specialStart') {
      pitch = e.id === 'veil' ? 0.68 : e.id === 'flare' ? 0.98 : e.id === 'slate' ? 0.41 : e.id === 'dusk' ? 0.72 : e.id === 'pollen' ? -0.91 : e.id === 'brass' ? 0.89 : e.id === 'rime' ? 0.16 : 0.57
      orbit = e.id === 'veil' ? -0.33 : e.id === 'flare' ? 0.27 : e.id === 'slate' ? -0.17 : e.id === 'dusk' ? -0.41 : e.id === 'pollen' ? 0.09 : e.id === 'brass' ? -0.23 : e.id === 'rime' ? 0.42 : 0.18
      // The circle starts and ends on the fight camera, so the lens never jumps.
      if (hero > 0) return
      focusSide = e.side
      hero = HERO
      cut = 0
    } else if (e.type === 'ko') {
      ko = 1.84
      hero = 0
      trauma = 1
      slow = 1.67
    } else if (e.type === 'block') {
      trauma = .28
      stop = .05
    } else if (e.type === 'quake') trauma = .84
  }
  function fight(m: MatchState) {
    const a = m.fighters[0],
      b = m.fighters[1],
      dx = b.pos.x - a.pos.x,
      dz = b.pos.z - a.pos.z
    // The fight axis is an unoriented line. Wrap modulo pi to preserve screen sides on a cross-up.
    const error = atan2(-dz, dx) - axis,
      diff = 0.5 * atan2(sin(2 * error), cos(2 * error))
    axis += Math.sign(diff) * min(dt * 1.93, max(0, abs(diff) - 0.13) * (1 - exp(-dt * 4.9)))
    const k = span ? 1 - exp(-dt * 12) : 1
    point
      .addVectors(a.pos, b.pos)
      .multiplyScalar(0.5)
      .addScaledVector(a.vel, 0.031)
      .addScaledVector(b.vel, 0.031)
    const jump = max(a.pos.y, b.pos.y)
    point.y = 1.12 + jump * 0.48
    mid.lerp(point, k)
    const swing = quiet ? 0 : 0.48 * sin((PI * ko) / 1.84) * sign
    const push = quiet ? 0 : sin((PI * cut) / 0.62)
    const angle = axis + swing + orbit * push * (focusSide ? 1 : -1)
    const dist = hypot(dx, dz),
      depth = abs(dx * sin(angle) + dz * cos(angle)) * 0.5
    const tight = min(a.hp, b.hp) < 22 || max(a.combo, b.combo) > 1
    const fov = 39 + min(8, max(0, dist - 4) * 1.35)
    const target =
      max(2.92 + jump * 1.32 - (tight ? 0.14 : 0) - 0.34 * push, (dist + 1.62) / cam.aspect) + depth * 0.82
    span = max(target * 0.96, span + (target - span) * (target > span ? 0.62 : k * 0.58))
    if (k === 1) span = target
    const height = 1.62 + max(0, span - 2.92) * 0.34 - pitch * push - 0.4 * abs(swing)
    const gather = hero > 0 ? 1 - hero / HERO : 1
    const near = ease(gather / 0.2) * (1 - ease((gather - 0.78) / 0.22))
    let thin = 0
    if (near > 0) {
      // Full circle round the caster while the clock crawls.
      const caster = views[focusSide].root.position,
        other = views[1 - focusSide].root.position
      const turn = angle + 2 * PI * ease(gather) * (focusSide ? -1 : 1)
      const size = views[focusSide].id === 'basalt' ? 3 : 2.72
      point.copy(mid).lerp(caster, near)
      const eye = mid.y + (1.1 + caster.y - mid.y) * near
      shot(
        point,
        eye,
        turn,
        height + (eye + 0.12 + 0.62 * sin(PI * gather) - height) * near,
        span + (max(size, 1.9 / cam.aspect) - span) * near,
        fov + (36 - fov) * near,
        0,
        0.3 * near,
        (depth + 1.55) * (1 - near) + 1.45 * near,
      )
      // Movement stays relative to the fight camera, not to the spin.
      yaw = angle
      const rx = other.x - caster.x,
        rz = other.z - caster.z
      const front = (sin(turn) * rx + cos(turn) * rz) / (hypot(rx, rz) || 1)
      thin = near * 0.92 * ease((front - 0.15) / 0.45)
    } else {
      const zoom = quiet ? 0 : 0.075 * punch * punch
      shot(mid, mid.y, angle, height, span * (1 - zoom), fov, 0, 0.22 * push, depth + 1.55)
    }
    for (let i = 0; i < 2; i++) cloak(views[i], m.fighters[i].attack?.move, m.fighters[i].attack?.u ?? 0, i === focusSide ? 0 : thin)
    vfx.begin(t, quiet)
    const flow =
      hero > 0 && !quiet
        ? stop > 0 ? 0 : 0.17 + 0.5 * ease((gather - 0.8) / 0.2)
        : quiet ? 1 : stop > 0 ? 0 : slow > 0 ? 0.21 + 0.79 * (1 - ease(slow / 0.34)) : 1
    for (let i = 0; i < 2; i++) {
      const s = m.fighters[i],
        a = s.attack
      if (s.bloom) vfx.flower(s.bloom)
      vfx.limb(views[i], i, a?.move ?? null, a?.u ?? 0, s.charge, !!a?.star, dt * flow, a?.connected, views[1 - i])
      if (s.grounded && hypot(s.vel.x, s.vel.z) > 3 && Math.random() < dt * 31) vfx.dust(s.pos, 2)
    }
    const cast = m.fighters[focusSide].attack
    const lit = cast?.slot === 'special' && !quiet ? 1 - ease((cast.u - cast.hit) / 0.16) : 0
    gloom += (lit - gloom) * (1 - exp(-dt * (lit > gloom ? 9 : 6)))
    vfx.hush(views[focusSide].root.position, gloom, views[focusSide].id)
    return flow
  }
  function replayEvent(e: GameEvent) {
    vfx.event(e, 'side' in e ? views[e.side] : undefined)
    if (e.type === 'hit') cues.push('impact')
    if (e.type === 'whoosh') cues.push('whoosh')
  }
  function replay() {
    if (!tape.ready) {
      done = true
      return 1
    }
    // Take the first strides at 0.85x, decelerate into contact, then hold the recorded pose.
    const approach = clamp(t / 1.45)
    const time = t < 1.45
      ? tape.lead * (approach * (1.55 - .55 * approach) - 1)
      : max(0, t - (quiet ? 1.45 : 1.53)) * .46
    const freeze = quiet ? 0 : ease((t - 1.14) / .31) * (1 - ease((t - 1.53) / .42))
    fx.saturation = -0.49 * freeze
    cue(1.45, 'bass')
    const actors = tape.sample(time, views, replayEvent)
    const a = views[0].root.position,
      b = views[1].root.position
    mid.addVectors(a, b).multiplyScalar(0.5)
    const angle = atan2(a.z - b.z, b.x - a.x)
    const sweep = quiet
      ? 0
      : t < 0.94
        ? -0.53 + 0.21 * t
        : t < 2.96
          ? 0.06 + 0.19 * (t - 0.94) + 0.31 * ease((t - 1.45) / 0.95)
          : -0.44 + 0.16 * (t - 2.96)
    const dist = a.distanceTo(b)
    shot(
      mid,
      1 + mid.y + 0.16 * freeze,
      angle + sweep,
      t < 2.96 || quiet ? 0.29 + 0.29 * freeze : 2.26,
      max((t < 2.96 || quiet ? 2.77 : 3.08) - 0.69 * freeze, (dist + 1.38 - 0.55 * freeze) / cam.aspect) +
        abs(sin(sweep)) * dist * 0.34,
      35,
      0,
      0.27,
      1.4 + dist * 0.5,
    )
    fx.letterbox = 0.65
    done = time >= .98
    const flow = t < 1.45 ? tape.lead * (1.55 - 1.1 * approach) / 1.45 : time === 0 ? 0 : .46
    vfx.begin(t, quiet)
    for (let i = 0; i < 2; i++) {
      const r = actors[i]
      if (r.bloom.age >= 0) vfx.flower(r.bloom)
      cloak(views[i], r.move, r.u)
      vfx.limb(views[i], i, r.move, r.u, r.charge, r.star, dt * flow, r.connected, views[1 - i])
    }
    return flow
  }
  const api: Director & { dispose(): void } = {
    inset,
    startArena(v, p) {
      start('arena', v, undefined, p)
    },
    shakeScale: 1,
    reducedMotion: false,
    startTitle(a, p) {
      start('title', a, undefined, p)
    },
    startSelect(a) {
      start('select', a)
    },
    startMatch(a, b, p) {
      start('match', a, b, p)
      tape.reset(a, b)
    },
    startWalkout(a, b, p) {
      start('walkout', a, b, p)
    },
    startReplay() {
      start('replay', views[0], views[1])
    },
    startVictory(a, b, koFinish = false) {
      knockout = koFinish
      start('victory', a, b)
    },
    event(e) {
      if (mode !== 'match' || disposed) return
      if (e.type === 'roundIntro') {
        span = axis = ko = slow = stop = cut = punch = trauma = flash = hero = 0
        for (const v of views) v.setVeil(0)
        vfx.clear()
      }
      tape.push(e)
      impact(e)
    },
    get cameraYaw() {
      return yaw
    },
    get done() {
      return done
    },
    get caption() {
      return caption
    },
    drainCues() {
      return cues.length ? cues.splice(0) : empty
    },
    skip() {
      done = true
      caption = null
      cues.length = 0
      vfx.clear()
      resetLens()
      for (const v of views) v.root.visible = true
      if (mode === 'victory') t = 5.4
    },
    update(raw, m) {
      if (done && mode !== 'victory' && mode !== 'replay') return 1
      if (disposed || !views.length || (mode === 'match' && !m)) return 1
      quiet = api.reducedMotion
      for (const v of views) v.root.userData.reducedMotion = quiet
      if (arena) arena.group.userData.reducedMotion = quiet
      dt = raw
      prev = t
      t += dt
      if (mode === 'title' && t >= 27) {
        t %= 27
        prev = 0
        vfx.clear()
      }
      const panel = mode === 'title' || mode === 'arena' || mode === 'select' || mode === 'victory'
      if (panel) {
        const k = 1 - exp(-raw * 10)
        left += (min(0.86, clamp(inset.left)) - left) * k
        bottom += (min(0.86, clamp(inset.bottom)) - bottom) * k
        if (left < 0.0001) left = 0
        if (bottom < 0.0001) bottom = 0
      }
      let scale = 1
      if (mode === 'title') scale = title(views[0])
      else if (mode === 'walkout') scale = walkout()
      else if (mode === 'match') scale = fight(m!)
      else if (mode === 'replay') scale = replay()
      else if (mode === 'arena') panorama(views[0])
      else solo(views[0])
      if (panel && (inset.left || inset.bottom || left + bottom > 0.01)) fx.letterbox = 0
      // With the sun behind them, faces get a reflector. It only reaches the fighters: places carry their own light.
      let shade = 0
      if (arena && (panel || mode === 'walkout')) {
        const [x, , z] = (arena.group.userData.light as { sun: number[] }).sun
        shade = max(0, -(sin(yaw) * x + cos(yaw) * z) / Math.hypot(x, z)) * (mode === 'walkout' ? 1 - ease((t - 7.7) / 3.5) : 1)
      }
      stage.scene.environmentIntensity = 1 + 0.8 * shade
      if ((mode === 'title' && t < 15) || mode === 'walkout') vfx.begin(t, quiet)
      if (mode === 'match') {
        const strength = quiet ? 0 : api.shakeScale * trauma * trauma
        cam.position.x += strength * 0.093 * cos(yaw) * sign * sin(t * 91)
        cam.position.z -= strength * 0.093 * sin(yaw) * sign * sin(t * 91)
        cam.position.y += strength * 0.054 * sin(t * 131)
        fx.flash = quiet ? 0 : flash
        fx.radialBlur = quiet ? 0 : trauma * trauma * (0.02 + 0.13 * punch)
        fx.saturation = quiet ? 0 : -0.28 * trauma
        flash = max(0, flash - dt * 1.85)
        trauma = max(0, trauma - dt * 3.44)
        if (!stop) punch = max(0, punch - dt * 3.6)
        stop = max(0, stop - dt)
        slow = max(0, slow - dt)
        ko = max(0, ko - dt)
        cut = max(0, cut - dt)
        if (hero > 0 && (hero = max(0, hero - dt)) === 0) cut = 0.62
        if (hitSide >= 0) {
          views[hitSide].setFlash(quiet ? 0 : flash * 3)
          if (!flash) hitSide = -1
        }
      }
      if (mode === 'match') {
        if (!deferMatchFrame) api.present(m!, scale)
        return scale
      }
      for (let i = 0; i < views.length; i++) vfx.shadow(views[i])
      vfx.end(dt * (mode === 'replay' && scale === 0 ? 0.045 : max(0.13, scale)))
      return scale
    },
    present(m, scale) {
      tape.record(m, views)
      for (let i = 0; i < views.length; i++) vfx.shadow(views[i])
      vfx.end(dt * max(.13, scale))
    },
    dispose() {
      if (disposed) return
      disposed = true
      vfx.dispose()
      resetLens()
    },
  }
  return api
}
