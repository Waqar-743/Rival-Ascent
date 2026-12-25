// Binds a baked fighter mesh to the game's skeleton.
//   node rig.mjs <bake dir> <clip dir> <out dir> [ids] [--look dir]
// Input : <id>.npz (v f uv n), <id>_albedo / _normal / _orm pictures, fit.json (joints read off the mesh)
// Output: <id>.glb with the old clips, new proportions, blend weights from heat flowing through the body volume
import { readFileSync, existsSync, mkdirSync } from 'node:fs'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS, EXTTextureAVIF, EXTTextureWebP } from '@gltf-transform/extensions'
import { meshopt, prune, dedup } from '@gltf-transform/functions'
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'
import sharp from 'sharp'
import { hat } from './hat.mjs'
import { npz, add, sub, dot, cross, len, unit, frame, turn, mul3, lerp, draw, sheet } from './lib.mjs'

const here = new URL('.', import.meta.url), fits = JSON.parse(readFileSync(new URL('fit.json', here), 'utf8'))
const CELL = 0.0105

// ------------------------------------------------------------------ volume
function volume(P, F) {
  const lo = [9, 9, 9], hi = [-9, -9, -9]
  for (let i = 0; i < P.length; i++) { lo[i % 3] = Math.min(lo[i % 3], P[i]); hi[i % 3] = Math.max(hi[i % 3], P[i]) }
  const o = lo.map((v) => v - 3 * CELL), n = hi.map((v, k) => Math.ceil((v - o[k]) / CELL) + 3), size = n[0] * n[1] * n[2], vote = new Uint8Array(size), at = (x, y, z) => (z * n[1] + y) * n[0] + x
  for (let ax = 0; ax < 3; ax++) { // even-odd rays along each axis, two votes out of three win
    const u = (ax + 1) % 3, w = (ax + 2) % 3, hits = Array.from({ length: n[u] * n[w] }, () => [])
    for (let t = 0; t < F.length; t += 3) {
      const g = (i, k) => (P[F[t + i] * 3 + k] - o[k]) / CELL - .5 + (k === u ? 1.3e-4 : k === w ? 2.1e-4 : 0)
      const a = [g(0, u), g(0, w), g(0, ax)], b = [g(1, u), g(1, w), g(1, ax)], c = [g(2, u), g(2, w), g(2, ax)], area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
      if (Math.abs(area) < 1e-12) continue
      for (let q = Math.max(0, Math.ceil(Math.min(a[1], b[1], c[1]))); q <= Math.min(n[w] - 1, Math.floor(Math.max(a[1], b[1], c[1]))); q++)
        for (let p = Math.max(0, Math.ceil(Math.min(a[0], b[0], c[0]))); p <= Math.min(n[u] - 1, Math.floor(Math.max(a[0], b[0], c[0]))); p++) {
          const s = ((c[0] - b[0]) * (q - b[1]) - (c[1] - b[1]) * (p - b[0])) / area, r = ((a[0] - c[0]) * (q - c[1]) - (a[1] - c[1]) * (p - c[0])) / area, k = 1 - s - r
          if (s >= 0 && r >= 0 && k >= 0) hits[q * n[u] + p].push(s * a[2] + r * b[2] + k * c[2])
        }
    }
    for (let q = 0; q < n[w]; q++) for (let p = 0; p < n[u]; p++) {
      const h = hits[q * n[u] + p].sort((a, b) => a - b), c = [0, 0, 0]
      c[u] = p; c[w] = q
      for (let i = 0; i + 1 < h.length; i += 2) for (let z = Math.max(0, Math.ceil(h[i])); z <= Math.min(n[ax] - 1, h[i + 1]); z++) { c[ax] = z; vote[at(...c)]++ }
    }
  }
  const solid = new Uint8Array(size)
  for (let i = 0; i < size; i++) solid[i] = vote[i] > 1 ? 1 : 0
  // thin cloth: every surface sample counts as solid too
  for (let t = 0; t < F.length; t += 3) for (const [a, b, c] of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [.34, .33, .33], [.5, .5, 0], [0, .5, .5], [.5, 0, .5]]) solid[at(...[0, 1, 2].map((k) => Math.floor((P[F[t] * 3 + k] * a + P[F[t + 1] * 3 + k] * b + P[F[t + 2] * 3 + k] * c - o[k]) / CELL)))] = 1
  const id = new Int32Array(size).fill(-1), cells = []
  for (let i = 0; i < size; i++) if (solid[i]) { id[i] = cells.length; cells.push(i) }
  const where = (i) => { const x = i % n[0], y = ((i / n[0]) | 0) % n[1], z = (i / (n[0] * n[1])) | 0; return [o[0] + (x + .5) * CELL, o[1] + (y + .5) * CELL, o[2] + (z + .5) * CELL] }
  return { o, n, id, cells, at, pos: cells.map(where), cell: (p) => p.map((v, k) => Math.floor((v - o[k]) / CELL)) }
}
/** Nearest solid cell to a point. */
function seat(V, p, reach = 5, own) {
  const c = V.cell(p); let best = -1, d = 1e9
  for (let z = -reach; z <= reach; z++) for (let y = -reach; y <= reach; y++) for (let x = -reach; x <= reach; x++) {
    const q = [c[0] + x, c[1] + y, c[2] + z]
    if (q.some((v, k) => v < 0 || v >= V.n[k])) continue
    const i = V.id[V.at(...q)]
    if (i >= 0 && !(own && own[i] < 0)) { const e = len(sub(V.pos[i], p)); if (e < d) { d = e; best = i } }
  }
  return best
}
/** Moves a joint to the middle of the limb, inside the slab across the limb. */
function middle(V, p, dir, r = .085, it = 4) {
  dir = unit(dir)
  for (let k = 0; k < it; k++) {
    let s = [0, 0, 0], n = 0
    const start = seat(V, p); if (start < 0) break
    const seen = new Set([start]), todo = [start]
    while (todo.length) { // only the piece of the slab that is connected to the joint
      const i = todo.pop(), q = V.pos[i]; s = add(s, q); n++
      const c = V.cell(q)
      for (const [x, y, z] of near) { const j = V.id[V.at(c[0] + x, c[1] + y, c[2] + z)]; if (j < 0 || seen.has(j)) continue; const e = sub(V.pos[j], p); if (Math.abs(dot(e, dir)) < .02 && len(e) < r) { seen.add(j); todo.push(j) } }
    }
    const m = s.map((v) => v / n), e = sub(m, p); p = add(p, sub(e, dir.map((v) => v * dot(e, dir))), .8)
  }
  return p
}
const near = []
for (let z = -1; z <= 1; z++) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) if (x || y || z) near.push([x, y, z, Math.hypot(x, y, z)])

/** Path length through the body from the closest bone, and which bone that is. */
function nearestBone(V, lines) {
  const N = V.cells.length, dist = new Float32Array(N).fill(1e9), own = new Int16Array(N).fill(-1), heap = []
  const push = (d, i) => { let k = heap.length; heap.push([d, i]); while (k) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break;[heap[p], heap[k]] = [heap[k], heap[p]]; k = p } }
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { let c = 2 * k + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[k][0] <= heap[c][0]) break;[heap[k], heap[c]] = [heap[c], heap[k]]; k = c } } return top }
  lines.forEach(({ line, bias = 0 }, b) => {
    for (let s = 0; s + 1 < line.length; s++) {
      const m = Math.max(1, Math.ceil(len(sub(line[s + 1], line[s])) / (CELL * .5)))
      for (let k = 0; k <= m; k++) { const p = lerp(line[s], line[s + 1], k / m), i = seat(V, p, 4); if (i < 0) continue; const d = len(sub(V.pos[i], p)) + bias; if (d < dist[i]) { dist[i] = d; own[i] = b; push(d, i) } }
    }
  })
  const [nx, ny] = V.n
  while (heap.length) {
    const [d, i] = pop(); if (d > dist[i]) continue
    const c = V.cells[i]
    for (const [x, y, z, l] of near) { const j = V.id[c + (z * ny + y) * nx + x]; if (j === undefined || j < 0) continue; const e = d + l * CELL; if (e < dist[j] - 1e-7) { dist[j] = e; own[j] = own[i]; push(e, j) } }
  }
  return { dist, own }
}
/** Heat equilibrium: every bone warms its own part, the warmth spreads through the flesh. */
function heat(V, lines) {
  const { dist, own } = nearestBone(V, lines), N = V.cells.length, B = lines.length, W = new Float32Array(N * B), nb = new Int32Array(N * 6), [nx, ny] = V.n
  for (let i = 0; i < N; i++) { const c = V.cells[i];[1, -1, nx, -nx, nx * ny, -nx * ny].forEach((d, k) => { nb[i * 6 + k] = V.id[c + d] ?? -1 }); if (own[i] >= 0) W[i * B + own[i]] = 1 }
  for (let sweep = 0; sweep < 160; sweep++) for (let q = 0; q < N; q++) {
    const i = sweep & 1 ? N - 1 - q : q, o = own[i]; if (o < 0) continue
    const H = (lines[o].hold ?? 1) * (CELL / Math.max(dist[i] - (lines[o].bias ?? 0), CELL * .7)) ** 2
    let n = 0; for (let k = 0; k < 6; k++) if (nb[i * 6 + k] >= 0) n++
    for (let b = 0; b < B; b++) { let s = b === o ? H : 0; for (let k = 0; k < 6; k++) { const j = nb[i * 6 + k]; if (j >= 0) s += W[j * B + b] } const old = W[i * B + b]; W[i * B + b] = old + 1.6 * (s / (n + H) - old) }
  }
  return { W, own }
}

// ------------------------------------------------------------------ rig
export function rig(id, mesh, clips) {
  const fit = fits[id], s = fit.scale, base = fit.floor ?? -.5, at = (p) => [(p[0] - (fit.x ?? 0)) * s, (p[1] - base) * s, (p[2] - (fit.z ?? 0)) * s]
  const N = mesh.v.length / 3, P = new Float32Array(N * 3)
  for (let i = 0; i < N; i++) P.set(at([mesh.v[i * 3], mesh.v[i * 3 + 1], mesh.v[i * 3 + 2]]), i * 3)
  const V = volume(P, mesh.f), J = {}, side = [-1, 1]
  // joints of the mesh, metres
  for (const [k, p] of Object.entries(fit.mid)) J[k] = at(p)
  for (const g of side) {
    const L = fit.limbs, q = Object.fromEntries(Object.entries(L).map(([k, p]) => [k, at([(fit.x ?? 0) + g * p[0] + (g < 0 ? fit.skew?.[k]?.[0] ?? 0 : 0), p[1] + (g < 0 ? fit.skew?.[k]?.[1] ?? 0 : 0), p[2] + (g < 0 ? fit.skew?.[k]?.[2] ?? 0 : 0)])]))
    q.elbow = middle(V, q.elbow, sub(q.wrist, q.shoulder)); q.wrist = middle(V, q.wrist, sub(q.wrist, q.elbow)); q.shoulder[2] = lerp(q.shoulder, middle(V, q.shoulder, sub(q.elbow, q.shoulder), .075), .5)[2]
    q.knee = middle(V, q.knee, sub(q.ankle, q.hip), .11); const a = middle(V, add(q.ankle, [0, .03, 0]), sub(q.ankle, q.knee), .08); q.ankle = [a[0], q.ankle[1], a[2]]
    for (const [k, p] of Object.entries(q)) J[k + g] = p
  }
  const names = {}, old = {}
  for (const n of clips.bones) old[n.name] = n
  const R = {}, rest = {}, hinge = {}, I = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], rx = (d) => { const a = d * Math.PI / 180, c = Math.cos(a), q = Math.sin(a); return [[1, 0, 0], [0, c, q], [0, -q, c]] }, inv = (m) => [0, 1, 2].map((c) => [m[0][c], m[1][c], m[2][c]])
  const M = rx(fit.lean ?? 0), Mi = inv(M)
  J.Hips = J.hips; J.Spine = J.spine; J.Chest = J.chest; J.Head = J.neck
  for (const b of ['Hips', 'Spine', 'Chest']) R[b] = M
  R.Head = rx(fit.nod ?? 0)
  rest.Hips = [0, J.Hips[1], 0]; rest.Spine = add(rest.Hips, mul3(Mi, sub(J.Spine, J.Hips))); rest.Chest = add(rest.Spine, mul3(Mi, sub(J.Chest, J.Spine))); rest.Head = add(rest.Chest, mul3(Mi, sub(J.Head, J.Chest)))
  const lines = [], line = (bone, pts, o = {}) => lines.push({ bone, line: pts, ...o })
  for (const g of side) {
    const o = (n) => old[n + g].world
    for (const [u, l, t, a, b, c, tip, bend] of [['Arm', 'Fore', 'Fist', 'shoulder', 'elbow', 'wrist', 'tip', 1], ['Thigh', 'Shin', 'Foot', 'hip', 'knee', 'ankle', 'toe', -1]]) {
      const ru = unit(sub(o(l), o(u))), rl = unit(sub(o(t), o(l))), mu = sub(J[b + g], J[a + g]), ml = sub(J[c + g], J[b + g]), face = fit.face?.[u] ? [fit.face[u][0] * g, fit.face[u][1], fit.face[u][2]] : [0, 0, 1]
      const am = unit(cross(mu, face.map((v) => v * bend))); let ar = unit(cross(ru, [0, 0, bend]))
      if (bend > 0) { const x = cross(ru, rl); if (len(x) > .35) ar = unit(x) }
      hinge[u + g] = ar; J[u + g] = J[a + g]; J[l + g] = J[b + g]; J[t + g] = J[c + g]
      R[u + g] = turn(frame(ru, ar), frame(mu, am)); R[l + g] = turn(frame(rl, ar), frame(ml, am))
      if (bend > 0) { const mh = add(unit(ml), unit(sub(J[tip + g], J[c + g])), .8); R[t + g] = turn(frame(rl, ar), frame(mh, am)) }
      else { const d = sub(J[tip + g], J[c + g]), y = Math.atan2(d[0], d[2]); R[t + g] = [[Math.cos(y), 0, -Math.sin(y)], [0, 1, 0], [Math.sin(y), 0, Math.cos(y)]] }
      const root = bend > 0 ? 'Chest' : 'Hips'
      rest[u + g] = add(rest[root], mul3(Mi, sub(J[a + g], J[root]))); rest[l + g] = add(rest[u + g], ru, len(mu)); rest[t + g] = add(rest[l + g], rl, len(ml))
      line(u + g, bend > 0 ? [lerp(J[a + g], J[b + g], .12), J[b + g]] : [lerp(J[a + g], J[b + g], .1), J[b + g]], { hold: bend > 0 ? 1.3 : 1.2 }); line(l + g, [J[b + g], lerp(J[b + g], J[c + g], bend > 0 ? .94 : .97)], { hold: 1.3 })
      if (bend > 0) line(t + g, [J[c + g], J[tip + g]], { hold: 2.5 }); else line(t + g, [J[c + g], add(J[c + g], [0, -.45 * J[c + g][1], 0]), [J[tip + g][0], .35 * J[c + g][1], J[tip + g][2]]], { hold: 2.5 })
    }
  }
  line('Hips', [lerp(J.hips, J['hip-1'], .72), J.hips, lerp(J.hips, J.hip1, .72)]); lines.at(-1).line.push(J.hips, lerp(J.hips, J.spine, .9))
  line('Spine', [J.spine, lerp(J.spine, J.chest, .95)])
  line('Chest', [J.chest, lerp(J.chest, J.neck, .82)]); for (const g of side) lines.at(-1).line.push(lerp(J.chest, J.neck, .62), lerp(lerp(J.chest, J.neck, .62), J['shoulder' + g], .74), lerp(J.chest, J.neck, .62))
  line('Head', [lerp(J.neck, J.crown, .14), J.crown], { hold: 1.6 })
  for (const [k, c] of Object.entries(fit.cloth ?? {})) { // strips of cloth and hair: bones run along the strip
    J[k] = at(c.at); R[k] = I; rest[k] = add(rest[c.parent] ?? rest.Hips, mul3(inv(R[c.parent]), sub(J[k], J[c.parent]))); R[k] = R[c.parent]
    line(k, [at(c.at), ...(c.to ?? []).map(at)], { hold: 2, bias: c.bias ?? 0 })
  }
  const { W, own } = heat(V, lines)

  // ---------------------------------------------------------------- weights per vertex
  const bones = clips.bones.map((b) => ({ ...b, name: b.name })); for (const n of ['Arm', 'Fore', 'Thigh', 'Shin']) for (const g of side) bones.push({ name: 'Roll' + n + g, parent: n + g })
  for (const [k, c] of Object.entries(fit.cloth ?? {})) if (!old[k]) bones.push({ name: k, parent: c.parent })
  const index = Object.fromEntries(bones.map((b, i) => [b.name, i])), B = lines.length, JO = new Uint16Array(N * 4), WE = new Float32Array(N * 4), acc = new Float64Array(bones.length), hue = new Float32Array(N * 3), full = new Float32Array(N * bones.length)
  for (const b of bones) if (!rest[b.name]) { const p = b.name.startsWith('Roll') ? b.parent : null; if (p) { rest[b.name] = rest[p]; J[b.name] = J[p]; R[b.name] = R[p] } else { const q = b.parent && rest[b.parent] ? b.parent : null; rest[b.name] = q ? add(rest[q], sub(b.world, old[q].world)) : b.world; J[b.name] = rest[b.name]; R[b.name] = I } }
  const tint = (i) => { const h = i * .618034 % 1 * 6; return [0, 2, 4].map((k) => Math.max(.12, Math.min(1, Math.abs(((h + k) % 6) - 3) - 1))) }
  for (let i = 0; i < N; i++) {
    const p = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], g = p.map((v, k) => (v - V.o[k]) / CELL - .5), c = g.map(Math.floor), t = g.map((v, k) => v - c[k]); acc.fill(0); let sum = 0
    for (let k = 0; k < 8; k++) { const j = V.id[V.at(c[0] + (k & 1), c[1] + (k >> 1 & 1), c[2] + (k >> 2))]; if (!(j >= 0) || own[j] < 0) continue; const w = (k & 1 ? t[0] : 1 - t[0]) * (k & 2 ? t[1] : 1 - t[1]) * (k & 4 ? t[2] : 1 - t[2]) + 1e-5; sum += w; for (let b = 0; b < B; b++) acc[index[lines[b].bone]] += w * W[j * B + b] }
    if (!sum) { let j = -1; for (const reach of [8, 18, 40]) if (j < 0) j = seat(V, p, reach, own); if (j >= 0) for (let b = 0; b < B; b++) acc[index[lines[b].bone]] += W[j * B + b]; else acc[index.Hips] = 1 }
    for (const q of side) { // below the arm the skin belongs to the ribs, or a raised arm pulls it out like a sail
      const own = [index['Arm' + q], index['Fore' + q]], trunk = ['Chest', 'Spine', 'Hips', 'Head'].map((n) => index[n]), a = own.reduce((s, b) => s + acc[b], 0), t = trunk.reduce((s, b) => s + acc[b], 0); if (!a || !t) continue
      const A = J['shoulder' + q], u = unit(sub(J['elbow' + q], A)), up = unit(sub([0, 1, 0], u.map((v) => v * u[1]))), d = dot(sub(p, A), up), x = Math.max(0, Math.min(1, (.012 - d) / .05)), pit = (fit.pit ?? .2) * x * x * (3 - 2 * x), share = a / (a + t), now = Math.max(0, (share - pit) / (1 - pit))
      for (const b of own) acc[b] *= now / share; for (const b of trunk) acc[b] *= (1 - now) / (1 - share)
    }
    let all = 0; for (const w of acc) all += w; for (let b = 0; b < acc.length; b++) full[i * acc.length + b] = acc[b] / all
  }
  for (const q of side) { // around the armpit the change from arm to ribs is spread over the skin, not over one row of triangles
    const A = J['shoulder' + q], u = sub(J['elbow' + q], A), up = unit(sub([0, 1, 0], unit(u).map((v) => v * unit(u)[1]))), m = add(add(A, u, .3), up, -.05)
    soften(full, bones.length, P, mesh.f, (p) => { const x = Math.max(0, Math.min(1, (.1 - len(sub(p, m))) / .045)); return x * x * (3 - 2 * x) }, 24)
  }
  for (let i = 0; i < N; i++) {
    const p = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]; acc.set(full.subarray(i * bones.length, (i + 1) * bones.length))
    for (const n of ['Arm', 'Fore', 'Thigh', 'Shin']) for (const q of side) { // twist travels along the limb
      const a = index[n + q], w = acc[a]; if (!w) continue
      const A = J[n + q], Z = J[{ Arm: 'elbow', Fore: 'wrist', Thigh: 'knee', Shin: 'ankle' }[n] + q], d = sub(Z, A), u = Math.max(0, Math.min(1, (dot(sub(p, A), d) / dot(d, d) - .1) / .8)); acc[index['Roll' + n + q]] = w * u; acc[a] = w * (1 - u)
    }
    const order = [...acc.keys()].filter((b) => acc[b] > 0).sort((a, b) => acc[b] - acc[a]).slice(0, 4); let tot = 0; for (const b of order) tot += acc[b]
    let keep = order.filter((b) => acc[b] / tot > .025); if (!keep.length) keep = order.slice(0, 1); tot = keep.reduce((q, b) => q + acc[b], 0)
    keep.forEach((b, k) => { JO[i * 4 + k] = b; WE[i * 4 + k] = acc[b] / tot; const h = tint(b); for (let q = 0; q < 3; q++) hue[i * 3 + q] += h[q] * acc[b] / tot })
  }
  // chains of cloth bones, fixed end first
  const cloth = fit.cloth ?? {}, strips = Object.keys(cloth).filter((k) => !cloth[cloth[k].parent]).map((k) => {
    const chain = [k]; for (;;) { const n = Object.keys(cloth).find((q) => cloth[q].parent === chain.at(-1)); if (!n) break; chain.push(n) }
    const last = cloth[chain.at(-1)], b = inv(R[k]), r = (p) => p.map((x) => +x.toFixed(4))
    return { bones: chain, tip: r(mul3(b, sub(at(last.to.at(-1)), J[chain.at(-1)]))), out: r(mul3(b, unit(cloth[k].out ?? [0, 0, -1]))), firm: cloth[k].firm ?? .1, ...(cloth[k].thigh ? { thigh: cloth[k].thigh } : {}) }
  })
  const reach = (g, a, b, c) => len(sub(rest[b + g], rest[a + g])) + len(sub(rest[c + g], rest[b + g])), was = len(sub(old.Shin1.world, old.Thigh1.world)) + len(sub(old.Foot1.world, old.Shin1.world))
  const sole = (J.ankle1[1] + J['ankle-1'][1]) / 2, leg = (reach(1, 'Thigh', 'Shin', 'Foot') + reach(-1, 'Thigh', 'Shin', 'Foot')) / 2, k = (leg + sole) / (was + clips.sole)
  const extras = { sole, k, lift: -k * (old.Hips.world[1] - old.Thigh1.world[1]) + (rest.Hips[1] - rest.Thigh1[1]), hinge: Object.fromEntries(Object.entries(hinge).map(([n, v]) => [n, v.map((x) => +x.toFixed(4))])), height: J.crown[1], origin: J[bones[0].name].map((x) => +x.toFixed(5)), palm: len(sub(J.tip1, J.wrist1)) * .55, hand: len(sub(J.tip1, J.wrist1)), ...(strips.length ? { strips } : {}) }
  return { P, bones, rest, J, R, JO, WE, hue, extras, V, own, lines }
}

/** Evens out blend weights along the skin where `where` says so. Corners at the same place count as one. */
function soften(full, B, P, F, where, turns) {
  const names = new Map(), one = new Int32Array(P.length / 3), near = new Map()
  for (let i = 0; i < one.length; i++) { const k = [0, 1, 2].map((q) => Math.round(P[i * 3 + q] * 2e4)).join(); if (!names.has(k)) names.set(k, i); one[i] = names.get(k) }
  const k = new Float32Array(one.length); for (let i = 0; i < k.length; i++) k[i] = where([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]])
  for (let t = 0; t < F.length; t += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) { const i = one[F[t + a]], j = one[F[t + b]]; if (i === j) continue; for (const [x, y] of [[i, j], [j, i]]) if (k[x] > 0) { if (!near.has(x)) near.set(x, new Set()); near.get(x).add(y) } }
  for (let n = 0; n < turns; n++) {
    const next = new Map()
    for (const [i, l] of near) { const w = new Float32Array(B); for (const j of l) for (let b = 0; b < B; b++) w[b] += full[j * B + b] / l.size; next.set(i, w) }
    for (const [i, w] of next) for (let b = 0; b < B; b++) full[i * B + b] += (w[b] - full[i * B + b]) * .6 * k[i]
  }
  for (let i = 0; i < one.length; i++) if (one[i] !== i && k[i] > 0) full.copyWithin(i * B, one[i] * B, (one[i] + 1) * B)
}

// ------------------------------------------------------------------ clips and output
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
export async function clipsOf(path, sole) {
  await MeshoptDecoder.ready; io.registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder })
  const doc = await io.read(path), skin = doc.getRoot().listSkins()[0]
  const bones = skin.listJoints().map((j) => ({ name: j.getName(), parent: j.getParentNode()?.getName() ?? null, world: j.getWorldMatrix().slice(12, 15), node: j }))
  const known = new Set(bones.map((b) => b.name)); for (const b of bones) if (!known.has(b.parent)) b.parent = null
  return { doc, bones, sole }
}
const ident = (R, p) => [...R[0], 0, ...R[1], 0, ...R[2], 0, ...p, 1]
const inverse = (R, p) => { const T = [0, 1, 2].map((c) => [R[0][c], R[1][c], R[2][c]]), q = mul3(T, p).map((v) => -v); return ident(T, q) }

export async function write(id, mesh, r, clips, art, path) {
  const { doc } = clips, root = doc.getRoot(), buffer = root.listBuffers()[0], scene = root.listScenes()[0], cloth = fits[id].cloth ?? {}
  for (const m of root.listMeshes()) m.dispose(); for (const m of root.listMaterials()) m.dispose(); for (const m of root.listTextures()) m.dispose()
  const oldSkin = root.listSkins()[0]; for (const n of root.listNodes()) if (n.getSkin()) n.dispose(); oldSkin.dispose()
  const nodes = Object.fromEntries(clips.bones.map((b) => [b.name, b.node]))
  for (const b of r.bones) if (!nodes[b.name]) { nodes[b.name] = doc.createNode(b.name); nodes[b.parent].addChild(nodes[b.name]) }
  for (const b of r.bones) nodes[b.name].setTranslation(b.parent ? sub(r.rest[b.name], r.rest[b.parent]) : r.rest[b.name]).setRotation([0, 0, 0, 1])
  for (const a of root.listAnimations()) for (const c of a.listChannels()) {
    const n = c.getTargetNode().getName()
    if (cloth[n] || !r.R[n] || /Ribbon|Tip|Ends|Plume|Sash|Stream|Knot|Tie/.test(n)) { c.dispose(); continue }
    if (c.getTargetPath() === 'translation') { const o = c.getSampler().getOutput(), v = Float32Array.from(o.getArray()), sc = o.getNormalized() ? 1 / 32767 : 1; for (let i = 0; i < v.length; i += 3) { v[i] *= r.extras.k * sc; v[i + 1] = v[i + 1] * sc * r.extras.k + r.extras.lift; v[i + 2] *= r.extras.k * sc } c.getSampler().setOutput(doc.createAccessor().setType('VEC3').setArray(v).setBuffer(buffer)) }
  }
  const skin = doc.createSkin('skin'), ibm = new Float32Array(r.bones.length * 16)
  r.bones.forEach((b, i) => { skin.addJoint(nodes[b.name]); ibm.set(inverse(r.R[b.name], r.J[b.name]), i * 16) })
  skin.setInverseBindMatrices(doc.createAccessor().setType('MAT4').setArray(ibm).setBuffer(buffer))
  const acc = (type, a, norm) => doc.createAccessor().setType(type).setArray(a).setNormalized(!!norm).setBuffer(buffer), W8 = new Uint8Array(r.WE.length)
  for (let i = 0; i < W8.length; i += 4) { let s = 0; for (let k = 1; k < 4; k++) s += W8[i + k] = Math.round(r.WE[i + k] * 255); W8[i] = 255 - s }
  const uv = Float32Array.from(mesh.uv)
  const prim = doc.createPrimitive().setIndices(acc('SCALAR', Uint32Array.from(mesh.f))).setAttribute('POSITION', acc('VEC3', r.P)).setAttribute('NORMAL', acc('VEC3', Float32Array.from(mesh.n))).setAttribute('TEXCOORD_0', acc('VEC2', uv)).setAttribute('JOINTS_0', acc('VEC4', Uint8Array.from(r.JO))).setAttribute('WEIGHTS_0', acc('VEC4', W8, true))
  const mat = doc.createMaterial(id).setRoughnessFactor(1).setMetallicFactor(fits[id].metal ?? 1)
  if (art) { doc.createExtension(EXTTextureAVIF).setRequired(true); const tex = (n) => doc.createTexture(n).setImage(art[n]).setMimeType('image/avif'); const orm = tex('orm'); if (art.glow) mat.setEmissiveTexture(tex('glow')).setEmissiveFactor([1, 1, 1]); mat.setBaseColorTexture(tex('albedo')).setNormalTexture(tex('normal')).setMetallicRoughnessTexture(orm).setOcclusionTexture(orm) }
  prim.setMaterial(mat)
  scene.addChild(doc.createNode('body').setMesh(doc.createMesh('body').addPrimitive(prim)).setSkin(skin)); scene.setExtras(r.extras)
  await MeshoptEncoder.ready
  await doc.transform(prune({ keepLeaves: true, keepAttributes: true }), dedup(), meshopt({ encoder: MeshoptEncoder, level: 'high', quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 13 }))
  await io.write(path, doc)
}

export async function pictures(dir, id, size = [2048, 1024, 1024], q = [58, 52, 48]) {
  const find = (k) => ['png', 'webp'].map((e) => `${dir}/${id}_${k}.${e}`).find(existsSync), out = {}
  const best = { albedo: ['lit', 'photo', 'albedo'], normal: ['normal2', 'normal'], orm: ['orm2', 'orm'] }
  for (const [i, k] of ['albedo', 'normal', 'orm'].entries()) { const f = best[k].map(find).find(Boolean); if (f) out[k] = await sharp(f).removeAlpha().resize(size[i], size[i], { kernel: 'mitchell' }).avif({ quality: q[i], effort: 6, chromaSubsampling: k === 'orm' ? '4:4:4' : k === 'normal' ? '4:4:4' : '4:2:0' }).toBuffer() }
  const shine = find('glow'); if (shine) out.glow = await sharp(shine).removeAlpha().avif({ quality: 46, effort: 6 }).toBuffer()
  return out.albedo ? out : null
}

// soles of the old models, needed to carry their hip height over to the new legs
export const SOLE = { ember: .12, nova: .1, tide: .117, basalt: .13, kite: .1, rime: .1, brass: .12, pollen: .082, dusk: .1, veil: .1, flare: .12, slate: .1 }
if (process.argv[1]?.endsWith('rig.mjs')) {
  const [src, clipDir, out, only] = process.argv.slice(2).filter((a, i, l) => !a.startsWith('--') && !l[i - 1]?.startsWith('--')), look = process.argv.includes('--look') ? process.argv[process.argv.indexOf('--look') + 1] : null
  mkdirSync(out, { recursive: true })
  for (const id of only ? only.split(',') : Object.keys(fits)) {
    const file = [`${src}/${id}.npz`, `${src}/${id}_42.npz`, `${src}/${id}_42/${id}_42.npz`].find(existsSync); if (!file) { console.log(id, 'no mesh'); continue }
    const t = Date.now(), mesh = npz(file), dir = file.replace(/[^/\\]+$/, ''), name = file.match(/([^/\\]+)\.npz$/)[1]
    if (fits[id].hat) await hat(mesh, fits[id].hat, ['webp', 'png'].map((e) => `${dir}${name}_photo.${e}`).find(existsSync))
    const clips = await clipsOf(`${clipDir}/${id}.glb`, SOLE[id]), r = rig(id, mesh, clips)
    console.log(id, r.V.cells.length, 'cells', r.bones.length, 'bones', 'sole', r.extras.sole.toFixed(3), 'k', r.extras.k.toFixed(3), 'lift', r.extras.lift.toFixed(3), 'height', r.extras.height.toFixed(2), Date.now() - t, 'ms')
    if (look) {
      mkdirSync(look, { recursive: true }); const m = { v: r.P, f: mesh.f, n: mesh.n }, marks = Object.values(r.J).map((p) => ({ p, c: [1, 1, 0] })), H = r.extras.height + .15, target = [0, H / 2 - .05, 0], colour = (i) => [r.hue[i * 3], r.hue[i * 3 + 1], r.hue[i * 3 + 2]]
      const rows = [[0, 90, 180].map((yaw) => draw(m, { yaw, target, height: H, colour, w: 640, h: 860 }))]
      // joints over a faint body
      rows.push([0, 90].map((yaw) => { const a = draw(m, { yaw, target, height: H, w: 640, h: 860 }), b = draw({ v: r.P, f: [], n: mesh.n }, { yaw, target, height: H, w: 640, h: 860, marks }); for (let i = 0; i < a.img.length; i += 3) if (b.img[i] > .9 && b.img[i + 2] < .1) a.img.set([1, .9, 0], i); return a }))
      await sheet(rows, `${look}/${id}_rig.jpg`)
    }
    await write(id, mesh, r, clips, await pictures(dir, name), `${out}/${id}.glb`)
    const { statSync } = await import('node:fs'); console.log(id, (statSync(`${out}/${id}.glb`).size / 1024).toFixed(0), 'KB', Date.now() - t, 'ms')
  }
}
