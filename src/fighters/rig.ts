import * as T from 'three'

export const clamp = (v: number, min = 0, max = 1) => Math.max(min, Math.min(max, v))
export function ease(x: number, a = 0, b = 1) {
  const k = clamp((x - a) / (b - a))
  return k * k * (3 - 2 * k)
}
export const pulse = (x: number, a: number, b: number, c: number, d: number) => ease(x, a, b) * ease(x, d, c)
export const mix = (a: number, b: number, k: number) => a + (b - a) * k
const dir = new T.Vector3(),
  bend = new T.Vector3(),
  axis = new T.Vector3(),
  dest = new T.Vector3()
const q = new T.Quaternion(),
  inv = new T.Quaternion(),
  e = new T.Euler()
export const point = (n: T.Object3D, out: T.Vector3) => out.setFromMatrixPosition(n.matrixWorld)

// All IK works in the unparented model frame. Preserve each clip's twist while
// rotating the two links into the plane containing the requested bend pole.
function aim(n: T.Bone, child: T.Bone, delta: T.Vector3, weight: number, upper: boolean) {
  inv.setFromRotationMatrix(n.parent!.matrixWorld).invert()
  axis.copy(child.position).normalize().applyQuaternion(n.quaternion)
  dest.copy(delta).normalize().applyQuaternion(inv)
  q.setFromUnitVectors(axis, dest).multiply(n.quaternion)
  n.quaternion.slerp(q, weight)
  // The lower solve only reads its parent's new turn. Its own world
  // matrix and children would be immediately overwritten in that solve.
  if (upper) n.updateWorldMatrix(false, false)
  else n.updateMatrixWorld(true)
}
export class Chain {
  a: number
  b: number
  goal = new T.Vector3()
  pole = new T.Vector3()
  protected direct = false
  protected upperDirection = new T.Vector3()
  protected lowerDirection = new T.Vector3()
  protected tipRotation = new T.Quaternion()
  constructor(
    public upper: T.Bone,
    public lower: T.Bone,
    public tip: T.Bone,
  ) {
    this.a = lower.position.length()
    this.b = tip.position.length()
  }
  solve(weight = 1, free = 0, thigh = 0, knee = 0, spread = 0, direct = false) {
    const { upper, lower, tip, a, b } = this
    if (free < 1) {
      dir.subVectors(this.goal, point(upper, axis))
      const d = clamp(dir.length(), Math.abs(a - b) + 0.005, a + b - 0.0005)
      dir.normalize()
      const h = (d * d + a * a - b * b) / (2 * d)
      bend.copy(this.pole).addScaledVector(dir, -dir.dot(this.pole)).normalize()
      bend.multiplyScalar(Math.sqrt(Math.max(0, a * a - h * h))).addScaledVector(dir, h)
      dir.multiplyScalar(d).sub(bend)
    }
    // Model-space pitch. The shin folds relative to the advancing thigh.
    if (free) {
      bend.lerp(axis.set(spread, -Math.cos(thigh), Math.sin(thigh)).multiplyScalar(a), free)
      dir.lerp(axis.set(spread, -Math.cos(thigh - knee), Math.sin(thigh - knee)).multiplyScalar(b), free)
    }
    // Fully controlled, bent limbs have a unique hinge plane. Settle
    // can use these directions directly without posing the chain twice.
    // Near extension keep the clip twist as a reference for the hinge.
    if (direct) {
      this.upperDirection.copy(bend).normalize()
      this.lowerDirection.copy(dir).normalize()
      if (Math.abs(this.upperDirection.dot(this.lowerDirection)) < .95) {
        this.direct = true
        return
      }
    }
    aim(upper, lower, bend, weight, true)
    aim(lower, tip, dir, weight, false)
  }
  orient(x: number, y: number, z: number, weight = 1) {
    if (this.direct) {
      this.tipRotation.setFromEuler(e.set(x, y, z, 'YXZ'))
      return
    }
    inv.setFromRotationMatrix(this.lower.matrixWorld).invert()
    this.tip.quaternion.slerp(inv.multiply(q.setFromEuler(e.set(x, y, z, 'YXZ'))), weight)
    this.tip.updateMatrixWorld(true)
  }
}

// Extract extremal points on rigid regions once. Testing these after blending
// catches toe, heel, knuckle and back contact even on in-between replay poses.
export function floorProbe(mesh: T.SkinnedMesh) {
  const { bones, boneInverses } = mesh.skeleton
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes
  const samples: T.Vector3[][] = bones.map(() => [])
  const p = new T.Vector3()
  for (let i = 0; i < position.count; i++) {
    if (skinWeight.getX(i) < 0.88) continue
    const j = skinIndex.getX(i)
    if (/Ribbon|Tip|Ends|Plume|Sash|Stream|Knot|Tie/.test(bones[j].name)) continue
    p.fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix).applyMatrix4(boneInverses[j])
    samples[j].push(p.clone())
  }
  const hull = samples.map((list) => {
    const points = new Set<T.Vector3>()
    for (let i = 0; i < 50; i++) {
      const y = (2 * i) / 49 - 1,
        r = Math.sqrt(1 - y * y)
      p.set(r * Math.cos(i * 2.4), y, r * Math.sin(i * 2.4))
      let best = -Infinity,
        extreme: T.Vector3 | undefined
      for (const v of list) {
        const d = p.dot(v)
        if (d > best) {
          best = d
          extreme = v
        }
      }
      if (extreme) points.add(extreme)
    }
    return Array.from(points)
  })
  const radius = hull.map(list => Math.sqrt(Math.max(0, ...list.map(v => v.lengthSq()))))
  // Test soles first so even the first torso and head can be rejected.
  const order = bones.map((_, i) => i).filter(i => hull[i].length)
    .sort((a, b) => Number(bones[b].name.startsWith('Foot')) - Number(bones[a].name.startsWith('Foot')))
  return () => {
    let min = Infinity
    for (let k = 0; k < order.length; k++) {
      const i = order[k]
      const m = bones[i].matrixWorld.elements,
        pts = hull[i]
      if (m[13] - radius[i] > min) continue
      for (let j = 0; j < pts.length; j++) {
        const v = pts[j]
        min = Math.min(min, m[1] * v.x + m[5] * v.y + m[9] * v.z + m[13])
      }
    }
    return min
  }
}
