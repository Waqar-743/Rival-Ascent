// node tools/build-ui-art.mjs <folder with cut-out heads> [url of a running build]
// Portraits: photographed heads on hand-painted colour. Places: photographs taken inside the game.
import sharp from 'sharp'
import { existsSync } from 'node:fs'
const [heads = 'colab/data/portraits', url] = process.argv.slice(2)

const N = 300
/** colour, middle of the face (0..1 of the picture), part of the picture shown, tilt of the brush */
const cast = {
  ember: ['#c8281e', 0.5, 0.4, 0.8, 3], tide: ['#12a59c', 0.5, 0.35, 0.84, 8], nova: ['#6f3aa0', 0.5, 0.4, 0.8, 12],
  basalt: ['#c97a14', 0.5, 0.38, 0.86, 17], kite: ['#93c01f', 0.5, 0.42, 0.84, 21],
  rime: ['#1c56d2', 0.5, 0.42, 0.86, 26], brass: ['#df4218', 0.5, 0.47, 1, 31], pollen: ['#e62f72', 0.5, 0.44, 0.98, 35], dusk: ['#7440bf', 0.5, 0.36, 0.86, 41],
  veil: ['#8f1d3f', 0.5, 0.42, 0.86, 46], flare: ['#eba900', 0.5, 0.42, 0.86, 52], slate: ['#5a6a7d', 0.5, 0.42, 0.86, 57],
}
const paint = (colour, seed) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${N}" height="${N}">
<defs><filter id="brush" x="-30%" y="-30%" width="160%" height="160%"><feTurbulence type="fractalNoise" baseFrequency=".012 .22" numOctaves="3" seed="${seed}"/><feDisplacementMap in="SourceGraphic" scale="34" xChannelSelector="R" yChannelSelector="G"/></filter>
<filter id="grain"><feTurbulence type="fractalNoise" baseFrequency=".55" numOctaves="2" seed="${seed}"/><feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.7 1.05"/></filter>
<radialGradient id="light" cx=".5" cy=".38" r=".75"><stop offset="0" stop-color="#fff" stop-opacity=".34"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".42"/></radialGradient></defs>
<rect width="${N}" height="${N}" fill="${colour}"/>
<g filter="url(#brush)" transform="rotate(-38 150 150)"><rect x="-90" y="${20 + (seed % 5) * 6}" width="250" height="17" fill="#fff2d6" opacity=".8"/><rect x="190" y="${58 + (seed % 7) * 5}" width="240" height="10" fill="#fff2d6" opacity=".7"/><rect x="150" y="${215 + (seed % 3) * 8}" width="260" height="19" fill="#fff2d6" opacity=".75"/><rect x="-80" y="250" width="200" height="8" fill="#15161e" opacity=".5"/></g>
<rect width="${N}" height="${N}" filter="url(#grain)" opacity=".22"/><rect width="${N}" height="${N}" fill="url(#light)"/></svg>`)
async function portrait(id) {
  const [colour, x, y, part, seed] = cast[id], file = ['png', 'webp'].map((e) => `${heads}/${id}.${e}`).find(existsSync)
  const { width: w, height: h } = await sharp(file).metadata(), s = Math.round(part * w), left = Math.round(x * w - s / 2), top = Math.round(y * h - s / 2)
  // the cut may reach past the picture, so it gets a clear border first
  const pad = Math.round(w * 0.25), wide = await sharp(file).ensureAlpha().extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer()
  const head = await sharp(wide).extract({ left: left + pad, top: top + pad, width: s, height: s }).resize(N, N).png().toBuffer()
  // soft dark edge behind the head, so it stands off the paint
  const alpha = await sharp(head).extractChannel(3).blur(7).linear(0.62, 0).toBuffer(), glow = await sharp({ create: { width: N, height: N, channels: 3, background: '#0b0c12' } }).joinChannel(alpha).png().toBuffer()
  return sharp(paint(colour, seed)).composite([{ input: glow }, { input: head }]).png().toBuffer()
}
if (existsSync(heads)) {
  const tile = async (ids, cols) => Promise.all(ids.map(async (id, i) => ({ input: await portrait(id), left: (i % cols) * N, top: Math.floor(i / cols) * N })))
  // the last field of this sheet is the paper behind the menus; it stays
  const paper = await sharp('src/ui/roster.webp').extract({ left: N * 2, top: N, width: N, height: N }).png().toBuffer()
  const roster = await sharp({ create: { width: N * 3, height: N * 2, channels: 3, background: '#000' } }).composite([...(await tile(['ember', 'tide', 'nova', 'basalt', 'kite'], 3)), { input: paper, left: N * 2, top: N }]).webp({ quality: 84, effort: 6 }).toBuffer()
  await sharp(roster).toFile('src/ui/roster.webp')
  await sharp({ create: { width: N * 4, height: N * 2, channels: 3, background: '#15161e' } }).composite(await tile(['rime', 'brass', 'pollen', 'dusk', 'veil', 'flare', 'slate'], 4)).webp({ quality: 84, effort: 6 }).toFile('src/ui/challengers.webp')
  console.log('portraits done')
}
if (url) {
  const { chromium } = await import('playwright-core')
  const { places } = await import('./places.mjs')
  const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] })
  await places(await b.newPage({ viewport: { width: 1280, height: 720 } }), url)
  await b.close()
}
