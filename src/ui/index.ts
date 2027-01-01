import type { UI, UIHost, Screen, ResultInfo, Settings, FighterId, Difficulty, MoveKey } from '../contract'
import { ARENA_ORDER, ARENAS, FIGHTERS, FIGHTER_ORDER, ladderRivals, DIFFICULTIES } from '../data'
import { loadObjectURL } from '../assets'
import challengers from './challengers.webp?url'
import roster from './roster.webp?url'
import { face, icon, logo, sprite } from './art'
import { makeHud } from './match'
import { gamepads } from '../sim/input'
import { meter } from '../render/meter'
import { Speed } from './speed'
import { makeBench, mirrorLayouts } from './bench'
import { countsForBoard, forget, ranking, scores } from '../record'
import { fillRivals, placeRival, validRivals, type Slots } from '../ladder'
import { buildOrder, opponentGrid, progressMap } from './ladder'
import { inApp, touchScreen } from '../device'
import { createLink } from '../net/link'
import { fakeLink } from '../net/fake'
import { makePhones, type PhoneHost } from './phones'
import './ui.css'
import places from './places.webp?url'
import './places.css'
import './thumbs.css'
import './board.css'
import './ladder.css'
import './phones.css'
import './speed.css'

type Page = Screen | 'settings' | 'controls' | 'moves' | 'pause' | 'board' | 'layout' | 'opponent' | 'phones'
type Choice = Parameters<UIHost['start']>[0]
const modes = ['ladder', 'single', 'versus', 'training'] as const
const DEVELOPER = 'Waqar Ahmed'
const labels = ['Ladder', 'Single fight', 'Two players', 'Training', 'Leaderboard', 'How to play', 'Settings']
const entries = [...modes, 'board', 'controls', 'settings']
const keys = [
  ['Move', 'Arrows', 'WASD', 'Stick / D-pad', 'Arrows'],
  ['Sprint / dodge', 'Shift / W', 'Shift', 'RT / B', 'R Shift'],
  ['Punch', 'S', 'J', 'X', '1'],
  ['Kick', 'D', 'K', 'A', '2'],
  ['Low', 'A', 'L', 'Y', '3'],
  ['Special', 'E', 'U', 'LB', '4'],
  ['Guard', 'Space', 'Space', 'RB', '5'],
  ['Jump', 'Q', 'I', 'LT', '6'],
  ['Pause', 'Esc / P', 'Esc / P', 'Start', 'Esc / P'],
]
/** What the move list shows: the move, its button and how to press it. */
const techniques: [MoveKey, 'punch' | 'kick' | 'low' | 'special', string][] = [
  ['punch', 'punch', ''],
  ['heavy', 'punch', '×3'],
  ['kick', 'kick', ''],
  ['spin', 'kick', '×2'],
  ['air', 'kick', 'jump'],
  ['star', 'kick', 'hold'],
  ['dash', 'punch', 'run'],
  ['low', 'low', ''],
  ['special', 'special', ''],
]
/** The help page for thumbs. */
const thumbs = [
  ['punch', 'Quick strike. Three in a row end in a finisher. While running: a flying strike.'],
  ['kick', 'Tap twice for a 360° kick. Hold, then let go in the green for a Star Strike.'],
  ['low', 'Your own technique, different for every fighter.'],
  ['guard', 'Hold to block. Tap just before a hit to parry.'],
  ['dodge', 'Slip out of the way.'],
  ['jump', 'Over sweeps. Kick in the air for a jumping kick.'],
  ['special', 'Glows when your energy is full.'],
]
type Options = Settings & { showSpeed?: boolean }
const options: Record<Exclude<keyof Options, 'layouts'>, string> = {
  quality: 'Graphics',
  showSpeed: 'Show speed',
  master: 'Master volume',
  music: 'Music',
  sfx: 'Effects',
  voice: 'Voice',
  scheme: 'Keyboard',
  captions: 'Subtitles',
  shake: 'Camera shake',
  reducedMotion: 'Reduced motion',
  leftHanded: 'Swap sides',
  onScreen: 'On-screen controls',
  walk: 'Move with',
}
const modesFor = { quality: ['auto', 'low', 'medium', 'high'], scheme: ['arrows', 'wasd'], walk: ['stick', 'arrows'] }
const button = (id: string, label: string, cls = '') => `<button class="${cls}" data-id="${id}">${label}</button>`
const back = button('back', icon('back') + ' Back', 'back')
const head = (title: string, tag: string) => `<small>${tag}</small><h1>${title}</h1>`
const row = (id: string, label: string, value: string | number) =>
  button(id, `${label}<b>‹ &nbsp; ${value} &nbsp; ›</b>`, 'row')
const wrap = (i: number, n: number) => (i + n) % n
export function createUI(root: HTMLElement, host: PhoneHost): UI & { phones: ReturnType<typeof makePhones> | null } {
  const connected = gamepads(window)
  const demo = import.meta.env.DEV && location.hash === '#phones'
  const phones = inApp || demo ? makePhones(demo ? fakeLink() : createLink(window.rivalLink), host, id => {
    page = 'phones'
    draw(id)
  }, () => host.settings.reducedMotion) : null
  if (phones) window.addEventListener('pagehide', () => {
    if (phones.fight || page === 'phones') phones.leave()
  })
  const s: Options = host.settings
  if (s.showSpeed === undefined) {
    s.showSpeed = false
    try { s.showSpeed = JSON.parse(localStorage.getItem('rival-ascent:settings') || '{}')?.showSpeed === true } catch {}
  }
  let speed: Speed | undefined
  let speedLine: HTMLElement | undefined
  s.onScreen ??= true
  s.walk ??= 'stick'
  let lastMode = ''
  const choice: Choice = { mode: 'single', player: 'ember', rival: 'tide', arena: 'shrine', difficulty: 1 }
  try {
    const v = JSON.parse(localStorage.getItem('ra.picks') || '{}')
    if (
      FIGHTER_ORDER.includes(v.player) &&
      FIGHTER_ORDER.includes(v.rival) &&
      ARENA_ORDER.includes(v.arena) &&
      modes.includes(v.mode) &&
      Number.isInteger(v.difficulty) &&
      DIFFICULTIES[v.difficulty]
    ) {
      const { player, rival, mode, arena, difficulty, rivals } = v
      Object.assign(choice, { player, rival, mode, arena, difficulty })
      if (validRivals(rivals)) choice.rivals = rivals
      lastMode = choice.mode
    }
  } catch {}
  root.classList.add('ra')
  root.classList.toggle('finger', touchScreen || demo)
  root.innerHTML = sprite + '<main></main><aside role="status"></aside><address>Rotate for landscape</address>'
  const notice = document.createElement('div')
  notice.className = 'phoneNotice'
  notice.setAttribute('role', 'status')
  root.append(notice)
  let waitTimer = 0, waitingAt = -1
  function clearWait() {
    window.clearTimeout(waitTimer)
    waitTimer = 0
    waitingAt = -1
  }
  function updateNotice() {
    const fight = phones?.fight
    if (!fight) return
    let line = ''
    if (fight.paused) {
      if (page !== 'pause' || fight.reason !== 'You paused') line = fight.reason
    } else if (page === 'match' && fight.waitingForPeer) {
      const step = fight.sync.step
      if (waitingAt !== step) {
        clearWait()
        waitingAt = step
        if (fight.sync.status !== 'round') {
          // Check again even if the next graphics frame takes a long time.
          waitTimer = window.setTimeout(() => { waitTimer = 0; updateNotice() }, 500)
        }
      }
      if (!waitTimer) line = 'Waiting for your rival'
    }
    if (waitingAt >= 0 && (fight.paused || !fight.waitingForPeer || page !== 'match')) clearWait()
    if (notice.textContent !== line) notice.textContent = line
  }
  const main = root.querySelector('main')!,
    sub = root.querySelector('aside')!
  void loadObjectURL(challengers, 'image/webp')
    .then(u => root.style.setProperty('--challengers', `url("${u}")`)).catch(() => {})
  void loadObjectURL(roster, 'image/webp')
    .then((u) => root.style.setProperty('--atlas', `url("${u}")`))
    .catch(() => {})
  let screen: Screen = 'loading',
    page: Page = screen,
    paused = false,
    result: ResultInfo,
    focusId = '',
    pad = false
  let pair: [FighterId, FighterId] = [choice.player, choice.rival]
  let hud: ReturnType<typeof makeHud> | undefined
  let previousCaption: Parameters<UI['film']>[0] | undefined
  let previousKind = ''
  let bench: ReturnType<typeof makeBench> | undefined
  let slots: Slots = []
  let editing = 0
  let sure = false // the leaderboard asks once before it forgets
  const selected = () => (page === 'rival' ? choice.rival : choice.player)
  const buttons = () => Array.from(main.querySelectorAll<HTMLButtonElement>('button[data-id]:enabled'))
  function focus(id: string, still = false) {
    const all = buttons()
    const b = all.find((x) => x.dataset.id === id) ?? all[0]
    b?.focus({ preventScroll: true })
    if (b && id && !still) b.scrollIntoView({ block: 'nearest' }) // a new page opens at its top
  }
  function moves(id: FighterId, p2 = false) {
    const f = FIGHTERS[id],
      k = pad ? 3 : p2 ? 4 : choice.mode === 'versus' || s.scheme === 'wasd' ? 2 : 1
    return `<div class="moves">${techniques
      .map(([move, button, how]) => {
        const { name } = f.moves[move],
          key = keys[{ punch: 2, kick: 3, low: 4, special: 5 }[button]][k]
        // fingers see the round button itself, everybody else the key
        return touchScreen && !pad
          ? `<div><i class="act ${button}">${icon(button)}</i>${name}${how ? ` <em>${how}</em>` : ''}</div>`
          : `<div>${icon(button)} ${name}<kbd>${how[0] === '×' ? key + ' ' + how : how ? how + ' ' + key : key}</kbd></div>`
      })
      .join('')}</div>`
  }
  function pick() {
    const id = selected(),
      f = FIGHTERS[id],
      second = page === 'rival',
      mine = scores().find((x) => x.id === id)!
    const title = second ? (choice.mode === 'versus' ? 'Player two' : 'Choose rival') : 'Choose fighter'
    return (
      head(title, labels[modes.indexOf(choice.mode)] + ' / 0' + (second ? 2 : 1)) +
      `<div class="faces" style="--cols:${Math.ceil(FIGHTER_ORDER.length / 2)}">${FIGHTER_ORDER.map((x) => button(x, face(x) + `<span>${FIGHTERS[x].name}</span>`, x === id ? 'selected' : '')).join('')}</div>
 <section style="--tone:${f.color}"><h2>${f.name} <em>${f.style}</em>${mine.won + mine.lost && !second ? `<em class="mine">${mine.won} won, ${mine.lost} lost</em>` : ''}</h2>
 <div class="stats">${Object.entries(f.stats)
   .map(
     ([k, n], i) =>
       `<div>${icon(['punch', 'dodge', 'kick', 'guard'][i])}${k}<i role="img" aria-label="${n} out of five" style="--n:${n}"></i></div>`,
   )
   .join('')}</div>
 ${moves(id, second && choice.mode === 'versus')}<p class="tactic">${f.tagline}</p></section>` +
      button('go', second ? 'Choose arena' : choice.mode === 'ladder' ? 'Build ladder' : 'Confirm fighter', 'action')
    )
  }
  const share = (won: number, lost: number) => (won + lost ? Math.round((won * 100) / (won + lost)) : 0)
  function board() {
    const list = ranking(),
      any = list.some((x) => x.won + x.lost)
    return (
      head('Leaderboard', 'Only ladder and single fights count') +
      '<p>Two players, training and two-phone fights do not count.<br>The app and website keep separate scores on each device.</p>' +
      `<div class="ranks" role="table" aria-label="Wins and losses"><div class="line top" role="row">${['', '', 'Fighter', 'Won', 'Lost', 'Wins', 'Best row'].map((x) => `<span role="columnheader">${x}</span>`).join('')}</div>${list
        .map((x, i) => {
          const f = FIGHTERS[x.id], played = x.won + x.lost, rate = share(x.won, x.lost)
          return `<div class="line${played ? '' : ' new'}" role="row" style="--tone:${f.color};--rate:${rate}%"><b>${played ? i + 1 : '–'}</b>${face(x.id)}<strong>${f.name}</strong><span class="won" role="cell">${x.won}</span><span class="lost" role="cell">${x.lost}</span><span class="rate" role="cell">${played ? rate + '%' : '–'}</span><span class="best" role="cell">${x.best}</span></div>`
        })
        .join('')}</div>` +
      (any
        ? button('forget', sure ? 'Sure? Press again to clear' : 'Clear the leaderboard', 'row')
        : '<p>No fights yet. Win a fight to move up.</p>')
    )
  }
  /** The best three next to the main menu, where the screen has room for them. */
  function podium() {
    const list = ranking().filter((x) => x.won + x.lost).slice(0, 3)
    return list.length
      ? `<button class="podium" data-id="board" aria-label="Open the leaderboard"><small>Leaderboard</small>${list.map((x, i) => `<span style="--tone:${FIGHTERS[x.id].color}"><b>${i + 1}</b>${face(x.id)}<strong>${FIGHTERS[x.id].name}</strong><i>${x.won} won<br>${x.lost} lost</i></span>`).join('')}</button>`
      : ''
  }
  function panel(): string {
    switch (page) {
      case 'menu':
        return (
          logo +
          labels.map((l, i) => (i === modes.length - 1 ?
            (phones ? button('phones', icon('phones') + 'Two phones', 'item') : '') + '<div class="more">' : '') +
            button(entries[i], icon(entries[i]) + l, 'item')).join('') +
          '</div>'
        )
      case 'phones':
        return phones!.panel()
      case 'board':
        return board()
      case 'fighter':
      case 'rival':
        return pick()
      case 'opponent':
        return head('Choose opponent', 'Fight ' + (editing + 1) + ' of ' + slots.length) + opponentGrid(slots, editing)
      case 'ladder':
        return (
          head('Build your ladder', 'Ladder / 02') +
          buildOrder(slots, choice.difficulty) +
          row('openingArena', 'First arena', ARENAS[choice.arena].name) +
          row('difficulty', 'Difficulty', DIFFICULTIES[choice.difficulty]) +
          (validRivals(slots) ? button('go', 'Fight', 'action') : '<button class="action" data-id="go" disabled>Fight</button>')
        )
      case 'arena':
        return (
          head('Choose arena', labels[modes.indexOf(choice.mode)] + ' / 03') +
          '<div class="places">' + ARENA_ORDER.map((x, i) =>
            button(x, `<span style="--pos:${(i % 3) * 50}% ${Math.floor(i / 3) * 50}%;--accent:${ARENAS[x].accent}"></span>${ARENAS[x].name}`,
              x === choice.arena ? 'chosen' : ''),
          ).join('') + `</div><p>${ARENAS[choice.arena].blurb}</p>` +
          (choice.mode === 'single' ? row('difficulty', 'Difficulty', DIFFICULTIES[choice.difficulty]) : '') +
          button('go', 'Fight', 'action')
        )
      case 'pause':
        if (phones?.fight) return head('You paused', 'Two phones') +
          button('resume', 'Resume', 'action') + button('leave', 'Leave', 'item')
        return (
          head('Paused', FIGHTERS[pair[0]].name + ' / ' + FIGHTERS[pair[1]].name) +
          ['Resume', 'Settings', 'Controls', 'Move list', 'Restart', 'Quit']
            .map((l, i) => button(['resume', 'settings', 'controls', 'moves', 'restart', 'quit'][i], l, 'item'))
            .join('')
        )
      case 'settings':
        return (
          head('Settings', 'Options') +
          (Object.keys(options) as (keyof typeof options)[])
            .filter((k) => !touchScreen || (k !== 'scheme' && k !== 'onScreen'))
            .map((k) => {
              const v = s[k]!
              return row(
                k,
                options[k],
                typeof v === 'number' ? Math.round(v * 100) + '%' : typeof v === 'boolean' ? (v ? 'On' : 'Off') : v,
              )
            })
            .join('') +
          button('layout', 'Move the buttons<b>Open &nbsp; ›</b>', 'row') +
          (inApp || !document.fullscreenEnabled ? '' : button('full', 'Full screen<b>' + icon('full') + '</b>', 'row')) +
          `<p>Rival Ascent 3D. Developed by <b>${DEVELOPER}</b>.</p>` +
          '<p>Voices: Kenney, HaelDB (CC0) and SkyRae, “Female Warrior Grunts”, OpenGameArt (CC BY 3.0), edited.</p>'
        )
      case 'controls':
        if (touchScreen && !pad)
          return (
            head('How to play', 'Controls') +
            '<div class="help"><div><span class="stick"><i></i></span><span><b>Stick</b>Drag to move. Hold it at the edge to run. With arrows, tap twice and hold to run.</span></div>' +
            thumbs.map(([id, text]) => `<div><i class="act ${id}">${icon(id)}</i><span><b>${id}</b>${text}</span></div>`).join('') +
            '</div><p>Two players share this screen: player one has the left half, player two the right. Game pads work too.</p><p>In Settings you can choose arrows instead of the stick and move every button.</p>'
          )
        return (
          head('How to play', 'Controls') +
          `<table><thead><tr><th>Action</th><th>${icon('keys')} Arrows</th><th>WASD</th><th>${icon('pad')} Pad</th><th>P2 Num</th></tr></thead><tbody>${keys.map((r) => '<tr>' + r.map((x) => '<td>' + x + '</td>').join('') + '</tr>').join('')}</tbody></table>
 <p>Hold kick and release in green for a Star Strike. Chain three punches for a finisher. Special needs full energy.</p><p>Tap kick twice for a 360° kick. Kick in the air for a jumping kick. Attack while running for a flying strike.</p><p>Hold sprint to run, tap to dodge. Guard just before impact to parry. In two players, P1 uses WASD and P2 uses arrows and the number pad.</p><p>Mouse only: click the keys and drag the round stick. Turn on Keep moving to walk while you attack. In Settings you can move every button.</p>`
        )
      case 'moves':
        return (
          head('Move list', 'Pause') +
          pair
            .map((x, i) => '<h2>' + FIGHTERS[x].name + '</h2>' + moves(x, !!i && choice.mode === 'versus') + '<p class="tactic">' + FIGHTERS[x].tagline + '</p>')
            .join('')
        )
      case 'result': {
        const { won, mode, score, stats, ladder, player, rival } = result,
          mine = scores().find((x) => x.id === player)!,
          counts = countsForBoard(mode)
        if (phones?.fight) {
          return head(won ? 'Victory' : 'Defeat', 'Two phones') +
            `<h2>You · ${FIGHTERS[player].name} &nbsp; ${score.join(' – ')} &nbsp; Rival · ${FIGHTERS[rival].name}</h2>` +
            '<p>Two-phone fights do not count on the leaderboard.</p><p data-vote role="status"></p>' +
            button('rematch', 'Rematch', 'action') + button('change', 'Change fighters', 'item') +
            button('leave', 'Leave', 'item')
        }
        return (
          head(
            mode === 'versus'
              ? won
                ? 'P1 wins'
                : 'P2 wins'
              : ladder?.cleared
                ? 'Champion'
                : won
                  ? 'Victory'
                  : 'Defeat',
            FIGHTERS[player].name + '   ' + score.join(' – ') + '   ' + FIGHTERS[rival].name,
          ) +
          (ladder ? progressMap(ladder.rivals, ladder.index + Number(won)) : '') +
          `<div class="summary">${[stats.damage, stats.bestCombo, stats.stars, stats.parries, stats.seconds].map((v, i) => `<div>${['Damage', 'Best combo', 'Star strikes', 'Parries', 'Time'][i]}<b>${Math.round(v)}${i === 4 ? 's' : ''}</b></div>`).join('')}${counts ? `<div class="mine">${FIGHTERS[player].name} so far<b>${mine.won} won, ${mine.lost} lost</b></div>` : ''}</div>` +
          (won && ladder && !ladder.cleared ? button('next', 'Next fight', 'action') : '') +
          button('restart', 'Rematch', 'item') +
          (counts ? button('board', 'Leaderboard', 'item') : '<p>This fight does not count on the leaderboard.</p>') +
          button('quit', 'Main menu', 'item')
        )
      }
      default:
        return ''
    }
  }
  const inset = { left: 0, bottom: 0 }
  function measurePanel() {
    const panel = main.querySelector('article')
    const portrait = innerHeight >= innerWidth
    inset.left = panel && !portrait ? panel.offsetWidth / innerWidth : 0
    inset.bottom = panel && portrait ? panel.offsetHeight / innerHeight : 0
  }
  window.addEventListener('resize', measurePanel)
  function draw(id = '') {
    const switched = root.dataset.page !== page
    inset.left = inset.bottom = 0
    root.classList.toggle('still', s.reducedMotion)
    root.dataset.page = page
    main.className = page
    if (page === 'loading') {
      main.innerHTML = logo + '<progress max="1" value="0"></progress><small>Loading</small>'
      return
    }
    if (page === 'title') {
      main.innerHTML = logo + button('enter', touchScreen ? 'Tap to start' : 'Press any key / tap to start', 'action') + `<small class="by">Developed by <b>${DEVELOPER}</b></small>`
      return
    }
    if (page === 'film') {
      previousCaption = undefined
      if (!hud) main.innerHTML = ''
      main.insertAdjacentHTML('beforeend', '<div class="caption"></div>' + button('skip', 'Skip ›', 'skip'))
      return
    }
    if (page === 'match') {
      if (hud) for (const node of main.querySelectorAll('.caption,.skip')) node.remove()
      else hud = makeHud(main, host, () => act('pause'), phones?.fight?.side)
      if (s.showSpeed) {
        speed ??= new Speed()
        speed.resume(performance.now())
        speedLine ??= document.createElement('div')
        speedLine.className = 'speedLine'
        speedLine.textContent = speed.line
        main.prepend(speedLine)
        main.classList.add('measuring')
      } else speed = undefined
      return
    }
    if (page === 'layout') {
      bench = makeBench(main, host, touchScreen)
      return
    }
    main.innerHTML = `<article role="dialog" aria-modal="true" aria-label="${page}">${panel()}${['menu', 'pause', 'result'].includes(page) ? '' : back}</article>` + (page === 'menu' ? podium() : '')
    if (page === 'result' && speed) {
      const summary = document.createElement('div')
      summary.className = 'speedReport'
      summary.textContent = speed.summary()
      if (summary.textContent) main.append(summary)
    }
    measurePanel()
    if (switched && !s.reducedMotion) {
      const slash = document.createElement('div')
      slash.className = 'slash'
      main.append(slash)
      slash.onanimationend = () => slash.remove()
    }
    focus(
      id ||
        (['fighter', 'rival'].includes(page)
          ? selected()
          : page === 'arena'
            ? choice.arena
            : page === 'ladder'
              ? 'go'
              : ''),
      page === 'board' && switched,
    )
  }
  let thumbnails: Promise<void> | undefined
  function show(next: Screen) {
    if (next === 'loading' || next === 'menu') {
      speed = undefined
      speedLine = undefined
    }
    if (page === 'phones' && !phones?.fight) phones?.reset()
    clearWait()
    notice.textContent = ''
    root.classList.toggle('linked', !!phones?.fight)
    // The replay runs over the match page, so a thumb that rests on the stick is still there in the next round.
    const between = (screen === 'match' && next === 'film') || (screen === 'film' && next === 'match')
    paused = false
    screen = page = next
    if (!between) {
      hud?.dispose()
      hud = undefined
    }
    sub.textContent = ''
    if (next === 'match') pair = [choice.player, choice.rival]
    if (next === 'fighter' || next === 'rival') host.previewFighter(selected())
    if (next === 'ladder') {
      if (!slots.length) slots = choice.rivals?.slice() ?? ladderRivals(choice.player)
      host.previewArena(choice.arena)
    }
    if (next === 'arena') {
      thumbnails ??= loadObjectURL(places, 'image/webp')
        .then((url) => root.style.setProperty('--places', `url("${url}")`))
        .catch(() => { thumbnails = undefined })
      host.previewArena(choice.arena)
    }
    draw(next === 'menu' ? lastMode : '')
  }
  function act(id: string, d = 1) {
    if (!id) return
    host.sound(id === 'back' ? 'back' : id === 'enter' ? 'start' : 'confirm')
    if (page === 'phones') return phones!.act(id, d)
    if (id === 'phones' && phones) {
      page = 'phones'
      draw()
      return
    }
    if (phones?.fight) {
      if (id === 'leave' || (id === 'back' && page === 'result')) return phones.leave()
      // The other player can still open their menu to leave or hold a pause of their own.
      if (phones.fight.paused && page !== 'pause' && id !== 'pause') return
      if (id === 'rematch' || id === 'change') return phones.choose(id)
    }
    if (id === 'enter') return host.enter()
    if (id === 'skip') return host.skip()
    if (id === 'pause' && hud?.ended) return
    if (id === 'pause') {
      sub.textContent = ''
      paused = true
      host.pause(true)
      hud?.dispose()
      hud = undefined
      page = 'pause'
      draw()
      return
    }
    if (id === 'resume') {
      paused = false
      page = 'match'
      host.pause(false)
      draw()
      return
    }
    if (id === 'quit') return host.quit()
    if (id === 'restart') return host.rematch()
    if (id === 'next') return host.next()
    if (id === 'full') return host.fullscreen()
    if (id === 'settings' || id === 'controls' || id === 'moves' || id === 'board') {
      focusId = id
      sure = false
      page = id
      draw(id === 'board' ? 'back' : '')
      return
    }
    if (page === 'layout') {
      if (id !== 'back' && id !== 'done') return bench?.act(id)
      bench = undefined
      page = 'settings'
      draw('layout')
      return
    }
    if (id === 'layout') {
      page = id
      draw()
      return
    }
    if (id === 'forget') {
      if (sure) forget()
      sure = !sure
      draw('forget')
      return
    }
    if (id === 'back') {
      if (page === 'pause') return act('resume')
      if (page !== screen) {
        page = paused ? 'pause' : screen
        draw(focusId)
        return
      }
      if (page === 'fighter') return host.quit()
      if (page === 'rival' || page === 'ladder') return show('fighter')
      if (page === 'arena') return show('rival')
      if (page === 'result') return host.quit()
      return
    }
    if (page === 'settings') {
      const k = id as keyof typeof options,
        v = s[k]!
      if (typeof v === 'number') Object.assign(s, { [k]: wrap(Math.round(v * 10) + d, 11) / 10 })
      else if (typeof v === 'boolean') {
        Object.assign(s, { [k]: !v })
        if (k === 'leftHanded') mirrorLayouts(s.layouts)
      }
      else {
        const a: string[] = modesFor[k as keyof typeof modesFor]
        Object.assign(s, { [k]: a[wrap(a.indexOf(v) + d, a.length)] })
      }
      host.settingsChanged()
      draw(id)
      return
    }
    if (page === 'menu') {
      choice.mode = id as Choice['mode']
      lastMode = choice.mode
      slots = []
      return show('fighter')
    }
    if (page === 'opponent') {
      placeRival(slots, editing, id as FighterId)
      page = 'ladder'
      draw('slot' + editing)
      return
    }
    if (page === 'ladder') {
      if (id.startsWith('slot')) {
        editing = Number(id.slice(4))
        focusId = id
        page = 'opponent'
        draw(slots[editing] ?? FIGHTER_ORDER.find(x => !slots.includes(x)))
        return
      }
      if (id === 'less' || id === 'more') {
        if (id === 'less' && slots.length > 1) slots.pop()
        if (id === 'more' && slots.length < FIGHTER_ORDER.length) slots.push(null)
        draw(slots.length === 1 ? 'more' : slots.length === FIGHTER_ORDER.length ? 'less' : id)
        return
      }
      if (id === 'fill') {
        slots = fillRivals(slots)
        draw('go')
        return
      }
      if (id === 'go') {
        if (!validRivals(slots)) return
        choice.rivals = slots.slice()
      }
    }
    if (page === 'ladder' && id === 'openingArena') {
      choice.arena = ARENA_ORDER[wrap(ARENA_ORDER.indexOf(choice.arena) + d, ARENA_ORDER.length)]
      host.previewArena(choice.arena)
      draw(id)
      return
    }
    if (id === 'difficulty') {
      choice.difficulty = wrap(choice.difficulty + d, 5) as Difficulty
      draw(id)
      return
    }
    if (page === 'fighter' || page === 'rival') {
      if (id !== 'go' && id !== selected()) {
        if (page === 'fighter') slots = []
        choice[page === 'fighter' ? 'player' : 'rival'] = id as FighterId
        host.previewFighter(selected())
        draw(id)
        return
      }
      return show(page === 'rival' ? 'arena' : choice.mode === 'ladder' ? 'ladder' : 'rival')
    }
    if (page === 'arena' && id !== 'go' && choice.arena !== id) {
      choice.arena = id as Choice['arena']
      host.previewArena(choice.arena)
      draw(id)
      return
    }
    if (page === 'arena' || page === 'ladder') {
      try {
        localStorage.setItem('ra.picks', JSON.stringify(choice))
      } catch {}
      host.start({ ...choice })
    }
  }
  // The title starts from a click anywhere, not only on its button.
  root.onclick = (e) => {
    const b = (e.target as Element).closest('button')
    if (page === 'title') act('enter')
    else if (b?.dataset.id && !b.disabled)
      act(
        b.dataset.id,
        b.classList.contains('row') &&
          e.detail > 0 &&
          e.clientX < (b.querySelector('b') ?? b).getBoundingClientRect().left + 24
          ? -1
          : 1,
      )
  }
  /** The Back button of a phone. False: nothing to go back to, so the app may close. */
  function goBack(): boolean {
    if (page === 'loading' || page === 'title' || page === 'menu') return false
    if (page === 'match') act('pause')
    else act(page === 'film' ? 'skip' : 'back')
    return true
  }
  function nav(key: string) {
    if (page === 'loading') return false
    if (page === 'title') {
      act('enter')
      return true
    }
    const escape = key === 'Escape' || key === 'KeyP'
    if (page === 'match') {
      if (escape) act('pause')
      return escape
    }
    if (page === 'film') {
      if (key === 'Tab') {
        focus('skip')
        return true
      }
      if (escape || key === 'Enter' || key === 'Space') act('skip')
      return true
    }
    if (escape || key === 'Backspace') {
      act('back')
      return true
    }
    const all = buttons(),
      i = all.indexOf(document.activeElement as HTMLButtonElement),
      id = all[i]?.dataset.id || ''
    if (key === 'Enter' || key === 'Space') {
      act(id)
      return true
    }
    const h = key === 'ArrowLeft' || key === 'ArrowRight',
      d = key === 'ArrowLeft' || key === 'ArrowUp' || key === 'prev' ? -1 : 1
    if ((page === 'fighter' || page === 'rival') && FIGHTER_ORDER.includes(id as FighterId) && (key === 'ArrowUp' || key === 'ArrowDown')) {
      const columns = Math.ceil(FIGHTER_ORDER.length / 2)
      const next = FIGHTER_ORDER[FIGHTER_ORDER.indexOf(id as FighterId) + columns * d]
      if (next) act(next)
      else focus(d > 0 ? 'go' : 'back')
      return true
    }
    if (all[i]?.closest('.lineup,.keypad') && (key === 'ArrowUp' || key === 'ArrowDown')) {
      const grid = all.filter(b => b.closest('.lineup,.keypad'))
      const n = grid.indexOf(all[i]) + (all[i].closest('.keypad') ? 3 : 6) * d
      const adjacent = d < 0 ? all[all.indexOf(grid[0]) - 1] : all[all.indexOf(grid.at(-1)!) + 1]
      focus((grid[n] ?? adjacent)?.dataset.id ?? 'back')
      return true
    }
    if (h && all[i]?.classList.contains('row') && id !== 'full') act(id, d)
    else if (h && (page === 'fighter' || page === 'rival'))
      act(FIGHTER_ORDER[wrap(FIGHTER_ORDER.indexOf(selected()) + d, FIGHTER_ORDER.length)])
    else if (page === 'arena' && (h || key === 'ArrowUp' || key === 'ArrowDown') && i >= 0 && i < ARENA_ORDER.length) {
      const n = h ? wrap(i + d, ARENA_ORDER.length) : i + 3 * d
      if (n < 0) focus('back')
      else if (n >= ARENA_ORDER.length) focus(choice.mode === 'single' ? 'difficulty' : 'go')
      else if (ARENA_ORDER[n] === choice.arena) focus(choice.arena)
      else act(ARENA_ORDER[n])
    }
    else if (h || ['ArrowUp', 'ArrowDown', 'Tab', 'prev'].includes(key)) {
      const b = all[wrap(i + d, all.length)]
      if (b) {
        const target = b.dataset.id!
        if (
          (key === 'ArrowDown' || key === 'ArrowUp') &&
          page === 'arena' &&
          ARENA_ORDER.includes(target as Choice['arena']) &&
          target !== choice.arena
        )
          act(target)
        else if (
          (key === 'ArrowDown' || key === 'ArrowUp') &&
          (page === 'fighter' || page === 'rival') &&
          FIGHTER_ORDER.includes(target as FighterId) &&
          target !== selected()
        )
          act(target)
        else {
          host.sound('move')
          b.focus()
        }
      }
    } else return false
    return true
  }
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return
      pad = false
      if (e.repeat && !e.code.startsWith('Arrow')) {
        if (page !== 'match') e.preventDefault()
        return
      }
      if ((page === 'phones' && phones?.keyboard(e.code)) || nav(e.shiftKey && e.code === 'Tab' ? 'prev' : e.code)) {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
    },
    true,
  )
  // A finger on the glass brings the pages for fingers back after a game pad was used.
  window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') pad = false }, true)
  let held = 0
  return {
    show, phones,
    back: goBack,
    pause() { if (page === 'match') act('pause') },
    inset,
    get screen() {
      return screen
    },
    progress(f) {
      const p = main.querySelector('progress')
      if (p) {
        p.value = f
        p.nextElementSibling!.textContent = 'Loading  ' + Math.round(f * 100) + '%'
      }
    },
    hud(m, c, dt) {
      pair = c.fighters
      if (!paused) {
        hud?.tick(m, c, dt)
        if (speed && speedLine && speed.sample(performance.now(), meter, phones?.fight?.diagnostics) &&
            speedLine.textContent !== speed.line) speedLine.textContent = speed.line
      }
    },
    event(e) {
      if (!paused) hud?.event(e)
    },
    subtitle(t) {
      const line = t || ''
      if (sub.textContent !== line) sub.textContent = line
    },
    wipe() {
      if (phones?.fight?.sync.settings.reducedMotion ?? s.reducedMotion) return
      root.querySelector('.wipe')?.remove()
      const band = document.createElement('div')
      band.className = 'wipe'
      band.innerHTML = logo
      band.onanimationend = (e) => e.target === band && band.remove()
      root.append(band)
    },
    result(r) {
      result = r
      if (screen === 'result') draw()
    },
    film(c, kind) {
      if (page !== 'film') return
      if (previousCaption !== undefined && previousKind === kind &&
          previousCaption?.title === c?.title && previousCaption?.detail === c?.detail &&
          previousCaption?.side === c?.side && previousCaption?.color === c?.color &&
          previousCaption?.kicker === c?.kicker) return
      previousCaption = c && { ...c }
      previousKind = kind
      const el = main.querySelector<HTMLElement>('.caption')!
      el.classList.toggle('right', c?.side === 1 && kind !== 'replay')
      el.classList.toggle('low', kind === 'replay')
      el.style.setProperty('--tone', c?.color || '#defa45')
      el.innerHTML = c
        ? head(c.title, kind === 'walkout' && phones?.fight
          ? (c.side === phones.fight.side ? 'You' : 'Rival') + ' · ' + c.kicker : c.kicker) + '<div>' + c.detail + '</div>'
        : kind === 'replay'
          ? '<small>Replay</small>'
          : kind === 'victory'
            ? (phones?.fight && phones.fight.sync.match.state.winner !== phones.fight.side ? '<h1>Defeat</h1>' : '<h1>Victory</h1>')
            : ''
    },
    update() {
      const fight = phones?.fight
      if (fight) {
        updateNotice()
        if (page === 'result') {
          const vote = main.querySelector<HTMLElement>('[data-vote]')!
          const message = fight.vote ? 'Waiting for your rival' : fight.peerVote === 'rematch' ? 'Your rival wants a rematch'
            : fight.peerVote === 'change' ? 'Your rival wants to change fighters' : ''
          if (vote.textContent !== message) {
            vote.textContent = message
            if (fight.vote) {
              for (const b of buttons()) if (b.dataset.id !== 'leave') b.disabled = true
              focus('leave')
            }
          }
        }
      }
      if (page === 'phones') {
        const delay = main.querySelector('[data-delay]')
        if (delay && delay.textContent !== phones!.delay()) delay.textContent = phones!.delay()
      }
      let mask = 0
      for (const g of connected()) {
        if (!g) continue
        for (let i = 0; i < 16; i++) if (g.buttons[i]?.pressed) mask |= 1 << i
        if (g.axes[0] < -0.6) mask |= 1 << 14
        if (g.axes[0] > 0.6) mask |= 1 << 15
        if (g.axes[1] < -0.6) mask |= 1 << 12
        if (g.axes[1] > 0.6) mask |= 1 << 13
      }
      const edge = mask & ~held
      held = mask
      if (!edge) return
      pad = true
      if (edge & 512) nav(page === 'match' || paused ? 'Escape' : 'Enter')
      else if (page === 'title' || edge & 1) nav('Enter')
      else if (edge & 2) nav('Backspace')
      else if (edge & 61440) nav(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'][31 - Math.clz32(edge) - 12])
    },
  }
}
