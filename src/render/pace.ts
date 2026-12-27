import type { Quality } from '../contract'

// Pixel budgets expressed as 16:9 widths. Preserve old storage indices by
// offsetting the new emergency setting by one when saving and restoring.
export const steps: [Quality, number][] = [
  ['low', 640], ['low', 864], ['medium', 992], ['medium', 1120], ['medium', 1280], ['high', 1920], ['high', 2400],
]

export class Pace {
  private late = 0
  private steady = 0
  private frames = 0
  private failures = steps.map(() => 0)

  sample(rung: number, dt: number) {
    if (!(dt > 0)) return rung
    // Integrate missed time instead of counting late callbacks. Alternating
    // one and two refreshes on a 90 Hz display is a healthy 60 fps.
    // The blurry emergency step is only for phones below 40 fps.
    const high = steps[rung][0] === 'high', last = rung === 1
    this.frames++
    this.late = Math.max(0, this.late + Math.min(dt, .060) - (high ? .0176 : last ? .025 : .019))
    this.steady = this.late < .005 && (!last || dt < .0225) ? this.steady + Math.min(dt, .019) : Math.max(0, this.steady - .12)
    if (this.frames >= 5 && this.late > .090 && rung > 0) {
      this.failures[rung]++
      this.restart()
      return rung - 1
    }
    // After a drop require sustained recovery. Stop retrying a hot or
    // overloaded tier until the next session or manual quality change.
    const failures = this.failures[rung + 1]
    if (failures < 2 && this.steady > (failures ? 60 : 15)) {
      this.restart()
      return rung + 1
    }
    return rung
  }

  restart() { this.frames = this.late = this.steady = 0 }
}
