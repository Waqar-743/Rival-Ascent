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
  /** set for cloth in front of or behind the legs: it rides on the thighs */
  thigh?: number
}
const a = new T.Vector3(),
  b = new T.Vector3(),
  c = new T.Vector3(),
  out = new T.Vector3()
const home = new T.Quaternion(),
  tilt = new T.Quaternion(),
  swing = new T.Quaternion(),
  local = new T.Quaternion()

/** Hair tails, belt ends and sashes: a short chain of weights that falls, swings and rests against the body. */
export class Strip {
  private bones: T.Bone[]
  private spot: T.Vector3[]
  private was: T.Vector3[]
  private rest: T.Vector3[]
  private offsets: T.Vector3[]
  private targets: T.Vector3[]
  private reach: number[]
  private out: T.Vector3
  private body: T.Object3D
  private fresh = true
  private anchor = new T.Vector3()
  /** Thighs this strip lies on, with their angle towards it in the modelled pose, and how far they lift it now. */
  private legs: { hip: T.Bone; knee: T.Bone; rest: number }[] = []
  private lift = 0
  private hinge: T.Vector3
  constructor(
    private data: StripData,
    byName: Record<string, T.Bone>,
    thighs: [T.Bone, T.Bone][],
  ) {
    this.bones = data.bones.map((n) => byName[n])
    this.body = this.bones[0].parent!
    this.rest = this.bones.map((_, i) => (this.bones[i + 1] ? this.bones[i + 1].position.clone() : new T.Vector3(...(data.tip as [number, number, number]))))
    this.reach = this.rest.map((r) => r.length())
    const sum = new T.Vector3()
    this.offsets = this.rest.map(r => sum.add(r).clone())
    this.targets = this.rest.map(() => new T.Vector3())
    this.spot = this.rest.map(() => new T.Vector3())
    this.was = this.rest.map(() => new T.Vector3())
    this.out = new T.Vector3(...(data.out as [number, number, number])).normalize()
    this.hinge = new T.Vector3(0, -1, 0).cross(this.out).normalize()
    // a strip at one side only knows the leg of that side
    const side = this.bones[0].position.x
    if (data.thigh)
      for (const [hip, knee] of thighs)
        if (Math.abs(side) < 0.06 || Math.sign(hip.position.x) === Math.sign(side)) this.legs.push({ hip, knee, rest: this.angle(knee.position) })
  }
  /** How far a thigh, seen from the hips, points towards the strip. */
  private angle(thigh: T.Vector3) {
    return Math.atan2(thigh.dot(this.out), -thigh.y)
  }
  /** Where the strip lies when nothing swings: as modelled, lifted by the thighs. */
  private stiff(i: number, to: T.Vector3) {
    to.copy(this.offsets[i])
    if (this.lift) to.applyQuaternion(tilt)
    return to.add(this.bones[0].position).applyMatrix4(this.body.matrixWorld)
  }
  update(dt: number, hold = false) {
    const { bones, spot, was, reach, body, data } = this,
      n = spot.length
    const root = this.anchor.copy(bones[0].position).applyMatrix4(body.matrixWorld)
    home.setFromRotationMatrix(body.matrixWorld)
    const upright = 1 - 2 * (home.x * home.x + home.z * home.z)
    // a body that lies down keeps its cloth close to it
    const firm = Math.max(data.firm, data.thigh ? Math.min(0.9, (0.8 - upright) * 1.6) : 0)
    if (this.legs.length) {
      let most = 0,
        least = Infinity
      for (const { hip, knee, rest } of this.legs) {
        const up = Math.max(0, this.angle(point(knee, b).sub(point(hip, c)).applyQuaternion(local.copy(home).invert())) - rest)
        most = Math.max(most, up)
        least = Math.min(least, up)
      }
      // on the ground a bent knee does not hold it up: it slides down to the other leg, or off the hip
      const slide = Math.max(0, Math.min(1, (0.8 - upright) * 1.4))
      most = this.legs.length > 1 ? most - (most - least) * 0.85 * slide : most * (1 - 0.8 * slide)
      this.lift += (Math.min(most, 1.9) - this.lift) * (this.fresh ? 1 : 1 - Math.exp(-dt * 38))
      tilt.setFromAxisAngle(this.hinge, this.lift)
    }
    for (let i = 0; i < n; i++) this.stiff(i, this.targets[i])
    if (this.fresh || spot[0].distanceToSquared(root) > 0.5) {
      for (let i = 0; i < n; i++) {
        spot[i].copy(this.targets[i])
        was[i].copy(spot[i])
      }
      this.fresh = false
    }
    out.copy(this.out).applyQuaternion(home)
    if (this.lift) out.copy(this.out).applyQuaternion(tilt).applyQuaternion(home)
    const steps = Math.min(6, Math.max(1, Math.ceil(dt * 120))),
      h = Math.min(dt, 0.05) / steps
    if (h > 1e-5) {
      const keep = Math.exp(-h * 2.6),
        pull = 1 - Math.exp(-h * 60 * firm)
      for (let s = 0; s < steps; s++) {
        for (let i = 0; i < n; i++) {
          b.subVectors(spot[i], was[i]).multiplyScalar(keep)
          const quick = b.length() / h
          if (quick > 9) b.multiplyScalar(9 / quick)
          was[i].copy(spot[i])
          spot[i].add(b)
          spot[i].y -= 9.8 * h * h
          const target = this.targets[i]
          spot[i].lerp(target, pull)
          // never into the body it hangs on
          const deep = target.dot(out) - 0.012 - spot[i].dot(out)
          if (deep > 0) spot[i].addScaledVector(out, deep * 0.6)
          // nor far from where the legs hold it
          if (data.thigh) {
            b.subVectors(spot[i], target)
            const far = b.length(),
              most = reach[i] * (0.75 - 0.6 * firm)
            if (far > most) spot[i].copy(target).addScaledVector(b, most / far)
          }
          // and never through the ground
          if (spot[i].y < 0.012) spot[i].y = 0.012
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
    }
    // Cloth participates in skin contact. Keep its trajectory exact even
    // when the standing pose displays its turns only every other frame.
    if (hold) return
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
