// From game/, run node colab/fighters/lite.mjs after rebuilding any body.
// Keep all rest positions, skin weights, UVs and contact samples in the original order.
// Only the draw indices change. This also keeps the extra download small.
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder, MeshoptSimplifier as simplify, MeshoptEncoder } from 'meshoptimizer'
import { readdirSync, writeFileSync } from 'node:fs'

await Promise.all([MeshoptDecoder.ready, simplify.ready, MeshoptEncoder.ready])
// An open edge must have the same endpoints before and after. Match by
// position *and* skinning so UV duplicates stay joined in every pose.
function boundary(index, vertices) {
  const edges = new Set()
  for (let i = 0; i < index.length; i++) {
    const a = vertices[index[i]], b = vertices[index[i % 3 === 2 ? i - 2 : i + 1]]
    if (a === b) continue
    const edge = Math.min(a, b) * 65536 + Math.max(a, b)
    if (!edges.delete(edge)) edges.add(edge)
  }
  return edges
}

const dir = 'src/fighters/models'
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
for (const file of readdirSync(dir).filter(name => name.endsWith('.glb'))) {
  const root = (await io.read(dir + '/' + file)).getRoot()
  const mesh = root.listMeshes()[0].listPrimitives()[0]
  const joints = root.listSkins()[0].listJoints().map(node => node.getName())
  const [pos, normal, uv, bones, weights] = ['POSITION','NORMAL','TEXCOORD_0','JOINTS_0','WEIGHTS_0'].map(key => mesh.getAttribute(key))
  const index = Uint32Array.from(mesh.getIndices().getArray())
  const count = pos.getCount()
  if (count > 65535) throw Error(file + ' needs wider indices')
  const xyz = new Float32Array(count * 3)
  // Meshopt allows 32 scalar attributes. Project extra cloth bones into
  // the same 27 channels as the body when comparing skin weights.
  const stride = 5 + Math.min(27, joints.length), attributes = new Float32Array(count * stride)
  const costs = [.035,.035,.035,.22,.22,...Array(stride - 5).fill(.04)]
  const unique = new Map(), vertices = new Uint16Array(count)
  const p = [], n = [], t = [], j = [], w = []
  for (let i = 0; i < count; i++) {
    xyz.set(pos.getElement(i,p), i * 3)
    attributes.set(normal.getElement(i,n), i * stride)
    attributes.set(uv.getElement(i,t), i * stride + 3)
    bones.getElement(i,j)
    weights.getElement(i,w)
    const key = [...p, ...j, ...w].join(',')
    if (!unique.has(key)) unique.set(key, i)
    vertices[i] = unique.get(key)
    // Give face and glove contours extra weight without pinning flat areas.
    if (j.some((bone,k) => w[k] > .4 && /^(Head|Fist)/.test(joints[bone]))) {
      for (let c = 0; c < 3; c++) attributes[i * stride + c] *= 2.4
    }
    for (let k = 0; k < 4; k++) {
      attributes[i * stride + 5 + j[k] % (stride - 5)] += w[k]
    }
  }
  // Never collapse across a seam. Limit error even when a model has
  // many open edges (Brass's hat) and cannot reach the target count.
  const target = 3 * Math.floor(index.length / 3 * .36)
  const [lite, error] = simplify.simplifyWithAttributes(index, xyz, 3, attributes, stride, costs, null,
    target, .006, ['LockBorder', 'RegularizeLight'])
  const before = boundary(index, vertices), after = boundary(lite, vertices)
  if (before.size !== after.size || [...after].some(e => !before.has(e))) throw Error(file + ' changed a seam')
  const compact = Uint16Array.from(lite)
  const encoded = MeshoptEncoder.encodeIndexBuffer(new Uint8Array(compact.buffer),compact.length,2)
  const data = Buffer.alloc(4 + encoded.length)
  data.writeUInt32LE(compact.length)
  data.set(encoded, 4)
  writeFileSync(dir + '/' + file.replace('.glb', '-lite.bin'), data)
  console.log(file, count, index.length / 3, new Set(lite).size, lite.length / 3, error.toFixed(4), data.length)
}
