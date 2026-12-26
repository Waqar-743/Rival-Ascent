// Reads motion recordings into one shared form. Sources, all free to use in a game (see src/fighters/CREDITS.md):
//   B0391-S04-E02-T01          Kyokushin karate, Szczesna et al. 2021 (CC0)
//   ID014_ZEN_T4              Karate Stances Dataset, University of Porto (CC0)
//   135_07                     Carnegie Mellon University motion capture database
//   G15_RoundhouseBodyRight    Open Motion Project, ACCAD, The Ohio State University (CC BY 3.0)
// a pose = middle of the hips (leg lengths), world turns of hips, chest, head and feet, and the world frames of the limbs.
// Y is up. A body at rest looks along +Z with its left side on +X. Arms and legs hang straight down.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { Matrix4, Quaternion, Vector3 } from 'three'

const V = (a) => new Vector3(...a), m4 = new Matrix4()
/** Turn whose first axis is a and whose second axis lies towards b. */
export function facing(a, b) { a = a.clone().normalize(); const z = a.clone().cross(b).normalize(); return new Quaternion().setFromRotationMatrix(m4.makeBasis(a, z.clone().cross(a), z)) }
const DOWN = new Vector3(0, -1, 0), legRest = facing(DOWN, new Vector3(1, 0, 0)).invert(), armRest = facing(DOWN, new Vector3(-1, 0, 0)).invert()
/** World turns of the two halves of a limb. hinge = axis of the elbow or knee in the world, used while the limb is straight. */
export function limb(a, b, c, hinge, arm) {
  const u = b.clone().sub(a).normalize(), l = c.clone().sub(b).normalize(), fold = u.clone().cross(l), s = fold.length(), k = Math.min(1, Math.max(0, (s - .12) / .3))
  const n = hinge.clone(); if (s > 1e-4) { fold.divideScalar(s); if (fold.dot(n) > -.3 || s > .5) n.lerp(fold, k) }
  const rest = arm ? armRest : legRest
  return [facing(u, n).multiply(rest), facing(l, n).multiply(rest)]
}

// ------------------------------------------------------------------ files
const CMU = 'https://raw.githubusercontent.com/una-dinosauria/cmu-mocap/master/data/', KARATE = 'https://api.figshare.com/v2/articles/12315629', OSU = 'https://accad.osu.edu/sites/accad.osu.edu/files/Male2_bvh.zip'
const archives = new Map()
async function range(url, a, b) { for (let k = 0; ; k++) try { const r = await fetch(url, { headers: { range: `bytes=${a}-${b}` } }); if (r.status !== 206) throw Error('status ' + r.status); return Buffer.from(await r.arrayBuffer()) } catch (e) { if (k > 3) throw e } }
function entries(d) { // the table of contents of a zip file
  const all = []
  for (let p = 0; p + 46 <= d.length && d.readUInt32LE(p) === 0x02014b50;) {
    let c = d.readUInt32LE(p + 20), u = d.readUInt32LE(p + 24), o = d.readUInt32LE(p + 42); const ln = d.readUInt16LE(p + 28), le = d.readUInt16LE(p + 30), lc = d.readUInt16LE(p + 32), e = p + 46 + ln + le
    for (let q = p + 46 + ln; q < e;) { const id = d.readUInt16LE(q), s = d.readUInt16LE(q + 2); if (id === 1) { let z = q + 4; if (u === 0xffffffff) { u = Number(d.readBigUInt64LE(z)); z += 8 } if (c === 0xffffffff) { c = Number(d.readBigUInt64LE(z)); z += 8 } if (o === 0xffffffff) o = Number(d.readBigUInt64LE(z)) } q += 4 + s }
    all.push({ name: d.toString('utf8', p + 46, p + 46 + ln), m: d.readUInt16LE(p + 10), c, u, o }); p = e + lc
  }
  return all
}
const unzipped = (b, f) => { const s = f.o + 30 + b.readUInt16LE(f.o + 26) + b.readUInt16LE(f.o + 28), d = b.subarray(s, s + f.c); return f.m ? inflateRawSync(d) : d }
async function listing(dir, porto = false) { // the karate archive has 10 GB; only the wanted recordings are read from it
  if (archives.has(porto)) return archives.get(porto)
  const f = (await (await fetch(porto ? 'https://api.figshare.com/v2/articles/32288943' : KARATE)).json()).files.find(x => !porto || x.name === 'KDS_kinematic_timeseries.zip')
  const keep = dir + (porto ? '/porto.json' : '/karate.json'), zip = { url: f.download_url }
  archives.set(porto, zip)
  if (existsSync(keep)) { zip.all = JSON.parse(readFileSync(keep, 'utf8')); return zip }
  const tail = await range(f.download_url, f.size - 70000, f.size - 1), i = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6])), j = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 6, 6]))
  let n = tail.readUInt32LE(i + 12), off = tail.readUInt32LE(i + 16); if (j >= 0) { n = Number(tail.readBigUInt64LE(j + 40)); off = Number(tail.readBigUInt64LE(j + 48)) }
  zip.all = entries(await range(f.download_url, off, off + n - 1))
  writeFileSync(keep, JSON.stringify(zip.all)); return zip
}
/** name is '135_07' (Carnegie Mellon) or 'B0391-S04-E02-T01' (karate). Downloads it once. */
export async function fetchSource(name, dir) {
  mkdirSync(dir, { recursive: true })
  const porto = name.startsWith('ID')
  if (porto || name.startsWith('B')) {
    const ext = porto ? '_kinematics.csv' : '.c3d'
    const path = `${dir}/${name}${ext}`; if (existsSync(path)) return path
    const { url, all } = await listing(dir, porto), f = all.find((x) => x.name.endsWith(name + ext)); if (!f) throw Error('no recording ' + name)
    const h = await range(url, f.o, f.o + 29), s = f.o + 30 + h.readUInt16LE(26) + h.readUInt16LE(28), b = await range(url, s, s + f.c - 1); writeFileSync(path, f.m ? inflateRawSync(b) : b); return path
  }
  const path = `${dir}/${name}.bvh`; if (existsSync(path)) return path
  if (/^[A-Z]/.test(name)) { // one small archive with every move
    const b = Buffer.from(await (await fetch(OSU)).arrayBuffer()), i = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]))
    for (const f of entries(b.subarray(b.readUInt32LE(i + 16), i))) if (f.name.endsWith('.bvh')) writeFileSync(`${dir}/${f.name.replace(/^.*Male2_/, '')}`, unzipped(b, f))
    if (!existsSync(path)) throw Error('no recording ' + name); return path
  }
  const r = await fetch(`${CMU}${name.split('_')[0].padStart(3, '0')}/${name}.bvh`); if (!r.ok) throw Error(name + ' ' + r.status); writeFileSync(path, Buffer.from(await r.arrayBuffer())); return path
}

// ------------------------------------------------------------------ C3D with Vicon Plug-in Gait segments
function readC3D(path) {
  const b = readFileSync(path), pb = (b[0] - 1) * 512, data = (b.readUInt16LE(16) - 1) * 512, stride = (b.readUInt16LE(2) * 4 + b.readUInt16LE(4)) * 4, rate = b.readFloatLE(20), P = {}, G = {}
  for (let p = pb + 4; ;) {
    const nl = Math.abs(b.readInt8(p)), id = b.readInt8(p + 1); if (!nl || !id) break
    const name = b.toString('latin1', p + 2, p + 2 + nl), q = p + 2 + nl, next = b.readInt16LE(q)
    if (id < 0) G[-id] = name; else if (b.readInt8(q + 2) === -1) { const nd = b[q + 3], dim = [...b.subarray(q + 4, q + 4 + nd)], r = q + 4 + nd;(P[id] ??= {})[name] = Array.from({ length: dim.slice(1).reduce((s, v) => s * v, 1) }, (_, i) => b.toString('latin1', r + i * dim[0], r + (i + 1) * dim[0]).trim()) }
    if (!next) break; p = q + next
  }
  const pt = P[Object.keys(G).find((k) => G[k] === 'POINT')], at = {};[...pt.LABELS, ...(pt.LABELS2 ?? [])].forEach((n, i) => { at[n.split(':').pop()] ??= i })
  const get = (f, n) => { const o = data + f * stride + at[n] * 16; return new Vector3(b.readFloatLE(o), b.readFloatLE(o + 8), -b.readFloatLE(o + 4)).divideScalar(1000) } // Z up, millimetres
  const seg = (f, s) => { const o = get(f, s + 'O'), y = get(f, s + 'P').sub(o), x = get(f, s + 'L').sub(o), z = get(f, s + 'A').sub(o); return { o, x: x.normalize(), y: y.normalize(), z: z.normalize() } }
  const quat = (s) => new Quaternion().setFromRotationMatrix(m4.makeBasis(s.x, s.y, s.z))
  const upright = (n) => { const a = quat(seg(0, n)), z = new Vector3(0, 0, 1).applyQuaternion(a), yaw = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.atan2(z.x, z.z)); return yaw.invert().multiply(a).invert() }
  const level = Object.fromEntries(['PEL', 'TRX', 'HED'].map((n) => [n, upright(n)]))
  let leg = 0; for (const s of 'LR') leg += (get(0, s + 'FEP').distanceTo(get(0, s + 'FEO')) + get(0, s + 'FEO').distanceTo(get(0, s + 'TIO'))) / 2
  const pose = (f) => {
    const sides = ['L', 'R'].map((s) => {
      const hip = get(f, s + 'FEP'), knee = get(f, s + 'FEO'), ankle = get(f, s + 'TIO'), fe = seg(f, s + 'FE'), hu = seg(f, s + 'HU'), foot = seg(f, s + 'FO'), z = get(f, s + 'TOE').sub(get(f, s + 'HEE')).normalize(), y = z.clone().cross(foot.x).normalize()
      const shoulder = get(f, s + 'CLO'), elbow = get(f, s + 'HUO'), wrist = get(f, s + 'RAO')
      return { leg: limb(hip, knee, ankle, fe.x), arm: limb(shoulder, elbow, wrist, hu.x.clone().negate(), true), foot: new Quaternion().setFromRotationMatrix(m4.makeBasis(y.clone().cross(z), y, z)), hip, knee, ankle, toe: get(f, s + 'TOE'), shoulder, elbow, wrist }
    })
    return { mid: sides[0].hip.clone().add(sides[1].hip).divideScalar(2), hips: quat(seg(f, 'PEL')).multiply(level.PEL), chest: quat(seg(f, 'TRX')).multiply(level.TRX), head: quat(seg(f, 'HED')).multiply(level.HED), sides }
  }
  return { n: Math.floor((b.length - data) / stride), rate, leg, pose, sole: .07 }
}

// ------------------------------------------------------------------ BVH. Rest pose: a T-pose in the first frame, or the recording of the same person standing still
let still
const readStill = (dir) => readBVH(dir + '/A1_Stand.bvh', true)
function readBVH(path, stand) {
  const txt = readFileSync(path, 'latin1'), cut = txt.indexOf('MOTION'), tok = txt.slice(0, cut).split(/\s+/), J = [], st = []; let ch = 0
  for (let i = 0; i < tok.length; i++) {
    const t = tok[i]
    if (t === 'ROOT' || t === 'JOINT') J.push({ name: tok[++i], parent: st.at(-1) ?? -1, chan: [], at: 0 }); else if (t === 'End') { J.push({ name: '', parent: st.at(-1), chan: [], at: 0 }); i++ }
    else if (t === '{') st.push(J.length - 1); else if (t === '}') st.pop(); else if (t === 'OFFSET') J.at(-1).off = [+tok[++i], +tok[++i], +tok[++i]]
    else if (t === 'CHANNELS') { const n = +tok[++i], j = J.at(-1); j.at = ch; for (let k = 0; k < n; k++) j.chan.push(tok[++i]); ch += n }
  }
  const lines = txt.slice(cut).split(/\r?\n/), rate = Math.round(1 / +lines[2].split(/\s+/).at(-1)), F = lines.slice(3).filter((l) => l.trim()).map((l) => Float64Array.from(l.trim().split(/\s+/), Number)), ix = Object.fromEntries(J.map((j, i) => [j.name, i]))
  const axis = { X: new Vector3(1, 0, 0), Y: new Vector3(0, 1, 0), Z: new Vector3(0, 0, 1) }, q = new Quaternion()
  const world = (f) => { const R = [], P = [], v = F[f]; J.forEach((j, i) => { const r = new Quaternion(), p = V(j.off); j.chan.forEach((c, k) => { const x = v[j.at + k]; if (c.endsWith('position')) { if (j.parent < 0) p[c[0].toLowerCase()] = x } else r.multiply(q.setFromAxisAngle(axis[c[0]], x * Math.PI / 180)) }); if (j.parent < 0) { R[i] = r; P[i] = p } else { P[i] = p.applyQuaternion(R[j.parent]).add(P[j.parent]); R[i] = R[j.parent].clone().multiply(r) } }); return { R, P } }
  const T0 = world(0), names = ['Left', 'Right'], tpose = /^\d/.test(path.split(/[\\/]/).pop()), up = new Vector3(0, 1, 0)
  const inv = tpose || stand ? T0.R.map((r) => r.clone().invert()) : (still ??= readStill(dirname(path)))
  if (stand) { const w = world(F.length >> 1), x = w.P[ix.LeftUpLeg].clone().sub(w.P[ix.RightUpLeg]), yaw = new Quaternion().setFromAxisAngle(up, -Math.atan2(-x.z, x.x)); return w.R.map((r) => yaw.clone().multiply(r).invert()) }
  const len = (a, b) => T0.P[ix[a]].distanceTo(T0.P[ix[b]]), leg = names.reduce((s, n) => s + (len(n + 'UpLeg', n + 'Leg') + len(n + 'Leg', n + 'Foot')) / 2, 0), unit = .86 / leg
  // elbow and knee axes in the frame of the upper bone, averaged over every bent frame of the recording
  const hinge = {}
  for (const n of names) for (const [k, a, b, c] of [['leg', 'UpLeg', 'Leg', 'Foot'], ['arm', 'Arm', 'ForeArm', 'Hand']]) hinge[k + n] = new Vector3()
  for (let f = 1; f < F.length; f += Math.max(1, Math.floor(F.length / 400))) { const w = world(f); for (const n of names) for (const [k, a, b, c] of [['leg', 'UpLeg', 'Leg', 'Foot'], ['arm', 'Arm', 'ForeArm', 'Hand']]) { const A = w.P[ix[n + a]], B = w.P[ix[n + b]], C = w.P[ix[n + c]]; hinge[k + n].add(B.clone().sub(A).normalize().cross(C.clone().sub(B).normalize()).applyQuaternion(w.R[ix[n + a]].clone().invert())) } }
  for (const h of Object.values(hinge)) h.normalize()
  let floor = 1e9; for (let f = 1; f < F.length; f += 2) { const w = world(f); for (const n of names) floor = Math.min(floor, w.P[ix[n + 'Foot']].y, w.P[ix[n + 'ToeBase']].y + .055 / unit) }
  const pose = (f) => {
    const { R, P } = world(f), at = (n) => { const p = P[ix[n]].clone(); p.y -= floor; p.multiplyScalar(unit); p.y += .08; return p }, turn = (n) => R[ix[n]].clone().multiply(inv[ix[n]])
    const sides = names.map((n) => {
      const hip = at(n + 'UpLeg'), knee = at(n + 'Leg'), ankle = at(n + 'Foot'), shoulder = at(n + 'Arm'), elbow = at(n + 'ForeArm'), wrist = at(n + 'Hand')
      return { leg: limb(hip, knee, ankle, hinge['leg' + n].clone().applyQuaternion(R[ix[n + 'UpLeg']])), arm: limb(shoulder, elbow, wrist, hinge['arm' + n].clone().applyQuaternion(R[ix[n + 'Arm']]), true), foot: turn(n + 'Foot'), hip, knee, ankle, toe: at(n + 'ToeBase'), shoulder, elbow, wrist }
    })
    return { mid: sides[0].hip.clone().add(sides[1].hip).divideScalar(2), hips: turn('Hips'), chest: turn('Spine1'), head: turn('Head'), sides }
  }
  return { n: F.length, rate, leg: .86, pose, sole: .08 }
}
// Theia3D segment origins are proximal joints. Z is up, the punch runs along +Y or (horse stance) +X.
function readPorto(path) {
  const [header, ...rows] = readFileSync(path, 'utf8').trim().split(/\r?\n/).map(line => line.split(','))
  const horse = path.includes('_KIB_'), columns = new Map(header.map((key, i) => [key, i]))
  const up = V([0, 1, 0]), right = V([1, 0, 0])
  const pose = (i) => {
    const get = (key) => {
      const j = columns.get(key + '_x'), row = rows[i]
      const x = +row[j], y = +row[j + 1], z = +row[j + 2]
      return horse ? V([y, z, x]) : V([-x, z, y])
    }
    const sides = ['l_', 'r_'].map(prefix => {
      const hip = get(prefix + 'thigh'), knee = get(prefix + 'shank'), ankle = get(prefix + 'foot'), toe = get(prefix + 'toes')
      const shoulder = get(prefix + 'uarm'), elbow = get(prefix + 'larm'), wrist = get(prefix + 'hand')
      const foot = facing(up.clone().cross(toe.clone().sub(ankle)), up)
      const leg = limb(hip, knee, ankle, right.clone().applyQuaternion(foot))
      const arm = limb(shoulder, elbow, wrist, right.clone().negate(), true)
      return { hip, knee, ankle, toe, shoulder, elbow, wrist, foot, leg, arm }
    })
    const [l, r] = sides, mid = l.hip.clone().lerp(r.hip, .5)
    const hips = facing(l.hip.clone().sub(r.hip), up)
    const chest = facing(l.shoulder.clone().sub(r.shoulder), l.shoulder.clone().lerp(r.shoulder, .5).sub(mid))
    return { mid, hips, chest, head: new Quaternion(), sides }
  }
  const { sides } = pose(0)
  const leg = sides.reduce((n, s) => n + (s.hip.distanceTo(s.knee) + s.knee.distanceTo(s.ankle)) / 2, 0)
  return { n: rows.length, rate: 180, leg, sole: (sides[0].ankle.y + sides[1].ankle.y) / 2, pose }
}
export const read = (path) => path.endsWith('.csv') ? readPorto(path) : path.endsWith('.c3d') ? readC3D(path) : readBVH(path)
