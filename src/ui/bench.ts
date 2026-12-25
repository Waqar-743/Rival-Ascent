/** The page where players put the on-screen buttons where their own thumbs are. */
import type { UIHost } from '../contract'
import { build } from './controls'
import { arrange, capture, layoutName, within, LARGE, SMALL, type Layout } from './layout'
import './bench.css'

export function makeBench(main: HTMLElement, host: UIHost, touch: boolean) {
  const { settings } = host
  const tool = (id: string, label: string, name = '') => `<button data-id="${id}"${name ? ` aria-label="${name}"` : ''}>${label}</button>`
  main.innerHTML = `<div class="bench"><div class="tools"><p role="status"></p><div>${
    tool('walk', '') + `<span>${tool('less', '\u2212', 'Smaller')}<i></i>${tool('more', '+', 'Bigger')}</span>` + tool('reset', 'Reset') + tool('done', 'Done')
  }</div></div><div></div></div>`
  const el = main.querySelector<HTMLElement>('.bench > div:last-child')!,
    text = main.querySelector('p')!,
    size = main.querySelector('.tools i')!,
    walk = main.querySelector('[data-id=walk]')!
  let nodes: HTMLElement[] = [],
    chosen: HTMLElement | undefined,
    held = -1,
    dx = 0,
    dy = 0
  const name = () => layoutName(touch, settings)
  /** The own layout of this screen. The first change starts it from the places as drawn. */
  function own(): Layout {
    const all = (settings.layouts ??= {})
    return (all[name()] ??= capture(el, nodes))
  }
  function show() {
    const layout = settings.layouts?.[name()]
    arrange(el, nodes, layout)
    for (const n of nodes) n.classList.toggle('chosen', n === chosen)
    // two buttons on top of each other are hard to hit
    const boxes = nodes.map((n) => n.getBoundingClientRect()),
      over = new Set<number>()
    boxes.forEach((a, i) => boxes.forEach((b, j) => {
      if (i < j && Math.hypot(a.x + a.width / 2 - b.x - b.width / 2, a.y + a.height / 2 - b.y - b.height / 2) < 0.42 * (a.width + b.width)) over.add(i).add(j)
    }))
    nodes.forEach((n, i) => n.classList.toggle('over', over.has(i)))
    text.textContent = over.size ? 'Two buttons overlap. Move one of them.' : chosen ? label(chosen) + ': drag it, or change its size.' : 'Drag any button to the place you like.'
    walk.innerHTML = `Move with <b>${settings.walk === 'arrows' ? 'arrows' : 'stick'}</b>`
    const s = chosen ? layout?.[chosen.dataset.spot!]?.[2] ?? 1 : average(layout)
    size.textContent = (chosen ? '' : 'All ') + Math.round(s * 100) + '%'
  }
  const average = (l?: Layout) => (l ? Object.values(l).reduce((q, s) => q + s[2], 0) / Object.keys(l).length : 1)
  const label = (n: HTMLElement) => (n.dataset.spot === 'move' ? 'Movement' : n.querySelector('span')?.textContent ?? '')
  function redraw() {
    const was = chosen?.dataset.spot
    nodes = build(el, settings, touch)
    el.hidden = false
    chosen = nodes.find((n) => n.dataset.spot === was)
    show()
  }
  /** Keeps the whole button on the screen. */
  function put(n: HTMLElement, x: number, y: number) {
    const spot = own()[n.dataset.spot!],
      box = el.getBoundingClientRect(),
      b = n.getBoundingClientRect(),
      w = b.width / 2 / box.width,
      h = b.height / 2 / box.height
    spot[0] = within((x - box.x) / box.width, w, 1 - w)
    spot[1] = within((y - box.y) / box.height, h, 1 - h)
  }
  el.onpointerdown = (e) => {
    if (held !== -1) return
    e.preventDefault()
    chosen = (e.target as Element).closest<HTMLElement>('[data-spot]') ?? undefined
    if (chosen) {
      own()
      show()
      const b = chosen.getBoundingClientRect()
      dx = b.x + b.width / 2 - e.clientX
      dy = b.y + b.height / 2 - e.clientY
      chosen.setPointerCapture((held = e.pointerId))
    }
    show()
  }
  el.onpointermove = (e) => {
    if (e.pointerId !== held || !chosen) return
    put(chosen, e.clientX + dx, e.clientY + dy)
    show()
  }
  el.onpointerup = el.onpointercancel = (e) => {
    if (e.pointerId !== held) return
    held = -1
    host.settingsChanged()
  }
  el.oncontextmenu = (e) => e.preventDefault()
  const turned = () => { if (el.isConnected) redraw(); else window.removeEventListener('resize', turned) }
  window.addEventListener('resize', turned)
  redraw()
  return {
    act(id: string) {
      if (id === 'walk') settings.walk = settings.walk === 'arrows' ? 'stick' : 'arrows'
      else if (id === 'reset') {
        delete settings.layouts?.[name()]
        chosen = undefined
      } else if (id === 'less' || id === 'more') {
        const layout = own()
        for (const n of chosen ? [chosen] : nodes) {
          const spot = layout[n.dataset.spot!]
          spot[2] = within(Math.round((spot[2] + (id === 'more' ? 0.1 : -0.1)) * 10) / 10, SMALL, LARGE)
        }
        arrange(el, nodes, layout)
        for (const n of nodes) {
          const b = n.getBoundingClientRect()
          put(n, b.x + b.width / 2, b.y + b.height / 2)
        }
      } else return
      host.settingsChanged()
      if (id === 'walk') redraw()
      else show()
    },
  }
}
/** Changing hands mirrors an own layout as well. */
export function mirrorLayouts(layouts?: Record<string, Layout>) {
  for (const layout of Object.values(layouts ?? {})) for (const spot of Object.values(layout)) spot[0] = 1 - spot[0]
}
