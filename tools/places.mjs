// Takes the nine arena pictures of the menu inside the running game (used by build-ui-art.mjs).
import sharp from 'sharp'
const W = 320, H = 180
/** direction of the picture (degrees to the right of straight ahead), camera height, upward look, lens */
const views = { shrine: [7, 1.5, 7, 46], fuji: [4, 1.6, 6, 44], falls: [2, 1.5, 9, 52], bluff: [6, 1.7, 3, 48], cinder: [0, 1.5, 7, 48], relay: [2, 1.5, 8, 52], spire: [5, 1.6, 9, 50], floe: [-6, 1.6, 8, 52], harvest: [6, 1.6, 6, 46] }
export async function places(p, url, only) {
  p.on('pageerror', (e) => console.log('PAGE ERROR', e.message))
  await p.goto(url.replace(/#.*$/, '') + '#test')
  await p.waitForFunction(() => window.__game?.flow === 'title', null, { timeout: 90000 })
  await p.keyboard.press('Enter')
  const tiles = []
  for (const [i, [arena, view]] of Object.entries(views).entries()) {
    if (only && !only.includes(arena)) continue
    await p.evaluate((arena) => void window.__game.begin({ mode: 'versus', difficulty: 0, player: 'ember', rival: 'nova', arena }), arena)
    await p.waitForFunction(() => window.__game.flow === 'walkout', null, { timeout: 60000 })
    await p.evaluate(() => window.__game.director.skip())
    await p.waitForFunction(() => window.__game.flow === 'match')
    await p.waitForTimeout(1600)
    const shot = await p.evaluate(([yaw, y, pitch, fov]) => {
      const { stage, views } = window.__game, { camera: c, renderer } = stage
      for (const v of views) v.root.visible = false
      Object.assign(stage.fx, { focus: 0, aperture: 0, letterbox: 0, fade: 0, radialBlur: 0, saturation: 0, flash: 0 })
      const a = (yaw * Math.PI) / 180, e = (pitch * Math.PI) / 180, r = 4.6
      c.position.set(-Math.sin(a) * r, y, Math.cos(a) * r); c.near = 0.06; c.fov = fov; c.zoom = 1
      c.lookAt(c.position.x + Math.sin(a) * Math.cos(e), y + Math.sin(e), c.position.z - Math.cos(a) * Math.cos(e)); c.updateProjectionMatrix(); c.updateMatrixWorld()
      stage.render(0)
      const d = renderer.domElement.toDataURL('image/png')
      for (const v of views) v.root.visible = true
      return d.split(',')[1]
    }, view)
    tiles.push({ input: await sharp(Buffer.from(shot, 'base64')).resize(W, H).toBuffer(), left: (i % 3) * W, top: Math.floor(i / 3) * H })
    console.log(arena)
  }
  await sharp({ create: { width: W * 3, height: H * 3, channels: 3, background: '#15161e' } }).composite(tiles).webp({ quality: 82, effort: 6 }).toFile(only ? '.shots/places.webp' : 'src/ui/places.webp')
}
