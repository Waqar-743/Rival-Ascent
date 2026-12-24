// node tools/shot.mjs <url> <out.png> [--wait ms] [--size WxH] [--keys "KeyD:500,ArrowRight:800"] [--eval "js"] [--touch]
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
const [url, out, ...rest] = process.argv.slice(2)
const opt = (n, d) => { const i = rest.indexOf('--' + n); return i < 0 ? d : rest[i + 1] }
const [width, height] = opt('size', '1280x720').split('x').map(Number)
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] })
try {
  const touch = rest.includes('--touch')
  const p = await (await b.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch })).newPage()
  p.on('pageerror', (e) => console.log('PAGE ERROR', e.message))
  p.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.log(m.type(), m.text().slice(0, 400)))
  await p.goto(url)
  await p.waitForTimeout(+opt('wait', 2500))
  for (const k of opt('keys', '').split(',').filter(Boolean)) {
    const [code, ms] = k.split(':')
    if (code === 'wait') { await p.waitForTimeout(+ms); continue }
    await p.keyboard.down(code); await p.waitForTimeout(+(ms ?? 60)); await p.keyboard.up(code)
  }
  const js = opt('eval'); if (js) console.log(JSON.stringify(await p.evaluate(js)))
  mkdirSync(dirname(out), { recursive: true })
  await p.screenshot({ path: out })
  console.log('saved', out)
} finally { await b.close() }
