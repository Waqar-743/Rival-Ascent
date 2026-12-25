import type { FighterId } from '../contract'
import motions from '../fighters/moves/moves.json'

// Clip fractions are also the replay clock. The lance leaves the glove at release.
export const lanceDistance = (u: number) => 0.67 + Math.max(0, u - 0.34) * 8.5

const beats = (clip: 'red-dragon' | 'marked') => motions[clip].beats.map((b) => b.hit)
/** Quick blows of a combination, before its last one. */
export const flurry: Partial<Record<FighterId, { at: number[]; reach: number; damage: number }>> = {
  flare: { at: beats('red-dragon'), reach: 1.34, damage: 3 },
  slate: { at: beats('marked'), reach: 1.24, damage: 5 },
}
/** Before each blow of a combination the fighter closes in again: from, to, distance he wants, longest step. */
const paces = (clip: 'red-dragon' | 'marked', first: number, far: number) => {
  const blows = [...motions[clip].beats, motions[clip]]
  return blows.map((b, i): [number, number, number, number] => [i ? blows[i - 1].hit + 0.03 : first, b.hit, Math.max(0.78, b.far * 0.92), i ? 0.5 : far])
}
export const steps: Partial<Record<FighterId, [number, number, number, number][]>> = {
  flare: paces('red-dragon', 0.01, 1.15),
  slate: paces('marked', 0.23, 0.62),
}
/** The scout is out of sight in between, and stands behind the rival when the smoke opens. It covers him until he kicks. */
export const vanish = { from: 0.32, to: 0.5, safe: 0.63 }
/** How much of the body the smoke hides, 0..1. */
export const gone = (u: number) => Math.max(0, Math.min(1, (u - 0.25) / 0.07, (0.54 - u) / 0.07))
/** An open hand waits for a high or middle strike this long. */
export const parry = { from: 0.03, to: 0.24 }
