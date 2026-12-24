import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
export function ff(args, input) {
  return execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { input, maxBuffer: 64e6 })
}
export const format = (rate, ch = 1) => ['-f', 'f32le', '-ar', String(rate), '-ac', String(ch)]
export function sprite(name, rate, kbps, ch = 1) {
  const data = [],
    index = {}
  let offset = 0
  return {
    add(key, samples) {
      const buf = Buffer.isBuffer(samples) ? samples : Buffer.from(samples.buffer)
      const pad = Buffer.alloc(Math.round(rate * 0.055) * 4 * ch)
      index[key] = [offset / rate, buf.length / (4 * ch * rate)]
      data.push(buf, pad)
      offset += (buf.length + pad.length) / (4 * ch)
    },
    save(comment) {
      const base = '../../src/audio/' + name
      writeFileSync(base + '.json', JSON.stringify(index, null, 2))
      ff([...format(rate, ch), '-i', '-', '-b:a', kbps + 'k', ...(comment ? ['-metadata', 'comment=' + comment] : []), base + '.mp3'], Buffer.concat(data))
      console.log(name, offset / rate)
    },
  }
}

