/** Wires the modules together: boot, menus, match flow, the frame loop. */
import { STEP, type ArenaId, type ArenaView, type FightChoice, type Director, type FighterId, type FighterState, type FighterView, type GameEvent, type MatchState, type Match, type MatchConfig, type ResultInfo, type Settings } from './contract'
import { FIGHTERS } from './data'
import { createLadder, ladderFight, ladderResult, type Ladder } from './ladder'
import { countFrame, meter } from './render/meter'
import { contact, contactPose } from './render/contact'
import { testTier } from './render/tier'
import { createStage } from './render'
import { loadArena } from './arena'
import { loadFighter } from './fighters'
import { createMatch } from './sim'
import { createInput } from './sim/input'
import { createDirector } from './cine'
import { createAudio } from './audio'
import { createUI } from './ui'
import { Recent } from './render/recent'
import { trimBytes } from './assets'
import { inApp, touchScreen } from './device'
import { recordDecision } from './record'
import { cleanLayouts } from './ui/layout'

type Flow = 'boot' | 'title' | 'menu' | 'loading' | 'walkout' | 'match' | 'ko' | 'replay' | 'victory' | 'result'

const SAVE = 'rival-ascent:settings'
const settings: Settings = {
  quality: 'auto', master: 0.9, music: 0.6, sfx: 0.9, voice: 1, scheme: 'arrows', captions: true, shake: 1,
  reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches, leftHanded: false, onScreen: true,
  walk: 'stick', layouts: {},
}
try {
  // Only accept values of the right type and range; anything else keeps its default.
  const saved = JSON.parse(localStorage.getItem(SAVE) ?? '{}') as Record<string, unknown>
  const allowed: Record<string, unknown[]> = { quality: ['auto', 'low', 'medium', 'high'], scheme: ['arrows', 'wasd'], walk: ['stick', 'arrows'] }
  const target = settings as unknown as Record<string, unknown>
  for (const key of Object.keys(settings)) {
    const v = key === 'layouts' ? cleanLayouts(saved?.[key]) : saved?.[key]
    const ok = allowed[key] ? allowed[key].includes(v) : typeof v === 'number' ? Number.isFinite(v) && v >= 0 && v <= 1 : true
    if (typeof v === typeof target[key] && ok) target[key] = v
  }
} catch { /* storage blocked or corrupt */ }

performance.mark('game-script')
const stage = createStage(document.getElementById('view') as HTMLCanvasElement, settings.quality)
stage.restored = () => guard(async () => arena?.refresh())
performance.mark('webgl-ready')
const input = createInput(window)
const director = createDirector(stage, true)
const audio = createAudio()

let flow: Flow = 'boot'
let paused = false
let frozen = false
let arena: ArenaView | null = null
let views: FighterView[] = []
let match: Match | null = null
let config: MatchConfig | null = null
let current: FightChoice | null = null
let ladder: Ladder | null = null
let stats = freshStats()
let accumulator = 0
let excitement = 0
let clock = 0
let koTimer = 0
let cut: { wait: number; go: () => void } | null = null // a change of scene, waiting for the wipe to cover the screen
let finisher = '' // name of the blow that ended the round, for the replay caption
let ticket = 0 // cancels stale async scene changes

function freshStats() { return { damage: 0, bestCombo: 0, stars: 0, parries: 0, seconds: 0 } }

/* ───────── scene ownership ───────── */
const fighters = new Recent<FighterView>(), places = new Recent<ArenaView>()
let activeFighters: string[] = [], activePlace = ''
const compact = () => stage.quality === 'low' || (touchScreen && stage.quality !== 'high')
let preparing = 0
function trim() {
  if (!preparing) {
    fighters.keep(activeFighters)
    places.keep([activePlace])
  }
  trimBytes()
}
function discardStalePreview() {
  // A stale preview and its confirmation can await the same promise.
  // Let every continuation claim its result before evicting unused entries.
  setTimeout(() => {
    if (preparing) return
    places.keep([activePlace])
    fighters.keep(activeFighters, 2)
  }, 0)
  return false
}
async function setArena(id: ArenaId, mine: number) {
  const small = compact(), key = id + small + ':' + stage.scene.userData.lite
  preparing++
  const next = await places.get(key, () => loadArena(id, stage, small)).finally(() => preparing--)
  if (mine !== ticket) return discardStalePreview()
  arena?.group.removeFromParent()
  activePlace = key
  arena = next
  stage.scene.add(next.group)
  places.keep([key])
  // Compile with the actual environment and shadow size on the first frame.
  next.update(clock, 0, stage.camera, excitement)
  return true
}
async function setFighters(ids: FighterId[], mine: number) {
  const small = compact(), lite = stage.scene.userData.lite
  const options = ids.map((id, i) => ({ variant: i > 0 && ids[0] === id ? 1 as const : 0 as const, small, lite }))
  const keys = ids.map((id, i) => id + small + ':' + lite + ':' + options[i].variant)
  preparing++
  const next = await Promise.all(ids.map((id, i) => fighters.get(keys[i], () =>
    loadFighter(id, options[i])))).finally(() => preparing--)
  if (mine !== ticket) return discardStalePreview()
  for (const v of views) v.root.removeFromParent()
  activeFighters = keys
  views = next
  for (const v of views) stage.scene.add(v.root)
  fighters.keep(keys, 2)
  return true
}

/* ───────── menus ───────── */
const ui = createUI(document.getElementById('ui')!, {
  settings, input,
  settingsChanged: applySettings,
  sound: (s) => audio.ui(s),
  enter() {
    void audio.unlock()
    audio.setMusic('title')
    flow = 'menu'
    ui.show('menu')
  },
  previewFighter(id) {
    if (flow !== 'menu') return
    audio.setMusic('select')
    const mine = ++ticket
    void guard(async () => {
      // Skip crossed tiles when a thumb slides over the roster.
      await new Promise(resolve => setTimeout(resolve, 50))
      if (mine !== ticket) return
      if (views.length !== 1 || views[0].id !== id) if (!(await setFighters([id], mine))) return
      director.startSelect(views[0])
      audio.announce('name', id)
    })
  },
  previewArena(id) {
    if (flow !== 'menu') return
    const mine = ++ticket
    void guard(async () => {
      await new Promise(resolve => setTimeout(resolve, 50))
      if (mine !== ticket) return
      if (!(await setArena(id, mine))) return
      if (views[0]) (director.startArena ?? director.startTitle).call(director, views[0], arena!)
    })
  },
  start: begin,
  startLinked(game) {
    ladder = current = null
    director.reducedMotion = game.sync.settings.reducedMotion
    loadFight(game.sync.settings.config)
  },
  pause(on) {
    if (flow !== 'match' && !(ui.phones?.fight && flow === 'ko')) return
    ui.phones?.fight?.pause(on)
    paused = on
    input.clear()
    if (on && match) for (const side of [0, 1] as const) audio.event({ type: 'chargeCancel', side }, match.state)
  },
  rematch() { if (current) beginFight(current) },
  next() {
    if (!ladder || !current) return
    ladder.index++
    beginFight(current)
  },
  quit() { toMenu() },
  skip() { if (flow !== 'replay') director.skip(); else if (!cut) endReplay() },
  fullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void document.documentElement.requestFullscreen?.().catch(() => {})
  },
})

let appliedQuality = settings.quality
function applyQuality() {
  if (settings.quality !== appliedQuality && !match) {
    appliedQuality = settings.quality
    stage.setQuality(appliedQuality)
  }
}
function applySettings() {
  applyQuality()
  Object.assign(audio.volumes, { master: settings.master, music: settings.music, sfx: settings.sfx, voice: settings.voice })
  input.scheme = settings.scheme
  director.shakeScale = settings.shake
  director.reducedMotion = settings.reducedMotion
  try { localStorage.setItem(SAVE, JSON.stringify(settings)) } catch { /* fine */ }
}

async function guard(job: () => Promise<void>) {
  try { await job() } catch (e) {
    console.error(e)
    ui.subtitle('Something failed to load. Check the files are complete and try again.')
    if (flow === 'loading') {
      ++ticket
      trim()
      if (ui.phones?.fight) ui.phones.leave('The fight could not load. Try again.')
      else toMenu()
    }
  }
}

function toMenu() {
  director.reducedMotion = settings.reducedMotion
  input.clear()
  const mine = ++ticket
  cut = null
  match = null; config = null; paused = false; ladder = null
  flow = 'menu'
  resetPicture()
  stage.cut()
  applyQuality()
  audio.setTimeScale(1)
  audio.setMusic('title')
  ui.subtitle(null)
  ui.show('menu')
  void guard(async () => {
    if (views.length !== 1 && !(await setFighters([current?.player ?? 'ember'], mine))) return
    if (mine === ticket && arena) director.startTitle(views[0], arena)
  })
}

/* ───────── match flow ───────── */
function begin(cfg: FightChoice) {
  ladder = cfg.mode === 'ladder' ? createLadder(cfg) : null
  beginFight(cfg)
}
function beginFight(cfg: FightChoice) {
  current = cfg
  const { rival, arena: place, difficulty } = ladder ? ladderFight(ladder, cfg.difficulty) : cfg
  loadFight({
    fighters: [cfg.player, rival], arena: place,
    difficulty,
    target: 2, roundSeconds: 60,
    mode: cfg.mode === 'versus' ? 'versus' : cfg.mode === 'training' ? 'training' : 'cpu',
    seed: (Date.now() ^ (Math.random() * 1e9)) >>> 0,
  })
}
function loadFight(next: MatchConfig) {
  config = next
  const { arena: place, fighters } = next
  frozen = false
  flow = 'loading'
  match = null; paused = false; cut = null; finisher = ''
  applyQuality()
  resetPicture()
  stage.cut()
  ui.subtitle(null)
  performance.mark('fight-request')
  ui.show('loading'); ui.progress(0)
  const mine = ++ticket
  void guard(async () => {
    if (!await prepare(fighters, place, mine)) return
    stats = freshStats(); excitement = 0.3
    if (next.mode === 'training') return startFight()
    flow = 'walkout'
    director.startWalkout(views[0], views[1], arena!)
    audio.setMusic('walkout', place)
    audio.announce('versus', fighters[ui.phones?.fight?.side ? 0 : 1])
    ui.show('film')
  })
}
function startFight() {
  const phone = ui.phones?.fight
  phone?.finishWalkout()
  match = phone?.sync.match ?? createMatch(config!)
  resetPicture()
  accumulator = 0; koTimer = 0
  input.clear()
  input.versus = !phone && config!.mode === 'versus'
  flow = 'match'
  director.startMatch(views[0], views[1], arena!, phone?.side)
  audio.setMusic('fight', config!.arena)
  ui.film(null, 'walkout')
  ui.show('match')
}
/** Runs the change once the wipe hides the picture. */
function change(go: () => void) {
  ui.wipe()
  cut = { wait: director.reducedMotion ? 0 : 0.27, go }
}
const decided = () => { const { winner, wins } = match!.state; return winner !== null && wins[winner] >= config!.target }
// The bell has no finishing blow to replay.
let knockout = false, elapsed = 0
const recovery = [-1, -1]
const finishing: FighterState[] = []
function startReplay() {
  flow = 'replay'
  input.clear()
  ui.subtitle(null)
  ui.show('film')
  if (knockout) director.startReplay()
  else endReplay(true)
}
function endReplay(covered = false) {
  const transition = (go: () => void) => covered ? go() : change(go)
  if (decided()) {
    const w = match!.state.winner!
    return transition(() => { flow = 'victory'; director.startVictory(views[w], views[1 - w], knockout) })
  }
  transition(() => {
    // The round-end pause is over; the next thing on the screen is the next round.
    const phone = ui.phones?.fight
    if (phone) phone.sync.ready()
    else while (match!.state.phase === 'roundEnd') match!.step(input.read(0), 0)
    resetPicture()
    accumulator = 0
    input.clear()
    flow = 'match'
    director.startMatch(views[0], views[1], arena!, phone?.side)
    ui.show('match')
  })
}
function replayCaption(): Director['caption'] {
  const { round, winner } = match!.state
  const f = FIGHTERS[config!.fighters[winner ?? 0]]
  const phone = ui.phones?.fight
  const who = phone ? (winner === phone.side ? 'You' : 'Rival') : f.name
  return { kicker: 'Replay', title: 'Round ' + round, detail: winner === null ? 'Draw' : who + ' \u00b7 ' + (finisher || 'Time up'), side: winner ?? 0, color: f.color }
}
function showResult() {
  const m = match!.state
  const phone = ui.phones?.fight
  const side = phone?.side ?? 0
  const won = m.winner === side
  flow = 'result'
  audio.setTimeScale(1)
  audio.setMusic(won ? 'victory' : 'defeat')
  audio.announce(won ? 'victory' : 'defeat')
  const info: ResultInfo = {
    won, player: config!.fighters[side], rival: config!.fighters[1 - side],
    score: [m.wins[side], m.wins[1 - side]], mode: phone ? 'versus' : current!.mode,
    ladder: ladder ? ladderResult(ladder, won) : null,
    stats: { ...stats },
  }
  ui.film(null, 'victory')
  ui.result(info)
  ui.show('result')
}

function onEvent(e: GameEvent) {
  const phone = ui.phones?.fight
  const local = phone?.side ?? 0
  director.event(e)
  audio.event(e, match!.state)
  ui.event(e, match!.state)
  if (e.type === 'hit') {
    excitement = Math.min(1, excitement + 0.08 + e.damage / 120)
    if (e.final) finisher = FIGHTERS[config!.fighters[e.side]].moves[e.move].name
    if (e.side === local) {
      stats.damage += e.damage
      stats.bestCombo = Math.max(stats.bestCombo, e.combo)
      if (e.star) stats.stars++
    }
    if (e.damage > 10 && (!phone || e.side === local)) input.rumble(Math.min(1, e.damage / 30), 0.12)
  } else if (e.type === 'parry') {
    if (e.side === local) stats.parries++
    excitement = Math.min(1, excitement + 0.2)
  } else if (e.type === 'ko') excitement = 1
  else if (e.type === 'roundIntro') {
    finisher = ''
    if (e.final) audio.setMusic('final', config!.arena)
  }
  else if (e.type === 'matchEnd') { flow = 'ko'; koTimer = .42 }
}

/* ───────── frame ───────── */
let last = performance.now()
function frame(now: number) {
  const begin = performance.now()
  requestAnimationFrame(frame)
  const raw = Math.max(0, (now - last) / 1000)
  last = now
  step(Math.min(raw, .1), raw)
  if (countFrame(now, begin) && !paused && !frozen && flow !== 'loading') stage.observe(flow === 'match')
}
// A presentation clock survives the terminal rules state and the wipe.
// Finish the actual attack and land airborne fighters before changing stance.
function poseSide(m: MatchState, i: number, dt: number) {
  const s = m.fighters[i], v = views[i]
  if (m.phase === 'ko' || m.phase === 'roundEnd' || m.phase === 'matchEnd') {
    const down = knockout && !s.hp
    const ready = down ? elapsed >= .8 : s.grounded && (!s.attack || s.attack.u >= .98 || elapsed >= .7)
    if (ready && recovery[i] < 0) recovery[i] = elapsed
    if (recovery[i] >= 0) {
      v.root.position.copy(s.pos)
      v.root.rotation.set(0, s.yaw, 0)
      v.perform(down ? 'fallen' : m.winner === i ? 'recover' : 'defeat', elapsed - recovery[i], dt)
      return
    }
    // The slow lens can render the same fixed tick several times. Sample
    // the finishing clip on the continuous clock without writing to rules.
    const pose = finishing[i]
    if (elapsed > 0) {
      pose.grounded = s.grounded
      pose.modeTime += dt
      if (pose.attack) pose.attack.u = Math.min(1, pose.modeTime / pose.modeDuration)
    }
    v.update(pose, m.fighters[1-i], dt, views[1-i])
    return
  }
  v.update(s, m.fighters[1-i], dt, views[1-i])
}

const pending: GameEvent[] = []
let crossing: MatchState | undefined
let pictureTime = 0, poseTime = 0, lastScale = 1
const readLocal = () => input.read(0)
function queue(events: GameEvent[]) {
  if (events.length) pending.push(...events)
}
function resetPicture() {
  pending.length = 0
  crossing = undefined
  pictureTime = poseTime = 0
  lastScale = 1
}

function step(delta: number, wall = delta) {
  if (flow === 'loading') { ui.update(delta); return }
  const draw = stage.pacing?.draw(wall) ?? true
  pictureTime += delta
  const raw = Math.min(.1, pictureTime)
  if (draw) {
    pictureTime = 0
    ui.update(raw)
    if ((flow as Flow) === 'loading') return
  }
  const phone = ui.phones?.fight
  if (phone && (phone.paused || document.hidden)) {
    if (!frozen) {
      input.clear()
      if (match) for (const side of [0, 1] as const) audio.event({ type: 'chargeCancel', side }, match.state)
    }
    frozen = true
    if (!draw) return
    audio.update(raw, 0)
    // A remote pause can arrive while the knockout is on screen. Keep
    // scenery alive behind the notice without advancing either fighter,
    // the round, the replay tape or the transition to the next scene.
    if (!document.hidden) {
      clock += raw
      arena?.update(clock, raw, stage.camera, excitement)
      stage.render(0)
    }
    return
  }
  if (frozen) { frozen = false; input.clear() }
  if (paused) {
    if (draw) { audio.update(raw, 0); stage.render(0) }
    return
  }
  clock += delta
  if (draw && cut && (cut.wait -= raw) <= 0) { const { go } = cut; cut = null; stage.cut(); go() }
  const live = flow === 'match' || flow === 'ko' ? match?.state : null
  if (!draw && !live) return
  if (draw && director.inset && ui.inset) Object.assign(director.inset, ui.inset)
  if (draw) lastScale = director.update(raw, crossing ?? live ?? null)
  const scale = lastScale
  if (live) {
    // The display gate never gates the rules clock, input, or network.
    poseTime += delta * scale
    if (phone) {
      const sync = phone.sync
      // The last round has a second boundary (matchEnd) after roundEnd.
      // Only play its replay once, after the final hash is confirmed.
      if (sync.status === 'round' && decided()) sync.ready()
      if (phone.canPlay) sync.frame(wall, readLocal, director.cameraYaw, scale, queue)
    } else {
      // Camera and cloth use bounded deltas. Rules keep elapsed foreground
      // time, including ticks deferred to show a contact at its exact pose.
      // Limit catch-up after a debugger stop or a long OS interruption.
      accumulator = Math.min(.5, accumulator + Math.min(wall, .5) * scale)
      let budget = 24
      // The round-end pose holds until the wipe has covered it.
      while (scale > 0 && budget-- > 0 && accumulator + 1e-10 >= STEP && !(cut && live.phase === 'roundEnd' && live.phaseTime > 0.86)) {
        accumulator -= STEP
        match!.step(input.read(0), director.cameraYaw, config!.mode === 'versus' ? input.read(1) : undefined)
        // Present the exact crossing before advancing the next tick, even
        // when a long render frame has accumulated several simulation steps.
        const events = match!.drain()
        if (events.length) {
          if (events.some(e => e.type === 'ko' || e.type === 'timeUp')) recordDecision(match!, current!.mode)
          pending.push(...events)
          if (events.some(contact)) break
        }
      }
    }
    if (!draw) {
      if (!crossing && pending.some(contact)) crossing = contactPose(live)
      return
    }
    const state = crossing ?? live
    crossing = undefined
    const dt = poseTime
    poseTime = 0
    const [a,b] = state.fighters
    if (dt > 0) {
      // Resolve the receiving stance before aiming the blow at it.
      const first = a.attack && !b.attack ? 1 : 0
      const bell = pending.find(e => e.type === 'ko' || e.type === 'timeUp')
      if (bell) {
        elapsed = 0
        knockout = bell.type === 'ko'
        recovery.fill(-1)
        for (const s of state.fighters) finishing[s.side] = { ...s, attack: s.attack && { ...s.attack } }
      } else if (state.phase !== 'fight' && state.phase !== 'intro') elapsed += dt
      poseSide(state, first, dt)
      poseSide(state, 1-first, dt)
    }
    for (const e of pending) {
      if (e.type === 'hit' || e.type === 'block') {
        const p = views[e.side].contact
        const attack = state.fighters[e.side].attack
        if (p && attack && (attack.slot === e.slot || attack.slot === 'special' && e.slot === 'punch')) {
          onEvent({ ...e, pos: { x: p.x, y: p.y, z: p.z } })
          continue
        }
      }
      onEvent(e)
    }
    pending.length = 0
    director.present(state, scale)
    stats.seconds += flow === 'match' ? dt : 0
    ui.hud(state, config!, raw)
    ui.subtitle(settings.captions ? audio.caption : null)
    if (phone) {
      const sync = phone.sync
      if (!cut && sync.status === 'round' && !decided() && !sync.waitingForPeer) change(startReplay)
      if (!cut && sync.status === 'finished' && (koTimer -= raw) <= 0) change(startReplay)
    } else if (!cut && (flow === 'ko' ? (koTimer -= raw) <= 0 : state.phase === 'roundEnd' && state.phaseTime > 0.5 && !decided())) change(startReplay)
  } else if (flow === 'walkout' || flow === 'replay' || flow === 'victory') {
    ui.film(flow === 'replay' ? replayCaption() : director.caption, flow)
    if (director.done && !cut) {
      if (flow === 'walkout') startFight()
      else if (flow === 'replay') endReplay()
      else showResult()
    }
  } else if (flow === 'title') ui.film(director.caption, 'title')
  for (const c of director.drainCues()) audio.cue(c)
  excitement = Math.max(flow === 'match' ? 0.12 : 0.3, excitement - raw * 0.16)
  arena?.update(clock, raw * scale, stage.camera, excitement)
  const p = stage.camera.position
  audio.setTimeScale(scale)
  audio.setListener(p.x, p.z, director.cameraYaw)
  audio.update(raw, excitement)
  stage.render(wall)
}

addEventListener('resize', () => stage.resize())
addEventListener('blur', () => input.clear())
document.addEventListener('visibilitychange', () => {
  last = performance.now()
  ui.phones?.background(document.hidden)
  if (!document.hidden || ui.phones?.fight) return
  input.clear()
  if (flow === 'match') ui.pause() // a call or another app must not cost a round
})
// The Android app asks here what its Back button should do.
if (inApp) Object.assign(window, {
  rivalTrim: trim,
  rivalBack: () => ui.back(),
  rivalPause: () => {
    ui.phones?.background(true)
    if (!ui.phones?.fight && flow === 'match') ui.pause()
  },
  rivalResume: () => ui.phones?.background(false),
})

/* ───────── boot ───────── */
async function prepare(ids: FighterId[], place: ArenaId, mine: number) {
  let count = 0
  const loaded = (ok: boolean) => {
    if (ok && mine === ticket) ui.progress(++count / 3)
    return ok
  }
  const ready = await Promise.all([setFighters(ids, mine).then(loaded), setArena(place, mine).then(loaded)])
  if (mine !== ticket || !ready.every(Boolean)) return false
  // Decode the sounds before a fight, but never let them hold it back for long.
  const sounds = ids.length === 2 && Promise.race([audio.unlock(), new Promise(done => setTimeout(done, 4000))])
  await Promise.all([stage.warm(), sounds])
  if (mine !== ticket) return false
  ui.progress(1)
  last = performance.now()
  return true
}

void (async () => {
  applySettings()
  ui.show('loading')
  ui.progress(0)
  const mine = ++ticket
  try {
    if (!await prepare(['ember'], 'shrine', mine)) return
    director.startTitle(views[0], arena!)
    flow = 'title'
    ui.show('title')
    performance.mark('title')
  } catch (e) {
    console.error(e)
    ui.subtitle('This game needs WebGL 2. Update your browser or turn on hardware acceleration, then reload.')
  }
  last = performance.now()
  requestAnimationFrame(frame)
  if (!inApp && 'serviceWorker' in navigator && import.meta.env.PROD && isSecureContext && location.protocol !== 'file:') navigator.serviceWorker.register('./sw.js').catch(() => {})
})()

// Automation hook: lets browser tests read state and fast-forward without real time.
if (import.meta.env.DEV || location.hash === '#test' || testTier(location.hash) !== undefined) {
  Object.assign(window, { __game: { meter, get phone() { return ui.phones?.fight }, get views() { return views }, get flow() { return flow }, get match() { return match?.state }, get config() { return config }, get arena() { return arena?.def.id }, stage, director, settings, begin, advance: (s: number, dt = 1 / 60) => { for (let t = 0; dt > 0 && t < s; t += dt) step(Math.min(.1, dt), dt) }, name: FIGHTERS } })
}
