import type { MusicState } from '../contract'
import clips from './score.json'

type Theme = Exclude<MusicState, 'off'>
type Instrument = keyof typeof clips
const bpm = { title: 87, select: 115, walkout: 90, fight: 139, final: 160, victory: 120, defeat: 81 }
const forms = {
  fight: 'AABBCDFEBF',
  final: 'EBABCDFADE',
  title: 'TBTD',
  select: 'ABDE',
  walkout: 'WAWD',
  victory: 'V',
  defeat: 'L',
}
// Four-bar harmonic phrases. A and B pivot between D minor and the relative major.
const harmony: Record<string, number[]> = {
  A: [38, 34, 41, 36],
  B: [41, 36, 43, 38],
  C: [38, 38, 38, 38],
  D: [34, 36, 38, 33],
  E: [38, 36, 34, 33],
  F: [43, 34, 41, 33],
  T: [38, 34, 41, 36],
  W: [38, 38, 34, 33],
  V: [34, 36, 38, 38],
  L: [34, 33, 38, 38],
}
const motifs = [
  [0, -1, 7, 10, -1, 12, 10, 7, 5, -1, 3, 5, -1, 7, -1, 3],
  [0, -1, -1, 3, 5, 7, -1, 10, 12, -1, 15, 12, -1, 10, 7, -1],
  [17, 15, -1, 12, 10, -1, 7, 10, 12, -1, -1, 7, 5, -1, 3, 5],
  [7, -1, 5, 3, 0, -1, -1, -1, 0, -1, -1, -1, 7, 10, 12, 15],
]
const fluteLines = [
  [0, 3, 7, 10],
  [7, 5, 3, 0],
  [12, 10, 7, 5],
  [7, 3, 0, 0],
]
const kicks = [
  [0, 6, 8, 11],
  [0, 3, 7, 10, 14],
  [0, 6, 9, 12],
  [0, 3, 6, 8, 11, 14],
]
const taikos = [
  [0, 6, 10, 14],
  [0, 3, 7, 8, 12],
  [0, 5, 8, 11, 14],
  [0, 4, 6, 10, 12, 13, 14, 15],
]
const names: Record<string, string> = {
  A: 'Main theme',
  B: 'Flute answer',
  C: 'Taiko break',
  D: 'Build',
  E: 'Double time',
  F: 'High reprise',
  T: 'Prelude',
  W: 'Entrance',
  V: 'Victory',
  L: 'Defeat',
}

export function sequence(ctx: BaseAudioContext, buffer: AudioBuffer, dest: AudioNode, theme: Theme, lite = false) {
  const beat = 60 / bpm[theme],
    form = forms[theme],
    barLength = 4 * beat,
    origin = ctx.currentTime + 0.025
  const output = ctx.createGain(),
    accent = ctx.createGain()
  output.connect(dest)
  accent.connect(output)
  output.gain.value = 0
  output.gain.setTargetAtTime(0.704, ctx.currentTime, 0.09)
  accent.gain.value = 0
  const battle = theme === 'fight' || theme === 'final',
    sting = theme === 'victory' || theme === 'defeat'
  let index = 0,
    high = false
  const notes = new Map<AudioBufferSourceNode, number>()
  function note(key: Instrument, time: number, level: number, pan = 0, pitch = 0, gate = 10, extra = false) {
    if (lite) {
      // Keep the lead and beat, omit the optional doubling and long drum tails.
      if (extra || key === 'hat' || key === 'rim') return
      pan = 0
      if (battle) gate = Math.min(gate, beat * (key.startsWith('flute') ? 1.5 : key.startsWith('string') ? .7 : .42))
    }
    const [offset, duration] = clips[key],
      rate = 2 ** (pitch / 12)
    const end = time + Math.min(gate, duration / rate)
    if (time < ctx.currentTime) return
    const src = ctx.createBufferSource(),
      gain = ctx.createGain()
    src.buffer = buffer
    src.playbackRate.value = rate
    const v = level * (0.93 + 0.12 * Math.random())
    gain.gain.value = v
    gain.gain.setValueAtTime(v, end - Math.min(0.067, (end - time) * 0.35))
    gain.gain.linearRampToValueAtTime(0, end)
    src.connect(gain)
    const target = extra ? accent : output
    if (pan) {
      const stereo = ctx.createStereoPanner()
      stereo.pan.value = pan
      gain.connect(stereo).connect(target)
    } else gain.connect(target)
    src.start(time, offset, duration)
    src.stop(end)
    notes.set(src, end)
    src.onended = () => notes.delete(src)
  }
  function lead(
    flute: boolean,
    midi: number,
    time: number,
    level: number,
    pan: number,
    gate: number,
    extra = false,
  ) {
    const base = flute
      ? Math.min(77, Math.max(57, 57 + 5 * Math.round((midi - 57) / 5)))
      : Math.min(80, Math.max(50, 5 * Math.round(midi / 5)))
    note(((flute ? 'flute' : 'string') + base) as Instrument, time, level, pan, midi - base, gate, extra)
  }
  function bar(n: number) {
    const start = origin + n * barLength,
      phrase = Math.floor(n / 4),
      section = form[phrase % form.length],
      b = n % 4
    const root = harmony[section][b],
      final = theme === 'final',
      quiet = section === 'T' || section === 'L' || section === 'W'
    const build = section === 'D',
      breakdown = section === 'C',
      flute = section === 'B' || section === 'T' || section === 'L'
    const last = sting && b >= 2,
      flip = (phrase + b) % 2 ? 1 : -1
    const variant = (phrase + b + (final ? 1 : 0) + Math.floor(phrase / form.length)) % 4
    const grid = (i: number) => start + (beat * (i + (i % 2 ? 0.045 : 0))) / 4
    if (last && b === 3) return
    if ((!b && !breakdown && !quiet) || last) note('crash', start, 0.115, 0.45)
    // Drum stem. Fills use alternating hands and crescendo into the next downbeat.
    note('odaiko', start, quiet ? 0.28 : 0.41, -0.16)
    const strokes = taikos[variant]
    for (let i = 1; i < 16 && !last; i++) {
      const t = grid(i)
      if (breakdown || build || !quiet) {
        const roll = (build && i >= 14 - 2 * b) || (b === 3 && i >= 12)
        if (roll || strokes.includes(i)) {
          const low = i % 4 === 0 || (breakdown && i % 3 === 0)
          note(
            low ? 'odaiko' : 'taiko',
            t,
            roll ? 0.18 + 0.019 * i : breakdown ? 0.43 : 0.22,
            i % 2 ? 0.43 : -0.4,
            low ? 0 : flip * 0.6,
          )
        }
        if (breakdown && i % 4 === 2) note('rim', t, 0.23, 0.47, 2)
      }
      if (quiet && i === 8) note('taiko', t, 0.25, 0.38)
      if (!quiet && !breakdown && (!build || b > 0)) {
        if (i % 8 === 4) note('snare', t, 0.39, 0.09)
        if (i % 2 === 0 || final || section === 'E')
          note('hat', t, i % 4 === 2 ? 0.125 : 0.072, i % 4 ? 0.34 : -0.26, flip)
        if (battle && i % 4 === 3) note('rim', t, 0.185, -0.48, 3, 0.35, true)
      }
    }
    if (breakdown) return
    // Rhythm stem. Delay bass after kick transients and alternate octave pickups.
    for (const i of last ? [0] : quiet ? [0, 8] : kicks[variant]) {
      const t = grid(i)
      if (!quiet) note('kick', t, 0.48)
      note(
        'bass',
        t + 0.042,
        0.234,
        0,
        root - 38 + (i === 14 ? 12 : i === 11 ? 7 : 0),
        beat * (quiet || last ? 1.44 : 0.53),
      )
    }
    if (last) {
      for (const v of [0, 7, 12, theme === 'victory' ? 16 : 15])
        lead(false, root + 12 + v, start + v * 0.009, 0.24, v / 13 - 0.6, 1.6)
      lead(true, 62, start + 0.16, 0.205, 0.22, 2.4)
      return
    }
    // The melodic answer leaves space for the air column to settle.
    if (flute || section === 'F') {
      const line = fluteLines[(phrase + b) % 4]
      for (const i of [0, 2, 3]) lead(true, 62 + line[i], grid(i * 4), 0.222, 0.19, beat * (i ? 1 : 2))
    }
    const motif = motifs[(b + phrase) % 4]
    for (let i = 0; i < 16; i++) {
      const t = grid(i)
      if (flute || quiet || (build && b < 2)) {
        if (i % 4 === 0) lead(false, root + 12 + [0, 7, 12, 7][i / 4], t, 0.245, -0.36, 0.84)
        continue
      }
      const m = motif[i]
      if (m < 0) continue
      const midi = 62 + m + (section === 'F' ? -12 : 0)
      if (!lite && i > 0 && i % 6 === 0 && b % 2) lead(false, midi - 2, t - 0.045, 0.16, 0.25, 0.07)
      lead(false, midi, t, i % 4 ? 0.245 : 0.325, 0.28 * flip, 0.72)
      if (!lite && (build || section === 'E') && i >= 12) lead(false, midi, t + beat / 8, 0.18, -0.25, 0.19)
      if (battle && i % 4 === 0) lead(false, midi - 12, t + 0.012, 0.205, -0.49 * flip, 0.55, true)
    }
  }
  function update(intensity: number) {
    const next = intensity > (high ? 0.37 : 0.56)
    if (!lite && next !== high) {
      high = next
      accent.gain.setTargetAtTime(high ? 1 : 0, ctx.currentTime, 0.115)
    }
    // Schedule whole bars against a fixed epoch, independent of rendering cadence.
    const now = ctx.currentTime
    index = Math.max(index, Math.floor((now - origin) / barLength))
    while (origin + index * barLength < now + 0.35 && (!sting || index < 4)) bar(index++)
  }
  update(0)
  return {
    update,
    stop() {
      output.gain.setTargetAtTime(0, ctx.currentTime, 0.09)
      // Drop the remainder of the scheduled bar when a film is skipped.
      const cutoff = ctx.currentTime + 0.32
      for (const [src, end] of notes) if (end > cutoff) src.stop(cutoff)
      notes.clear()
    },
    get section() {
      const n = Math.max(0, Math.floor((ctx.currentTime - origin) / barLength))
      return sting && n >= 4
        ? 'End'
        : names[form[Math.floor(n / 4) % form.length]] +
            ' · ' +
            (1 + (n % (4 * form.length))) +
            '/' +
            form.length * 4 +
            (high && battle ? ' + accents' : '')
    },
  }
}
