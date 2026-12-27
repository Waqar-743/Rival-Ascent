import * as T from 'three'
import { bitmap, loadBytes, measured } from '../assets'

const urls = import.meta.glob('./shots/*.{avif,bin}', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
const url = (name: string) => urls['./shots/' + name]
export const has = (name: string) => !!url(name)

/** One mesh of a set piece: quantised positions, atlas coordinates and faces. */
export interface PieceData {
  name: string
  /** byte offset and vertex count of xyz (int16 x4), uv (uint16 x2) */
  at: number
  count: number
  /** byte offset and count of uint16 indices */
  faces: number
  indices: number
  min: number[]
  size: number[]
  /** a flat picture that turns to the lens: 1 = leaves that sway, 2 = stands still */
  card?: number
  /** hidden below its water level */
  cut?: number
  /** of a wheel, in metres */
  radius?: number
  /** x, y, z, yaw, scale of every copy */
  spots?: number[][]
  /** radius and height for the soft shade on the ground; 0 = none */
  foot?: number[]
}
export interface Light {
  sun: number[]
  esun: number[]
  /** second-order spherical harmonics of the sky and ground light, 9 x rgb */
  amb: number[][]
  shade: number[]
  ground: number[]
  horizon: number[]
  zenith: number[]
  tile: number
  mix?: number
  ringw?: number
  /** open water in the ice: half width (degrees), upper and lower rim (degrees above the horizon) */
  lead?: number[]
  grid: number[]
  env: number[]
  depthAt: number
  envAt: number
  /** sky line: count and byte offset of uint16 picture heights */
  line?: number
  lineAt?: number
  pieces?: PieceData[]
}
export interface Pack {
  info: Light
  bytes: Uint8Array<ArrayBuffer>
  base: number
}
export async function pack(name: string): Promise<Pack> {
  const bytes = await loadBytes(url(name + '.bin'))
  const size = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true)
  return { info: JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + size))) as Light, bytes, base: 4 + size }
}
/** A typed copy, so odd offsets in the single-file build never matter. */
export function slice(p: Pack, at: number, length: number) {
  return p.bytes.slice(p.base + at, p.base + at + length).buffer
}
/** Cut-out pictures: with multisampling their edges fade over a pixel; without it they end cleanly in the middle, so no dark rim shows. */
export const edge = { value: 0.02 }
export function soften(renderer: T.WebGLRenderer) {
  edge.value = renderer.getRenderTarget()?.samples ? 0.02 : 0.5
}
export async function picture(name: string, renderer: T.WebGLRenderer, { mips = true, wrap = false, small = false, lite = 0 } = {}) {
  const map = new T.Texture()
  map.colorSpace = T.SRGBColorSpace
  map.generateMipmaps = mips
  map.minFilter = mips ? T.LinearMipmapLinearFilter : T.LinearFilter
  map.anisotropy = mips && !lite ? Math.min(small ? 2 : 8, renderer.capabilities.getMaxAnisotropy()) : 1
  if (wrap) map.wrapS = map.wrapT = T.RepeatWrapping
  /** Decodes and uploads at once, then lets the decoded copy go. Also used when the graphics card was reset. */
  const fill = async () => {
    const blob = new Blob([await loadBytes(url(name + '.avif'))], { type: 'image/avif' })
    const start = performance.now()
    const width = name.endsWith('-sky') ? Math.min(renderer.capabilities.maxTextureSize, lite === 2 ? 2048 : small ? 3072 : 6144)
      : lite && name === 'crowd' ? 960 : lite && name.endsWith('-detail') ? 512
      : lite === 2 && name.endsWith('-props') ? 768
      : small && name.endsWith('-floor') ? 1024 : small && name === 'crowd' ? 1440 : undefined
    const image = await bitmap(blob, {
      imageOrientation: 'flipY', premultiplyAlpha: 'none',
      ...(width && width < 6144 ? { resizeWidth: width, resizeQuality: 'high' } : {}),
    })
    measured('decode:' + name, start)
    const upload = performance.now()
    map.dispose()
    map.image = image
    map.userData.pixels = image.width * image.height
    map.needsUpdate = true
    try { renderer.initTexture(map) } finally { image.close() }
    measured('upload:' + name, upload)
  }
  await fill()
  map.userData.fill = fill
  return map
}
/** Light arriving on a surface facing n, from the baked harmonics. */
export function ambient(amb: number[][], x: number, y: number, z: number) {
  const k = [0.886227, 1.023328 * y, 1.023328 * z, 1.023328 * x, 0.858086 * x * y, 0.858086 * y * z, 0.247708 * (3 * z * z - 1), 0.858086 * x * z, 0.429043 * (x * x - y * y)]
  return new T.Color(...([0, 1, 2].map((c) => Math.max(0, k.reduce((sum, w, i) => sum + w * amb[i][c], 0))) as [number, number, number]))
}
/** Small equirect picture of the scene's light (rgbe) for reflections and soft light on the fighters. */
export function environment(p: Pack, renderer: T.WebGLRenderer) {
  const [w, h] = p.info.env
  const src = new Uint8Array(slice(p, p.info.envAt, w * h * 4)),
    out = new Uint16Array(w * h * 4)
  for (let i = 0; i < w * h; i++) {
    const scale = src[i * 4 + 3] ? 2 ** (src[i * 4 + 3] - 136) : 0
    // rows run bottom-up on the graphics card, and three.js starts its panoramas a quarter turn later
    const j = ((h - 1 - Math.floor(i / w)) * w + ((i + w * 0.75) % w)) * 4
    for (let c = 0; c < 3; c++) out[j + c] = T.DataUtils.toHalfFloat(src[i * 4 + c] * scale)
    out[j + 3] = T.DataUtils.toHalfFloat(1)
  }
  const map = new T.DataTexture(out, w, h, T.RGBAFormat, T.HalfFloatType)
  map.mapping = T.EquirectangularReflectionMapping
  map.minFilter = map.magFilter = T.LinearFilter
  map.wrapS = T.RepeatWrapping
  map.needsUpdate = true
  const gen = new T.PMREMGenerator(renderer)
  const target = gen.fromEquirectangular(map)
  gen.dispose()
  map.dispose()
  return target
}
