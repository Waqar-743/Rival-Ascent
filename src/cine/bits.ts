import * as T from 'three'
import type { Stage, Vec3 } from '../contract'
import { film } from '../arena/film'
import { debris } from '../arena/lamp'
import { area, sheet, sheetReady, type Cell } from './stream'

/** A broken stone: a ball cut by a few flat blows. */
function stone() {
  const g = new T.IcosahedronGeometry(1, 1),
    p = g.attributes.position as T.BufferAttribute,
    v = new T.Vector3()
  let seed = 11
  const rnd = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
  const cuts = Array.from({ length: 11 }, () => ({ n: new T.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize(), d: 0.56 + 0.32 * rnd() }))
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i)
    for (const { n, d } of cuts) {
      const over = v.dot(n) - d
      if (over > 0) v.addScaledVector(n, -over)
    }
    p.setXYZ(i, v.x, v.y, v.z)
  }
  g.computeVertexNormals()
  const n = g.attributes.normal as T.BufferAttribute,
    uv = g.attributes.uv as T.BufferAttribute
  for (let i = 0; i < p.count; i++) {
    const a = [Math.abs(n.getX(i)), Math.abs(n.getY(i)), Math.abs(n.getZ(i))],
      k = a.indexOf(Math.max(...a)),
      q = [p.getX(i), p.getY(i), p.getZ(i)]
    uv.setXY(i, q[(k + 1) % 3] * 0.42 + 0.5, q[(k + 2) % 3] * 0.42 + 0.5)
  }
  return g
}
/** Six-sided crystal from the origin up to y = 1. */
function crystal() {
  const p: number[] = [],
    uv: number[] = [],
    ring = (y: number, r: number, twist = 0) => Array.from({ length: 6 }, (_, i) => [Math.cos((i * Math.PI) / 3 + twist) * r * (1 + 0.16 * Math.sin(i * 2.4)), y + 0.05 * Math.sin(i * 1.9) * y, Math.sin((i * Math.PI) / 3 + twist) * r * (1 + 0.16 * Math.cos(i * 1.7))])
  const a = ring(0, 0.72),
    b = ring(0.3, 1),
    c = ring(0.72, 0.74),
    tip = [0.12, 1, -0.06]
  const face = (...q: number[][]) => {
    const u = [[0, 0], [1, 0], [1, 1], [0, 1]]
    for (const i of q.length > 3 ? [0, 2, 1, 0, 3, 2] : [0, 2, 1]) {
      p.push(...q[i])
      uv.push(u[i][0] * 0.5 + q[0][0] * 0.3, q[i][1])
    }
  }
  for (let i = 0; i < 6; i++) {
    const j = (i + 1) % 6
    face(a[i], a[j], b[j], b[i])
    face(b[i], b[j], c[j], c[i])
    face(c[i], c[j], tip)
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(p, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.computeVertexNormals()
  return g
}
/** A curved leaf of cloth-thin material from the origin along +y, its hollow side to +z. */
function petal(name: Cell) {
  const g = new T.PlaneGeometry(1, 1, 2, 4),
    p = g.attributes.position as T.BufferAttribute,
    uv = g.attributes.uv as T.BufferAttribute,
    at = area(name)
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i) + 0.5
    p.setXYZ(i, x, y, 0.34 * y * y + 0.5 * x * x - 0.16 * y)
    uv.setXY(i, at.x + (x + 0.5) * at.w, at.y + y * at.h)
  }
  g.computeVertexNormals()
  return g
}
/** A cast bell, two metres and a bit, open at the foot. */
function bell() {
  const outline: [number, number][] = [[1.17, 0], [1.15, 0.05], [1.06, 0.1], [1.0, 0.2], [0.985, 0.24], [0.975, 0.3], [0.93, 0.55], [0.905, 0.85], [0.9, 0.9], [0.915, 0.93], [0.9, 0.96], [0.87, 1.2], [0.83, 1.45], [0.845, 1.5], [0.82, 1.55], [0.74, 1.78], [0.58, 1.98], [0.34, 2.12], [0.14, 2.18], [0.001, 2.2]]
  const g = new T.LatheGeometry(outline.map(([x, y]) => new T.Vector2(x, y)), 40)
  return g
}

type Shape = 'rock' | 'ice' | 'petal' | 'leaf'
const up = new T.Vector3(0, 1, 0)

/** Solid pieces that fly about in the special moves, lit like the fighters. */
export function createBits(stage: Stage) {
  const clock = { value: 0 },
    stoneMap = new T.Texture(),
    iceMap = new T.Texture()
  const ready = sheetReady.then(async (img) => {
    for (const [map, name] of [[stoneMap, 'rock'], [iceMap, 'ice']] as const) {
      const a = area(name)
      map.image = await createImageBitmap(img, Math.round(a.x * img.width) - 1, Math.round(a.y * img.height) - 1, 256, 256)
      map.wrapS = map.wrapT = T.RepeatWrapping
      map.needsUpdate = true
    }
  })
  let simple = false
  const finish = (m: T.MeshStandardMaterial, paint: string, more = '') => {
    m.onBeforeCompile = (s) => {
      s.uniforms.clock = clock
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float clock;\n' + film)
        .replace('#include <map_fragment>', paint)
        .replace('#include <emissivemap_fragment>', more)
        .replace('#include <tonemapping_fragment>', 'gl_FragColor.rgb=film(gl_FragColor.rgb);')
      if (simple) s.fragmentShader = s.fragmentShader
        .replace('#include <lights_fragment_begin>', 'reflectedLight.directDiffuse=diffuseColor.rgb*(.82+.32*normal.y);')
        .replace('#include <lights_fragment_maps>', '')
        .replace('#include <lights_fragment_end>', '')
    }
    m.customProgramCacheKey = () => 'bit' + paint.length + '/' + more.length + simple
    return m
  }
  const kinds: Record<Shape, { mesh: T.InstancedMesh; cast: boolean; matrices: {start: number; count: number}; colours: {start: number; count: number} }> = {} as never
  const make = (name: Shape, geometry: T.BufferGeometry, material: T.Material, room: number, cast = true) => {
    const mesh = new T.InstancedMesh(geometry, material, room)
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    mesh.setColorAt(0, new T.Color(1, 1, 1))
    mesh.instanceColor!.setUsage(T.DynamicDrawUsage)
    mesh.count = 0
    mesh.visible = false
    mesh.frustumCulled = false
    mesh.matrixAutoUpdate = false
    mesh.castShadow = cast
    mesh.receiveShadow = name === 'rock'
    mesh.name = 'Bits'
    stage.scene.add(mesh)
    kinds[name] = { mesh, cast, matrices: { start: 0, count: 0 }, colours: { start: 0, count: 0 } }
  }
  // Glow in the cracks of a stone comes from the red part above one of its colour.
  make('rock', stone(), finish(new T.MeshStandardMaterial({ map: stoneMap, roughness: 0.94, metalness: 0 }),
    'vec3 bit=texture2D(map,vMapUv).rgb;diffuseColor.rgb*=.35+1.05*bit.g;',
    'float ember=max(0.,vColor.r-1.);totalEmissiveRadiance+=vec3(5.5,1.25,.12)*ember*pow(bit.b,1.4)*(.8+.3*sin(clock*5.));diffuseColor.rgb/=1.+ember;'), 90)
  const ice = finish(new T.MeshStandardMaterial({ map: iceMap, roughness: 0.1, metalness: 0, transparent: true, envMapIntensity: 1.5 }),
    'vec3 bit=texture2D(map,vMapUv).rgb;diffuseColor.rgb*=.55+.75*bit.g;',
    'float rim=1.-abs(dot(normal,normalize(vViewPosition)));diffuseColor.a=min(1.,.62+.42*rim+.4*bit.b);totalEmissiveRadiance+=vColor.rgb*(.10+.42*bit.b+.5*rim*rim*rim);')
  make('ice', crystal(), ice, 90)
  kinds.ice.mesh.renderOrder = 15
  const leafy = () => finish(new T.MeshStandardMaterial({ map: sheet, roughness: 0.62, metalness: 0, side: T.DoubleSide, alphaTest: 0.4 }),
    'vec3 bit=texture2D(map,vMapUv).rgb;diffuseColor*=vec4(vec3(.45+.75*bit.g),bit.r);',
    'totalEmissiveRadiance+=diffuseColor.rgb*.16;')
  make('petal', petal('petal'), leafy(), 170)
  make('leaf', petal('leaf'), leafy(), 70)

  const brass = finish(new T.MeshStandardMaterial({ color: 0xc98a34, roughness: 0.24, metalness: 1, transparent: true, side: T.DoubleSide, depthWrite: false, envMapIntensity: 1.7 }), '',
    'float rim=1.-abs(dot(normal,normalize(vViewPosition)));diffuseColor.a=opacity*min(1.,.20+.95*rim*rim+.30*step(.9,fract(vUv.y*9.)));totalEmissiveRadiance+=vec3(1.2,.62,.16)*(rim*rim*.5+.35*pow(.5+.5*cos((vUv.x*2.-clock*.42)*6.2832),24.));')
  brass.defines = { ...brass.defines, USE_UV: '' }
  brass.forceSinglePass = true
  const bells = [0, 1].map(() => {
    const m = new T.Mesh(bell(), brass.clone())
    m.material.onBeforeCompile = brass.onBeforeCompile
    m.material.customProgramCacheKey = brass.customProgramCacheKey
    m.material.defines = { ...brass.defines }
    m.visible = false
    m.renderOrder = 16
    m.frustumCulled = false
    m.name = 'Bell'
    stage.scene.add(m)
    return m
  })

  const matrix = new T.Matrix4(),
    place = new T.Vector3(),
    size = new T.Vector3(),
    spin = new T.Quaternion(),
    way = new T.Vector3(),
    roll = new T.Quaternion(),
    tint = new T.Color()
  function put(name: Shape, r: number, g: number, b: number) {
    const { mesh } = kinds[name],
      i = mesh.count
    if (i >= mesh.instanceMatrix.count) return
    matrix.compose(place, spin, size)
    mesh.setMatrixAt(i, matrix)
    mesh.setColorAt(i, tint.setRGB(r, g, b))
    mesh.count = i + 1
  }
  return {
    ready,
    prepare(lite: number) {
      if (simple === !!lite) return
      simple = !!lite
      for (const k in kinds) {
        const { mesh, cast } = kinds[k as Shape]
        mesh.castShadow = !simple && cast
        ;(mesh.material as T.Material).needsUpdate = true
      }
      for (const bell of bells) bell.material.needsUpdate = true
    },
    /** Loose piece. */
    loose(name: Shape, x: number, y: number, z: number, turn: T.Quaternion, sx: number, sy: number, sz: number, r: number, g: number, b: number) {
      place.set(x, y, z)
      spin.copy(turn)
      size.set(sx, sy, sz)
      put(name, r, g, b)
    },
    /** Grows from A to B, w wide. twist turns it about its own length. */
    grown(name: Shape, A: Vec3, B: Vec3, w: number, twist: number, r: number, g: number, b: number) {
      way.set(B.x - A.x, B.y - A.y, B.z - A.z)
      const l = way.length()
      if (l < 1e-3) return
      spin.setFromUnitVectors(up, way.multiplyScalar(1 / l)).multiply(roll.setFromAxisAngle(up, twist))
      if (name === 'rock') {
        place.set((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2)
        size.set(w, l * 0.62, w)
      } else {
        place.set(A.x, A.y, A.z)
        size.set(w, l, name === 'ice' ? w : l)
      }
      put(name, r, g, b)
    },
    /** Petal with its foot at A, leaning outwards by lean (0 upright, 1.57 flat) in the direction t. */
    leaned(name: Shape, x: number, y: number, z: number, t: number, lean: number, long: number, wide: number, r: number, g: number, b: number) {
      place.set(x, y, z)
      spin.setFromAxisAngle(up, t + Math.PI).multiply(roll.setFromAxisAngle(way.set(1, 0, 0), -lean))
      size.set(wide, long, long)
      put(name, r, g, b)
    },
    ring(i: number, x: number, y: number, z: number, grow: number, k: number) {
      const m = bells[i]
      m.visible = k > 0.01
      m.position.set(x, y, z)
      m.scale.setScalar(grow)
      m.material.opacity = k
    },
    begin(t: number) {
      clock.value = t
      for (const k in kinds) kinds[k as Shape].mesh.count = 0
      for (const m of bells) m.visible = false
    },
    end() {
      debris.value = 0
      for (const k in kinds) {
        const { mesh, matrices, colours } = kinds[k as Shape]
        mesh.visible = mesh.count > 0
        if (mesh.visible && mesh.castShadow) debris.value = 1
        if (!mesh.count) continue
        matrices.count = mesh.count * 16
        colours.count = mesh.count * 3
        mesh.instanceMatrix.clearUpdateRanges()
        mesh.instanceMatrix.updateRanges.push(matrices)
        mesh.instanceMatrix.needsUpdate = true
        mesh.instanceColor!.clearUpdateRanges()
        mesh.instanceColor!.updateRanges.push(colours)
        mesh.instanceColor!.needsUpdate = true
      }
    },
    dispose() {
      for (const k in kinds) {
        const { mesh } = kinds[k as Shape]
        mesh.removeFromParent()
        mesh.geometry.dispose()
        ;(mesh.material as T.Material).dispose()
        mesh.dispose()
      }
      for (const m of bells) {
        m.removeFromParent()
        m.geometry.dispose()
        m.material.dispose()
      }
      stoneMap.dispose()
      iceMap.dispose()
    },
  }
}
