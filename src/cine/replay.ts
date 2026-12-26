import type { FighterView, GameEvent, MatchState, MoveKey } from '../contract'
// Contact is exactly 1.45 wall seconds into the shot. Ease out of
// the approach at a crawl, then accelerate continuously into recoil.
export function replayTime(t: number, lead: number, quiet: boolean) {
  const age = t - 1.45
  const slope = quiet ? .55 : .87
  if (age < 0) return lead * (age / 1.45) * (1 - slope * t / 1.45)
  if (quiet) return .46 * age
  const ramp = .19
  const u = Math.min(age / ramp, 1)
  const minimum = lead * (1 - slope) / 1.45
  return .46 * age - (.46 - minimum) * ramp * u * (1 - u / 2)
}

const capacity = 384
const track = () => ({
  pose: new Float32Array(0),
  move: null as MoveKey | null,
  u: 0,
  charge: -1,
  star: false,
  connected: false,
  bloom: { x: 0, z: 0, age: -1 },
})
export function recorder() {
  const frames = Array.from({ length: capacity }, () => ({ time: 0, actors: [track(), track()] }))
  const events = Array.from({ length: 256 }, () => ({ time: 0, event: null as GameEvent | null }))
  let count = 0,
    written = 0,
    stamped = 0,
    contact = -1,
    last = -Infinity,
    prior = -Infinity
  function reset(a: FighterView, b: FighterView) {
    count = written = stamped = 0
    contact = -1
    last = prior = -Infinity

    const sizes = [a.capture().length, b.capture().length]
    for (const f of frames)
      for (let i = 0; i < 2; i++)
        if (f.actors[i].pose.length !== sizes[i]) f.actors[i].pose = new Float32Array(sizes[i])
  }
  function push(e: GameEvent) {
    events[written++ % 256].event = e
  }
  function record(m: MatchState, views: FighterView[]) {
    if (m.time - last < 0.015 && stamped === written) return
    while (stamped < written) {
      const item = events[stamped++ % 256]
      item.time = m.time
      if (item.event?.type === 'hit') contact = m.time
    }
    if (m.time === last) return
    const f = frames[count++ % capacity]
    last = f.time = m.time
    for (let i = 0; i < 2; i++) {
      const s = m.fighters[i],
        r = f.actors[i]
      views[i].capture(r.pose)
      r.move = s.attack?.move ?? null
      r.u = s.attack?.u ?? 0
      if (s.bloom) Object.assign(r.bloom, s.bloom)
      else r.bloom.age = -1
      r.connected = !!s.attack?.connected
      r.star = !!s.attack?.star
      r.charge = s.charge
    }
  }
  function sample(time: number, views: FighterView[], emit: (e: GameEvent) => void) {
    const t = (contact < 0 ? last - 0.7 : contact) + time
    let j = count - 1
    while (j > Math.max(0, count - capacity) && frames[j % capacity].time > t) j--
    const f = frames[j % capacity],
      g = frames[Math.min(j + 1, count - 1) % capacity]
    const u = Math.max(0, Math.min(1, (t - f.time) / Math.max(0.00001, g.time - f.time)))
    for (let i = 0; i < 2; i++) views[i].apply(f.actors[i].pose, g.actors[i].pose, u)
    if (prior === -Infinity) prior = t - 0.01
    for (let i = Math.max(0, stamped - 256); i < stamped; i++) {
      const e = events[i % 256]
      if (e.time > prior && e.time <= t) emit(e.event!)
    }
    prior = t
    return f.actors
  }
  return {
    record,
    reset,
    push,
    sample,
    get lead() {
      return Math.min(.8, Math.max(0, contact - frames[Math.max(0,count-capacity) % capacity].time))
    },
    get ready() {
      return count > 1
    },
  }
}
