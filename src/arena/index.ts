import * as T from 'three'
import type { ArenaId, ArenaView, Stage } from '../contract'
import { ARENAS, FIGHTER_ORDER } from '../data'
import { backdrop } from './backdrop'
import { crowd, seat, shadows } from './crowd'
import { contacts, floor } from './floor'
import { environment, has, pack, picture } from './pack'
import { props } from './props'
import { audience, scenes } from './scenes'
import { loadBytes } from '../assets'
import { phoneSpectators } from './spectators'
import phoneSheet from './shots/crowd-lite.webp?url'

/**
 * A place is one photographed panorama wrapped on its real distances, one lit ground picture, photographed spectators
 * and scanned set pieces. Their light was worked out beforehand (colab/py), and the same sun and sky light the fighters.
 */
export async function loadArena(id: ArenaId, stage: Stage, smallTextures = false): Promise<ArenaView> {
  const { renderer, scene } = stage,
    set = scenes[id],
    lite = scene.userData.lite ?? 0
  const image = (name: string, options = {}) => picture(name, renderer, { small: smallTextures || !!lite, lite, ...options })
  const [data, sky, ground, relief, people, atlas, activateEffects] = await Promise.all([
    pack(id),
    image(id + '-sky', { mips: false, wrap: true }),
    image(id + '-floor'),
    lite ? null : image(id + '-detail', { wrap: true }),
    (lite ? loadBytes(phoneSheet).then(bytes => phoneSpectators(bytes, renderer)) : image('crowd'))
      .catch(() => null), // A missing crowd must never prevent a match.
    has(id + '-props.avif') ? image(id + '-props') : null,
    scene.userData.prepareEffects?.(lite) as Promise<() => void> | undefined,
  ])
  const { info } = data,
    group = new T.Group(),
    time = { value: 0 },
    energy = { value: 0 },
    feet = contacts()
  let seed = 7347
  const rnd = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
  let light = lite ? null : environment(data, renderer)

  const toSun = new T.Vector3(...(info.sun as [number, number, number])).normalize()
  const sun = new T.DirectionalLight(new T.Color(...(info.esun as [number, number, number])), 1)
  sun.castShadow = lite !== 2
  const shadow = sun.shadow
  Object.assign(shadow.camera, { left: -6, right: 6, bottom: -6, top: 6, near: 0.1, far: 30 })
  shadow.camera.updateProjectionMatrix()
  shadow.bias = -0.00035
  shadow.normalBias = 0.018
  shadow.radius = 1.6

  const all = audience(set, rnd)
  const places = !people ? [] : lite === 2 ? all.filter((_, i) => i % 3 === 0) : all
  const view = backdrop(sky, data, { clock: time, cheer: energy }, lite ? '' : set.sky, smallTextures || !!lite, lite)
  const folk = people && crowd(people, info, time, energy, set.cast, rnd, places, lite)
  const setPieces = atlas ? props(atlas, data, time, lite) : null
  const pools = new Array<{ x: number; z: number; r: number }>(places.length)
  for (let i = 0; i < places.length; i++) pools[seat(i, places.length)] = { x: places[i].x, z: places[i].z, r: .34 }
  const shade = shadows(info, [
    ...(info.pieces ?? []).flatMap((p) => (p.foot && p.spots ? p.spots.map(([x, , z, , s = 1]) => ({ x, z, r: p.foot![0] * s, tall: p.foot![1] * s })) : [])),
    ...pools,
  ])
  const fixedShade = shade.count - places.length
  group.userData.light = info
  group.add(view, floor(ground, relief, info, time, feet, { ...set.floor, lite, uniforms: { cheer: energy, ...set.floor?.uniforms } }), shade, sun, sun.target)
  if (folk) group.add(folk)
  if (setPieces) group.add(setPieces.group)
  const animate = set.life?.({ group, info, time, energy, rnd, pieces: setPieces?.pieces ?? {} })
  const small = group.children.filter((o): o is T.InstancedMesh => o.name === 'Drift' && o instanceof T.InstancedMesh)
  const shafts = group.getObjectByName('Shafts')
  if (lite) {
    // These meshes have never reached WebGL. Keep them out of warm-up too.
    shafts?.removeFromParent()
    while (small.length > 1) small.pop()!.removeFromParent()
    if (lite === 2) sun.position.copy(toSun).multiplyScalar(14)
  }
  const full = small.map(m => m.count)
  // The wind and the moving props use uniforms and instance matrices.
  group.traverse(o => {
    if (lite === 2 || (o !== sun && o !== sun.target)) {
      o.updateMatrix()
      o.matrixAutoUpdate = false
    }
  })
  let skipLife = false, elapsed = 0
  let skipShadow = false
  let motion = 0,
    thrust = 0,
    surge = 0
  const direction = new T.Vector3(),
    anchor = new T.Vector3()
  return {
    group,
    def: ARENAS[id],
    entrance: { from: { x: 0, y: 0, z: 9 }, to: { x: 0, y: 0, z: 5.8 } },
    update(_t, dt, camera, excitement) {
      if (scene.userData.activeEffects !== activateEffects) {
        activateEffects?.()
        scene.userData.activeEffects = activateEffects
      }
      scene.environment = light?.texture ?? null
      if (scene.fog) scene.fog = null
      const calm = group.userData.reducedMotion as boolean | undefined
      const step = calm ? dt * 0.12 : dt
      motion += step
      elapsed += step
      surge = Math.max(surge * Math.exp(-dt * 2.7), Math.min(1, (excitement - energy.value) * 3.2))
      thrust += (surge - thrust) * (1 - Math.exp(-dt * 6))
      const emergency = scene.userData.emergency
      if (folk) {
        folk.count = lite === 2 ? places.length : lite || emergency ? Math.ceil(places.length / 2) : places.length
        shade.count = fixedShade + folk.count
      }
      if (shafts && !lite) shafts.visible = !emergency
      for (let i = 0; i < small.length; i++) {
        small[i].visible = !calm && !emergency
        small[i].count = Math.ceil(full[i] * (lite === 2 ? .1 : lite ? .22 : stage.quality === 'low' ? .4 : 1))
      }
      if (!skipLife || !dt) {
        time.value = motion
        energy.value = calm ? 0.1 : excitement
        animate?.(motion, elapsed, energy.value, calm ? 0 : thrust)
        elapsed = 0
      }
      skipLife = !!lite && !skipLife
      if (lite === 2) return
      let found = 0
      anchor.set(0, 0, 0)
      for (const obj of scene.children) {
        if (found === 2) break
        if (obj.visible && (FIGHTER_ORDER as string[]).includes(obj.name)) {
          feet[found++].copy(obj.position)
          anchor.add(obj.position)
        }
      }
      for (let i = found; i < 2; i++) feet[i].set(100, 0, 100)
      if (found) anchor.divideScalar(found)
      else {
        camera.getWorldDirection(direction)
        anchor.copy(camera.position).addScaledVector(direction, Math.min(8, Math.max(2, (camera.position.y - 0.85) / Math.max(0.1, -direction.y))))
      }
      anchor.y = 0
      // Retain the last projected shadow between updates. Contact patches
      // still follow both feet on every frame. Keep the same PCF program.
      shadow.autoUpdate = !lite && !emergency
      shadow.needsUpdate = shadow.autoUpdate || !skipShadow || !shadow.map
      skipShadow = !shadow.autoUpdate && shadow.needsUpdate
      const size = lite ? 256 : emergency ? 384 : stage.quality === 'low' ? 512 : stage.quality === 'medium' ? 1024 : 2048
      if (shadow.mapSize.x !== size) {
        shadow.mapSize.set(size, size)
        shadow.needsUpdate = true // Three resizes the existing target on this pass
      }
      // Whole shadow texels only, so edges never crawl.
      anchor.multiplyScalar(size / 12).round().multiplyScalar(12 / size)
      sun.target.position.copy(anchor)
      sun.position.copy(toSun).multiplyScalar(14).add(anchor)
    },
    async refresh() {
      for (const map of [sky, ground, relief, people, atlas]) await map?.userData.fill()
      if (light) {
        light.dispose()
        light = environment(data, renderer)
      }
    },
    dispose() {
      group.removeFromParent()
      if (scene.environment === light?.texture) scene.environment = null
      group.traverse((o) => {
        if (o instanceof T.Mesh) {
          o.geometry.dispose()
          ;(o.material as T.Material).dispose()
          ;(o.userData.line as T.Texture | null | undefined)?.dispose()
          if (o instanceof T.InstancedMesh) o.dispose()
        }
      })
      shadow.dispose()
      light?.dispose()
      for (const map of [sky, ground, relief, people, atlas]) map?.dispose()
    },
  }
}
