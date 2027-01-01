import { sequence } from './sequence'
import { meter } from '../render/meter'
import type { AudioDirector, ArenaId, MusicState, FighterState, Vec3 } from '../contract'
import { loadBytes, measured, releaseBytes } from '../assets'
import fxUrl from './fx.mp3?url'
import voiceUrl from './voice.mp3?url'
import scoreUrl from './score.mp3?url'
import { landscape } from './landscape'
import bedsUrl from './beds.mp3?url'
import fx from './fx.json'
import voice from './voice.json'
import score from './score.json'
import beds from './beds.json'
import lines from './lines.json'
import takes from './takes.json'
type Call = keyof typeof lines

const banks = { fx, voice, score, beds }
const urls = { fx: fxUrl, voice: voiceUrl, score: scoreUrl, beds: bedsUrl }
type Bank = keyof typeof banks
type Sound = { src: AudioBufferSourceNode; gain: GainNode; spatial: boolean }
type Charge = { fighter: FighterState; osc: OscillatorNode; gain: GainNode; green: boolean }
const clamp = (n: number) => Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0
const surfaces = { harvest: 'earth', floe: 'ash', spire: 'stone', relay: 'earth', shrine: 'stone', fuji: 'earth', falls: 'earth', bluff: 'stone', cinder: 'ash' }

export function createAudio(tier = () => meter.lite): AudioDirector {
  return mixer(undefined, tier)
}

// The lab injects an offline clock so it exercises the same graph and event logic.
export function mixer(offline?: OfflineAudioContext, tier = () => 0) {
  let ctx: BaseAudioContext, live: AudioContext | undefined, loading: Promise<void> | undefined
  let master: GainNode, music: GainNode, sfx: GainNode, speech: GainNode, world: BiquadFilterNode | undefined
  let lite = 0, ambienceArena: ArenaId | undefined
  let state: MusicState = 'off',
    arena: ArenaId = 'shrine',
    scale = 1,
    x = 0,
    z = 0,
    yaw = 0,
    muted = false
  let lowHealth = false
  let song: ReturnType<typeof sequence> | undefined, ambience: Sound | undefined, crowd: Sound | undefined
  let narration: Sound | undefined
  let caption: string | null = null,
    talkingUntil = 0,
    captionUntil = 0,
    nextGasp = 0,
    swell = 0
  const buffers: Partial<Record<Bank, AudioBuffer>> = {}
  const active = new Set<Sound>(),
    charges: (Charge | undefined)[] = []
  const queue: { key: Call; priority: number; expiry: number }[] = []
  const volumes = { master: 1, music: 1, sfx: 1, voice: 1 }
  const lastTake = new Map<string, string>()
  const actors: (Sound | undefined)[] = []
  function grunt(who: FighterState, role: 0 | 1 | 2 | 3, level: number, delay = 0) {
    const choices = takes[who.id][role]
    const previous = lastTake.get(who.id)
    let i = Math.floor(Math.random() * choices.length)
    if (choices[i] === previous) i = (i + 1) % choices.length
    const key = choices[i]
    if (!key || !Object.hasOwn(voice, key)) return
    lastTake.set(who.id, key)
    const old = actors[who.side]
    if (old && active.has(old)) stop(old, 0.035)
    actors[who.side] = play('voice', key, level, panFor(who.pos), 1, false, false, 0, delay)
  }
  const targets = new WeakMap<AudioParam, number>()
  function smooth(p: AudioParam, v: number, time = 0.025) {
    if (targets.get(p) === v) return
    targets.set(p, v)
    p.setTargetAtTime(v, ctx.currentTime, time)
  }
  function bus(dest: AudioNode) {
    const n = ctx.createGain()
    n.connect(dest)
    return n
  }
  function effectsBus() {
    if (lite) return sfx
    if (!world) {
      world = ctx.createBiquadFilter()
      world.frequency.value = Math.min(1100 + 18900 * clamp(scale) ** 2, ctx.sampleRate * 0.49)
      world.Q.value = -3
      world.connect(sfx)
    }
    return world
  }
  async function load(bank: Bank) {
    try {
      const bytes = await loadBytes(urls[bank])
      const start = performance.now()
      // decodeAudioData takes ownership. Each live bank is decoded once.
      if (!offline) releaseBytes(urls[bank])
      const b = await ctx.decodeAudioData(offline ? bytes.slice().buffer : bytes.buffer)
      measured('audio:' + bank, start)
      // Taper decoded loop boundaries after resampling and MP3 reconstruction.
      if (bank === 'score' || bank === 'beds')
        for (const [start, len] of Object.values(banks[bank])) {
          for (let c = 0; c < b.numberOfChannels; c++) {
            const a = b.getChannelData(c),
              i = Math.round(start * b.sampleRate),
              j = Math.round((start + len) * b.sampleRate)
            for (let k = 0; k < 96; k++) {
              a[i + k] *= k / 96
              a[j - 1 - k] *= k / 96
            }
          }
        }
      buffers[bank] = b
    } catch (err) {
      console.warn('Audio bank unavailable', bank, err)
    }
  }
  async function init() {
    ctx = offline ?? (live = new AudioContext({ latencyHint: 'interactive' }))
    const limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = -5
    limiter.ratio.value = 20
    limiter.knee.value = 3
    limiter.attack.value = 0.002
    limiter.release.value = 0.12
    limiter.connect(ctx.destination)
    master = bus(limiter)
    master.gain.value = muted ? 0 : clamp(volumes.master)
    music = bus(master)
    sfx = bus(master)
    speech = bus(master)
    music.gain.value = clamp(volumes.music) * 0.82
    sfx.gain.value = clamp(volumes.sfx)
    speech.gain.value = clamp(volumes.voice)
    lite = tier()
    if (live) {
      const follow = () => {
        if (document.hidden) void live?.suspend()
        else void live?.resume().catch(() => {})
      }
      document.addEventListener('visibilitychange', follow)
      // Older web engines forget a suspend that comes while the sound is still starting, and would play on in the background.
      live.addEventListener('statechange', () => {
        if (document.hidden && live?.state === 'running') follow()
      })
      follow()
    }
    await load('fx')
    await Promise.all([load('voice'), load('score'), load('beds')])
    sync()
  }
  function stop(sound?: Sound, fade = 0.16) {
    if (!sound) return
    sound.gain.gain.setTargetAtTime(0, ctx.currentTime, fade / 4)
    sound.src.stop(ctx.currentTime + fade)
  }
  function play(bank: Bank, key: string, vol: number, pan = 0, rate = 1, loop = false, spatial = true, fade = 0, delay = 0) {
    const b = buffers[bank],
      clip = (banks[bank] as Record<string, number[]>)[key]
    if (!b || !clip) return
    const fighter = bank === 'voice' && !Object.hasOwn(lines, key)
    const effect = bank === 'fx' || fighter
    const limited = effect || (lite > 0 && bank === 'beds' && !loop)
    if (limited && active.size >= (lite === 2 ? 5 : lite ? 8 : 22)) {
      if (vol < 0.32) return
      const first = active.values().next().value!
      if (lite) first.src.stop()
      else stop(first, 0.018)
      active.delete(first)
    }
    const dest = bank === 'score' ? music : effect ? (spatial ? effectsBus() : sfx) : bank === 'voice' ? speech : sfx
    const src = ctx.createBufferSource(),
      gain = ctx.createGain()
    src.buffer = b
    if (bank === 'fx') vol *= 1.32
    if (fighter) {
      vol *= 0.965 + Math.random() * 0.07
      rate *= 0.965 + Math.random() * 0.07
    } else if (effect) {
      vol *= 0.92 + Math.random() * 0.13
      rate *= 0.955 + Math.random() * 0.09
    }
    src.playbackRate.value = rate
    if (effect && spatial) src.detune.value = slowPitch()
    gain.gain.value = fade ? 0 : vol
    if (fade) smooth(gain.gain, vol, fade)
    src.connect(gain)
    if (pan && !lite) {
      const p = ctx.createStereoPanner()
      p.pan.value = pan
      gain.connect(p).connect(dest)
    } else gain.connect(dest)
    const sound = { src, gain, spatial }
    if (limited) {
      active.add(sound)
      src.onended = () => active.delete(sound)
    }
    const [at, len] = clip
    if (loop) {
      src.loop = true
      src.loopStart = at
      src.loopEnd = at + len
      src.start(0, at)
    } else src.start(delay ? ctx.currentTime + delay : 0, at, len)
    return sound
  }
  const slowPitch = () => -1050 * (1 - clamp(scale))
  function effect(key: string, vol = 0.6, pan = 0, rate = 1) {
    return play('fx', key, vol, pan, rate)
  }
  // Tuned partials over the existing recorded effects. Keep these off the voice bus.
  function chime(start: number, end: number, delay: number, duration: number, volume: number) {
    if (lite) return
    const osc = ctx.createOscillator(), envelope = bus(effectsBus()), at = ctx.currentTime + delay
    osc.frequency.setValueAtTime(start, at)
    osc.frequency.exponentialRampToValueAtTime(end, at + duration)
    envelope.gain.setValueAtTime(0, at)
    envelope.gain.linearRampToValueAtTime(volume, at + 0.012)
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration)
    osc.connect(envelope)
    osc.onended = () => envelope.disconnect()
    osc.start(at)
    osc.stop(at + duration)
  }
  function sync() {
    if (!ctx) return
    song?.stop()
    song = undefined
    if (state !== 'off' && buffers.score) song = sequence(ctx, buffers.score, music, state, lite > 0)
    const menu = state === 'title' || state === 'select' || state === 'off'
    if (menu || ambienceArena !== arena) {
      stop(ambience, 0.45)
      ambience = undefined
      ambienceArena = undefined
    }
    if (menu) {
      stop(crowd, 0.45)
      crowd = undefined
    } else if (buffers.beds) {
      // Keep one soundscape through walkout, rounds and victory. Procedural
      // wind alone generates 192,000 samples on the main thread.
      if (!ambience && lite < 2) {
        ambienceArena = arena
        ambience = (lite ? undefined : landscape(ctx, sfx, arena)) ?? play('beds', arena, 0.123, 0, 1, true, false, 0.45)
      }
      crowd ??= play('beds', 'crowd', 0.112, 0, 1, true, false, 0.5)
    }
  }
  function say(key: Call, priority = 1, life = 1.25) {
    if (!ctx || !Object.hasOwn(lines, key) || !Object.hasOwn(voice, key)) return
    if (priority >= 4) queue.length = 0
    if (queue.some((q) => q.key === key)) return
    queue.push({ key, priority, expiry: ctx.currentTime + life })
    queue.sort((a, b) => b.priority - a.priority)
    if (queue.length > 4) queue.pop()
  }
  function panFor(p: Vec3) {
    if (lite) return 0
    return Math.max(-0.82, Math.min(0.82, ((p.x - x) * Math.cos(yaw) - (p.z - z) * Math.sin(yaw)) * 0.22))
  }
  function clearCharge(i: number) {
    const q = charges[i]
    if (q) {
      smooth(q.gain.gain, 0, 0.014)
      q.osc.stop(ctx.currentTime + 0.08)
      charges[i] = undefined
    }
  }
  function charge(f: FighterState) {
    clearCharge(f.side)
    const osc = ctx.createOscillator(),
      gain = bus(effectsBus())
    gain.gain.value = 0
    osc.type = 'triangle'
    osc.connect(gain)
    osc.start()
    charges[f.side] = { fighter: f, osc, gain, green: false }
  }
  const api: AudioDirector = {
    volumes,
    get muted() {
      return muted
    },
    set muted(v) {
      muted = v
      if (master) smooth(master.gain, v ? 0 : clamp(volumes.master))
    },
    get caption() {
      return caption
    },
    async unlock() {
      if (live?.state === 'suspended' && !document.hidden) void live.resume().catch(() => {})
      await (loading ??= init().catch((e) => console.warn('Audio disabled', e)))
    },
    setListener(a, b, c) {
      x = a
      z = b
      yaw = c
    },
    setMusic(s, a) {
      if (s === state && (!a || arena === a)) return
      if (s === 'walkout' || s === 'fight' || s === 'title' || s === 'select') {
        const next = tier()
        if (lite !== next) {
          lite = next
          ambienceArena = undefined
          if (lite && world) {
            world.disconnect()
            world = undefined
          }
        }
      }
      lowHealth = false
      state = s
      arena = a ?? arena
      clearCharge(0)
      clearCharge(1)
      if (s !== 'final') {
        queue.length = 0
        // Skipping the walkout must also retire its already playing voice line.
        if (narration && ctx.currentTime < talkingUntil) {
          stop(narration, 0.025)
          talkingUntil = ctx.currentTime + 0.025
        }
        narration = undefined
        caption = null
      }
      if (s === 'select') say('choose', 2)
      sync()
    },
    announce(line) {
      // No recorded roster or versus lines. Never interrupt the selection prompt.
      if (line === 'name' || line === 'versus') return
      say(line, 4, 2)
    },
    setTimeScale(v) {
      if (scale === v) return
      scale = v
      if (world) smooth(world.frequency, Math.min(ctx.sampleRate * 0.49, 1100 + 18900 * clamp(v) ** 2), 0.055)
      for (const sound of active) if (sound.spatial) smooth(sound.src.detune, slowPitch(), 0.045)
    },
    ui(k) {
      play('fx', k, k === 'move' ? 0.18 : 0.39, 0, 1, false, false)
    },
    cue(k) {
      effect(k, k === 'impact' ? 0.82 : 0.48)
    },
    event(e, m) {
      if (!ctx) return
      const f = m.fighters['side' in e ? e.side : 0],
        p = panFor('pos' in e ? e.pos : f.pos)
      switch (e.type) {
        case 'roundIntro':
          lowHealth = false
          clearCharge(0)
          clearCharge(1)
          effect('taiko')
          if (e.final || e.round <= 2) say(e.final ? 'final' : e.round === 1 ? 'one' : 'two', 4)
          else say('ready', 4)
          break
        case 'fight':
          effect('gong', 0.44)
          say('fight', 4)
          break
        case 'step':
          effect(surfaces[arena], e.running ? 0.23 : 0.14, p, e.running ? 1.08 : 0.98)
          break
        case 'jump':
        case 'land':
        case 'dodge':
          effect(e.type, 0.35, p)
          break
        case 'chargeStart':
          charge(f)
          break
        case 'chargeCancel':
        case 'chargeFull':
          clearCharge(e.side)
          break
        case 'whoosh':
          clearCharge(e.side)
          effect(e.slot === 'punch' ? 'swish' : 'swing', 0.36 + e.power * 0.21, p, e.slot === 'heavy' ? 0.82 : 1)
          if (e.slot !== 'punch' || Math.random() < 0.17) grunt(f, 0, 0.34)
          break
        case 'specialStart':
          if (e.id === 'veil') {
            effect('cloth', 0.7, p, 0.84)
            effect('whoosh', 0.62, p, 0.61)
            effect('ash', 0.6, p, 0.8)
            chime(311, 77, 0.05, 0.62, 0.13)
          } else if (e.id === 'flare') {
            effect('ember', 0.66, p, 1.22)
            effect('taiko', 0.6, p, 1.18)
            for (let i = 0; i < 3; i++) chime(196 + 98 * i, 392 + 147 * i, 0.07 * i, 0.34, 0.075)
          } else if (e.id === 'slate') {
            effect('parry', 0.5, p, 1.24)
            effect('cloth', 0.6, p, 1.1)
            chime(1174, 1168, 0, 0.5, 0.07)
            chime(1760, 1752, 0.09, 0.42, 0.05)
          } else if (e.id === 'dusk') {
            chime(244, 52, 0, 0.73, 0.22)
            chime(488, 93, 0.11, 0.6, 0.14)
            effect('whoosh', 0.66, p, 0.73)
            effect('grab', 0.54, p, 0.69)
          } else if (e.id === 'pollen') {
            for (let i=0;i<4;i++) chime(260+110*i, 490+230*i, i*0.086, 0.31, 0.086)
            effect('cloth', 0.62, p, 0.69)
            effect('green', 0.63, p, 1.48)
          } else if (e.id === 'brass') {
            chime(183, 177, 0, 1.13, 0.19)
            chime(491, 485, 0, 0.9, 0.11)
            effect('gong', 0.78, p, 1.44)
            effect('block', 0.55, p, 0.72)
          } else if (e.id === 'rime') {
            chime(1341, 1310, 0.03, 0.53, 0.077)
            chime(1923, 2240, 0.13, 0.52, 0.064)
            effect('parry', 0.48, p, 1.69)
            effect('riser', 0.32, p, 1.38)
          } else effect(e.id, 0.75, p)
          break
        case 'hit': {
          const heavy = e.damage >= 15
          effect(
            e.star ? 'star' : e.kind === 'throw' ? 'slam' : e.slot === 'kick' ? 'kick' : heavy ? 'heavy' : 'jab',
            e.star ? 1 : heavy ? .88 : .78,
            p,
          )
          // Leave the first transient clear. Schedule the reaction on the
          // audio clock so it doesn't wait for the next display frame.
          if (!e.final && (heavy || Math.random() < 0.26)) grunt(m.fighters[e.target], e.damage >= 23 || e.star ? 2 : 1, .48, .032)
          swell = clamp(swell + 0.13 + e.combo * 0.075 + e.damage * 0.009)
          if (!e.final) {
            if (ctx.currentTime >= nextGasp && (heavy || e.combo >= 3)) {
              play('beds', e.combo >= 3 ? 'cheer' : 'gasp', 0.29)
              nextGasp = ctx.currentTime + 2
            }
          }
          break
        }
        case 'parry':
          effect('parry', 0.58, p)
          swell = 0.62
          break
        case 'block':
        case 'grab':
          effect(e.type, 0.59, p)
          break
        case 'quake':
          effect('slam', 0.65, p)
          break
        case 'down':
          effect('fall', 0.48, p)
          break
        case 'rise':
          effect('cloth', 0.26, p)
          break
        case 'energyFull':
          effect('green', 0.29, p, 0.78)
          break
        case 'notReady':
          api.ui('error')
          break
        case 'miss':
          effect('cloth', 0.18, p)
          break
        case 'lowHealth':
          lowHealth = true
          effect('step', 0.36, p)
          break
        case 'ko':
          clearCharge(0)
          clearCharge(1)
          grunt(m.fighters[e.loser], 2, 0.58)
          effect('gong', 0.52)
          play('beds', 'cheer', 0.49)
          if (e.perfect) say('perfect', 4, 1.5)
          swell = 1
          break
        case 'timeUp':
          say(e.winner === null ? 'draw' : 'time', 4)
          break
        case 'roundEnd':
          if (e.winner !== null) grunt(m.fighters[e.winner], 3, 0.57)
          break
        case 'matchEnd':
          play('beds', 'cheer', 0.44)
          break
      }
    },
    update(dt, excitement) {
      if (!ctx || !master) return
      const now = ctx.currentTime
      if (now >= captionUntil) caption = null
      if (now >= talkingUntil) {
        while (queue.length && buffers.voice) {
          const q = queue.shift()!
          if (now > q.expiry) continue
          narration = play('voice', q.key, 1)
          if (!narration) continue
          caption = lines[q.key]
          captionUntil = now + voice[q.key][1]
          talkingUntil = captionUntil + 0.105
          break
        }
      }
      smooth(master.gain, muted ? 0 : clamp(volumes.master))
      smooth(music.gain, clamp(volumes.music) * (caption ? 0.36 : 0.82), caption ? 0.035 : 0.26)
      smooth(sfx.gain, clamp(volumes.sfx) * (caption ? 0.7 : 1))
      smooth(speech.gain, clamp(volumes.voice))
      swell = Math.max(0, swell - dt * 0.45)
      song?.update(lowHealth ? 1 : excitement)
      if (crowd) {
        const level = 0.112 + 0.032 * excitement + 0.069 * swell
        smooth(crowd.gain.gain, lite ? Math.round(level * 200) / 200 : level, 0.17)
      }
      for (let i = 0; i < 2; i++) {
        const q = charges[i]
        if (!q) continue
        const u = q.fighter.charge
        if (u < 0 || u >= 1) {
          clearCharge(i)
          continue
        }
        const green = u >= 0.72 && u <= 0.86
        if (green && !q.green) effect('green', 0.31, panFor(q.fighter.pos))
        q.green = green
        smooth(q.osc.frequency, green ? 740 : u > 0.86 ? 330 : 155 + 650 * u, 0.018)
        smooth(q.gain.gain, green ? 0.12 : u > 0.86 ? 0.035 : u * 0.117)
      }
    },
  }
  return Object.assign(api, {
    section() {
      return song?.section ?? ''
    },
    loopCheck() {
      let maxStep = 0
      for (const bank of ['score', 'beds'] as const) {
        const b = buffers[bank]!
        for (const [at, d] of Object.values(banks[bank]))
          for (let c = 0; c < b.numberOfChannels; c++) {
            const a = b.getChannelData(c)
            maxStep = Math.max(
              maxStep,
              Math.abs(a[Math.round(at * b.sampleRate)] - a[Math.round((at + d) * b.sampleRate) - 1]),
            )
          }
      }
      return maxStep
    },
    audition(bank: Bank, k: string) {
      if (bank === 'voice' && Object.hasOwn(lines, k)) say(k as Call, 4)
      else play(bank, k, 0.65)
    },
    preload: api.unlock,
  })
}
