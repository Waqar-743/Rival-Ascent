import type { UIHost, Side, GameEvent, MatchConfig, MatchState } from '../contract'
import { STAR_MIN, STAR_MAX, CHARGE_SECONDS } from '../sim'
import { FIGHTERS } from '../data'
import { face, icon } from './art'
import { createControls } from './controls'
import { touchScreen as touch } from '../device'
import { meter as picture } from '../render/meter'
type Tip = 'star' | 'guard' | 'special'
const seen = new Set<Tip>()
try {
  for (const key of ['star', 'guard', 'special'] as const)
    if (localStorage.getItem('ra.' + key) === '1') seen.add(key)
} catch {}
function remember(key: Tip) {
  if (seen.has(key)) return
  seen.add(key)
  try {
    localStorage.setItem('ra.' + key, '1')
  } catch {}
}
export function makeHud(el: HTMLElement, host: UIHost, pause: () => void, local?: Side) {
  // Input slot zero always belongs to this device. Simulation sides stay in host order.
  const mine = local ?? 0, linked = local !== undefined
  let lite = picture.lite >= 1
  el.parentElement?.classList.toggle('lite', lite)
  el.innerHTML = `<div class="clock"></div><button class="pauseBtn" aria-label="Pause">${icon('pause')}</button><div class="announce" role="status"></div><div class="hint"></div><div class="touch"></div>`
  const get = (q: string) => el.querySelector<HTMLElement>(q)!
  const clock = get('.clock'),
    announce = get('.announce'),
    hint = get('.hint'),
    layer = get('.touch')
  get('.pauseBtn').onclick = pause
  let controls: ReturnType<typeof createControls> | undefined
  let ended = false
  let sides: ReturnType<typeof side>[] | undefined,
    time = -1,
    hits = 0,
    quietUntil = 0,
    hideAt = 0,
    nextAt = 0,
    training = false
  const subtitle = el.parentElement?.querySelector('aside')
  let specialReady = false
  let current: Tip | null = null
  function dismiss() {
    if (!current) return
    current = null
    hint.textContent = ''
    nextAt = performance.now() + 1200
  }
  function teach(m: MatchState, c: MatchConfig) {
    const now = performance.now(),
      p = m.fighters[mine],
      r = m.fighters[1 - mine]
    const idle = p.mode === 'free' && p.grounded && !p.guarding && !p.sprinting && p.charge < 0
    const range = FIGHTERS[p.id].moves.kick.range
    const near = (p.pos.x - r.pos.x) ** 2 + (p.pos.z - r.pos.z) ** 2 <= range * range
    if (m.phase !== 'fight' || now < quietUntil) {
      dismiss()
      return
    }
    if (current) {
      if (
        now >= hideAt ||
        (current === 'star' && (!near || !idle || p.vel.x ** 2 + p.vel.z ** 2 >= 0.05)) ||
        (current === 'special' && p.energy < 100) ||
        (current === 'guard' && p.guarding)
      )
        dismiss()
      return
    }
    if (now < nextAt || !idle || subtitle?.textContent) return
    const pad = host.input.device === 'gamepad',
      wasd = (!linked && c.mode === 'versus') || host.settings.scheme === 'wasd'
    if (specialReady && p.energy >= 100 && !seen.has('special')) {
      current = 'special'
      hint.textContent =
        'Energy full! ' + (touch && !pad ? 'Tap Special' : 'Press ' + (pad ? 'LB' : wasd ? 'U' : 'E') + ' for your special')
    } else if (hits >= 2 && !seen.has('guard')) {
      current = 'guard'
      hint.textContent = 'Tap ' + (pad ? 'RB' : touch ? 'Guard' : 'Space') + ' just before impact to parry'
    } else if (near && !seen.has('star') && p.vel.x ** 2 + p.vel.z ** 2 < 0.05) {
      current = 'star'
      hint.textContent =
        'Hold ' + (pad ? 'A' : touch ? 'Kick' : wasd ? 'K' : 'D') + ' to charge, release in the green'
      hint.title = 'Full charge in ' + CHARGE_SECONDS + 's'
    }
    if (current) {
      remember(current)
      hideAt = now + 4800
    }
  }
  function side(i: number, c: MatchConfig) {
    const f = FIGHTERS[c.fighters[i]],
      box = document.createElement('div')
    box.className = 'side s' + (mine ? 1 - i : i)
    const labelText = linked ? (i === mine ? 'You' : 'Rival') : i ? (c.mode === 'versus' ? 'P2' : 'CPU') : 'P1'
    if (i && c.mode !== 'versus') box.classList.add('cpu')
    box.style.setProperty('--tone', f.color)
    box.innerHTML = `<div class="strip"><div class="avatar">${face(f.id)}<svg viewBox="0 0 100 100"><path d="M5 52A45 45 0 0 0 95 52" pathLength="100" fill="none" stroke="#fff9db" stroke-width="7"/></svg><i class="stamina"></i></div>
 <div class="bars"><div class="name">${f.name} <small>${labelText}</small><b></b></div><div class="hp"><i></i><i></i></div><div class="energy"><i></i></div><em>Special ready</em></div></div>
 <div class="combo"></div><div class="call"></div><div class="charge" hidden><strong></strong><div><i style="left:${STAR_MIN * 100}%;width:${(STAR_MAX - STAR_MIN) * 100}%"></i><u></u></div></div>`
    el.append(box)
    const q = (s: string) => box.querySelector<HTMLElement>(s)!
    const hp = q('.hp i:last-child'),
      trail = q('.hp i'),
      energy = q('.energy i'),
      arc = q('path'),
      stamina = q('.stamina'),
      pips = q('b'),
      meter = q('.charge'),
      mark = q('u'),
      label = q('strong'),
      combo = q('.combo'),
      call = q('.call')
    // the buttons of this player, if they are on the screen
    const pads = controls!.panels[mine ? 1 - i : i]
    const kick = pads?.querySelector<HTMLElement>('.kick')
    const special = pads?.querySelector<HTMLElement>('.special')
    let h = -1,
      en = -1,
      st = -1,
      w = -1,
      ch = -1,
      chargeText = '',
      star = false,
      falling = false
    return {
      combo,
      call,
      tick(m: MatchState, changed: boolean) {
        const a = m.fighters[i]
        if (w !== m.wins[i]) {
          w = m.wins[i]
          pips.innerHTML = '<i></i>'.repeat(w) + '<i class="empty"></i>'.repeat(Math.max(0, c.target - w))
        }
        if (h !== a.hp) {
          if (falling !== (h > a.hp)) {
            falling = h > a.hp
            trail.style.transition = falling ? 'transform .4s .22s' : 'none'
          }
          if ((h <= 22 && h >= 0) !== (a.hp <= 22)) box.classList.toggle('danger', a.hp <= 22)
          h = a.hp
          trail.style.transform = hp.style.transform = 'scaleX(' + h / 100 + ')'
        }
        if (changed || en !== a.energy) {
          if ((en >= 100) !== (a.energy >= 100)) {
            box.classList.toggle('ready', a.energy >= 100)
            pads?.classList.toggle('charged', a.energy >= 100)
          }
          en = a.energy
          energy.style.transform = 'scaleX(' + en / 100 + ')'
          if (!lite) special?.style.setProperty('--energy', en + '%')
        }
        if (changed || st !== Math.round(a.stamina)) {
          st = Math.round(a.stamina)
          if (lite) stamina.style.transform = 'scaleX(' + st / 100 + ')'
          else arc.setAttribute('stroke-dasharray', st + ' 100')
        }
        if (changed || ch !== a.charge) {
          if ((ch < 0) !== (a.charge < 0)) {
            meter.hidden = a.charge < 0
            pads?.classList.toggle('charging', a.charge >= 0)
          }
          ch = a.charge
          if (ch >= 0) {
            mark.style.transform = 'translateX(' + ch * 100 + '%)'
            const green = ch >= STAR_MIN && ch <= STAR_MAX
            const msg = green ? 'Release!' : ch > STAR_MAX ? 'Late' : 'Charge'
            if (chargeText !== msg) {
              if ((chargeText === 'Release!') !== green) meter.classList.toggle('green', green)
              label.textContent = chargeText = msg
            }
            if (!lite) kick?.style.setProperty('--power', ch * 100 + '%')
          }
        }
        if (a.attack?.star && !star) {
          flash(call, 'Star strike!')
          if (i === mine) remember('star')
        }
        star = !!a.attack?.star
      },
    }
  }
  const flashes = new Map<HTMLElement, Animation>()
  function flash(node: HTMLElement, msg: string) {
    if (node === announce) {
      quietUntil = performance.now() + 1100
      dismiss()
    }
    node.classList.toggle('star', msg === 'Star strike!')
    if (node.textContent !== msg) node.textContent = msg
    flashes.get(node)?.cancel()
    const flash = node.animate(
      [
        { opacity: 1, scale: host.settings.reducedMotion ? '1' : '1.18' },
        { opacity: 1, scale: '1', offset: 0.16 },
        { opacity: 1, offset: 0.72 },
        { opacity: 0 },
      ],
      { duration: 1100 },
    )
    flashes.set(node, flash)
    flash.onfinish = () => {
      if (flashes.get(node) !== flash) return
      flashes.delete(node)
      node.textContent = ''
    }
  }
  return {
    dispose() {
      for (const animation of flashes.values()) animation.cancel()
      flashes.clear()
      controls?.dispose()
    },
    get ended() {
      return ended
    },
    tick(m: MatchState, c: MatchConfig, _dt: number) {
      controls ??= createControls(layer, host, touch, !linked && c.mode === 'versus', linked)
      controls.update(m, c)
      ended = m.phase === 'matchEnd'
      if (!sides) {
        sides = [side(0, c), side(1, c)]
        training = c.mode === 'training'
      }
      const n = training ? 0 : Math.ceil(m.clock)
      if (n !== time) {
        time = n
        clock.textContent = training ? '–' : String(n)
      }
      const changed = lite !== (picture.lite >= 1)
      if (changed) {
        lite = !lite
        el.parentElement?.classList.toggle('lite', lite)
      }
      sides[0].tick(m, changed)
      sides[1].tick(m, changed)
      if (!training && m.fighters[mine].energy >= 100) specialReady = true
      if (current || seen.size < 3) teach(m, c)
    },
    event(e: GameEvent) {
      if (e.type === 'energyFull' && e.side === mine) specialReady = true
      if (e.type === 'hit' && e.target === mine) hits++
      if (e.type === 'parry' && e.side === mine) remember('guard')
      if (e.type === 'specialStart' && e.side === mine) remember('special')
      switch (e.type) {
        case 'roundIntro':
          return flash(announce, e.final ? 'Final round' : 'Round ' + e.round)
        case 'fight':
          return flash(announce, 'Fight!')
        case 'ko':
          return flash(announce, 'K.O.')
        case 'timeUp':
          return flash(announce, 'Time up')
      }
      if (!sides || !('side' in e)) return
      const a = sides[e.side]
      if (e.type === 'hit') {
        if (e.combo > 1) flash(a.combo, e.combo + ' hits')
        if (e.star || e.counter) flash(a.call, e.star ? 'Star strike!' : 'Counter!')
      }
      if (e.type === 'specialStart') flash(a.call, FIGHTERS[e.id].moves.special.name)
      if (e.type === 'parry') flash(a.call, 'Parry!')
      if (e.type === 'notReady') flash(a.call, 'Need energy')
    },
  }
}
