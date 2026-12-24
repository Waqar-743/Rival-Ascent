import type { InputSource, MatchConfig, MatchState, Side, UIHost } from '../contract'
import { STAR_MIN, STAR_MAX } from '../sim'
import { icon } from './art'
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
  return `<button tabindex="-1" data-action="${action}" data-code="${code}" class="act cap ${action}" aria-label="${label}, key ${key}">${icon(label)}<span>${label}</span><b>${key}</b></button>`
}

let keeping = false
export function createControls(el: HTMLElement, host: UIHost, touch: boolean, two = false) {
  if (!touch || !two) {
    const one = createPanel(el, host, touch, 0)
    return { panels: [el] as HTMLElement[], dispose: one.dispose, update: one.update }
  }
  // Two players on one phone or tablet: everybody gets a stick and buttons on their own half.
  el.className = 'duo'
  el.innerHTML = '<div></div><div></div>'
  const panels = Array.from(el.children) as HTMLElement[]
  const both = panels.map((p, i) => createPanel(p, host, true, i as Side))
  return {
    panels,
    dispose() { for (const p of both) p.dispose() },
    update(m: MatchState, c: MatchConfig) { for (const p of both) p.update(m, c) },
  }
}

function createPanel(el: HTMLElement, host: UIHost, touch: boolean, side: Side) {
  const { input, settings } = host, api = input.touch, wasd = settings.scheme === 'wasd'
  const codes = wasd ? letters : arrows
  el.hidden = true
  el.className = touch ? 'touch' : 'deck'
  el.classList.toggle('mirror', touch && !settings.leftHanded)
  el.classList.toggle('swap', !touch && settings.leftHanded)
  el.style.setProperty('--start', STAR_MIN * 100 + '%')
  el.style.setProperty('--end', STAR_MAX * 100 + '%')
  const stick = (inner = '') => `<div class="stick" aria-label="Move" role="group">${inner}<i></i></div>`
  el.innerHTML = touch
    ? stick(names.map((n) => `<em class="${n}">${tip}</em>`).join('')) +
      actions.map((a) => `<button data-action="${a}" class="act ${a}" tabindex="-1" aria-label="${a}">${icon(a)}<span>${a}</span></button>`).join('')
    : `<div class="keys">
 <div>${wasd ? cap('U', 'special') + cap('I', 'jump') : cap('Q', 'jump') + cap('W', 'sprint') + cap('E', 'special')}</div>
 <div>${wasd ? cap('J', 'punch') + cap('K', 'kick') + cap('L', 'low') : cap('A', 'low') + cap('S', 'punch') + cap('D', 'kick')}</div>
 <div>${cap('Shift', 'sprint', 'dodge') + cap('Space', 'guard')}</div>
 <button class="stop" tabindex="-1" hidden>Stop moving</button>
 </div><div class="joystick">${stick()}${names.map((name, i) => `<button tabindex="-1" data-dir="${i}" class="cap ${name}" aria-label="Move ${name}">${tip}${wasd ? `<b>${codes[i].slice(-1)}</b>` : ''}</button>`).join('')}
 <button class="keep${keeping ? ' on' : ''}" tabindex="-1" aria-pressed="${keeping}">Keep moving</button></div>`
  const knob = el.querySelector<HTMLElement>('.stick i')!, stop = el.querySelector<HTMLButtonElement>('.stop'), keep = el.querySelector<HTMLButtonElement>('.keep')
  const nodes = Array.from(el.querySelectorAll<HTMLElement>('[data-action],[data-dir],.stick'))
  let x = 0, y = 0, px = 0, py = 0, locked = false, visible = false, round = 0
  const controller = new AbortController(), options = { signal: controller.signal }
  function lock(value: boolean) {
    if (locked === value) return
    locked = value
    el.classList.toggle('locked', value)
    if (stop) stop.hidden = !value
  }
  function vector(a: number, b: number) {
    x = a; y = b
    api.stick(x, y, !touch, side)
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
      dir = Number(node.dataset.dir), stick = node.classList.contains('stick')
    let id = -1, cx = 0, cy = 0, r = 0, latch = false, lit = false, tx = 0, ty = 0
    function move(e: PointerEvent) {
      if (e.pointerId !== id || !stick) return
      const dx = e.clientX - cx, dy = cy - e.clientY, k = Math.max(r * 0.78, Math.hypot(dx, dy))
      tx = dx / k; ty = dy / k
      if (visible) vector(tx, ty)
    }
    function release(cancel = false, time?: number) {
      if (id < 0) return
      const old = id; id = -1
      if (node.hasPointerCapture(old)) node.releasePointerCapture(old)
      if (action) api.button(action, false, code, time, side)
      else if (!cancel && latch && (x || y)) lock(true)
      else stopMoving()
    }
    node.onpointerdown = (e) => {
      e.preventDefault()
      if (id !== -1 || !visible || (e.button !== 0 && (action || e.button !== 2))) return
      node.setPointerCapture(id = e.pointerId)
      if (action) { api.button(action, true, code, e.timeStamp, side); return }
      lock(false)
      latch = !touch && (keeping || e.button === 2)
      if (stick) {
        const box = node.getBoundingClientRect()
        r = box.width / 2; cx = box.x + r; cy = box.y + r; move(e)
      } else vector(dir === 1 ? -1 : dir === 3 ? 1 : 0, dir === 0 ? 1 : dir === 2 ? -1 : 0)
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
  return {
    dispose() { controller.abort(); reset() },
    update(m: MatchState, c: MatchConfig) {
      const show = (touch || (settings.onScreen !== false && c.mode !== 'versus')) && m.phase === 'fight' && (input.uses?.(side) ?? input.device) !== 'gamepad'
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
        knob.style.transform = `translate(${a * 60}%,${-b * 60}%)`
      }
      for (let i = 0; i < entries.length; i++) entries[i].paint(a, b)
    },
  }
}
