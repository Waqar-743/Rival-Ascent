import BitmapWorker from './render/bitmap.worker?worker&inline'

/** Loads bundled bytes. In the single-file build window.__RA_ASSETS maps file names to base64 script tags. */
const cache = new Map<string, Promise<Uint8Array<ArrayBuffer>>>()

// The standalone HTML discards its base64 tags after reading. Keep those
// bytes for the next match. Other builds can reload from the APK or offline cache.
const packedBuild = typeof document !== 'undefined' && !!document.querySelector('script[id^="asset:"]')
export function trimBytes() {
  if (!packedBuild) cache.clear()
}

export function loadBytes(url: string): Promise<Uint8Array<ArrayBuffer>> {
  let hit = cache.get(url)
  if (!hit) {
    hit = read(url).catch((e) => { if (cache.get(url) === hit) cache.delete(url); throw e })
  }
  cache.delete(url)
  cache.set(url, hit)
  // Enough for two recent arenas, a pair of bodies and shared sheets.
  if (!packedBuild && cache.size > 18) cache.delete(cache.keys().next().value!)
  return hit
}
/** Forget the bytes once they were parsed. */
export function releaseBytes(url: string) { cache.delete(url) }
export async function loadText(url: string) { return new TextDecoder().decode(await loadBytes(url)) }
/** An object URL for <img>/CSS/ImageBitmap use. */
export async function loadObjectURL(url: string, type: string) { return URL.createObjectURL(new Blob([await loadBytes(url)], { type })) }

let worker: Worker | null | undefined, serial = 0
const waiting = new Map<number, (image?: ImageBitmap) => void>()
function fallback() {
  worker?.terminate()
  worker = null
  for (const retry of waiting.values()) retry()
  waiting.clear()
}

/** Decode and scale away from input and rendering. Old WebViews may only
 * support createImageBitmap on the window. */
export function bitmap(blob: Blob, options: ImageBitmapOptions) {
  if (worker === undefined) {
    try {
      worker = new BitmapWorker()
      worker.onerror = worker.onmessageerror = fallback
      worker.onmessage = ({ data: { id, bitmap } }) => {
        waiting.get(id)?.(bitmap)
        waiting.delete(id)
      }
    } catch { fallback() }
  }
  if (!worker) return createImageBitmap(blob, options)
  return new Promise<ImageBitmap>((resolve, reject) => {
    const id = ++serial
    waiting.set(id, image => {
      if (image) resolve(image)
      else createImageBitmap(blob, options).then(resolve, reject)
    })
    try { worker!.postMessage({ id, blob, options }) } catch { fallback() }
  })
}

export function measured(name: string, start: number) {
  if (import.meta.env.DEV || location.hash === '#test') performance.measure(name, { start })
}

async function read(url: string): Promise<Uint8Array<ArrayBuffer>> {
  const name = url.split(/[?#]/)[0].split('/').pop()!
  const packed = document.getElementById('asset:' + name)
  if (packed) {
    const s = atob(packed.textContent!.trim())
    packed.remove()
    const out = new Uint8Array(s.length)
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
    return out
  }
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${r.status} loading ${name}`)
  return new Uint8Array(await r.arrayBuffer())
}
