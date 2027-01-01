import * as T from 'three'
import { Chain, clamp, ease, point } from './rig'

const S = new T.Vector3(),
  E = new T.Vector3(),
  W = new T.Vector3(),
  n = new T.Vector3(),
  c = new T.Vector3(),
  z = new T.Vector3()
const m = new T.Matrix4(),
  root = new T.Quaternion(),
  high = new T.Quaternion(),
  low = new T.Quaternion(),
  held = new T.Quaternion(),
  rel = new T.Quaternion(),
  step = new T.Quaternion(),
  base = new T.Quaternion()

/** how far the upper arm rises above the shoulder before the forearm takes over, rad */
const HIGH = 0.66
// Radians, measured from a straight elbow and a neutral wrist. Leave room
// for the recorded open-palm strikes (1.05 rad of wrist extension).
export const ELBOW = 2.62, WRIST_BEND = 1.12, WRIST_SIDE = .35
const elbowCos = Math.cos(ELBOW)

/** Orientation whose first axis is a and whose second lies towards b. */
function facing(a: T.Vector3, b: T.Vector3, out: T.Quaternion) {
  z.crossVectors(a, b).normalize()
  c.crossVectors(z, a)
  return out.setFromRotationMatrix(m.makeBasis(a, c, z))
}
/** Angle of the part of q that turns about axis. */
function twist(q: T.Quaternion, axis: T.Vector3) {
  const a = 2 * Math.atan2(q.x * axis.x + q.y * axis.y + q.z * axis.z, q.w)
  return a > Math.PI ? a - 2 * Math.PI : a < -Math.PI ? a + 2 * Math.PI : a
}

/**
 * An arm or leg with the anatomy a real body needs: elbows and knees fold about their own hinge, the twist of a
 * segment is spread from joint to joint, and hands and feet stay within what wrists and ankles allow.
 */
export class Limb extends Chain {
  private along: T.Vector3
  private below: T.Vector3
  private highRest = new T.Quaternion()
  private lowRest = new T.Quaternion()
  private thumb = new T.Vector3()
  private socket: T.Vector3
  /** wanted palm turn (0 = thumb up, 1 = palm down) and wrist bend (positive = hand back, palm first) for this frame */
  private palm = { turn: 0, bend: 0, deviation: 0, k: 0 }
  constructor(
    private trunk: T.Bone,
    upper: T.Bone,
    lower: T.Bone,
    tip: T.Bone,
    private highRoll: T.Bone,
    private lowRoll: T.Bone,
    private hinge: T.Vector3,
    private side: number,
    private arm: boolean,
    /** distance from the wrist to the middle of the fist */
    public grip = 0,
  ) {
    super(upper, lower, tip)
    this.along = lower.position.clone().normalize()
    this.socket = upper.position.clone()
    this.below = tip.position.clone().normalize()
    this.b += grip
    facing(this.along, hinge, this.highRest).invert()
    facing(this.below, hinge, this.lowRest).invert()
    this.thumb.crossVectors(hinge, this.below).normalize()
  }
  private previous = new T.Vector3()
  // Parallel transport the bend direction about the current reach axis.
  // A straight limb has no unique bend plane. Limit rotation as the joint
  // folds again, keeping both the end point and its orientation unchanged.
  stabilize(dt: number) {
    const { upper, lower, tip } = this
    point(upper,S)
    E.subVectors(point(lower,W),S)
    z.subVectors(point(tip,W),S).normalize()
    E.addScaledVector(z,-E.dot(z))
    const radius = E.length()
    if (radius < .008) return
    E.divideScalar(radius)
    c.copy(this.previous).addScaledVector(z,-this.previous.dot(z))
    if (c.lengthSq() > .001 && dt > 0) {
      c.normalize()
      const angle = Math.atan2(n.crossVectors(c,E).dot(z),c.dot(E))
      const limit = dt * Math.min(23, 4.2 / radius)
      if (Math.abs(angle) > limit) {
        const correction = clamp(angle,-limit,limit)-angle
        held.setFromRotationMatrix(tip.matrixWorld)
        root.setFromRotationMatrix(upper.parent!.matrixWorld)
        step.setFromAxisAngle(z,correction)
        E.applyQuaternion(step)
        high.copy(step).multiply(root).premultiply(root.invert())
        upper.quaternion.premultiply(high)
        upper.updateMatrixWorld(true)
        // The hand travels with its forearm. Counter-rotating a wrist here
        // could put the palm beyond the stops set by settle().
        if (!this.arm) {
          tip.quaternion.setFromRotationMatrix(lower.matrixWorld).invert().multiply(held)
          tip.updateMatrixWorld(true)
        }
      }
    }
    this.previous.copy(E)
  }
  private upperPose = new T.Quaternion()
  private lowerPose = new T.Quaternion()
  private tipPose = new T.Quaternion()
  private sampled = false
  reset() {
    this.previous.set(0, 0, 0)
    this.sampled = false
  }
  // Smooth in model space so a turn in the trunk doesn't get amplified
  // at the end of the chain. A planted foot and the impact use zero lag.
  smooth(weight: number, maxTurn = 0) {
    const { upper, lower, tip } = this
    high.setFromRotationMatrix(upper.matrixWorld)
    low.setFromRotationMatrix(lower.matrixWorld)
    if (!this.arm) held.setFromRotationMatrix(tip.matrixWorld)
    if (maxTurn && this.sampled) {
      const dot = Math.min(Math.abs(high.dot(this.upperPose)), Math.abs(low.dot(this.lowerPose)))
      if (dot < Math.cos(maxTurn * .5)) weight = Math.max(weight, 1 - maxTurn / (2 * Math.acos(dot)))
    }
    this.sampled = true
    if (weight) {
      high.slerp(this.upperPose,weight)
      low.slerp(this.lowerPose,weight)
      // Interpolating two model-space turns can fold the arm farther
      // than either endpoint. Rotate the forearm back to its stop.
      if (this.arm) {
        E.copy(this.along).applyQuaternion(high)
        W.copy(this.below).applyQuaternion(low)
        if (E.dot(W) < elbowCos) {
          n.crossVectors(E, W).normalize()
          S.copy(E).applyAxisAngle(n, ELBOW)
          low.premultiply(step.setFromUnitVectors(W, S))
        }
      }
      upper.quaternion.setFromRotationMatrix(upper.parent!.matrixWorld).invert().multiply(high)
      lower.quaternion.copy(high).invert().multiply(low)
      if (!this.arm) tip.quaternion.copy(low).invert().multiply(held.slerp(this.tipPose,weight))
    }
    this.upperPose.copy(high)
    this.lowerPose.copy(low)
    if (!this.arm) this.tipPose.copy(held)
  }
  /** Middle of the fist, or the ankle. */
  end(out: T.Vector3) {
    return this.grip ? out.copy(this.below).multiplyScalar(this.b).applyMatrix4(this.lower.matrixWorld) : point(this.tip, out)
  }
  hold(turn: number, bend = 0, k = 1, deviation = 0) {
    const p = this.palm
    p.turn += (turn - p.turn) * k
    p.bend += (bend - p.bend) * k
    p.deviation += (deviation - p.deviation) * k
    p.k = Math.max(p.k, k)
  }
  /** Nobody lifts the upper arm straight up beside the ear: above HIGH the elbow goes out to the side and the forearm does the rest. */
  private ease(e: T.Vector3) {
    S.copy(e).applyQuaternion(step.copy(root).invert())
    const up = Math.asin(clamp(S.y, -1, 1))
    if (up <= HIGH) return
    const flat = HIGH + 0.32 * Math.tanh((up - HIGH) / 0.45)
    S.x += this.side * 0.5 * (up - flat)
    S.y = 0
    S.normalize().multiplyScalar(Math.cos(flat)).setY(Math.sin(flat))
    e.copy(S).applyQuaternion(root)
  }
  /** Call once per frame when every joint is where it should be. */
  settle(turn = 0.35, planted = false) {
    const { upper, lower, tip, along, below, hinge, side } = this
    if (this.direct) {
      E.copy(this.upperDirection)
      W.copy(this.lowerDirection)
      held.copy(this.tipRotation)
      this.direct = false
    } else {
      point(upper, S)
      point(lower, E)
      point(tip, W)
      if (!this.arm) held.setFromRotationMatrix(tip.matrixWorld)
      W.sub(E).normalize()
      E.sub(S).normalize()
    }
    root.setFromRotationMatrix(this.trunk.matrixWorld)
    if (this.arm) this.ease(E)
    // hinge: where the pose bends if it bends, otherwise where it already points
    S.crossVectors(E, W)
    const fold = S.length()
    if (fold >= .3) n.copy(S).divideScalar(fold)
    else {
      n.copy(hinge).applyQuaternion(high.setFromRotationMatrix(upper.matrixWorld))
      n.addScaledVector(E, -n.dot(E)).normalize()
      if (fold > 0.03) {
        S.divideScalar(fold)
        if (S.dot(n) < -0.2) S.negate()
        n.lerp(S, ease(fold, 0.03, 0.28)).normalize()
      }
    }
    if (this.arm && E.dot(W) < elbowCos) W.copy(E).applyAxisAngle(n, ELBOW)
    facing(E, n, high).multiply(this.highRest)
    facing(W, n, low).multiply(this.lowRest)
    // shoulder or hip end: plain swing out of the body
    S.copy(E).applyQuaternion(step.copy(root).invert())
    if (this.arm) {
      // the shoulder blade goes along when an arm is raised above the shoulder
      const up = this.a * ease(S.y, 0.08, 0.95)
      upper.position.set(this.socket.x - side * 0.07 * up, this.socket.y + 0.17 * up, this.socket.z)
    }
    base.setFromUnitVectors(along, S).premultiply(root)
    const turned = twist(rel.copy(base).invert().multiply(high), along)
    base.multiply(step.setFromAxisAngle(along, turned * ease(Math.abs(turned), Math.PI, 2.15) * (this.arm ? 0.3 : 0.55)))
    upper.quaternion.copy(rel.copy(root).invert().multiply(base))
    this.highRoll.quaternion.copy(base.invert()).multiply(high)
    lower.quaternion.copy(this.highRoll.quaternion).multiply(rel.copy(high).invert().multiply(low))
    if (this.arm) {
      const p = this.palm
      turn += (p.turn - turn) * p.k
      const a = side * turn * 1.5
      this.lowRoll.quaternion.setFromAxisAngle(below, a)
      const bend = clamp(p.bend * p.k, -WRIST_BEND, WRIST_BEND)
      const deviation = clamp(p.deviation * p.k, -WRIST_SIDE, WRIST_SIDE)
      tip.quaternion.copy(this.lowRoll.quaternion)
      if (bend) tip.quaternion.multiply(step.setFromAxisAngle(this.thumb, side * bend))
      if (deviation) tip.quaternion.multiply(step.setFromAxisAngle(S.crossVectors(below, this.thumb), side * deviation))
      p.turn = p.bend = p.deviation = p.k = 0
    } else {
      rel.copy(low).invert().multiply(held)
      // Preserve floor contact when the shin flexes in a low stance.
      if (planted) tip.quaternion.copy(rel)
      else {
        if (rel.w < 0) rel.set(-rel.x, -rel.y, -rel.z, -rel.w)
        const s = Math.hypot(rel.x, rel.y, rel.z),
          k = s > 1e-5 ? (2 * Math.atan2(s, rel.w)) / s : 2
        S.set(clamp(rel.x * k, -0.95, 0.95), clamp(rel.y * k, -0.62, 0.62), clamp(rel.z * k, -0.5, 0.5))
        // At half a turn either quaternion sign is equally good. Relax
        // toward a neutral ankle instead of switching between joint limits.
        S.multiplyScalar(ease(rel.w, 0, .32))
        const l = S.length()
        tip.quaternion.setFromAxisAngle(l > 1e-5 ? S.divideScalar(l) : S.set(1, 0, 0), l)
      }
      this.lowRoll.quaternion.setFromAxisAngle(below, clamp(twist(tip.quaternion, below), -0.6, 0.6))
    }
    upper.updateMatrixWorld(true)
  }
}
