// Drives the debug app on a phone or emulator. Fingers are real Android touches (adb), the page is read over its debug socket.
//   node tools/qa/android.mjs <outdir> [serial]
// Other scripts may use: import { attach } from './android.mjs'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
export const APP = 'com.rivalascent.game.debug', PORT = 9333
export const adb = (...a) => execFileSync('adb', a.map(String), { encoding: 'utf8', maxBuffer: 1 << 28, timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export const start = () => adb('shell', 'am', 'start', '-W', '-n', APP + '/com.rivalascent.game.MainActivity')
/** Connects to the page of the running app. */
export async function attach(tries = 120) {
  let page
  for (let i = 0; !page && i < tries; i++) {
    try {
      const pid = adb('shell', 'pidof', APP)
      adb('forward', 'tcp:' + PORT, 'localabstract:webview_devtools_remote_' + pid)
      page = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === 'page' && t.url.includes('index.html'))
    } catch { /* not up yet */ }
    if (!page) await sleep(2000)
  }
  if (!page) throw new Error('the page of the app did not answer')
  const ws = new WebSocket(page.webSocketDebuggerUrl), wait = new Map(), log = []
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no })
  let n = 0
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data)
    if (d.id) { wait.get(d.id)?.(d); wait.delete(d.id) }
    else if (d.method === 'Runtime.exceptionThrown') log.push('exception: ' + (d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text))
    else if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') log.push('error: ' + d.params.args.map((a) => a.value ?? a.description).join(' '))
    else if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error') log.push('log: ' + d.params.entry.text + ' ' + (d.params.entry.url ?? ''))
  }
  ws.onclose = () => { for (const ok of wait.values()) ok({ error: { message: 'the connection to the page ended' } }); wait.clear() }
  const send = (method, params = {}) => new Promise((ok) => { if (ws.readyState !== 1) return ok({ error: { message: 'the connection to the page ended' } }); wait.set(++n, ok); ws.send(JSON.stringify({ id: n, method, params })) })
  await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable')
  /** Runs code in the page and returns its value. */
  const run = async (code) => {
    const r = await Promise.race([send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true, userGesture: true }), sleep(600000).then(() => ({ error: { message: 'the page did not answer for 10 minutes: ' + code.slice(0, 60) } }))])
    if (r.error || r.result.exceptionDetails) throw new Error(r.error?.message ?? r.result.exceptionDetails.exception?.description)
    return r.result.result.value
  }
  const until = async (code, seconds = 120) => { for (const t = Date.now(); Date.now() - t < seconds * 1000; await sleep(500)) if (await run(code)) return true; return false }
  const size = async () => { const m = [...adb('shell', 'dumpsys', 'window', 'displays').matchAll(/cur=(\d+)x(\d+)/g)][0]; return [+m[1], +m[2]] }
  /** Middle of an element in real screen pixels. A row further down in a long list is brought up first. */
  const spot = async (q) => {
    const r = await run(`(()=>{const e=document.querySelector(${JSON.stringify(q)});if(!e)return null;let r=e.getBoundingClientRect();const m=r.y+r.height/2;if(m<8||m>innerHeight-8){e.scrollIntoView({block:"center"});r=e.getBoundingClientRect()}return [(r.x+r.width/2)/innerWidth,(r.y+r.height/2)/innerHeight]})()`)
    if (!r) throw new Error('not on the screen: ' + q)
    const [w, h] = await size(); return [Math.round(r[0] * w), Math.round(r[1] * h)]
  }
  const tap = async (q) => { const [x, y] = await spot(q); adb('shell', 'input', 'tap', x, y) }
  /** Holds a finger on an element; dx and dy move it, in screen pixels. */
  const hold = async (q, ms, dx = 0, dy = 0) => { const [x, y] = await spot(q); adb('shell', 'input', 'swipe', x, y, x + dx, y + dy, ms) }
  const back = () => adb('shell', 'input', 'keyevent', 'BACK')
  const picture = (file) => writeFileSync(file, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1 << 28 }))
  return { run, until, tap, hold, back, picture, log, send, close: () => ws.close() }
}
/** Without a graphics card one picture takes seconds; the rules, menus and sound then run on without drawing. */
export const quick = (p) => p.run('void (__game.draw ??= __game.stage.render, __game.stage.render = () => {})')

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = process.argv[2] ?? '.', soft = process.argv.includes('--soft'), github = !!process.env.GITHUB_ACTIONS
  mkdirSync(out, { recursive: true })
  let bad = 0, n = 0
  const ok = (name, v, d = '') => {
    if (!v) bad++
    console.log(v ? 'ok  ' : 'FAIL', name, d, `(${Math.round(performance.now() / 1000)} s)`)
    if (github) console.log(`::${v ? 'notice' : 'error'} title=${v ? 'ok' : 'FAIL'}::${name} ${String(d).replace(/\n/g, ' / ')}`)
  }
  let p
  const open = async () => { start(); p = await attach(); const t = await p.until('window.__game?.flow === "title"', 900); if (soft) { await quick(p); await p.run('__game.stage.setQuality("low")') } return t }
  const page = () => p.run('document.querySelector("#ui").dataset.page')
  const on = (name, seconds = 30) => p.until(`document.querySelector("#ui").dataset.page === "${name}"`, seconds)
  const shot = async (name) => { if (soft) await p.run('(__game.draw.call(__game.stage, 0), new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))'); await sleep(900); p.picture(`${out}/${String(++n).padStart(2, '0')}-${name}.png`) }
  /** The rules reach the fight, whatever film is on. */
  const fight = async () => { for (let i = 0; i < 300; i++) { const s = await p.run('[__game.flow, __game.match?.phase].join()'); if (s === 'match,fight') return true; if (s.startsWith('walkout')) await p.run('document.querySelector("[data-id=skip]")?.click()'); await sleep(700) } return false }
  const step = async (name, job) => {
    try { await job() } catch (e) { ok(name, false, e.message.split('\n')[0]) }
    try { adb('get-state') } catch { console.log('STOPPED the phone is gone'); process.exit(2) }
  }

  adb('shell', 'pm', 'clear', APP)
  ok('starts', await open())
  const facts = await p.run('({ agent: navigator.userAgent, view: innerWidth + "x" + innerHeight, sharp: devicePixelRatio, secure: isSecureContext, canvas: __game.stage.renderer.domElement.width + "x" + __game.stage.renderer.domElement.height, touch: matchMedia("(pointer:coarse)").matches })')
  console.log(JSON.stringify(facts)); ok('landscape', +facts.view.split('x')[0] > +facts.view.split('x')[1], facts.view)
  // the hotspot fight needs these four; anything more is a mistake
  const asked = [...new Set(adb('shell', 'dumpsys', 'package', APP).match(/requested permissions:([\s\S]*?)install permissions:/)?.[1].match(/android\.permission\.\w+/g))].map((x) => x.split('.').pop()).sort().join()
  ok('only the needed permissions', asked === 'ACCESS_NETWORK_STATE,INTERNET,VIBRATE,WAKE_LOCK', asked)
  await shot('title')

  await step('menus', async () => {
    await p.tap('[data-id=enter]'); ok('tap opens the menu', await on('menu')); await shot('menu')
    await p.tap('[data-id=controls]'); ok('how to play', await p.until('document.querySelectorAll(".help .act").length === 7', 20)); await shot('help')
    p.back(); ok('back closes a page', await on('menu'))
    await p.tap('[data-id=settings]'); await on('settings'); await shot('settings'); ok('no keyboard or fullscreen rows', await p.run('!document.querySelector("[data-id=scheme],[data-id=onScreen],[data-id=full]")'))
    await p.tap('[data-id=captions] b'); ok('a setting changes', await p.until('__game.settings.captions === false', 10)); p.back(); await on('menu')
  })
  await step('the way to a fight', async () => {
    await p.tap('[data-id=single]'); ok('fighters', await on('fighter')); await p.tap('[data-id=nova]'); await p.until('document.querySelector("[data-id=nova]").classList.contains("selected")', 20)
    // for once everything is drawn as it comes, like on a real phone
    if (soft) await p.run('__game.stage.render = __game.draw')
    await sleep(6000); await shot('fighter')
    console.log('      drawn live:', await p.run('new Promise((r) => { let n = 0; const t = performance.now(), f = () => { n++; performance.now() - t > 4000 ? r((n / 4).toFixed(1)) : requestAnimationFrame(f) }; f() })'), 'pictures a second')
    if (soft) await p.run('__game.stage.render = () => {}')
   
    await p.tap('[data-id=go]'); ok('rivals', await on('rival')); await p.tap('[data-id=brass]'); await sleep(3000); await p.tap('[data-id=go]'); ok('arenas', await on('arena')); await p.tap('[data-id=falls]'); await sleep(8000); await shot('arena')
    await p.tap('[data-id=go]'); await p.until('__game.flow === "walkout"', 240); if (soft) await quick(p); await sleep(2500); await shot('entrance'); await p.tap('[data-id=skip]'); ok('fight starts', await fight())
    ok('right fighters and arena', (await p.run('[...__game.config.fighters, __game.arena].join()')) === 'nova,brass,falls'); await shot('fight')
  })
  const spy = 'clearInterval(window.__iv); window.__seen = [new Set(), new Set()]; window.__iv = setInterval(() => { const m = __game.match; if (!m) return; m.phaseTime = Math.min(m.phaseTime, 5); m.fighters.forEach((a, i) => { const s = __seen[i]; if (__calm && i) { a.attack = null; a.pos.x = m.fighters[0].pos.x > 0 ? -6 : 6 } a.hp = 100; a.energy = 100; s.add(a.mode); if (a.attack) s.add(a.attack.slot); if (a.attack?.star) s.add("star"); if (!a.grounded) s.add("air"); if (a.guarding) s.add("guarding"); if (a.sprinting) s.add("sprint"); if (Math.hypot(a.vel.x, a.vel.z) > 0.3) s.add("moves") }) }, 8)'
  const calm = (i) => p.until(`__game.match.phase === "fight" && __game.match.fighters[${i}].mode === "free" && __game.match.fighters[${i}].grounded && !document.querySelector(".touch .kick").closest("[hidden]")`, 90)
  await step('buttons', async () => {
    await p.run('window.__calm = true;' + spy)
    for (const [name, want] of [['punch', 'punch'], ['kick', 'kick'], ['low', 'low'], ['guard', 'guarding'], ['dodge', 'dodge'], ['jump', 'air'], ['special', 'special']]) {
      await calm(0); await p.run('__seen[0].clear()'); await p.hold('.touch .' + name, name === 'guard' ? 1200 : 150)
      const v = await p.until(`__seen[0].has("${want}")`, 20); if (name === 'special') await shot('special'); ok('button ' + name, v, await p.run('[...__seen[0]].join()'))
    }
    await calm(0); await p.run('__seen[0].clear()'); await p.hold('.touch .stick', 1500, 0, -320); ok('stick moves and runs', await p.run('__seen[0].has("moves") && __seen[0].has("sprint")'), await p.run('[...__seen[0]].join()'))
  })
  await step('pause and home', async () => {
    p.back(); ok('back pauses', await on('pause')); await shot('pause'); p.back(); ok('back again resumes', await on('match'))
    const sound = () => /state:started/.test(adb('shell', 'dumpsys', 'audio'))
    // Android may need seconds to hide the app. After that it has to be silent, and stay so.
    const leave = async () => { adb('shell', 'input', 'keyevent', 'HOME'); for (let i = 0, calm = 0; i < 25; i++) { await sleep(1000); calm = (await p.run('document.hidden')) && !sound() ? calm + 1 : 0; if (calm === 3) return true } return false }
    ok('silent in the background', await leave())
    let quiet = 0; for (const gap of [0, 100, 200, 300, 400, 500]) { adb('shell', 'am', 'start', '-n', APP + '/com.rivalascent.game.MainActivity'); await sleep(gap); if (await leave()) quiet++ }
    ok('silent when leaving right after coming back', quiet === 6, quiet + ' of 6')
    start()
    ok('leaving pauses the fight', await p.until('!document.hidden', 60) && (await page()) === 'pause')
    // Android can show the page before returning focus and hiding the system bars.
    // Require two consecutive polls with the same viewport and tappable button.
    await p.run('window.__resumeRect = null')
    if (!await p.until(`(() => {
      const button = document.querySelector('[data-id=resume]')
      const previous = window.__resumeRect
      window.__resumeRect = null
      if (document.hidden || !document.hasFocus() || !button || button.disabled) return false
      const {x, y, width, height} = button.getBoundingClientRect()
      if (!width || !height || !button.contains(document.elementFromPoint(x + width/2, y + height/2))) return false
      window.__resumeRect = [innerWidth, innerHeight, x, y, width, height].join()
      return previous === window.__resumeRect
    })()`, 60)) throw new Error('Resume did not settle in a focused WebView')
    await p.tap('[data-id=resume]'); ok('goes on', await on('match')); await sleep(2500); ok('sound plays', sound())
    p.back(); await on('pause'); await p.tap('[data-id=quit]'); ok('quit', await on('menu'))
  })
  await step('two players', async () => {
    await p.run('__game.begin({ mode: "versus", player: "kite", rival: "rime", arena: "bluff", difficulty: 1 })'); ok('two players start', await fight()); if (soft) await quick(p)
    await p.run('window.__calm = false;' + spy); await shot('two'); ok('buttons for both', (await p.run('document.querySelectorAll(".duo .touch:not([hidden])").length')) === 2)
    for (const [half, i] of [['first', 0], ['last', 1]]) for (const [name, want] of [['punch', 'punch'], ['kick', 'kick'], ['special', 'special']]) { await calm(i); await p.run(`__seen[${i}].clear()`); await p.hold(`.duo .touch:${half}-child .${name}`, 150); ok(`player ${i + 1} ${name}`, await p.until(`__seen[${i}].has("${want}")`, 20), await p.run(`[...__seen[${i}]].join()`)) }
  })
  await step('every fighter and arena', async () => {
    for (const [player, rival, arena] of [['ember', 'tide', 'shrine'], ['tide', 'nova', 'fuji'], ['basalt', 'kite', 'cinder'], ['rime', 'dusk', 'floe'], ['brass', 'pollen', 'relay'], ['pollen', 'ember', 'harvest'], ['dusk', 'basalt', 'spire'], ['veil', 'slate', 'bluff'], ['flare', 'veil', 'falls']]) {
      await p.run(`__game.begin({ mode: "single", player: "${player}", rival: "${rival}", arena: "${arena}", difficulty: 1 })`); const v = await fight(); if (soft) await quick(p); await p.run('window.__calm = true;' + spy)
      await calm(0); await p.run('__seen[0].clear()'); await p.hold('.touch .special', 150); ok(`${player} in ${arena}, special`, v && await p.until('__seen[0].has("special")', 30)); await sleep(700); await shot(`${player}-${arena}`)
    }
  })
  await step('a whole match', async () => {
    await p.run('clearInterval(window.__iv); __game.begin({ mode: "ladder", player: "ember", rival: "tide", arena: "shrine", difficulty: 0 })'); await fight(); if (soft) await quick(p)
    await p.run('window.__iv = setInterval(() => { const m = __game.match; if (m?.phase === "fight" && m.fighters[1].hp > 1) m.fighters[1].hp = 1 }, 200)')
    for (let i = 0; i < 200 && (await p.run('__game.flow')) !== 'result'; i++) {
      const s = await p.run('[__game.flow, __game.match?.phase].join()'); if (s === 'match,fight') { await p.hold('.touch .stick', 500, -200).catch(() => {}); await p.tap('.touch .punch').catch(() => {}) } else if (/replay|victory/.test(s)) await p.run('document.querySelector("[data-id=skip]")?.click()'); await sleep(300)
      if (i > 60) await p.run('__game.match && (__game.match.phaseTime = 999)')
    }
    await p.run('clearInterval(window.__iv)'); ok('result page', (await p.run('__game.flow')) === 'result'); await shot('result')
  })
  await step('picture', async () => {
    await p.run('__game.begin({ mode: "training", player: "nova", rival: "brass", arena: "falls", difficulty: 1 })'); await fight(); if (soft) await quick(p)
    // reads the drawn picture back: some phone graphics drivers are black where a computer is not
    for (const q of ['low', 'medium', 'high']) {
      const light = await p.run(`(() => { const s = __game.stage, r = s.renderer, gl = r.getContext(), w = 64, b = new Uint8Array(w * w * 4); s.setQuality("${q}"); (__game.draw ?? s.render).call(s, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels((r.domElement.width - w) >> 1, (r.domElement.height - w) >> 1, w, w, gl.RGBA, gl.UNSIGNED_BYTE, b); return Math.round(b.reduce((t, x, i) => t + (i % 4 < 3 ? x : 0), 0) / (w * w * 3)) })()`)
      ok('picture on ' + q, light > 25, 'brightness ' + light); await shot('graphics-' + q)
    }
    await p.run('__game.stage.setQuality("auto")')
  })
  ok('no errors in the page', !p.log.length, p.log.slice(0, 5).join('\n')); p.close()
  await step('saved', async () => { adb('shell', 'am', 'force-stop', APP); await open(); ok('settings are kept after a restart', await p.run('__game.settings.captions === false')); p.close() })
  await step('memory', async () => {
    // Android may take the page's memory away: the game must come back by itself
    try { adb('root') } catch { /* a real phone */ } await sleep(3000); const list = adb('shell', 'ps', '-A', '-o', 'PID,NAME').split('\n').filter((l) => /sandboxed_process/.test(l)); const pid = list.at(-1)?.trim().split(/\s+/)[0]
    if (!pid) return console.log('skip  no separate page process')
    adb('shell', 'kill', '-9', pid); await sleep(3000); p = await attach(); ok('comes back after Android ended the page', await p.until('window.__game?.flow === "title"', 900)); p.close()
  })
  console.log(bad ? bad + ' FAILED' : 'ALL OK'); process.exit(bad ? 1 : 0)
}
