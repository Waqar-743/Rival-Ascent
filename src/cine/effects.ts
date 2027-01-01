import * as T from 'three'
import type { ArenaView, FighterId, FighterView, GameEvent, MoveKey, Stage, Vec3 } from '../contract'
import { lamp } from '../arena/lamp'
import { ambient } from '../arena/pack'
import { FIGHTERS } from '../data'
import { STAR_MIN, STAR_MAX } from '../sim'
import { lanceDistance, parry, vanish } from '../sim/powers'
import { MOTIONS, blow } from '../fighters/moves'
import { createBits } from './bits'
import { createStream, effectsSheet, type Hue } from './stream'

const { sin, cos, PI, random, max, min, hypot, floor } = Math,
  tau = PI * 2
const clamp = (x: number) => max(0, min(1, x))
const signs = [-1, 1], widths = [.09, .26]
function beatWeight(clip: string, u: number, width: number) {
  const beats = MOTIONS[clip].beats
  let k = 0
  if (beats) for (const beat of beats) k = max(k, 1 - Math.abs(u - beat.hit) / width)
  return k
}
function curve(a: number, b: number, c: number, d: number, t: number) {
  return b + .5 * t * (c - a + t * (2*a - 5*b + 4*c - d + t * (3*(b - c) + d - a)))
}
const vec = () => new T.Vector3()
/** A steady random number for flicker. */
const dice = (n: number) => {
  const x = sin(n * 127.1 + 311.7) * 43758.5453
  return x - floor(x)
}
const hueOf: Record<FighterId, Hue> = { ember: 'fire', tide: 'water', nova: 'volt', basalt: 'lava', kite: 'lime', rime: 'frost', brass: 'gold', pollen: 'rose', dusk: 'night', veil: 'sash', flare: 'dragon', slate: 'steel' }
/** What a special throws on its surroundings. */
const shineOf: Record<Hue, [number, number, number]> = {
  fire: [1, 0.4, 0.1],
  water: [0.46, 0.8, 1],
  volt: [0.62, 0.5, 1],
  lava: [1, 0.33, 0.06],
  lime: [0.78, 1, 0.55],
  frost: [0.62, 0.86, 1],
  gold: [1, 0.66, 0.22],
  rose: [1, 0.55, 0.68],
  night: [0.62, 0.5, 1],
  warm: [1, 0.8, 0.55],
  star: [0.3, 1, 0.45],
  white: [1, 1, 1],
  moon: [0.7, 0.75, 1],
  sash: [1, 0.2, 0.36],
  dragon: [1, 0.3, 0.09],
  steel: [0.8, 0.9, 1],
}
/** Loose ground of every place, as seen in sunlight. */
const grounds: Record<string, [number, number, number]> = {
  floe: [0.86, 0.9, 0.96],
  harvest: [0.46, 0.36, 0.23],
  bluff: [0.42, 0.37, 0.31],
  cinder: [0.12, 0.1, 0.095],
  relay: [0.6, 0.45, 0.31],
  falls: [0.33, 0.28, 0.2],
  spire: [0.42, 0.42, 0.43],
  fuji: [0.44, 0.42, 0.39],
  shrine: [0.42, 0.38, 0.32],
}
type Kind = 'none' | 'spark' | 'smoke' | 'dust' | 'blast' | 'splash' | 'drop' | 'flash' | 'ring' | 'halo' | 'crack' | 'mote' | 'flake' | 'glint' | 'bolt' | 'rock' | 'ice' | 'petal' | 'leaf'
const solid = (k: Kind): k is 'rock' | 'ice' | 'petal' | 'leaf' => k === 'rock' || k === 'ice' || k === 'petal' || k === 'leaf'

export function effects(stage: Stage) {
  const air = createStream(stage),
    bits = createBits(stage),
    { pen, line, ink, body, layer, cell, bolt, still, sprite, post, flat, beam, band, sweep, right, up } = air
  const light = new T.PointLight(0xffffff, 0, 8, 1.7)
  light.name = 'Lamp'
  stage.scene.add(light)
  let lite = 0
  // Wait for both cropped textures before the loader's hidden draw.
  // Activate only when this arena wins the asynchronous preview race.
  stage.scene.userData.prepareEffects = async (tier: number) => {
    const [image] = await Promise.all([effectsSheet(tier), bits.ready])
    return () => {
      lite = tier
      air.prepare(image, tier)
      bits.prepare(tier)
    }
  }
  const p = vec(),
    q = vec(),
    root = vec(),
    tip = vec(),
    center = vec(),
    lens = vec(),
    spin = new T.Quaternion(),
    lean = new T.Euler()
  const want = { at: vec(), hue: 'warm' as Hue, power: 0 },
    glow = { at: vec(), color: new T.Color(), power: 0 }
  const pool = Array.from({ length: 460 }, () => ({
    kind: 'none' as Kind,
    bolt: false,
    p: vec(),
    v: vec(),
    age: 0,
    life: 0,
    size: 0,
    grow: 0,
    angle: 0,
    turn: 0,
    r: 1,
    g: 1,
    b: 1,
    a: 1,
    heat: 0,
    hue: 'white' as Hue,
    end: vec(),
  }))
  type Bit = (typeof pool)[number]
  const REACH = 14,
    trails = [0, 1].map(() => ({
      /** where the striking hand or foot was, newest first, with the inner edge, the age and the speed */
      points: Array.from({ length: REACH }, () => ({ x: 0, y: 0, z: 0, ix: 0, iy: 0, iz: 0, age: 0, speed: 0 })),
      n: 0,
      move: '', limb: '',
      /** where the move stood in the last picture */
      u: 0,
      wet: 0,
      feet: [vec(), vec()],
      up: [0, 0],
      air: 0,
      calm: 9,
    }))
  let cursor = 0,
    dirX = 0,
    dirY = 0,
    dirZ = 0,
    clock = 0,
    dtLast = 1 / 60,
    quiet = false,
    soil = grounds.shrine,
    /** dust of that ground: a little lighter and paler than the ground itself */
    powder = soil

  // Track occupied slots, retaining the original draw order on wraparound.
  const occupied = new Uint32Array(Math.ceil(pool.length / 32))
  function particles(n: number) {
    return lite ? Math.ceil(n / (lite === 2 ? 3 : 2)) : n
  }
  function spawn(kind: Kind, o: Vec3, size: number, life: number, hue: Hue = 'white', heat = 0): Bit {
    let s = pool[cursor++ % pool.length]
    // Never throw away something that is still flying if a free one is near.
    for (let i = 0; i < 24 && s.age < s.life; i++) s = pool[cursor++ % pool.length]
    const index = (cursor - 1) % pool.length
    occupied[index >>> 5] |= 1 << (index & 31)
    s.kind = kind
    s.p.set(o.x, o.y, o.z)
    s.v.set(0, 0, 0)
    s.age = 0
    s.life = life
    s.size = size
    s.grow = 0
    s.angle = random() * tau
    s.turn = random() - 0.5
    s.r = s.g = s.b = s.a = 1
    s.hue = hue
    s.heat = heat
    return s
  }
  /** Throws a piece in any direction. rise adds to the upward part. */
  function fling(s: Bit, speed: number, rise = 0) {
    const t = random() * tau,
      y = random() * 2 - 1,
      r = Math.sqrt(1 - y * y),
      k = speed * (0.35 + 0.65 * random())
    s.v.set(cos(t) * r * k, y * k + rise, sin(t) * r * k)
    return s
  }
  function shade(s: Bit, r: number, g: number, b: number, a = 1) {
    s.r = r
    s.g = g
    s.b = b
    s.a = a
    return s
  }
  function shine(o: Vec3, hue: Hue, power: number) {
    if (power <= want.power) return
    want.at.set(o.x, o.y, o.z)
    want.hue = hue
    want.power = power
  }

  // ------------------------------------------------------------- everyday contact
  function dust(o: Vec3, count: number) {
    const big = count > 10,
      n = big ? (lite || stage.scene.userData.emergency ? 2 : stage.quality === 'low' ? 4 : 7) : count > 4 ? 2 : 1
    for (let i = 0; i < n; i++) {
      const t = random() * tau,
        s = shade(spawn('dust', o, big ? 0.62 + 0.5 * random() : 0.34 + 0.2 * random(), big ? 0.95 : 0.6), powder[0], powder[1], powder[2], big ? 0.42 : 0.3)
      s.p.x += cos(t) * (big ? 0.24 : 0.08)
      s.p.z += sin(t) * (big ? 0.24 : 0.08)
      s.p.y = 0
      s.v.set(cos(t), 0, sin(t)).multiplyScalar(big ? 1.1 : 0.35)
      s.grow = 0.9
    }
    if (big && !lite && !stage.scene.userData.emergency)
      for (let i = 0; i < 6; i++) {
        const s = fling(shade(spawn('rock', o, 0.008 + 0.014 * random(), 0.7), soil[0], soil[1], soil[2]), 1.5, 1.3)
        s.p.y = 0.03
      }
  }
  function petals(o: Vec3) {
    for (let j = 0; j < 13; j++) {
      const s = shade(spawn('petal', o, 0.035 + random() * 0.025, 2.1), 0.86, 0.36 + 0.2 * random(), 0.46)
      fling(s, 0.7, 0.75)
      s.p.y = 0.05
    }
  }
  function sparks(o: Vec3, n: number, hue: Hue, speed: number, heat = 1.5, size = 0.016, life = 0.42) {
    if (lite) n = particles(n)
    else if (stage.scene.userData.emergency) n = Math.ceil(n / 2)
    for (let i = 0; i < n; i++) fling(spawn('spark', o, size * (0.6 + 0.8 * random()), life * (0.45 + 0.8 * random()), hue, heat), speed, speed * 0.18)
  }
  function smoke(o: Vec3, n: number, r: number, g: number, b: number, a: number, size: number, life: number, speed: number, rise = 0.3) {
    if (lite || stage.quality === 'low') n = Math.ceil(n / (lite === 2 ? 4 : lite || stage.scene.userData.emergency ? 3 : 2))
    for (let i = 0; i < n; i++) {
      const s = shade(fling(spawn('smoke', o, size * (0.7 + 0.6 * random()), life * (0.7 + 0.6 * random())), speed, rise), r, g, b, a)
      s.grow = 1.5
    }
  }
  /** Sweat knocked off by a blow. */
  function sweat(o: Vec3, n: number, speed: number, dir?: Vec3) {
    for (let i = 0; i < n; i++) {
      const s = shade(fling(spawn('drop', o, 0.007 + 0.014 * random() ** 2, 0.55, 'white', 0.8), speed * (dir ? 0.6 : 1), 0.9), 0.7, 0.76, 0.8, 0.8)
      // It flies on in the direction of the blow.
      if (dir) s.v.addScaledVector(dir as T.Vector3, speed * (0.25 + 0.75 * random()))
    }
  }
  function burst(o: Vec3, hue: Hue, big = false, guard = false, jab = false, id?: FighterId, star = false, dir?: Vec3) {
    lens.subVectors(stage.camera.position, o).normalize()
    p.set(o.x, o.y, o.z).addScaledVector(lens, 0.02)
    const low = lite || stage.quality === 'low'
    if (!quiet) {
      const s = spawn('flash', p, big ? (guard ? 1.1 : star ? 1.14 : 1.25) : jab ? 0.64 : guard ? 0.6 : 0.85, big ? 0.17 : 0.105, hue, big ? (guard ? 2 : 1.25) : 1.35)
      s.bolt = big && !guard
      s.turn *= 0.2
      shine(p, hue, big ? 17 : 6)
      if (glow.power < (big ? 14 : 5)) {
        glow.power = big ? 14 : 5
        glow.at.copy(p)
        glow.color.fromArray(shineOf[hue])
      }
    }
    if (guard) {
      sparks(p, low ? 4 : big ? 26 : 9, hue, big ? 4.4 : 3, 1.6, 0.013, 0.3)
      spawn('ring', p, big ? 1.5 : 0.62, big ? 0.34 : 0.2, hue, big ? 1 : 0.6)
      smoke(p, 2, 0.6, 0.58, 0.55, 0.16, 0.2, 0.5, 0.5)
      return
    }
    sweat(o, low ? 5 : big ? 30 : jab ? 10 : 20, big ? 3.8 : jab ? 2.3 : 3, dir)
    smoke(o, big ? 4 : 2, 0.62, 0.59, 0.55, big ? 0.24 : 0.16, big ? 0.34 : 0.2, 0.62, 0.65)
    if (!big) {
      if (!jab) {
        sparks(p, low ? 3 : 7, hue, 2.6, 1.2, 0.011, 0.24)
        if (!quiet) spawn('ring', p, 0.95, 0.2, 'white', 0.42)
      }
      return
    }
    if (!quiet) {
      spawn('ring', p, star ? 1.48 : 1.92, star ? 0.23 : 0.31, hue, star ? 0.85 : 1.1)
      spawn('halo', o, star ? 1.8 : 2.25, star ? 0.36 : 0.45, hue, star ? 0.65 : 0.9).p.y = 0.03
    }
    sparks(p, low ? 10 : star ? 34 : 24, hue, 6, 1.9, 0.02, 0.5)
    if (star || !id) return
    switch (id) {
      case 'ember':
        for (let i = 0; i < particles(3); i++) {
          const s = shade(fling(spawn('blast', i ? o : p, i ? 0.68 + 0.24 * random() : 1.02, i ? 0.78 : 0.68, 'fire', 1.9), i ? 1 : 0.1, 0.35), 0.09, 0.082, 0.078, 0.94)
          s.grow = 0.35
        }
        for (let i = 0; i < particles(34); i++) fling(spawn('mote', o, 0.018 + 0.02 * random(), 0.9 + 0.8 * random(), 'fire', 2.4), 2.6, 1.5)
        break
      case 'tide':
        for (let i = 0; i < 5; i++) {
          const t = (i * tau) / 5,
            s = shade(spawn('splash', o, 1.02 + 0.54 * random(), 0.62 + 0.2 * random(), 'white', 0.3), 0.42, 0.58, 0.63, 0.8)
          s.p.set(o.x + cos(t) * 0.24, i % 2 ? 0 : o.y - 0.5, o.z + sin(t) * 0.24)
        }
        for (let i = 0; i < particles(54); i++) shade(fling(spawn('drop', o, 0.012 + 0.03 * random() ** 2, 0.9, 'white', 1), 4.4, 2), 0.5, 0.74, 0.82, 0.9)
        smoke(o, 4, 0.72, 0.84, 0.9, 0.13, 0.5, 0.9, 1.3)
        break
      case 'nova':
        for (let i = 0; i < 4; i++) {
          const s = spawn('bolt', o, 0.55 + 0.3 * random(), 0.3 + 0.12 * i * random(), 'volt', 2.4)
          s.p.set(o.x + (random() - 0.5) * 0.3, 0.02, o.z + (random() - 0.5) * 0.3)
          s.end.set(o.x + (random() - 0.5) * 1.6, 5.4, o.z + (random() - 0.5) * 1.6)
        }
        for (let i = 0; i < 9; i++) {
          const s = spawn('bolt', o, 0.26, 0.16 + 0.2 * random(), 'volt', 1.9),
            t = random() * tau
          s.end.set(o.x + cos(t) * (0.6 + 0.7 * random()), max(0.03, o.y + (random() - 0.6) * 1.5), o.z + sin(t) * (0.6 + 0.7 * random()))
        }
        break
      case 'basalt':
        for (let i = 0; i < particles(22); i++) shade(fling(spawn('rock', o, 0.03 + 0.07 * random(), 1.3), 3.4, 2.4), i % 5 ? 0.13 : 1.5, 0.11, 0.1)
        break
      case 'kite':
        for (let i = 0; i < particles(26); i++) shade(fling(spawn('leaf', o, 0.05 + 0.04 * random(), 1.7), 4.4, 1.6), 0.1 + 0.12 * random(), 0.26, 0.025)
        smoke(o, 6, 0.8, 0.83, 0.76, 0.22, 0.5, 0.9, 1.9)
        break
      case 'rime':
        for (let i = 0; i < particles(30); i++) shade(fling(spawn('ice', o, 0.03 + 0.09 * random() ** 2, 1.35), 3.8, 2), 0.72, 0.9, 1)
        smoke(o, 5, 0.86, 0.94, 1, 0.2, 0.55, 1.2, 1.2, 0.05)
        for (let i = 0; i < particles(18); i++) fling(spawn('flake', o, 0.012 + 0.018 * random(), 1.5, 'white', 0.7), 1.9, 0.6)
        break
      case 'pollen':
        for (let i = 0; i < particles(46); i++) shade(fling(spawn('petal', o, 0.06 + 0.06 * random(), 2.1), 3.3, 1.5), 0.8, 0.05 + 0.2 * random(), 0.2 + 0.18 * random())
        smoke(o, 5, 0.95, 0.74, 0.42, 0.26, 0.5, 1.1, 1.2)
        for (let i = 0; i < particles(24); i++) fling(spawn('mote', o, 0.02, 1.4, 'gold', 1.6), 1.9, 0.7)
        break
      case 'brass':
        for (let i = 0; i < 3; i++) spawn('ring', p, 1.7 + i * 0.8, 0.4 + 0.12 * i, 'gold', 1.2).age = -0.05 * i
        for (let i = 0; i < 8; i++) fling(spawn('glint', o, 0.32 + 0.3 * random(), 0.42, 'gold', 1.6), 1.6)
        break
      case 'veil':
        // black smoke, torn open by strips of red silk
        smoke(o, 5, 0.05, 0.045, 0.055, 0.42, 0.5, 0.8, 2.3)
        for (let i = 0; i < particles(26); i++) shade(fling(spawn('petal', o, 0.05 + 0.07 * random(), 1.9), 3.7, 1.7), 0.62, 0.02 + 0.03 * random(), 0.07)
        for (let i = 0; i < 6; i++) fling(spawn('glint', o, 0.12 + 0.2 * random(), 0.5, 'sash', 1.7), 2)
        break
      case 'flare':
        for (let i = 0; i < 3; i++) {
          const s = shade(fling(spawn('blast', i ? o : p, i ? 0.95 + 0.4 * random() : 1.7, i ? 0.9 : 0.75, 'dragon', 2.5), i ? 1.3 : 0.1, 0.3), 0.1, 0.05, 0.04, 0.88)
          s.grow = 0.4
        }
        for (let i = 0; i < particles(44); i++) fling(spawn('mote', o, 0.016 + 0.022 * random(), 0.9 + 0.9 * random(), 'dragon', 2.6), 3.6, 1.2)
        for (let i = 0; i < 2; i++) spawn('ring', p, 2.1 + 0.9 * i, 0.38 + 0.12 * i, 'dragon', 1.2).age = -0.05 * i
        break
      case 'slate':
        for (let i = 0; i < 3; i++) spawn('ring', p, 1.5 + i * 0.9, 0.28 + 0.1 * i, 'steel', 1.3).age = -0.045 * i
        sparks(p, 46, 'steel', 7.5, 2.2, 0.022, 0.55)
        for (let i = 0; i < 7; i++) fling(spawn('glint', o, 0.2 + 0.34 * random(), 0.4, 'steel', 1.7), 2.2)
        smoke(o, 4, 0.5, 0.54, 0.6, 0.24, 0.45, 0.9, 1.4)
        break
      case 'dusk':
        smoke(o, 7, 0.05, 0.035, 0.09, 0.62, 0.55, 1.1, 1.5)
        for (let i = 0; i < 8; i++) fling(spawn('glint', o, 0.08 + 0.16 * random(), 0.6, 'night', 1.8), 2)
    }
  }
  function event(e: GameEvent, actor?: FighterView) {
    switch (e.type) {
      case 'step':
      case 'jump':
      case 'land':
      case 'down':
      case 'dodge':
        dust(e.pos, e.type === 'step' ? 4 : 15)
        break
      case 'hit': {
        const power = e.slot === 'special' && !!actor
        burst(e.pos, e.star ? 'star' : power ? hueOf[actor!.id] : 'warm', e.star || power, false, e.slot === 'punch', power ? actor!.id : undefined, e.star, e.dir)
        break
      }
      case 'parry':
      case 'block':
        burst(e.pos, e.type === 'parry' ? 'frost' : 'white', e.type === 'parry', true)
        break
      case 'quake': {
        p.set(e.pos.x, 0.03, e.pos.z)
        spawn('crack', p, 1.75, 2.6, 'lava', 1.7)
        spawn('halo', p, 3.1, 0.6, 'lava', 1)
        const clouds = particles(13)
        for (let i = 0; i < clouds; i++) {
          const t = (i * tau) / clouds,
            d = shade(spawn('dust', p, (1.35 + 0.8 * random()) * (lite ? .7 : 1), 1.5), powder[0], powder[1], powder[2], 0.62)
          d.p.set(p.x + cos(t) * 0.4, 0, p.z + sin(t) * 0.4)
          d.v.set(cos(t) * 2.7, 0, sin(t) * 2.7)
          d.grow = 0.8
        }
        for (let i = 0; i < particles(30); i++) shade(fling(spawn('rock', p, 0.02 + random() ** 2 * 0.1, 1.5), 3, 3.4), i % 6 ? soil[0] * 0.6 : 1.5, i % 6 ? soil[1] * 0.6 : 0.1, i % 6 ? soil[2] * 0.6 : 0.08)
        shine(p, 'lava', 22)
      }
    }
  }
  function begin(t: number, reduced: boolean) {
    clock = t
    quiet = reduced
    want.power = 0
    air.begin()
    bits.begin(t)
  }
  /** Soft darkness where the body keeps the sky off the ground. */
  function shadow(view: FighterView) {
    if (!view.root.visible) return
    const wide = view.id === 'basalt' ? 1.22 : 1
    layer(0)
    air.contact()
    view.socket('hips', center)
    ink(clamp(1.35 - center.y * 0.75) * (lite === 2 ? 1.1 : 0.8), 0)
    flat(center.x, 0.012, center.z, (lite === 2 ? 1.04 : lite ? .9 : .95) * wide)
    for (let i = 0; i < 2; i++) {
      view.socket(i ? 'footL' : 'footR', center)
      const k = clamp((0.42 - center.y) / 0.3)
      if (!k) continue
      ink(0.85 * k, 0)
      flat(center.x + 0.055 * sin(view.root.rotation.y), 0.015, center.z + 0.055 * cos(view.root.rotation.y), (lite ? .325 : .27) * wide)
    }
  }
  /** Little things that hang round a fighter in the menus. */
  function motif(v: FighterView, dt: number) {
    if (random() > dt * 34) return
    const o = v.root.position,
      t = random() * tau
    q.set(o.x + cos(t) * (0.45 + 0.35 * random()), o.y + 0.1 + random() * 1.5, o.z + sin(t) * (0.45 + 0.35 * random()))
    let s: Bit
    switch (v.id) {
      case 'tide':
        shade(spawn('drop', q, 0.012 + 0.014 * random(), 0.8, 'white', 1), 0.5, 0.75, 0.82, 0.85).v.set(0, 0.4, 0)
        return
      case 'basalt':
        shade(spawn('rock', q, 0.012 + 0.03 * random(), 1.5), random() < 0.25 ? 1.6 : 0.14, 0.12, 0.11).v.set(0, 1.5, 0)
        return
      case 'kite':
        s = shade(spawn('leaf', q, 0.05 + 0.03 * random(), 2), 0.12, 0.27, 0.03)
        break
      case 'pollen':
        s = shade(spawn('petal', q, 0.05 + 0.03 * random(), 2), 0.82, 0.13, 0.29)
        break
      case 'rime':
        s = spawn('flake', q, 0.012 + 0.014 * random(), 1.8, 'white', 0.7)
        break
      case 'nova':
        spawn('bolt', q, 0.12, 0.1, 'volt', 1.4).end.set(q.x + (random() - 0.5) * 0.6, q.y + (random() - 0.5) * 0.7, q.z + (random() - 0.5) * 0.6)
        return
      case 'veil':
        if (random() < 0.6) {
          s = shade(spawn('smoke', q, 0.2 + 0.16 * random(), 1.6), 0.09, 0.08, 0.1, 0.2)
          s.p.y = o.y + 0.12 + 0.3 * random()
          s.grow = 1.4
        } else s = shade(spawn('petal', q, 0.035 + 0.03 * random(), 1.9), 0.6, 0.02, 0.07)
        break
      case 'flare':
        s = spawn('mote', q, 0.012 + 0.012 * random(), 1.5, 'dragon', 2.2)
        break
      case 'slate':
        if (random() < 0.5) return
        s = spawn('glint', q, 0.08 + 0.12 * random(), 0.8, 'steel', 1.2)
        break
      case 'brass':
      case 'dusk':
        s = spawn('glint', q, 0.1 + 0.16 * random(), 0.9, hueOf[v.id], 1.3)
        break
      default:
        s = spawn('mote', q, 0.012 + 0.012 * random(), 1.6, 'fire', 2)
    }
    s.v.set((random() - 0.5) * 0.4, 0.35, (random() - 0.5) * 0.4)
  }

  // ------------------------------------------------------------- specials
  /** Winds a band round o: radius, height and angle run from the first to the second value. */
  function coil(o: Vec3, r0: number, r1: number, y0: number, y1: number, start: number, length: number, width: number, k: number, wobble = 0, n = 30) {
    if (lite) n = Math.ceil(n * .55)
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1),
        t = start + length * u,
        r = r0 + (r1 - r0) * u + wobble * 0.7 * sin(t * 2.3 - clock * 5)
      line.x[i] = o.x + cos(t) * r
      line.y[i] = o.y + y0 + (y1 - y0) * u + wobble * sin(t * 3 + clock * 7)
      line.z[i] = o.z + sin(t) * r
      line.w[i] = width * (0.35 + 0.65 * sin(PI * u))
      line.k[i] = k * min(1, u * 5, (1 - u) * 5)
    }
    band(n, -clock * 1.3 + start, (length * r0) / n / 1.1)
  }
  function flame(x: number, y: number, z: number, h: number, seed: number, k: number) {
    ink(k, 0.45, 1.5, 'fire', 0.2)
    body(0.03, 0.02, 0.016)
    cell('flame', clock * 24 + seed * 5.3, true)
    post(x, y - 0.13 * h, z, h * 0.72, h * 1.2, dice(seed) > 0.5)
  }
  /** Black crackling line between two points; the picture jumps, it does not melt. */
  function arc(A: Vec3, B: Vec3, w: number, n: number, k: number, heat: number) {
    cell('bolt', dice(n + 0.1) * 15.99)
    still()
    ink(k, 1, heat, 'volt')
    beam(A, B, w)
  }
  function place(o: Vec3, big: number, t: number, r: number, y: number, out: T.Vector3) {
    out.set(o.x + cos(t) * r * big, o.y + y, o.z + sin(t) * r * big)
  }
  /** What gathers round a fighter before the strike. k 0..1 */
  function aura(v: FighterView, k: number, no: number) {
    const id = v.id,
      hue = hueOf[id],
      o = v.root.position,
      big = id === 'basalt' ? 1.3 : id === 'brass' ? 1.12 : 1
    lens.subVectors(stage.camera.position, o)
    lens.y = 0
    lens.normalize()
    root.set(o.x, 0.9, o.z)
    shine(root, hue, (id === 'nova' ? 3 + 5 * dice(floor(clock * 24)) : 8 + sin(clock * 17)) * k)
    // Light pools on the ground.
    layer(0)
    cell('dot')
    ink(0.55 * k, 1)
    const [r, g, b] = shineOf[hue]
    pen.r = r * 0.8
    pen.g = g * 0.8
    pen.b = b * 0.8
    flat(o.x, 0.02, o.z, 1.7 * big * (0.6 + 0.4 * k))
    switch (id) {
      case 'ember':
        layer(2)
        for (let row = 0; row < (lite ? 1 : 2); row++)
          for (let j = 0; j < 9; j++) {
            const t = ((j + row * 0.5) * tau) / 9 + 0.15 * sin(clock * 2 + j)
            place(o, big, t, row ? 0.62 : 0.9, 0, root)
            flame(root.x, 0, root.z, (0.62 + 0.3 * sin(clock * 5 + j * 2.4) + 0.34 * ((j * 7 + row) % 3)) * (row ? 0.8 : 1) * k, j + row * 9, min(1, k * 1.4))
          }
        cell('wisp')
        ink(0.42 * k, 1, 1.2, 'fire')
        for (let j = 0; j < 2; j++) coil(o, 0.78, 0.4, 0.1, 2, clock * 5 + j * PI, 5, 0.26, 1)
        if (random() < dtLast * 90) {
          place(o, big, random() * tau, 0.8 * random() + 0.1, 0.1 + 0.8 * random(), root)
          spawn('mote', root, 0.012 + 0.018 * random(), 1.1, 'fire', 2.3).v.set((random() - 0.5) * 0.8, 1.7 + random(), (random() - 0.5) * 0.8)
        }
        if (random() < dtLast * 14) {
          place(o, big, random() * tau, 0.5, 1.2, root)
          const s = shade(spawn('smoke', root, 0.4, 1.2), 0.07, 0.065, 0.06, 0.3)
          s.v.set(0, 1.3, 0)
          s.grow = 1.6
        }
        break
      case 'tide':
        layer(1)
        cell('stream')
        ink(0.86 * k, 0, 0.85, 'white')
        body(0.07, 0.3, 0.38)
        for (let j = 0; j < 4; j++) coil(o, 1.02 - 0.08 * j, 0.62, 0.12 + 0.3 * j, 0.75 + 0.42 * j, clock * 4.6 + j * 1.7, 4.9, 0.27, 1, 0.06)
        ink(0.62 * k, 0.15, 0.2, 'white', 0.1)
        body(0.34, 0.5, 0.55)
        for (let j = 0; j < 6; j++) {
          place(o, big, (j * tau) / 6 + clock * 0.6, 0.92, 0, root)
          cell('splash', (clock * 20 + j * 4.7) % 15)
          post(root.x, -0.05, root.z, 0.62, 0.62, j % 2 > 0)
        }
        if (random() < dtLast * 80) {
          const t = random() * tau
          place(o, big, t, 0.9, 0.3 + 1.5 * random(), root)
          shade(spawn('drop', root, 0.01 + 0.018 * random(), 0.6, 'white', 1), 0.5, 0.75, 0.82, 0.9).v.set(cos(t) * 1.3 - sin(t) * 1.8, 0.9, sin(t) * 1.3 + cos(t) * 1.8)
        }
        break
      case 'nova': {
        const beat = floor(clock * 20)
        layer(2)
        for (let j = 0; j < 7; j++) {
          const n = beat * 9 + j,
            t = dice(n) * tau
          place(o, big, t, 1.05, 0.01, root)
          place(o, big, t + 0.8 * (dice(n + 0.3) - 0.5), 0.26, (0.5 + 1.35 * dice(n + 0.6)) * k, tip)
          arc(root, tip, 0.34, n, k * (0.55 + 0.45 * dice(n + 0.8)), 2.3)
          cell('dot')
          ink(0.7 * k, 1, 1.2, 'volt')
          flat(root.x, 0.022, root.z, 0.26)
        }
        for (let j = 0; j < 5; j++) {
          const n = beat * 13 + j + 0.37,
            t = dice(n) * tau,
            y = 0.25 + 1.35 * dice(n + 0.2)
          place(o, big, t, 0.36, y, root)
          place(o, big, t + 1.3, 0.4, y + 0.6 * (dice(n + 0.5) - 0.5), tip)
          arc(root, tip, 0.2, n + 0.6, k * 0.9, 2)
        }
        cell('dot')
        ink(0.4 * k * (0.6 + 0.4 * dice(beat)), 1, 0.9, 'volt')
        root.set(o.x, o.y + 1, o.z)
        sprite(root, 2.6)
        if (random() < dtLast * 40) sparks(root, 1, 'volt', 2.4, 1.6, 0.012, 0.4)
        break
      }
      case 'basalt':
        for (let j = 0; j < 12; j++) {
          const t = (j * tau) / 12 + clock * (0.5 + 0.16 * (j % 3)),
            y = (0.2 + 0.34 * (j % 5)) * k + 0.07 * sin(clock * 3 + j * 1.7),
            s = (0.09 + 0.05 * (j % 3)) * min(1, k * 1.5),
            hot = j % 3 === 0
          place(o, big, t, 0.86 + 0.12 * sin(j * 5), y, root)
          spin.setFromEuler(lean.set(clock * (0.7 + 0.1 * j), j * 2.1 + clock * 0.4, j))
          bits.loose('rock', root.x, root.y, root.z, spin, s * 1.25, s, s * 0.95, hot ? 1.6 : 0.13, hot ? 0.11 : 0.115, hot ? 0.09 : 0.105)
        }
        layer(0)
        cell('crack')
        ink(0.95 * k, 0, 1.5 + 0.35 * sin(clock * 9), 'lava')
        body(0.02, 0.018, 0.016)
        flat(o.x, 0.024, o.z, 1.5 * k, 0.6)
        flat(o.x, 0.025, o.z, 1.2 * k, 2.5)
        if (random() < dtLast * 26) {
          const t = random() * tau
          place(o, big, t, 0.9, 0, root)
          shade(spawn('dust', root, 0.7, 0.9), powder[0], powder[1], powder[2], 0.4).v.set(cos(t) * 0.7, 0, sin(t) * 0.7)
        }
        if (random() < dtLast * 40) {
          place(o, big, random() * tau, 0.9, 0.05, root)
          spawn('mote', root, 0.014, 1, 'lava', 2.2).v.set(0, 1.5, 0)
        }
        break
      case 'kite':
        layer(1)
        cell('wisp')
        ink(0.3 * k, 0.2, 0.3, 'lime')
        body(0.78, 0.82, 0.74)
        for (let j = 0; j < 4; j++) coil(o, 0.45 + 0.1 * (j % 3), 1.05, 0.04, 2.2, clock * 9 + (j * tau) / 4, 5.4, 0.36, 1, 0.03, 34)
        ink(0.5 * k, 0, 0, 'white', 0.13)
        body(powder[0], powder[1], powder[2])
        for (let j = 0; j < 9; j++) {
          place(o, big, (j * tau) / 9 + clock * 5, 0.76, 0, root)
          cell('dust', 4 + ((clock * 9 + j * 2.3) % 7))
          post(root.x, -0.03, root.z, 1.2, 0.62, j % 2 > 0)
        }
        for (let j = 0; j < particles(34); j++) {
          const w = (clock * 0.55 + j * 0.618) % 1,
            t = clock * (6 + (j % 4)) + j * 2.4,
            s = 0.07 * k * min(1, w * 6, (1 - w) * 6)
          place(o, big, t, 0.42 + 0.6 * w, 0.1 + 2.1 * w, root)
          spin.setFromEuler(lean.set(clock * 7 + j, t, clock * 5 + j * 2))
          bits.loose('leaf', root.x, root.y, root.z, spin, s, s, s, 0.09 + 0.1 * dice(j), 0.25, 0.025)
        }
        break
      case 'rime':
        for (let j = 0; j < 16; j++) {
          const t = (j * tau) / 16 + 0.2 * (j % 2),
            h = (0.36 + 0.42 * dice(j)) * clamp(k * 1.5 - 0.4 * dice(j + 9))
          place(o, big, t, 0.76, -0.03, root)
          place(o, big, t + 0.1 * (dice(j + 3) - 0.5), 0.95 + 0.18 * dice(j + 5), h, tip)
          bits.grown('ice', root, tip, (0.055 + 0.05 * dice(j + 2)) * k, j, 0.66, 0.86, 1)
        }
        for (let j = 0; j < 6; j++) {
          const t = clock * 2.6 + (j * tau) / 6,
            y = 1.05 + 0.25 * sin(t * 2 + j)
          place(o, big, t, 0.62, y, root)
          place(o, big, t + 0.12, 0.6, y + 0.34, tip)
          bits.grown('ice', root, tip, 0.045 * k, t, 0.75, 0.92, 1)
        }
        layer(0)
        cell('crack')
        ink(0.5 * k, 0.2, 0.5, 'frost')
        body(0.9, 0.95, 1)
        flat(o.x, 0.024, o.z, 1.5 * k, 1.1)
        if (random() < dtLast * 26) {
          const t = random() * tau
          place(o, big, t, 0.7, 0.16, root)
          const s = shade(spawn('smoke', root, 0.42, 1.3), 0.85, 0.93, 1, 0.17)
          s.v.set(cos(t) * 0.35, 0.05, sin(t) * 0.35)
          s.grow = 1
        }
        if (random() < dtLast * 40) {
          place(o, big, random() * tau, 0.9, 1.9 * random(), root)
          fling(spawn('flake', root, 0.01 + 0.014 * random(), 1.2, 'white', 0.8), 0.5, 0.3)
        }
        break
      case 'pollen':
        for (let ring = 0; ring < 3; ring++)
          for (let j = 0; j < 9; j++) {
            const t = ((j + ring * 0.5) * tau) / 9 + clock * 0.35,
              open = clamp(k * 1.6 - ring * 0.25)
            place(o, big, t, 0.24 + 0.14 * (2 - ring), 0.02, root)
            bits.leaned('petal', root.x, root.y, root.z, PI / 2 - t, 1.32 - 0.36 * ring + 0.05 * sin(clock * 4 + j), (0.62 + 0.1 * ring) * open, 0.46 * open, 0.8, 0.055 + 0.07 * ring, 0.2 + 0.07 * ring)
          }
        if (random() < dtLast * 70) {
          place(o, big, random() * tau, 0.6 * random(), 0.1 + random(), root)
          fling(spawn('mote', root, 0.013 + 0.012 * random(), 1.6, random() < 0.6 ? 'gold' : 'rose', 1.8), 0.4, 0.7)
        }
        if (random() < dtLast * 26) {
          const t = random() * tau
          place(o, big, t, 0.8, 0.2, root)
          shade(spawn('petal', root, 0.06 + 0.04 * random(), 1.8), 0.82, 0.15, 0.3).v.set(-sin(t) * 1.5, 1.7, cos(t) * 1.5)
        }
        break
      case 'brass':
        bits.ring(no, o.x, 0, o.z, 0.98, k)
        layer(2)
        cell('wisp')
        ink(0.8 * k, 1, 1.4, 'gold')
        for (let j = 0; j < 3; j++) coil(o, 1.25, 1.05, 0.12 + 0.75 * j, 0.2 + 0.75 * j, (j % 2 ? -1 : 1) * clock * 3 + j * 2, 5.4, 0.1, 1)
        if (random() < dtLast * 16) {
          place(o, big, random() * tau, 1, 0.2 + 1.8 * random(), root)
          spawn('glint', root, 0.2 + 0.25 * random(), 0.35, 'gold', 1.6)
        }
        break
      case 'veil':
        layer(1)
        cell('wisp')
        ink(0.85 * k, 0, 0.12, 'sash')
        body(0.035, 0.03, 0.04)
        for (let j = 0; j < 5; j++) coil(o, 1.05, 0.34, 0.04, 1.95, clock * 6 + (j * tau) / 5, 5, 0.42, 1, 0.05)
        // one red thread inside the smoke
        layer(2)
        ink(0.95 * k, 1, 1.7, 'sash')
        for (let j = 0; j < 2; j++) coil(o, 0.92, 0.46, 0.1, 1.85, clock * 7.5 + j * PI, 6.4, 0.085, 1, 0.05, 40)
        if (random() < dtLast * 46) {
          const t = random() * tau
          place(o, big, t, 0.75, 0.15, root)
          const s = shade(spawn('smoke', root, 0.4, 1), 0.06, 0.055, 0.07, 0.42)
          s.v.set(-sin(t) * 0.9, 0.5, cos(t) * 0.9)
          s.grow = 1.2
        }
        break
      case 'flare':
        layer(2)
        // two tails of fire climb round him and cross in front of the chest
        for (let j = 0; j < 2; j++) {
          cell('stream')
          ink(0.62 * k, 0.55, 1.5, 'dragon')
          body(0.09, 0.03, 0.02)
          coil(o, 0.95, 0.42, 0.05, 1.9, (j ? -1 : 1) * clock * 5.5 + j * PI, j ? -5.6 : 5.6, 0.24, 1, 0.05, 36)
        }
        for (let j = 0; j < 8; j++) {
          const t = (j * tau) / 8 + clock * 1.4
          place(o, big, t, 0.86, 0, root)
          flame(root.x, 0, root.z, (0.36 + 0.2 * sin(clock * 6 + j * 2)) * k, j, min(1, k * 1.3))
        }
        if (random() < dtLast * 80) {
          place(o, big, random() * tau, 0.9 * random(), 0.1 + random(), root)
          spawn('mote', root, 0.012 + 0.016 * random(), 1, 'dragon', 2.4).v.set((random() - 0.5) * 0.9, 1.9 + random(), (random() - 0.5) * 0.9)
        }
        break
      case 'slate':
        // One cold ring on the ground: everything about him is measured.
        layer(0)
        cell('ring')
        ink(0.8 * k, 1, 1, 'steel')
        flat(o.x, 0.025, o.z, 0.85 + 0.12 * sin(clock * 6), clock * 0.5)
        if (random() < dtLast * 14) {
          place(o, big, random() * tau, 0.8, 0.2 + 1.6 * random(), root)
          spawn('glint', root, 0.14 + 0.2 * random(), 0.32, 'steel', 1.6)
        }
        break
      case 'dusk':
        // The moon rises behind the fighter, wherever the lens stands.
        root.set(o.x - lens.x * 0.7, o.y + 1.3, o.z - lens.z * 0.7)
        layer(1)
        cell('dot')
        ink(0.62 * k, 0.35, 0.5, 'night')
        sprite(root, 4.2 * k)
        cell('moon')
        ink(k, 0, 1.5, 'moon')
        sprite(root, 2.05 * (0.5 + 0.5 * k), 2.05 * (0.5 + 0.5 * k), 0.5)
        cell('wisp')
        ink(0.74 * k, 0, 0.4, 'night')
        body(0.03, 0.02, 0.06)
        for (let j = 0; j < 4; j++) coil(o, 0.95, 0.5, 0.05, 1.9, clock * 4.4 + (j * tau) / 4, 4.8, 0.34, 1, 0.04)
        if (random() < dtLast * 9) {
          place(o, big, random() * tau, 0.5 + 0.6 * random(), 2 * random(), root)
          spawn('glint', root, 0.06 + 0.1 * random(), 0.7, 'night', 1.4)
        }
    }
  }
  /** Dust where a foot comes back to the ground after a kick, and under a body that takes off or lands. */
  function steps(v: FighterView, tr: (typeof trails)[number], busy: boolean, dt: number) {
    tr.calm = busy ? 0 : tr.calm + dt
    if (dt <= 0) return
    for (let s = 0; s < 2; s++) {
      const foot = v.socket(s ? 'footR' : 'footL', tr.feet[s])
      if (foot.y > 0.34) tr.up[s] = 1
      else if (tr.up[s] && foot.y < 0.17) {
        tr.up[s] = 0
        if (tr.calm < 0.5) dust(foot, 5)
      }
    }
    const low = min(tr.feet[0].y, tr.feet[1].y)
    q.addVectors(tr.feet[0], tr.feet[1]).multiplyScalar(0.5)
    if (!tr.air && low > 0.24) {
      tr.air = 1
      if (busy) dust(q, 5)
    } else if (tr.air && low < 0.15) {
      tr.air = 0
      if (tr.calm < 0.5) dust(q, 12)
    }
  }
  /** Air torn open by a fast hand or foot. */
  function trail(v: FighterView, tr: (typeof trails)[number], swift: boolean, hue: Hue, foot: boolean, dt: number) {
    const life = swift ? 0.3 : foot ? 0.25 : 0.17,
      pts = tr.points
    if (dt > 0) {
      for (let j = 0; j < tr.n; j++) pts[j].age += dt
      while (tr.n && pts[tr.n - 1].age > life) tr.n--
    }
    if (tr.n < 3) return
    const tone = shineOf[hueOf[v.id]],
      fine = lite === 2 ? 2 : lite ? 3 : 5,
      count = min(64, (tr.n - 1) * fine + 1)
    for (let l = 0; l < count; l++) {
      const j = min(tr.n - 2, floor(l / fine)),
        t = l / fine - j,
        a = pts[max(0, j - 1)],
        b = pts[j],
        c = pts[j + 1],
        d = pts[min(tr.n - 1, j + 2)]
      // Round curve through the few pictures a fast kick lasts.
      line.x[l] = curve(a.x, b.x, c.x, d.x, t)
      line.y[l] = curve(a.y, b.y, c.y, d.y, t)
      line.z[l] = curve(a.z, b.z, c.z, d.z, t)
      line.ix[l] = curve(a.ix, b.ix, c.ix, d.ix, t)
      line.iy[l] = curve(a.iy, b.iy, c.iy, d.iy, t)
      line.iz[l] = curve(a.iz, b.iz, c.iz, d.iz, t)
      const age = 1 - (b.age + (c.age - b.age) * t) / life,
        speed = b.speed + (c.speed - b.speed) * t
      line.k[l] = clamp(age) ** 1.2 * clamp((speed - 2.2) / (foot ? 5 : 4)) * min(1, (count - 1 - l) / 7)
      line.w[l] = (swift ? 0.34 : foot ? 0.24 : 0.17) * (0.25 + 0.75 * clamp(age))
    }
    // A soft sheet of torn air inside the curve, and bright strands along the hand or foot itself.
    layer(1)
    cell('dot')
    ink(swift ? 0.6 : 0.5, 0.25, swift ? 0.55 : 0.12, hue)
    body(0.6 + 0.4 * tone[0], 0.6 + 0.4 * tone[1], 0.6 + 0.4 * tone[2])
    if (lite !== 2) sweep(count, 0.5, 0)
    cell('wisp')
    ink(1, 0.2, swift ? 0.6 : 0.2, hue)
    if (!lite) band(count, clock * 2, 0.03)
    layer(2)
    ink(1, 1, swift ? 1.6 : 0.9, hue)
    band(count, 0.3 + clock * 2, 0.025)
  }
  function mark(c: number, s: number, size: number, a: number, b: number, out: T.Vector3) {
    return out.copy(q).addScaledVector(right, (a * c - b * s) * size).addScaledVector(up, (a * s + b * c) * size)
  }
  function dragonHead(grow: number, fx: number, fz: number, f: number, h: number, s: number, out: T.Vector3) {
    return out.set(q.x + fx * f * grow + fz * s * grow, q.y + h * grow, q.z + fz * f * grow - fx * s * grow)
  }
  function dragonCurve(leg: number, long: number, grow: number, fx: number, fz: number, s: number, out: T.Vector3) {
    // runs back from the heel along the leg, then sinks and swings behind the body
    const d = s * long,
      a = d * 5.2 - clock * 12,
      r = (0.07 + 0.2 * min(1, d * 1.2)) * (0.4 + 0.6 * grow),
      past = max(0, d - leg)
    return out.set(
      q.x - (dirX / leg) * min(d, leg) - fx * past + fz * cos(a) * r,
      max(0.12, q.y - (dirY / leg) * min(d, leg) + sin(a) * r - 0.12 * past * past + 0.2 * past),
      q.z - (dirZ / leg) * min(d, leg) - fz * past - fx * cos(a) * r,
    )
  }
  function cloud(at: Vec3, n: number, thick = 1) {
    root.set(at.x, 0.95, at.z)
    smoke(root, n, 0.05, 0.045, 0.06, 0.8 * thick, 0.55, 1.15 * thick, 1, 0.35)
    smoke(at, 3, 0.05, 0.045, 0.06, 0.6 * thick, 0.5, 1.2 * thick, 0.9, 0.2)
    for (let j = 0; j < 9; j++) shade(fling(spawn('petal', root, 0.045 + 0.05 * random(), 1.5), 1.9, 0.9), 0.6, 0.02, 0.07)
    dust(at, 12)
  }
  function limb(v: FighterView, i: number, move: MoveKey | null, u: number, charge: number, star: boolean, dt: number, connected = false, target?: FighterView) {
    dtLast = dt
    const tr = trails[i],
      id = v.id,
      def = FIGHTERS[id],
      special = move === 'special',
      hue: Hue = star ? 'star' : special ? hueOf[id] : 'white'
    steps(v, tr, !!move && u < 0.98, dt)
    if (charge >= 0) {
      v.socket(def.moves.star.limb, center)
      const tone: Hue = charge >= STAR_MIN && charge <= STAR_MAX ? 'star' : 'warm'
      layer(2)
      cell('dot')
      ink(0.35 + 0.4 * charge, 1, 0.9, tone)
      sprite(center, 0.42 + 0.5 * charge)
      cell('wisp')
      ink(0.9, 1, 1.5, tone)
      for (let j = 0; j < 3; j++) {
        const n = 16
        for (let l = 0; l < n; l++) {
          const t = clock * 8 + j * 2.1 + (l / (n - 1)) * 2.3,
            r = 0.15 + charge * 0.12 + 0.02 * j
          p.copy(center).addScaledVector(right, r * cos(t)).addScaledVector(up, r * sin(t) * (0.55 + 0.25 * j))
          line.x[l] = p.x
          line.y[l] = p.y
          line.z[l] = p.z
          line.w[l] = (0.05 + 0.05 * charge) * sin((PI * l) / (n - 1))
          line.k[l] = 1
        }
        band(n, clock + j, 0.1)
      }
      shine(center, tone, 3 + 4 * charge)
      if (random() < dt * 34) sparks(center, 1, tone, 1.2, 1.4, 0.01, 0.3)
    }
    if (!move || u > 0.94) {
      tr.move = ''
      tr.u = 0
      trail(v, tr, false, hue, true, dt)
      return
    }
    const clip = def.moves[move].clip,
      limb = typeof clip === 'string' ? blow(MOTIONS[clip], u).limb : def.moves[move].limb,
      was = tr.u
    tr.u = u
    // a combination changes the hand or foot, and that one draws its own line
    if (move !== tr.move || limb !== tr.limb || (id === 'veil' && special && u > vanish.from && u < vanish.to)) {
      tr.move = move
      tr.limb = limb
      tr.n = 0
    }
    const foot = limb.startsWith('foot')
    v.socket(limb, center)
    v.socket(foot ? 'hips' : 'chest', tip)
    if (dt > 0) {
      const last = tr.points[0],
        speed = tr.n ? hypot(center.x - last.x, center.y - last.y, center.z - last.z) / dt : 0
      tr.n = min(REACH, tr.n + 1)
      const x = tr.points[tr.n - 1]
      // a new point goes in front, the oldest one is used again for it
      for (let j = tr.n - 1; j > 0; j--) tr.points[j] = tr.points[j - 1]
      tr.points[0] = x
      const inner = foot ? 0.42 : 0.34
      x.x = center.x
      x.y = center.y
      x.z = center.z
      x.ix = center.x + (tip.x - center.x) * inner
      x.iy = center.y + (tip.y - center.y) * inner
      x.iz = center.z + (tip.z - center.z) * inner
      x.age = 0
      x.speed = speed
    }
    const k = min(1, u * 7, (0.94 - u) * 5)
    trail(v, tr, special || star, hue, foot, dt)
    if (!special) return
    const o = v.root.position,
      strike = def.moves.special.hit,
      yaw = v.root.rotation.y,
      fx = sin(yaw),
      fz = cos(yaw)
    // the ninja's smoke stays behind when he goes
    const until = id === 'veil' ? 0.33 : id === 'flare' ? 0.5 : strike + 0.06
    if (!connected && u < until) aura(v, min(1, u * 9, (until - u) * 9), i)
    if (v.root.visible) shine(center, hueOf[id], 9 * k)
    switch (id) {
      case 'veil': {
        if (dt > 0 && was < 0.27 && u >= 0.27) cloud(o, 9)
        if (dt > 0 && was < 0.47 && u >= 0.47) cloud(o, 4, 0.5) // thin: the kick that follows must be seen
        if (u > 0.29 && u < 0.6) {
          // Only the sash is seen: it races half-way round the rival.
          const far = target?.root.position ?? o,
            w = clamp((u - 0.3) / 0.19),
            r = target ? max(0.62, hypot(o.x - far.x, o.z - far.z)) : 0.9,
            end = target ? Math.atan2(o.z - far.z, o.x - far.x) : 0,
            head = u < vanish.from ? end : end - PI * (1 - w),
            long = 2.6 * min(1, w * 3, (0.6 - u) * 9),
            n = 34
          for (let pass = 0; pass < 2; pass++) {
            for (let j = 0; j < n; j++) {
              const t = j / (n - 1),
                a = head - long * t
              line.x[j] = far.x + cos(a) * (r + 0.07 * sin(t * 9 + clock * 15))
              line.y[j] = 1.12 + 0.2 * sin(t * 7 - clock * 13) * t - 0.25 * t
              line.z[j] = far.z + sin(a) * (r + 0.07 * sin(t * 9 + clock * 15))
              line.w[j] = (pass ? 0.13 : 0.24) * (1 - 0.6 * t)
              line.k[j] = min(1, (1 - t) * 3) * min(1, (0.6 - u) * 12)
            }
            layer(pass ? 2 : 1)
            cell(pass ? 'wisp' : 'stream')
            ink(1, pass, pass ? 1.9 : 0.35, 'sash')
            if (!pass) body(0.5, 0.012, 0.05)
            band(n, -clock * 3, 0.08)
          }
          p.set(far.x + cos(head) * r, 1.12, far.z + sin(head) * r)
          shine(p, 'sash', 8)
          if (random() < dt * 60) shade(fling(spawn('petal', p, 0.04 + 0.04 * random(), 1.2), 0.9, 0.3), 0.6, 0.02, 0.07)
          if (random() < dt * 60) smoke(p, 1, 0.05, 0.045, 0.06, 0.5, 0.3, 0.8, 0.4, 0.1)
        } else if (u >= 0.6) {
          // the heel cuts through the smoke like a red blade
          layer(2)
          cell('flash')
          ink(0.75 * k, 1, 1.1, 'sash')
          sprite(center, 0.6, undefined, clock * 4)
          if (random() < dt * 50) shade(fling(spawn('petal', center, 0.04 + 0.05 * random(), 1.3), 1.5, 0.5), 0.6, 0.02, 0.07)
        }
        break
      }
      case 'flare': {
        const beats = MOTIONS[clip as string].beats!,
          last = beats[beats.length - 1].hit,
          grow = clamp((u - last - 0.05) / (strike - last - 0.12)) * min(1, (0.94 - u) * 7)
        if (limb.startsWith('fist')) {
          // every straight throws a tongue of fire
          const near = beatWeight(clip as string, u, .07)
          layer(2)
          for (let j = 0; j < 4; j++) {
            const t = clock * 13 + (j * tau) / 4,
              l = (0.34 + 0.36 * near) * (0.8 + 0.4 * dice(floor(clock * 14) + j))
            root.set(center.x + fz * cos(t) * 0.05 + fx * 0.06, center.y + sin(t) * 0.05, center.z - fx * cos(t) * 0.05 + fz * 0.06)
            tip.set(root.x - fx * l + fz * cos(t) * 0.1, root.y + sin(t) * 0.08 + 0.12 * l, root.z - fz * l - fx * cos(t) * 0.1)
            ink(0.95 * k, 0.6, 2.1, 'dragon')
            body(0.06, 0.03, 0.02)
            cell('flame', clock * 27 + j * 4.7, true)
            beam(root, tip, 0.28 + 0.16 * near)
          }
          cell('dot')
          ink(0.6 * k, 1, 1.3, 'dragon')
          sprite(center, 0.55 + 0.7 * near)
          if (random() < dt * 60) fling(spawn('mote', center, 0.012 + 0.014 * random(), 0.6, 'dragon', 2.4), 1.7, 0.4)
        }
        if (grow <= 0) break
        // The dragon: a long burning body that winds round the kicking leg, with the jaws open at the heel.
        v.socket(def.moves.special.limb, q)
        v.socket('hips', center)
        dirX = q.x - center.x
        dirY = q.y - center.y
        dirZ = q.z - center.z
        const leg = hypot(dirX, dirY, dirZ) || 1,
          n = lite ? 26 : 48,
          long = leg + 2.1 * grow
        for (let pass = 0; pass < (lite ? 2 : 3); pass++) {
          for (let j = 0; j < n; j++) {
            const t = j / (n - 1)
            dragonCurve(leg, long, grow, fx, fz, t, p)
            line.x[j] = p.x
            line.y[j] = p.y
            line.z[j] = p.z
            line.w[j] = (pass === 0 ? .42 : pass === 1 ? .3 : .12) * (0.25 + 0.75 * (1 - t) ** 0.7) * grow
            line.k[j] = min(1, (1 - t) * 4) * grow
          }
          layer(pass ? 2 : 1)
          cell(pass === 1 ? 'stream' : 'wisp')
          ink(pass ? 0.95 : 0.8, pass ? 0.85 : 0.1, pass === 0 ? .5 : pass === 1 ? 1.9 : 2.8, 'dragon')
          if (!pass) body(0.16, 0.025, 0.015)
          band(n, clock * 4, 0.09)
        }
        // mane and back fins of flame
        layer(2)
        for (let j = 0; j < 13; j++) {
          const t = 0.03 + j * 0.07,
            h = (0.42 - 0.02 * j) * grow * (0.8 + 0.4 * dice(floor(clock * 15) + j))
          dragonCurve(leg, long, grow, fx, fz, t, root)
          tip.set(root.x - fx * h * 0.8, root.y + h * 0.85, root.z - fz * h * 0.8)
          ink(0.9 * grow, 0.55, 2, 'dragon')
          body(0.06, 0.02, 0.015)
          cell('flame', clock * 25 + j * 3.7, true)
          beam(root, tip, h * 0.75)
        }
        // skull, jaws, horns and eyes in front of the heel
        const bite = 0.1 + 0.13 * (0.5 + 0.5 * sin(clock * 9)) * clamp((strike + 0.02 - u) * 12) + 0.03
        ink(grow, 0.35, 2.3, 'dragon')
        body(0.12, 0.03, 0.02)
        cell('blast', 1.6 + 0.4 * sin(clock * 20))
        sprite(dragonHead(grow, fx, fz, 0.02, 0.03, 0, p), 0.56 * grow, undefined, clock * 3)
        cell('flame', clock * 22, true)
        for (const s of signs) {
          ink(grow, 0.6, 2.5, 'dragon')
          body(0.08, 0.02, 0.015)
          beam(dragonHead(grow, fx, fz, -0.02, 0.05, 0.05 * s, root), dragonHead(grow, fx, fz, 0.52, 0.05 + bite, 0.03 * s, tip), 0.27 * grow, 'y', 1, 0.9, 0.1 * grow)
          beam(dragonHead(grow, fx, fz, -0.02, -0.03, 0.05 * s, root), dragonHead(grow, fx, fz, 0.42, -0.04 - bite, 0.03 * s, tip), 0.2 * grow, 'y', 1, 0.9, 0.08 * grow)
          beam(dragonHead(grow, fx, fz, 0, 0.12, 0.08 * s, root), dragonHead(grow, fx, fz, -0.5, 0.46, 0.2 * s, tip), 0.12 * grow, 'y', 1, 0.6, 0.04)
        }
        cell('glint')
        for (const s of signs) {
          ink(grow, 1, 2.4, 'gold')
          sprite(dragonHead(grow, fx, fz, 0.16, 0.13, 0.1 * s, p), 0.2 * grow)
        }
        cell('dot')
        ink(0.6 * grow, 1, 1.3, 'dragon')
        sprite(q, 1.7)
        shine(q, 'dragon', 17 * grow)
        if (random() < dt * 120) {
          dragonCurve(leg, long, grow, fx, fz, random(), root)
          fling(spawn('mote', root, 0.014 + 0.018 * random(), 0.8, 'dragon', 2.5), 1.3, 0.6)
        }
        if (random() < dt * 40) shade(fling(spawn('smoke', q, 0.24, 0.8), 0.4, 0.4), 0.08, 0.06, 0.055, 0.4).grow = 2
        break
      }
      case 'slate': {
        if (u < parry.to + 0.04) {
          // the open hand that waits for a strike
          const w = clamp((u - parry.from) * 14) * clamp((parry.to + 0.04 - u) * 14)
          v.socket('fistR', center)
          center.x += fx * 0.12
          center.z += fz * 0.12
          layer(2)
          cell('ring')
          ink(0.9 * w, 1, 1.4, 'steel')
          sprite(center, 0.62 + 0.05 * sin(clock * 20))
          ink(0.6 * w, 1, 1, 'steel')
          sprite(center, 0.98)
          cell('dot')
          ink(0.4 * w, 1, 0.9, 'steel')
          sprite(center, 0.8)
        }
        // Four steel corners close on the rival, turn white and break.
        const far = target?.root.position,
          lock = clamp((u - 0.08) / 0.3),
          break_ = clamp((u - strike) / 0.09),
          size = 0.78 - 0.44 * lock * lock * (3 - 2 * lock) + 0.9 * break_ - 0.05 * beatWeight(clip as string, u, .05),
          f = min(1, u * 8) * (1 - break_),
          roll = (1 - lock) * 1.4 + 0.5 * break_
        if (f <= 0) break
        if (far) q.set(far.x, far.y + 1.22, far.z)
        else q.set(o.x + fx * 1.1, 1.22, o.z + fz * 1.1)
        // in front of the chest, as the lens sees it
        lens.subVectors(stage.camera.position, q).normalize()
        q.addScaledVector(lens, 0.36)
        layer(2)
        cell('spark')
        const cr = cos(roll), sr = sin(roll)
        for (const sx of signs)
          for (const sy of signs) {
            ink(f, 1, 2.2 + 1.8 * clamp((u - 0.32) * 12), lock >= 1 ? 'white' : 'steel')
            for (const w of widths) {
              beam(mark(cr, sr, size, sx * 0.4, sy, root), mark(cr, sr, size, sx * 1.05, sy, tip), w, 'x')
              beam(mark(cr, sr, size, sx, sy * 0.4, root), mark(cr, sr, size, sx, sy * 1.05, tip), w, 'x')
            }
          }
        if (dt > 0 && was < strike && u >= strike) sparks(q, 16, 'steel', 4, 2, 0.02, 0.4)
        break
      }
      case 'dusk': {
        const take = max(0, min(1, (u - 0.25) / 0.23, (0.86 - u) / 0.31)),
          far = target?.root.position,
          dist = far ? min(3.85, hypot(far.x - o.x, far.z - o.z)) : 2.1,
          n = 20
        for (let j = 0; j < n; j++) {
          const t = j / (n - 1)
          q.set(o.x + fx * dist, 1.13, o.z + fz * dist)
          if (connected && far) q.set(far.x, 1.13, far.z)
          q.lerp(center, 1 - take * t)
          q.y += sin(t * PI) * 0.2 * cos(t * 11 + clock * 12) * take
          line.x[j] = q.x + fz * 0.1 * sin(t * 9 - clock * 14) * take * sin(t * PI)
          line.y[j] = q.y
          line.z[j] = q.z - fx * 0.1 * sin(t * 9 - clock * 14) * take * sin(t * PI)
          line.w[j] = 0.26
          line.k[j] = k
        }
        layer(1)
        cell('wisp')
        ink(0.85, 0, 0.3, 'night')
        body(0.04, 0.025, 0.08)
        band(n, -clock * 3, 0.12)
        for (let j = 0; j < n; j++) line.w[j] = 0.13
        layer(2)
        ink(0.95, 1, 1.7, 'night')
        band(n, -clock * 4, 0.1)
        cell('dot')
        ink(0.6 * k, 1, 1, 'night')
        sprite(q, 0.5 + 0.8 * take)
        cell('moon')
        ink(k * min(1, take * 3), 0, 1.7, 'moon')
        sprite(q, 0.75 * take, undefined, clock * 9)
        if (random() < dt * 16) fling(spawn('glint', q, 0.06 + 0.12 * random(), 0.5, 'night', 1.6), 1.2)
        if (connected) {
          root.set(q.x, 0, q.z)
          layer(1)
          cell('wisp')
          ink(0.85 * k, 0, 0.9, 'night')
          body(0.04, 0.025, 0.08)
          coil(root, 0.62, 0.5, 0.35, 1.65, clock * 9, 12, 0.22, 1, 0, 44)
        }
        break
      }
      case 'pollen':
        for (let j = 0; j < 7; j++) {
          const t = clock * 4 + (j * tau) / 7
          root.copy(center).addScaledVector(right, 0.05 * cos(t)).addScaledVector(up, 0.05 * sin(t))
          tip.copy(center).addScaledVector(right, 0.3 * cos(t)).addScaledVector(up, 0.3 * sin(t))
          bits.grown('petal', root, tip, 0.17 * k, clock * 3 + j, 0.82, 0.07 + 0.06 * (j % 3), 0.24)
        }
        layer(2)
        cell('dot')
        ink(0.7 * k, 1, 1.2, 'gold')
        sprite(center, 0.7)
        if (random() < dt * 80) shade(fling(spawn('petal', center, 0.05 + 0.05 * random(), 1.5), 1.6, 0.8), 0.82, 0.12, 0.27)
        if (random() < dt * 90) fling(spawn('mote', center, 0.014 + 0.012 * random(), 0.9, 'gold', 1.9), 1.2, 0.3)
        break
      case 'brass': {
        const wave = connected ? clamp((u - 0.62) * 5) : 0
        if (connected || u >= strike + 0.06) bits.ring(i, o.x, 0, o.z, 0.98 + 0.6 * wave, k * (1 - wave) * 0.9)
        layer(2)
        for (let j = 0; j < 3; j++) {
          const r = 0.55 + 0.26 * j + 1.5 * wave
          cell('ring')
          ink(k * (1 - 0.7 * wave) * 0.8, 1, 1.3 - 0.25 * j, 'gold')
          sprite(center, r * 1.5, r * 1.5, clock * (j - 1))
        }
        cell('flash')
        ink(0.8 * k, 1, 0.9, 'gold')
        sprite(center, 0.8 + 0.1 * sin(clock * 30), undefined, clock)
        layer(0)
        cell('ring')
        ink(k * 0.8, 1, 1, 'gold')
        flat(o.x, 0.03, o.z, 1.2 + 1.6 * wave, clock)
        break
      }
      case 'rime':
        if (connected && target) {
          // The lance bursts into a crown of ice on the rival.
          const cold = target.root.position,
            fade = clamp((0.94 - u) * 6)
          for (let ring = 0; ring < 2; ring++)
            for (let j = 0; j < 11; j++) {
              const t = ((j + ring * 0.5) * tau) / 11,
                r = ring ? 0.3 : 0.44
              root.set(cold.x + cos(t) * r, -0.05, cold.z + sin(t) * r)
              tip.set(cold.x + cos(t) * (r + 0.46), (0.5 + 0.55 * dice(j + ring * 20)) * fade, cold.z + sin(t) * (r + 0.46))
              bits.grown('ice', root, tip, 0.05 + 0.07 * dice(j + 4 + ring), j, 0.66, 0.87, 1)
            }
          if (random() < dt * 30) smoke(root, 1, 0.86, 0.94, 1, 0.24, 0.5, 1.2, 0.4, 0)
          return
        }
        if (connected || u > 0.9) return
        if (u >= 0.34) {
          const length = lanceDistance(u)
          center.set(o.x + fx * length, o.y + 1.1, o.z + fz * length)
          root.set(center.x - fx * 0.95, center.y, center.z - fz * 0.95)
          tip.set(center.x + fx * 0.5, center.y, center.z + fz * 0.5)
          bits.grown('ice', root, tip, 0.13, clock * 6, 0.66, 0.88, 1)
          for (let j = 0; j < 12; j++) {
            const back = 0.1 + 0.9 * dice(j),
              t = clock * 9 + j * 2.4,
              r = 0.13 + 0.17 * dice(j + 7)
            tip.set(center.x - fx * back + fz * cos(t) * r, center.y + sin(t) * r, center.z - fz * back - fx * cos(t) * r)
            root.set(tip.x - fx * 0.22, tip.y, tip.z - fz * 0.22)
            bits.grown('ice', root, tip, 0.022 + 0.02 * dice(j + 2), t, 0.78, 0.94, 1)
          }
          for (let n = 0; n < 2; n++)
            if (random() < dt * 60) {
              root.set(center.x - fx * random() * 1.3, center.y, center.z - fz * random() * 1.3)
              smoke(root, 1, 0.86, 0.94, 1, 0.15, 0.24, 0.7, 0.4, 0)
              fling(spawn('flake', root, 0.01 + 0.014 * random(), 0.8, 'white', 0.8), 0.9)
            }
          layer(2)
          cell('dot')
          ink(0.5 * k, 1, 0.8, 'frost')
          sprite(center, 1.3)
        } else {
          // Cold gathers in the hand first.
          const s = u / 0.34
          for (let j = 0; j < 8; j++) {
            const t = clock * 7 + (j * tau) / 8,
              r = 0.5 * (1 - s) + 0.1
            root.copy(center).addScaledVector(right, r * cos(t)).addScaledVector(up, r * sin(t))
            tip.copy(center).addScaledVector(right, (r + 0.2) * cos(t)).addScaledVector(up, (r + 0.2) * sin(t))
            bits.grown('ice', tip, root, 0.028, t, 0.75, 0.92, 1)
          }
          layer(2)
          cell('dot')
          ink(0.6 * s, 1, 1, 'frost')
          sprite(center, 0.8)
        }
        break
      case 'ember': {
        // A burning fist: a rolling fireball with tongues of flame torn backwards by the speed.
        const big = 0.45 + 0.55 * clamp((u - 0.34) * 6)
        layer(2)
        for (let j = 0; j < (lite ? 4 : 7); j++) {
          const t = clock * 9 + (j * tau) / (lite ? 4 : 7),
            r = 0.1 * big,
            l = (0.52 + 0.28 * dice(floor(clock * 12) + j)) * big
          root.set(center.x + fz * cos(t) * r + fx * 0.1, center.y + sin(t) * r, center.z - fx * cos(t) * r + fz * 0.1)
          tip.set(root.x - fx * l + fz * cos(t) * 0.2, root.y + sin(t) * 0.16 + 0.24 * l, root.z - fz * l - fx * cos(t) * 0.2)
          ink(0.95 * k, 0.5, 2.1, 'fire')
          body(0.04, 0.03, 0.02)
          cell('flame', clock * 26 + j * 4.7, true)
          beam(root, tip, 0.42 * big)
        }
        ink(k, 0.3, 2.4, 'fire')
        body(0.08, 0.06, 0.05)
        cell('blast', 1.4 + 0.5 * sin(clock * 21))
        sprite(center, 0.8 * big, undefined, clock * 7)
        cell('dot')
        ink(0.75 * k, 1, 1.4, 'fire')
        sprite(center, 1.28 * big)
        if (random() < dt * 90) fling(spawn('mote', center, 0.014 + 0.018 * random(), 0.8, 'fire', 2.4), 1.4, 0.6)
        if (random() < dt * (lite ? 12 : 46)) shade(fling(spawn('smoke', center, 0.24, 0.9), 0.3, 0.5), 0.08, 0.072, 0.066, 0.42).grow = 2.2
        break
      }
      case 'nova': {
        const beat = floor(clock * 24)
        layer(2)
        for (let j = 0; j < 9; j++) {
          const n = beat * 11 + j + 0.21,
            t = dice(n) * tau,
            y = dice(n + 0.4) * 2 - 1,
            r = (0.5 + 0.75 * dice(n + 0.7)) * Math.sqrt(1 - y * y * 0.6)
          tip.set(center.x + cos(t) * r, max(0.02, center.y + y * 0.8), center.z + sin(t) * r)
          arc(center, tip, 0.3, n, k * (0.6 + 0.4 * dice(n + 0.9)), 2.4)
        }
        cell('flash')
        ink(k, 1, 1.5, 'volt')
        sprite(center, 0.95 + 0.35 * dice(beat), undefined, dice(beat + 0.5) * tau)
        cell('dot')
        ink(0.6 * k, 1, 1.2, 'volt')
        sprite(center, 1.9)
        if (random() < dt * 60) sparks(center, 1, 'volt', 2.6, 1.7, 0.013, 0.36)
        break
      }
      case 'basalt':
        if (u > strike) {
          // Slabs of rock punch out of the ground in a widening ring.
          const w = (u - strike) / (0.94 - strike),
            cx = o.x + fx * 0.75,
            cz = o.z + fz * 0.75,
            rise = max(0, sin(PI * min(1, w * 1.15))) ** 0.6
          const slabs = lite === 2 ? 10 : lite ? 14 : 20
          for (let j = 0; j < slabs; j++) {
            const t = (j * tau) / slabs + (j % 2) * 0.12,
              r = 0.55 + 1.2 * min(1, w * 2.4) * (0.5 + 0.5 * dice(j + 3)) + 0.2 * (j % 3),
              h = (0.34 + 0.75 * dice(j)) * rise,
              hot = j % 4 === 0
            root.set(cx + cos(t) * r, -0.22, cz + sin(t) * r)
            tip.set(cx + cos(t) * (r + 0.32), h, cz + sin(t) * (r + 0.32))
            bits.grown('rock', root, tip, 0.13 + 0.09 * dice(j + 8), j * 1.7, hot ? 1.6 : soil[0] * 0.55, hot ? 0.1 : soil[1] * 0.55, hot ? 0.08 : soil[2] * 0.55)
          }
        }
        break
      case 'kite':
        layer(1)
        cell('wisp')
        ink(0.36 * k, 0.2, 0.4, 'lime')
        body(0.8, 0.84, 0.76)
        for (let j = 0; j < 3; j++) {
          root.set(o.x, o.y + 0.08 + j * 0.5, o.z)
          coil(root, 0.72 + 0.18 * j, 0.9 + 0.18 * j, 0, 0.22, clock * 11 + j * 1.9, 5.2, 0.34, 1, 0.02)
        }
        layer(2)
        ink(0.85 * k, 1, 1.3, 'lime')
        root.set(o.x, center.y, o.z)
        coil(root, 0.95, 1.15, -0.12, 0.12, PI / 2 - yaw - 1.4 + sin(clock * 9) * 0.2, 2.8, 0.3, 1)
        if (random() < dt * particles(70)) shade(fling(spawn('leaf', center, 0.05 + 0.04 * random(), 1.3), 2.4, 0.9), 0.1 + 0.1 * random(), 0.26, 0.025)
        if (random() < dt * 30) dust(o, 4)
        break
      case 'tide':
        // The dash drags a wave behind it.
        layer(1)
        cell('stream')
        ink(0.86, 0, 0.9, 'white')
        body(0.07, 0.3, 0.38)
        if (tr.n > 3)
          for (let ring = 0; ring < 2; ring++) {
            for (let j = 0; j < tr.n; j++) {
              const x = tr.points[j],
                s = 1 - j / tr.n
              line.x[j] = x.x - fx * j * 0.045
              line.y[j] = x.y - ring * 0.42 + 0.05 * sin(j * 0.9 + clock * 14 + ring)
              line.z[j] = x.z - fz * j * 0.045
              line.w[j] = (0.32 + 0.26 * (1 - s)) * k
              line.k[j] = s ** 0.6 * k
            }
            band(tr.n, clock * 3 + ring, 0.13)
          }
        root.set(o.x, o.y + 0.15, o.z)
        for (let j = 0; j < 3; j++) coil(root, 0.5 + 0.08 * j, 0.62, 0.1 + 0.5 * j, 0.42 + 0.5 * j, clock * 12 + j * 2, 4.6, 0.24, 0.9 * k, 0.05)
        tr.wet -= dt
        if (tr.wet <= 0 && dt > 0) {
          tr.wet = 0.045
          p.set(o.x - fx * 0.2, 0, o.z - fz * 0.2)
          shade(spawn('splash', p, 0.55 + 0.45 * random(), 0.55, 'white', 0.2), 0.36, 0.52, 0.57, 0.62)
        }
        if (random() < dt * 140) shade(fling(spawn('drop', center, 0.012 + 0.022 * random() ** 2, 0.7, 'white', 1), 2.4, 1), 0.5, 0.74, 0.82, 0.9)
        if (random() < dt * 12) smoke(center, 1, 0.74, 0.86, 0.92, 0.09, 0.3, 0.6, 0.4)
    }
  }

  // ------------------------------------------------------------- everything loose
  function draw(s: Bit) {
    const u = s.age / s.life,
      k = 1 - u,
      o = s.p
    switch (s.kind) {
      case 'spark': {
        const speed = s.v.length() || 1,
          l = min(0.34, speed * 0.036) + s.size
        q.copy(o).addScaledVector(s.v, -l / speed)
        layer(2)
        cell('spark')
        ink(min(1, k * 2), 1, s.heat * (0.5 + k), s.hue)
        beam(q, o, s.size * 2.6, 'x')
        break
      }
      case 'smoke':
        layer(1)
        cell('puff', 1 + u * 14)
        ink(s.a * min(1, u * 9) * k ** 0.5, 0, 0, 'white', o.y < s.size * 2 ? 0.2 : 0)
        body(s.r, s.g, s.b)
        sprite(o, s.size * (lite ? 1.5 : 2) * (1 + s.grow * (1 - k * k)), undefined, s.angle + s.turn * u)
        break
      case 'dust': {
        const w = s.size * 2 * (0.8 + s.grow * (1 - k * k))
        layer(1)
        cell('dust', 1 + u * 14.5)
        ink(s.a * min(1, u * 12), 0, 0, 'white', 0.13)
        body(s.r, s.g, s.b)
        post(o.x, -w * 0.03, o.z, w, w * 0.5, s.angle > PI)
        break
      }
      case 'blast': {
        const w = s.size * (1 + s.grow * u)
        layer(1)
        cell('blast', u * 15)
        ink(s.a, 0, s.heat, s.hue)
        body(s.r, s.g, s.b)
        sprite(o, w, w, (s.angle > PI ? 0.4 : -0.3) + s.turn * 0.4)
        shine(o, s.hue, 20 * max(0, 1 - u * 2.4))
        break
      }
      case 'splash':
        layer(1)
        cell('splash', u * 15)
        ink(s.a, 0, s.heat, s.hue, 0.1)
        body(s.r, s.g, s.b)
        post(o.x, o.y - 0.06 * s.size, o.z, s.size, s.size * 1.05, s.angle > PI)
        break
      case 'drop':
        layer(1)
        cell('drop')
        ink(s.a * min(1, k * 4), 0, s.heat, s.hue)
        body(s.r, s.g, s.b)
        sprite(o, s.size * 2, s.size * 2 * (1 + min(1.2, Math.abs(s.v.y) * 0.18)))
        break
      case 'flash':
        layer(2)
        if (s.bolt) bolt()
        else cell('flash')
        ink(k, 1, s.heat * (0.4 + k), s.hue)
        sprite(o, s.size * (0.72 + 0.5 * u), undefined, s.angle)
        break
      case 'ring':
        layer(2)
        cell('ring')
        ink(k * 0.9, 1, s.heat * (0.4 + k), s.hue)
        sprite(o, s.size * (0.22 + 0.78 * (1 - k * k * k)), undefined, s.angle)
        break
      case 'halo':
        layer(0)
        cell('ring')
        ink(k, 1, s.heat * (0.4 + k), s.hue)
        flat(o.x, 0.03, o.z, s.size * (0.15 + 0.85 * (1 - k * k * k)), s.angle)
        break
      case 'crack':
        layer(0)
        cell('crack')
        ink(min(1, k * 3), 0, s.heat * k * k, s.hue)
        body(0.03, 0.026, 0.022)
        flat(o.x, 0.026, o.z, s.size * min(1, 0.4 + u * 9), s.angle)
        break
      case 'mote':
        layer(2)
        cell('dot')
        ink(min(1, k * 2.2) * (0.65 + 0.35 * sin(s.angle * 9 + s.age * 31)), 1, s.heat, s.hue)
        sprite(o, s.size * 3.4)
        break
      case 'flake':
        layer(1)
        cell('flake')
        ink(min(1, k * 3) * 0.9, 0.3, s.heat, s.hue)
        body(0.95, 0.98, 1)
        sprite(o, s.size * 1.6, undefined, s.angle + s.age * s.turn * 5)
        break
      case 'glint':
        layer(2)
        cell('glint')
        ink(sin(PI * u), 1, s.heat, s.hue)
        sprite(o, s.size * 1.8, undefined, s.angle * 0.2)
        break
      case 'bolt': {
        const n = floor(s.age * 26) + s.angle * 7
        layer(2)
        cell('bolt', dice(n) * 15.99)
        still()
        ink(k * (0.6 + 0.4 * dice(n + 0.5)), 1, s.heat, s.hue)
        beam(o, s.end, s.size)
        // small crackles only glimmer, big ones light up the whole body
        shine(o, s.hue, 11 * k * dice(n + 0.2) * min(1, s.size * s.size * 8))
        break
      }
      case 'rock':
      case 'ice':
      case 'petal':
      case 'leaf': {
        const t = s.age * (6 + 7 * s.turn),
          f = s.size * min(1, k * 5)
        spin.setFromEuler(lean.set(s.angle + t, s.angle * 2 + t * 0.6, s.angle * 3 + (s.kind === 'petal' || s.kind === 'leaf' ? 0.6 * sin(t) : t * 0.4)))
        if (s.kind === 'ice') bits.loose('ice', o.x, o.y, o.z, spin, f * 0.5, f * 2.4, f * 0.5, s.r, s.g, s.b)
        else if (s.kind === 'rock') bits.loose('rock', o.x, o.y, o.z, spin, f * 1.2, f, f * 0.85, s.r > 1 ? 1 + (s.r - 1) * k : s.r, s.g, s.b)
        else bits.loose(s.kind, o.x, o.y, o.z, spin, f * 0.85, f, f, s.r, s.g, s.b)
      }
    }
  }
  function move(s: Bit, dt: number) {
    const o = s.p
    s.age += dt
    o.addScaledVector(s.v, dt)
    switch (s.kind) {
      case 'smoke':
      case 'dust':
      case 'blast':
        s.v.multiplyScalar(Math.exp(-dt * 3.2))
        break
      case 'mote':
        s.v.x += sin(s.age * 6 + s.angle * 5) * dt * 2.4
        s.v.z += cos(s.age * 5 + s.angle * 7) * dt * 2.4
        s.v.multiplyScalar(Math.exp(-dt * 1.4))
        break
      case 'flake':
      case 'petal':
      case 'leaf':
        s.v.multiplyScalar(Math.exp(-dt * 2.3))
        s.v.y -= dt * 1.9
        s.v.x += sin(s.age * 4 + s.angle * 5) * dt * 1.6
        s.v.z += cos(s.age * 3.4 + s.angle * 3) * dt * 1.6
        if (o.y < 0.015) {
          o.y = 0.015
          s.v.multiplyScalar(0.8)
        }
        break
      case 'glint':
        s.v.multiplyScalar(Math.exp(-dt * 3))
        break
      case 'spark':
      case 'drop':
      case 'rock':
      case 'ice': {
        s.v.y -= dt * 9.2
        const rest = 0.012 + (solid(s.kind) ? s.size * 0.5 : 0)
        if (o.y >= rest || s.v.y >= 0) break
        if (s.kind === 'drop') s.age = s.life
        else {
          o.y = rest
          s.v.y *= -0.36
          s.v.x *= 0.55
          s.v.z *= 0.55
          s.turn *= 0.4
        }
      }
    }
  }
  function end(dt: number) {
    for (let i = 0; i < occupied.length; i++) {
      let mask = occupied[i]
      while (mask) {
        const bit = mask & -mask
        mask ^= bit
        const s = pool[i * 32 + 31 - Math.clz32(bit)]
        if (s.age < 0) s.age += dt
        else {
          draw(s)
          move(s, dt)
        }
        if (s.age >= s.life) occupied[i] ^= bit
      }
    }
    bits.end()
    air.end()
    // One lamp follows the brightest thing in the air.
    if (want.power > 0.1) {
      const c = shineOf[want.hue],
        fresh = glow.power < 0.3,
        m = fresh ? 1 : 1 - Math.exp(-dt * 16)
      glow.at.lerp(want.at, m)
      glow.color.r += (c[0] - glow.color.r) * m
      glow.color.g += (c[1] - glow.color.g) * m
      glow.color.b += (c[2] - glow.color.b) * m
    }
    const aim = quiet ? min(want.power, 8) : want.power
    glow.power += (aim - glow.power) * (1 - Math.exp(-dt * (aim > glow.power ? 30 : 8)))
    if (glow.power < 0.02) glow.power = 0
    // It hangs a little in front of the blow, so it lights faces and chests instead of burning into them.
    lens.subVectors(stage.camera.position, glow.at).normalize()
    light.position.copy(glow.at).addScaledVector(lens, 0.55)
    light.position.y = max(0.5, light.position.y + 0.2)
    light.color.copy(glow.color)
    light.intensity = glow.power
    lamp.at.value.set(glow.at.x, max(0.35, glow.at.y), glow.at.z)
    lamp.glow.value.copy(glow.color).multiplyScalar(glow.power)
  }
  function flower(seed: { x: number; z: number; age: number }) {
    const { x, z, age } = seed,
      open = min(1, age / 0.56),
      k = clamp((2.35 - age) * 5)
    root.set(x, 0.25, z)
    shine(root, 'rose', 6 * k)
    layer(0)
    cell('ring')
    ink(0.9 * k, 1, 0.9 + 0.3 * sin(clock * 9), 'rose')
    flat(x, 0.026, z, 1.02, clock * 0.6)
    cell('dot')
    ink(0.7 * k, 1, 0.9, 'gold')
    flat(x, 0.022, z, 0.95 * open)
    // Petals stand up as it ripens, so the danger reads from every side.
    for (let ring = 0; ring < 3; ring++)
      for (let j = 0; j < 7 - ring; j++) {
        const t = ((j + ring * 0.5) * tau) / (7 - ring) + clock * 0.25,
          r = 0.17 - 0.05 * ring,
          grow = clamp(open * 1.4 - ring * 0.2) * k
        bits.leaned('petal', x + cos(t) * r, 0.015, z + sin(t) * r, PI / 2 - t, 1.3 - 0.42 * ring * open + 0.05 * sin(clock * 5 + j), (0.62 + 0.1 * ring) * grow, 0.44 * grow, 0.8, 0.05 + 0.07 * ring, 0.19 + 0.07 * ring)
      }
    layer(2)
    cell('dot')
    ink(0.9 * k, 1, 1.5, 'gold')
    root.y = 0.12
    sprite(root, 0.42 + 0.06 * sin(clock * 11))
    if (random() < dtLast * 26) {
      const t = random() * tau
      root.set(x + cos(t) * 0.5 * random(), 0.15, z + sin(t) * 0.5 * random())
      spawn('mote', root, 0.013 + 0.01 * random(), 1.1, 'gold', 1.8).v.set(0, 0.8, 0)
    }
  }
  // Night falls outside the caster's circle: everything beyond the shell dims, fighters stay bright.
  const veilTint = { value: new T.Color() },
    veilAmount = { value: 0 },
    night = new T.Color(0x05060f)
  const shell = new T.Mesh(
    new T.SphereGeometry(7.4, 24, 16),
    new T.ShaderMaterial({
      uniforms: { tint: veilTint, amount: veilAmount },
      side: T.BackSide,
      transparent: true,
      depthWrite: false,
      vertexShader: 'varying float h;void main(){h=position.y;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: 'uniform vec3 tint;uniform float amount;varying float h;void main(){gl_FragColor=vec4(tint,amount*smoothstep(-.1,1.1,h));\n#include <colorspace_fragment>\n}',
    }),
  )
  shell.frustumCulled = false
  shell.renderOrder = 10
  shell.visible = false
  stage.scene.add(shell)
  function hush(o: Vec3, k: number, id: FighterId) {
    shell.visible = k > 0.01
    if (!shell.visible) return
    shell.position.set(o.x, 0, o.z)
    veilAmount.value = 0.66 * k
    veilTint.value.fromArray(shineOf[hueOf[id]]).multiplyScalar(0.012).add(night)
  }
  function clear() {
    shell.visible = false
    occupied.fill(0)
    for (const s of pool) s.life = 0
    for (const t of trails) t.n = t.air = t.up[0] = t.up[1] = 0
    glow.power = want.power = light.intensity = 0
    lamp.glow.value.setRGB(0, 0, 0)
    air.begin()
    air.end()
    bits.begin(0)
    bits.end()
  }
  clear()
  return {
    clear,
    event,
    begin,
    end,
    shadow,
    flower,
    hush,
    limb,
    motif,
    burst,
    dust,
    /** Loose ground and daylight of the place. */
    surface(place: ArenaView) {
      powder = soil = grounds[place.def.id] ?? grounds.shrine
      const info = place.group.userData.light as { esun: number[]; amb: number[][]; ground: number[] } | undefined
      if (!info) return
      const sky = ambient(info.amb, 0, 1, 0).toArray(),
        round = ambient(info.amb, 0.7, 0.2, 0.7).toArray(),
        lit = (i: number) => ((sky[i] + round[i]) * 0.5 + info.esun[i] * 0.62) / PI
      air.day.setRGB(lit(0), lit(1), lit(2))
      const grey = info.ground[0] * 0.21 + info.ground[1] * 0.72 + info.ground[2] * 0.07
      powder = soil.map((own, i) => ((grey * 0.25 + info.ground[i] * 0.75) * 0.95) / max(0.02, lit(i)) + own * 0.22) as [number, number, number]
    },
    petals,
    dispose() {
      delete stage.scene.userData.prepareEffects
      delete stage.scene.userData.activeEffects
      shell.removeFromParent()
      shell.geometry.dispose()
      shell.material.dispose()
      light.removeFromParent()
      light.dispose()
      bits.dispose()
      air.dispose()
    },
  }
}
