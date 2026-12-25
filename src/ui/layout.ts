/** Own places for the on-screen buttons. */
import type { Settings } from '../contract'

/** Middle of a button as a share of the panel, and its size, where 1 is the size it was drawn for. */
export type Spot = [x: number, y: number, size: number]
export type Layout = Record<string, Spot>
export const SMALL = 0.6,
  LARGE = 1.8
export const within = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

/** Phones, the two key schemes and an upright screen each keep a layout of their own. */
export const layoutName = (touch: boolean, s: Settings) => (touch ? 'touch' : s.scheme) + (innerHeight > innerWidth ? '-tall' : '')

/** Takes only what can be used from the storage. */
export function cleanLayouts(v: unknown): Record<string, Layout> {
  const out: Record<string, Layout> = {}
  if (!v || typeof v !== 'object') return out
  for (const [name, layout] of Object.entries(v)) {
    if (!/^(touch|arrows|wasd)(-tall)?$/.test(name) || !layout || typeof layout !== 'object') continue
    const spots = Object.entries(layout as Record<string, unknown>).filter(
      (e): e is [string, Spot] => Array.isArray(e[1]) && e[1].length === 3 && e[1].every(Number.isFinite),
    )
    if (spots.length) out[name] = Object.fromEntries(spots.map(([id, [x, y, s]]) => [id, [within(x, 0, 1), within(y, 0, 1), within(s, SMALL, LARGE)]]))
  }
  return out
}
/** Puts every button where the layout says. Without a layout the style sheet decides. */
export function arrange(el: HTMLElement, nodes: HTMLElement[], layout?: Layout) {
  el.classList.toggle('own', !!layout)
  for (const n of nodes) {
    const spot = layout?.[n.dataset.spot!]
    n.classList.toggle('placed', !!spot)
    n.style.setProperty('--px', spot ? spot[0] * 100 + '%' : null)
    n.style.setProperty('--py', spot ? spot[1] * 100 + '%' : null)
    n.style.setProperty('--s', spot ? String(spot[2]) : null)
  }
}
/** The places the buttons have now, as the start of an own layout. */
export function capture(el: HTMLElement, nodes: HTMLElement[]): Layout {
  const mids = nodes.map((n) => {
    const b = n.getBoundingClientRect()
    return [b.x + b.width / 2, b.y + b.height / 2]
  })
  el.classList.add('own')
  const box = el.getBoundingClientRect()
  return Object.fromEntries(nodes.map((n, i) => [n.dataset.spot!, [within((mids[i][0] - box.x) / box.width, 0, 1), within((mids[i][1] - box.y) / box.height, 0, 1), 1] as Spot]))
}
