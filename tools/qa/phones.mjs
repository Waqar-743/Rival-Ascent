// node --import tsx tools/qa/phones.mjs
// Exercise the actual panel markup and styles without loading the 3D engine.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { createLink } from '../../src/net/link.ts'
import { makePhones } from '../../src/ui/phones.ts'
import { sprite, icon } from '../../src/ui/art.ts'

const bridge = { postMessage() {}, onmessage: null }
const emit = data => bridge.onmessage({ data })
const ui = makePhones(createLink(bridge), { previewFighter() {}, quit() {} }, () => {})
const panels = { opening: ui.panel() }
emit('N10.0.0.1,ap;10.0.0.7,10.0.0.1,0')
panels.version = ui.panel()
emit('N10.0.0.5,10.0.0.1;10.0.0.7,10.0.0.1,1;10.0.0.9,10.0.0.1,1')
panels.choose = ui.panel()
ui.act('pick-10.0.0.7')
emit('C')
emit('R290')
emit('S{"type":"pick","fighter":"ember","revision":0,"ready":true,"reduced":false}')
panels.fighters = ui.panel()
ui.act('back')
ui.act('hand')
panels.manual = ui.panel()
ui.act('manual')
ui.act('connect')
panels.address = ui.panel()
ui.reset()

const asset = name => readFileSync('src/ui/' + name)
const css = ['ui','thumbs','ladder','phones'].map(name => asset(name + '.css')).join('\n')
  .replace(/url\(\.\/(\w+.woff2)\)/g, (_, name) => 'url(data:font/woff2;base64,' + asset(name).toString('base64') + ')')
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })
try {
  const page = await browser.newPage({ hasTouch: true })
  await page.setContent('<style>' + css + '</style><div class="ra finger">' + sprite +
    '<main class="phones"><article></article></main></div>')
  const problems = []
  for (const [width, height] of [[568,320],[640,360],[800,360],[844,390],[915,412],[1024,600]]) {
    await page.setViewportSize({ width, height })
    for (const [name, html] of Object.entries(panels)) {
      const result = await page.locator('article').evaluate(async (article, html) => {
        article.innerHTML = html
        void article.offsetHeight
        await document.fonts.ready
        const back = article.lastElementChild.getBoundingClientRect()
        const overlap = [...article.querySelectorAll('h1, small, button:not(.back)')].some(node => {
          const b = node.getBoundingClientRect()
          return b.left < back.right && b.right > back.left && b.top < back.bottom && b.bottom > back.top
        })
        return { overlap, extraX: article.scrollWidth - article.clientWidth, extraY: article.scrollHeight - article.clientHeight }
      }, html + '<button class="back">' + icon('back') + ' Back</button>')
      if (result.overlap || result.extraX > 1 || result.extraY > 1) problems.push({ width, height, name, ...result })
    }
  }
  assert.deepEqual(problems, [])
  console.log('36 landscape panels fit without scrolling or Back overlap')
} finally {
  await browser.close()
}
