import * as T from 'three'
import type { Stage, Vec3 } from '../contract'
import { film } from '../arena/film'
import { bitmap, loadBytes } from '../assets'
import impactUrl from './impact.png?url'
import url from './fx.avif?url'
import table from './fx.json'

export type Cell = keyof typeof table.cells
const cells = table.cells as unknown as Record<Cell, [x: number, y: number, w: number, h: number, frames: number]>
/** Colour ramps for the heat channel: how fast each colour rises, and how bright it gets. */
const ramps = {
  fire: [0.72, 1.85, 4.4, 2.7],
  water: [3, 1.3, 0.85, 1.5],
  volt: [1.45, 2.7, 0.62, 2.6],
  lava: [0.68, 2.1, 5.2, 2.5],
  lime: [1.5, 0.85, 3.4, 1.5],
  frost: [2.1, 1.05, 0.72, 1.7],
  gold: [0.8, 1.3, 3.1, 2.1],
  rose: [0.75, 2.3, 1.45, 1.9],
  night: [1.75, 2.4, 0.75, 2],
  warm: [0.85, 1.15, 1.8, 2],
  star: [2.6, 0.7, 2.1, 2.1],
  white: [1, 1, 1, 1.3],
  moon: [1.12, 1.06, 0.92, 1.35],
  sash: [0.55, 6.5, 4.2, 1.7],
  dragon: [0.6, 2.5, 5, 3],
  steel: [1.9, 1.15, 0.72, 1.7],
}
export type Hue = keyof typeof ramps
const hues = Object.keys(ramps) as Hue[]

const STRIDE = 16,
  ROOM = [700, 1500, 2600], // quads for marks on the ground, for smoke and water, for light
  TOTAL = ROOM[0] + ROOM[1] + ROOM[2]

/** The picture sheet, shared with the solid pieces. */
export const sheet = new T.Texture()
sheet.flipY = false
sheet.anisotropy = 2
sheet.minFilter = T.LinearMipmapLinearFilter
const impact = new T.Texture()
impact.flipY = false
const impactReady = (async () => {
  impact.image = await createImageBitmap(new Blob([await loadBytes(impactUrl)], { type: 'image/png' }), { colorSpaceConversion: 'none' })
  impact.needsUpdate = true
})()

// Decode to the size in use. A phone no longer has to keep a full 2048 x
// 1920 bitmap alive just to crop two cells or in case High is chosen later.
async function decodeSheet(scale: number) {
  const image = await bitmap(new Blob([await loadBytes(url)], { type: 'image/avif' }), {
    premultiplyAlpha: 'none', colorSpaceConversion: 'none',
    ...(scale === 1 ? {} : { resizeWidth: table.width * scale, resizeHeight: table.height * scale, resizeQuality: 'high' }),
  })
  const crop = (name: Cell) => {
    const [x, y, w, h] = cells[name]
    return createImageBitmap(image, x * scale, y * scale, w * scale, h * scale)
  }
  const [rock, ice] = await Promise.all([crop('rock'), crop('ice'), impactReady])
  return { image, rock, ice }
}
const sheets: Partial<Record<number, ReturnType<typeof decodeSheet>>> = {}
export function effectsSheet(lite: number) {
  const scale = lite ? .5 : 1
  return sheets[scale] ??= decodeSheet(scale)
}
/** Texture coordinates of a cell, for meshes. */
export const area = (name: Cell) => {
  const [x, y, w, h] = cells[name]
  return { x: (x + 1) / table.width, y: (y + 1) / table.height, w: (w - 2) / table.width, h: (h - 2) / table.height }
}

/**
 * Everything soft in the air: one triangle stream, one picture sheet, one draw call.
 * Light adds, smoke covers, and fire does both at once. Works like a pen: choose a cell and a colour, then place it.
 */
export function createStream(stage: Stage) {
  const data = new Float32Array(TOTAL * 4 * STRIDE),
    buffer = new T.InterleavedBuffer(data, STRIDE).setUsage(T.DynamicDrawUsage),
    geometry = new T.BufferGeometry(),
    index = new Uint16Array(TOTAL * 6)
  for (let i = 0; i < TOTAL; i++) index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6)
  geometry.setIndex(new T.BufferAttribute(index, 1))
  for (const [name, size, at] of [['position', 3, 0], ['soft', 1, 3], ['uvs', 4, 4], ['tint', 4, 8], ['look', 4, 12]] as const) geometry.setAttribute(name, new T.InterleavedBufferAttribute(buffer, size, at))
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    blending: T.CustomBlending,
    blendSrc: T.OneFactor,
    blendDst: T.OneMinusSrcAlphaFactor,
    blendEquation: T.AddEquation,
    uniforms: { impact: { value: impact }, sheet: { value: sheet }, ramp: { value: hues.map((h) => new T.Vector4(...(ramps[h] as [number, number, number, number]))) } },
    vertexShader: `
attribute float soft;attribute vec4 uvs,tint,look;
uniform vec4 ramp[${hues.length}];
varying vec4 at,ink;varying vec3 how;varying vec2 low;varying vec4 hot;
void main(){
  at=uvs;ink=tint;how=look.xyz;low=vec2(position.y,soft);hot=ramp[int(look.w+.5)];
  vec4 eye=viewMatrix*vec4(position,1.);
  ink.a*=smoothstep(.12,.7,-eye.z);
  gl_Position=projectionMatrix*eye;
}`,
    fragmentShader: `
uniform sampler2D sheet,impact;
varying vec4 at,ink;varying vec3 how;varying vec2 low;varying vec4 hot;
${film}
void main(){
  vec3 t=how.x<0. ? texture2D(impact,at.xy).rgb : max(vec3(0.),mix(texture2D(sheet,at.xy).rgb,texture2D(sheet,at.zw).rgb,how.x)*1.022-.022);
  float k=ink.a*smoothstep(-.001,low.y,low.x),a=t.r*k;
  vec3 c=film(ink.rgb*(.24+.76*t.g))*a+film(pow(vec3(t.b+1e-4),hot.rgb)*hot.a*how.z)*k;
  gl_FragColor=vec4(c,a*(1.-how.y));
  #include <colorspace_fragment>
}`,
  })
  material.forceSinglePass = true
  const fullShader = material.fragmentShader
  const simpleShader = fullShader
    // A solid contact mark needs neither atlas nor heat ramp. Encode the
    // transmitted light in the destination space so the switch to film
    // blending doesn't brighten the ground under the fighters.
    .replace('vec3 t=how', `if(how.x < -1.5){
      vec2 p=at.xy*2.-1.;
      float f=max(0.,1.-dot(p,p));
      float a=min(.94,ink.a*f*f*f);
      gl_FragColor=vec4(0.,0.,0.,1.-linearToOutputTexel(vec4(1.-a)).r);
      return;
    }
    vec3 t=how`)
    .replace('mix(texture2D(sheet,at.xy).rgb,texture2D(sheet,at.zw).rgb,how.x)', 'texture2D(sheet,at.xy).rgb')
    .replace('film(ink.rgb*(.24+.76*t.g))', 'min(vec3(1.),ink.rgb*(.24+.76*t.g))')
    .replace('film(pow(vec3(t.b+1e-4),hot.rgb)*hot.a*how.z)', 'min(vec3(1.),pow(vec3(t.b+1e-4),hot.rgb)*hot.a*how.z)')
  let simple = false
  const mesh = new T.Mesh(geometry, material)
  mesh.frustumCulled = false
  mesh.matrixAutoUpdate = false
  mesh.renderOrder = 20
  mesh.name = 'Air'
  stage.scene.add(mesh)

  const { camera } = stage,
    right = new T.Vector3(),
    up = new T.Vector3(),
    first = [0, ROOM[0], ROOM[0] + ROOM[1]],
    used = [0, 0, 0],
    range = { start: 0, count: 0 }
  let on = 2,
    x0 = 0,
    y0 = 0,
    w0 = 1,
    h0 = 1,
    x1 = 0,
    y1 = 0,
    turn = 0
  /** r g b: colour under full light. a: cover. add: 0 covers what is behind, 1 only adds light. heat: brightness of the ramp. soft: height over which it melts into the ground. */
  const pen = { r: 1, g: 1, b: 1, a: 1, add: 0, heat: 0, hue: 0, soft: 0 }
  const day = new T.Color(1, 1, 1)

  function ink(a: number, add: number, heat = 0, hue: Hue = 'white', soft = 0) {
    pen.a = a
    pen.add = add
    pen.heat = heat
    pen.hue = hues.indexOf(hue)
    pen.soft = soft
    pen.r = pen.g = pen.b = 0
  }
  /** Colour of a surface in the daylight of the place. */
  function body(r: number, g: number, b: number) {
    pen.r = r * day.r
    pen.g = g * day.g
    pen.b = b * day.b
  }
  function layer(i: 0 | 1 | 2) {
    on = i
  }
  function contact() {
    if (!simple) return cell('dot')
    turn = -2
    x0 = y0 = 0
    w0 = h0 = 1
  }
  /** The electric burst of a big hit. It has its own picture, chosen by a negative frame blend. */
  function bolt() {
    turn = -1
    x0 = x1 = y0 = y1 = 0
    w0 = h0 = 1
  }
  function cell(name: Cell, frame = 0, loop = false) {
    const [x, y, w, h, n] = cells[name],
      W = table.width,
      a = loop ? ((frame % n) + n) % n : Math.max(0, Math.min(n - 1.001, frame)),
      i = Math.floor(a),
      j = loop ? (i + 1) % n : Math.min(n - 1, i + 1)
    turn = n > 1 ? a - i : 0
    const p = x + i * w, q = n > 1 ? x + j * w : p
    x0 = ((p % W) + .75) / W
    y0 = (y + h * Math.floor(p / W) + .75) / table.height
    x1 = ((q % W) + .75) / W
    y1 = (y + h * Math.floor(q / W) + .75) / table.height
    w0 = (w - 1.5) / W
    h0 = (h - 1.5) / table.height
  }
  /** Holds the chosen frame instead of melting into the next. */
  function still() {
    turn = 0
  }
  function corner(x: number, y: number, z: number, s: number, t: number, k: number) {
    let i = (first[on] * 4 + used[on]++) * STRIDE
    data[i++] = x
    data[i++] = y
    data[i++] = z
    data[i++] = pen.soft
    data[i++] = x0 + s * w0
    data[i++] = y0 + t * h0
    data[i++] = x1 + s * w0
    data[i++] = y1 + t * h0
    data[i++] = pen.r
    data[i++] = pen.g
    data[i++] = pen.b
    data[i++] = pen.a * k
    data[i++] = turn
    data[i++] = pen.add
    data[i++] = pen.heat
    data[i] = pen.hue
  }
  const full = () => used[on] + 4 > ROOM[on] * 4

  /** Faces the lens. */
  function sprite(o: Vec3, w: number, h = w, roll = 0) {
    if (full()) return
    const c = Math.cos(roll) / 2,
      s = Math.sin(roll) / 2,
      rx = (right.x * c + up.x * s) * w,
      ry = (right.y * c + up.y * s) * w,
      rz = (right.z * c + up.z * s) * w,
      ux = (up.x * c - right.x * s) * h,
      uy = (up.y * c - right.y * s) * h,
      uz = (up.z * c - right.z * s) * h
    corner(o.x - rx + ux, o.y - ry + uy, o.z - rz + uz, 0, 0, 1)
    corner(o.x + rx + ux, o.y + ry + uy, o.z + rz + uz, 1, 0, 1)
    corner(o.x + rx - ux, o.y + ry - uy, o.z + rz - uz, 1, 1, 1)
    corner(o.x - rx - ux, o.y - ry - uy, o.z - rz - uz, 0, 1, 1)
  }
  /** Stands on the ground and turns to the lens. */
  function post(x: number, y: number, z: number, w: number, h: number, flip = false) {
    if (full()) return
    const dx = camera.position.x - x,
      dz = camera.position.z - z,
      l = ((flip ? -0.5 : 0.5) * w) / (Math.hypot(dx, dz) || 1),
      rx = dz * l,
      rz = -dx * l
    corner(x - rx, y + h, z - rz, 0, 0, 1)
    corner(x + rx, y + h, z + rz, 1, 0, 1)
    corner(x + rx, y, z + rz, 1, 1, 1)
    corner(x - rx, y, z - rz, 0, 1, 1)
  }
  /** Lies on the ground. */
  function flat(x: number, y: number, z: number, r: number, angle = 0) {
    if (full()) return
    const c = Math.cos(angle) * r,
      s = Math.sin(angle) * r
    corner(x - c + s, y, z - s - c, 0, 0, 1)
    corner(x + c + s, y, z + s - c, 1, 0, 1)
    corner(x + c - s, y, z + s + c, 1, 1, 1)
    corner(x - c - s, y, z - s + c, 0, 1, 1)
  }
  /** From A to B, turned to the lens. along: 'x' for cells that run sideways (A left), 'y' for cells that stand (A at the bottom). */
  function beam(A: Vec3, B: Vec3, w: number, along: 'x' | 'y' = 'y', k0 = 1, k1 = 1, w1 = w) {
    if (full()) return
    const ax = B.x - A.x,
      ay = B.y - A.y,
      az = B.z - A.z,
      vx = camera.position.x - (A.x + B.x) / 2,
      vy = camera.position.y - (A.y + B.y) / 2,
      vz = camera.position.z - (A.z + B.z) / 2
    let sx = ay * vz - az * vy,
      sy = az * vx - ax * vz,
      sz = ax * vy - ay * vx
    const l = 0.5 / (Math.hypot(sx, sy, sz) || 1)
    sx *= l
    sy *= l
    sz *= l
    if (along === 'y') {
      corner(B.x - sx * w1, B.y - sy * w1, B.z - sz * w1, 0, 0, k1)
      corner(B.x + sx * w1, B.y + sy * w1, B.z + sz * w1, 1, 0, k1)
      corner(A.x + sx * w, A.y + sy * w, A.z + sz * w, 1, 1, k0)
      corner(A.x - sx * w, A.y - sy * w, A.z - sz * w, 0, 1, k0)
    } else {
      corner(A.x + sx * w, A.y + sy * w, A.z + sz * w, 0, 0, k0)
      corner(B.x + sx * w1, B.y + sy * w1, B.z + sz * w1, 1, 0, k1)
      corner(B.x - sx * w1, B.y - sy * w1, B.z - sz * w1, 1, 1, k1)
      corner(A.x - sx * w, A.y - sy * w, A.z - sz * w, 0, 1, k0)
    }
  }
  /** Free corners, for shells. */
  function patch(p: number[], k: number[]) {
    if (full()) return
    corner(p[0], p[1], p[2], 0, 0, k[0])
    corner(p[3], p[4], p[5], 1, 0, k[1])
    corner(p[6], p[7], p[8], 1, 1, k[2])
    corner(p[9], p[10], p[11], 0, 1, k[3])
  }
  /** A band through points: fill line.x y z w (width) k (strength), then lay it down. The picture runs along it, mirrored so that it never ends. */
  const LONG = 64,
    row = () => new Float32Array(LONG),
    line = { x: row(), y: row(), z: row(), w: row(), k: row(), ix: row(), iy: row(), iz: row() }
  const wave = (u: number) => {
    const f = u - 2 * Math.floor(u / 2)
    return f > 1 ? 2 - f : f
  }
  function band(n: number, from: number, step: number) {
    const { x, y, z, w, k } = line
    let px = 0,
      py = 0,
      pz = 0,
      pk = 0
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1),
        b = Math.min(n - 1, i + 1),
        tx = x[b] - x[a],
        ty = y[b] - y[a],
        tz = z[b] - z[a],
        vx = camera.position.x - x[i],
        vy = camera.position.y - y[i],
        vz = camera.position.z - z[i]
      let sx = ty * vz - tz * vy,
        sy = tz * vx - tx * vz,
        sz = tx * vy - ty * vx
      // Where the band runs straight at the lens it gets thin and faint instead of standing up like a flag.
      const s0 = Math.hypot(sx, sy, sz) || 1,
        open = Math.min(1, (s0 / (Math.hypot(tx, ty, tz) * Math.hypot(vx, vy, vz) || 1)) * 1.7),
        l = (0.5 * w[i] * (0.3 + 0.7 * open)) / s0,
        kk = k[i] * open * open
      sx *= l
      sy *= l
      sz *= l
      if (i) {
        if (full()) return
        const s = wave(from + (i - 1) * step),
          t = wave(from + i * step)
        corner(x[i - 1] + px, y[i - 1] + py, z[i - 1] + pz, s, 0, pk)
        corner(x[i] + sx, y[i] + sy, z[i] + sz, t, 0, kk)
        corner(x[i] - sx, y[i] - sy, z[i] - sz, t, 1, kk)
        corner(x[i - 1] - px, y[i - 1] - py, z[i - 1] - pz, s, 1, pk)
      }
      pk = kk
      px = sx
      py = sy
      pz = sz
    }
  }
  /** A cloth of air between two paths: line.x y z outside, line.ix iy iz inside. Where it turns its edge to the lens there is nothing to see. */
  function sweep(n: number, from: number, step: number) {
    const { x, y, z, k, ix, iy, iz } = line
    for (let i = 1; i < n; i++) {
      if (full()) return
      const s = wave(from + (i - 1) * step),
        t = wave(from + i * step),
        a = k[i - 1],
        b = k[i]
      corner(x[i - 1], y[i - 1], z[i - 1], s, 0.5, a)
      corner(x[i], y[i], z[i], t, 0.5, b)
      corner(ix[i], iy[i], iz[i], t, 1, b * 0.2)
      corner(ix[i - 1], iy[i - 1], iz[i - 1], s, 1, a * 0.2)
    }
  }
  function begin() {
    used.fill(0)
    right.set(1, 0, 0).applyQuaternion(camera.quaternion)
    up.set(0, 1, 0).applyQuaternion(camera.quaternion)
  }
  function end() {
    // Ground marks first, then smoke, then light: close the gaps between the three.
    let n = used[0]
    for (let i = 1; i < 3; i++) {
      const from = first[i] * 4 * STRIDE
      data.copyWithin(n * STRIDE, from, from + used[i] * STRIDE)
      n += used[i]
    }
    geometry.setDrawRange(0, (n / 4) * 6)
    range.count = n * STRIDE
    buffer.clearUpdateRanges()
    if (n) {
      buffer.updateRanges.push(range)
      buffer.needsUpdate = true
    }
    return n / 4
  }
  return {
    prepare(image: ImageBitmap, lite: number) {
      if (image !== sheet.image) {
        sheet.dispose()
        sheet.image = image
        sheet.anisotropy = lite ? 1 : 2
        sheet.needsUpdate = true
      }
      if (simple !== !!lite) {
        simple = !!lite
        material.fragmentShader = simple ? simpleShader : fullShader
        material.needsUpdate = true
      }
    },
    pen,
    day,
    line,
    right,
    up,
    ink,
    body,
    layer,
    cell,
    bolt,
    contact,
    still,
    sprite,
    post,
    flat,
    beam,
    patch,
    band,
    sweep,
    begin,
    end,
    dispose() {
      mesh.removeFromParent()
      geometry.dispose()
      material.dispose()
    },
  }
}
