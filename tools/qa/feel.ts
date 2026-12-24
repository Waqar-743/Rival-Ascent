import { createInput } from '../../src/sim/input'
import { createMatch } from '../../src/sim/index'
import { neutral } from '../../src/sim/cpu'
import { FIGHTER_ORDER as ids } from '../../src/data'
import assert from 'node:assert/strict'
let time = 0
const events: any = {}
const input = createInput({
  performance: { now: () => time },
  navigator: {},
  addEventListener: (k: string, f: any) => (events[k] = f),
} as any)
for (const [ms, x, expected] of [
  [0, 1, false],
  [249, 0.96, false],
  [250, 0.97, false],
  [499, 0.97, false],
  [500, 0.9, true],
  [800, 0.85, true],
  [801, 0.84, false],
  [802, 1, false],
  [1052, 1, true],
] as const) {
  time = ms
  input.touch.stick(x, 0)
  assert.equal(input.read(0).sprint, expected)
  assert.equal(input.read(1).sprint, false)
}
events.blur()
assert.equal(input.read(0).sprint, false)
function fight(i = 0, j = 1, level?: 0 | 4, seed = 1) {
  const m = createMatch({
    fighters: [ids[i], ids[j]],
    arena: 'shrine',
    target: 1,
    roundSeconds: 60,
    mode: level === undefined ? 'versus' : 'cpu',
    difficulty: level ?? 0,
    seed,
  })
  while (m.state.phase === 'intro') m.step(neutral(), 0)
  return m
}
for (let j = 0; j < 360; j++) {
  const m = fight(),
    yaw = (j * Math.PI) / 180
  m.step({ ...neutral(), x: 1 }, yaw)
  const v = m.state.fighters[0].vel
  assert.ok(v.x * Math.cos(yaw) - v.z * Math.sin(yaw) > 0.15)
}
for (const ms of [0, 8, 50, 112, 608, 617, 725, 733, 850]) {
  const m = fight()
  for (const type of ['keydown', 'keyup']) {
    events[type]({ type, code: 'KeyD', preventDefault() {} })
    if (type === 'keydown') for (let j = 0; j < Math.round(ms * 0.12); j++) m.step(input.read(0), 0)
  }
  m.step(input.read(0), 0)
  const a = m.state.fighters[0].attack
  assert.equal(a?.slot, 'kick')
  console.log(ms, a?.star)
}
for (let i = 0; i < 5; i++) {
  const result = []
  for (const ms of [120, 150, 180, 200, 250]) {
    const m = fight(i),
      [a, b] = m.state.fighters
    a.pos.x = -0.46
    b.pos.x = 0.46
    let heavy = false
    for (let j = 0; j < 240; j++) {
      m.step({ ...neutral(), punch: [0, Math.round(ms * 0.12), Math.round(ms * 0.24)].includes(j) }, 0)
      if (a.attack?.slot === 'heavy') heavy = true
    }
    result.push(+heavy)
  }
  console.log(ids[i], result)
}
for (const level of [0, 4] as const)
  for (const key of ['punch', 'kickReleased', 'low']) {
    let wins = 0
    for (let n = 0; n < 100; n++) {
      const m = fight(n % 5, Math.floor(n / 5) % 5, level, ((n + 1) * 2654435761) >>> 0),
        [a, b] = m.state.fighters
      for (let j = 0; m.state.phase === 'fight'; j++) {
        const x = b.pos.x - a.pos.x,
          z = b.pos.z - a.pos.z,
          d = Math.hypot(x, z)
        m.step({ ...neutral(), x: x / d, y: -z / d, [key]: d < 1.2 && j % 20 === 0 }, 0)
      }
      wins += +(m.state.winner === 0)
    }
    console.log(level, key, wins)
  }
