import * as T from 'three'
import { point } from './rig'

export interface StripData {
  /** bones from the fixed end to the loose end */
  bones: string[]
  /** loose end, seen from the last bone */
  tip: number[]
  /** direction away from the body, seen from the bone it hangs on */
  out: number[]
  /** how firmly it keeps its own shape, 0 = limp cloth, 1 = stiff */
  firm: number
  /** thickness of the thighs it may rest on, 0 = never touches them */
  thigh?: number
}
const a = new T.Vector3(),
  b = new T.Vector3(),
  c = new T.Vector3(),
  out = new T.Vector3()
const home = new T.Quaternion(),
  swing = new T.Quaternion(),
  local = new T.Quaternion()

/** Hair tails, belt ends and sashes: a short chain of weights that falls, swings and rests against the body. */
export class Strip {
  private bones: T.Bone[]
  private spot: T.Vector3[]
  private was: T.Vector3[]
  private rest: T.Vector3[]
  private reach: number[]
  private out: T.Vector3
  private body: T.Object3D
  private fresh = true
  constructor(
    private data: StripData,
    byName: Record<string, T.Bone>,
    private thighs: [T.Bone, T.Bone][],
  ) {
    this.bones = data.bones.map((n) => byName[n])
    this.body = this.bones[0].parent!
    this.rest = this.bones.map((_, i) => (this.bones[i + 1] ? this.bones[i + 1].position.clone() : new T.Vector3(...(data.tip as [number, number, number]))))
    this.reach = this.rest.map((r) => r.length())
    this.spot = this.rest.map(() => new T.Vector3())
    this.was = this.rest.map(() => new T.Vector3())
    this.out = new T.Vector3(...(data.out as [number, number, number])).normalize()
  }
  /** Where the strip would be if it were a stiff part of the body. */
  private stiff(i: number, to: T.Vector3) {
    to.copy(this.bones[0].position)
    for (let k = 0; k <= i; k++) to.add(this.rest[k])
    return to.applyMatrix4(this.body.matrixWorld)
  }
  update(dt: number) {
    const { bones, spot, was, reach, body, data } = this,
      n = spot.length
    const root = a.copy(bones[0].position).applyMatrix4(body.matrixWorld).clone()
    if (this.fresh || spot[0].distanceToSquared(root) > 0.5) {
      for (let i = 0; i < n; i++) {
        this.stiff(i, spot[i])
        was[i].copy(spot[i])
      }
      this.fresh = false
    }
    home.setFromRotationMatrix(body.matrixWorld)
    out.copy(this.out).applyQuaternion(home)
    const steps = Math.min(6, Math.max(1, Math.ceil(dt * 120))),
      h = Math.min(dt, 0.05) / steps
    if (h > 1e-5)
      for (let s = 0; s < steps; s++) {
        const keep = Math.exp(-h * 2.6),
          pull = 1 - Math.exp(-h * 60 * data.firm)
        for (let i = 0; i < n; i++) {
          b.subVectors(spot[i], was[i]).multiplyScalar(keep)
          const quick = b.length() / h
          if (quick > 9) b.multiplyScalar(9 / quick)
          was[i].copy(spot[i])
          spot[i].add(b)
          spot[i].y -= 9.8 * h * h
          spot[i].lerp(this.stiff(i, c), pull)
          // never into the body it hangs on
          const deep = c.dot(out) - 0.012 - spot[i].dot(out)
          if (deep > 0) spot[i].addScaledVector(out, deep * 0.6)
        }
        if (data.thigh)
          for (const [hip, knee] of this.thighs) {
            point(hip, a)
            point(knee, b).sub(a)
            const l2 = b.lengthSq()
            for (let i = 0; i < n; i++) {
              const t = Math.max(0, Math.min(1, c.subVectors(spot[i], a).dot(b) / l2))
              c.addScaledVector(b, -t)
              const d = c.length()
              if (d < data.thigh && d > 1e-4) spot[i].addScaledVector(c, (data.thigh - d) / d)
            }
          }
        for (let k = 0; k < 3; k++)
          for (let i = 0; i < n; i++) {
            const from = i ? spot[i - 1] : root
            b.subVectors(spot[i], from)
            const l = b.length() || 1e-6
            b.multiplyScalar((reach[i] - l) / l)
            if (i && k < 2) {
              spot[i].addScaledVector(b, 0.55)
              spot[i - 1].addScaledVector(b, -0.45)
            } else spot[i].add(b)
          }
      }
    for (let i = 0; i < n; i++) {
      a.copy(this.rest[i]).applyQuaternion(home).normalize()
      b.subVectors(spot[i], i ? spot[i - 1] : root).normalize()
      swing.setFromUnitVectors(a, b).multiply(home)
      bones[i].quaternion.copy(local.copy(home).invert().multiply(swing))
      home.copy(swing)
    }
    bones[0].updateMatrixWorld(true)
  }
}
