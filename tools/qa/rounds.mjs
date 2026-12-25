// node tools/qa/rounds.mjs <url> [picture dir]: a film must follow every round, and the fight must go on after it.
import { launch, quick } from './browser.mjs'
import { mkdirSync } from 'node:fs'
const [url, out] = process.argv.slice(2)
if (out) mkdirSync(out, { recursive: true })
const b = await launch()
const p = await (await b.newContext({ viewport: { width: 1280, height: 720 } })).newPage()
let bad = 0
const ok = (what, good, more = '') => { if (!good) bad++; console.log(good ? 'OK ' : 'BAD', what, more) }
p.on('pageerror', (e) => ok('page error ' + e.message, false))
await p.goto(url + '#test'); await p.waitForFunction(() => window.__game?.flow === 'title', null, { timeout: 120000 }); await quick(p)
await p.keyboard.press('Enter')
const flow = () => p.evaluate(() => __game.flow)
const wait = (f, ms = 15000) => p.waitForFunction((f) => __game.flow === f, f, { timeout: ms }).then(() => true, () => false)
const shot = (name) => out && p.screenshot({ path: `${out}/${name}.jpg`, type: 'jpeg', quality: 85 })
// 'skip' presses the button, 'time' lets the clock run out, 'draw' does so with equal health
const cards = [[['ko', 'watch'], ['lost', 'skip'], ['time', 'watch']], [['draw', 'skip'], ['ko', 'skip'], ['ko', 'skip']]]
for (const [n, rounds] of cards.entries()) {
  await p.evaluate(() => __game.begin({ mode: 'single', difficulty: 0, player: 'ember', rival: 'kite', arena: 'shrine' }))
  ok('entrance', await wait('walkout', 60000)); await p.evaluate(() => __game.director.skip()); await wait('match')
  for (const [i, [how, then]] of rounds.entries()) {
    const at = `match ${n + 1} round ${i + 1} (${how}, ${then})`
    ok(at + ' starts', await p.waitForFunction(() => __game.flow === 'match' && __game.match.phase === 'fight', null, { timeout: 15000 }).then(() => true, () => false), await flow())
    ok(at + ' number', (await p.evaluate(() => __game.match.round)) === i + 1)
    ok(at + ' buttons', (await p.locator('.side').count()) === 2)
    await p.evaluate((how) => {
      const m = __game.match, [a, r] = m.fighters
      if (how === 'ko' || how === 'lost') {
        const [w, l] = how === 'ko' ? [a, r] : [r, a]
        w.pos.x = -0.5; l.pos.x = 0.45; w.pos.z = l.pos.z = 0; l.hp = 1; w.hp = 100
        Object.assign(l, { mode: 'stun', modeTime: 0, modeDuration: 2, attack: null, guarding: false, charge: -1 })
        // the blow is thrown for real, so the film has something to show
        const mv = __game.name[w.id].moves.kick
        Object.assign(w, { mode: 'attack', modeTime: 0, modeDuration: mv.duration, yaw: Math.PI / 2, attack: { slot: 'kick', move: 'kick', clip: mv.clip, travel: 0, u: 0, hit: mv.hit, power: 0, star: false, chain: 0, connected: false } })
      } else { a.hp = 60; r.hp = how === 'draw' ? 60 : 30; m.phaseTime = 59.95 }
    }, how)
    ok(at + ' film', await wait('replay', 9000), await flow())
    await p.waitForTimeout(350); await shot(`${n + 1}-${i + 1}a`)
    ok(at + ' caption', (await p.locator('.caption').innerText()).toLowerCase().includes('round ' + (i + 1)), JSON.stringify(await p.locator('.caption').innerText()))
    const last = i === rounds.length - 1, t = Date.now()
    if (then === 'watch') { await p.waitForTimeout(1700); await shot(`${n + 1}-${i + 1}b`) } else { await p.locator('[data-id=skip]').click(); await p.waitForTimeout(170); await shot(`${n + 1}-${i + 1}wipe`) }
    ok(at + (last ? ' victory' : ' goes on'), await wait(last ? 'victory' : 'match', 9000), `${Date.now() - t} ms`)
    await p.waitForTimeout(500); await shot(`${n + 1}-${i + 1}c`)
  }
  await p.evaluate(() => __game.director.skip()); ok('result page', await wait('result'))
}
console.log(bad ? bad + ' BAD' : 'ALL OK'); await b.close(); process.exit(bad ? 1 : 0)
