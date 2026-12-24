import { track, rand, sin, exp, tau, min, max, tanh } from './synth.mjs'
import { sprite } from './pack.mjs'
const R = 32000,
  bank = sprite('score', R, 112, 2)
const hz = (m) => 440 * 2 ** ((m - 69) / 12)
// A short stone hall. Sparse convolution with early reflections and diffuse stereo tails.
const ir = [0, 1].map((side) =>
  Array.from({ length: 288 }, (_, i) => {
    const t = i < 5 ? [0.012, 0.025, 0.037, 0.061, 0.078][i] + side * 0.004 : 0.043 + rand() * 0.55
    return [Math.round(t * R), (i < 5 ? 0.16 : 0.056) * (rand() < 0.5 ? 1 : -1) * exp(-t * 6)]
  }),
)
function instrument(key, duration, wet, build) {
  const tr = track(duration, R)
  build(tr)
  const dry = tr.out,
    n = dry.length,
    out = new Float32Array(n * 2)
  let peak = 0.001
  for (let c = 0; c < 2; c++) {
    for (let i = 0; i < n; i++) out[2 * i + c] = dry[i]
    if (wet)
      for (const [delay, amp] of ir[c]) {
        const gain = amp * wet
        for (let i = delay; i < n; i++) out[2 * i + c] += dry[i - delay] * gain
      }
  }
  for (let i = 0; i < out.length; i++) {
    out[i] *= min(1, (out.length - i) / 4200)
    peak = max(peak, Math.abs(out[i]))
  }
  for (let i = 0; i < out.length; i++) out[i] *= 0.74 / peak
  bank.add(key, out)
}
function resonator(f, width) {
  let a = 0,
    b = 0
  const r = exp((-Math.PI * width) / R),
    k = 2 * r * Math.cos((tau * f) / R)
  return (v) => {
    const x = (1 - r) * v + k * a - r * r * b
    b = a
    a = x
    return x
  }
}
// Fractional delay string. The excitation has a notch at the plectrum position.
// The one-sided bridge contact adds sawari while the displacement is large.
for (const m of [50, 55, 60, 65, 70, 75, 80]) {
  instrument('string' + m, 1.52, 0.69, ({ add, hiss }) => {
    const period = R / hz(m),
      ring = new Float32Array(512),
      pick = 0.17 + rand() * 0.12
    const body = [resonator(275, 75), resonator(507, 96), resonator(1040, 145)]
    let prev = 0,
      last = 0
    add(0, 1.36, 1, (t, u, i) => {
      const p = i / period
      const pos = i + 512 - period / (1 + 0.021 * exp(-t * 50)) + 0.5
      const j = Math.floor(pos),
        frac = pos - j
      const returned = ring[j & 511] * (1 - frac) + ring[(j + 1) & 511] * frac
      let x =
        p < 1
          ? (p < pick ? p / pick : (1 - p) / (1 - pick)) - 0.5 + 0.21 * (rand() - 0.5)
          : 0.5 * (prev + returned) * exp((-period * 2.8) / R)
      prev = returned
      const buzz = max(0, x - 0.26)
      ring[i & 511] = x - 0.12 * buzz
      const v = x - last
      last = x
      return tanh(x * 0.65 + v * 3 + buzz * 1.4 + body[0](v) * 1.8 + body[1](v) * 2 + body[2](v) * 1.4)
    })
    hiss(0, 0.042, 0.21, 8700)
  })
}
for (const m of [57, 62, 67, 72, 77]) {
  instrument('flute' + m, 2.65, 1, ({ add }) => {
    const f = hz(m),
      air = resonator(1950, 700)
    let phase = 0
    add(0, 2.45, 1, (t, u) => {
      const vibrato = min(1, t * 3) * sin(tau * 5.32 * t)
      phase += ((tau * f) / R) * (1 - 0.083 * exp(-t * 25) + 0.005 * vibrato + 0.001 * sin(16 * t))
      const breath = air(rand() * 2 - 1)
      return (
        min(1, t * 15, (1 - u) * 6) *
        (0.91 + 0.068 * vibrato) *
        (0.62 * sin(phase) +
          0.21 * sin(2 * phase + 0.32) +
          0.093 * sin(3 * phase) +
          (0.12 + 0.61 * exp(-t * 19)) * breath)
      )
    })
  })
}
// Bass fundamentals sit above the kick. Let the attack clear before the sustained note.
instrument('bass', 1.53, 0, ({ add }) =>
  add(0, 1.5, 1, (t) => {
    const a = tau * hz(38) * t
    return (
      min(1, t * 102) *
      exp(-t * 1.9) *
      tanh(0.74 * sin(a) + 0.48 * sin(2 * a) + 0.19 * sin(3 * a) + exp(-t * 19) * 0.23 * sin(6 * a))
    )
  }),
)
instrument('kick', 0.64, 0.29, ({ tone, hiss }) => {
  tone(0, 46, 1, 0.123, 4.15)
  tone(0, 94, 0.29, 0.048, 1.78)
  hiss(0, 0.028, 0.55, 9200)
})
instrument('snare', 0.86, 0.91, ({ drum, hiss, tone }) => {
  drum(0, 194, 0.78, 0.088)
  tone(0.003, 321, 0.38, 0.103)
  hiss(0.008, 0.29, 0.85, 8100, 0.001, 0, 880)
  hiss(0.021, 0.17, 0.56, 10700, 0.005, 0, 1400)
})
for (const [id, f] of [
  ['odaiko', 79],
  ['taiko', 126],
  ['rim', 249],
]) {
  instrument(id, 1.52, 1.14, ({ drum, tone, hiss }) => {
    drum(0, f, 1, 0.243)
    tone(0.007, f * 1.03, 0.52, 0.203, 1.25)
    tone(0.002, 3.17 * f, 0.34, 0.096, 1.39)
    hiss(0.003, 0.152, 0.45, 3100)
  })
}
instrument('hat', 0.27, 0.28, ({ hiss }) => hiss(0, 0.135, 0.75, 14000, 0.001, 0, 6700))
instrument('crash', 1.95, 0.88, ({ hiss, tone }) => {
  hiss(0, 1.88, 0.44, 13200, 0.005, 0, 4800)
  for (let i = 0; i < 24; i++) tone(0, 2500 + rand() * 7800, 0.025, 0.17 + rand() * 0.21)
})
bank.save()
