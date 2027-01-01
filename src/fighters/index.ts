import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import type { FighterView, FighterId, FighterState, Emote, Socket } from '../contract'
import { FIGHTERS } from '../data'
import { bitmap, loadBytes, measured } from '../assets'
import { dress } from './surface'
import { unfold } from './skin'
import { contactProbe, prepareContact } from './contact'
import { Footwork } from './footwork'
import { Limb } from './limb'
import { Strip, type StripData } from './strip'
import { clamp, ease, mix, point, pulse, floorProbe } from './rig'
import { MOTIONS, Mover, blow, loadMotions } from './moves'
import ember from './models/ember.glb?url'
import nova from './models/nova.glb?url'
import tide from './models/tide.glb?url'
import basalt from './models/basalt.glb?url'
import kite from './models/kite.glb?url'

import rime from './models/rime.glb?url'
import brass from './models/brass.glb?url'
import pollen from './models/pollen.glb?url'
import dusk from './models/dusk.glb?url'
import veil from './models/veil.glb?url'
import flare from './models/flare.glb?url'
import slate from './models/slate.glb?url'
const urls = { dusk, pollen, brass, rime, ember, nova, tide, basalt, kite, veil, flare, slate }
const faces = import.meta.glob('./models/*-lite.bin', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
const tau = 2 * Math.PI,
  { sin, cos, abs } = Math
const sockets: Record<Socket, string> = {
  head: 'Head',
  hips: 'Hips',
  chest: 'Chest',
  footL: 'Foot-1',
  footR: 'Foot1',
  fistL: 'Fist-1',
  fistR: 'Fist1',
}
// Each embedded AVIF is a square atlas of at least 1024 pixels. Decode its
// buffer view directly, keeping GLTFLoader's sampler and colour-space handling.
function bodyLoader(small: boolean, lite = false) {
  return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).register(parser => {
    // Drop unused AVIFs before the loader schedules the decodes.
    if (lite) for (const material of parser.json.materials) {
      delete material.normalTexture
      delete material.occlusionTexture
      delete material.pbrMetallicRoughness.metallicRoughnessTexture
    }
    const original = parser.loadImageSource.bind(parser)
    parser.loadImageSource = async (index, loader) => {
      const { bufferView, mimeType } = parser.json.images[index]
      if (bufferView === undefined || mimeType !== 'image/avif') return original(index, loader)
      const data = await parser.getDependency('bufferView', bufferView)
      const start = performance.now()
      const image = await bitmap(new Blob([data], { type: mimeType }), {
        premultiplyAlpha: 'none', colorSpaceConversion: 'none',
        ...(small ? { resizeWidth: 1024, resizeQuality: 'high' } : {}),
      })
      measured('decode:body', start)
      const texture = new T.Texture(image)
      texture.needsUpdate = true
      return texture
    }
    return { name: 'BodyPictures' }
  })
}
const fullLoader = bodyLoader(false), smallLoader = bodyLoader(true), liteLoader = bodyLoader(true, true)
export async function loadFighter(id: FighterId, opts?: { variant?: 0 | 1; small?: boolean; lite?: number }): Promise<FighterView> {
  const lite = opts?.lite ?? 0
  const [bytes, indices] = await Promise.all([
    loadBytes(urls[id]), lite ? loadBytes(faces['./models/' + id + '-lite.bin']) : null, loadMotions(),
  ])
  const start = performance.now()
  const { scene, animations } = await (lite ? liteLoader : opts?.small ? smallLoader : fullLoader).parseAsync(bytes.buffer, '')
  measured('parse:' + id, start)
  const root = new T.Group()
  root.name = id
  root.add(scene)
  const mesh = scene.children.find((o) => o instanceof T.SkinnedMesh) as T.SkinnedMesh
  if (indices) {
    // Only the submitted triangles change. Contact probes still read every
    // original vertex in the same order on both phones.
    const count = new DataView(indices.buffer, indices.byteOffset).getUint32(0, true)
    const index = new Uint16Array(count)
    MeshoptDecoder.decodeIndexBuffer(new Uint8Array(index.buffer), count, 2, indices.subarray(4))
    mesh.geometry.setIndex(new T.BufferAttribute(index, 1))
  }
  // measurements written by the rigging step (colab/fighters/rig.mjs)
  const body = scene.userData as { hinge: Record<string, number[]>; sole: number; k: number; lift: number; origin: number[]; palm: number; hand: number; strips?: StripData[] }
  unfold(mesh, body.origin)
  const look = dress(id, mesh, opts?.variant ?? 0, lite)
  const probe = contactProbe(root, mesh, look.pose.value, look.palette)
  // No contact surfaces needed by the title film. Use spare time while
  // selecting, or build them under the loading screen on a direct start.
  let idle: number | undefined = window.requestIdleCallback?.(() => {
    idle = undefined
    prepareContact(root)
  })
  root.userData.prepareFight = () => {
    if (idle !== undefined) window.cancelIdleCallback(idle)
    idle = undefined
    opponent = undefined
    last = ''
    holdCloth = false
    steps.active = false
    for (const { arm, leg } of sides) { arm.reset(); leg.reset() }
    prepareContact(root)
  }
  const { setFlash, setVeil } = look
  mesh.customDepthMaterial = look.depth
  mesh.castShadow = lite < 2
  mesh.receiveShadow = !lite
  mesh.frustumCulled = false
  const bones = mesh.skeleton.bones
  // Bone animation reads quaternions exclusively. Euler writes here are
  // always full rotation.set() calls. Avoid converting each intermediate
  // IK quaternion back to three unused Euler angles. Keep the root synced.
  for (const bone of bones) {
    const rotation = bone.quaternion as T.Quaternion & { _onChange?(fn: () => void): void }
    rotation._onChange?.(() => {})
  }
  const byName: Record<string, T.Bone> = Object.fromEntries(bones.map((b) => [b.name, b]))
  const { Hips: hip, Spine: spine, Chest: chest, Head: head, Turn: turn } = byName
  const top = turn ?? hip
  const tracks = animations.map((a) =>
    a.tracks.map((track) => {
      const [name, field] = track.name.split('.')
      return { node: byName[name], rot: field === 'quaternion', curve: track.InterpolantFactoryMethodLinear() }
    }),
  )
  const def = FIGHTERS[id],
    dusk = id === 'dusk',
    pollen = id === 'pollen',
    brass = id === 'brass',
    rime = id === 'rime',
    big = id === 'basalt',
    boxer = id === 'ember',
    crane = id === 'kite',
    wave = id === 'tide',
    nova = id === 'nova',
    ninja = id === 'veil',
    dragon = id === 'flare',
    agent = id === 'slate'
  /** hip heights were written for the first models; this carries them over to the body's own legs */
  const tall = (y: number) => y * body.k + body.lift
  // Keep the original move definitions for simulation distances and timing.
  const straight = dragon ? 'zen-straight' : rime ? 'kok-straight' : brass ? 'kib-palm' : undefined
  const { sole } = body
  const width = dusk ? 0.211 : pollen ? 0.265 : brass ? 0.29 : rime ? 0.185 : big ? 0.335 : wave ? 0.24 : nova ? 0.18 : 0.21
  const depth = dusk ? 0.293 : pollen ? 0.263 : brass ? 0.135 : rime ? 0.242 : big ? 0.19 : 0.22
  function chain(a: string, b: string, c: string, s: number) {
    const [upper, lower, tip] = [a, b, c].map((n) => byName[n + s])
    const arm = a === 'Arm'
    return new Limb(arm ? chest : hip, upper, lower, tip, byName['Roll' + a + s], byName['Roll' + b + s], new T.Vector3(...(body.hinge[a + s] as [number, number, number])), s, arm, arm ? body.palm : 0)
  }
  /** palm turn in a relaxed guard */
  const rest = boxer ? 0.4 : big || brass ? 0.45 : 0.25
  const sides = [-1, 1].map((s) => ({
    s,
    anchor: new T.Vector3(),
    leg: chain('Thigh', 'Shin', 'Foot', s),
    arm: chain('Arm', 'Fore', 'Fist', s),
  }))
  const shoulders = sides.map(({arm}) => arm.upper.position.clone())
  const strips = (body.strips ?? []).map((s) => new Strip(s, byName, [-1, 1].map((n) => [byName['Thigh' + n], byName['Shin' + n]] as [T.Bone, T.Bone])))
  let holdCloth = false
  const floor = floorProbe(mesh)
  const mover = new Mover(byName, body.hinge, body.sole),
    mid = new T.Vector3()
  /** Parts a recorded move does not steer go back to the way they were modelled. */
  const loose = bones.filter((b) => !/^(Hips|Spine|Chest|Head|(Arm|Fore|Thigh|Shin|Foot)-?1)$/.test(b.name)).map((b) => ({ b, p: b.position.clone(), q: b.quaternion.clone() }))
  const nodes = [root, ...bones]
  const from = new Float32Array(nodes.length * 7)
  const v = new T.Vector3(),
    q = new T.Quaternion()
  let last: string | number = '',
    age = 0,
    clock = 0,
    land = 0,
    air = false
  let priorSpeed = 0,
    lean = 0,
    sway = 0,
    shock = 0
  function capture(out = new Float32Array(from.length)) {
    for (let i = 0; i < nodes.length; i++) {
      nodes[i].position.toArray(out, i * 7)
      nodes[i].quaternion.toArray(out, i * 7 + 3)
    }
    return out
  }
  // Parent and child twists can cancel perfectly at the keys yet choose
  // opposite arcs during playback. Interpolate the composed orientations.
  const replayChains = sides.flatMap(({leg, arm}) => [leg, arm]).map(limb =>
    [limb.upper, limb.lower, limb.tip].map(bone => ({ bone, offset: nodes.indexOf(bone)*7+3 })))
  const startRot = new T.Quaternion(), endRot = new T.Quaternion(), parentRot = new T.Quaternion()
  function apply(a: Float32Array, b: Float32Array, k: number) {
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i],
        j = i * 7
      n.position.fromArray(a, j).lerp(v.fromArray(b, j), k)
      // Preserve the exact recorded signs at either end of a replay segment.
      n.quaternion.fromArray(k === 1 ? b : a, j + 3)
      if (k !== 0 && k !== 1) n.quaternion.slerp(q.fromArray(b, j + 3), k)
    }
    if (k > 0 && k < 1) for (const chain of replayChains) {
      startRot.identity()
      endRot.identity()
      parentRot.identity()
      for (const {bone,offset} of chain) {
        startRot.multiply(q.fromArray(a,offset))
        endRot.multiply(q.fromArray(b,offset))
        q.copy(startRot).slerp(endRot,k)
        bone.quaternion.copy(parentRot.invert()).multiply(q)
        parentRot.copy(q)
      }
    }
    root.updateMatrixWorld(true)
  }
  const stanceBlend = .124
  let switchingGuard = false, damping = 0, armTurn = 0
  let opponent: FighterView | undefined, reach = 0, retreat = 0, side = 0, part = ''
  function begin(key: string | number, clip: number | string, u: number, dt: number, state?: FighterState, other?: FighterState | null) {
    reach = damping = 0
    if (last !== key) {
      age = last === '' ? 1 : 0
      capture(from)
      switchingGuard = (last === 'free' || last === 'guard') && (key === 'free' || key === 'guard')
      last = key
      if (key !== 'free' && key !== 'guard' && key !== 'load') {
        steps.active = false
        compressionDrop = 0
      }
    }
    clock += dt
    age += dt
    // Limit the change of bend plane when a pumping hand passes close
    // to the shoulder. Release well before the recorded contact.
    armTurn = key === 'free' ? dt * 21 :
      state?.attack?.move === 'dash' && u < state.attack.hit * .55 ? dt * 29 : 0
    // Smooth the wind-up without delaying the strike.
    if (state?.attack && other && opponent) {
      anticipate(state, other, opponent, clip)
      const a = state.attack
      const beat = typeof a.clip === 'string' ? blow(MOTIONS[a.clip], u).hit : a.hit
      const time = (u - beat) * state.modeDuration - .004
      damping = Math.exp(-dt * 40) * ease(-time, .104, .169)
      if (typeof clip === 'string') u -= time / state.modeDuration * ease(abs(time), .087, 0)
    }
    sample(clip, u)
  }
  function sample(clip: string | number, u: number) {
    if (typeof clip === 'string') {
      // Shoulder lift is added by settle. Start each recorded pose at rest.
      for (let i = 0; i < 2; i++) sides[i].arm.upper.position.copy(shoulders[i])
      for (const { b, p, q } of loose) {
        b.position.copy(p)
        b.quaternion.copy(q)
      }
      mover.pose(MOTIONS[clip], u, mid)
      scene.matrixWorld.identity()
      return
    }
    const list = tracks[clip],
      t = clamp(u) * animations[clip].duration
    for (let i = 0; i < list.length; i++) {
      const track = list[i],
        value = track.curve.evaluate(t)
      if (track.rot) track.node.quaternion.fromArray(value)
      else track.node.position.fromArray(value)
    }
    scene.matrixWorld.identity()
  }
  function finish(dt: number, duration = 0.12, halfCloth = false) {
    const w = preparing ? 0 : 1 - ease(age, 0, duration)
    if (w > 0)
      for (let i = 1; i < nodes.length; i++) {
        nodes[i].position.lerp(v.fromArray(from, i * 7), w)
        nodes[i].quaternion.slerp(q.fromArray(from, i * 7 + 3), w)
      }
    // Gait already refreshed the trunk and each solved chain. Only a
    // subsequent pose blend can have invalidated those matrices.
    if (w || (last !== 'free' && last !== 'guard')) top.updateMatrixWorld(true)
    if (w > 0 && switchingGuard) solveSteps(dt)
    const footwork = (last === 'free' || last === 'guard' || last === 'walkout') && (w === 0 || switchingGuard)
    for (let i = 0; i < 2; i++) {
      const standing = last === 'victory' || last === 'defeat' || last === 'recover'
      sides[i].leg.settle(0, standing || (footwork && steps.feet[i].lift === 0))
      sides[i].arm.settle(rest)
    }
    const low = floor() + Math.max(0, root.position.y)
    if (low < 0) hip.position.y -= low
    if (opponent && reach) connect(opponent)
    if (preparing) return
    for (const {arm,leg} of sides) {
      leg.stabilize(dt)
      arm.stabilize(dt)
      leg.smooth(damping && damping * ease(point(leg.tip,v).y,sole+.026,sole+.14))
      arm.smooth(damping, armTurn)
    }
    root.updateMatrixWorld(true)
    for (const s of strips) s.update(dt, halfCloth && holdCloth)
    holdCloth = halfCloth && !holdCloth
    look.tick(dt)
  }
  function plant(leg: Limb, s: number, x: number, y: number, z: number, pitch = 0, yaw = 0.17 * s, k = 1) {
    leg.goal.set(x, y, z)
    leg.pole.set(s * 0.34, 0, 1)
    leg.solve(k)
    leg.orient(pitch, yaw, 0, k)
  }
  function hand(arm: Limb, s: number, x: number, y: number, z: number, k = 1, spread = 0.55) {
    arm.goal.set(x, y, z)
    const tucked = ease(z, .18, -.08)
    arm.pole.set(s * (spread + tucked * .65), -1, -.48 - .6 * tucked)
    arm.solve(k)
  }
  const steps = new Footwork(id, width, depth)
  function gait(dt: number, speed: number, dx: number, dz: number, walkout: boolean, guard: boolean, sprinting = false) {
    const quiet = !!root.userData.reducedMotion
    if (walkout) steps.entrance(clock)
    else steps.update(dt, root.position.x, root.position.z, root.rotation.y, speed, dx, dz, sprinting, guard, quiet)
    const { style, transfer, twist, bounce } = steps
    const weight = walkout ? 1 : steps.weight,
      sprint = walkout ? 0 : steps.run
    const strength = quiet ? .53 : 1
    const shift = -transfer * strength
    const bob = -bounce * strength
    const gesture = walkout ? pulse(clock, 0.18, 0.68, 1.09, 1.62) : 0
    const beat = clock * style.beat * tau
    const idle = (1 - weight) * strength
    const breath = sin(beat * .34)
    const rock = sin(beat * .5)
    const compression = guard ? .64 : 1
    const forward = walkout ? 1 : steps.forward, side = walkout ? 0 : steps.side
    const drive = walkout ? 0 : lean * .053 * strength
    // Set the body height from each rig's leg measurements. Keep enough
    // knee flexion for the low passing pose and room to extend at contact.
    const leg = sides[0].leg
    const high = leg.a + leg.b + sole - leg.upper.position.y
    const sink = ninja ? .194 : pollen ? .154 : brass ? .136 : big ? .124 : boxer || dragon ? .108 : agent || crane ? .063 : .087
    const height = high - mix(sink, .068 + .17 * sink, sprint) - (guard ? .048 : 0)
    hip.position.y = mix(hip.position.y, height - bob * compression * (style.bob + .007 * sprint), weight)
      + idle * (.009 * breath - style.bob * .36 * cos(beat)) - land * .145
    hip.position.x = hip.position.x * (1 - weight) - shift * style.sway * compression + idle * style.sway * .47 * rock + side * (.052 + drive)
    hip.position.z = hip.position.z * (1 - weight) + forward * (.036 + drive) + idle * .029 * rock
    const wind = twist * (.146 + .073 * sprint) * weight * compression
    hip.rotateY(wind - side * .17 + steps.turn * .1)
    hip.rotateZ(.067 * shift + idle * .023 * rock)
    const pitch = (style.lean + (pollen ? -.047 : .065) * sprint) * forward + drive * 1.18 + land * .33
    spine.rotateX(pitch + idle * .027 * breath)
    spine.rotateY(-wind * 1.55 + side * .27 + idle * .055 * rock)
    spine.rotateZ(-side * .18 - shift * style.sway * 1.58)
    chest.rotateY(-twist * style.swing * .51 * weight * compression - idle * .068 * sin(beat * .5 - .53))
    chest.rotateX(.029 * bob * weight + idle * .021 * sin(beat - .3))
    head.rotateX(-.78 * pitch - idle * .032 * breath)
    head.rotateY(wind * .98 - side * .09)
    head.rotateZ(side * .086 + shift * .052)
    if (!walkout && !guard) {
      // Shoulder slip, ginga, a tucked chin, or an upright one-sided guard.
      const roll = strength * (transfer * .75 + rock * (1 - weight))
      if (boxer || dragon) {
        chest.rotateZ(roll * .092)
        head.rotateX(.049 + .032 * roll)
      } else if (pollen || wave) {
        chest.rotateZ(-roll * .154)
        spine.rotateY(roll * .13)
        head.rotateY(-roll * .13)
      } else if (brass || big) {
        spine.rotateZ(-roll * .098)
        head.rotateZ(roll * .078)
      } else if (crane || nova || rime) {
        chest.rotateY(-.108 * weight * (1 - sprint))
        head.rotateY(.108 * weight * (1 - sprint))
      }
    }
    if (walkout) {
      hip.rotation.set(0, .155 * twist, shift * .051)
      chest.rotation.set(-.05 + .028 * bob, -style.swing * twist, shift * style.sway)
      spine.rotation.set(style.lean * .82 - .046, -.174 * twist, shift * style.sway * 1.25)
      head.rotation.set(
        .2 * (1 - ease(clock, .4, 1.62)) - style.lean * .5 + .025 * bob,
        style.swing * .79 * twist + (nova ? .22 * gesture : 0),
        -.09 * shift,
      )
    }
    top.updateMatrixWorld(true)
    if (!switchingGuard || age >= stanceBlend) solveSteps(dt)
    for (let i = 0; i < 2; i++) {
      const { s, arm } = sides[i]
      if (!guard && weight > 0) {
        const reach = -s * (steps.wrist + .23 * shift) * (.26 + .18 * sprint)
        const lead = s * (steps.elbow - steps.wrist)
        const ax = (big ? .53 : wave ? .28 : boxer ? .32 : .258) * s
        const ay = (big ? .95 : .855) + .16 * abs(reach) + sprint * (.158 - .42 * reach)
        if (walkout) {
          let x = ax,
            y = ay,
            z = 0.049 - reach
          if (dusk) {
            x = s * (s < 0 ? 0.36 : 0.27 - 0.2*gesture)
            y = 0.97 + (s < 0 ? 0 : 0.43*gesture)
            z = s < 0 ? -0.28 : 0.32 - 0.3*reach
          } else if (pollen) {
            x = s * (0.48 + 0.16 * gesture)
            y = 1.08 + 0.24 * shift * s + 0.16 * gesture
            z = 0.21 - 0.58 * reach
          } else if (brass) {
            x = s * (0.5 + 0.052 * bob)
            y = 0.88 + 0.29 * gesture
            z = 0.18 - 0.48 * reach
          } else if (rime) {
            if (s > 0) {
              x = mix(x, 0.17, gesture)
              y = mix(y, 1.7, gesture)
              z = mix(z, 0.18, gesture)
            } else x -= 0.06
          } else if (boxer) {
            x = mix(x, s * (0.098 + 0.072 * pulse(clock, 0.71, 0.83, 0.89, 1)), gesture)
            y = mix(y, 1.3 + 0.05 * shift, gesture)
            z = mix(z, 0.372, gesture)
          } else if (nova) {
            x = mix(x, 0.065 + s * 0.058, gesture)
            y = mix(y, 1.262 + s * 0.045, gesture)
            z = mix(z, 0.355 - s * 0.038, gesture)
          } else if (ninja) {
            // hands low and still, then two fingers rise in front of the mask
            x = s * mix(0.3, 0.045, gesture)
            y = mix(0.93, 1.27 + s * 0.055, gesture)
            z = mix(0.1 - 0.4 * reach, 0.33, gesture)
          } else if (dragon) {
            // shakes his hands loose, then a thumb brushes the nose
            x = s > 0 ? mix(x, 0.05, gesture) : x + 0.03 * sin(clock * 16)
            y = s > 0 ? mix(y, 1.53, gesture) : y + 0.05 * abs(sin(clock * 16))
            z = s > 0 ? mix(z, 0.25, gesture) : z
          } else if (agent) {
            // one hand sets the cuff of the other
            x = mix(x, s > 0 ? 0.03 : -0.12, gesture)
            y = mix(y, s > 0 ? 1.13 : 1.08, gesture)
            z = mix(z, s > 0 ? 0.33 : 0.3, gesture)
          } else if (crane) {
            x = s * 0.067
            y = 1.02 + s * 0.033
            z = -0.215
          } else if (wave) {
            x += s * 0.09 + 0.076 * shift
            y -= 0.065 * s * shift
            z += 0.09 * s * twist
          } else {
            x += s * 0.075
            y += 0.042 * bob
            z += 0.089
          }
          arm.goal.set(x, y, z)
          arm.pole.set(s * (crane ? 1 : 0.43), -0.48, -1)
          arm.solve()
        } else {
          arm.end(v)
          const pump = ninja ? .38 : agent ? .66 : 1
          // Keep the forward hand close enough to retain a bent elbow.
          // The rear hand still clears the hip on the return stroke.
          const sweep = (ninja ? -.47 : big ? .27 : .18) - pump * reach * (reach < 0 ? .54 : .76)
          arm.goal.set(
            mix(v.x + (pollen ? .09 * shift : .034 * side), ax + s * (.075 * reach - (big || brass ? 0 : .036)), .88 * sprint),
            mix(v.y - .17 * reach + .026 * s * shift, ninja ? 1.04 + .12 * s : ay + .115, sprint),
            mix(v.z, sweep, sprint) - (boxer ? .31 : ninja ? .19 : .49) * reach * (1 - sprint),
          )
          arm.pole.set(s * (.54 - .32 * sprint), -1, -.48 - .62 * sprint)
          arm.pole.z += .72 * lead
          arm.solve(weight, 0, 0, 0, 0, age >= stanceBlend && weight > .999999)
        }
        arm.hold(rest, lead * .34, weight, lead * .14)
      }
    }
  }

  // The guard clip also moves the pelvis. Resolve contacts after its blend.
  let compressionDrop = 0
  function solveSteps(dt: number) {
    const side = last === 'walkout' ? 0 : steps.side
    let drop = 0
    for (let i = 0; i < 2; i++) {
      const { leg } = sides[i]
      const foot = steps.feet[i]
      const { localX: x, localZ: z, lift } = foot
      leg.goal.set(x, sole + lift, z)
      point(leg.upper, v)
      const reach = Math.sqrt(Math.max(0, (leg.a + leg.b - .003) ** 2 - (x - v.x) ** 2 - (z - v.z) ** 2))
      drop = Math.max(drop, v.y - leg.goal.y - reach)
    }
    // Take up the slack over a few frames as the trailing heel leaves.
    compressionDrop = Math.max(drop, compressionDrop * Math.exp(-dt * 18))
    if (compressionDrop > .0001) {
      hip.position.y -= Math.min(.145, compressionDrop)
      top.updateMatrixWorld(true)
    }
    for (let i = 0; i < 2; i++) {
      const { s, leg } = sides[i]
      const foot = steps.feet[i]
      leg.pole.set(s * (brass ? .65 : .31) + .43 * side, 0, 1)
      // Drive recovery from the thigh. Blend out of the support pose and
      // back into the landing target, leaving the ankle free in mid-swing.
      const t = foot.progress
      const free = last === 'walkout' ? 0 : ease(steps.run, .55, .95) * ease(steps.forward, .5, .95) * pulse(t, 0, .2, .64, .95)
      const direct = age >= stanceBlend && (last === 'free' || last === 'guard')
      if (free) {
        const drive = (steps.style.cadence - 168) / 23
        const thigh = mix(-.19, .7 + .18 * drive, ease(t, 0, .61))
        const knee = .62 + (1.04 + .21 * drive) * pulse(t, 0, .39, .42, .93)
        leg.solve(1, free, thigh, knee, s * (steps.style.track - .105), direct)
      } else leg.solve(1, 0, 0, 0, 0, direct)
      // A sharp change of facing rolls the foot around the planted heel.
      leg.orient(foot.pitch, clamp(foot.angle, -.72, .72), 0)
    }
  }

  const lungeStart = new T.Vector3()
  let lastAttack: FighterState['attack'] = null
  function strike(state: FighterState, other: FighterState | null) {
    const a = state.attack!,
      m = def.moves[a.move],
      clip = a.clip as number,
      u = a.u
    if (a !== lastAttack) {
      lungeStart.copy(state.pos)
      lastAttack = a
    }
    const travel = (rime || brass || pollen || dusk) && a.slot !== 'special'
      ? clamp((state.pos.x-lungeStart.x)*sin(state.yaw) + (state.pos.z-lungeStart.z)*cos(state.yaw), 0, 0.62) : 0
    const second = wave && clip === 1 && u > 0.39
    const hit = second ? 0.575 : a.hit
    const drive = pulse(u, hit - 0.19, hit - 0.015, hit + 0.025, hit + 0.21 + 0.055 * a.power)
    const coil = pulse(u, 0.01, hit - 0.11, hit + 0.105, 0.96)
    const kick = m.limb.startsWith('foot')
    const s = second || (boxer && clip === 2) ? -1 : m.limb.endsWith('R') ? 1 : -1
    const sweep = m.kind === 'low',
      aerial = (crane && clip >= 3) || (nova && clip >= 5)
    const spin = !!turn && clip >= 4
    const dx = other ? other.pos.x - state.pos.x : 0,
      dz = other ? other.pos.z - state.pos.z : 0
    const x = other ? dx * cos(state.yaw) - dz * sin(state.yaw) : 0
    const z = other ? dx * sin(state.yaw) + dz * cos(state.yaw) : m.range
    const height = (other ? other.pos.y - state.pos.y : 0) + (other?.id === 'basalt' ? 0.17 : 0)
    const targetY = height + (sweep ? 0.235 : m.kind === 'high' ? 1.47 : 1.13)
    const punch = !(pollen && a.slot === 'special') && !kick && m.limb !== 'chest' && m.kind !== 'quake'
    const weight = a.power + (a.star ? 0.25 : 0)
    if (!spin) {
      hip.position.z += drive * (punch ? 0.065 : 0.034) + 0.07 * weight * coil
      spine.rotateX((kick ? -0.09 : 0.065) * drive)
      chest.rotateY(-s * drive * (punch ? 0.19 : 0.1))
      head.rotateY(s * drive * 0.16)
    }
    if ((big || brass && a.slot === 'kick') && m.limb === 'chest') {
      spine.rotateX(0.25 * drive)
      hip.position.z += 0.145 * drive
    }
    if (kick && !aerial && !spin) {
      hip.position.x = mix(hip.position.x, -s * width * 0.77, coil)
      hip.position.y -= coil * (sweep ? 0.01 : 0.026)
    }
    top.updateMatrixWorld(true)
    for (let i = 0; i < 2; i++) {
      const { s: n, leg, arm } = sides[i]
      if (kick && n === s) {
        const sideKick = pollen || (nova && clip === 2) || clip === 5 || sweep || crane
        const arc = sideKick ? 0.46 * clamp((u - hit) * 6, -1, 1) : 0
        const axe = nova && clip === 3
        leg.goal.set(
          clamp(x, -0.53, 0.53) + arc,
          axe ? mix(1.62 + height, targetY, ease(u, hit - 0.05, hit + 0.13)) : targetY,
          clamp(z - 0.14, 0.46, 1.39),
        )
        leg.pole.set(sideKick ? n * 1.4 : 0.08, 1.7, 0.53)
        const k = drive * (spin ? 0.84 : 1)
        if (k > 0) {
          leg.solve(k)
          leg.orient(axe ? -1.56 : -1.14, n * 0.13, sideKick ? n * 1.04 : 0, k)
        }
      } else if (!aerial && !spin && !(big && clip === 7)) {
        const pivot = kick ? coil * (sweep ? 0.82 : 0.64) : 0.24 * drive
        // On a lunge, keep the lead sole in world space through contact.
        // The trailing foot steps under the pelvis before the leg extends.
        const step = n > 0 ? ease(u, hit + .05, .94) : ease(u, .015, hit)
        const lift = sin(step * Math.PI) * Math.min(.109, travel)
        plant(leg, n, width * n, sole + lift, depth * n - travel * (1-step), 0, n * (0.19 + pivot))
      }
      // Keep both hands on the lifted opponent until the slam releases them.
      const grip = m.kind === 'throw' && a.connected ? ease(u, 0.76, 0.68) : drive
      if (punch && grip > 0 && (s === n || crane || m.kind === 'throw')) {
        const hook = boxer && clip === 3
        const tx = clamp(x, -0.43, 0.43) + n * (crane ? 0.11 : m.kind === 'throw' ? 0.28 : 0.034)
        hand(
          arm,
          n,
          tx,
          targetY + (wave && clip === 2 ? 0.25 * sin((u - hit) * 10) : 0),
          clamp(z - 0.1 - body.hand * 0.5, 0.39, 1.18),
          grip,
          hook ? 2.9 : 0.62,
        )
        // knuckles level for straight punches, thumb up for hooks and grips, open palm first for the crane
        arm.hold(m.kind === 'throw' ? 0.1 : hook ? 0.35 : 1, crane ? 1.05 : 0, grip)
      }
    }
  }
  /** Way the body was knocked since the blow, seen from the body, and where it stood. */
  const shove = new T.Vector3(),
    stood = new T.Vector3()
  let blows = 0,
    lastTime = 0,
    shiver = 0
  /** How far the body stays back because the rival stands closer than the move was made for. */
  let held = 0
  function recorded(state: FighterState, other: FighterState | null) {
    const a = state.attack!,
      motion = MOTIONS[a.move === 'cross' && straight ? straight : a.clip as string],
      { u, hit } = a,
      now = blow(motion, u),
      last = now === motion,
      size = mover.leg
    if (a !== lastAttack) {
      lastAttack = a
      held = 0
    }
    // The simulation covers the ground of a lunge. What is left is the body swaying over its feet.
    const ground = u < hit ? (motion.step * (1 - cos((Math.PI * u) / hit))) / 2 : mix(motion.step, motion.end, ease(u, hit, 1))
    const dx = other ? other.pos.x - state.pos.x : 0,
      dz = other ? other.pos.z - state.pos.z : 0
    const front = (other ? dx * sin(state.yaw) + dz * cos(state.yaw) : 9) - (other?.id === 'basalt' || other?.id === 'brass' ? 0.19 : 0.13)
    if (preparing || (!locked && u < hit + .02)) held = last && front > 0 && front < 2.4 ? clamp(motion.far * size - front, -0.1, 0.36) : 0
    mid.x -= motion.side * size * u
    mid.z -= ground * size + held * ease(u, motion.beats ? hit - 0.12 : 0.06, hit) * ease(u, 1, hit + 0.1)
    // The athletes used longer stances than the fighters. Raise the seat over the shorter base.
    if (a.move === 'cross' && straight) mid.y += size * (brass ? 0.22 : dragon ? 0.13 : 0)
    mover.seat(hip, mid, turn)
    top.updateMatrixWorld(true)
    const s = now.limb.endsWith('R') ? 1 : -1,
      kick = now.limb.startsWith('foot'),
      quick = motion.beats ? 0.55 : 1,
      touch = pulse(u, now.hit - 0.11 * quick, now.hit - 0.012, now.hit + 0.035 * quick, now.hit + 0.16 * quick)
    if (a.move === 'cross' && straight) {
      // Planted reverse punch. Keep the feet at the guard marks as the pelvis turns.
      const guard = ease(u, hit + 0.09, 0.88)
      for (const { leg, arm, s: n } of sides) {
        plant(leg, n, width * n, sole, depth * n, 0, n * 0.21)
        const cover = n === s ? guard : Math.max(guard, 0.32)
        if (cover) hand(arm, n, n * (brass ? 0.27 : 0.18), tall(brass ? 1.29 : 1.39), n === s ? (brass ? 0.41 : 0.25) : 0.42, cover)
      }
      top.updateMatrixWorld(true)
    }
    const palm = crane || brass || dusk || a.clip === 'twin-palms'
    if (!kick) for (const { arm, s: n } of sides) if (n === s || a.clip === 'twin-palms') arm.hold(now.joint ? rest : 1, palm && !now.joint ? 1.05 : 0, last ? pulse(u, 0.08, hit - 0.05, hit + 0.12, hit + 0.34) : touch)
  }
  const mark = new T.Vector3(), origin = new T.Vector3(), axis = new T.Vector3()
  const recoilMark = new T.Vector3(), follow = new T.Vector3()
  let applied: FighterState['attack'] = null, lastBeat = 0, locked = false, recoil = false
  let preparing = false, prepared = false
  let predictionState: FighterState | undefined
  const approach = new T.Vector3(), prediction = new T.Vector3()
  // Sample the plant at the intended beat once, before committing weight.
  // This gives the pelvis a continuous path even when a glove crosses the
  // line of the blow. Update for a moving rival, then refine at contact.
  function anticipate(state: FighterState, other: FighterState, rival: FighterView, clip: string | number) {
    const a = state.attack!, duration = state.modeDuration
    const beat = typeof a.clip === 'string' ? blow(MOTIONS[a.clip], a.u).hit : a.hit
    const time = (a.u - beat) * duration
    if (a !== applied || beat !== lastBeat) {
      prepared = false
      locked = false
      applied = a
      lastBeat = beat
    }
    if (time >= 0 || time < -.205 || (a.slot === 'special' && (big || brass || dusk || pollen || rime))) return
    const dx = other.pos.x - state.pos.x, dz = other.pos.z - state.pos.z
    if (Math.hypot(dx,dz) > def.moves[a.move].range + .2) return
    const ticks = Math.ceil(-time * 120 - .000001)
    const h = ticks / 120
    const y = state.pos.y + (state.grounded ? 0 : h * (state.vel.y - 7 * (h + 1/120)))
    v.set(dx*cos(state.yaw)-dz*sin(state.yaw), other.pos.y - y, dx*sin(state.yaw)+dz*cos(state.yaw))
    if (prepared && prediction.distanceToSquared(v) < .0025) return
    prediction.copy(v)
    preparing = true
    // A prediction has its own clock and never alters the simulation.
    const future = predictionState ??= { ...state, attack: { ...a }, pos: { ...state.pos } }
    const pos = future.pos, attack = future.attack!
    Object.assign(future, state)
    Object.assign(pos, state.pos)
    Object.assign(attack, a)
    future.pos = pos
    future.attack = attack
    pos.y = y
    attack.u += h/duration
    const previous = lastAttack, carry = held
    root.position.y = y
    sample(clip, typeof clip === 'string' ? beat + .004/duration : attack.u)
    if (typeof a.clip === 'string') recorded(future,other)
    else strike(future,other)
    target(future,other,rival)
    if (reach) {
      finish(0, 0)
      prepared = true
    }
    lastAttack = previous
    held = carry
    root.position.y = state.pos.y
    preparing = false
    reach = 0
  }
  const swing = new T.Quaternion(), inverse = new T.Matrix4()
  // The event is on the first fixed tick crossing the beat. Work in seconds
  // around that tick so fast jabs and long spinning clips have the same apex.
  function target(state: FighterState, other: FighterState, rival: FighterView) {
    const a = state.attack!, m = def.moves[a.move]
    if (a.slot === 'special' && (big || brass || dusk || pollen || rime)) return
    const clip = typeof a.clip === 'string' ? MOTIONS[a.clip] : null
    const beat = clip ? blow(clip, a.u) : null
    const hit = beat?.hit ?? a.hit
    const time = (a.u - hit) * state.modeDuration - .004
    const quick = !!clip?.beats && beat !== clip
    // Fade each tap out before the next arm takes over.
    const span = quick ? .155 : .2
    if (abs(time) >= span || other.mode === 'rising') return
    const dx = other.pos.x - state.pos.x, dz = other.pos.z - state.pos.z
    const range = Math.hypot(dx,dz)
    const forward = dx * sin(state.yaw) + dz * cos(state.yaw)
    const weight = locked ? 1 : ease(range, m.range + .17, m.range) * ease(forward / (range || 1), .34, .56)
    if (!weight) return
    const socket = beat?.limb ?? m.limb
    const kick = socket.startsWith('foot'), joint = beat?.joint
    part = socket === 'chest' ? 'Arm' : joint ? kick ? 'Shin' : 'Fore' : kick ? 'Foot' : 'Fist'
    side = part === 'Arm' || m.kind === 'throw' || a.clip === 'twin-palms' || a.clip === 'dropkick' ? 0 : socket.endsWith('R') ? 1 : -1
    reach = weight * ease(abs(time), span, quick ? .069 : .105)
    retreat = .213 * ease(abs(time), .003, .058)
    if (a.clip === 'twist-kick' || a.clip === 'double-kick') retreat += .077 * ease(time, .042, .104)
    root.updateMatrix()
    inverse.copy(root.matrix).invert()
    const high = quick || m.kind === 'high'
    mark.copy(other.pos).applyMatrix4(inverse)
    mark.y += high ? 1.42 : a.clip === 'twin-palms' || joint ? 1.01 : 1.1
    if (a.clip === 'rear-hook' && big) mark.y -= .035
    if (a.clip === 'lead-head-kick') mark.y += .07
    if (a.clip === 'front-kick') mark.y -= big ? .087 : .04
    if (a.clip === 'flying-side-kick' && ninja) mark.y += .082
    mark.z -= other.id === 'basalt' || other.id === 'brass' ? .24 : .175
    if (m.kind === 'low') {
      // Pick the leading shin in attack space, including a changed stance.
      for (let i = 0; i < 2; i++) {
        rival.socket(i ? 'footR' : 'footL', v).applyMatrix4(inverse)
        if (!i || v.z < mark.z) mark.copy(v)
      }
      mark.y = .26 + other.pos.y - state.pos.y
      mark.z -= .11
    } else if (other.guarding && !a.star) {
      rival.socket('fistR', mark).applyMatrix4(inverse)
      rival.socket('fistL', v).applyMatrix4(inverse)
      if (v.z < mark.z) mark.copy(v)
    }
    // Keep the original line after the hit. Do not chase a head or hand
    // as it whips away, or pull the attacker along with the falling rival.
    recoil = locked
    if (recoil) mark.copy(recoilMark)
    else if (!preparing && a.u >= hit && weight > .99) {
      recoilMark.copy(mark)
      locked = true
    }
    const aim = weight * ease(abs(time), span, quick ? .069 : .08)
    const combo = quick && dragon
    const extend = combo ? ease(abs(time), .111, .029) : 1
    const guard = combo && clip?.beats
      ? weight * pulse(a.u, clip.beats[0].hit-.086, clip.beats[0].hit-.015, clip.beats[2].hit+.015, clip.beats[2].hit+.086)
      : 0
    if (part === 'Arm') {
      spine.rotateX((big ? .51 : .31) * aim)
      hip.position.y -= (big ? .19 : .105) * aim
    } else if (joint && brass) {
      spine.rotateX(.22 * aim)
      hip.position.y -= .1 * aim
    }
    top.updateMatrixWorld(true)
    if (part === 'Arm') return
    for (let i = 0; i < 2; i++) {
      const { s, arm, leg } = sides[i]
      if (side && s !== side) {
        if (quick) {
          arm.goal.set(s*.21,1.29,.21).lerp(arm.end(v),combo ? 1-guard : 1-aim*.86)
          arm.pole.set(s*.55,-1,-.48)
          arm.solve()
        }
        continue
      }
      const limb = kick ? leg : arm
      point(limb.upper, origin)
      limb.goal.copy(mark)
      limb.goal.z -= (kick ? .105 : .065) + retreat * (kick ? .32 : .8)
      if (!side) limb.goal.x += s * (m.kind === 'throw' ? .175 : .094)
      if (joint) {
        // Rotate the folded limb as a unit, preserving its elbow/knee angle.
        axis.subVectors(point(limb.lower,v),origin).normalize()
        swing.setFromUnitVectors(axis, limb.goal.sub(origin).normalize())
        q.setFromRotationMatrix(limb.upper.parent!.matrixWorld)
        swing.multiply(q).premultiply(q.invert()).multiply(limb.upper.quaternion)
        limb.upper.quaternion.slerp(swing,aim)
        limb.upper.updateMatrixWorld(true)
      } else {
        // Blend the end point, not two independent half-turns of the
        // thigh and shin. Chamber on the outside before extending.
        limb.end(v)
        limb.pole.copy(origin).add(v).multiplyScalar(-.5).add(point(limb.lower,axis))
        if (combo) {
          limb.goal.lerp(axis.set(s*.21,1.29,.21),1-extend).lerp(v,1-guard)
          limb.pole.set(s*.55,-1,-.48)
        } else limb.goal.lerp(v, 1 - aim)
        const chamber = aim * (1 - aim)
        if (kick) {
          limb.goal.x += s * .64 * chamber
          limb.goal.y += .45 * chamber
        }
        axis.set(s * (kick ? .75 : .48), kick ? 1 : -1, kick ? .26 : -.36)
        limb.pole.lerp(axis, aim)
        limb.solve()
        if (kick && a.clip === 'twist-kick') {
          leg.tip.quaternion.slerp(q.identity(),aim)
          leg.tip.updateMatrixWorld(true)
        }
      }
    }
  }

  // Match skin after wrist roll and ankle limits. Move the seat, never the
  // bone lengths. Re-solve supports under the shifting hips.
  function connect(rival: FighterView) {
    root.matrixWorld.copy(root.matrix)
    top.updateMatrixWorld(true)
    const delta = axis
    if (preparing || (!recoil && (!prepared || locked))) {
      delta.copy(probe.align(rival, part, side, retreat))
      if (preparing) {
        approach.copy(delta)
        if (!prepared) {
          for (const {leg,anchor} of sides) point(leg.tip,anchor).applyMatrix4(root.matrixWorld)
        }
        return
      }
      follow.copy(delta)
    } else {
      delta.copy(recoil ? follow : approach)
      delta.z -= retreat * (part === 'Foot' ? 1.09 : part === 'Fist' ? .72 : .96)
    }
    delta.multiplyScalar(reach)
    for (const { leg } of sides) {
      point(leg.tip, leg.goal)
      leg.pole.copy(point(leg.upper,v)).add(leg.goal).multiplyScalar(-.5).add(point(leg.lower,v))
    }
    if (turn) delta.applyQuaternion(q.copy(turn.quaternion).invert())
    hip.position.add(delta)
    top.updateMatrixWorld(true)
    for (const { leg, s, anchor } of sides) {
      if ((part === 'Foot' || part === 'Shin') && (!side || side === s)) continue
      const planted = ease(leg.goal.y, sole + .2, sole + .035) * ease(reach,0,.45)
      if (!planted) continue
      // Hold the support ankle in world space while the pivot turns.
      // Release into the recorded step as the heel comes off the floor.
      if (prepared && anchor.y < sole + .085 && root.position.y < .01) {
        const lock = planted * ease(reach,.4,1)
        v.copy(anchor).applyMatrix4(inverse)
        leg.goal.x = mix(leg.goal.x,v.x,lock)
        leg.goal.z = mix(leg.goal.z,v.z,lock)
      }
      leg.goal.lerp(point(leg.tip, v), 1 - planted)
      // A long step must land under the hip, not hang above the floor
      // beyond the length of the support leg.
      point(leg.upper, v)
      const span = Math.sqrt(Math.max(0, (leg.a + leg.b - .002)**2 - (v.y - leg.goal.y)**2))
      const dist = Math.hypot(leg.goal.x - v.x, leg.goal.z - v.z)
      if (dist > span) {
        const trim = (1 - span/dist) * planted
        leg.goal.x = mix(leg.goal.x, v.x, trim)
        leg.goal.z = mix(leg.goal.z, v.z, trim)
      }
      swing.setFromRotationMatrix(leg.tip.matrixWorld)
      if (leg.pole.lengthSq() < .001) leg.pole.set(s*.3,0,1)
      leg.solve()
      leg.tip.quaternion.setFromRotationMatrix(leg.lower.matrixWorld).invert().multiply(swing)
      leg.tip.updateMatrixWorld(true)
      leg.settle(0, true)
    }
    const low = floor() + Math.max(0, root.position.y)
    if (low < 0) hip.position.y -= low
  }
  function charge(k: number, dt: number, speed: number, dx: number, dz: number) {
    const side = def.moves.kick.limb === 'footR' ? 1 : -1
    const step = ease(speed, 0.02, 0.39)
    hip.position.x = -side * 0.115 * k * (1 - 0.72 * step)
    hip.position.y -= k * (big ? 0.21 : 0.115) * (1 - step)
    hip.position.z -= 0.108 * k * (1 - 0.83 * step)
    spine.rotateX(k * (big ? 0.37 : 0.125))
    chest.rotateY(side * 0.61 * k)
    head.rotateY(-side * 0.49 * k)
    gait(dt, speed, dx, dz, false, true)
    for (let i = 0; i < 2; i++) {
      const { s, leg, arm } = sides[i]
      const lift = s === side && !big && !brass ? k * (1 - step) : 0
      if (lift > 0) plant(leg, s, s * width, sole + lift * 0.36, mix(s * depth, 0.09, lift), lift * 0.48)
      hand(arm, s, s * (big || brass ? 0.43 : 0.25), brass ? 0.94 : big ? 1.35 : 1.32, s === side ? 0.04 : 0.46, k)
    }
  }
  function hurt(state: FighterState, u: number) {
    const { mode, hitKind, hitDir, hitForce, hitTurn, modeTime } = state
    const lateral = hitDir.x * cos(state.yaw) - hitDir.z * sin(state.yaw)
    const front = hitDir.x * sin(state.yaw) + hitDir.z * cos(state.yaw)
    const caught = mode === 'grabbed',
      low = hitKind === 'low',
      high = hitKind === 'high'
    // Let the head lead on a high hit and the pelvis lead on a sweep.
    const recoil = caught ? 1 : (0.66 + 0.6 * hitForce) * mix(0.6, 1, ease(modeTime, 0, 0.05)) * ease(u, 1, 0.34)
    const snap = pulse(modeTime, 0, .034, .061, .19) * hitForce
    // Keep the contact pose. After the impulse the knees take the weight
    // before the chest straightens, even for a short stun.
    const settle = caught ? 0 : pulse(u, .14, .43, .56, 1) * hitForce
    const twist = (caught ? (abs(lateral) > 0.13 ? lateral : 0.4) : .47 * lateral - .62 * hitTurn) * recoil
    hip.position.y -= recoil * (low ? 0.24 : 0.074) + settle * .052
    hip.position.z -= recoil * 0.095
    spine.rotateZ(twist * 0.39)
    spine.rotateX(recoil * (caught ? 0.53 : high ? -0.3 : low ? 0.26 : 0.58) * (front > 0.5 ? -1 : 1))
    if (brass) {
      hip.position.y -= 0.082 * recoil
      head.rotateX(-0.15 * recoil)
    }
    if (dusk) chest.rotateZ(0.42*recoil)
    if (pollen) spine.rotateY(-0.53 * recoil)
    if (rime) spine.rotateZ(-0.24 * recoil)
    chest.rotateY(0.62 * twist)
    chest.rotateX(.105 * settle)
    head.rotateY((high ? 0.95 : 0.42) * twist)
    if (high) {
      head.rotateZ(-0.62 * twist)
      head.rotateX(-.26 * snap)
      head.rotateY(-hitTurn * .3 * snap)
    } else if (low) hip.position.y -= .07 * snap
    else chest.rotateX(.28 * snap)
    head.rotateX(recoil * (high ? -0.42 : 0.2))
    top.updateMatrixWorld(true)
    for (let i = 0; i < 2; i++) {
      const { s, leg, arm } = sides[i]
      const buckle = low && s > 0 ? 0.17 * recoil : 0
      // Feet stay where they stood and catch up one after the other, the rear one first.
      const step = caught ? 1 : s < 0 ? ease(u, 0.06, 0.5) : ease(u, 0.34, 0.86),
        behind = 1 - step
      plant(leg, s, s * width - shove.x * behind, sole + buckle + (caught ? 0 : sin(step * Math.PI) * Math.min(0.1, shove.length() * 0.42)), s * depth - buckle - shove.z * behind)
      hand(arm, s, s * (big ? 0.55 : 0.39), caught ? 1.12 : high ? 1.33 : 0.99, high ? 0.08 : 0.36, recoil * 0.86)
    }
  }
  function floorPose(t: number, rising: boolean, restTime = 0, state?: FighterState) {
    const quiet = !!root.userData.reducedMotion
    const lift = (quiet ? .55 : 1) * (1 - Math.exp(-restTime * 4))
    const breath = lift * sin(restTime * 3.65)
    const effort = lift * pulse(restTime % 5.9, .45, 1.34, 1.48, 2.31)
    const reach = lift * pulse((restTime + .28) % 4.1, .35, .93, 1.24, 1.95)
    const recoil = state && !rising ? (quiet ? .55 : 1) * (state.hitForce + .54) * pulse(t, 0, .085, .11, .39) : 0
    const twist = (state?.hitTurn ?? 1) * recoil
    const high = state?.hitKind === 'high', low = state?.hitKind === 'low'
    const fall = rising ? ease(t, 0.88, 0.08) : ease(t, 0.025, 0.54)
    const back = rising ? ease(t, 0.73, 0.025) : ease(t, 0.11, 0.64)
    const sit = rising ? pulse(t, 0, 0.37, 0.56, 0.91) : 0
    const bounce = rising ? 0 : pulse(t, 0.54, 0.624, 0.63, 0.79)
    const angle = fall * Math.PI * 0.5
    hip.position.set(
      -0.039 * fall,
      mix(tall(big ? 0.87 : 0.84), 0.05, fall) - sit * 0.141 + 0.041 * bounce - (low ? .142 : .036) * recoil,
      -0.09 * fall,
    )
    hip.rotation.set(-angle, -0.073 * fall, 0.035 * fall)
    // Pelvis hits first. The shoulders trail by a tenth of a second.
    spine.rotation.set(angle - back * 1.56 + sit * 0.46 + 0.07 * bounce, 0, -0.06 * fall)
    chest.rotation.set(
      0.23 * sit + 0.045 * bounce + (wave ? 0.24 : big ? -0.061 : nova ? -0.025 : 0) * back,
      0.08 * back,
      0,
    )
    head.rotation.set(
      (brass ? 0.46 : wave ? 0.36 : big ? -0.25 : nova ? 0.025 : crane ? 0.056 : 0.15) * back + 0.29 * sit + 0.26 * bounce,
      -0.36 * back,
      0.05 * back,
    )
    spine.rotateX((high ? -.22 : low ? .2 : .41) * recoil + .072 * effort)
    chest.rotateY(-.37 * twist + .052 * reach)
    chest.rotateX(.047 * breath + .157 * effort)
    head.rotateX((high ? -.43 : .19) * recoil + .23 * effort + .045 * breath)
    head.rotateY(-.49 * twist + .13 * lift * sin(restTime * 2.14))
    if (wave) byName.Knot.rotation.set(1.38 * back, 0.4 * back, 0)
    if (nova) {
      byName.Tie.rotation.set(0, 2.24 * back, 0)
      byName.Plume.rotation.set(-0.35 * back, 0, 0)
      byName.Ends.rotation.set(-0.17 * back, 0, 0)
    }
    top.updateMatrixWorld(true)
    for (let i = 0; i < 2; i++) {
      const { s, leg, arm } = sides[i]
      const fling = rising ? 0 : pulse(t, 0.04, 0.35, 0.41, 0.72)
      const stretch = fall * (1 - sit * 0.66)
      const straight = s > 0
      const z = mix(depth * s, straight ? 0.698 : 0.507, stretch) - 0.09 * bounce
      // The outward-rolled heel and the tucked heel rest on different edges.
      const heel = big
        ? straight
          ? 0.208
          : 0.219
        : wave
          ? straight
            ? 0.151
            : 0.173
          : boxer
            ? straight
              ? 0.13
              : 0.159
            : nova
              ? straight
                ? 0.132
                : 0.146
              : straight
                ? 0.128
                : 0.142
      const h = mix(sole, heel, stretch) + (straight ? 0.219 : 0.062) * fling + (straight ? 0.052 : 0.018) * bounce
      leg.goal.set(s * (width + 0.059 * stretch), h, z)
      leg.pole.set(s * (0.34 + stretch * (straight ? 0.39 : 1.25)), sin(angle), cos(angle))
      leg.solve()
      leg.orient(-(straight ? 1.38 : 0.87) * stretch, s * (0.22 + 0.41 * stretch), s * 0.23 * stretch)
      const spread = straight ? (big ? 1.04 : wave ? 0.66 : 0.737) : big ? 0.59 : 0.364
      arm.goal.set(
        s * mix(width, spread, fall),
        mix(1.36, big ? 0.182 : wave ? 0.13 : boxer ? 0.111 : 0.086, back) +
          fling * (straight ? 0.23 : 0.062) -
          sit * (straight ? 0.32 : 0.52),
        mix(0.28, straight ? -0.64 : -0.139, fall) + sit * (straight ? 0.53 : 0.12),
      )
      arm.goal.y = Math.max(
        big ? 0.18 : wave ? 0.115 : boxer ? 0.095 : 0.052,
        arm.goal.y - (nova || crane ? 0.032 : boxer ? 0.018 : wave ? 0.015 : 0) * back,
      )
      if (!straight) {
        arm.goal.y += .112 * reach + .022 * lift * (1 + sin(restTime * 3.65 - .81))
        arm.goal.x += .107 * reach
        arm.goal.z -= .09 * effort
      } else arm.goal.y += .042 * lift * (1 + cos(restTime * 2.54))
      arm.pole.set(s * 0.8, -0.88 + back, -0.4 + 0.92 * back)
      arm.solve(Math.min(1, fall * 2 + sit))
      arm.hold(0.85, 0.2, fall)
    }
  }

  function stepBack(t: number, s: number) {
    return s < 0 ? ease(t,.12,.52) : ease(t,.51,.98)
  }
  function fitStance(back: number, t: number) {
    top.updateMatrixWorld(true)
    let drop = 0
    for (const {s,leg} of sides) {
      point(leg.upper, v)
      const k = stepBack(t, s)
      const vertical = Math.sqrt(Math.max(0, (leg.a + leg.b - .004)**2 - (s*width - v.x)**2 - (s*depth - back*k - v.z)**2))
      drop = Math.max(drop, v.y - vertical - sole - .21 * sin(k * Math.PI) * back)
    }
    if (drop > 0) {
      hip.position.y -= drop
      top.updateMatrixWorld(true)
    }
  }

  // The rear foot takes the weight, then the lead foot comes with it.
  // Keep the planted foot in the same place while the hips travel.
  function recover(t: number, lost: boolean) {
    const strength = root.userData.reducedMotion ? .58 : 1
    const breath = sin(4.2 * t) * strength
    // Clear the rival before folding forward. Keep the chest over the
    // knees once the trailing and leading feet have both landed.
    const back = lost ? .46 : .37
    const sink = lost ? ease(t, .96, 1.64) : 0
    const step = ease(t, .16, .89)
    const dip = .055 * sin(step * Math.PI)
    hip.position.set(.035 * strength * sin(t * 3.7), tall(.816) - .148 * sink - dip + .018 * breath, -.04 - step * back)
    hip.rotation.set(.05 + .12 * sink, .094 * cos(t*3), 0)
    spine.rotation.set(.09 + .39 * sink + .064 * breath, -.12, .045 * sin(3*t))
    chest.rotation.set(.115 * sink + .055 * breath, .13 * cos(t*2.43), 0)
    head.rotation.set(.13 + .23 * ease(t,.45,1.06) - .085 * breath - .2*sink, .12*sin(t*2.7), -.11*sink)
    fitStance(back, t)
    for (const {s,leg,arm} of sides) {
      const k = stepBack(t, s)
      const lift = sin(k * Math.PI) * back
      plant(leg, s, s*width, sole + .21 * lift, s*depth - back*k, .56*lift)
      point(leg.lower,v)
      const relax = ease(t,.24,1.12)
      hand(arm, s, mix(s * (big ? .48 : .275), v.x, sink),
        mix(1.35 - relax * (.39 + s * .122) + breath * .047, v.y + .135, sink),
        mix(.29 - .15 * relax - step * back, v.z - .06, sink))
    }
  }

  function perform(emote: Emote, t: number, dt: number) {
    begin(emote, 0, (t / animations[0].duration) % 1, dt)
    if (emote === 'fallen') {
      floorPose(1, false, t + .19)
      finish(dt, .15)
      return
    }
    if (emote === 'recover' || emote === 'defeat') {
      recover(t, emote === 'defeat')
      finish(dt, .26)
      return
    }
    if (emote === 'walkout') {
      clock = t
      gait(dt, 1.25, 0, 1, true, false)
      finish(dt, 0.18)
      return
    }
    const bow = emote === 'bow',
      win = emote === 'victory',
      taunt = emote === 'taunt'
    const a = ease(t, 0, 0.52),
      effort = win ? pulse(t % 3.72, 1.92, 2.63, 2.92, 3.64) * (root.userData.reducedMotion ? .26 : .62) : 0,
      b = ease(t, .22, .94) * (1 - effort),
      roll = sin(t * 3.7)
    const dip = bow ? pulse(t, 0, 0.62, 1.26, 1.96) : crane ? pulse(t, 0.39, 0.95, 1.31, 1.88) : 0
    const swagger = taunt ? sin(t * 4.6) : roll * 0.25
    spine.rotateX((bow ? 0.65 : 0.39) * dip - (big ? 0.18 : 0.074) * a)
    head.rotateX(0.32 * dip - 0.16 * b)
    chest.rotateY(a * (wave ? 0.37 * roll : boxer ? -0.24 : nova ? 0.26 : 0.09 * swagger))
    hip.position.y -= .048 * dip
    if (win) {
      const k = root.userData.reducedMotion ? .55 : 1
      hip.position.x += k * .049 * sin(2.5 * t)
      hip.position.y += .018 * roll * k - .056 * effort
      spine.rotateX(.21 * effort + .061 * roll * k)
      chest.rotateZ((dragon || nova ? -.12 : .072) * sin(t * 2.5 - .4) * k)
      head.rotateY(.21 * sin(t * 1.82) * k)
      head.rotateX(.28 * effort - .074 * roll * k)
    }
    if (win) fitStance(0, t)
    else top.updateMatrixWorld(true)
    for (let i = 0; i < 2; i++) {
      const { s, leg, arm } = sides[i]
      plant(leg, s, s * width, sole, s * depth)
      let x = 0.26 * s,
        y = 1.3,
        z = 0.37
      if (dusk && emote === 'victory') {
        // One hand lifts the moon, the other rests low behind the hip.
        x = s > 0 ? 0.24 + 0.05 * roll : -0.36
        y = s > 0 ? 1.25 + 0.92 * b : 1.25 - 0.26 * b
        z = s > 0 ? 0.3 - 0.16 * b : 0.3 - 0.36 * b
      } else if (dusk && !bow) {
        x = s * (taunt ? 0.23 : 0.42 - 0.36*b)
        y = taunt ? 1.33 + s*0.22*swagger : 1.23 + s*0.13
        z = taunt ? 0.55 : 0.44
      } else if (pollen && !bow) {
        x = s * (taunt ? 0.58 : 0.54 + 0.12 * cos(t*3 + s))
        y = taunt ? 1.27 + 0.3*s*swagger : 1.62 + 0.15*roll*s
        z = 0.19
      } else if (brass && !bow) {
        x = s * (taunt ? 0.37 + 0.17 * swagger : 0.69)
        y = taunt ? 1.07 : 1.24 + 0.37 * b
        z = 0.34
      } else if (rime && !bow) {
        x = s * (taunt ? 0.2 : 0.25 + 0.36 * b)
        y = taunt ? 1.5 + s * 0.11 * swagger : 1.3 + s * 0.59 * b
        z = taunt ? 0.35 + 0.1 * swagger : 0.14
      } else if (ninja && !bow) {
        // the seal of two hands; in a taunt one hand calls the rival closer
        x = taunt && s > 0 ? 0.16 : s * mix(0.3, 0.035, b)
        y = taunt && s > 0 ? 1.3 + 0.07 * swagger : 1.25 + s * 0.06 * b
        z = taunt && s > 0 ? 0.52 + 0.07 * swagger : 0.31
      } else if (dragon && !bow) {
        if (s > 0) {
          x = taunt ? 0.12 : 0.36
          y = taunt ? 1.33 + 0.1 * swagger : 1.3 + 0.84 * b
          z = taunt ? 0.55 + 0.06 * swagger : 0.3 - 0.18 * b
        } else {
          x = taunt ? -0.2 : -0.36
          y = taunt ? 1.22 : 0.98
          z = taunt ? 0.26 : 0.12
        }
      } else if (agent && !bow) {
        // he sets his tie, the other hand rests on the waistcoat
        x = s > 0 ? (taunt ? 0.12 : 0.02 + 0.012 * sin(t * 7)) : -0.14
        y = s > 0 ? (taunt ? 1.24 + 0.05 * swagger : 1.36) : 1.02
        z = s > 0 ? (taunt ? 0.5 : 0.24) : 0.25
      } else if (bow) {
        x = s * (big ? 0.53 : 0.24)
        y = 0.88 + 0.11 * s
        z = 0.19 + 0.18 * dip
      } else if (boxer) {
        if (taunt) {
          x = s * 0.19
          y = 1.4 + s * 0.12 * swagger
          z = 0.24 + 0.16 * abs(swagger)
        } else if (s < 0) {
          x = -0.4
          y = 1.31 + 0.81 * b
          z = 0.32 - 0.21 * b
        }
      } else if (wave) {
        x = s * (0.25 + 0.49 * b)
        y = 1.27 + s * 0.3 * roll
        z = 0.18 + 0.15 * cos(t * 3.7)
      } else if (nova) {
        x = s > 0 ? 0.48 : -0.25
        y = s > 0 ? 1.37 + b * (taunt ? 0.19 * swagger : 0.5) : 1
        z = s > 0 && taunt ? 0.54 : 0.14
      } else if (big) {
        x = s * (0.19 + 0.44 * b)
        y = 1.25 + b * (taunt ? 0.24 * swagger : 0.58)
        z = 0.48 - 0.29 * b
      } else {
        x = s * (0.68 - 0.6 * b)
        y = 1.43 - 0.14 * b - 0.31 * dip
        z = 0.4 + 0.21 * dip
      }
      if (win) {
        x += s * (.043 * roll - .105 * effort)
        y += .05 * sin(3.7*t - .5*s) - (agent || ninja ? .065 : .145) * effort
        z += .1 * effort + .032 * cos(3*t + s)
      }
      hand(arm, s, x, y, z, a, big ? 1.42 : 0.58)
      arm.hold(bow ? 0.1 : rest, 0, a)
    }
    finish(dt, 0.24)
  }

  function update(state: FighterState, other: FighterState | null, dt: number, rival?: FighterView) {
    opponent = rival
    const { pos, yaw, mode, modeTime, modeDuration, guarding, attack, vel, grounded } = state
    root.position.copy(pos)
    root.rotation.set(0, yaw, 0)
    const struck = mode === 'stun' || mode === 'down'
    if (struck && (modeTime < lastTime || (last !== 'stun' + blows && last !== 'down' + blows))) {
      blows++
      shiver = 1
      stood.copy(pos)
    }
    lastTime = struck ? modeTime : 1e9
    if (struck) {
      const x = pos.x - stood.x,
        z = pos.z - stood.z
      shove.set(x * cos(yaw) - z * sin(yaw), 0, x * sin(yaw) + z * cos(yaw)).clampLength(0, 0.55)
      // While the picture holds, the body trembles from the force.
      if (dt === 0 && modeTime < 0.07) {
        const k = 0.03 * shiver * (0.5 + state.hitForce)
        root.position.x += k * sin(shiver * 95) * cos(yaw)
        root.position.z -= k * sin(shiver * 95) * sin(yaw)
        shiver *= 0.87
      }

    }
    if (mode === 'lose' && state.hp <= 0) {
      begin('down', 0, 0, dt)
      floorPose(1, false)
      finish(dt)
      return
    }
    if (mode === 'win' || mode === 'lose') {
      perform(mode === 'win' ? 'victory' : 'defeat', modeTime, dt)
      return
    }
    const u = clamp(modeTime / Math.max(0.001, modeDuration))
    const speed = Math.hypot(vel.x, vel.z),
      c = cos(yaw),
      sn = sin(yaw)
    const dx = (vel.x * c - vel.z * sn) / Math.max(0.01, speed),
      dz = (vel.x * sn + vel.z * c) / Math.max(0.01, speed)
    const charging = state.charge >= 0 && mode === 'free' && !attack
    const key = attack
      ? attack.move + attack.clip
      : mode !== 'free'
        ? struck ? mode + blows : mode
        : charging
          ? 'load'
          : guarding
            ? 'guard'
            : grounded
              ? 'free'
              : 'jump'
    const clip = attack?.move === 'cross' && straight ? straight : attack?.clip ?? (guarding ? def.guardClip : def.stanceClip)
    begin(
      key,
      clip,
      attack?.u ?? (guarding ? 0.45 : (clock / animations[0].duration) % 1),
      dt, state, other,
    )
    const decay = 1 - Math.exp(-dt * 14)
    if (guarding && speed - priorSpeed > 0.42) shock = 0.94
    lean = clamp((lean + (speed - priorSpeed) * 0.42) * Math.exp(-dt * 8), -1, 1)
    priorSpeed = speed
    land = air && grounded ? 1 : land * Math.exp(-dt * 13)
    air = !grounded
    shock *= Math.exp(-dt * 12)
    if (other) {
      const x = other.pos.x - pos.x,
        z = other.pos.z - pos.z
      sway = mix(sway, clamp(Math.atan2(x * c - z * sn, x * sn + z * c), -0.6, 0.6), decay)
      head.rotateY(sway)
      head.rotateX(
        clamp((pos.y - other.pos.y + (big ? 0.17 : other.id === 'basalt' ? -0.17 : 0)) * 0.44, -0.32, 0.32),
      )
    }
    if (!attack) {
      lastAttack = applied = null
      locked = prepared = false
    }
    if (typeof attack?.clip === 'string') recorded(state, other)
    else if (attack) strike(state, other)
    else if (mode === 'stun' || mode === 'grabbed') hurt(state, u)
    else if (mode === 'down' || mode === 'rising') floorPose(u, mode === 'rising', Math.max(0, modeTime - .61), state)
    else if (charging) charge(0.18 + 0.82 * ease(state.charge), dt, speed, dx, dz)
    else if (mode === 'dodge' || !grounded) {
      const slide = mode === 'dodge'
      const amount = slide ? sin(Math.PI * u) : ease(pos.y, 0, 0.38)
      hip.position.y -= slide ? 0.23 * amount : 0
      spine.rotateX((slide ? 0.39 * dz : 0.13) * amount)
      spine.rotateZ(-dx * 0.39 * amount)
      top.updateMatrixWorld(true)
      for (let i = 0; i < 2; i++) {
        const { s, leg } = sides[i]
        plant(
          leg,
          s,
          s * width + dx * s * 0.18 * amount,
          sole + (slide ? 0.06 : 0.25 + 0.14 * s) * amount,
          s * depth + dz * s * 0.11 * amount,
          0.62 * amount * (slide ? 0 : 1),
        )
      }
    } else {
      if (guarding) {
        spine.rotateX(0.095 - 0.26 * shock)
        head.rotateX(0.1 - 0.17 * shock)
        hip.position.y -= 0.04 * shock
      }
      if (brass && other) {
        // Keep the brim above the rival's guard at minimum spacing.
        const distance = Math.hypot(pos.x-other.pos.x, pos.z-other.pos.z)
        spine.rotateX(-.16 * ease(distance, 1.14, .82))
      }
      gait(dt, speed, dx, dz, false, guarding, state.sprinting)
    }
    if (attack && other && rival) target(state, other, rival)
    // A running attack crosses a much larger distance from the last pose.
    const blend = attack ? (attack.move === 'dash' ? .1 : typeof attack.clip === 'string' ? .088 : .069)
      : mode === 'stun' ? .043 : stanceBlend
    finish(dt, blend, !!lite && mode === 'free' && !attack && !other?.attack)
  }
  function pose(clip: number | string, u: number, dt: number) {
    begin('pose' + clip, clip, u, dt)
    if (typeof clip === 'string') {
      mid.x -= MOTIONS[clip].side * mover.leg * u
      mid.z -= MOTIONS[clip].end * mover.leg * u
      mover.seat(hip, mid, turn)
    }
    finish(dt, 0.1)
  }
  function socket(name: Socket, out: T.Vector3) {
    if (name.startsWith('fist')) return sides[name === 'fistR' ? 1 : 0].arm.end(out)
    return point(byName[sockets[name]], out)
  }
  function dispose() {
    if (idle !== undefined) window.cancelIdleCallback(idle)
    opponent = undefined
    root.removeFromParent()
    mesh.geometry.dispose()
    look.dispose()
    look.depth.dispose()
    mesh.skeleton.dispose()
  }
  root.updateMatrixWorld(true)
  return { id, root, get contact() { return reach ? probe.seam : null }, perform, update, pose, socket, capture, apply, setFlash, setVeil, dispose }
}
