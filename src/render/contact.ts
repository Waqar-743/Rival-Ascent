import type { FighterState, GameEvent, MatchState } from '../contract'

export function contact(e: GameEvent) {
  return e.type === 'hit' || e.type === 'block' || e.type === 'grab' || e.type === 'parry'
}

function copyPose(s: FighterState): FighterState {
  return { ...s, pos: { ...s.pos }, vel: { ...s.vel }, hitDir: { ...s.hitDir },
    attack: s.attack && { ...s.attack }, bloom: s.bloom && { ...s.bloom } }
}

/** Rare: a crossing landed between pictures. Preserve its exact tick for
 * posing and replay without holding back input or a linked peer. */
export function contactPose(m: MatchState): MatchState {
  return { ...m, wins: [...m.wins], fighters: [copyPose(m.fighters[0]), copyPose(m.fighters[1])] }
}
