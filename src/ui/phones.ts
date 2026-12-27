import type { ArenaId, FighterId, UIHost } from '../contract'
import { ARENAS, ARENA_ORDER, FIGHTERS, FIGHTER_ORDER } from '../data'
import { phoneCode, validAddress, type Link } from '../net/link'
import { newFight, PhoneFight, validStart } from '../net/phoneFight'
import { face, icon } from './art'

export type PhoneHost = UIHost & {
  startLinked?(game: PhoneFight): void
}

const errors: Record<string, string> = {
  hotspot: 'Turn on your Wi-Fi hotspot, then try Host again.',
  wifi: 'No Wi-Fi. Join your friend’s hotspot first.',
  search: 'Host not found. Check the hotspot or enter the address.',
  address: 'Check the host address and your Wi-Fi connection.',
  version: 'Different game versions. Update both phones to the same version.',
  settings: 'Open Wi-Fi or Hotspot in Android Settings, then return here.',
  left: 'Your rival left.',
  paused: 'The pause lasted too long. Connect again.',
  lost: 'Connection lost. Check the hotspot and try again.',
  webview: 'Update Android System WebView to connect.',
}
const key = (id: string, text: string, cls = 'action') => `<button data-id="${id}" class="${cls}">${text}</button>`
const keys = ['1','2','3','4','5','6','7','8','9','.','0','erase']

export function makePhones(link: Link, host: Pick<PhoneHost, 'previewArena' | 'previewFighter' | 'quit' | 'startLinked'>,
                           draw: (id?: string) => void, motion = () => false) {
  let reduced = false
  let page: 'new' | 'home' | 'manual' | 'waiting' | 'searching' | 'address' | 'picks' = 'new'
  let opening = false, suspended = false, slow = false
  let error = '', address = '', rivalAway = false, rivalReduced = false
  let fight: PhoneFight | null = null
  let away = false, nativeAway = false, hiddenAway = false
  let timeout: ReturnType<typeof setTimeout> | undefined
  let mine: FighterId = 'ember', rival: FighterId | null = null, arena: ArenaId = 'shrine'
  let ready = false, rivalReady = false, revision = 0
  const hosting = () => link.role === 'host'
  const focus = () => (globalThis.document?.activeElement as HTMLElement)?.dataset?.id
  const delay = () => link.rtt ? Math.max(1, Math.round(link.rtt / 2)) + ' ms' : '…'

  function stopFight() {
    if (!fight) return
    fight.sync.lost()
    fight = null
    host.quit()
  }
  function reset() {
    clearTimeout(timeout)
    link.leave()
    stopFight()
    nativeAway = hiddenAway = away = false
    page = 'new'
    suspended = slow = false
    ready = rivalReady = rivalAway = false
    error = address = ''
    rival = null
    revision = 0
  }
  function look() {
    reset()
    page = 'home'
    timeout = setTimeout(() => {
      slow = true
      draw(focus())
    }, 15000)
    link.look()
  }
  function publish() {
    link.sendSure({ type: 'pick', fighter: mine, ready, revision, reduced, ...(hosting() && { arena }) })
  }
  function picks() {
    const fighters: [FighterId, FighterId] = hosting() ? [mine, rival!] : [rival!, mine]
    return { fighters, arena }
  }
  function start(settings: ReturnType<typeof newFight>) {
    fight = new PhoneFight(settings, hosting() ? 0 : 1, link)
    fight.peerAway = rivalAway
    fight.away = away
    host.startLinked?.(fight)
  }
  function bothReady() {
    return fight ? fight.vote === 'rematch' && fight.peerVote === 'rematch' : ready && rivalReady
  }
  function checkReady() {
    if (fight?.vote && fight.peerVote && !bothReady()) {
      // Both want to keep playing and at least one wants to change fighters.
      stopFight()
      ready = rivalReady = false
      revision++
      publish()
      host.previewFighter(mine)
      draw(mine)
    } else if (hosting() && bothReady() && !away && !rivalAway) {
      const settings = newFight(picks(), link.rtt, reduced, rivalReduced, fight?.seed)
      link.sendSure({ type: 'begin', revision, settings })
      start(settings)
    }
  }
  function leave(reason = '') {
    reset()
    page = 'home'
    error = reason
    draw('again')
  }
  function updateAway() {
    rivalAway = nativeAway || hiddenAway
    if (fight) {
      fight.peerAway = rivalAway
      fight.away = away
    }
    clearTimeout(timeout)
    if (away || rivalAway) timeout = setTimeout(() => leave(errors.paused), 15000)
    checkReady()
    if (!fight) draw(focus())
  }
  function background(on: boolean) {
    if (page === 'home') {
      if (on && link.search) {
        clearTimeout(timeout)
        suspended = true
        link.leave()
      } else if (!on && suspended) look()
      return
    }
    if (page !== 'picks' || away === on) return
    away = on
    link.sendSure({ type: 'away', on })
    updateAway()
  }
  function choose(type: 'rematch' | 'change') {
    fight?.choose(type)
    checkReady()
  }
  link.onFast = data => fight?.sync.fast(data)
  link.onState = (state, reason = '') => {
    if (state === 'off') return
    if (state === 'looking' || state === 'pairing') {
      error = errors[reason] ?? ''
      if (!opening) draw(focus())
      return
    }
    if (state === 'lost') {
      const manual = page === 'waiting' || page === 'searching' || page === 'address'
      reset()
      page = manual ? 'manual' : 'home'
      error = errors[reason] ?? errors.lost
      if (!opening) draw(manual ? 'manual' : 'again')
    } else if (state === 'connected') {
      clearTimeout(timeout)
      reduced = motion()
      page = 'picks'
      mine = hosting() ? 'ember' : 'tide'
      arena = 'shrine'
      publish()
      host.previewFighter(mine)
      draw(mine)
    } else {
      page = state
      if (validAddress(reason)) address = reason
      if (reason === 'version') error = errors.version
      draw()
    }
  }
  link.onSure = message => {
    if (page !== 'picks' || !message) return
    if (message.type === 'peerPaused') {
      nativeAway = message.paused
      return updateAway()
    }
    if (message.type === 'away' && typeof message.on === 'boolean') {
      hiddenAway = message.on
      return updateAway()
    }
    if (message.type === 'begin') {
      if (!hosting() && bothReady() && message.revision === revision && Object.keys(message).length === 3 &&
          validStart(message.settings, picks(), reduced || rivalReduced, fight?.seed)) start(message.settings)
      return
    }
    if (fight) {
      fight.receive(message)
      if (fight.peerVote) checkReady()
      return
    }
    const firstPick = !rival
    if (message.type === 'pick') {
      if (!FIGHTER_ORDER.includes(message.fighter) || typeof message.ready !== 'boolean' || typeof message.reduced !== 'boolean'
          || !Number.isSafeInteger(message.revision) || message.revision < revision) return
      if (hosting()) {
        if (message.revision !== revision) return
      } else {
        if (!ARENA_ORDER.includes(message.arena)) return
        // A new arena needs fresh consent even if the host cycles back to the same one.
        const changed = revision !== message.revision
        if (changed) ready = false
        arena = message.arena
        revision = message.revision
        if (changed) publish()
      }
      rivalReduced = message.reduced
      rival = message.fighter
      rivalReady = message.ready
    } else return
    checkReady()
    if (!fight) draw(firstPick ? 'ready' : focus())
  }

  function searchPanel() {
    const search = link.search
    const choices = search?.rivals.filter(r => r.compatible) ?? []
    const mismatch = search?.rivals.some(r => !r.compatible)
    const status = !search ? '' : search.automatic || search.chosen ? 'Found! Connecting…'
      : choices.length ? 'Found your friend?' : 'Looking for your friend…'
    const hint = !slow || !search ? ''
      : search.chosen && !search.automatic ? 'Ask your friend to tap your code on their screen.'
      : search.chosen ? 'Still waiting. If this hotspot blocks connections, try the other phone’s hotspot.'
      : choices.length ? ''
      : !search.address ? 'No local Wi-Fi yet. Connect to your friend’s hotspot.'
      : search.gateway === 'ap' ? 'No reply yet. Ask your friend to open Two phones on your hotspot.'
      : 'No reply on this Wi-Fi. Check that you joined your friend’s hotspot, even without internet.'
    const note = error || (mismatch && !choices.length ? errors.version : hint)
    const steps = key('hotspot', '<b>1</b><span>One phone<strong>Turn on the hotspot</strong></span>' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 18a10 10 0 1 1 14 0M8 15a6 6 0 1 1 8 0M12 12v10M8 22h8"/></svg>', 'setup') +
      key('wifi', '<b>2</b><span>Other phone<strong>Connect to it via Wi-Fi</strong></span>' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 8Q12 0 22 8M5 12Q12 6 19 12M8 16Q12 12 16 16M11 20h2"/></svg>', 'setup')
    const codes = search && (!search.automatic || slow && search.chosen) && choices.length ?
      `<p>Your code <b>${phoneCode(search.address)}</b> · ${search.chosen ? 'Wait for the other phone.' : 'Tap your friend’s code on each phone.'}</p>` +
      (search.chosen ? key('again', 'Choose again', 'byHand') :
        `<div class="nearby">${choices.map(r => key('pick-' + r.address, phoneCode(r.address))).join('')}</div>`) : ''
    return (search ? `<div class="finding" role="status">${icon('phones')}${status}</div>` : key('again', 'Look again')) +
      (note ? `<p role="alert">${note}</p>` : '') + (codes || steps) + key('hand', 'Connect by hand', 'byHand')
  }

  function panel() {
    // The UI first calls panel() when the menu opens. Later redraws must
    // preserve the same socket, selection and help timer.
    if (page === 'new') {
      opening = true
      look()
      opening = false
    }
    const note = error ? `<p role="alert">${error}</p>` : ''
    const heading = (tag: string, title: string) => `<small>${tag}</small><h1>${title}</h1>`
    switch (page) {
      case 'new':
      case 'home': {
        const search = link.search
        const tag = search?.automatic ? 'Your code ' + phoneCode(search.address) : 'Local Wi-Fi'
        return heading(tag, 'Two phones') + searchPanel()
      }
      case 'manual':
        return heading('Two phones', 'Connect by hand') + note +
          key('host', icon('phones') + ' Host', 'item') +
          '<p>Choose this on the phone sharing its hotspot.</p>' +
          key('join', icon('versus') + ' Join', 'item') +
          '<p>Choose this on the other phone. On home Wi-Fi, enter the address shown by Host.</p>' +
          key('manual', 'Enter address')
      case 'waiting':
        return heading('Host', 'Waiting for rival') + note +
          '<p>Ask your friend to choose Join.</p>' +
          `<div class="ip"><small>Host address</small><output>${address || '…'}</output></div>` +
          '<p>If Join fails, ask them to enter this address. If both phones are on home Wi-Fi, use the address first.</p>'
      case 'searching':
        return heading('Join', 'Finding host…') +
          '<p>Stay connected to your friend’s hotspot.</p>' + key('manual', 'Enter address')
      case 'address':
        return heading('Join', 'Host address') + note +
          `<output class="digits">${address || 'Type the address shown on the host'}</output>
          <div class="keypad">${keys.map(k => key(k, k === 'erase' ? 'Delete' : k, '')).join('')}</div>` + key('connect', 'Connect')
      case 'picks': {
        const search = link.search
        const code = search?.chosen ? phoneCode(hosting() ? search.address : search.chosen) : ''
        const tag = `Connected ${code} · <span data-delay>${delay()}</span>`
        const fighter = (id: FighterId | null, who: string, locked: boolean) =>
          `<div class="${locked ? 'locked' : ''}">${id ? face(id) : ''}<span>${who}${locked ? ' · Ready' : ''}<strong>${id ? FIGHTERS[id].name : '…'}</strong></span></div>`
        const mirror = rival === mine
        const pair = `<div class="pair">${fighter(mine, mirror ? 'You · Start left' : 'You', ready)}${fighter(rival, mirror ? 'Rival · Start right' : 'Rival', rivalReady)}</div>`
        const grid = `<div class="lineup">${FIGHTER_ORDER.map(id =>
          `<button data-id="${id}" aria-pressed="${id === mine}" ${ready ? 'disabled' : ''}>${face(id)}<span>${FIGHTERS[id].name}</span></button>`).join('')}</div>`
        const place = ARENAS[arena].name
        return heading(tag, ready ? 'Waiting for rival' : 'Pick a fighter') + pair + grid +
          (hosting() && !ready ? key('place', `Arena<b>‹ &nbsp; ${place} &nbsp; ›</b>`, 'row') :
            `<div class="row">Arena<b>${place}</b></div>`) +
          (rivalAway ? '<p role="alert">Your rival left the app. Waiting for them to return…</p>' :
            ready ? '<p>You’re ready. Your rival is choosing.</p>' :
            rival ? key('ready', 'Ready') : '<p>Connecting…</p>')
      }
    }
  }
  function act(id: string, direction = 1) {
    if (id === 'back') {
      if (page === 'home' || page === 'new') {
        reset()
        return host.quit()
      }
      if (page === 'manual' || page === 'picks') return look()
      const last = hosting() ? 'host' : 'join'
      reset()
      page = 'manual'
      return draw(last)
    }
    if (page === 'home') {
      if (id === 'again') return look()
      if (id === 'wifi' || id === 'hotspot') return link.settings(id)
      if (id.startsWith('pick-')) return link.select(id.slice(5))
      if (id === 'hand') {
        reset()
        page = 'manual'
        return draw('host')
      }
    }
    if (id === 'manual') {
      reset()
      page = 'address'
      return draw()
    }
    if (id === 'host' || id === 'join') {
      reset()
      return id === 'host' ? link.host() : link.join()
    }
    if (page === 'address') {
      error = ''
      if (id === 'connect') {
        if (validAddress(address)) return link.join(address)
        error = 'Enter a local address like 192.168.43.1.'
      } else if (id === 'erase') address = address.slice(0, -1)
      else if (keys.includes(id) && address.length < 15) address += id
      return draw(id)
    }
    if (page !== 'picks' || ready || fight) return
    if (id === 'ready' && rival && !rivalAway) ready = true
    else if (id === 'place' && hosting()) {
      arena = ARENA_ORDER[(ARENA_ORDER.indexOf(arena) + direction + ARENA_ORDER.length) % ARENA_ORDER.length]
      revision++
      rivalReady = false
      host.previewArena(arena)
    } else if (FIGHTER_ORDER.includes(id as FighterId)) {
      mine = id as FighterId
      host.previewFighter(mine)
    } else return
    publish()
    checkReady()
    if (!fight) draw(id)
  }
  function keyboard(code: string) {
    if (page !== 'address') return false
    const digit = /^(?:Digit|Numpad)(\d)$/.exec(code)?.[1]
    const id = digit ?? ({ Period: '.', NumpadDecimal: '.', Backspace: 'erase', Delete: 'erase', NumpadEnter: 'connect' } as Record<string, string>)[code]
    if (code === 'Enter' && validAddress(address)) {
      act('connect')
      return true
    }
    if (!id) return false
    act(id, 1)
    return true
  }
  return { panel, act, keyboard, reset, delay, leave, background, choose, get fight() { return fight } }
}
