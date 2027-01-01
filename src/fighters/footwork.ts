import type { FighterId } from '../contract'
import { clamp, ease, mix } from './rig'

const { abs, atan2, cos, exp, hypot, PI, sin } = Math
const wrap = (a: number) => atan2(sin(a), cos(a))

// Distances in metres. Cycle length, track half-width, knee pickup, compression,
// weight transfer, torso lead, shoulder swing, idle Hz and running steps/min.
function style(stride: number, track: number, lift: number, bob: number, sway: number, lean: number, swing: number, beat: number, cadence: number) {
  return { stride, track, lift, bob, sway, lean, swing, beat, cadence }
}
export const gaitStyles = {
  ember:  style(1.26, .146, .153, .045, .054, .085, .17, 1.76, 178),
  basalt: style(1.48, .247, .218, .052, .084, .141, .21, .81, 168),
  nova:   style(1.29, .118, .213, .053, .036, .052, .14, 1.49, 182),
  kite:   style(1.34, .104, .238, .033, .041, .028, .12, 1.08, 191),
  brass:  style(1.08, .228, .161, .038, .093, .105, .23, .93, 174),
  veil:   style(1.42, .163, .131, .019, .042, .253, .09, .72, 186),
  tide:   style(1.39, .158, .172, .037, .078, .107, .24, 1.23, 185),
  pollen: style(1.32, .189, .197, .043, .099, .042, .31, 1.16, 184),
  rime:   style(1.28, .113, .179, .029, .039, .034, .16, 1.34, 180),
  dusk:   style(1.47, .143, .164, .024, .063, .114, .18, .87, 176),
  flare:  style(1.22, .128, .187, .042, .048, .103, .20, 1.61, 188),
  slate:  style(1.38, .126, .142, .023, .032, .007, .11, .76, 179),
} satisfies Record<FighterId, ReturnType<typeof style>>

class Foot {
  // Absolute contact including heading. While airborne this is the current
  // interpolated position, so a reversal can redirect the unfinished step.
  x = 0
  z = 0
  yaw = 0
  progress = 1
  peak = 0
  pitch = 0
  lift = 0
  localX = 0
  localZ = 0
  angle = 0
  constructor(readonly sign: number) {}
}

export class Footwork {
  readonly feet = [new Foot(-1), new Foot(1)]
  readonly style
  active = false
  weight = 0
  run = 0
  side = 0
  forward = 0
  transfer = 0
  twist = 0
  elbow = 0
  wrist = 0
  bounce = 0
  turn = 0
  private previousYaw = 0
  private next = 0
  private idle = 0
  private tap = 0
  private stepping = false
  private remaining = 0

  constructor(readonly id: FighterId, readonly width: number, readonly depth: number) {
    this.style = gaitStyles[id]
  }

  // The entrance can be sought to any time, including slow motion. The left
  // heel strikes at phase zero, the right at half a cycle, in sync with dust.
  entrance(time: number) {
    this.active = false
    this.turn = 0
    const { stride, lift, track } = this.style
    const phase = time * 1.25 / stride
    this.transfer = -sin(2 * PI * phase)
    this.twist = cos(2 * PI * phase)
    // The film can seek backwards. Evaluate both delayed beats analytically.
    const lag = this.armLag * 2 * PI * 1.25 / stride
    this.elbow = cos(2 * PI * phase - lag)
    this.wrist = cos(2 * PI * phase - 2 * lag)
    this.bounce = -cos(4 * PI * phase)
    for (const foot of this.feet) {
      const s = foot.sign
      const t = (phase + (s > 0 ? .5 : 0)) % 1
      const f = clamp((t - .54) / .46)
      const arc = sin(PI * f)
      foot.localX = s * (track + .024 * arc)
      foot.localZ = stride * (.27 - t + ease(f))
      foot.angle = s * (.09 + .105 * arc)
      foot.lift = lift * arc * (.96 + .22 * cos(PI * f))
      foot.pitch = arc * (.17 + .32 * cos(PI * f))
    }
  }

  // The heavier, slower guards follow through longer than the quick boxers.
  private get armLag() { return .015 + .042 * this.style.swing + .009 / this.style.beat }

  update(dt: number, x: number, z: number, yaw: number, speed: number, dx: number, dz: number, sprint: boolean, guard: boolean, quiet: boolean) {
    const { feet, width, depth, style } = this
    const c = cos(yaw), sn = sin(yaw)
    if (!this.active || hypot(feet[0].x - x, feet[0].z - z) > 1.5) {
      this.previousYaw = yaw
      this.bounce = -1
      this.transfer = 0
      this.elbow = this.wrist = 0
      this.weight = this.run = this.twist = this.side = this.forward = this.turn = this.idle = 0
      this.stepping = false
      this.active = true
      for (const foot of feet) {
        foot.x = x + foot.sign * (width * c + depth * sn)
        foot.z = z + foot.sign * (depth * c - width * sn)
        foot.yaw = yaw + foot.sign * .21
        foot.progress = 1
      }
    }
    const spin = wrap(yaw - this.previousYaw)
    this.previousYaw = yaw
    const pivot = ease(abs(spin), dt * 2 + .0001, dt * 8 + .0002)
    this.turn = mix(this.turn, pivot * Math.sign(spin), 1 - exp(-dt * 20))
    const moving = speed > .065
    const k = 1 - exp(-dt * (moving ? 26 : 13))
    this.weight = mix(this.weight, moving ? 1 : 0, k)
    this.side = mix(this.side, moving ? dx : 0, k)
    this.forward = mix(this.forward, moving ? dz : 0, k)
    this.run = mix(this.run, sprint ? ease(speed, 1.6, 3) : 0, 1 - exp(-dt * 15))

    const lateral = abs(dx)
    const back = Math.max(0, -dz)
    const stride = Math.min(1.32, style.stride) * (1 - .32 * lateral - .13 * back)
    const walk = clamp(stride / (2 * speed || 1), .165, guard ? .36 : .34)
    const running = this.run * ease(dz, .45, .94)
    const interval = mix(mix(walk, 60 / style.cadence, running), .088, pivot)
    const walking = moving || pivot > .1
    this.idle = walking ? 0 : this.idle + dt
    const tap = !quiet && this.idle > 2.3 / style.beat + .68
    let worst = 0, catchUp = 0
    for (let i = 0; i < 2 && !this.stepping; i++) {
      const f = feet[i], s = f.sign
      const d = hypot(f.x - x - s * (width * c + depth * sn), f.z - z - s * (depth * c - width * sn))
      const error = Math.max(d, .32 * abs(wrap(f.yaw - yaw - s * .21)))
      if (error > worst) {
        worst = error
        catchUp = i
      }
    }
    // On the first input free the trailing leg. When sidestepping, open
    // the outside foot first, then bring the other foot underneath.
    const ready = feet[0].progress === 1 && feet[1].progress === 1
    if (!this.stepping && ready && (walking || worst > .085 || tap)) {
      this.next = walking && moving
        ? (lateral > .72 ? Number(dx > 0) : Number(dz < 0))
        : tap ? this.tap : catchUp
      this.remaining = 0
      this.stepping = true
    }
    const support = feet[this.next]
    const behind = (x - support.x) * (dx * c + dz * sn) + (z - support.z) * (dz * c - dx * sn)
    // Shorten the last part of a step before running out of support,
    // especially on the first outward shuffle from a wide stance.
    const reach = hypot(support.x - x, support.z - z)
    const urgent = walking && this.stepping && support.progress === 1 && behind > .1
      ? Math.max(ease(behind, .22, .39), ease(reach, .33, .49)) : 0
    const step = dt / (walking ? interval : .19) * (1 + urgent * .65 * (1 - this.run) * (1 - ease(dz, .72, .95)))
    // Keep contact travel within leg reach. At higher speeds the extra
    // stride comes from more time in flight, not reaching out farther.
    const flight = running * clamp(1 - .72 / (speed * interval || 1), .26, .58)
    if (urgent === 1 && this.run > .5 && behind > .44) this.remaining = 0
    // Preserve fractional contact times across frame boundaries.
    const release = this.stepping && support.progress === 1 && this.remaining < step
    const residual = clamp(step - this.remaining, 0, step)
    if (release) {
      const f = support
      f.progress = 0
      f.peak = walking
        ? mix(style.lift * (guard ? .57 : 1) * (1 - .15 * lateral - .19 * back), .334, this.run) * (1 - .47 * pivot)
        : tap ? .042 : clamp(worst * .35, .055, .135)
      if (tap) {
        this.tap = 1 - this.tap
        this.idle = 0
      }
      this.next = 1 - this.next
      this.remaining = 1 + step - residual
    }
    if (this.stepping) this.remaining -= step
    const lead = speed * interval * (.5 - .5 * flight)
    let transfer = 0, bounce = 0, twist = 0
    for (const foot of feet) {
      const s = foot.sign
      const old = foot.progress
      const advance = release && foot === support ? residual : step
      const phase = old + advance / (1 + flight)
      // Settle the last few millimetres on contact, even at a fractional tick.
      const f = foot.progress = phase > 1 - (.0026 + .002 * this.run) / (foot.peak || 1) ? 1 : phase
      const curve = f === 1 ? 0 : sin(PI * f)
      const arc = curve * (1 - .52 * this.run * (1 - curve))
      if (old < 1) {
        // Warp only the remaining swing. The target predicts the pelvis at
        // mid-support. Blend the remaining distance, never a planted ankle.
        const travel = moving ? lead + speed * interval * (1 - phase) * (1 + flight) : 0
        const diagonal = Math.max(0, 2 * dx * dz)
        const track = moving ? style.track + lateral * .042 + .034 * diagonal + (guard ? .037 : 0) : width
        const stagger = moving ? .158 * lateral - .185 * diagonal + (guard ? .105 - .068 * lateral : 0) : depth
        const anticipation = .48 * this.turn * pivot
        const tx = s * (track * cos(anticipation) + stagger * sin(anticipation)) + dx * travel
        const tz = s * (stagger * cos(anticipation) - track * sin(anticipation)) + dz * travel
        const follow = clamp((ease(f) - ease(old)) / Math.max(.000001, 1 - ease(old)))
        const ax = x + c * tx + sn * tz - foot.x, az = z + c * tz - sn * tx - foot.z
        // Keep a late reversal from dragging a foot that's already landing.
        const limit = dt * (4 + speed * 2.7) * ease(old, .995, .74)
        const gain = Math.min(follow, limit / (hypot(ax, az) || 1))
        foot.x += gain * ax
        foot.z += gain * az
        const heading = yaw + anticipation + (moving ? dx * .36 + s * .105 : s * .21)
        foot.yaw += wrap(heading - foot.yaw) * follow
      }
      const pickup = foot.peak * arc
      foot.lift = pickup * (1 + (this.id === 'basalt' ? -.19 : .18) * cos(PI * f))
      foot.pitch = pickup * (1.3 + 1.78 * cos(PI * f)) * this.forward
      foot.angle = wrap(foot.yaw - yaw)
      foot.localX = (foot.x - x) * c - (foot.z - z) * sn + s * pickup * .17
      foot.localZ = (foot.x - x) * sn + (foot.z - z) * c - pickup * .34 * this.forward
      transfer -= s * arc
      bounce += arc * arc
      twist += s * (foot.localZ - depth * s * (1 - this.weight)) * -1.65
    }
    this.transfer = mix(this.transfer, transfer, 1 - exp(-dt * 47))
    // Walk tallest over the support leg. A runner rises into flight.
    const rise = mix(2 * bounce - 1, cos(2 * PI * (this.remaining + .13)), this.run)
    this.bounce = mix(this.bounce, rise, 1 - exp(-dt * 39))
    this.twist = mix(this.twist, clamp(twist, -1, 1), 1 - exp(-dt * 32))
    // Two cascaded lags. Include the sample interval so the delay in seconds
    // stays the same at 30 and 60 Hz. Only free movement uses these signals.
    const follow = dt / (this.armLag + dt)
    this.elbow = mix(this.elbow, this.twist, follow)
    this.wrist = mix(this.wrist, this.elbow, follow)
    if (!walking) this.stepping = false
  }
}
