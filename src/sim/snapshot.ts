import type { FighterState, MatchConfig, MatchState } from '../contract'
import { FIGHTERS } from '../data'

// Object fields come from fixed object literals. JSON numbers round-trip as
// binary64, except negative zero, which matters to atan2. Reserve one string
// for that value (no rule uses "-0" as a name). Never silently map NaN to null.
export function encode(value: unknown) {
  return JSON.stringify(value, (_, v) => {
    if (typeof v === 'number' && !Number.isFinite(v)) throw new RangeError('Non-finite fight state')
    return Object.is(v, -0) ? '-0' : v
  })
}

export function decode(text: string) {
  return JSON.parse(text, (_, v) => v === '-0' ? -0 : v)
}

export function fingerprint(text: string) {
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)
  return hash >>> 0
}

const within = (n: number, min: number, max: number) => Number.isFinite(n) && n >= min && n <= max
const count = (n: number) => Number.isInteger(n) && within(n, 0, 1e6)

// Validate a parsed snapshot before changing live objects. Matching the fixed
// keys also rejects unexpected fields, including prototype properties.
export function sameShape(value: any, template: any): boolean {
  if (typeof template === 'number') return within(value, -1e6, 1e6)
  if (!template || typeof template !== 'object') return typeof value === typeof template
  if (!value || typeof value !== 'object' || Array.isArray(template) !== Array.isArray(value)) return false
  const keys = Object.keys(template)
  return Object.keys(value).length === keys.length &&
    keys.every(k => Object.hasOwn(value, k) && sameShape(value[k], template[k]))
}

const vector = { x: 0, y: 0, z: 0 }
function validFighter(f: FighterState, template: FighterState) {
  if (!f || f.id !== template.id || f.side !== template.side ||
      !within(f.hp, 0, 100) || !within(f.stamina, 0, 100) || !within(f.energy, 0, 100) ||
      !within(f.charge, -1, 1) || !count(f.combo) ||
      !['free','attack','stun','grabbed','down','rising','dodge','win','lose'].includes(f.mode) ||
      !['high','mid','low','throw','quake'].includes(f.hitKind)) return false
  const { attack: h, bloom, ...rest } = f
  const { attack: _h, bloom: _b, ...base } = template
  if (!sameShape(rest, base) || !sameShape(f.pos, vector) || !sameShape(f.vel, vector)) return false
  if (bloom !== undefined && !sameShape(bloom, { x: 0, z: 0, age: 0 })) return false
  if (h === null) return f.mode !== 'attack'
  const moves = FIGHTERS[f.id].moves
  if (f.mode !== 'attack' || !within(f.modeDuration, 0.01, 60) ||
      !h || typeof h.move !== 'string' || !Object.hasOwn(moves, h.move)) return false
  const move = moves[h.move]
  return h.slot === move.slot && h.clip === move.clip && h.hit === move.hit &&
    within(h.power, 0, 1) && count(h.chain) &&
    sameShape(h, { slot: '', move: '', clip: move.clip, travel: 0, u: 0, hit: 0, power: 0, star: false, chain: 0, connected: false })
}

export function validState(s: MatchState, template: MatchState, config: MatchConfig) {
  if (!s || !['intro','fight','ko','roundEnd','matchEnd'].includes(s.phase) ||
      ![null,0,1].includes(s.winner) || !count(s.round) || !s.round ||
      !within(s.clock, 0, config.roundSeconds) || !Array.isArray(s.wins) || s.wins.length !== 2 ||
      !s.wins.every(count) || !Array.isArray(s.fighters) || s.fighters.length !== 2) return false
  const { fighters, winner, ...rest } = s
  const { fighters: _f, winner: _w, ...base } = template
  return sameShape(rest, base) && fighters.every((f, j) => validFighter(f, template.fighters[j]))
}
