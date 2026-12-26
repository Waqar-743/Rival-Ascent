/** Fights won and lost with every fighter against the computer. Stays on this device. */
import type { FighterId, Match, ResultInfo } from './contract'
import { FIGHTER_ORDER } from './data'

export interface Score {
  id: FighterId
  won: number
  lost: number
  /** Wins in a row now, and the longest row so far. */
  row: number
  best: number
}
const SAVE = 'rival-ascent:record'
const count = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : 0)

/** Every fighter in the order of the roster. Anything odd in the storage counts as zero. */
export function scores(): Score[] {
  let saved: Record<string, Partial<Score> | undefined> = {}
  try {
    saved = JSON.parse(localStorage.getItem(SAVE) ?? '{}') ?? {}
  } catch { /* storage blocked or corrupt */ }
  return FIGHTER_ORDER.map((id) => {
    const s = saved[id],
      row = count(s?.row)
    return { id, won: count(s?.won), lost: count(s?.lost), row, best: Math.max(row, count(s?.best)) }
  })
}
function keep(list: Score[]) {
  try {
    localStorage.setItem(SAVE, JSON.stringify(Object.fromEntries(list.map(({ id, ...s }) => [id, s]))))
  } catch { /* fine */ }
}
export function record(id: FighterId, won: boolean) {
  const list = scores(),
    s = list.find((x) => x.id === id)!
  if (won) {
    s.won++
    s.best = Math.max(s.best, ++s.row)
  } else {
    s.lost++
    s.row = 0
  }
  keep(list)
}
export const countsForBoard = (mode: ResultInfo['mode']) => mode === 'ladder' || mode === 'single'

const recorded = new WeakSet<Match>()
/** Called at the bell, before any replay or victory film. Rematches get a new Match. */
export function recordDecision(match: Match, mode: ResultInfo['mode']) {
  const { winner, wins } = match.state
  if (!countsForBoard(mode) || winner === null || wins[winner] < match.config.target || recorded.has(match)) return
  record(match.config.fighters[0], winner === 0)
  recorded.add(match)
}

export const forget = () => keep([])
/** Most wins first, then fewest losses, then the longest row of wins. Fighters without a fight come last. */
export const ranking = (list = scores()) =>
  [...list].sort((a, b) => b.won - a.won || Number(!(a.won + a.lost)) - Number(!(b.won + b.lost)) || a.lost - b.lost || b.best - a.best)
