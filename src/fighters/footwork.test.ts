import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import type { FighterView } from '../contract'
import { FIGHTERS, FIGHTER_ORDER } from '../data'
import { createMatch } from '../sim'
import { neutral } from '../sim/cpu'
import { ELBOW, WRIST_BEND, WRIST_SIDE } from './limb'
import { Footwork } from './footwork'

test('movement starts on input and planted targets stay fixed through changes of gait and facing', () => {
  for (const id of FIGHTER_ORDER) {
    const match = createMatch({
      mode: 'versus', difficulty: 2, fighters: [id, 'tide'], target: 1,
      roundSeconds: 90, arena: 'shrine', seed: 17,
    })
    const actor = match.state.fighters[0]
    const gait = new Footwork(id, .21, .22)
    const input = neutral()
    while (match.state.phase === 'intro') match.step(input, 0)
    const contacts = [0, 0]
    const last = gait.feet.map(() => ({ x: 0, z: 0, down: false }))
    for (let frame = 0; frame < 240; frame++) {
      input.x = frame === 0 || frame >= 153 ? 0 : frame < 48 ? 1 : -1
      input.y = frame >= 153 && frame < 204 ? 1 : 0
      input.sprint = frame >= 48 && frame < 94
      input.guard = frame >= 120 && frame < 180
      match.step(input, 0)
      match.step(input, 0)
      const { pos, vel, yaw, sprinting, guarding } = actor
      const c = Math.cos(yaw), sn = Math.sin(yaw), speed = Math.hypot(vel.x, vel.z)
      gait.update(1 / 60, pos.x, pos.z, yaw, speed, (c * vel.x - sn * vel.z) / (speed || 1),
        (sn * vel.x + c * vel.z) / (speed || 1), sprinting, guarding, false)
      if (frame === 1) assert.ok(gait.feet.some(f => f.lift > .015), id)
      for (const [i, foot] of gait.feet.entries()) {
        const x = pos.x + c * foot.localX + sn * foot.localZ
        const z = pos.z - sn * foot.localX + c * foot.localZ
        const down = foot.lift === 0
        if (down && last[i].down) {
          assert.ok(Math.hypot(x - last[i].x, z - last[i].z) < 1e-6, id)
          contacts[i]++
        }
        last[i] = { x, z, down }
      }
    }
    assert.ok(contacts.every(n => n > 60), id)
    assert.ok(last.every(f => f.down), id)
  }
})

test('walkout plants alternate on the dust cues and stay fixed until toe-off', () => {
  for (const id of FIGHTER_ORDER) {
    const gait = new Footwork(id, .21, .22)
    const interval = gait.style.stride / 2.5
    for (let i = 0; i < 4; i++) {
      const foot = gait.feet[i % 2]
      gait.entrance(i * interval)
      const start = foot.localZ
      assert.ok(foot.lift < 1e-6)
      gait.entrance((i + .9) * interval)
      assert.ok(Math.abs(foot.localZ + .9 * interval * 1.25 - start) < 1e-6, id)
      assert.ok(gait.feet[1 - i % 2].lift > .02, id)
    }
  }
})

test('idle adjusts footing periodically unless reduced motion is enabled', () => {
  for (const quiet of [false, true]) {
    const gait = new Footwork('ember', .21, .22)
    let peak = 0
    for (let i = 0; i < 180; i++) {
      gait.update(1 / 60, 0, 0, 0, 0, 0, 0, false, false, quiet)
      peak = Math.max(peak, gait.feet[0].lift)
    }
    assert.equal(peak > .03, !quiet)
  }
})

test('steady steps repeat within a frame at 30 and 60 Hz', () => {
  for (const hz of [30, 60]) for (const id of FIGHTER_ORDER) for (const run of [false, true]) {
    const gait = new Footwork(id, .21, .22)
    const speed = FIGHTERS[id].speed * (run ? 1.94 : 1)
    const periods: number[] = []
    let last = 0
    for (let i = 0; i < 6 * hz; i++) {
      const old = gait.feet[0].progress
      gait.update(1 / hz, 0, speed * i / hz, 0, speed, 0, 1, run, false, false)
      if (i < hz || old === 1 || gait.feet[0].progress !== 1) continue
      if (last) periods.push(i - last)
      last = i
    }
    assert.ok(periods.length >= 5, id)
    const mean = periods.reduce((a,b) => a+b) / periods.length
    assert.ok(periods.every(p => Math.abs(p - mean) <= 1), id + ' ' + periods)
    if (run) assert.ok(Math.abs(mean - 120 * hz / gait.style.cadence) < .5, id)
  }
})

// Use the shipping armatures and move clips. Only image decoding is stubbed.
// Vite resolves the same GLB and binary URL imports as the game, without a port.
test('rendered limbs through a run, turn, stop, guard and running punch', async context => {
  const { createServer } = await import('vite')
  Object.assign(globalThis, { window: globalThis, self: globalThis })
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, hmr: false, watch: null },
    logLevel: 'error', plugins: [{
      name: 'pose-assets', enforce: 'pre',
      load(id) {
        if (id.endsWith('/src/assets.ts')) return `
          import { readFileSync } from 'node:fs'
          export const loadBytes = async url => new Uint8Array(readFileSync(url.split('?')[0].slice(1)))
          export const bitmap = async () => ({ width:1024, height:1024, close() {} })
          export const measured = () => {}
        `
      },
    }],
  })
  try {
    const { loadFighter } = await server.ssrLoadModule('/src/fighters/index.ts') as typeof import('./index')
    const { Footwork: Gait } = await server.ssrLoadModule('/src/fighters/footwork.ts') as typeof import('./footwork')
    let gait: Footwork
    const update = Gait.prototype.update
    context.mock.method(Gait.prototype, 'update', function (this: Footwork, ...args: Parameters<typeof update>) {
      gait = this
      update.apply(this, args)
    })
    for (const id of FIGHTER_ORDER) {
      const view = await loadFighter(id, { lite: 1 })
      for (const hz of [30, 60]) checkMotion(view, hz, () => gait)
      view.dispose()
    }
  } finally { await server.close() }
})

function checkMotion(view: FighterView, hz: number, current: () => Footwork) {
  const id = view.id
  view.root.userData.prepareFight()
  const match = createMatch({ mode:'versus', difficulty:1, fighters:[id,'tide'], target:2, roundSeconds:90, arena:'shrine', seed:17 })
  const a = match.state.fighters[0], b = match.state.fighters[1], input = neutral()
  while (match.state.phase === 'intro') match.step(input, 0)
  a.pos.x = -4
  b.pos.x = 5
  const chains = [-1, 1].flatMap(s => [['Arm','Fore','Fist'], ['Thigh','Shin','Foot']].map(names =>
    names.map(name => view.root.getObjectByName(name+s)!)))
  const previous = new Map<T.Object3D, { dir: T.Vector3, velocity: T.Vector3 }>()
  const planted = new Map<T.Object3D,T.Vector3>()
  let attacked = false, guarded = false, max = 0, accel = 0, elbow = 0
  for (let i = 0; i < 4 * hz; i++) {
    const t = i / hz
    input.sprint = t >= .5 && t < 1.6 || t > 2.7
    input.x = t < 1.1 || t > 2.7 ? 1 : t < 1.6 ? -1 : 0
    input.y = t >= 1.1 && t < 1.6 ? 1 : 0
    input.guard = t >= 2 && t < 2.5
    input.punch = i === Math.round(3.35 * hz)
    for (let j = 0; j < 120 / hz; j++) {
      match.step(input, 0, neutral())
      input.punch = false
    }
    attacked ||= !!a.attack
    guarded ||= a.guarding
    view.update(a, b, 1 / hz)
    for (const [upper, lower, tip] of chains) {
      const point = (node: T.Object3D) => new T.Vector3().setFromMatrixPosition(node.matrixWorld)
      const high = point(lower).sub(point(upper)).normalize(), low = point(tip).sub(point(lower)).normalize()
      if (upper.name.startsWith('Arm')) {
        elbow = Math.max(elbow, high.angleTo(low))
        const roll = view.root.getObjectByName('Roll' + lower.name)!
        const wrist = roll.quaternion.clone().invert().multiply(tip.quaternion)
        const axis = tip.position.clone().normalize()
        const hinge = new T.Vector3(...view.root.children[0].userData.hinge[upper.name])
        const thumb = hinge.cross(axis).normalize()
        const side = axis.clone().cross(thumb)
        const hand = axis.clone().applyQuaternion(wrist)
        const deviation = Math.asin(hand.dot(thumb))
        const bend = Math.atan2(-hand.dot(side), hand.dot(axis))
        assert.ok(Math.abs(deviation) <= WRIST_SIDE + .0001 && Math.abs(bend) <= WRIST_BEND + .0001, id)
      } else {
        const gait = current()
        const foot = gait.feet[tip.name.includes('-') ? 0 : 1]
        if (gait.active && !foot.lift) {
          const anchor = planted.get(tip), p = point(tip)
          // Allow half a millimetre for the quantised bind pose.
          if (anchor) assert.ok(Math.hypot(p.x - anchor.x, p.z - anchor.z) < .0005, id + ' ' + t)
          if (!anchor) planted.set(tip, p)
        } else planted.delete(tip)
      }
      for (const [bone, dir] of [[upper, high], [lower, low]] as const) {
        const old = previous.get(bone)
        const velocity = new T.Vector3()
        if (old) {
          velocity.crossVectors(old.dir, dir).normalize().multiplyScalar(old.dir.angleTo(dir) * hz)
          max = Math.max(max, velocity.length())
          accel = Math.max(accel, velocity.distanceTo(old.velocity) * hz)
        }
        previous.set(bone, { dir, velocity })
      }
    }
  }
  // World space includes the 17 rad/s facing pivot on top of a 29 rad/s
  // wind-up. Keep even the fastest turn below a quarter revolution per
  // 30 Hz frame. A reversal of the full wind-up in one sample is a snap.
  assert.ok(max < 47, id + ' angular velocity ' + max)
  assert.ok(accel < 58 * hz, id + ' angular acceleration ' + accel)
  assert.ok(elbow <= ELBOW + .0001, id + ' elbow ' + elbow)
  assert.ok(guarded && attacked, id)
}
