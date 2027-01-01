import * as T from 'three'
import { debris, lamp } from './lamp'
import { ambient, type Light } from './pack'

export const contacts = () => [new T.Vector3(100, 0, 100), new T.Vector3(100, 0, 100)]
export interface FloorOptions {
  /** GLSL that may change vec3 c at ground point p (metres) with radius r */
  extra?: string
  uniforms?: Record<string, T.IUniform>
  edge?: [number, number]
  lite?: number
}
/** Photographed ground: one picture of the whole ring, sharpened up close by a small repeating relief, with live shadows. */
export function floor(macro: T.Texture, detail: T.Texture | null, info: Light, time: T.IUniform<number>, feet: T.Vector3[], o: FloorOptions = {}) {
  // A single baked floor read. On lite 1 one hardware comparison filters
  // the sun shadow. Both tiers get the live hip and shoe marks in Air.
  if (!detail) {
    const [inner, outer] = o.edge ?? [10.2, 11.7]
    const shade = new T.Color(...(info.shade as [number, number, number])).lerp(new T.Color(.51, .56, .68), .28)
    const surface = (rim: boolean) => {
      const material = new T.ShadowMaterial({ transparent: rim, fog: false })
      material.onBeforeCompile = s => {
        Object.assign(s.uniforms, { macro: { value: macro }, shade: { value: shade }, lampAt: lamp.at, lampGlow: lamp.glow })
        s.vertexShader = 'varying vec2 p;\n' + s.vertexShader.replace('#include <begin_vertex>',
          '#include <begin_vertex>\np=vec2(position.x,-position.y);')
        s.fragmentShader = 'varying vec2 p;uniform sampler2D macro;uniform vec3 lampAt,lampGlow,shade;\n' +
          s.fragmentShader.replace(/gl_FragColor\s*=\s*vec4\(\s*color[^;]*;/, `
          vec3 c=texture2D(macro,vec2(.5+p.x/24.,.5-p.y/24.),-.42).rgb;
          // Pool the light inside the ring and let the edges fall away.
          c*=1.075-.32*smoothstep(3.,74.,dot(p,p));
          #if NUM_DIR_LIGHT_SHADOWS > 0 && defined(SHADOWMAP_TYPE_PCF)
            vec3 uvw=vDirectionalShadowCoord[0].xyz;
            if(max(abs(uvw.x-.5),abs(uvw.y-.5))<.498)
              c*=mix(shade,vec3(1.),texture(directionalShadowMap[0],uvw));
          #endif
          vec2 d=p-lampAt.xz;
          c+=c*lampGlow*(.16/(dot(d,d)+lampAt.y*lampAt.y+.25));
          gl_FragColor=vec4(c,${rim ? `1.-smoothstep(${inner.toFixed(2)},${outer.toFixed(2)},length(p))` : '1.'});`)
      }
      material.customProgramCacheKey = () => 'baked/' + (rim ? inner + '/' + outer : 'centre')
      return material
    }
    // Write the opaque disk before the panorama. Only the narrow transition
    // at the horizon needs a backdrop underneath and alpha blending.
    const disk = new T.Mesh(new T.CircleGeometry(inner, 72), surface(false))
    const rim = new T.Mesh(new T.RingGeometry(inner, outer, 72), surface(true))
    disk.name = 'Ground'
    rim.name = 'Ground rim'
    disk.rotation.x = -Math.PI / 2
    disk.renderOrder = 5
    rim.renderOrder = -10
    disk.receiveShadow = rim.receiveShadow = o.lite === 1
    disk.add(rim)
    return disk
  }
  const material = new T.ShadowMaterial({ transparent: true, fog: false })
  const [e0, e1] = o.edge ?? [10.2, 11.7],
    sky = ambient(info.amb, 0, 1, 0),
    lux = 0.2126 * (sky.r + info.esun[0] * info.sun[1]) + 0.7152 * (sky.g + info.esun[1] * info.sun[1]) + 0.0722 * (sky.b + info.esun[2] * info.sun[1])
  // where the top of a standing fighter throws its shadow, seen from the feet
  const reach = (2.1 * Math.min(1, Math.hypot(info.sun[0], info.sun[2]))) / Math.max(0.2, info.sun[1]),
    fall = new T.Vector2(info.sun[0], info.sun[2]).normalize().multiplyScalar(-Math.max(0.2, reach))
  material.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, {
      fall: { value: fall },
      debris,
      macro: { value: macro },
      relief: { value: detail },
      shade: { value: new T.Color(...(info.shade as [number, number, number])) },
      feet: { value: feet },
      clock: time,
      lampAt: lamp.at,
      lampGlow: lamp.glow,
      ...o.uniforms,
    })
    s.vertexShader = 'varying vec3 spot;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nspot=(modelMatrix*vec4(position,1.)).xyz;')
    s.fragmentShader =
      'varying vec3 spot;uniform sampler2D macro,relief;uniform vec3 shade,feet[2],lampAt,lampGlow;uniform vec2 fall;uniform float clock,debris;\n' +
      Object.keys(o.uniforms ?? {}).map((k) => {
        const v = o.uniforms![k].value
        return `uniform ${v instanceof T.Texture ? 'sampler2D' : v instanceof T.Color || v instanceof T.Vector3 ? 'vec3' : v instanceof T.Vector2 ? 'vec2' : 'float'} ${k};\n`
      }).join('') +
      s.fragmentShader.replace(/gl_FragColor\s*=\s*vec4\(\s*color[^;]*;/, `
  vec2 p=spot.xz;float r=length(p);
  vec3 c=texture2D(macro,vec2(.5+p.x/24.,.5-p.y/24.)).rgb;
  vec3 k=texture2D(relief,vec2(p.x,-p.y)/${info.tile.toFixed(3)}).rgb*3.;
  c*=mix(vec3(1.),k,${((info.mix ?? 1) * .85).toFixed(3)}${info.ringw ? `*smoothstep(${(info.ringw * 0.8).toFixed(3)},${(info.ringw * 1.25).toFixed(3)},abs(r-6.))` : ''});
  // live shadows are only looked up where a fighter can throw one
  float near=9.;
  for(int i=0;i<2;i++){vec2 d=p-feet[i].xz;float q=dot(d,d);if(q<1.6)c*=1.-.55*exp(-q*4.6)/(1.+abs(feet[i].y)*3.);
    d-=fall*(feet[i].y*.48);d-=fall*clamp(dot(d,fall)/dot(fall,fall),0.,1.);near=min(near,dot(d,d));}
  if(near<2.1||debris>0.)c*=mix(shade,vec3(1.),getShadowMask());
  if(lampGlow.r+lampGlow.g+lampGlow.b>0.){vec3 l=lampAt-spot;float d2=dot(l,l)+.12;c+=c*lampGlow*(max(l.y,.12)/(d2*sqrt(d2))*${(1 / Math.max(0.05, lux)).toFixed(4)});}
  ${o.extra ?? ''}
  gl_FragColor=vec4(c,1.-smoothstep(${e0.toFixed(2)},${e1.toFixed(2)},r+(k.g-1.)*.55));`)
  }
  material.customProgramCacheKey = () => 'floor' + info.tile + (info.mix ?? 1) + (info.ringw ?? 0) + (o.extra ?? '') + e0
  return groundMesh(material, e1)
}

function groundMesh(material: T.Material, outer: number) {
  const mesh = new T.Mesh(new T.CircleGeometry(outer + 0.4, 72), material)
  mesh.rotation.x = -Math.PI / 2
  mesh.receiveShadow = material instanceof T.ShadowMaterial
  mesh.name = 'Ground'
  mesh.renderOrder = -10 // first of the see-through things, right after the backdrop
  return mesh
}
