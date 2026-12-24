import * as T from 'three'
import { edge, slice, soften, type Pack, type PieceData } from './pack'

/** A set piece: photographed or built shape whose light is already in its picture. */
export interface Piece {
  data: PieceData
  mesh: T.InstancedMesh
  /** Moves copy i. Without a call it stays where the bake put it. A card ignores yaw and rolls in its own plane. */
  place(i: number, x: number, y: number, z: number, yaw?: number, scale?: number, pitch?: number, roll?: number): void
}
/** Photograph on a plane that always turns to the lens. Leaves sway in the wind; a whale is cut off at the water. */
function card(map: T.Texture, clock: T.IUniform<number>, sway: boolean, water?: number) {
  const m = new T.MeshBasicMaterial({ map, side: T.DoubleSide, alphaToCoverage: true }),
    wet = water !== undefined
  m.onBeforeCompile = (s) => {
    if (sway) s.uniforms.clock = clock
    s.uniforms.edge = edge
    s.vertexShader =
      `${sway ? 'uniform float clock;' : ''}${wet ? 'varying float dry;' : ''}\n` +
      s.vertexShader.replace(
        '#include <project_vertex>',
        `vec3 base=instanceMatrix[3].xyz;vec2 to=normalize(cameraPosition.xz-base.xz),q=instanceMatrix[0].xy*transformed.x+instanceMatrix[1].xy*transformed.y;
  ${sway ? 'q.x+=transformed.y*transformed.y*(.012+.02*sin(clock*1.3+base.x*2.+base.z)+.008*sin(clock*3.1+base.x*5.+transformed.y*2.))/max(.6,length(instanceMatrix[1].xyz)*.8);' : ''}
  vec3 spot=base+vec3(to.y*q.x,q.y,-to.x*q.x);${wet ? `dry=spot.y-(${water!.toFixed(3)});` : ''}
  vec4 mvPosition=viewMatrix*vec4(spot,1.);gl_Position=projectionMatrix*mvPosition;`,
      )
    s.fragmentShader =
      `uniform float edge;\n${wet ? 'varying float dry;\n' : ''}` +
      s.fragmentShader.replace('#include <alphatest_fragment>', `${wet ? 'if(dry<0.)discard;' : ''}diffuseColor.a=clamp((diffuseColor.a-.42)/max(fwidth(diffuseColor.a),.001)+.5,0.,1.);if(diffuseColor.a<edge)discard;`)
  }
  m.customProgramCacheKey = () => `card${sway ? 1 : 0}${water ?? ''}`
  return m
}
/** All set pieces of one place share one picture. */
export function props(map: T.Texture, p: Pack, time: T.IUniform<number>) {
  const group = new T.Group(),
    pieces: Record<string, Piece> = {},
    made: Record<string, T.MeshBasicMaterial> = {}
  const material = (d: PieceData) => {
    const water = d.cut ? (d.spots?.[0]?.[1] ?? 0) : undefined
    return (made[`${d.card}${water}`] ??= d.card ? card(map, time, d.card === 1, water) : new T.MeshBasicMaterial({ map, side: T.DoubleSide }))
  }
  const o = new T.Object3D()
  for (const data of p.info.pieces ?? []) {
    const xyz = new Uint16Array(slice(p, data.at, data.count * 12)),
      g = new T.BufferGeometry()
    // one buffer: x y z (unsigned, scaled back below), pad, u v
    const at = new Float32Array(data.count * 3)
    for (let i = 0; i < data.count; i++) for (let k = 0; k < 3; k++) at[i * 3 + k] = data.min[k] + (xyz[i * 6 + k] / 65535) * data.size[k]
    const uv = new Uint16Array(data.count * 2)
    for (let i = 0; i < data.count; i++) {
      uv[i * 2] = xyz[i * 6 + 4]
      uv[i * 2 + 1] = xyz[i * 6 + 5]
    }
    g.setAttribute('position', new T.BufferAttribute(at, 3))
    g.setAttribute('uv', new T.BufferAttribute(uv, 2, true))
    g.setIndex(new T.BufferAttribute(new Uint16Array(slice(p, data.faces, data.indices * 2)), 1))
    const spots = data.spots?.length ? data.spots : [[0, 0, 0, 0, 1]]
    const mesh = new T.InstancedMesh(g, material(data), spots.length)
    mesh.name = data.name
    if (data.card) mesh.onBeforeRender = soften
    mesh.frustumCulled = false
    const piece: Piece = {
      data,
      mesh,
      place(i, x, y, z, yaw = 0, scale = 1, pitch = 0, roll = 0) {
        o.position.set(x, y, z)
        o.rotation.set(pitch, data.card ? 0 : yaw, roll, 'YXZ')
        // a negative size mirrors a card
        o.scale.set(scale, Math.abs(scale), Math.abs(scale))
        o.updateMatrix()
        mesh.setMatrixAt(i, o.matrix)
        mesh.instanceMatrix.needsUpdate = true
      },
    }
    spots.forEach(([x, y, z, yaw = 0, scale = 1], i) => piece.place(i, x, y, z, yaw, scale))
    pieces[data.name] = piece
    group.add(mesh)
  }
  return { group, pieces }
}
