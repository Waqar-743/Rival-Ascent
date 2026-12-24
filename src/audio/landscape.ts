import type { ArenaId } from '../contract'

// Render only the current soundscape. Integral cycles and tapered transients loop cleanly.
const winds: Partial<Record<ArenaId, number>> = {
  relay: 730,
  harvest: 860,
  floe: 490,
  spire: 255,
}
export function landscape(ctx: BaseAudioContext, dest: AudioNode, id: ArenaId) {
  const hz = winds[id]
  if (!hz) return
  const rate = 12000, length = 8, tau = Math.PI * 2
  const buffer = ctx.createBuffer(2, rate * length, rate)
  const k = 1 - Math.exp(-tau * hz / rate)
  for (let c = 0; c < 2; c++) {
    const out = buffer.getChannelData(c)
    let a = 0, b = 0, low = 0
    for (let i = 0; i < out.length; i++) {
      const t = i / rate, phase = tau * t / length
      a += k * (Math.random() * 2 - 1 - a)
      b += k * (a - b)
      low += 0.021 * (b - low)
      let sample = (b - low) * (0.48 + 0.19 * Math.sin(phase + c) + 0.11 * Math.sin(phase * 3))
      if (id === 'relay') {
        // Whistling guy wires and the little brass bells on the baskets.
        sample += 0.024 * Math.sin(phase * 1810 + 11 * Math.sin(phase)) * (1 + Math.sin(phase + c))
        const s = t - (c ? 1.6 : 4.9)
        if (s > 0) sample += Math.min(1, s * 80) * Math.exp(-s * 3) * 0.09 *
          (Math.sin(s * tau * 810) + 0.54 * Math.sin(s * tau * 1655))
      }
      if (id === 'spire') {
        // Passing traffic below the roof, with a distant two-tone crossing signal.
        sample += low * 1.12 + 0.034 * Math.sin(phase*573 + 7*Math.cos(phase+c)) * (1 + Math.cos(phase))
        const s = t - 2.3
        if (s > 0 && s < 1.4) sample += 0.023 * Math.sin(tau * s * (s < 0.7 ? 642 : 510)) *
          Math.sin(Math.PI * s/0.7)**4
      }
      if (id === 'floe') {
        const s = t - (c ? 2.5 : 2.6)
        if (s > 0 && s < 3) sample += 0.052 * Math.sin(Math.PI*s/3)**2 *
          Math.sin(tau * 294 * s - 105*Math.cos(s*2.3) + Math.sin(12*s))
      }
      if (id === 'harvest') {
        // A chirping lark and the soft pulse of four passing sails.
        sample *= 0.78 + 0.19*Math.sin(phase*5)
        const s = t - (c ? 1.8 : 5.75)
        if (s > 0 && s < 0.68) sample += 0.056 * Math.sin(s*Math.PI/0.17)**4 *
          Math.sin(tau*1700*s - 94*Math.cos(24*s) + 5*Math.sin(73*s))
      }
      out[i] = sample * Math.min(1, i / 120, (out.length - 1 - i) / 120)
    }
  }
  const src = ctx.createBufferSource(), gain = ctx.createGain()
  src.buffer = buffer
  src.loop = true
  gain.gain.value = 0
  gain.gain.setTargetAtTime(0.14, ctx.currentTime, 0.45)
  src.connect(gain).connect(dest)
  src.start()
  return { src, gain, spatial: false }
}
