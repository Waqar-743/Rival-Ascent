// Cuts fighting moves out of motion recordings and stores them once for every body in the game.
//   node colab/motion/bake.mjs [cache dir] [--only a,b]     writes src/fighters/moves/moves.bin and moves.json
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { Quaternion, Vector3 } from 'three'
import { fetchSource, read } from './source.mjs'
import { keyed } from './keyed.mjs'
import { MOVES, PARTS } from './moves.mjs'

const RATE = 48, TRACKS = 14, UP = new Vector3(0, 1, 0)
const flip = (q) => new Quaternion(q.x, -q.y, -q.z, q.w), mirror = (v) => new Vector3(-v.x, v.y, v.z)
/** Monotone cubic through [u, frame] keys, so time never runs backwards. */
export function warp(keys) {
  const n = keys.length, h = [], d = [], m = []
  for (let i = 0; i + 1 < n; i++) { h[i] = keys[i + 1][0] - keys[i][0]; d[i] = (keys[i + 1][1] - keys[i][1]) / h[i] }
  for (let i = 0; i < n; i++) m[i] = i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (3 * (h[i - 1] + h[i])) / ((2 * h[i] + h[i - 1]) / d[i - 1] + (h[i] + 2 * h[i - 1]) / d[i])
  return (u) => { let i = 0; while (i < n - 2 && u > keys[i + 1][0]) i++; const t = Math.min(1, Math.max(0, (u - keys[i][0]) / h[i])), a = t * t * (3 - 2 * t), b = t * (1 - t) * (1 - t), c = t * t * (t - 1); return keys[i][1] * (1 - a) + keys[i + 1][1] * a + h[i] * (b * m[i] + c * m[i + 1]) }
}
function between(a, b, t) {
  const q = (x, y) => x.clone().slerp(y, t), p = (x, y) => x.clone().lerp(y, t)
  return { mid: p(a.mid, b.mid), hips: q(a.hips, b.hips), chest: q(a.chest, b.chest), head: q(a.head, b.head), sides: a.sides.map((s, i) => { const o = b.sides[i], r = { foot: q(s.foot, o.foot), leg: s.leg.map((x, k) => q(x, o.leg[k])), arm: s.arm.map((x, k) => q(x, o.arm[k])) }; for (const k of ['ankle', 'toe', 'wrist', 'elbow', 'knee', 'shoulder']) r[k] = p(s[k], o[k]); return r }) }
}
/** Pose at a broken frame number, softened over a few hundredths of a second. */
function soft(src, f, seconds) {
  const at = (x) => { x = Math.min(src.n - 1.001, Math.max(1, x)); const i = Math.floor(x); return between(src.pose(i), src.pose(i + 1), x - i) }, w = seconds * src.rate
  if (w < .5) return at(f)
  return between(between(at(f - w), at(f + w), .5), at(f), .5)
}
const swap = (p) => ({ mid: mirror(p.mid), hips: flip(p.hips), chest: flip(p.chest), head: flip(p.head), sides: [p.sides[1], p.sides[0]].map((s) => ({ ...s, foot: flip(s.foot), leg: s.leg.map(flip), arm: s.arm.map(flip), ankle: mirror(s.ankle), toe: mirror(s.toe), wrist: mirror(s.wrist), elbow: mirror(s.elbow), knee: mirror(s.knee), shoulder: mirror(s.shoulder) })) })

const curve = (list) => { const keys = list.filter((k, i) => !i || k[0] > list[i - 1][0]), w = warp(keys); return (u) => (u <= keys[0][0] ? keys[0][1] : u >= keys.at(-1)[0] ? keys.at(-1)[1] : w(u)) }
const other = { left: 'right', right: 'left' }, axisX = new Vector3(1, 0, 0), RAD = Math.PI / 180
/** Bends a joint to at least `deg`. sign tells which way it folds. */
function fold(q, sign, deg, k) { const now = 2 * Math.atan2(q.x * sign, q.w); let a = now > Math.PI ? now - 2 * Math.PI : now; const want = Math.max(a, deg * RAD); return q.slerp(new Quaternion().setFromAxisAngle(axisX, sign * want), k) }

export function cut(src, m) {
  // from, hit, to = frames; time = seconds in the game; at = moment of contact (0..1); limb as named on the recorded body
  // snap: search this many frames around hit for the furthest reach. keys / after: more [u, frame] points. mirror: swap left and right
  // wind: [degrees, u] extra turn at the start, for moves that begin with the back to the rival. turn: correction of the direction
  // bend: [['left leg' | 'right arm', degrees, [[u, 0..1] ...]] ...] folds elbows and knees. raise: same for the thigh. lift: [[u, height] ...] jump
  // air: true for attacks from a jump, where the game moves the body
  const left = m.limb.startsWith('left') !== !!m.mirror, side = left ? 0 : 1, part = m.part ?? { foot: 'toe', knee: 'knee', elbow: 'elbow', hand: 'wrist' }[m.limb.split(' ')[1]]
  const mine = (name) => (m.mirror ? other[name.split(' ')[0]] : name.split(' ')[0]) === 'left' ? 0 : 1, raw = m.limb.startsWith('left') ? 0 : 1
  if (m.snap) { let best = -1; const at = m.hit; for (let f = Math.max(1, at - m.snap); f <= Math.min(src.n - 2, at + m.snap); f++) { const p = src.pose(f), t = p.sides[raw][part], d = Math.hypot(t.x - p.mid.x, t.z - p.mid.z); if (d > best) { best = d; m = { ...m, hit: f } } } }
  const n = Math.max(8, Math.round(m.time * RATE) + 1), w = warp([[0, m.from], ...(m.keys ?? []), [m.at, m.hit], ...(m.after ?? []), [1, m.to]].sort((a, b) => a[0] - b[0]))
  let poses = Array.from({ length: n }, (_, i) => soft(src, w(i / (n - 1)), m.soft ?? .008)), hit = soft(src, m.hit, .004)
  if (m.mirror) { poses = poses.map(swap); hit = swap(hit) }
  const start = poses[0].mid.clone(), tip = hit.sides[side][part].clone(), way = m.face === 'hips' ? new Vector3(0, 0, 1).applyQuaternion(poses[0].hips) : tip.clone().sub(m.face === 'body' ? hit.mid : start)
  const yaw = Math.atan2(way.x, way.z) - (m.turn ?? 0) * RAD, wind = m.wind ? curve([[0, m.wind[0]], [m.wind[1], 0]]) : null, lift = m.lift ? curve(m.lift) : null
  const place = (p) => p.clone().sub(new Vector3(start.x, 0, start.z)).applyQuaternion(new Quaternion().setFromAxisAngle(UP, -yaw))
  const bend = (m.bend ?? []).map(([a, d, k]) => [mine(a), a.endsWith('leg'), d, curve(k)]), raise = (m.raise ?? []).map(([a, d, k]) => [mine(a), d, curve(k)])
  const frames = poses.map((p, i) => {
    const u = i / (n - 1), back = new Quaternion().setFromAxisAngle(UP, -yaw + (wind ? wind(u) * RAD * (m.mirror ? -1 : 1) : 0))
    const hips = back.clone().multiply(p.hips), chest = back.clone().multiply(p.chest), head = back.clone().multiply(p.head), rel = hips.clone().invert().multiply(chest), spine = new Quaternion().slerp(rel, .5), q = [hips, spine, spine.clone().invert().multiply(rel), chest.clone().invert().multiply(head)]
    p.sides.forEach((s, j) => {
      const [au, al] = s.arm.map((x) => back.clone().multiply(x)), [lu, ll] = s.leg.map((x) => back.clone().multiply(x)), foot = back.clone().multiply(s.foot)
      const parts = [chest.clone().invert().multiply(au), au.clone().invert().multiply(al), hips.clone().invert().multiply(lu), lu.clone().invert().multiply(ll), ll.clone().invert().multiply(foot)]
      for (const [k, d, c] of raise) if (k === j) parts[2].slerp(new Quaternion().setFromAxisAngle(axisX, -d * RAD), c(u))
      for (const [k, leg, d, c] of bend) if (k === j) { if (leg) { fold(parts[3], 1, d, c(u)); parts[4].slerp(new Quaternion().setFromAxisAngle(axisX, .5), c(u)) } else fold(parts[1], -1, d, c(u)) }
      q.push(...parts)
    })
    const mid = place(p.mid).divideScalar(src.leg + src.sole); mid.y += lift ? lift(u) : 0; if (m.air) mid.y = m.air === true ? .95 : m.air; return { q, mid }
  })
  const scale = 1 / (src.leg + src.sole), end = frames.at(-1).mid, at = place(hit.mid).multiplyScalar(scale), reach = place(tip).multiplyScalar(scale)
  const socket = m.socket ?? (part === 'toe' || part === 'knee' ? 'foot' : 'fist') + (left ? 'R' : 'L')   // the game names sides as seen from the front
  // step / end: ground covered until the blow and until the end. far: distance of the blow from the point reached by then
  const step = end.z * at.z < 0 ? 0 : Math.sign(end.z) * Math.min(Math.abs(end.z), Math.abs(at.z)), num = (v) => +v.toFixed(3)
  return { frames, info: { frames: n, time: m.time, hit: m.at, limb: socket, ...(['knee', 'elbow', 'shoulder'].includes(part) ? { joint: true } : {}), step: num(step), end: num(end.z), side: num(end.x), far: num(reach.z - step), height: num(reach.y + (lift ? lift(m.at) : 0)) }, was: { hit: m.hit, side: +end.x.toFixed(2), off: +reach.x.toFixed(2) } }
}
/** Several cuts in a row. parts: [name, from u, to u, seconds] */
export function join(m, get) {
  const parts = m.chain.map(([name, a, b, time]) => ({ ...get(name), name, a, b, time })), total = parts.reduce((s, p) => s + p.time, 0), n = Math.round(total * RATE) + 1, melt = .075; let t0 = 0
  for (const p of parts) { p.start = t0; t0 += p.time }
  // a pose without the ground that is covered: the game moves the body
  const at = (p, t) => {
    const u = Math.min(1, Math.max(0, p.a + (t / p.time) * (p.b - p.a))), f = u * (p.frames.length - 1), i = Math.min(p.frames.length - 2, Math.floor(f)), [x, y] = [p.frames[i], p.frames[i + 1]], k = f - i, { hit, step, end, side } = p.info
    const e = Math.min(1, Math.max(0, (u - hit) / (1 - hit))), ground = u < hit ? step * (1 - Math.cos(Math.PI * u / hit)) / 2 : step + (end - step) * e * e * (3 - 2 * e), mid = x.mid.clone().lerp(y.mid, k); mid.z -= ground; mid.x -= side * u
    return { q: x.q.map((r, j) => r.clone().slerp(y.q[j], k)), mid }
  }
  const frames = Array.from({ length: n }, (_, i) => {
    const t = Math.min(total - 1e-6, i / RATE), j = parts.findLastIndex((p) => t >= p.start), p = parts[j], now = at(p, t - p.start), old = parts[j - 1]
    if (!old || t - p.start >= melt) return now
    let k = (t - p.start) / melt; k = k * k * (3 - 2 * k); const was = at(old, t - old.start); return { q: was.q.map((r, x) => r.slerp(now.q[x], k)), mid: was.mid.lerp(now.mid, k) }
  })
  const blows = parts.map((p) => ({ hit: +((p.start + (p.info.hit - p.a) / (p.b - p.a) * p.time) / total).toFixed(3), limb: p.info.limb, ...(p.info.joint ? { joint: true } : {}), far: p.info.far, height: p.info.height, skip: m.skip?.includes(p.name) })).filter((b) => !b.skip).map(({ skip, ...b }) => b), last = blows.pop()
  return { frames, info: { frames: n, time: +total.toFixed(3), hit: last.hit, limb: last.limb, ...(last.joint ? { joint: true } : {}), step: 0, end: 0, side: 0, far: last.far, height: last.height, ...(blows.length ? { beats: blows } : {}) }, was: {} }
}
function pack(clips) {
  const total = clips.reduce((s, c) => s + c.frames.length, 0), out = new Int16Array(total * (3 + TRACKS * 3)); let o = 0
  for (const { frames } of clips) for (const { q, mid } of frames) {
    for (const v of [mid.x, mid.y, mid.z]) out[o++] = Math.round(Math.max(-3.9, Math.min(3.9, v)) * 8192)
    for (const r of q) { const c = [r.x, r.y, r.z, r.w]; if (!c.every(Number.isFinite)) throw Error('broken joint'); let k = 0; for (let i = 1; i < 4; i++) if (Math.abs(c[i]) > Math.abs(c[k])) k = i; const s = Math.sign(c[k]) || 1, rest = c.filter((_, i) => i !== k).map((v) => Math.round(v * s * Math.SQRT2 * 8191) * 2)   // the two low bits tell which part was left out
      rest[0] |= k & 1; rest[1] |= k >> 1; for (const v of rest) out[o++] = v }
  }
  return out
}
if (process.argv[1]?.endsWith('bake.mjs')) {
  const dir = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : (process.env.RA ?? '/content/ra') + '/motion', only = process.argv.includes('--only') ? process.argv.at(-1).split(',') : null, open = {}, clips = [], index = {}
  for (const [name, m] of Object.entries(MOVES)) {
    if (only && !only.includes(name)) continue
    const load = async (x) => (open[x.src] ??= x.src.startsWith('keyed:') ? keyed(x.src.slice(6)) : read(await fetchSource(x.src, dir)))
    for (const [part] of m.chain ?? []) await load(MOVES[part] ?? PARTS[part])
    const c = m.chain ? join(m, (part) => { const x = MOVES[part] ?? PARTS[part]; return cut(open[x.src], x) }) : cut(await load(m), m); let at = clips.reduce((s, x) => s + x.frames.length, 0); index[name] = { at, ...c.info }; clips.push(c)
    console.log(name.padEnd(18), (m.src ?? 'chain').padEnd(18), JSON.stringify(c.info), JSON.stringify(c.was))
  }
  const out = new URL('../../src/fighters/moves/', import.meta.url); mkdirSync(out, { recursive: true })
  const bin = pack(clips); writeFileSync(new URL('moves.bin', out), Buffer.from(bin.buffer)); writeFileSync(new URL('moves.json', out), '{\n' + Object.entries(index).map(([k, v]) => `  "${k}": ${JSON.stringify(v)}`).join(',\n') + '\n}\n')
  console.log(clips.length, 'moves', (bin.byteLength / 1024).toFixed(0), 'KB')
}
