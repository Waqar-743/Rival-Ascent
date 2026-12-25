// node tools/qa/bodies.mjs <url> <outdir> [ids] [arena] : every fighter in every kind of pose, seen from three sides in the real game.
import { launch, soft } from './browser.mjs'
import sharp from 'sharp'
import { mkdirSync } from 'node:fs'
const [url, out, ids = 'ember,tide,nova,basalt,kite,rime,brass,pollen,dusk,veil,flare,slate', arena = 'shrine', only = ''] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const b = await launch()
const p = await b.newPage({ viewport: { width: 1280, height: 720 } })
p.on('pageerror', (e) => console.log('PAGE ERROR', e.message))
p.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.log(m.type(), m.text().slice(0, 900)))
await p.goto(url.replace(/#.*$/, '') + '#test')
await p.waitForFunction(() => window.__game?.flow === 'title', null, { timeout: 90000 })
if (soft) { p.setDefaultTimeout(600000); await p.evaluate(() => { __game.__draw = __game.stage.render; __game.stage.render = () => {} }) } // only the pictures asked for are drawn
await p.keyboard.press('Enter')
const W = 300, H = 380
for (const id of ids.split(',')) {
  await p.evaluate(({ id, arena }) => { if (__game.__draw) __game.stage.render = () => {}; void __game.begin({ mode: 'versus', difficulty: 0, player: id, rival: 'nova', arena }) }, { id, arena })
  await p.waitForFunction(() => window.__game.flow === 'walkout', null, { timeout: 60000 })
  await p.evaluate(() => { window.requestAnimationFrame = () => 0; __game.director.skip() })
  await p.evaluate(() => { for (let i = 0; i < 60 && __game.match?.phase !== 'fight'; i++) __game.advance(0.25); if (__game.__draw) __game.stage.render = __game.__draw })
  const cases = await p.evaluate((id) => {
    const m = __game.name[id].moves, list = ['stance', 'guard', 'walk', 'run', 'strafe']
    for (const s of Object.keys(m)) list.push(`${s}@${m[s].hit}`)
    list.push('heavy@.25', 'stun high', 'stun low', 'down', 'ko', 'rising', 'win', 'lose', 'bow', 'walkout', 'charge')
    return list
  }, id)
  const wanted = only ? cases.filter((c) => only.split(',').some((o) => c.startsWith(o))) : cases, tiles = []
  for (const [row, name] of wanted.entries()) {
    const shots = await p.evaluate(({ name, id, W, H }) => {
      const g = __game, [v, r] = g.views, s = structuredClone(g.match.fighters[0]), o = structuredClone(g.match.fighters[1]), def = g.name[id]
      Object.assign(s, { mode: 'free', modeTime: 0, modeDuration: 0, attack: null, guarding: false, charge: -1, grounded: true, sprinting: false, yaw: 0, hp: 60 })
      s.pos = { x: 0, y: 0, z: 0 }; s.vel = { x: 0, y: 0, z: 0 }; o.pos = { x: 0, y: 0, z: 1.15 }; o.yaw = Math.PI; o.vel = { x: 0, y: 0, z: 0 }
      const run = (n, dt = 1 / 60) => { for (let i = 0; i < n; i++) { s.pos.x += s.vel.x * dt; s.pos.z += s.vel.z * dt; o.pos.z = s.pos.z + 1.15; if (s.mode !== 'free' && !s.attack) s.modeTime += dt; v.update(s, o, dt) } }
      run(40)
      const [kind, at] = name.split('@')
      if (name === 'guard') { s.guarding = true; run(30) }
      else if (name === 'walk') { s.vel.z = def.speed; run(47) }
      else if (name === 'run') { s.vel.z = def.speed * 1.8; s.sprinting = true; run(50) }
      else if (name === 'strafe') { s.vel.x = def.speed; run(47) }
      else if (name.startsWith('stun')) { s.mode = 'stun'; s.hitKind = name.split(' ')[1]; s.hitDir = { x: 0.3, y: 0, z: -0.95 }; s.hitForce = 0.8; s.modeDuration = 0.6; run(6) }
      else if (name === 'down') { s.mode = 'down'; s.modeDuration = 1; run(58) }
      else if (name === 'ko') { s.mode = 'down'; s.modeDuration = 0.83; run(50); s.hp = 0; s.mode = 'lose'; s.modeTime = 0; run(60) }
      else if (name === 'rising') { s.mode = 'down'; s.modeDuration = 1; run(58); s.mode = 'rising'; s.modeTime = 0; run(28) }
      else if (name === 'win' || name === 'lose') { s.mode = name; run(75) }
      else if (name === 'bow' || name === 'walkout') { v.root.position.set(0, 0, 0); v.root.rotation.set(0, 0, 0); for (let i = 0; i < 60; i++) v.perform(name, i / 60, 1 / 60) }
      else if (name === 'charge') { s.charge = 0.7; run(30) }
      else if (at) { const m = def.moves[kind], a = (s.attack = { slot: m.slot, move: kind, clip: m.clip, travel: 0, u: 0, hit: m.hit, power: 0.5, star: false, chain: 0, connected: false }); s.mode = 'attack'; const n = Math.round(m.duration * +at * 60); for (let i = 0; i <= n; i++) { a.u = (+at * i) / n; v.update(s, o, 1 / 60) } }
      r.root.visible = false
      const { stage } = g, { camera, renderer } = stage, c = renderer.domElement, x = s.pos.x, z = s.pos.z, keep = [camera.position.clone(), camera.quaternion.clone(), camera.fov, camera.aspect], shots = []
      Object.assign(stage.fx, { focus: 0, aperture: 0, letterbox: 0, fade: 0, radialBlur: 0, saturation: 0, flash: 0 })
      for (const yaw of [35, 90, 200, -60]) {
        const a = (yaw * Math.PI) / 180, flat = name === 'down' || name === 'ko', y = flat ? 0.35 : 0.98
        camera.position.set(x + 4.3 * Math.sin(a), flat ? 1.7 : 1.25, z + 4.3 * Math.cos(a)); camera.lookAt(x, y, z); camera.fov = 30; camera.updateProjectionMatrix(); camera.updateMatrixWorld(); stage.render(0)
        const k = document.createElement('canvas'), w = (c.height * W) / H; k.width = W; k.height = H; k.getContext('2d').drawImage(c, (c.width - w) / 2, 0, w, c.height, 0, 0, W, H); shots.push(k.toDataURL('image/jpeg', 0.92).split(',')[1])
      }
      camera.position.copy(keep[0]); camera.quaternion.copy(keep[1]); camera.fov = keep[2]; camera.updateProjectionMatrix(); r.root.visible = true
      return shots
    }, { name, id, W, H })
    const col = (row % 2) * 4, y = Math.floor(row / 2) * H
    for (const [k, s] of shots.entries()) tiles.push({ input: Buffer.from(s, 'base64'), left: (col + k) * W, top: y })
    tiles.push({ input: Buffer.from(`<svg width="200" height="24"><rect width="200" height="24" fill="#0008"/><text x="6" y="17" font-family="Arial" font-size="15" fill="#fff">${name}</text></svg>`), left: col * W, top: y })
  }
  await sharp({ create: { width: W * 8, height: H * Math.ceil(wanted.length / 2), channels: 3, background: '#111' } }).composite(tiles).jpeg({ quality: 86 }).toFile(`${out}/${id}.jpg`)
  console.log(id, wanted.length, 'poses')
}
await b.close()
