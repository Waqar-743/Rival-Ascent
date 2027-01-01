import * as T from 'three'
import { slice, type Pack } from './pack'

const EL0 = (-15 * Math.PI) / 180,
  EL1 = (50 * Math.PI) / 180,
  EYE = 1.6
/** Where the sky begins in every direction, so clouds and northern lights can move behind the hills. */
function skyline(p: Pack) {
  const n = p.info.line ?? 0,
    src = n ? new Uint16Array(slice(p, p.info.lineAt!, n * 2)) : [65535],
    out = new Uint16Array(n || 1)
  for (let i = 0; i < out.length; i++) out[i] = T.DataUtils.toHalfFloat(src[i] / 65535)
  const map = new T.DataTexture(out, out.length, 1, T.RedFormat, T.HalfFloatType)
  map.minFilter = map.magFilter = T.LinearFilter
  map.wrapS = T.RepeatWrapping
  map.needsUpdate = true
  return map
}
/** GLSL for the living parts of a photograph. `s` is the picture position, `c` its colour, `sky` how much of it is open sky. */
export const motion = {
  /** Clouds slide by a degree or two, cross-fading between two copies. */
  clouds: (period = 46, x = 0.0042, y = 0) => `
  if(sky>.01){float q=clock/${period.toFixed(1)},a=fract(q),b=fract(q+.5);vec2 d=vec2(${x.toFixed(5)},${y.toFixed(5)});
    c=mix(c,mix(texture2D(map,s-d*(a-.5)).rgb,texture2D(map,s-d*(b-.5)).rgb,abs(a*2.-1.)),sky);}`,
  /** Glitter that shrinks towards the horizon and stops before it turns into noise. land = azimuths (degrees) without water. */
  sea: (amount = 0.16, land: [number, number] = [400, 401]) => `
  {float z=1./max(.004,.2300-s.y);vec2 g=vec2(s.x*6.2832*z,z)*vec2(1.6,1.);float az=s.x*360.-180.,w=smoothstep(.2295,.2255,s.y)*smoothstep(.0,.05,c.b-c.r+.02)*(1.-smoothstep(28.,75.,z))*(1.-smoothstep(${(land[0] - 6).toFixed(1)},${land[0].toFixed(1)},az)*(1.-smoothstep(${land[1].toFixed(1)},${(land[1] + 6).toFixed(1)},az)));
    if(w>0.)c*=1.+${amount.toFixed(3)}*w*((wave(g*.42+vec2(clock*.5,-clock*.9))+wave(g*1.1-vec2(clock*.8,clock*.5)))-1.);}`,
  /** A lane of open water in the ice, straight ahead: its reflection trembles and catches the northern lights. */
  lead: (half: number, high: number, low: number) => `
  {float el=s.y*65.-15.,w=(1.-smoothstep(${(half * 0.72).toFixed(2)},${(half * 0.88).toFixed(2)},abs(s.x-.5)*360.))*smoothstep(${(low + 0.35).toFixed(2)},${(low + 0.8).toFixed(2)},el)*(1.-smoothstep(${(high - 0.45).toFixed(2)},${(high - 0.2).toFixed(2)},el));
    if(w>.01){float r=wave(vec2(s.x*260.,s.y*5200.-clock*1.3))-.5;c=mix(c,texture2D(map,s+vec2(r*.0022,r*.0007)).rgb,w);c+=w*vec3(.004,.050,.030)*(1.+cheer)*wave(vec2(s.x*46.+clock*.2,s.y*2600.-clock*.9))*(.5+.5*sin(s.x*30.+clock*.3));}}`,
  /** Falling water: the photograph itself runs downwards inside a window (centre, half width, bottom, top). */
  fall: (x: number, half: number, low: number, high: number) => `
  {float w=(1.-smoothstep(${(half * 0.6).toFixed(4)},${half.toFixed(4)},abs(s.x-${x.toFixed(4)})))*smoothstep(${low.toFixed(4)},${(low + 0.03).toFixed(4)},s.y)*(1.-smoothstep(${(high - 0.05).toFixed(4)},${high.toFixed(4)},s.y))*smoothstep(.10,.34,dot(c,vec3(.33)));
    if(w>.01){float q=clock/.62,a=fract(q),b=fract(q+.5);vec2 d=vec2(.0003,.030);
    vec3 m=mix(texture2D(map,s+d*(a-.5)).rgb,texture2D(map,s+d*(b-.5)).rgb,abs(a*2.-1.));c=mix(c,m*(.86+.3*wave(vec2(s.x*1500.,s.y*46.+clock*3.4))),w);}}`,
}
const noise = /* glsl */ `
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float wave(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}`

/** Level ground that ends in an upright wall. In every direction the wall stands where the first thing rises from the ground. */
function walls(far: Uint16Array, w: number, h: number) {
  let out = Float64Array.from({ length: w }, (_, i) => {
    let hit = 150
    for (let j = 0; j < h; j++) {
      const e = EL0 + ((EL1 - EL0) * j) / (h - 1),
        d = 5 * Math.pow(40, far[j * w + i] / 65535)
      if (e > -0.012 || d < (EYE / Math.sin(-e)) * 0.78) {
        hit = d * Math.cos(e)
        break
      }
    }
    return Math.log(Math.min(150, Math.max(10.8, hit)))
  })
  // Neighbouring walls meet softly, so nothing tears when the camera moves.
  for (let k = 0; k < 3; k++) out = out.map((_, i) => { let sum = 0; for (let q = -3; q <= 3; q++) sum += out[(i + q + w) % w]; return sum / 7 })
  return out.map(Math.exp)
}
/** The panorama on that ground and those walls: close trees slide past far hills. */
export function backdrop(sky: T.Texture, p: Pack, uniforms: Record<string, T.IUniform>, extra = '', small = false, lite = 0) {
  const [w, h] = p.info.grid,
    far = new Uint16Array(slice(p, p.info.depthAt, w * h * 2)),
    first = 5
  // Retain the near-ground rows and all three cap rings. Above the horizon,
  // two-degree intervals suffice for the smaller panorama.
  const stride = lite ? 4 : small ? 2 : 1, columns = w / stride
  const rings = Array.from({ length: h - first + 3 }, (_, i) => i + first)
    .filter(j => !small || j < 16 || j >= h - 1 || j % (lite ? 6 : 2) === 0)
  const rows = rings.length,
    at = new Float32Array((columns + 1) * rows * 3),
    uv = new Float32Array((columns + 1) * rows * 2),
    index: number[] = [],
    wall = walls(far, w, h)
  for (let j = 0; j < rows; j++) {
    const row = Math.min(h - 1, rings[j]),
      cap = rings[j] - (h - 1),
      e = cap > 0 ? EL1 + ((Math.PI / 2 - EL1) * cap) / 3 : EL0 + ((EL1 - EL0) * row) / (h - 1)
    for (let i = 0; i <= w; i += stride) {
      const k = j * (columns + 1) + i / stride,
        a = ((i / w) * 2 - 1) * Math.PI,
        reach = e < 0 ? Math.min(wall[i % w], EYE / Math.tan(-e)) : wall[i % w],
        d = cap > 0 ? 150 : reach / Math.cos(e)
      const y = EYE + d * Math.sin(e)
      at[k * 3] = Math.sin(a) * Math.cos(e) * d
      at[k * 3 + 1] = y - 0.05 * Math.max(0, 1 - Math.max(0, y) * 2)
      at[k * 3 + 2] = -Math.cos(a) * Math.cos(e) * d
      uv[k * 2] = i / w
      uv[k * 2 + 1] = cap > 0 ? 0.9995 : row / (h - 1)
      if (i < w && j < rows - 1) index.push(k, k + 1, k + columns + 2, k, k + columns + 2, k + columns + 1)
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.BufferAttribute(at, 3))
  g.setAttribute('uv', new T.BufferAttribute(uv, 2))
  g.setIndex(index)
  const line = extra ? skyline(p) : null
  // Distance haze takes its colour from the photographed horizon. Bake
  // the scale into constants so no extra texture is needed.
  const haze = p.info.horizon.map(v => Math.min(.024, v * .058).toFixed(4)).join(',')
  const mesh = new T.Mesh(
    g,
    new T.ShaderMaterial({
      side: T.DoubleSide,
      uniforms: { map: { value: sky }, line: { value: line }, ...uniforms },
      // drawn at the very back, so a lighthouse or a balloon far away is never hidden by the walls
      vertexShader: 'varying vec2 s;void main(){s=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_Position.z=gl_Position.w*.99999;}',
      fragmentShader: `uniform sampler2D map;${extra ? `uniform sampler2D line;uniform float clock,cheer;${noise}` : ''}
varying vec2 s;
void main(){
  vec3 c=texture2D(map,s).rgb;
  ${extra ? `float ridge=texture2D(line,vec2(s.x,.5)).r,sky=smoothstep(ridge+.001,ridge+.016,s.y);${extra}` : ''}
  gl_FragColor=vec4(c*.82+vec3(${haze}),1.);
  #include <colorspace_fragment>
}`,
    }),
  )
  mesh.name = 'Backdrop'
  mesh.frustumCulled = false
  mesh.renderOrder = 100 // after everything near, so hidden pixels cost nothing
  mesh.userData.line = line
  return mesh
}
