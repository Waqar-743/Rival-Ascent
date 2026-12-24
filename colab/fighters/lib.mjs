// Small helpers shared by the fighter build steps: .npz reading, vectors, quaternions, a software viewer.
import { readFileSync } from 'node:fs'
import { unzipSync } from 'fflate'
import sharp from 'sharp'

export function npz(path) {
  const out = {}
  for (const [name, b] of Object.entries(unzipSync(readFileSync(path)))) {
    const n = b[8] | (b[9] << 8), head = Buffer.from(b.buffer, b.byteOffset + 10, n).toString('latin1')
    const type = /'descr': '([^']+)'/.exec(head)[1], shape = /'shape': \(([^)]*)\)/.exec(head)[1].split(',').filter((s) => s.trim()).map(Number)
    const A = { '<f4': Float32Array, '<i4': Int32Array, '<i8': BigInt64Array, '|u1': Uint8Array, '|b1': Uint8Array, '<f8': Float64Array, '<u2': Uint16Array }[type]
    if (!A) throw Error('npy type ' + type)
    const raw = b.slice(10 + n)
    out[name.replace(/\.npy$/, '')] = Object.assign(new A(raw.buffer, 0, raw.byteLength / A.BYTES_PER_ELEMENT), { shape })
  }
  return out
}
export const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const len = (a) => Math.hypot(...a)
export const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }
export const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t)
// column major 3x3 from three axes
export const frame = (x, y) => { x = unit(x); const z = unit(cross(x, y)); return [x, cross(z, x), z] }
export const turn = (from, to) => { // rotation (as 3 columns) taking the frame `from` onto `to`
  const c = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
  for (let col = 0; col < 3; col++) for (let row = 0; row < 3; row++) for (let k = 0; k < 3; k++) c[col][row] += to[k][row] * from[k][col]
  return c
}
export const mul3 = (m, v) => [m[0][0] * v[0] + m[1][0] * v[1] + m[2][0] * v[2], m[0][1] * v[0] + m[1][1] * v[1] + m[2][1] * v[2], m[0][2] * v[0] + m[1][2] * v[1] + m[2][2] * v[2]]

/** Orthographic picture of a mesh. colour(i) gives rgb 0..1 for vertex i. */
export function draw({ v, f, n }, { yaw = 0, pitch = 0, target, height, w = 480, h = 720, colour, grid = 0, marks = [] }) {
  const y = yaw * Math.PI / 180, p = pitch * Math.PI / 180, fw = [Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p)], X = unit(cross([0, 1, 0], fw)), U = cross(fw, X), s = h / height
  const N = v.length / 3, P = new Float32Array(N * 3), img = new Float32Array(w * h * 3).fill(.3), dep = new Float32Array(w * h).fill(-1e9)
  const proj = (q) => { q = sub(q, target); return [w / 2 + dot(q, X) * s, h / 2 - dot(q, U) * s, dot(q, fw)] }
  for (let i = 0; i < N; i++) P.set(proj([v[i * 3], v[i * 3 + 1], v[i * 3 + 2]]), i * 3)
  if (grid) { const t0 = dot(target, X), u0 = dot(target, U); for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) { const a = (t0 + (xx - w / 2) / s) / grid, b = (u0 - (yy - h / 2) / s) / grid; if (Math.abs(a - Math.round(a)) < .6 / s / grid || Math.abs(b - Math.round(b)) < .6 / s / grid) img.fill((Math.round(a) % 5 === 0 && Math.abs(a - Math.round(a)) < .6 / s / grid) || (Math.round(b) % 5 === 0 && Math.abs(b - Math.round(b)) < .6 / s / grid) ? .75 : .45, (yy * w + xx) * 3, (yy * w + xx) * 3 + 3) } }
  const L = unit(add(add(X, U, 1.4), fw, 1.6))
  for (let t = 0; t < f.length; t += 3) {
    const a = f[t], b = f[t + 1], c = f[t + 2], ax = P[a * 3], ay = P[a * 3 + 1], bx = P[b * 3], by = P[b * 3 + 1], cx = P[c * 3], cy = P[c * 3 + 1], area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
    if (Math.abs(area) < 1e-9) continue
    const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx))), x1 = Math.min(w - 1, Math.floor(Math.max(ax, bx, cx))), y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy))), y1 = Math.min(h - 1, Math.floor(Math.max(ay, by, cy)))
    for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) {
      const u = ((cx - bx) * (yy - by) - (cy - by) * (xx - bx)) / area, q = ((ax - cx) * (yy - cy) - (ay - cy) * (xx - cx)) / area, r = 1 - u - q
      if (u < 0 || q < 0 || r < 0) continue
      const z = u * P[a * 3 + 2] + q * P[b * 3 + 2] + r * P[c * 3 + 2], i = yy * w + xx
      if (z <= dep[i]) continue
      dep[i] = z
      const nn = unit([0, 1, 2].map((k) => u * n[a * 3 + k] + q * n[b * 3 + k] + r * n[c * 3 + k])), li = .35 + .65 * Math.max(0, dot(nn, L)), A = colour ? colour(a) : [.7, .7, .7], B = colour ? colour(b) : A, C = colour ? colour(c) : A
      for (let k = 0; k < 3; k++) img[i * 3 + k] = (u * A[k] + q * B[k] + r * C[k]) * li
    }
  }
  for (const m of marks) { const [mx, my] = proj(m.p).map(Math.round), c = m.c ?? [1, 1, 0]; for (let d = -5; d <= 5; d++) for (const [xx, yy] of [[mx + d, my], [mx, my + d]]) if (xx >= 0 && yy >= 0 && xx < w && yy < h) img.set(c, (yy * w + xx) * 3) }
  if (grid) { // darker lines over the model too
    const t0 = dot(target, X), u0 = dot(target, U)
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) { const a = (t0 + (xx - w / 2) / s) / grid, b = (u0 - (yy - h / 2) / s) / grid, on = Math.abs(a - Math.round(a)) < .5 / s / grid || Math.abs(b - Math.round(b)) < .5 / s / grid; if (on) { const i = (yy * w + xx) * 3, five = (Math.abs(a - Math.round(a)) < .5 / s / grid && Math.round(a) % 5 === 0) || (Math.abs(b - Math.round(b)) < .5 / s / grid && Math.round(b) % 5 === 0); for (let k = 0; k < 3; k++) img[i + k] = img[i + k] * (five ? .35 : .72) + (five ? [.6, .1, .1][k] : .1) } }
  }
  return { w, h, img }
}
export async function sheet(rows, path) {
  const W = Math.max(...rows.map((r) => r.reduce((s, i) => s + i.w, 0))), H = rows.reduce((s, r) => s + r[0].h, 0), out = Buffer.alloc(W * H * 3)
  let y = 0
  for (const r of rows) { let x = 0; for (const { w, h, img } of r) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) for (let k = 0; k < 3; k++) out[((y + j) * W + x + i) * 3 + k] = Math.max(0, Math.min(255, 255 * Math.pow(Math.max(0, img[(j * w + i) * 3 + k]), .7))); x += w } y += r[0].h }
  await sharp(out, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 88 }).toFile(path)
}
