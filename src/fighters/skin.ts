import * as T from 'three'

/**
 * Dual-quaternion skinning. Bones only turn and move, so elbows, knees and twisting wrists keep their volume
 * instead of collapsing the way blended matrices do.
 */
export function flesh(mesh: T.SkinnedMesh) {
  const { bones } = mesh.skeleton
  const pose = { value: Array.from({ length: bones.length * 2 }, () => new T.Vector4()) }
  const m = new T.Matrix4(),
    q = new T.Quaternion()
  let stamp = -1
  const fill = (renderer: T.WebGLRenderer) => {
    if (stamp === renderer.info.render.frame) return
    stamp = renderer.info.render.frame
    const from = mesh.skeleton.boneMatrices as Float32Array
    for (let i = 0; i < bones.length; i++) {
      q.setFromRotationMatrix(m.fromArray(from, i * 16))
      const [x, y, z] = [m.elements[12], m.elements[13], m.elements[14]]
      pose.value[i * 2].set(q.x, q.y, q.z, q.w)
      pose.value[i * 2 + 1].set(0.5 * (x * q.w + y * q.z - z * q.y), 0.5 * (-x * q.z + y * q.w + z * q.x), 0.5 * (x * q.y - y * q.x + z * q.w), -0.5 * (x * q.x + y * q.y + z * q.z))
    }
  }
  mesh.onBeforeRender = fill
  mesh.onBeforeShadow = fill
  const head = `
uniform vec4 pose[${bones.length * 2}];
vec3 spin(vec4 q,vec3 v){return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v);}
`
  const vertex = (source: string) =>
    source
      .replace('#include <common>', '#include <common>\n' + head)
      .replace(
        '#include <skinbase_vertex>',
        `
ivec4 joint=ivec4(skinIndex)*2;
vec4 real=pose[joint.x]*skinWeight.x,dual=pose[joint.x+1]*skinWeight.x;
for(int i=1;i<4;i++){
  float w=skinWeight[i];
  if(w<=0.)continue;
  vec4 r=pose[joint[i]];
  if(dot(r,pose[joint.x])<0.)w=-w;
  real+=r*w;dual+=pose[joint[i]+1]*w;
}
float size=1./length(real);real*=size;dual*=size;`,
      )
      .replace('#include <skinnormal_vertex>', 'objectNormal=mat3(bindMatrixInverse)*spin(real,objectNormal);')
      .replace(
        '#include <skinning_vertex>',
        `
vec3 flesh=(bindMatrix*vec4(transformed,1.)).xyz;
flesh=spin(real,flesh)+2.*(real.w*dual.xyz-dual.w*real.xyz+cross(real.xyz,dual.xyz));
transformed=(bindMatrixInverse*vec4(flesh,1.)).xyz;`,
      )
  return { pose, vertex }
}

/**
 * The file folds the scale of its packed positions into every bone. Take it out again, so bones are pure
 * turns and moves and the mesh carries the scale once.
 */
export function unfold(mesh: T.SkinnedMesh, origin: number[]) {
  const { boneInverses } = mesh.skeleton,
    first = boneInverses[0].elements
  const scale = Math.hypot(first[0], first[1], first[2])
  const turn = new T.Matrix4(),
    p = new T.Vector3()
  // columns of the first bone's rotation, transposed = where its axes point in the mesh
  turn.makeBasis(new T.Vector3(first[0], first[4], first[8]).divideScalar(scale), new T.Vector3(first[1], first[5], first[9]).divideScalar(scale), new T.Vector3(first[2], first[6], first[10]).divideScalar(scale))
  p.set(first[12], first[13], first[14]).applyMatrix4(turn).add(new T.Vector3(...(origin as [number, number, number])))
  const fold = new T.Matrix4().makeScale(scale, scale, scale).setPosition(p),
    back = fold.clone().invert()
  for (const b of boneInverses) b.multiply(back)
  mesh.bindMatrix.copy(fold)
  // bindMatrixInverse keeps following the model's own position ("attached"), only the packing goes in bindMatrix
}
