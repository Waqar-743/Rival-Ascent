import * as T from 'three'

/** One fixed-size cutout sheet for the two phone tiers. Each pose needs
 * both a transparent surround and an opaque body. Reject broken decodes
 * before any of the eighty rectangles can reach the scene. */
export const width = 960, height = 512
export function validSpectators(rgba: Uint8ClampedArray) {
  if (rgba.length !== width * height * 4) return false
  for (let y = 0; y < height; y += 128) {
    for (let x = 0; x < width; x += 48) {
      let clear = 0, solid = 0
      for (let row = y; row < y + 128; row += 4) {
        for (let col = x; col < x + 48; col += 4) {
          const a = rgba[4 * (row * width + col) + 3]
          if (a < 16) clear++
          if (a > 239) solid++
        }
      }
      if (clear < 96 || solid < 24) return false
    }
  }
  return true
}

/** Bypass WebView's resized AVIF / ImageBitmap upload for the crowd.
 * A typed RGBA upload also survives a context reset without a closed bitmap. */
export async function phoneSpectators(bytes: Uint8Array<ArrayBuffer>, renderer: T.WebGLRenderer) {
  const src = URL.createObjectURL(new Blob([bytes], { type: 'image/webp' }))
  try {
    const img = new Image()
    img.src = src
    await img.decode()
    if (img.naturalWidth !== width || img.naturalHeight !== height) return null
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.translate(0, height)
    ctx.scale(1, -1)
    ctx.drawImage(img, 0, 0)
    const { data } = ctx.getImageData(0, 0, width, height)
    canvas.width = 0
    if (!validSpectators(data)) return null
    const map = new T.DataTexture(new Uint8Array(data.buffer), width, height)
    map.colorSpace = T.SRGBColorSpace
    map.generateMipmaps = true
    map.minFilter = T.LinearMipmapLinearFilter
    map.magFilter = T.LinearFilter
    map.userData.pixels = width * height
    map.userData.fill = () => {
      map.needsUpdate = true
      renderer.initTexture(map)
    }
    map.userData.fill()
    return map
  } finally {
    URL.revokeObjectURL(src)
  }
}
