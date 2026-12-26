import type { Difficulty, FightChoice, FighterId } from './contract'
import { ARENA_ORDER, FIGHTER_ORDER, ladderRivals } from './data'

export type Slots = (FighterId | null)[]

export function validRivals(ids: unknown): ids is FighterId[] {
  return Array.isArray(ids) && ids.length > 0 && ids.length <= FIGHTER_ORDER.length &&
    new Set(ids).size === ids.length && ids.every(id => FIGHTER_ORDER.includes(id))
}

export function placeRival(slots: Slots, index: number, id: FighterId) {
  const from = slots.indexOf(id)
  if (from >= 0) slots[from] = slots[index]
  slots[index] = id
}

export function fillRivals(slots: Slots) {
  const pool = FIGHTER_ORDER.filter(id => !slots.includes(id))
  return slots.map(id => id ?? pool.splice(Math.floor(Math.random() * pool.length), 1)[0])
}

export function createLadder(cfg: FightChoice) {
  return {
    index: 0,
    rivals: validRivals(cfg.rivals) ? [...cfg.rivals] : ladderRivals(cfg.player),
    arena: ARENA_ORDER.indexOf(cfg.arena),
  }
}
export type Ladder = ReturnType<typeof createLadder>

export function finalDifficulty(difficulty: Difficulty, count: number): Difficulty {
  return count === 1 ? difficulty : Math.min(4, difficulty + 1) as Difficulty
}

export function ladderFight({ rivals, index, arena }: Ladder, difficulty: Difficulty) {
  return {
    rival: rivals[index],
    arena: ARENA_ORDER[(arena + index) % ARENA_ORDER.length],
    difficulty: index === rivals.length - 1 ? finalDifficulty(difficulty, rivals.length) : difficulty,
  }
}

export function ladderResult({ index, rivals }: Ladder, won: boolean) {
  return { index, rivals, cleared: won && index === rivals.length - 1 }
}
