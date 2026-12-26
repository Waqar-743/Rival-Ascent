// A wide straw hat comes out of the scan as two crumpled sheets with holes in them. The lower sheet moves out of the way
// and a clean cone of straw, cut from the good parts of the same picture, takes the place of the torn upper one.
import sharp from 'sharp'
import { unit } from './lib.mjs'

/** at: axis of the hat (x, z), rim: where the straw ends, by: how far the lower sheet moves, gap: how far the cone lies under the straw */
export async function hat(mesh, { at: [cx, cz], rim, by = 0.014, gap = 0.001 }, picture) {
  const N = mesh.v.length / 3, V = []
  for (let i = 0; i < N; i++) {
    const x = mesh.v[i * 3] - cx, y = mesh.v[i * 3 + 1], z = mesh.v[i * 3 + 2] - cz, r = Math.hypot(x, z) || 1e-6, side = (mesh.n[i * 3] * x + mesh.n[i * 3 + 2] * z) / r, up = mesh.n[i * 3 + 1]
    V.push({ i, x, y, z, r, a: Math.atan2(x, z), side, up, top: y > 0.36 && r < rim && side > 0.15 && up > 0.45 })
  }
  for (const v of V) if (v.y > 0.36 && v.r < rim + 0.004 && v.side * 0.5 + v.up < 0) { const k = by * Math.min(1, Math.max(0.35, (rim + 0.01 - v.r) / 0.03)); for (let q = 0; q < 3; q++) mesh.v[v.i * 3 + q] += mesh.n[v.i * 3 + q] * k }
  // height against distance from the axis, one straight line for every direction
  const A = 40, R = 6, r0 = 0.012, straw = V.filter((v) => v.top && v.r > 0.05), slope = Array.from({ length: A }, (_, j) => {
    const c = (j / A) * 2 * Math.PI; let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0, edge = 0
    for (const v of V) if (v.y > 0.35 && v.y < 0.4 && v.r < rim * 1.35 && Math.abs(Math.atan2(Math.sin(v.a - c), Math.cos(v.a - c))) < 0.12) edge = Math.max(edge, v.r)
    for (const v of straw) if (Math.abs(Math.atan2(Math.sin(v.a - c), Math.cos(v.a - c))) < 0.42) { n++; sx += v.r; sy += v.y; sxx += v.r * v.r; sxy += v.r * v.y }
    const k = (n * sxy - sx * sy) / (n * sxx - sx * sx); return [(sy - k * sx) / n, k, Math.min(rim, edge - 0.011)]
  })
  const spot = (j, i) => { const a = (j / A) * 2 * Math.PI, [b, k, end] = slope[j % A], r = r0 + ((end - r0) * i) / R; return { p: [cx + Math.sin(a) * r, b + k * r - gap, cz + Math.cos(a) * r], n: unit([Math.sin(a) * -k, 1, Math.cos(a) * -k]) } }
  // where the picture shows good straw, and how it lies there
  const S = 1024, { data } = await sharp(picture).removeAlpha().resize(S, S).raw().toBuffer({ resolveWithObject: true }), good = new Uint8Array(S * S), light = (x, y) => { const q = (y * S + x) * 3; return data[q] * 0.3 + data[q + 1] * 0.6 + data[q + 2] * 0.1 }, tris = []
  for (let t = 0; t < mesh.f.length; t += 3) {
    const q = [mesh.f[t], mesh.f[t + 1], mesh.f[t + 2]]; if (!q.every((i) => V[i]?.top)) continue
    const [a, b, c] = q.map((i) => [mesh.uv[i * 2] * S, mesh.uv[i * 2 + 1] * S]), area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]); if (Math.abs(area) < 1) continue
    for (let y = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))); y <= Math.min(S - 1, Math.max(a[1], b[1], c[1])); y++) for (let x = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))); x <= Math.min(S - 1, Math.max(a[0], b[0], c[0])); x++) {
      const s = ((c[0] - b[0]) * (y - b[1]) - (c[1] - b[1]) * (x - b[0])) / area, r = ((a[0] - c[0]) * (y - c[1]) - (a[1] - c[1]) * (x - c[0])) / area; if (s > -0.02 && r > -0.02 && 1 - s - r > -0.02) good[y * S + x] = 1
    }
    // picture direction of one step round the hat and one step down the straw
    const m = V[q[0]], round = [Math.cos(m.a), 0, -Math.sin(m.a)], down = unit([Math.sin(m.a), slope[((Math.round((m.a / 2 / Math.PI) * A) % A) + A) % A][1], Math.cos(m.a)]), flat = (i) => { const d = [V[i].x - m.x, V[i].y - m.y, V[i].z - m.z]; return [d[0] * round[0] + d[2] * round[2], d[0] * down[0] + d[1] * down[1] + d[2] * down[2]] }, e = flat(q[1]), g = flat(q[2]), det = e[0] * g[1] - g[0] * e[1]
    if (Math.abs(det) < 1e-7) continue
    const col = (k) => [((b[k] - a[k]) * g[1] - (c[k] - a[k]) * e[1]) / det, ((c[k] - a[k]) * e[0] - (b[k] - a[k]) * g[0]) / det], [ux, uy] = [col(0), col(1)]
    tris.push({ at: [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3], ux, uy, a: m.a, r: m.r })
  }
  const lights = tris.map((t) => light(...t.at.map(Math.round))).sort((a, b) => a - b), usual = lights[lights.length >> 1], v = [], n = [], uv = [], f = []
  for (let j = 0; j < A; j++) for (let i = 0; i < R; i++) {
    const c = [spot(j, i), spot(j + 1, i), spot(j + 1, i + 1), spot(j, i + 1)], a = ((j + 0.5) / A) * 2 * Math.PI, r = r0 + ((rim - r0) * (i + 0.5)) / R, tall = Math.hypot(rim - r0, (rim - r0) * slope[j][1]) / R / 2
    const corner = [[-1, 0], [1, 0], [1, 1], [-1, 1]].map(([s, d]) => [(s * Math.PI * (r0 + ((rim - r0) * (i + d)) / R)) / A, d ? tall : -tall]), test = [...corner, [0, 0], ...corner.map((p) => [p[0] * 0.5, p[1] * 0.5])]
    let best = null, least = 1e9
    for (const t of tris) {
      let cost = Math.abs(Math.atan2(Math.sin(t.a - a), Math.cos(t.a - a))) * 0.15 + Math.abs(t.r - r) * 4
      for (const p of test) { const x = Math.round(t.at[0] + t.ux[0] * p[0] + t.ux[1] * p[1]), y = Math.round(t.at[1] + t.uy[0] * p[0] + t.uy[1] * p[1]); if (x < 1 || y < 1 || x >= S - 1 || y >= S - 1) { cost += 9; continue } if (!good[y * S + x]) cost += 1.5; cost += Math.abs(Math.log((light(x, y) + 4) / (usual + 4))) * 0.8 }
      if (cost < least) { least = cost; best = t }
    }
    const o = N + v.length / 3; f.push(o, o + 2, o + 1, o, o + 3, o + 2)
    c.forEach((s, k) => { v.push(...s.p); n.push(...s.n); const p = corner[k]; uv.push((best.at[0] + best.ux[0] * p[0] + best.ux[1] * p[1]) / S, (best.at[1] + best.uy[0] * p[0] + best.uy[1] * p[1]) / S) })
  }
  // the torn straw goes; the knob and the metal rim stay
  const torn = (q) => { const p = V[q], [b, k, end] = slope[((Math.round((p.a / 2 / Math.PI) * A) % A) + A) % A], h = p.y - b - k * p.r; return p.r > 0.032 && p.r < end - 0.001 && h > -0.01 && h < 0.02 }, keep = []
  for (let t = 0; t < mesh.f.length; t += 3) if ([0, 1, 2].filter((q) => torn(mesh.f[t + q])).length < (Math.min(...[0, 1, 2].map((q) => V[mesh.f[t + q]].r)) < 0.06 ? 2 : 3)) keep.push(mesh.f[t], mesh.f[t + 1], mesh.f[t + 2])
  console.log('torn straw', (mesh.f.length - keep.length) / 3, 'faces'); mesh.f = new mesh.f.constructor(keep)
  const join = (a, b) => { const o = new a.constructor(a.length + b.length); o.set(a); o.set(b, a.length); return o }
  mesh.v = join(mesh.v, v); mesh.n = join(mesh.n, n); mesh.uv = join(mesh.uv, uv); mesh.f = join(mesh.f, f)
  // faces must look outwards
  const [a, b, c] = [f[0], f[1], f[2]].map((i) => [mesh.v[i * 3], mesh.v[i * 3 + 1], mesh.v[i * 3 + 2]]), up = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2])
  if (up < 0) for (let t = mesh.f.length - f.length; t < mesh.f.length; t += 3) [mesh.f[t + 1], mesh.f[t + 2]] = [mesh.f[t + 2], mesh.f[t + 1]]
  console.log('hat closed with', f.length / 3, 'faces')
}
