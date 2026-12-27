import * as T from 'three'
import type { ArenaId } from '../contract'
import { drift, flames, gulls, shafts, splash } from './air'
import { motion } from './backdrop'
import type { FloorOptions } from './floor'
import type { Light } from './pack'
import type { Piece } from './props'

export interface Kit {
  group: T.Group
  info: Light
  time: T.IUniform<number>
  energy: T.IUniform<number>
  rnd(): number
  pieces: Record<string, Piece | undefined>
}
/** time, seconds since the last frame, crowd 0..1, fresh excitement 0..1 */
export type Life = (t: number, dt: number, cheer: number, hit: number) => void
export interface Scene {
  /** which of the twenty photographed spectators come here */
  cast: number[]
  /** azimuth ranges (degrees from the far side, clockwise) where people stand */
  stands: [number, number][]
  rows?: number
  /** GLSL that moves parts of the photograph */
  sky?: string
  floor?: FloorOptions
  life?(k: Kit): Life | void
}
const { sin, cos, PI, min, max, floor } = Math
const everyone = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
const rad = (d: number) => (d * PI) / 180
/** x, z of a spot: azimuth in degrees from -z towards +x, distance in metres */
export const polar = (deg: number, r: number) => ({ x: sin(rad(deg)) * r, z: -cos(rad(deg)) * r })
const sides: [number, number][] = [[42, 152], [-152, -42]]

export const scenes: Record<ArenaId, Scene> = {
  shrine: {
    cast: [...everyone, 10, 10, 11, 11],
    stands: sides,
    life({ group, info, time, rnd }) {
      group.add(
        drift({ kind: 'petal', count: 260, size: [0.024, 0.042], wind: [0.42, -0.34, 0.16], swirl: 0.42, range: [10, 2.9, 10], tones: [[0.86, 0.5, 0.58], [0.93, 0.72, 0.76]] }, info, time, rnd),
        drift({ kind: 'mote', count: 90, size: [0.012, 0.03], wind: [0.05, 0.03, 0.04], swirl: 0.5, range: [8, 1.8, 8], tones: [[1.6, 1.4, 0.8], [1.2, 1.1, 0.7]] }, info, time, rnd),
        shafts(info, time, [0.2, 0.17, 0.085], [
          { ...polar(-34, 13), w: 2.6, h: 13 }, { ...polar(-14, 15), w: 1.7, h: 14 }, { ...polar(12, 14), w: 3, h: 13 },
          { ...polar(31, 13), w: 1.5, h: 12 }, { ...polar(58, 14), w: 2.4, h: 13 }, { ...polar(150, 14), w: 2, h: 12 }, { ...polar(-120, 14), w: 2.4, h: 12 },
        ]),
      )
    },
  },
  fuji: {
    cast: [...everyone, 10, 10, 11],
    stands: sides,
    sky: motion.clouds(60, 0.0045),
    life({ group, info, time, rnd, pieces }) {
      group.add(drift({ kind: 'petal', count: 170, size: [0.024, 0.04], wind: [0.95, -0.28, 0.2], swirl: 0.4, range: [11, 2.6, 11], tones: [[0.86, 0.56, 0.62], [0.95, 0.78, 0.8]] }, info, time, rnd))
      const { train } = pieces
      if (!train) return
      const n = train.mesh.count,
        long = train.data.size[0]
      return (t) => {
        // one pass every half minute, from left to right
        const x = ((t % 27) - 9.5) * 15
        for (let i = 0; i < n; i++) train.place(i, x - i * (long + 0.35), train.data.spots?.[i]?.[1] ?? 0, train.data.spots?.[i]?.[2] ?? -26, i === n - 1 && n > 1 ? PI : 0)
      }
    },
  },
  falls: {
    cast: everyone,
    stands: [[48, 150], [-150, -46]],
    // the sunlit stream is held back until its foam and wet stone show, and the foam runs
    sky:
      motion.fall(0.512, 0.03, 0.22, 1.05) +
      `{float l=dot(c,vec3(.3,.5,.2)),w=smoothstep(.40,.44,s.x)*(1.-smoothstep(.66,.72,s.x))*(1.-smoothstep(.30,.42,s.y))*smoothstep(.22,.6,l);
      float foam=smoothstep(.55,.85,c.b/max(c.r,.01))*(.6*wave(vec2(s.x*760.-s.y*620.,s.y*150.+s.x*170.+clock*2.6))+.4*wave(vec2(s.x*1900.+s.y*300.,s.y*420.+s.x*330.+clock*5.)));
      c=mix(c,c*sqrt(l)*(.68+.27*foam),w);}`,
    life({ group, info, time, rnd }) {
      group.add(
        drift({ kind: 'leaf', count: 120, size: [0.05, 0.085], wind: [0.3, -0.42, 0.24], swirl: 0.55, range: [10, 3, 10], tones: [[0.62, 0.17, 0.03], [0.78, 0.42, 0.06]] }, info, time, rnd),
        drift({ kind: 'mote', count: 140, size: [0.014, 0.04], wind: [0.12, 0.05, 0.3], swirl: 0.5, range: [10, 1.9, 10], tones: [[1.5, 1.4, 1.2], [1.4, 1.2, 0.8]] }, info, time, rnd),
        shafts(info, time, [0.11, 0.08, 0.032], [
          { ...polar(-40, 12), w: 2.4, h: 12 }, { ...polar(-22, 14), w: 1.6, h: 13 }, { ...polar(24, 13), w: 2.8, h: 12 }, { ...polar(46, 13), w: 1.6, h: 12 }, { ...polar(170, 13), w: 2.6, h: 12 },
        ]),
      )
    },
  },
  bluff: {
    cast: everyone,
    stands: [[38, 150], [-150, -52]],
    sky: motion.clouds(52, 0.004) + motion.sea(0.24, [5, 136]),
    floor: { edge: [10.7, 10.95] },
    life({ group, info, time, rnd }) {
      group.add(
        gulls(info, time, 13, rnd, { r: [18, 46], y: [3, 13], from: rad(-120), to: rad(30) }),
        drift({ kind: 'mote', count: 60, size: [0.012, 0.024], wind: [1.6, 0.05, 0.5], swirl: 0.4, range: [10, 1.4, 10], tones: [[1, 0.95, 0.8], [0.9, 0.9, 0.7]] }, info, time, rnd),
      )
    },
  },
  cinder: {
    cast: [18, 19, 18, 19, 3, 16, 4, 9],
    stands: sides,
    sky: motion.clouds(40, 0.0035, 0.0045) + 'c+=c*smoothstep(.22,.7,c.r-c.b*2.2)*.5*(wave(vec2(s.x*150.,clock*1.6))-.5);',
    floor: {
      extra: 'float hot=smoothstep(.10,.42,c.r-c.b*1.6-c.g*.35);c*=1.+hot*(.20*sin(clock*1.4+p.x*1.7+sin(p.y*1.1))+.14*sin(clock*2.9+p.y*3.1)+.35*cheer);',
    },
    life({ group, info, time, energy, rnd }) {
      group.add(
        drift({ kind: 'ember', count: 210, size: [0.012, 0.026], wind: [0.35, 0.75, 0.1], swirl: 0.6, range: [10, 2.7, 10], tones: [[2.6, 0.62, 0.08], [2.2, 0.32, 0.03]] }, info, time, rnd),
      )
      const bowls = info.pieces?.find(p => p.name === 'brazier')
      const fires = (bowls?.spots ?? [40, -40, 140, -140].map((a) => { const q = polar(a, 7.9); return [q.x, 0, q.z, 0, 1] })).map(([x, y, z, , s]) => ({ x, y: y + (bowls ? bowls.size[1] * 0.52 * Math.abs(s) : 0.05), z, w: 0.85, h: 1.25 }))
      group.add(flames(time, energy, fires))
    },
  },
  relay: {
    cast: [16, 17, 16, 17, 16, 17, 1, 3, 6, 0, 9],
    stands: sides,
    life({ group, info, time, rnd, pieces }) {
      group.add(drift({ kind: 'mote', count: 150, size: [0.012, 0.03], wind: [1.5, 0.05, 0.5], swirl: 0.5, range: [11, 1.2, 11], tones: [[1, 0.72, 0.42], [1, 0.82, 0.56]] }, info, time, rnd))
      const balloons = [pieces.balloon_a, pieces.balloon_b].filter((b): b is Piece => !!b)
      const rest = balloons.map((b) => b.data.spots!.map((s) => [...s]))
      return (t, _dt, cheer) => {
        for (let k = 0; k < balloons.length; k++) {
          const b = balloons[k]
          for (let i = 0; i < rest[k].length; i++) {
            const [x, y, z, yaw, s] = rest[k][i]
            const a = t * 0.05 + i * 2.1 + k * 1.3,
              d = max(12, Math.hypot(x, z)) * 0.07
            b.place(i, x + sin(a) * d, y + sin(t * 0.21 + i * 1.7 + k) * 0.6 * s + cheer * 0.5 + cos(a * 0.7) * d * 0.3, z + cos(a * 0.8) * d * 0.4, yaw + t * 0.03 + i, s, 0, 0.02 * sin(t * 0.5 + i))
          }
        }
      }
    },
  },
  spire: {
    cast: everyone,
    stands: sides,
    sky: motion.clouds(64, 0.004),
    life({ group, info, time, rnd, pieces }) {
      group.add(drift({ kind: 'mote', count: 70, size: [0.012, 0.024], wind: [0.7, 0.05, 0.3], swirl: 0.4, range: [10, 1.6, 10], tones: [[1.2, 0.95, 0.85], [1.1, 0.9, 0.95]] }, info, time, rnd))
      const { wheel, cabin } = pieces
      if (!wheel) return
      const [x, y, z, yaw] = wheel.data.spots![0],
        r = wheel.data.radius ?? 17,
        n = cabin?.mesh.count ?? 0
      let turn = 0
      return (_t, dt, cheer, hit) => {
        turn += dt * (0.035 + cheer * 0.03 + hit * 0.06)
        wheel.place(0, x, y, z, yaw, 1, 0, turn)
        for (let i = 0; i < n; i++) {
          const a = turn + (i / n) * 2 * PI
          cabin!.place(i, x + cos(a) * r * cos(yaw), y + sin(a) * r, z - cos(a) * r * sin(yaw), yaw, cabin!.data.spots?.[i]?.[4] ?? 1, 0, 0.05 * sin(turn * 9 + i))
        }
      }
    },
  },
  floe: {
    cast: [12, 13, 14, 15],
    stands: sides,
    sky: `
  if(sky>.01){float t=clock*.05,x=(s.x-.5)*6.2832,g=0.,v=0.;
    for(int i=0;i<2;i++){float k=float(i),base=.40+.07*k+.075*sin(x*1.1+k*2.3+t)+.03*sin(x*3.-t*1.9+k*1.7),h=s.y-base-.02*wave(vec2(x*7.+k*5.,t*7.));
      float ray=.35+.65*wave(vec2(x*(30.+k*13.)+.8*sin(t*5.+x*3.),t*5.+k*7.)),body=smoothstep(-.004,.012,h)*exp(-max(h,0.)*(6.5+6.*wave(vec2(x*11.+k*3.,t*3.))));
      body*=ray*exp(-x*x*.34)*(.55+.6*wave(vec2(x*1.7-t*2.,k*9.+t)))*(1.-.4*k);g+=body*exp(-max(h,0.)*5.);v+=body*smoothstep(.02,.3,h);}
    c+=sky*(vec3(.05,.62,.34)*g+vec3(.26,.10,.46)*v)*(1.+.5*cheer);}` + motion.lead(27, -2, -4),
    // the northern lights glow softly on the snow
    floor: { extra: '{float a=.6+.4*sin(clock*.21+p.x*.21+sin(clock*.13+p.y*.17)*1.7);c*=1.+vec3(-.01,.10,.05)*a*(1.+cheer);}' },
    life({ group, info, time, rnd, pieces }) {
      group.add(drift({ kind: 'snow', count: 420, size: [0.012, 0.026], wind: [0.5, -0.55, 0.22], swirl: 0.4, range: [10, 2.8, 10], tones: [[0.9, 0.95, 1], [0.8, 0.88, 1]] }, info, time, rnd))
      const { orca } = pieces
      const spray = splash(info, 46, rnd)
      group.add(spray.mesh)
      if (!orca) return
      const [ox, sea, oz, , scale] = orca.data.spots![0],
        long = orca.data.size[0] * scale
      let next = 5,
        air = -1
      orca.mesh.visible = false
      return (_t, dt, _cheer, hit) => {
        spray.age.value += dt
        spray.mesh.visible = spray.age.value < 1.7
        next -= dt * (1 + hit * 5)
        if (next < 0 && air < 0) {
          air = 0
          next = 15 + rnd() * 9
          orca.mesh.visible = true
          spray.at.value.set(ox - long * 0.42, sea, oz)
          spray.size.value = 1.5
          spray.age.value = 0
          spray.mesh.visible = true
        }
        if (air < 0) return
        // a clean arc out of the water and back, nose always along the path
        const before = air
        air += dt / 2.1
        const u = min(1, air)
        orca.place(0, ox + (u - 0.5) * long * 1.5, sea - long * 0.42 + long * 0.98 * 4 * u * (1 - u), oz, 0, scale, 0, Math.atan2(3.92 * (1 - 2 * u), 1.5) - 0.38)
        if (before < 0.74 && air >= 0.74) {
          spray.at.value.set(ox + long * 0.5, sea, oz)
          spray.size.value = 2.1
          spray.age.value = 0
          spray.mesh.visible = true
        }
        if (air >= 1.05) {
          air = -1
          orca.mesh.visible = false
        }
      }
    },
  },
  harvest: {
    cast: everyone,
    stands: sides,
    sky: motion.clouds(58, 0.0048),
    life({ group, info, time, rnd, pieces }) {
      group.add(
        drift({ kind: 'mote', count: 170, size: [0.012, 0.03], wind: [0.55, 0.02, 0.2], swirl: 0.6, range: [10, 1.7, 10], tones: [[1.4, 1.2, 0.6], [1.3, 1.25, 0.9]] }, info, time, rnd),
        drift({ kind: 'petal', count: 46, size: [0.03, 0.05], wind: [0.9, -0.12, 0.25], swirl: 0.5, range: [10, 1.8, 10], tones: [[0.9, 0.56, 0.03], [0.95, 0.68, 0.08]] }, info, time, rnd),
      )
      const { sails } = pieces
      if (!sails) return
      const home = sails.data.spots!.map((s) => [...s])
      let turn = 0
      return (_t, dt, cheer, hit) => {
        turn += dt * (0.42 + 0.25 * cheer + 0.5 * hit)
        for (let i = 0; i < home.length; i++) {
          const [x, y, z, yaw, s] = home[i]
          sails.place(i, x, y, z, yaw, s, 0, -turn * (1 - i * 0.13) + i * 0.7)
        }
      }
    },
  },
}
/** People on a loose double row; nobody blocks the gate or the view. */
export function audience(s: Scene, rnd: () => number) {
  const out: { x: number; y: number; z: number }[] = []
  for (const [from, to] of s.stands)
    for (let row = 0; row < (s.rows ?? 2); row++) {
      const r = 8.9 + row * 0.78,
        step = 0.72 / r,
        n = floor(rad(to - from) / step)
      for (let i = 0; i < n; i++) {
        if (rnd() < 0.1 + row * 0.07) continue
        const a = rad(from) + (i + 0.5 + (rnd() - 0.5) * 0.5 + row * 0.5) * step,
          q = r + (rnd() - 0.5) * 0.3
        out.push({ x: sin(a) * q, y: 0, z: -cos(a) * q })
      }
    }
  return out
}
