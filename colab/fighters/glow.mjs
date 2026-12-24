// node colab/fighters/glow.mjs <work folder> <id> <full-length photo> [height in metres] : molten cracks for a body of stone.
// The front takes them from the photograph the body was made from; round the sides and back a matching net of cracks is grown
// in space, so nothing breaks at the seams of the picture. Cloth and gold stay as they are.
// Writes <id>_lit (colour with scorched edges) and <id>_glow (what shines), both picked up by rig.mjs.
import { existsSync } from 'node:fs'
import sharp from 'sharp'
import { npz } from './lib.mjs'
const [root, id, photo, tall = '2.12'] = process.argv.slice(2), S = 1024, N = S * S
const [dir, end] = ['png', 'webp'].flatMap((e) => [[`${root}/${id}_42`, e], [`${root}/${id}_42/${id}_42`, e]]).find(([d, e]) => existsSync(`${d}_photo.${e}`))
const m = npz(`${dir}.npz`), big = await sharp(`${dir}_photo.${end}`).removeAlpha().raw().toBuffer({ resolveWithObject: true })
const small = await sharp(`${dir}_photo.${end}`).removeAlpha().resize(S, S).raw().toBuffer()
const lin = Float32Array.from({ length: 256 }, (_, i) => { const x = i / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }), srgb = (x) => 255 * (x <= 0.0031308 ? x * 12.92 : 1.055 * Math.min(1, x) ** (1 / 2.4) - 0.055)
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }, mix = (a, b, t) => a + (b - a) * t
const box = (a, r) => { let s = a; for (const [st, ln] of [[1, S], [S, 1]]) { const o = new Float32Array(N); for (let j = 0; j < S; j++) { let sum = 0; const at = (k) => s[j * ln + Math.min(S - 1, Math.max(0, k)) * st]; for (let k = -r; k <= r; k++) sum += at(k); for (let k = 0; k < S; k++) { o[j * ln + k * st] = sum / (2 * r + 1); sum += at(k + r + 1) - at(k - r) } } s = o } return s }

// ---- where every point of the picture lies on the body
const P = new Float32Array(N * 3), Z = new Float32Array(N), used = new Uint8Array(N), scale = +tall
for (let t = 0; t < m.f.length; t += 3) {
  const q = [m.f[t], m.f[t + 1], m.f[t + 2]], [a, b, c] = q.map((i) => [m.uv[i * 2] * S - 0.5, m.uv[i * 2 + 1] * S - 0.5]), area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]); if (Math.abs(area) < 1e-6) continue
  for (let y = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])) - 1); y <= Math.min(S - 1, Math.max(a[1], b[1], c[1]) + 1); y++) for (let x = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])) - 1); x <= Math.min(S - 1, Math.max(a[0], b[0], c[0]) + 1); x++) {
    const u = ((c[0] - b[0]) * (y - b[1]) - (c[1] - b[1]) * (x - b[0])) / area, v = ((a[0] - c[0]) * (y - c[1]) - (a[1] - c[1]) * (x - c[0])) / area, w = 1 - u - v, inside = u >= 0 && v >= 0 && w >= 0, i = y * S + x
    if (inside ? used[i] === 2 : used[i] || Math.min(u, v, w) < -0.6) continue
    used[i] = inside ? 2 : 1; for (let k = 0; k < 3; k++) P[i * 3 + k] = (u * m.v[q[0] * 3 + k] + v * m.v[q[1] * 3 + k] + w * m.v[q[2] * 3 + k]) * scale
    Z[i] = u * m.n[q[0] * 3 + 2] + v * m.n[q[1] * 3 + 2] + w * m.n[q[2] * 3 + 2]
  }
}
// ---- stone only: cloth and gold are found by their colour and size
const flat = new Float32Array(N); for (let i = 0; i < N; i++) { const r = lin[small[i * 3]], b = lin[small[i * 3 + 2]]; flat[i] = 1 - b / Math.max(r, 1e-4) > 0.5 ? 1 : 0 }
const cloth = box(box(box(flat, 3).map((v) => (v > 0.97 ? 1 : 0)), 6).map((v) => (v > 0.002 ? 1 : 0)), 2)
// ---- the cracks of the photograph
const { data: ph, info: pi } = await sharp(photo).removeAlpha().raw().toBuffer({ resolveWithObject: true }), hot = new Float32Array(pi.width * pi.height); let box2 = [1e9, 1e9, -1, -1]
for (let y = 0; y < pi.height; y++) for (let x = 0; x < pi.width; x++) { const i = (y * pi.width + x) * 3, r = lin[ph[i]], g = lin[ph[i + 1]], b = lin[ph[i + 2]]; if (Math.min(r, g, b) < 0.75) { box2 = [Math.min(box2[0], x), Math.min(box2[1], y), Math.max(box2[2], x), Math.max(box2[3], y)] } hot[y * pi.width + x] = ss(0.16, 0.7, r) * ss(0.62, 0.84, 1 - b / Math.max(r, 1e-4)) }
const lo = [9, 9], hi = [-9, -9]; for (let i = 0; i < m.v.length; i += 3) for (let k = 0; k < 2; k++) { lo[k] = Math.min(lo[k], m.v[i + k]); hi[k] = Math.max(hi[k], m.v[i + k]) }
const zoom = (box2[3] - box2[1]) / (hi[1] - lo[1]) / scale, wide = (box2[2] - box2[0]) / (hi[0] - lo[0]) / scale, cx = (box2[0] + box2[2]) / 2, mx = ((lo[0] + hi[0]) / 2) * scale
const seen = (x, y) => { const px = cx + (x - mx) * wide, py = box2[3] - (y - lo[1] * scale) * zoom, x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0, at = (a, b) => (a < 0 || b < 0 || a >= pi.width || b >= pi.height ? 0 : hot[b * pi.width + a]); return mix(mix(at(x0, y0), at(x0 + 1, y0), fx), mix(at(x0, y0 + 1), at(x0 + 1, y0 + 1), fx), fy) }
// ---- a net of cracks grown in space: borders between irregular plates
const h3 = (x, y, z, k) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ Math.imul(k, 1274126177); h = Math.imul(h ^ (h >>> 13), 1103515245); h ^= h >>> 16; return (h >>> 0) / 4294967296 }
const noise = (x, y, z, k) => { const X = Math.floor(x), Y = Math.floor(y), W = Math.floor(z), f = [x - X, y - Y, z - W].map((t) => t * t * (3 - 2 * t)); let s = 0; for (let i = 0; i < 8; i++) s += h3(X + (i & 1), Y + ((i >> 1) & 1), W + (i >> 2), k) * (i & 1 ? f[0] : 1 - f[0]) * (i & 2 ? f[1] : 1 - f[1]) * (i & 4 ? f[2] : 1 - f[2]); return s }
const rift = (p, size, k) => { // distance to the nearest border, metres
  const w = [0, 1, 2].map((c) => p[c] / size + (noise(p[0] * 9 / size * 0.15, p[1] * 9 / size * 0.15, p[2] * 9 / size * 0.15, k + c) - 0.5) * 0.7 + (noise(p[0] * 40, p[1] * 40, p[2] * 40, k + 5 + c) - 0.5) * 0.16), g = w.map(Math.floor), pts = []; let near = null, least = 1e9
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) { const x = g[0] + a, y = g[1] + b, z = g[2] + c, q = [x + h3(x, y, z, k) - w[0], y + h3(x, y, z, k + 1) - w[1], z + h3(x, y, z, k + 2) - w[2]], d = q[0] ** 2 + q[1] ** 2 + q[2] ** 2; pts.push(q); if (d < least) { least = d; near = q } }
  let edge = 9; for (const q of pts) { if (q === near) continue; const e = [q[0] - near[0], q[1] - near[1], q[2] - near[2]], l = Math.hypot(...e); if (l > 1e-4) edge = Math.min(edge, ((q[0] + near[0]) * e[0] + (q[1] + near[1]) * e[1] + (q[2] + near[2]) * e[2]) / 2 / l) }
  return edge * size
}
const heat = new Float32Array(N), char = new Float32Array(N); let sum = 0, all = 0
for (let i = 0; i < N; i++) {
  if (!used[i]) continue
  const p = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], front = ss(0.15, 0.55, Z[i]), stone = 1 - ss(0.05, 0.6, cloth[i]), face = ss(0.36, 0.4, p[1] / scale)
  let grown = 0
  if (front < 1 && stone > 0) {
    const live = ss(0.34, 0.62, noise(p[0] * 3.1, p[1] * 3.1, p[2] * 3.1, 77)), d = rift(p, 0.2, 11), wide = 0.0022 + 0.0062 * live * ss(0.25, 0.8, noise(p[0] * 13, p[1] * 13, p[2] * 13, 91)), fine = rift(p, 0.085, 31)
    grown = Math.max(live * ss(wide * 1.5, wide * 0.35, d), 0.6 * live * ss(0.02, 0.0, d) * ss(0.0026, 0.0006, fine)) * (1 - 0.75 * face)
  }
  heat[i] = Math.max(front * seen(p[0], p[1]), (1 - front) * grown) * stone; all++; sum += heat[i] > 0.4 ? 1 : 0
}
const near = box(heat, 2), around = box(box(heat, 4), 4)
for (let i = 0; i < N; i++) char[i] = Math.min(0.72, around[i] * 2.2)
// ---- pictures: deep red at the rim, orange, then almost yellow in the middle
const out = Buffer.alloc(N * 3); for (let i = 0; i < N; i++) { const h = Math.min(1, heat[i] * 0.85 + near[i] * 0.35), k = [ss(0.02, 0.6, h), 0.34 * ss(0.15, 1, h) ** 1.3, 0.05 * ss(0.5, 1, h) ** 2]; for (let c = 0; c < 3; c++) out[i * 3 + c] = srgb(k[c]) }
await sharp(out, { raw: { width: S, height: S, channels: 3 } }).webp({ quality: 96 }).toFile(`${dir}_glow.webp`)
const W = big.info.width, lit = Buffer.from(big.data), veil = await sharp(Buffer.from(char.map((v) => v * 255)), { raw: { width: S, height: S, channels: 1 } }).resize(W, W).extractChannel(0).raw().toBuffer()
for (let i = 0; i < W * W; i++) { const k = 1 - veil[i] / 255; for (let c = 0; c < 3; c++) lit[i * 3 + c] = srgb(lin[big.data[i * 3 + c]] * k) }
await sharp(lit, { raw: { width: W, height: W, channels: 3 } }).webp({ quality: 95 }).toFile(`${dir}_lit.webp`)
console.log(id, 'cracks on', ((sum / all) * 100).toFixed(1) + '% of the body, photograph', zoom.toFixed(0), 'x', wide.toFixed(0), 'pixels per metre')
