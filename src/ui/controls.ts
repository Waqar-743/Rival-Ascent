import type { InputSource, MatchConfig, MatchState, Settings, Side, UIHost } from '../contract'
import { STAR_MIN, STAR_MAX } from '../sim'
import { icon } from './art'
import { arrange, layoutName } from './layout'
import './controls.css'

type Action = Parameters<InputSource['touch']['button']>[0]
/** Buttons on a phone. Sprinting there is the edge of the stick. */
const actions: Action[] = ['kick', 'punch', 'low', 'special', 'guard', 'dodge', 'jump']
const names = ['up', 'left', 'down', 'right']
const arrows = ['ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight']
const letters = ['KeyW', 'KeyA', 'KeyS', 'KeyD']
const tip = '<svg viewBox="0 0 24 14" aria-hidden="true"><path d="M12 0 24 11 19 14 12 8 5 14 0 11Z"/></svg>'
/** A round game button: picture, word and, with a keyboard, its key as a small tag. */
const cap = (key: string, action: Action, label: string = action) => {
  const code = key === 'Shift' ? 'ShiftLeft' : key.length === 1 ? 'Key' + key : key
  return `<button tabindex="-1" data-action="${action}" data-code="${code}" data-spot="${code}" class="act cap ${action}" aria-label="${label}, key ${key}">${icon(label)}<span>${label}</span><b>${key}</b></button>`
}

let keeping = false
export function createControls(el: HTMLElement, host: UIHost, touch: boolean, two = false, linked = false) {
  if (!touch || !two) {
    const one = createPanel(el, host, touch, 0, false, linked)
    return { panels: [el] as HTMLElement[], dispose: one.dispose, update: one.update }
  }
  // Two players on one phone or tablet: everybody gets a stick and buttons on their own half.
  el.className = 'duo'
  el.innerHTML = '<div></div><div></div>'
  const panels = Array.from(el.children) as HTMLElement[]
  const both = panels.map((p, i) => createPanel(p, host, true, i as Side, true))
  return {
    panels,
    dispose() { for (const p of both) p.dispose() },
    update(m: MatchState, c: MatchConfig) { for (const p of both) p.update(m, c) },
  }
}

/** Draws the buttons and gives back everything that has a place of its own. */
export function build(el: HTMLElement, settings: Settings, touch: boolean): HTMLElement[] {
  const wasd = settings.scheme === 'wasd', codes = wasd ? letters : arrows
  el.className = touch ? 'touch' : 'deck'
  el.classList.toggle('mirror', touch && !settings.leftHanded)
  el.classList.toggle('swap', !touch && settings.leftHanded)
  el.style.setProperty('--start', STAR_MIN * 100 + '%')
  el.style.setProperty('--end', STAR_MAX * 100 + '%')
  const spot = touch ? ' data-spot="move"' : ''
  const stick = (inner = '') => `<div class="stick"${spot} aria-label="Move" role="group">${inner}<i></i></div>`
  const pad = `<div class="dpad"${spot} aria-label="Move" role="group">${names.map((n, i) => `<em class="${n}">${tip}${touch || !wasd ? '' : `<b>${codes[i].slice(-1)}</b>`}</em>`).join('')}</div>`
  const flat = settings.walk === 'arrows'
  el.innerHTML = touch
    ? (flat ? pad : stick(names.map((n) => `<em class="${n}">${tip}</em>`).join(''))) +
      actions.map((a) => `<button data-action="${a}" data-spot="${a}" class="act ${a}" tabindex="-1" aria-label="${a}">${icon(a)}<span>${a}</span></button>`).join('')
    : `<div class="keys">
 <div>${wasd ? cap('U', 'special') + cap('I', 'jump') : cap('Q', 'jump') + cap('W', 'sprint') + cap('E', 'special')}</div>
 <div>${wasd ? cap('J', 'punch') + cap('K', 'kick') + cap('L', 'low') : cap('A', 'low') + cap('S', 'punch') + cap('D', 'kick')}</div>
 <div>${cap('Shift', 'sprint', 'dodge') + cap('Space', 'guard')}</div>
 <button class="stop" tabindex="-1" hidden>Stop moving</button>
 </div><div class="joystick${flat ? ' flat' : ''}" data-spot="move">${flat ? pad : stick() + names.map((name, i) => `<button tabindex="-1" data-dir="${i}" class="cap ${name}" aria-label="Move ${name}">${tip}${wasd ? `<b>${codes[i].slice(-1)}</b>` : ''}</button>`).join('')}
 <button class="keep${keeping ? ' on' : ''}" tabindex="-1" aria-pressed="${keeping}">Keep moving</button></div>`
  return Array.from(el.querySelectorAll<HTMLElement>('[data-spot]'))
}

function createPanel(el: HTMLElement, host: UIHost, touch: boolean, side: Side, half = false, linked = false) {
  const { input, settings } = host, api = input.touch
  const codes = settings.scheme === 'wasd' ? letters : arrows
  el.hidden = true
  const movable = build(el, settings, touch)
  /** Two players share the screen half and half, there the places as drawn always fit. */
  const place = () => arrange(el, movable, half ? undefined : settings.layouts?.[layoutName(touch, settings)])
  place()
  const knob = el.querySelector<HTMLElement>('.stick i'), stop = el.querySelector<HTMLButtonElement>('.stop'), keep = el.querySelector<HTMLButtonElement>('.keep')
  const nodes = Array.from(el.querySelectorAll<HTMLElement>('[data-action],[data-dir],.stick,.dpad'))
  let x = 0, y = 0, running = false, px = 0, py = 0, locked = false, visible = false, round = 0
  const controller = new AbortController(), options = { signal: controller.signal }
  function lock(value: boolean) {
    if (locked === value) return
    locked = value
    el.classList.toggle('locked', value)
    if (stop) stop.hidden = !value
  }
  function vector(a: number, b: number) {
    x = a; y = b
    api.stick(x, y, !touch, side, running && !!(a || b) ? true : knob ? undefined : false)
  }
  function stopMoving() { lock(false); vector(0, 0) }
  if (stop) stop.onpointerdown = (e) => { e.preventDefault(); stopMoving() }
  // One mouse pointer cannot hold the stick and attack: this leaves the stick where it was let go.
  if (keep) keep.onpointerdown = (e) => {
    e.preventDefault()
    keeping = !keeping
    keep.classList.toggle('on', keeping)
    keep.setAttribute('aria-pressed', String(keeping))
    if (!keeping && locked) stopMoving()
  }
  el.oncontextmenu = (e) => e.preventDefault()
  const entries = nodes.map((node) => {
    const action = node.dataset.action as Action | undefined, code = node.dataset.code,
      dir = Number(node.dataset.dir), flat = node.classList.contains('dpad'), stick = flat || node.classList.contains('stick')
    let id = -1, cx = 0, cy = 0, r = 0, latch = false, lit = false, tx = 0, ty = 0, tapped = -1e9, shown = ''
    function move(e: PointerEvent) {
      if (e.pointerId !== id || !stick) return
      const dx = e.clientX - cx, dy = cy - e.clientY, far = Math.hypot(dx, dy)
      if (flat) {
        // eight ways, and a small place in the middle that keeps the last one
        if (far < r * 0.16) return
        const way = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4)
        const nx = Math.round(Math.cos(way) * 1e6) / 1e6, ny = Math.round(Math.sin(way) * 1e6) / 1e6
        if (nx === tx && ny === ty) return
        tx = nx; ty = ny
      } else {
        const k = Math.max(r * 0.78, far)
        tx = dx / k; ty = dy / k
      }
      if (visible) vector(tx, ty)
    }
    function release(cancel = false, time?: number) {
      if (id < 0) return
      const old = id; id = -1
      if (node.hasPointerCapture(old)) node.releasePointerCapture(old)
      if (action) {
        api.button(action, false, code, time, side)
        if (touch) node.classList.remove('pressed')
      }
      else if (!cancel && latch && (x || y)) lock(true)
      else { running = false; tx = ty = 0; stopMoving() }
    }
    node.onpointerdown = (e) => {
      e.preventDefault()
      if (id !== -1 || !visible || (e.button !== 0 && (action || e.button !== 2))) return
      node.setPointerCapture(id = e.pointerId)
      if (action) {
        api.button(action, true, code, e.timeStamp, side)
        if (touch) node.classList.add('pressed')
        return
      }
      lock(false)
      latch = !touch && (keeping || e.button === 2)
      if (stick) {
        const box = node.getBoundingClientRect()
        r = box.width / 2; cx = box.x + r; cy = box.y + r
        // arrows: tap twice and hold to run
        running = flat && e.timeStamp - tapped < 330
        tapped = e.timeStamp
        tx = ty = 0; move(e)
      } else { running = false; vector(dir === 1 ? -1 : dir === 3 ? 1 : 0, dir === 0 ? 1 : dir === 2 ? -1 : 0) }
    }
    node.onpointermove = move
    node.onpointerup = (e) => { if (e.pointerId === id) release(false, e.timeStamp) }
    node.onpointercancel = node.onlostpointercapture = (e) => { if (e.pointerId === id) release(true) }
    return {
      release,
      /** Between rounds a thumb may stay on the stick: it rests now and walks on when the fight does. */
      rest() { if (stick && touch && id >= 0) vector(0, 0); else release(true) },
      wake() { if (stick && id >= 0) vector(tx, ty) },
      paint(a: number, b: number) {
        if (flat) {
          const now = (b > 0.2 ? 'u' : b < -0.2 ? 'd' : '') + (a < -0.2 ? 'l' : a > 0.2 ? 'r' : '')
          if (shown !== now) node.dataset.way = shown = now
        }
        if (stick) return
        const down = action ? id >= 0 || !!(code && (input.held?.(code) || (code === 'ShiftLeft' && input.held?.('ShiftRight')))) : dir === 0 ? b > 0.2 : dir === 1 ? a < -0.2 : dir === 2 ? b < -0.2 : a > 0.2
        if (lit !== down) { lit = down; node.classList.toggle('pressed', down) }
      },
    }
  })
  function reset() {
    for (const entry of entries) entry.release(true)
    stopMoving()
  }
  function rest() {
    for (const entry of entries) entry.rest()
    if (!touch) stopMoving()
  }
  window.addEventListener('blur', reset, options)
  document.addEventListener('visibilitychange', () => { if (document.hidden) reset() }, options)
  window.addEventListener('resize', place, options)
  return {
    dispose() { controller.abort(); reset() },
    update(m: MatchState, c: MatchConfig) {
      const show = (touch || (settings.onScreen !== false && (linked || c.mode !== 'versus'))) && m.phase === 'fight' && (input.uses?.(side) ?? input.device) !== 'gamepad'
      if (round !== m.round) { rest(); round = m.round }
      if (visible !== show) {
        visible = show; el.hidden = !show
        if (show) for (const entry of entries) entry.wake()
        else rest()
      }
      if (!visible) return
      let a = x, b = y
      if (!a && !b && !touch && input.held) {
        a = Number(input.held(codes[3])) - Number(input.held(codes[1]))
        b = Number(input.held(codes[0])) - Number(input.held(codes[2]))
        if (a && b) { a *= Math.SQRT1_2; b *= Math.SQRT1_2 }
      }
      if (px !== a || py !== b) {
        px = a; py = b
        if (knob) knob.style.transform = `translate(${a * 60}%,${-b * 60}%)`
        else if (touch) entries[0].paint(a, b)
      }
      // Touch buttons repaint on pointer events. Only a keyboard needs polling.
      if (touch) return
      for (let i = 0; i < entries.length; i++) entries[i].paint(a, b)
    },
  }
}
