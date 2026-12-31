import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { validSpectators, width, height } from './spectators'

test('all phone crowd poses have cutouts, even after flipping for WebGL', async () => {
  const { data, info } = await sharp('src/arena/shots/crowd-lite.webp').flip().raw().toBuffer({ resolveWithObject: true })
  assert.deepEqual([info.width, info.height, info.channels], [width, height, 4])
  const pixels = new Uint8ClampedArray(data)
  assert.ok(validSpectators(pixels))
  assert.ok(!validSpectators(pixels.subarray(4)))
  // One opaque rectangle in the final row must reject the whole sheet.
  for (let y = height - 128; y < height; y++) {
    for (let x = width - 48; x < width; x++) pixels[4 * (y * width + x) + 3] = 255
  }
  assert.ok(!validSpectators(pixels))
  assert.ok(!validSpectators(pixels.fill(0)))
})
