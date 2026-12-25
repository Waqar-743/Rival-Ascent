import test from 'node:test'
import assert from 'node:assert/strict'
import { createMatch } from './index'
import { neutral } from './cpu'
import { FIGHTER_ORDER as ids } from '../data'
import type { Difficulty } from '../contract'
test('roster and difficulty', () => {
  const count = ids.length
  assert.equal(count, 12)
  const input = neutral(),
    n = Number(process.env.SEEDS || 40)
  let steps = 0,
    seconds = 0,
    draws = 0,
    timeouts = 0
  function play(i: number, j: number, k: number, l: Difficulty, r: Difficulty) {
    const m = createMatch(
      {
        fighters: [ids[i], ids[j]],
        arena: 'shrine',
        difficulty: r,
        target: 1,
        roundSeconds: 90,
        mode: 'demo',
        seed: Math.imul(k * count * count + i * count + j + 1, 2654435761),
      },
      l,
    )
    while (m.state.phase === 'intro' || m.state.phase === 'fight') {
      m.step(input, 0)
      steps++
    }
    seconds += 90 - m.state.clock
    if (!m.state.clock) timeouts++
    if (m.state.winner === null) draws++
    return m.state.winner === null ? 0.5 : 1 - m.state.winner
  }
  const start = performance.now(),
    scores = ids.map(() => 0)
  const rows = ids.map((_, i) =>
    ids.map((_, j) => {
      let w = 0
      for (let k = 0; k < n; k++) w += play(i, j, k, 2, 2)
      scores[i] += w
      scores[j] += n - w
      return (w * 100) / n
    }),
  )
  const pct = scores.map((v) => (v * 50) / (count * n)),
    avg = seconds / (count * count * n)
  console.table(Object.fromEntries(rows.map((row, i) => [ids[i], Object.fromEntries(row.map((v,j) => [ids[j],v]))])))
  console.log({ pct, avg, draws, timeouts, ms: (performance.now() - start) / steps })
  const rates = ([0, 1, 2, 3] as const).map((l) => {
    let w = 0
    for (let k = 0; k < 150; k++) w += play(k % count, Math.floor(k / count) % count, k, (l + 1) as Difficulty, l)
    return w / 150
  })
  console.log(rates)
  assert.ok(
    avg >= 25 && avg <= 45 && pct.every((v) => v >= 42 && v <= 58) && !draws && rates.every((v) => v > 0.55),
  )
})
