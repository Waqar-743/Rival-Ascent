import { chromium } from 'playwright-core'
const b = await chromium.launch({ channel: 'chrome', args: ['--ignore-gpu-blocklist'] })
try {
  const cold = process.argv.includes('--no-worker')
  const p = await b.newPage({ serviceWorkers: cold ? 'block' : 'allow' }),
    c = await p.context().newCDPSession(p)
  await c.send('Network.enable')
  await c.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 150,
    downloadThroughput: 200000,
    uploadThroughput: 90000,
  })
  let bytes = 0
  c.on('Network.loadingFinished', (e) => (bytes += e.encodedDataLength))
  const start = Date.now()
  await p.goto('http://localhost:4413/#test', { waitUntil: 'commit' })
  for (const flow of ['title', 'walkout', 'match']) {
    await p.waitForFunction((f) => window.__game?.flow === f, flow, { timeout: 120000 })
    console.log(
      flow,
      Date.now() - start,
      bytes,
      await p.evaluate(() =>
        performance.getEntriesByType('resource').reduce((s, r) => s + r.encodedBodySize, 0),
      ),
    )
    await p.keyboard.press('Enter')
    if (flow === 'title')
      await p.evaluate(() =>
        __game.begin({ mode: 'single', player: 'ember', rival: 'tide', arena: 'shrine', difficulty: 0 }),
      )
  }
  if (!cold) {
    await p.evaluate(() => navigator.serviceWorker.ready.then(() => true))
    await p.context().setOffline(true)
    await p.reload()
    await p.waitForFunction(() => window.__game?.flow === 'title')
    await p.evaluate(() =>
      __game.begin({ mode: 'training', player: 'kite', rival: 'nova', arena: 'falls', difficulty: 1 }),
    )
    await p.waitForFunction(() => __game.flow === 'match')
    console.log('offline match', await p.evaluate(() => !!navigator.serviceWorker.controller))
  }
} finally {
  await b.close()
}
