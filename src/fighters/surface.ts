import * as T from 'three'
import type { FighterId } from '../contract'
import { film } from '../arena/film'
import { flesh } from './skin'

/** Second outfit for mirror matches: which hue of the cloth changes, how wide the range is, and what it becomes. */
const alternate: Record<FighterId, { from: number; width: number; to: number; least: number }> = {
  ember: { from: 0.01, width: 0.035, to: 0.58, least: 0.93 }, // orange -> blue
  nova: { from: 0.84, width: 0.13, to: 0.49, least: 0.4 }, // plum -> teal
  tide: { from: 0.54, width: 0.1, to: 0.02, least: 0.5 }, // teal -> coral
  kite: { from: 0.19, width: 0.07, to: 0.93, least: 0.6 }, // lime -> pink
  dusk: { from: 0.79, width: 0.1, to: 0.98, least: 0.4 }, // violet -> wine
  pollen: { from: 0.97, width: 0.05, to: 0.4, least: 0.78 }, // cherry -> green
  rime: { from: 0.61, width: 0.1, to: 0.37, least: 0.45 }, // blue -> pine
  basalt: { from: 0.975, width: 0.05, to: 0.6, least: 0.75 }, // red -> blue
  brass: { from: 0.02, width: 0.05, to: 0.5, least: 0.7 },
  veil: { from: 0.97, width: 0.07, to: 0.61, least: 0.55 }, // crimson -> cobalt
  flare: { from: 0.99, width: 0.045, to: 0.61, least: 0.7 }, // red -> blue
  slate: { from: 0.6, width: 0.07, to: 0.07, least: 0.16 }, // steel blue -> brown
}
/** Things that shine by themselves: eyes are found in the colour picture, molten cracks have a picture of their own. */
const glow: Partial<Record<FighterId, string>> = {
  tide: 'totalEmissiveRadiance+=vec3(.55,1.15,1.25)*smoothstep(.55,.85,min(diffuseColor.r,diffuseColor.b));',
  brass: 'float hot=smoothstep(.62,.86,diffuseColor.r)*smoothstep(.36,.5,diffuseColor.g)*smoothstep(.14,.05,diffuseColor.b);totalEmissiveRadiance+=vec3(4.2,2.3,.35)*hot*(1.+.12*sin(clock*5.));',
  basalt: '#include <emissivemap_fragment>\ntotalEmissiveRadiance*=2.6*(1.+.3*sin(clock*2.3+vViewPosition.y*5.)+.12*sin(clock*6.1+vViewPosition.x*9.));',
}

export function dress(id: FighterId, mesh: T.SkinnedMesh, variant: number, lite = 0) {
  const source = mesh.material as T.MeshStandardMaterial
  const material = lite ? new T.MeshLambertMaterial({
    map: source.map, emissiveMap: source.emissiveMap, emissive: source.emissive,
  }) : source
  if (lite) {
    mesh.material = material
    source.dispose()
  }
  const depth = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking }),
    { pose, vertex, palette } = flesh(mesh)
  material.side = T.DoubleSide // thin cloth is a sheet with two faces
  material.shadowSide = T.FrontSide
  material.normalScale.y = Math.abs(material.normalScale.y) // the loader turns bumps upside down for shapes without tangents; ours are made for three's own way
  for (const map of [material.map, material.normalMap, source.roughnessMap, material.emissiveMap]) if (map) map.anisotropy = lite ? 1 : 4
  const flash = { value: 0 },
    veil = { value: 0 },
    tint = { value: new T.Color() },
    clock = { value: 0 },
    swap = alternate[id]
  const recolour = variant
    ? `{
  vec3 p=diffuseColor.rgb;float hi=max(p.r,max(p.g,p.b)),lo=min(p.r,min(p.g,p.b)),d=hi-lo;
  float hue=d<1e-4?0.:hi==p.r?(p.g-p.b)/d/6.:hi==p.g?(p.b-p.r)/d/6.+.3333:(p.r-p.g)/d/6.+.6667;
  float off=abs(fract(hue-${swap.from.toFixed(3)}+.5)-.5),on=smoothstep(${(swap.width * 1.3).toFixed(3)},${(swap.width * 0.8).toFixed(3)},off)*smoothstep(${(swap.least - 0.1).toFixed(3)},${(swap.least + 0.1).toFixed(3)},d/max(hi,1e-4));
  vec3 k=abs(fract(vec3(${swap.to.toFixed(3)})+vec3(1.,.6667,.3333))*6.-3.)-1.;
  diffuseColor.rgb=mix(p,hi*mix(vec3(1.),clamp(k,0.,1.),d/max(hi,1e-4)),on);
}`
    : ''
  const key = `${id}/${variant}/${mesh.skeleton.bones.length}`
  /** see-through: with holes in the shader the card can no longer skip hidden pixels, so that version is only used while needed */
  const finish = (material: T.MeshStandardMaterial | T.MeshLambertMaterial, thin: boolean) => {
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { flash, tint, veil, pose, clock })
      shader.vertexShader = vertex(shader.vertexShader)
      // A broad sky fill and a soft outline keep backlit faces visible.
      // The swing lamp still colours the body on impact.
      if (lite) shader.fragmentShader = shader.fragmentShader
        .replace('#include <lights_fragment_begin>', `
          vec3 light=vec3(.43,.46,.51)+.19*normal.y;
          // A broad warm reflector follows the camera. Keep the skylight
          // cool on the far cheek and the underside of raised arms.
          light+=vec3(.43,.36,.29)*max(0.,dot(normal,vec3(-.42,.54,.73)));
          #if NUM_DIR_LIGHTS > 0
            light+=directionalLights[0].color*(.28*max(0.,dot(normal,directionalLights[0].direction)));
          #endif
          #if NUM_POINT_LIGHTS > 0
            vec3 delta=pointLights[0].position+vViewPosition;
            float d2=dot(delta,delta)+.22;
            light+=pointLights[0].color*(.21*max(0.,dot(normal,delta))/(d2*sqrt(d2)));
          #endif
          reflectedLight.directDiffuse=diffuseColor.rgb*light;`)
        .replace('#include <lights_fragment_maps>', '')
        .replace('#include <lights_fragment_end>', '')
      // Keep fine fabric detail while limiting mirror-like highlights.
      else shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_fragment>',
        T.ShaderChunk.lights_physical_fragment.replace('max( roughnessFactor, 0.045 )', 'max( roughnessFactor, 0.38 )'))
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float flash,veil,clock;uniform vec3 tint;\n' + film)
        .replace('#include <clipping_planes_fragment>', thin ? 'if(fract(dot(gl_FragCoord.xy,vec2(.754877,.56984)))<veil)discard;' : '')
        // even black cloth gives back a little light
        .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb+=.01*(1.-diffuseColor.rgb);\n' + recolour)
        .replace('#include <emissivemap_fragment>', glow[id] ?? '')
        .replace(
          '#include <opaque_fragment>',
          `
float edge=1.-abs(dot(normal,normalize(vViewPosition)));
// fine fibres and skin hair catch the sky along the outline
#ifdef USE_ENVMAP
outgoingLight+=getIBLIrradiance(normal)*(.068+.12*diffuseColor.rgb)*edge*edge*edge;
#endif
${lite ? 'outgoingLight+=(vec3(.23,.29,.36)+.24*diffuseColor.rgb)*edge*edge*edge*(.78+.36*normal.y);' : ''}
outgoingLight=outgoingLight*(1.+flash)+smoothstep(.4,1.,edge)*tint*flash*.55;
#include <opaque_fragment>`,
        )
        .replace('#include <tonemapping_fragment>', lite ? `
          // Smooth highlight roll-off with no per-channel powers or exponentials.
          vec3 x=max(gl_FragColor.rgb,0.), over=max(x-.52,0.);
          gl_FragColor.rgb=min(x,.52)+over/(1.+over*2.0833);
        ` : 'gl_FragColor.rgb=film(gl_FragColor.rgb);')
    }
    material.customProgramCacheKey = () => key + thin
    return material
  }
  finish(material, false)
  const holed = finish(material.clone(), true)
  // the loading screen prepares it as well
  mesh.userData.spare = holed
  depth.onBeforeCompile = (shader) => {
    shader.uniforms.pose = pose
    shader.vertexShader = vertex(shader.vertexShader)
  }
  depth.customProgramCacheKey = () => 'flesh' + mesh.skeleton.bones.length
  return {
    material,
    depth,
    pose, palette,
    tick(dt: number) {
      clock.value += dt
    },
    setVeil(amount: number) {
      veil.value = amount
      mesh.material = amount > 0 ? holed : material
    },
    dispose() {
      for (const map of new Set([material.map, material.normalMap, source.roughnessMap, material.aoMap, material.emissiveMap])) {
        map?.dispose()
        ;(map?.image as ImageBitmap | undefined)?.close?.()
      }
      material.dispose()
      holed.dispose()
    },
    setFlash(amount: number, color = '#fff') {
      flash.value = amount
      tint.value.set(color)
    },
  }
}
