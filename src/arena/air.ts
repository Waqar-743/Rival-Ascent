import * as T from 'three'
import { film } from './film'
import { ambient, type Light } from './pack'

type Num = T.IUniform<number>
const rgb = (v: number[]) => new T.Color(v[0], v[1], v[2])
const noise = /* glsl */ `
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float wave(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}`

export interface Drift {
  /** petal and leaf tumble and are lit from both sides; the rest are soft points of light */
  kind: 'petal' | 'leaf' | 'snow' | 'ember' | 'mote'
  count: number
  size: [number, number]
  /** metres per second */
  wind: [number, number, number]
  swirl: number
  /** half extent of the box they live in */
  range: [number, number, number]
  /** two linear colours to pick from */
  tones: [number[], number[]]
}
function instances(g: T.BufferGeometry, material: T.Material, count: number, name: string, order: number) {
  const mesh = new T.InstancedMesh(g, material, count)
  const m = new T.Matrix4()
  for (let i = 0; i < count; i++) mesh.setMatrixAt(i, m)
  mesh.frustumCulled = false
  mesh.renderOrder = order
  mesh.name = name
  return mesh
}
/** Everything small that floats through the place, moved entirely on the graphics card. */
export function drift(o: Drift, info: Light, time: Num, rnd: () => number) {
  const flat = o.kind === 'petal' || o.kind === 'leaf',
    glow = o.kind === 'ember'
  const seed = new Float32Array(o.count * 4),
    more = new Float32Array(o.count * 4)
  for (let i = 0; i < seed.length; i++) {
    seed[i] = rnd()
    more[i] = rnd()
  }
  const g = new T.PlaneGeometry(1, 1)
  g.setAttribute('seed', new T.InstancedBufferAttribute(seed, 4))
  g.setAttribute('more', new T.InstancedBufferAttribute(more, 4))
  const shape = {
    petal: 'vec2 q=v*2.-1.;q.x*=1.25-.4*q.y;float a=1.-smoothstep(.86,.98,length(q)+.32*smoothstep(.2,0.,abs(q.x))*smoothstep(.55,1.,q.y));c*=.82+.3*smoothstep(-1.,.8,q.y);',
    leaf: 'vec2 q=v*2.-1.;q.y+=.18;float w=atan(q.x,q.y),r=length(q);float a=1.-smoothstep(0.,.07,r-(.44+.30*pow(abs(cos(w*2.5)),1.6)+.05*cos(w*15.))*(1.-.35*step(2.4,abs(w))));c*=.86+.26*smoothstep(.05,0.,abs(q.x))+.1*cos(w*5.);',
    snow: 'float r=length(v*2.-1.);float a=(1.-smoothstep(.2,1.,r))*.92;',
    ember: 'vec2 q=v*2.-1.;float r=length(q);float a=exp(-r*r*5.)*(1.-smoothstep(.8,1.,r));c=mix(c,vec3(3.,1.5,.55),exp(-r*r*18.));',
    mote: 'float r=length(v*2.-1.);float a=exp(-r*r*3.5)*(1.-smoothstep(.75,1.,r))*.5;',
  }[o.kind]
  const material = new T.ShaderMaterial({
    transparent: !flat,
    depthWrite: flat,
    alphaToCoverage: flat,
    side: T.DoubleSide,
    blending: glow ? T.AdditiveBlending : T.NormalBlending,
    uniforms: {
      clock: time,
      wind: { value: new T.Vector3(...o.wind) },
      range: { value: new T.Vector3(...o.range) },
      one: { value: rgb(o.tones[0]) },
      two: { value: rgb(o.tones[1]) },
      air: { value: ambient(info.amb, 0, 1, 0).multiplyScalar(1 / Math.PI) },
      ray: { value: rgb(info.esun).multiplyScalar(1 / Math.PI) },
      sun: { value: new T.Vector3(...(info.sun as [number, number, number])) },
    },
    vertexShader: `attribute vec4 seed,more;uniform float clock;uniform vec3 wind,range,one,two,air,ray,sun;varying vec2 v;varying vec3 tone;varying float fade;
void main(){
  v=uv;float t=clock*(.65+.7*more.x);
  vec3 p=(seed.xyz*2.-1.)*range+wind*t;
  p.xz+=vec2(sin(t*.83+seed.x*40.)+.5*sin(t*1.9+seed.w*30.),cos(t*.71+seed.z*40.)+.5*cos(t*1.7+more.w*30.))*${o.swirl.toFixed(3)}*(.4+more.y);
  p=mod(p+range,range*2.)-range;p.y+=range.y;
  float size=mix(${o.size[0].toFixed(4)},${o.size[1].toFixed(4)},more.y);
  vec3 toLens=cameraPosition-p;float far=length(toLens);
  fade=smoothstep(.35,1.1,far)*smoothstep(0.,.12,p.y)*smoothstep(range.y*2.,range.y*1.75,p.y);
  tone=mix(one,two,more.z);
  ${flat ? `
  float a=t*(1.+1.8*more.z)+seed.x*50.,b=t*(.8+1.6*more.w)+seed.z*30.;
  vec3 U=vec3(cos(a),0.,-sin(a)),V=vec3(sin(a)*sin(b),cos(b),cos(a)*sin(b)),N=cross(U,V);
  p+=(U*position.x+V*position.y)*size*fade;
  tone*=air+ray*(.3+.7*abs(dot(N,sun)));
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);` : `
  ${glow ? 'tone*=(.55+.45*sin(clock*(5.+9.*more.x)+seed.w*60.))*(1.-.7*p.y/(range.y*2.));size*=.6+.7*seed.w;' : 'tone*=air+ray*.55;'}
  vec4 e=viewMatrix*vec4(p,1.);
  ${glow ? 'vec2 run=(viewMatrix*vec4(wind+vec3(cos(t),0.,sin(t))*.5,0.)).xy;run/=max(.2,length(run));vec2 q=position.xy*size;e.xy+=vec2(q.x*run.y+q.y*run.x*2.2,-q.x*run.x+q.y*run.y*2.2);' : 'e.xy+=position.xy*size;'}
  gl_Position=projectionMatrix*e;`}
}`,
    fragmentShader: `varying vec2 v;varying vec3 tone;varying float fade;${film}
void main(){
  vec3 c=tone;${shape}
  ${flat ? 'a=clamp((a-.5)/max(fwidth(a),.001)+.5,0.,1.);if(a<.02)discard;' : 'a*=fade;if(a<.004)discard;'}
  gl_FragColor=vec4(${glow ? 'c' : 'film(c)'},a);
  #include <colorspace_fragment>
}`,
  })
  return instances(g, material, o.count, 'Drift', flat ? 0 : 12)
}
/** Living fire: upright sheets that turn to the lens. */
export function flames(time: Num, energy: Num, places: { x: number; y: number; z: number; w: number; h: number }[]) {
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
    uniforms: { clock: time, cheer: energy },
    vertexShader: `uniform float cheer;varying vec2 v;varying float id;void main(){v=uv;vec3 b=instanceMatrix[3].xyz;id=b.x*3.1+b.z*7.7;vec2 to=normalize(cameraPosition.xz-b.xz);
  vec3 p=b+vec3(to.y,0.,-to.x)*position.x*instanceMatrix[0].x+vec3(0.,position.y*instanceMatrix[1].y*(1.+.3*cheer),0.);gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`,
    fragmentShader: `uniform float clock;varying vec2 v;varying float id;${noise}
void main(){
  float t=clock*1.5+id,y=v.y,x=v.x*2.-1.;
  float n=wave(vec2(x*1.6+id,y*2.4-t*1.7))*.6+wave(vec2(x*4.+id,y*5.5-t*3.1))*.28+wave(vec2(x*9.,y*11.-t*5.))*.12;
  x+=(n-.5)*1.15*y+.16*sin(t*1.3)*y*y;
  float edge=.60*pow(1.-y,.72)*(.55+.9*n)*smoothstep(-.12,.12,y);
  float f=1.-smoothstep(edge*.25,edge+.02,abs(x));f*=1.-smoothstep(.45,1.,y+(.5-n)*.7);
  vec3 c=mix(vec3(.9,.10,.008),mix(vec3(1.,.42,.06),vec3(1.,.86,.46),smoothstep(.55,1.,f)),smoothstep(.05,.6,f));
  gl_FragColor=vec4(c*f*1.35,1.);
  #include <colorspace_fragment>
}`,
  })
  const mesh = instances(new T.PlaneGeometry(1, 1).translate(0, 0.5, 0), material, places.length, 'Flames', 11)
  const m = new T.Matrix4()
  places.forEach((p, i) => mesh.setMatrixAt(i, m.makeScale(p.w, p.h, 1).setPosition(p.x, p.y, p.z)))
  return mesh
}
/** Slanted columns of lit haze between the trees. */
export function shafts(info: Light, time: Num, tint: number[], places: { x: number; z: number; w: number; h: number }[]) {
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
    uniforms: { clock: time, tint: { value: rgb(tint) }, sun: { value: new T.Vector3(...(info.sun as [number, number, number])) } },
    vertexShader: `uniform vec3 sun;varying vec2 v;varying float id,seen;void main(){v=uv;vec3 b=instanceMatrix[3].xyz;id=b.x*1.7+b.z;vec3 d=normalize(vec3(sun.x,max(sun.y,.45),sun.z));
  vec3 p=b+d*position.y*instanceMatrix[1].y,to=normalize(cameraPosition-b),s=cross(d,to);seen=length(s);p+=s/max(seen,.001)*position.x*instanceMatrix[0].x;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`,
    fragmentShader: `uniform float clock;uniform vec3 tint;varying vec2 v;varying float id,seen;${noise}
void main(){
  float x=v.x*2.-1.,a=(1.-x*x);a*=a*(.55+.45*wave(vec2(v.x*7.+id*3.,clock*.11+id)))*(.7+.3*wave(vec2(v.y*5.-clock*.16,id)));
  a*=smoothstep(0.,.22,v.y)*smoothstep(1.,.55,v.y)*seen;gl_FragColor=vec4(tint*a,1.);
  #include <colorspace_fragment>
}`,
  })
  const mesh = instances(new T.PlaneGeometry(1, 1).translate(0, 0.5, 0), material, places.length, 'Shafts', 10)
  const m = new T.Matrix4()
  places.forEach((p, i) => mesh.setMatrixAt(i, m.makeScale(p.w, p.h, 1).setPosition(p.x, 0, p.z)))
  return mesh
}
/** Sea birds on slow circles, wings beating now and then. Angles are azimuths from -z towards +x. */
export function gulls(info: Light, time: Num, count: number, rnd: () => number, box: { r: [number, number]; y: [number, number]; from: number; to: number }) {
  // body and two-part wings: x span, y up, z along the body, head at -z
  const p: number[] = [],
    wing: number[] = []
  const tri = (...v: [number, number, number, number][]) => v.forEach(([x, y, z, w]) => { p.push(x, y, z); wing.push(w) })
  tri([-0.05, 0, 0, 0], [0.05, 0, 0, 0], [0, 0.02, -0.3, 0])
  tri([-0.05, 0, 0, 0], [0, -0.01, 0.34, 0], [0.05, 0, 0, 0])
  for (const s of [-1, 1]) {
    tri([s * 0.03, 0.01, -0.12, 0], [s * 0.03, 0.01, 0.09, 0], [s * 0.34, 0.03, -0.14, 0.5])
    tri([s * 0.34, 0.03, -0.14, 0.5], [s * 0.03, 0.01, 0.09, 0], [s * 0.34, 0.03, 0.03, 0.5])
    tri([s * 0.34, 0.03, -0.14, 0.5], [s * 0.34, 0.03, 0.03, 0.5], [s * 0.72, 0, 0.02, 1])
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(p, 3))
  g.setAttribute('wing', new T.Float32BufferAttribute(wing, 1))
  const seed = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) {
    const a = box.from + (box.to - box.from) * rnd(),
      r = box.r[0] + (box.r[1] - box.r[0]) * rnd()
    seed.set([Math.sin(a) * r, box.y[0] + (box.y[1] - box.y[0]) * rnd(), -Math.cos(a) * r, rnd()], i * 4)
  }
  g.setAttribute('seed', new T.InstancedBufferAttribute(seed, 4))
  const up = ambient(info.amb, 0, 1, 0),
    down = ambient(info.amb, 0, -1, 0)
  const material = new T.ShaderMaterial({
    side: T.DoubleSide,
    uniforms: { clock: time, above: { value: rgb(info.esun).multiplyScalar(0.6).add(up).multiplyScalar(0.8 / Math.PI) }, below: { value: down.lerp(up, 0.3).multiplyScalar(0.75 / Math.PI) } },
    vertexShader: `attribute float wing;attribute vec4 seed;uniform float clock;varying float tip;void main(){
  float dir=seed.w>.5?1.:-1.,t=clock*(.16+.1*seed.w)*dir+seed.w*50.,r=5.+9.*fract(seed.w*7.3);
  float beat=smoothstep(.1,.7,sin(clock*.5+seed.w*90.)),flap=.22+.5*beat*sin(clock*(7.+3.*seed.w)+seed.w*20.);tip=wing;
  vec3 q=position;q.y+=abs(q.x)*flap*(.6+.4*wing)-wing*wing*.1;
  float bank=.45*dir;q=vec3(q.x*cos(bank)-q.y*sin(bank),q.x*sin(bank)+q.y*cos(bank),q.z);
  vec3 c=seed.xyz+vec3(cos(t)*r,sin(t*1.7)*.8,sin(t)*r*.7),f=normalize(vec3(-sin(t),0.,cos(t)*.7))*dir,s=vec3(-f.z,0.,f.x);
  gl_Position=projectionMatrix*viewMatrix*vec4(c+s*q.x+vec3(0.,q.y,0.)-f*q.z,1.);}`,
    fragmentShader: `uniform vec3 above,below;varying float tip;${film}
void main(){gl_FragColor=vec4(film((gl_FrontFacing?above:below)*mix(vec3(1.),vec3(.22,.23,.26),smoothstep(.82,.9,tip))),1.);
  #include <colorspace_fragment>
}`,
  })
  return instances(g, material, count, 'Gulls', 0)
}
/** White water thrown up where something heavy leaves or meets the sea. */
export function splash(info: Light, count: number, rnd: () => number) {
  const seed = new Float32Array(count * 4)
  for (let i = 0; i < seed.length; i++) seed[i] = rnd()
  const g = new T.PlaneGeometry(1, 1)
  g.setAttribute('seed', new T.InstancedBufferAttribute(seed, 4))
  const age = { value: 9 },
    at = { value: new T.Vector3() },
    size = { value: 1 }
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { age, at, size, tone: { value: ambient(info.amb, 0, 1, 0).add(rgb(info.esun).multiplyScalar(0.5)).multiplyScalar(0.85 / Math.PI) } },
    vertexShader: `attribute vec4 seed;uniform float age,size;uniform vec3 at;varying vec2 v;varying float k,id;void main(){
  v=uv;id=seed.w;float t=max(0.,age-seed.w*.35),a=seed.x*6.2832,s=(.35+seed.y)*size;
  vec3 q=at+vec3(cos(a)*s*(.5+t*1.5),(2.+4.6*seed.z*size)*t-4.9*t*t,sin(a)*s*(.5+t*1.5));
  k=smoothstep(0.,.08,t)*(1.-smoothstep(.55,1.35,t));q.y=max(q.y,at.y-.2);vec4 e=viewMatrix*vec4(q,1.);
  e.xy+=position.xy*(.35+1.5*t)*size*(.4+.8*seed.y);gl_Position=projectionMatrix*e;}`,
    fragmentShader: `uniform vec3 tone;varying vec2 v;varying float k,id;${noise}${film}
void main(){vec2 q=v*2.-1.;float n=wave(q*3.+id*40.)*.6+wave(q*8.+id*90.)*.4,a=(1.-smoothstep(.15,.95,length(q)+(n-.5)*.9))*k*.8;if(a<.01)discard;gl_FragColor=vec4(film(tone*(.75+.5*n)),a);
  #include <colorspace_fragment>
}`,
  })
  return { mesh: instances(g, material, count, 'Splash', 4), age, at, size }
}
