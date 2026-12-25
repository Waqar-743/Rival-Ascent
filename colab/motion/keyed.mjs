// Moves nobody recorded for free use, set by hand: a few key poses, solved on a body of 1.75 m, in the same form as the recordings.
// key: u (0..1), hip [x, y, z] metres, hips / chest / head [turn, lean forward, tilt] in degrees as seen in the world,
//      left / right [x, y, z, turn, toes down] ankle, handL / handR [x, y, z] from the middle of the shoulders, turned with the chest
import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import { limb } from './source.mjs'

const RAD = Math.PI / 180, V = (a) => new Vector3(a[0], a[1], a[2]), THIGH = .44, SHIN = .42, UPPER = .3, FORE = .27
const guard = { handL: [.12, -.02, .36], handR: [-.1, -.08, .24] }, stand = { u: 0, hip: [0, .87, 0], hips: [-35, 6, 0], chest: [-35, 10, 0], head: [0, 0, 0], left: [.1, .08, .26, -10, 0], right: [-.12, .09, -.27, -45, 12], ...guard }
export const KEYED = {
  // drop onto the front leg, both hands to the floor, the back leg goes all the way round
  'spin-sweep': { limb: 'right foot', hit: .52, keys: [stand,
    { u: .16, hip: [.05, .62, .1], hips: [-120, 28, 0], chest: [-135, 48, 0], head: [-110, 25, 0], left: [.12, .08, .24, -70, 20], right: [-.2, .1, -.3, -120, 20], handL: [.2, -.3, .3], handR: [-.2, -.34, .3] },
    { u: .32, hip: [.08, .4, .12], hips: [-215, 30, 0], chest: [-235, 58, 0], head: [-215, 40, 0], left: [.12, .13, .2, -180, 45], right: [-.62, .1, -.38, -215, 0], handL: [.2, -.44, .2], handR: [-.18, -.46, .2] },
    { u: .43, hip: [.08, .38, .12], hips: [-285, 26, -6], chest: [-300, 52, 0], head: [-295, 30, 0], left: [.1, .13, .18, -250, 45], right: [-.68, .1, .32, -280, 0], handL: [.2, -.46, .2], handR: [-.18, -.42, .24] },
    { u: .52, hip: [.07, .38, .12], hips: [-340, 20, -10], chest: [-345, 42, 0], head: [-352, 14, 0], left: [.09, .12, .14, -300, 40], right: [-.1, .1, .96, -330, -5], handL: [.24, -.42, .22], handR: [-.24, -.34, .28] },
    { u: .62, hip: [.05, .4, .1], hips: [-385, 18, -8], chest: [-380, 34, 0], head: [-362, 8, 0], left: [.08, .1, .1, -340, 25], right: [.55, .1, .62, -390, 0], handL: [.26, -.3, .3], handR: [-.24, -.2, .32] },
    { u: .8, hip: [.02, .62, .02], hips: [-385, 14, 0], chest: [-385, 22, 0], head: [-360, 4, 0], left: [.1, .08, .24, -368, 0], right: [.12, .12, -.14, -400, 20], handL: [.16, -.12, .34], handR: [-.14, -.12, .28] },
    { ...stand, u: 1, hips: [-395, 6, 0], chest: [-395, 10, 0], head: [-360, 0, 0], left: [.1, .08, .26, -370, 0], right: [-.12, .09, -.27, -405, 12] }] },
  // sit onto the back leg and cut the ankles with the front one
  'cut-sweep': { limb: 'right foot', hit: .47, keys: [stand,
    { u: .2, hip: [.06, .6, .1], hips: [-50, 18, 0], chest: [-60, 26, 0], head: [-10, 8, 0], left: [.12, .1, .2, 10, 20], right: [-.42, .1, -.34, -60, 10], handL: [.26, -.1, .3], handR: [-.24, -.24, .2] },
    { u: .36, hip: [.08, .42, .08], hips: [-20, 6, 14], chest: [-30, 24, 6], head: [0, 6, 0], left: [.12, .13, .14, 35, 45], right: [-.72, .09, .16, -20, 0], handL: [.34, -.18, .24], handR: [-.2, -.42, -.05] },
    { u: .47, hip: [.08, .4, .06], hips: [28, 0, 18], chest: [10, 20, 8], head: [0, 4, 0], left: [.13, .13, .1, 60, 45], right: [-.12, .09, .92, 40, 0], handL: [.4, -.1, .1], handR: [-.24, -.46, -.12] },
    { u: .58, hip: [.07, .42, .05], hips: [55, 4, 12], chest: [30, 20, 4], head: [2, 4, 0], left: [.12, .12, .08, 70, 40], right: [.42, .1, .72, 80, 0], handL: [.4, -.14, .06], handR: [-.24, -.42, -.05] },
    { u: .78, hip: [.03, .62, .02], hips: [0, 14, 0], chest: [-10, 22, 0], head: [0, 2, 0], left: [.1, .08, .14, 20, 10], right: [-.1, .14, .12, -10, 10], handL: [.18, -.08, .34], handR: [-.16, -.16, .24] },
    { ...stand, u: 1 }] },
  // both palms from the hip, the whole body behind them
  'twin-palms': { limb: 'left hand', hit: .42, keys: [stand,
    { u: .22, hip: [0, .78, -.08], hips: [-60, 4, 0], chest: [-68, 0, 0], head: [0, 0, 0], left: [.08, .1, .24, -5, 0], right: [-.12, .08, -.27, -60, 0], handL: [.06, -.26, .16], handR: [-.14, -.34, .02] },
    { u: .42, hip: [0, .76, .22], hips: [-8, 10, 0], chest: [0, 14, 0], head: [0, -4, 0], left: [.1, .08, .5, 0, 0], right: [-.12, .12, -.3, -40, 30], handL: [.09, -.08, .56], handR: [-.09, -.2, .54] },
    { u: .56, hip: [0, .76, .23], hips: [-8, 10, 0], chest: [0, 14, 0], head: [0, -4, 0], left: [.1, .08, .5, 0, 0], right: [-.12, .12, -.3, -40, 30], handL: [.09, -.06, .53], handR: [-.09, -.18, .51] },
    { ...stand, u: 1, hip: [0, .87, .2], left: [.1, .08, .46, -10, 0], right: [-.12, .09, -.07, -45, 12] }] },
  // a sign with both hands, then the fist goes down to the ground and the smoke comes up
  'vanish': { limb: 'right hand', hit: .7, keys: [stand,
    { u: .3, hip: [0, .72, -.04], hips: [-20, 12, 0], chest: [-14, 18, 0], head: [0, 10, 0], left: [.13, .08, .2, 0, 0], right: [-.15, .1, -.26, -40, 20], handL: [.03, .02, .24], handR: [-.03, -.05, .24] },
    { u: .5, hip: [0, .7, -.05], hips: [-20, 13, 0], chest: [-14, 20, 0], head: [0, 12, 0], left: [.13, .08, .2, 0, 0], right: [-.15, .1, -.26, -40, 20], handL: [.03, .03, .23], handR: [-.03, -.04, .23] },
    { u: .7, hip: [.02, .42, .02], hips: [-10, 34, 0], chest: [14, 58, 0], head: [6, 30, 0], left: [.15, .08, .24, 5, 0], right: [-.14, .16, -.3, -20, 50], handL: [.26, -.2, .2], handR: [-.05, -.5, .3] },
    { u: 1, hip: [.02, .4, .02], hips: [-10, 34, 0], chest: [14, 58, 0], head: [4, 34, 0], left: [.15, .08, .24, 5, 0], right: [-.14, .16, -.3, -20, 50], handL: [.28, -.22, .18], handR: [-.05, -.5, .3] }] },
  // the open lead hand wipes a strike aside while the other one is already loaded
  'parry': { limb: 'left hand', hit: .5, keys: [stand,
    { u: .3, hip: [-.02, .84, -.07], hips: [-52, 2, 0], chest: [-60, 0, 4], head: [-6, 0, 0], left: [.09, .1, .24, -12, 0], right: [-.13, .08, -.28, -55, 0], handL: [.3, .08, .38], handR: [-.13, -.14, .1] },
    { u: .56, hip: [.04, .82, .02], hips: [-46, 6, 0], chest: [-44, 8, -3], head: [0, 2, 0], left: [.1, .08, .3, -8, 0], right: [-.13, .08, -.27, -55, 0], handL: [-.06, .1, .4], handR: [-.13, -.15, .08] },
    { u: 1, hip: [.03, .84, .08], hips: [-38, 8, 0], chest: [-34, 12, 0], head: [0, 2, 0], left: [.1, .08, .36, -8, 0], right: [-.12, .09, -.2, -48, 10], handL: [.02, -.02, .34], handR: [-.12, -.1, .16] }] },
  // shoulder first, legs driving
  'shoulder': { limb: 'right hand', part: 'shoulder', hit: .48, keys: [stand,
    { u: .2, hip: [0, .7, -.06], hips: [-50, 24, 0], chest: [-55, 34, 0], head: [0, 10, 0], left: [.1, .12, .26, 0, 0], right: [-.14, .1, -.28, -40, 20], handL: [.22, -.2, .22], handR: [-.18, -.3, .12] },
    { u: .48, hip: [0, .72, .42], hips: [30, 34, 0], chest: [62, 42, 0], head: [10, 8, 0], left: [.12, .08, .52, 0, 0], right: [-.12, .2, -.1, -10, 50], handL: [.1, -.3, .16], handR: [-.02, -.32, .2] },
    { u: .62, hip: [0, .74, .5], hips: [30, 32, 0], chest: [60, 40, 0], head: [10, 6, 0], left: [.12, .08, .52, 0, 0], right: [-.14, .1, .42, 0, 10], handL: [.12, -.28, .18], handR: [-.04, -.3, .22] },
    { ...stand, u: 1, hip: [0, .87, .5], left: [.1, .08, .74, -10, 0], right: [-.12, .09, .23, -45, 12] }] },
}
function spline(keys, get) { // smooth curve through the keys, flat where the direction changes
  const u = keys.map((k) => k.u), y = keys.map(get), n = u.length, d = [], m = []
  for (let i = 0; i + 1 < n; i++) d[i] = (y[i + 1] - y[i]) / (u[i + 1] - u[i])
  for (let i = 0; i < n; i++) m[i] = i === 0 || i === n - 1 ? 0 : d[i - 1] * d[i] <= 0 ? 0 : 2 / (1 / d[i - 1] + 1 / d[i])
  return (x) => { let i = 0; while (i < n - 2 && x > u[i + 1]) i++; const h = u[i + 1] - u[i], t = Math.min(1, Math.max(0, (x - u[i]) / h)), a = t * t * (3 - 2 * t); return y[i] * (1 - a) + y[i + 1] * a + h * (t * (1 - t) * (1 - t) * m[i] + t * t * (t - 1) * m[i + 1]) }
}
function solve(root, goal, a, b, pole, arm) {
  const d = goal.clone().sub(root), l = Math.min(a + b - .002, Math.max(.12, d.length())); d.normalize()
  const h = (l * l + a * a - b * b) / (2 * l), side = pole.clone().addScaledVector(d, -pole.dot(d)).normalize(), mid = root.clone().addScaledVector(d, h).addScaledVector(side, Math.sqrt(Math.max(0, a * a - h * h))), end = root.clone().addScaledVector(d, l)
  const hinge = d.clone().cross(side).normalize(); if (!arm) hinge.negate(); else hinge.negate()
  return { mid, end, turn: limb(root, mid, end, hinge, arm) }
}
/** The same kind of object read() gives for a recording. */
export function keyed(name) {
  const { keys } = KEYED[name], n = 97, line = (part, k) => spline(keys, (x) => x[part][k]), all = Object.fromEntries(['hip', 'hips', 'chest', 'head', 'left', 'right', 'handL', 'handR'].map((p) => [p, keys[0][p].map((_, k) => line(p, k))]))
  const turn = ([y, x, z]) => new Quaternion().setFromEuler(new Euler(x * RAD, y * RAD, z * RAD, 'YXZ'))
  const pose = (f) => {
    const at = (p) => all[p].map((c) => c(f / (n - 1))), mid = V(at('hip')), hips = turn(at('hips')), chest = turn(at('chest')), head = turn(at('head'))
    const back = hips.clone().slerp(chest, .5), neck = mid.clone().add(new Vector3(0, .2, 0).applyQuaternion(back)).add(new Vector3(0, .3, 0).applyQuaternion(chest))
    const sides = [1, -1].map((s) => {
      const l = at(s > 0 ? 'left' : 'right'), h = at(s > 0 ? 'handL' : 'handR'), hip = mid.clone().add(new Vector3(s * .095, 0, 0).applyQuaternion(hips)), foot = turn([l[3], l[4], 0]), ahead = new Vector3(s * .12, .1, 1).applyQuaternion(foot).add(new Vector3(0, 0, .35).applyQuaternion(hips))
      const leg = solve(hip, V(l), THIGH, SHIN, ahead, false), shoulder = neck.clone().add(new Vector3(s * .18, 0, 0).applyQuaternion(chest)), arm = solve(shoulder, neck.clone().add(V(h).applyQuaternion(chest)), UPPER, FORE, new Vector3(s * .5, -1, -.4).applyQuaternion(chest), true)
      return { leg: leg.turn, arm: arm.turn, foot, hip, knee: leg.mid, ankle: leg.end, toe: leg.end.clone().add(new Vector3(0, -.04, .13).applyQuaternion(foot)), shoulder, elbow: arm.mid, wrist: arm.end }
    })
    return { mid, hips, chest, head, sides }
  }
  return { n, rate: 96, leg: .86, sole: .08, pose }
}
