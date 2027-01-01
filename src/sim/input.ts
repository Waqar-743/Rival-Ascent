import { length } from './math'
import type { InputSource, Side } from '../contract'
import { neutral } from './cpu'
const keys = [
  'left',
  'right',
  'up',
  'down',
  'sprint',
  'punch',
  'kick',
  'low',
  'special',
  'guard',
  'jump',
  'dodge',
] as const
type Button = (typeof keys)[number]
function mapping(codes: string): Record<string, Button> {
  return Object.fromEntries(codes.split(' ').map((code, i) => [code, keys[i]]))
}
const arrows = mapping('ArrowLeft ArrowRight ArrowUp ArrowDown ShiftLeft KeyS KeyD KeyA KeyE Space KeyQ')
const wasd = mapping('KeyA KeyD KeyW KeyS ShiftLeft KeyJ KeyK KeyL KeyU Space KeyI')
const second = mapping(
  'ArrowLeft ArrowRight ArrowUp ArrowDown ShiftRight Numpad1 Numpad2 Numpad3 Numpad4 Numpad5 Numpad6',
)
const padMap = [14, 15, 12, 13, 7, 2, 0, 3, 4, 5, 6, 1]
// getGamepads creates a new list for every query. In a touch-only fight
// there's no reason to request one on each of the 120 simulation ticks.
export function gamepads(target: Window) {
  const empty: (Gamepad | null)[] = []
  const events = 'ongamepadconnected' in target
  let poll = true
  target.addEventListener('gamepadconnected', () => { poll = true })
  target.addEventListener('focus', () => { poll = true })
  return () => {
    if (!poll) return empty
    const list = target.navigator.getGamepads?.() ?? empty
    if (events && !list.some(g => g?.connected)) poll = false
    return list
  }
}
function controls() {
  return {
    held: new Map<string, Button>(),
    count: new Map<Button, number>(),
    last: new Map<Button, number>(),
    taps: new Map<Button, number>(),
    out: neutral(),
    blocked: 0,
    pad: null as Gamepad | null,
    /** the on-screen stick */
    sx: 0,
    sy: 0,
    since: Infinity,
    run: false,
  }
}
export function createInput(target: Window): InputSource & { versus: boolean } {
  const connected = gamepads(target)
  let players = [controls(), controls()],
    device: InputSource['device'] = 'keyboard',
    lastRead = -Infinity,
    active: Gamepad | null = null
  /** what each player used last */
  const via: InputSource['device'][] = ['keyboard', 'keyboard']
  function use(side: Side, what: InputSource['device']) {
    device = via[side] = what
  }
  const now = () => target.performance.now()
  /** time: when the key was really pressed, so a quick tap still counts as quick when a frame comes late */
  function change(side: Side, code: string, key: Button, down: boolean, time = now()) {
    const p = players[side]
    if (p.held.has(code) === down) return
    const add = (k: Button) => p.taps.set(k, (p.taps.get(k) || 0) + 1)
    if (down) {
      p.held.set(code, key)
      const count = p.count.get(key) || 0
      p.count.set(key, count + 1)
      if (count) return
      if (key === 'up' || key === 'down' || key === 'left' || key === 'right') {
        if (time - (p.last.get(key) ?? -Infinity) < 235) {
          add('dodge')
          p.last.delete(key)
          return
        }
      } else if (key !== 'kick' && key !== 'sprint') add(key)
      p.last.set(key, time)
    } else {
      p.held.delete(code)
      const n = (p.count.get(key) || 1) - 1
      p.count.set(key, n)
      if (!n && key === 'kick') add('kick')
      if (!n && key === 'sprint' && time - (p.last.get(key) ?? -Infinity) < 165) add('dodge')
    }
  }
  function keyboard(e: KeyboardEvent) {
    const versus = api.versus
    const code = e.code,
      side = versus && second[code] ? 1 : 0
    const key = side
      ? second[code]
      : (versus || api.scheme === 'wasd' ? wasd : arrows)[code] ||
        (!versus && (code === 'ShiftRight' || (api.scheme === 'arrows' && code === 'KeyW'))
          ? 'sprint'
          : undefined)
    if (key && now() - lastRead < 250 && !e.ctrlKey && !e.metaKey && !e.altKey) e.preventDefault()
    if (e.type === 'keyup') {
      for (const j of [0, 1] as const) {
        const old = players[j].held.get(code)
        if (old) change(j, code, old, false, e.timeStamp || now())
      }
    } else if (key && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
      use(side, 'keyboard')
      change(side, code, key, true, e.timeStamp || now())
    }
  }
  function pad(side: Side) {
    const list = connected()
    if (list)
      for (let j = 0; j < list.length; j++)
        if (list[j]?.connected !== false && list[j] && side-- === 0) return list[j]
    return null
  }
  const codes = keys.map((k) => 'pad' + k)
  function consume(side: Side, k: Button) {
    const taps = players[side].taps,
      n = taps.get(k) || 0
    if (n) taps.set(k, n - 1)
    return n > 0
  }
  const api: InputSource & { versus: boolean } = {
    scheme: 'arrows',
    versus: false,
    get device() {
      return device
    },
    read(side) {
      lastRead = now()
      const p = players[side],
        o = p.out,
        g = pad(side)
      if (g || p.pad) {
        for (let j = 0; j < keys.length; j++) {
          const down = !!g?.buttons[padMap[j]]?.pressed
          if (!down) p.blocked &= ~(1 << j)
          if (p.blocked & (1 << j)) continue
          if (down && !p.held.has(codes[j])) {
            use(side, 'gamepad')
            active = g
          }
          change(side, codes[j], keys[j], down, lastRead)
        }
        // pad switched off: the on-screen buttons come back
        if (!g && via[side] === 'gamepad') use(side, 'keyboard')
        p.pad = g
      }
      let x = Number(!!p.count.get('right')) - Number(!!p.count.get('left')),
        y = Number(!!p.count.get('up')) - Number(!!p.count.get('down'))
      if (p.sx || p.sy) {
        x = p.sx
        y = p.sy
      }
      const ax = g?.axes[0] || 0,
        ay = -(g?.axes[1] || 0),
        mag = length(ax, ay)
      if (mag > 0.19) {
        const k = (mag - 0.19) / (0.81 * mag)
        x = ax * k
        y = ay * k
        use(side, 'gamepad')
        active = g
      }
      const scale = Math.max(1, length(x, y))
      o.x = x / scale
      o.y = y / scale
      if (lastRead - p.since >= 250) p.run = true
      o.sprint = !!p.count.get('sprint') || p.run
      o.guard = consume(side, 'guard') || !!p.count.get('guard')
      o.punch = consume(side, 'punch')
      o.jump = consume(side, 'jump')
      o.dodge = consume(side, 'dodge')
      o.low = consume(side, 'low')
      o.special = consume(side, 'special')
      o.kickHeld = !!p.count.get('kick')
      o.kickReleased = consume(side, 'kick')
      return o
    },
    held(code) { return players[0].held.has(code) },
    uses(side) { return via[side] },
    touch: {
      stick(x, y, mouse, side = 0, run) {
        const p = players[side]
        if (x || y) use(side, mouse ? 'keyboard' : 'touch')
        const magnitude = run === undefined ? length(x, y) : 0
        const time = now()
        if (magnitude < 0.85) p.run = !!run
        else if (time - p.since >= 250) p.run = true
        p.since = magnitude >= 0.97 ? Math.min(time, p.since) : Infinity
        p.sx = x
        p.sy = y
      },
      button(k, down, mouseCode, time, side = 0) {
        if (down) use(side, mouseCode ? 'keyboard' : 'touch')
        change(side, mouseCode ? 'mouse:' + mouseCode : 'touch' + k, k, down, time || now())
      },
    },
    rumble(strength, seconds) {
      // Phone vibration has no amplitude control. A short, distinct tap
      // leaves space between combo hits and the full pulse of a finisher.
      const duration = Math.round(seconds * 1000 * (.24 + .76 * strength))
      if (device === 'touch') target.navigator.vibrate?.(duration)
      if (device === 'gamepad')
        active?.vibrationActuator
          ?.playEffect('dual-rumble', { duration, strongMagnitude: strength, weakMagnitude: strength * 0.6 })
          .catch(() => {})
    },
    clear() {
      players = [controls(), controls()]
      lastRead = -Infinity
      for (const side of [0, 1] as const) {
        const g = pad(side)
        padMap.forEach((b, j) => {
          if (g?.buttons[b]?.pressed) players[side].blocked |= 1 << j
        })
      }
    },
  }
  target.addEventListener('keydown', keyboard)
  target.addEventListener('keyup', keyboard)
  target.addEventListener('blur', api.clear)
  // A finger on the screen brings the on-screen buttons back after a pad was used: in two players only on that half.
  target.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') use(api.versus && e.clientX > target.innerWidth / 2 ? 1 : 0, 'touch')
  })
  return api
}
