let state = 7351
export const rand = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296
export const { sin, cos, exp, PI, min, max, tanh } = Math,
  tau = 2 * PI
export function track(seconds, R = 32000, channels = 1, loop = false) {
  const n = Math.round(seconds * R),
    out = new Float32Array(n * channels)
  function add(at, len, g, fn, pan = 0) {
    const start = Math.round(at * R),
      end = Math.round(len * R)
    const l = g * Math.sqrt(1 - pan),
      r = g * Math.sqrt(1 + pan)
    for (let i = 0; i < end; i++) {
      const k = (start + i) % n
      if (!loop && start + i >= n) break
      const v = fn(i / R, i / end, i) * min(1, (end - i) / 180, i / 12)
      if (channels === 1) out[k] += v * g
      else {
        out[k * 2] += v * l
        out[k * 2 + 1] += v * r
      }
    }
  }
  function tone(at, f, g, decay, bend = 0, pan = 0, len = decay * 6) {
    add(at, len, g, (t) => exp(-t / decay) * sin(tau * (f * t + bend * (1 - exp(-t * 43)))), pan)
  }
  function hiss(at, len, g, f, attack = 0.002, pan = 0, hp = 0) {
    let a = 0,
      b = 0
    const c = 1 - exp((-tau * f) / R),
      d = 1 - exp((-tau * hp) / R)
    add(
      at,
      len,
      g,
      (t, u) => {
        a += c * (rand() * 2 - 1 - a)
        b += d * (a - b)
        return (a - b) * min(1, t / attack) * exp((-max(0, t - attack) * 5) / len)
      },
      pan,
    )
  }
  function drum(at, f, g, d = 0.16, pan = 0) {
    tone(at, f, g, d, 2.7, pan)
    tone(at, f * 1.57, g * 0.61, d * 0.59, 1.3, pan)
    tone(at, f * 2.21, g * 0.38, d * 0.66, 0.68, pan)
    tone(at, f * 4.25, g * 0.27, 0.028, 0.24, pan)
    hiss(at, 0.097, g * 0.66, 3900, 0.001, pan)
  }
  return { out, add, tone, hiss, drum }
}
