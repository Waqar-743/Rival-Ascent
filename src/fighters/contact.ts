import * as T from 'three'
import type { FighterView } from '../contract'
import { clamp } from './rig'

// A coarse surface in bind space. Each sample keeps its original skin weights,
// including seams between two bones. No mesh traversal in the animation loop.
interface Sample {
  bind: T.Vector3
  p: T.Vector3
  bone: number
  weights: number[]
  palette: T.Vector4[]
}
const surfaces = new WeakMap<T.Group, () => ReturnType<typeof probes>>()
export function prepareContact(root: T.Group) {
  surfaces.get(root)?.()
}
const real = new T.Vector4(), dual = new T.Vector4(), rot = new T.Quaternion()
const local = new T.Matrix4(), box = new T.Box3(), tmp = new T.Vector3()

function probes(mesh: T.SkinnedMesh, pose: T.Vector4[], palette: () => void) {
  const { bones, boneInverses } = mesh.skeleton
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes
  const parts: Record<string, Sample[]> = {}
  const centres = boneInverses.map(m => new T.Vector3().setFromMatrixPosition(m.clone().invert()))
  // Eligibility depends on the leading joint, not the vertex. Avoid
  // matching every bone name again for every unique surface sample.
  const joints = bones.map(({ name }) => bones.flatMap(({ name: joint }, b) => {
    if (!/^(Arm|Fore|Shin)/.test(joint)) return []
    const shoulder = joint.startsWith('Arm')
    if (!(shoulder && name === 'Chest') && (!name.endsWith('1') || name.endsWith('-1') !== joint.endsWith('-1'))) return []
    return [{ joint, centre: centres[b], radius2: (shoulder ? .16 : .125) ** 2 }]
  }))
  const seen = new Set<number>(), body: Sample[] = []
  const cell = (p: T.Vector3, k: number) => Math.round(k*p.x)*65536 + Math.round(k*p.y)*256 + Math.round(k*p.z)
  const coarse = new Set<number>()
  for (let i = 0; i < position.count; i++) {
    tmp.fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix)
    const key = cell(tmp, 32)
    if (seen.has(key)) continue
    seen.add(key)
    const sample: Sample = { bind: tmp.clone(), p: new T.Vector3(), bone: -1, weights: [], palette: [] }
    for (let k = 0; k < 4; k++) {
      const w = skinWeight.getComponent(i,k)
      if (!w) continue
      const j = skinIndex.getComponent(i,k) * 2
      sample.weights.push(w)
      sample.palette.push(pose[j], pose[j+1])
    }
    sample.bone = skinIndex.getX(i)
    const large = cell(tmp, 21)
    if (!coarse.has(large)) {
      body.push(sample)
      coarse.add(large)
    }
    let j = 0
    for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i,k) > skinWeight.getComponent(i,j)) j = k
    const lead = skinIndex.getComponent(i,j), name = bones[lead].name
    if (/^(Fist|Foot)/.test(name)) (parts[name] ??= []).push(sample)
    for (const { joint, centre, radius2 } of joints[lead])
      if (tmp.distanceToSquared(centre) < radius2) (parts[joint] ??= []).push(sample)
  }
  const rigidMatrices = bones.map(() => new T.Matrix4())
  function update(frame?: T.Matrix4) {
    mesh.skeleton.update()
    palette()
    for (let i=0; i<bones.length; i++) {
      const m = rigidMatrices[i].fromArray(mesh.skeleton.boneMatrices!, 16*i)
      if (frame) m.premultiply(frame)
    }
  }
  const candidates: T.Vector3[] = []
  function posePoints(list: Sample[], frame?: T.Matrix4) {
    let count = 0
    for (let n = 0; n < list.length; n++) {
      const { bind, p, weights, palette, bone } = list[n]
      // A broad pass with the leading bone keeps full skinning local
      // to the incoming limb. Allow extra room for blended joints.
      const m = rigidMatrices[bone].elements, bx=bind.x, by=bind.y, bz=bind.z
      p.y = m[1]*bx + m[5]*by + m[9]*bz + m[13]
      if (frame && (p.y < box.min.y-.12 || p.y > box.max.y+.12)) continue
      p.x = m[0]*bx + m[4]*by + m[8]*bz + m[12]
      if (frame && (p.x < box.min.x-.12 || p.x > box.max.x+.12)) continue
      if (frame) candidates[count++] = p
      if (weights.length === 1) {
        p.z = m[2]*bx + m[6]*by + m[10]*bz + m[14]
        continue
      }
      real.copy(palette[0]).multiplyScalar(weights[0])
      dual.copy(palette[1]).multiplyScalar(weights[0])
      for (let k = 1; k < weights.length; k++) {
        real.addScaledVector(palette[k*2], weights[k])
        dual.addScaledVector(palette[k*2+1], weights[k])
      }
      const scale = 1 / real.length()
      const { x,y,z,w } = real.multiplyScalar(scale), b = dual.multiplyScalar(scale)
      tmp.set(w*b.x-b.w*x+y*b.z-z*b.y, w*b.y-b.w*y+z*b.x-x*b.z, w*b.z-b.w*z+x*b.y-y*b.x)
      p.copy(bind).applyQuaternion(rot.set(x,y,z,w)).addScaledVector(tmp,2)
      if (frame) p.applyMatrix4(frame)
    }
    return count
  }
  return { parts, body, update, posePoints, candidates }
}

export function contactProbe(root: T.Group, mesh: T.SkinnedMesh, pose: T.Vector4[], palette: () => void) {
  let surface: ReturnType<typeof probes> | undefined
  const prepare = () => surface ??= probes(mesh, pose, palette)
  surfaces.set(root, prepare)
  const seam = new T.Vector3(), shift = new T.Vector3()
  const bounds = [new T.Box3(), new T.Box3()]
  function align(rival: FighterView, part: string, side: number, retreat: number) {
    const self = prepare(), other = surfaces.get(rival.root)!()
    local.copy(root.matrixWorld).invert()
    self.update()
    box.makeEmpty()
    for (let s = -1; s <= 1; s += 2) {
      if (side && s !== side) continue
      const samples = self.parts[part + s], extent = bounds[s < 0 ? 0 : 1].makeEmpty()
      self.posePoints(samples)
      for (let i = 0; i < samples.length; i++) extent.expandByPoint(samples[i].p)
      box.union(extent)
    }
    box.expandByScalar(.15)
    other.update(local)
    const count = other.posePoints(other.body, local)
    let cost = Infinity
    // Find the first opposing surfaces along the line of attack. Penalise
    // tangential separation so the strike doesn't jump across empty space.
    for (let s = -1; s <= 1; s += 2) {
      if (side && s !== side) continue
      const samples = self.parts[part + s]
      box.copy(bounds[s < 0 ? 0 : 1])
      const front = box.max.z
      box.expandByScalar(.15)
      for (let j = 0; j < count; j++) {
        const b = other.candidates[j]
        if (b.z - front >= cost || b.x < box.min.x || b.x > box.max.x || b.y < box.min.y || b.y > box.max.y) continue
        for (let i = 0; i < samples.length; i++) {
          const a = samples[i].p
          const z = b.z - a.z
          if (z >= cost) continue
          const x = b.x - a.x, y = b.y - a.y
          const score = z + 41 * (x*x + y*y) + (y < 0 ? .027 - 3*y : 0)
          if (score >= cost) continue
          cost = score
          // Slight compression keeps a grazing sole in contact between samples.
          shift.set(x, y, z + .002 - retreat)
          seam.copy(b)
        }
      }
    }
    if (!isFinite(cost)) return shift.set(0,0,0)
    shift.x = clamp(shift.x, -.1, .1)
    shift.y = clamp(shift.y, 0, .08)
    shift.z = clamp(shift.z, -.65, .64)
    seam.applyMatrix4(root.matrixWorld)
    return shift
  }
  return { align, seam }
}
