import * as T from 'three'
import { film } from './film'
import { ambient, edge, soften, type Light } from './pack'

const PEOPLE = 20,
  POSES = 4
// Store alternate neighbours in the second half. Drawing just the first
// half still fills every stand, and the same order works for their shade.
export const seat = (i: number, total: number) => (i >> 1) + (i % 2) * Math.ceil(total / 2)

/** Real-looking spectators: photographed people in four poses, always turned to the lens and moved in the shader. */
export function crowd(map: T.Texture, info: Light, time: T.IUniform<number>, energy: T.IUniform<number>, cast: number[], rnd: () => number, places: { x: number; y: number; z: number }[], lite = 0) {
  const quad = new T.PlaneGeometry(0.88, 2.35)
  quad.translate(0, 1.175 - 0.075, 0)
  const who = new Float32Array(places.length * 4),
    tint = new Float32Array(places.length * 3)
  const mesh = new T.InstancedMesh(
    quad,
    new T.ShaderMaterial({
      uniforms: { map: { value: map }, clock: time, cheer: energy, edge },
      alphaToCoverage: !lite,
      side: T.DoubleSide,
      vertexShader: `attribute vec4 who;attribute vec3 lit;uniform float clock,cheer;varying vec2 a,b;varying float mixer;varying vec3 light;
void main(){
  vec3 base=instanceMatrix[3].xyz;vec2 to=normalize(cameraPosition.xz-base.xz);
  float t=clock+who.y*13.,mood=cheer*1.25+.2*sin(clock*.43+who.y*40.)+.12*sin(clock*.19+who.z*17.);
  float wild=step(.62,mood),clap=step(.16,mood)*(1.-wild);
  float rate=mix(mix(.42+.3*who.z,2.2+who.z*.6,clap),1.5+who.z*.7,wild),beat=t*rate,f=fract(beat),odd=mod(floor(beat),2.);
  // hands apart most of the time, together for a moment; arms up and fists when it gets wild
  float now=wild*(2.+odd),old=mix(1.,3.-odd,wild);
  mixer=mix(smoothstep(0.,.14,f)*(1.-smoothstep(.2,.42,f)),smoothstep(0.,.22,f),wild);
  float hop=wild*max(0.,sin(beat*3.14159*2.))*.12*(.4+who.w);
  vec2 q=position.xy*(.93+.12*who.w);
  q.x+=q.y*(.018*sin(clock*1.1+who.y*30.)+.03*wild*sin(beat*3.14159));
  vec3 w=base+vec3(to.y,0.,-to.x)*q.x+vec3(0.,q.y+hop,0.);
  vec2 cell=vec2(1./${PEOPLE}.,1./${POSES}.);
  a=(vec2(who.x,${POSES - 1}.-old)+uv)*cell;b=(vec2(who.x,${POSES - 1}.-now)+uv)*cell;
  ${lite ? 'a=mix(a,b,step(.5,mixer));' : ''}
  light=lit*(.74+.26*smoothstep(-.1,1.1,q.y));
  gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);
}`,
      fragmentShader: `uniform sampler2D map;uniform float edge;varying vec2 a,b;varying float mixer;varying vec3 light;${film}
void main(){
  vec4 c=${lite ? 'texture2D(map,a)' : 'mix(texture2D(map,a),texture2D(map,b),mixer)'};
  ${lite ? 'if(c.a<.45)discard;float cover=1.;' : `
  float cover=clamp((c.a-.45)/max(fwidth(c.a),.001)+.5,0.,1.);
  if(cover<edge)discard;`}
  gl_FragColor=vec4(film(c.rgb*light),cover);
  #include <colorspace_fragment>
}`,
    }),
    places.length,
  )
  const m = new T.Matrix4(),
    n = new T.Vector3(),
    sun = new T.Vector3(...(info.sun as [number, number, number]))
  // One sheet holds twenty people; keep neighbours different.
  let last = -1
  places.forEach((at, i) => {
    let k = cast[Math.floor(rnd() * cast.length)]
    if (k === last) k = cast[(cast.indexOf(k) + 1 + Math.floor(rnd() * (cast.length - 1))) % cast.length]
    last = k
    const j = seat(i, places.length)
    who.set([k, rnd(), rnd(), rnd()], j * 4)
    n.set(-at.x, 2.5, -at.z).normalize()
    const c = ambient(info.amb, n.x, n.y, n.z),
      direct = 0.18 + 0.82 * Math.max(0, n.dot(sun))
    tint.set([0, 1, 2].map((j) => ((c.toArray()[j] + info.esun[j] * direct) / Math.PI) * (0.9 + 0.2 * rnd())), j * 3)
    mesh.setMatrixAt(j, m.makeTranslation(at.x, at.y, at.z))
  })
  quad.setAttribute('who', new T.InstancedBufferAttribute(who, 4))
  quad.setAttribute('lit', new T.InstancedBufferAttribute(tint, 3))
  mesh.name = 'Crowd'
  mesh.onBeforeRender = soften
  mesh.frustumCulled = false
  return mesh
}
/** Soft pools of shade under people and set pieces, stretched away from the sun. */
export function shadows(info: Light, spots: { x: number; z: number; r: number; tall?: number }[]) {
  const [sx, sy, sz] = info.sun,
    flat = Math.hypot(sx, sz) || 1,
    reach = Math.min(2.2, flat / Math.max(0.15, sy))
  const mesh = new T.InstancedMesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: T.MultiplyBlending,
      premultipliedAlpha: true,
      uniforms: { shade: { value: new T.Color(...(info.shade as [number, number, number])) } },
      vertexShader: 'varying vec2 v;void main(){v=position.xy;gl_Position=projectionMatrix*viewMatrix*instanceMatrix*vec4(position,1.);}',
      fragmentShader: `varying vec2 v;uniform vec3 shade;void main(){
  float r=length(v);vec3 c=mix(vec3(1.),shade*.8,.85*(1.-smoothstep(.15,1.,r)));
  gl_FragColor=vec4(c,1.);
  #include <colorspace_fragment>
}`,
    }),
    spots.length,
  )
  const o = new T.Object3D()
  spots.forEach(({ x, z, r, tall = 1.7 }, i) => {
    const long = tall * reach * 0.5
    o.position.set(x - (sx / flat) * long * 0.85, 0.012 + i * 1e-5, z - (sz / flat) * long * 0.85)
    o.rotation.set(-Math.PI / 2, 0, Math.atan2(-sz, sx), 'YXZ')
    o.scale.set(r + long, r, 1)
    o.updateMatrix()
    mesh.setMatrixAt(i, o.matrix)
  })
  mesh.frustumCulled = false
  mesh.renderOrder = -9
  mesh.name = 'Shade'
  return mesh
}
