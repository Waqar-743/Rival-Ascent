import { track, rand, sin, exp, tau, min, max, tanh } from './synth.mjs'
import { sprite } from './pack.mjs'
const bank = sprite('fx', 32000, 56)
function make(name, len, build, loop = false) {
  const tr = track(len, 32000, 1, loop)
  build(tr)
  const a = tr.out
  let peak = 0.01
  for (let i = 0; i < a.length; i++) {
    if (!loop) for (const d of [911, 1501, 2417]) if (i >= d) a[i] += a[i - d] * 0.093
    a[i] = tanh(a[i] * 1.25) * (loop ? 1 : min(1, (a.length - i) / 720))
    peak = max(peak, Math.abs(a[i]))
  }
  for (let i = 0; i < a.length; i++) a[i] *= 0.435 / peak
  bank.add(name, a)
}
for (const [key, f, d, g] of [
  ['jab', 134, 0.06, 1],
  ['heavy', 84, 0.105, 1.4],
  ['kick', 99, 0.124, 1.3],
  ['slam', 56, 0.22, 0.66],
  ['fall', 76, 0.117, 0.51],
  ['block', 182, 0.065, 0.8],
  ['grab', 242, 0.04, 0.3],
  ['impact', 43, 0.285, 1.2],
  ['star', 51, 0.24, 1.6],
  ['bass', 40, 0.35, 0.09],
]) {
  make(key, d * 5 + 0.12, ({ drum, hiss, tone }) => {
    drum(0.009, f, 0.84, d)
    tone(0, f * 0.72, 0.73, d, 3)
    hiss(0.003, 0.052, g, 12300)
    hiss(0.021, 0.117, g * 0.62, 2600)
    hiss(0.04, d * 4, 0.74, 490)
    for (let j = 0; j < 7; j++) hiss(rand() * 0.049, 0.019, g * 0.5, rand() * 8000)
    if (key === 'star') for (const n of [740, 1107, 1482, 2217, 2980, 5440]) tone(0.038, n, 0.16, 0.22, 0.8)
    if (key === 'block') tone(0.012, 483, 0.28, 0.077)
  })
}
for (const [name, f, d] of [
  ['gong', 133, 2.2],
  ['parry', 1080, 0.85],
  ['move', 660, 0.13],
  ['confirm', 587, 0.38],
  ['back', 392, 0.28],
  ['error', 145, 0.23],
  ['start', 440, 0.72],
  ['green', 880, 0.36],
]) {
  make(name, d, ({ tone, hiss, drum }) => {
    if (name === 'gong' || name === 'start') drum(0, 77, 0.62, 0.27)
    hiss(0, 0.09, 0.32, 9500)
    for (const ratio of [1, 1.009, 2.02, 2.74, 4.78, 6.1])
      tone(0, f * ratio, 0.37 / ratio ** 0.63, d / (3 + ratio), 0.045)
    if (['confirm', 'start', 'back', 'green'].includes(name))
      tone(0.072, f * (name === 'back' ? 0.75 : 1.5), 0.48, d * 0.24)
    if (name === 'error') tone(0.04, 158, 0.4, 0.074)
  })
}
make('taiko', 0.91, ({ drum }) => {
  drum(0, 113, 0.5)
  drum(0.094, 72, 1, 0.22)
})
for (const [key, d, f] of [
  ['swish', 0.196, 3200],
  ['swing', 0.32, 1350],
  ['dodge', 0.4, 1050],
  ['jump', 0.33, 2150],
  ['cloth', 0.28, 6300],
  ['whoosh', 1.23, 800],
  ['breath', 0.72, 3400],
  ['riser', 1.56, 2300],
]) {
  make(key, d, ({ add, hiss }) => {
    let x = 0,
      y = 0
    add(0, d, 1, (t, u) => {
      const k = key === 'riser' ? u : sin(Math.PI * u) ** 3
      x += (rand() * 2 - 1 - x) * min(1, (f * (0.3 + k)) / 5500)
      y += (x - y) * 0.063
      return (x - y) * k + (key === 'riser' ? 0.15 * sin(tau * t * (82 + 130 * u)) * u : 0)
    })
    for (let i = 0; i < 7; i++) hiss(d * (0.23 + rand() * 0.32), d * 0.23, 0.087, 6700)
  })
}
for (const [j, key] of ['stone', 'wood', 'earth', 'grass', 'ash', 'land', 'step'].entries()) {
  make(key, key === 'step' ? 0.74 : 0.31, ({ tone, hiss, drum }) => {
    drum(0, [155, 122, 98, 108, 88, 84, 54][j], 0.46, j === 6 ? 0.12 : 0.036)
    if (j === 6) drum(0.186, 66, 0.38, 0.105)
    if (j === 1) tone(0, 366, 0.23, 0.05)
    hiss(0.022, 0.18, 0.48, 1900)
    for (let i = 0; i < 10 + j * 3; i++) hiss(rand() * 0.103, 0.033, j === 3 || j === 4 ? 0.29 : 0.116, 8900)
  })
}
for (const [j, key] of ['ember', 'tide', 'nova', 'basalt', 'kite'].entries()) {
  make(key, 1.25, ({ add, hiss, tone, drum }) => {
    hiss(0, 1.2, 1.2, [830, 2450, 550, 310, 1850][j], 0.42)
    for (let i = 0; i < 52; i++) {
      const t = rand() * 0.92
      if (j === 1) tone(t, 280 + rand() * 1210, 0.074, 0.032, -3)
      if (j === 3) drum(t, 58 + rand() * 137, 0.26, 0.081)
      if (j === 2 && i % 9 === 0) {
        drum(t, 60, 0.72)
        hiss(t, 0.158, 1, 10500)
      }
      if (j === 0 || j === 2) hiss(t, 0.049, rand() * 0.58, 12000)
    }
    if (j === 4)
      for (const f of [370, 553, 740])
        add(0.03, 1, 0.066, (t, u) => sin(tau * t * (f + 74 * sin(4 * u))) * sin(Math.PI * u))
  })
}
bank.save()
