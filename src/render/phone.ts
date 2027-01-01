import type { meter } from './meter'
import type { Lite } from './tier'

type Cost = Pick<typeof meter, 'fps' | 'jsMs' | 'drawMs'>

/** Compare submission and script with the whole picture interval. A gap
 * outside JS can be GPU pressure. Long scripts or many expensive draw
 * calls alone are poor evidence for throwing away pixels. */
export function fillLimited(cost: Cost) {
  const gap = 1000 / cost.fps
  return cost.fps > 0 && cost.jsMs < gap * .72 && cost.drawMs < gap * .45
}

/** Called on every display refresh, independently of simulation time. */
export class PhonePace {
  limited: boolean
  private phase = 0
  private seconds = 0
  private refreshes = 0
  private misses = 0
  private healthy = 0
  private failures = 0
  private overloaded = 0
  private uneven = 0
  private change = 0
  private ceiling: number

  constructor(private lite: Lite, previouslyLimited = false, private auto = true) {
    this.limited = lite === 2 || previouslyLimited
    this.ceiling = lite === 2 ? 1 : lite === 1 ? 2 : 6
  }

  draw(dt: number) {
    this.seconds += dt
    this.refreshes++
    if (dt > .0178) this.misses++
    if (!this.limited) return true
    // Carry fractional refreshes, but never repay a stall with a burst.
    // 3 ms of timestamp jitter is less than half a refresh even at 120 Hz.
    this.phase += Math.min(dt, 1 / 30)
    if (this.phase < 1 / 30 - .003) return false
    this.phase -= 1 / 30
    return true
  }

  /** Once per published meter sample. Don't interpret loading screens,
   * one isolated stall, or intentional 30 Hz presentation as overload. */
  observe(cost: Cost, rung: number, fighting = true) {
    const hz = this.refreshes / this.seconds, misses = this.misses
    this.refreshes = this.seconds = this.misses = 0
    if (!cost.fps || !Number.isFinite(hz)) return
    // Ignore isolated stalls. At 50-56 Hz keep presenting every refresh.
    const slow = hz < (this.lite === 1 ? 48 : 57) && misses >= 3
    const fill = slow && fillLimited(cost)
    const trial = this.lite === 1 && this.auto && fill && rung > 0 && !this.limited
    this.uneven = slow && (fighting || this.lite !== 1) ? this.uneven + 1 : 0
    // Give a cut time to apply the cheaper step. Don't wait a whole round
    // on an overloaded device when there's no cut in sight.
    const lock = this.lite === 1 ? this.uneven >= (trial ? 6 : 3) : slow && (this.uneven > 1 || hz < 40)
    if (!this.limited && lock) {
      this.limited = true
      this.phase = this.healthy = 0
      this.failures++
      this.change = 0
    }
    // A few isolated long frames must not force a resize during a round.
    const severe = cost.fps < 26 && fill
    this.overloaded = severe ? this.overloaded + 1 : 0
    if ((trial && this.uneven >= 2) || (this.limited && fill && cost.fps < 29 && rung > 0)) this.change = -1
    else if (this.change < 0 && fighting) this.change = 0
    const headroom = fighting && hz >= 59 && misses <= 1 && cost.jsMs < 10 && cost.drawMs < 6
    if (fighting || slow) this.healthy = headroom ? this.healthy + 1 : 0
    if (!this.limited && this.healthy >= 15 && rung < this.ceiling) this.change = 1
    if (this.change > 0 && !this.healthy) this.change = 0
  }

  /** Return a step to apply at a cut, or now for sustained sub-26 fps.
   * A failed 60 Hz retry gets a longer cooldown, then stays locked. */
  next(rung: number, cut: boolean) {
    if (cut && this.limited && this.failures < 2 && this.healthy >= (this.failures ? 30 : 20)) {
      this.limited = false
      this.healthy = this.phase = 0
    }
    if (!this.change || !cut && this.overloaded < 2) return rung
    const next = Math.max(0, rung + this.change)
    if (next < rung) this.ceiling = Math.min(this.ceiling, next)
    this.change = this.healthy = this.overloaded = this.uneven = 0
    return next
  }
}
