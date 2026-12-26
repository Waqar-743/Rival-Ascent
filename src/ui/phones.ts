import type { ArenaId, FighterId, UIHost } from '../contract'
import { ARENAS, ARENA_ORDER, FIGHTERS, FIGHTER_ORDER } from '../data'
import { validAddress, type Link } from '../net/link'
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
  version: 'Both phones need the same game version.',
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
  let page: 'home' | 'waiting' | 'searching' | 'address' | 'picks' = 'home'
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
    page = 'home'
    ready = rivalReady = rivalAway = false
    error = address = ''
    rival = null
    revision = 0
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
    error = reason
    draw('host')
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
    if (state === 'lost') {
      reset()
      error = errors[reason] ?? errors.lost
      draw(reason === 'search' || reason === 'address' ? 'manual' : 'host')
    } else if (state === 'connected') {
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
    if (!fight) draw(focus())
  }

  function panel() {
    const note = error ? `<p role="alert">${error}</p>` : ''
    const heading = (tag: string, title: string) => `<small>${tag}</small><h1>${title}</h1>`
    switch (page) {
      case 'home':
        return heading('Local Wi-Fi', 'Two phones') + note +
          key('host', icon('phones') + ' Host', 'item') +
          '<p>Turn on your hotspot and let your friend join it.</p>' +
          key('join', icon('versus') + ' Join', 'item') +
          '<p>Join your friend’s hotspot, then search for their game.</p>' +
          (error === errors.search || error === errors.address ? key('manual', 'Enter address') : '')
      case 'waiting':
        return heading('Host', 'Waiting for rival') + note +
          '<p>Ask your friend to choose Join.</p>' +
          `<div class="ip"><small>Host address</small><output>${address || '…'}</output></div>` +
          '<p>If the search fails, give them this address.</p>'
      case 'searching':
        return heading('Join', 'Finding host…') +
          '<p>Stay connected to your friend’s hotspot.</p>' + key('manual', 'Enter address')
      case 'address':
        return heading('Join', 'Host address') + note +
          `<output class="digits">${address || 'Type the address shown on the host'}</output>
          <div class="keypad">${keys.map(k => key(k, k === 'erase' ? 'Delete' : k, '')).join('')}</div>` + key('connect', 'Connect')
      case 'picks': {
        const tag = `Connected · <span data-delay>${delay()}</span>`
        const fighter = (id: FighterId | null, who: string, locked: boolean) =>
          `<div class="${locked ? 'locked' : ''}">${id ? face(id) : ''}<span>${who}${locked ? ' · Ready' : ''}<strong>${id ? FIGHTERS[id].name : '…'}</strong></span></div>`
        const pair = `<div class="pair">${fighter(mine, 'You', ready)}${fighter(rival, 'Rival', rivalReady)}</div>`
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
      if (page === 'home') return host.quit()
      const last = hosting() ? 'host' : 'join'
      reset()
      return draw(last)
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
