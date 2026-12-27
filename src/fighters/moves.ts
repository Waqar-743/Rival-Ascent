import * as T from 'three'
import type { Socket } from '../contract'
import { loadBytes } from '../assets'
import index from './moves/moves.json'
import url from './moves/moves.bin?url'

/** Recorded fighting moves, stored once for every body (colab/motion/bake.mjs). Lengths are in legs of the body that plays them. */
export interface Motion {
  at: number
  frames: number
  time: number
  hit: number
  limb: Socket
  /** the blow lands with a knee, an elbow or the shoulder */
  joint?: boolean
  /** ground covered until the blow lands, and until the end */
  step: number
  end: number
  side: number
  /** distance and height of the blow, seen from the ground covered so far */
  far: number
  height: number
  /** quick blows of a combination before its last one */
  beats?: Blow[]
}
export type Blow = Pick<Motion, 'hit' | 'limb' | 'joint' | 'far' | 'height'>
/** The blow a motion is about to land, or has just landed. */
export function blow(motion: Motion, u: number): Blow {
  const { beats } = motion
  if (beats)
    for (let i = 0; i < beats.length; i++) {
      const next = beats[i + 1] ?? motion
      if (u < beats[i].hit + 0.5 * (next.hit - beats[i].hit)) return beats[i]
    }
  return motion
}
export const MOTIONS = index as Record<string, Motion>
const WORDS = 45,
  JOINTS = 14
let data: Int16Array | undefined
export async function loadMotions() {
  if (data) return
  const b = await loadBytes(url)
  data = new Int16Array(b.buffer, b.byteOffset, b.byteLength >> 1)
}

const a = new T.Quaternion(),
  b = new T.Quaternion(),
  m = new T.Matrix4(),
  x = new T.Vector3(),
  y = new T.Vector3(),
  z = new T.Vector3()
/** Smallest three: the largest part of the turn was left out, two spare bits tell which. */
function read(o: number, out: T.Quaternion) {
  const d = data!,
    k = (d[o] & 1) | ((d[o + 1] & 1) << 1),
    s = 1 / 8191 / Math.SQRT2
  const p = (d[o] >> 1) * s,
    q = (d[o + 1] >> 1) * s,
    r = (d[o + 2] >> 1) * s,
    w = Math.sqrt(Math.max(0, 1 - p * p - q * q - r * r))
  return k === 0 ? out.set(w, p, q, r) : k === 1 ? out.set(p, w, q, r) : k === 2 ? out.set(p, q, w, r) : out.set(p, q, r, w)
}
/** Turn whose first axis is `along` and whose second axis lies towards `to`. */
function frame(along: T.Vector3, to: T.Vector3) {
  x.copy(along).normalize()
  z.crossVectors(x, to).normalize()
  y.crossVectors(z, x)
  return new T.Quaternion().setFromRotationMatrix(m.makeBasis(x, y, z))
}

/** Plays the shared moves on one skeleton, whatever pose that skeleton was modelled in. */
export class Mover {
  private joints: { bone: T.Bone; before?: T.Quaternion; after?: T.Quaternion }[] = []
  private socket = new T.Vector3()
  readonly leg: number
  constructor(bones: Record<string, T.Bone>, hinge: Record<string, number[]>, sole: number) {
    const add = (name: string, before?: T.Quaternion, after?: T.Quaternion) => this.joints.push({ bone: bones[name], before, after })
    for (const n of ['Hips', 'Spine', 'Chest', 'Head']) add(n)
    const down = new T.Vector3(0, -1, 0)
    for (const s of ['1', '-1']) {
      for (const [upper, lower, end, way] of [
        ['Arm', 'Fore', '', -1],
        ['Thigh', 'Shin', 'Foot', 1],
      ] as const) {
        // the recordings know limbs that hang straight down; carry them over to the way this body was modelled
        const fold = new T.Vector3(...(hinge[upper + s] as [number, number, number])),
          rest = frame(down, new T.Vector3(way, 0, 0))
        const high = rest.clone().multiply(frame(bones[lower + s].position, fold).invert()),
          low = rest.multiply(frame(bones[(end || 'Fist') + s].position, fold).invert())
        add(upper + s, undefined, high)
        add(lower + s, high.clone().invert(), low)
        if (end) add(end + s, low.clone().invert())
      }
      this.socket.addScaledVector(bones['Thigh' + s].position, 0.5)
    }
    this.leg = bones.Shin1.position.length() + bones.Foot1.position.length() + sole
  }
  /** Sets the joints and gives back where the middle of the hips belongs, in metres. u is 0..1. */
  pose(motion: Motion, u: number, mid: T.Vector3) {
    const f = Math.max(0, Math.min(1, u)) * (motion.frames - 1),
      i = Math.min(motion.frames - 2, Math.floor(f)),
      k = f - i,
      d = data!
    let o = (motion.at + i) * WORDS
    mid.set(
      (d[o] + (d[o + WORDS] - d[o]) * k) / 8192,
      (d[o + 1] + (d[o + WORDS + 1] - d[o + 1]) * k) / 8192,
      (d[o + 2] + (d[o + WORDS + 2] - d[o + 2]) * k) / 8192,
    ).multiplyScalar(this.leg)
    o += 3
    for (let j = 0; j < JOINTS; j++, o += 3) {
      const { bone, before, after } = this.joints[j]
      read(o, a).slerp(read(o + WORDS, b), k)
      if (before) a.premultiply(before)
      if (after) a.multiply(after)
      bone.quaternion.copy(a)
    }
  }
  /** Places the hips so that the middle between the legs is at mid. */
  seat(hips: T.Bone, mid: T.Vector3, holder?: T.Bone) {
    hips.position.copy(this.socket).applyQuaternion(hips.quaternion).negate().add(mid)
    if (holder) hips.position.sub(holder.position)
  }
}
