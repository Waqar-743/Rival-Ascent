import { track, rand, sin, exp, tau, max, min } from './synth.mjs'
import { sprite } from './pack.mjs'
const R = 24000,
  bank = sprite('beds', R, 80, 2)
for (const key of ['shrine', 'fuji', 'falls', 'bluff', 'cinder', 'crowd', 'gasp', 'cheer']) {
  const loop = !['gasp', 'cheer'].includes(key),
    len = key === 'gasp' ? 0.89 : key === 'cheer' ? 2.9 : 5.4
  const { out, add, hiss, tone } = track(len, R, 2, loop)
  function wind(f, g, cycles, pan) {
    let a = 0,
      b = 0,
      dc = 0
    const k = 1 - exp((-tau * f) / R)
    add(
      0,
      len,
      g,
      (t, u) => {
        a += k * (rand() * 2 - 1 - a)
        b += k * (a - b)
        dc += 0.017 * (b - dc)
        return (b - dc) * (0.61 + 0.26 * sin(tau * cycles * u + pan) + 0.13 * sin(tau * 3 * u))
      },
      pan,
    )
  }
  const voices = ['crowd', 'gasp', 'cheer'].includes(key)
  if (voices) {
    for (let i = 0; i < (loop ? 116 : 79); i++) {
      const f = 103 + rand() * (loop ? 164 : 333),
        pan = rand() * 1.94 - 0.97,
        d = 0.28 + rand() * (loop ? 1.17 : 0.73)
      const vowel = rand(),
        p = rand() * tau
      const harmonics = []
      for (let h = 1; h * f < 4400; h++) {
        const band = (center, width) => exp(-(((f * h - center) / width) ** 2))
        harmonics.push(
          (0.97 * band(370 + vowel * 335, 161) + 0.56 * band(1050 + rand() * 435, 250) + 0.29 * band(2400, 420)) /
            Math.sqrt(h),
        )
      }
      let phase = 0
      add(
        loop ? rand() * len : rand() * len * 0.44,
        d,
        i % 9 ? 0.048 : 0.096,
        (t, u) => {
          phase += ((tau * f) / R) * (1 + 0.08 * sin(t * 7 + p) + 0.024 * sin(22 * t) + (!loop ? 0.24 * u : 0))
          let y = 0
          for (let h = 0; h < harmonics.length; h++) y += sin(phase * (h + 1)) * harmonics[h]
          return y * sin(Math.PI * u) ** 2 * (0.75 + 0.22 * sin(t * 18 + p))
        },
        pan,
      )
    }
    for (let i = 0; i < (loop ? 15 : 80); i++)
      hiss(rand() * len, 0.062, 0.061, 3100, 0.003, rand() * 1.8 - 0.9, 500)
  } else {
    const j = ['shrine', 'fuji', 'falls', 'bluff', 'cinder'].indexOf(key)
    for (const pan of [-0.92, 0.92]) {
      wind([610, 245, 480, 295, 83][j], 1, 1, pan)
      wind([2040, 760, 2470, 1520, 189][j], [0.086, 0.115, 0.13, 0.117, 0.39][j], 2, pan)
    }
    if (j < 2)
      for (let i = 0; i < 4; i++)
        add(
          1 + i * 0.146,
          0.138,
          0.026,
          (t, u) => sin(tau * t * (1980 + i * 249 + 530 * sin(u * 3))) * sin(Math.PI * u),
          0.64,
        )
    if (j === 1)
      for (const f of [313, 396, 466])
        add(0.4, 2, 0.026, (t, u) => sin(tau * t * (f - 6 * u)) * sin(Math.PI * u) ** 3, -0.42)
    if (j === 3)
      for (let i = 0; i < 2; i++)
        add(
          0.4 + i * 0.61,
          0.54,
          0.038,
          (t, u) => sin(tau * t * (920 + 180 * sin(u * 3.1))) * sin(Math.PI * u),
          -0.76,
        )
    if (j === 4)
      for (let i = 0; i < 28; i++) {
        tone(rand() * len, 40 + rand() * 52, 0.072, 0.137, 3)
        hiss(rand() * len, 0.1, 0.036, 2600)
      }
  }
  let sum = 0,
    peak = 0.001
  for (const c of [0, 1]) {
    let a = 0,
      b = 0
    const k = 1 - exp((-tau * (voices ? 3100 : 2610)) / R)
    for (let i = c; i < out.length; i += 2) {
      a += k * (out[i] - a)
      b += k * (a - b)
      out[i] = b * (loop ? 1 : min(1, i / 4300) * (1 - i / out.length) ** 1.14)
      peak = max(peak, Math.abs(out[i]))
      sum += out[i] ** 2
    }
  }
  const gain = min(0.69 / peak, 0.101 / Math.sqrt(sum / out.length))
  for (let i = 0; i < out.length; i++) out[i] *= gain
  bank.add(key, out)
}
bank.save()
