/** One shared snapshot. Times are milliseconds per displayed picture, including
 * script work on intervening display callbacks. drawMs measures submission, not GPU time. */
export const meter = {
  fps: 0, worstMs: 0, jsMs: 0, drawMs: 0, gpu: '', lite: 0, step: 0,
  width: 0, height: 0, calls: 0, triangles: 0,
}

const picture = { step: 0, lite: 0, width: 0, height: 0, calls: 0, triangles: 0 }
let start = 0, last = 0, frames = 0, script = 0, drawing = 0
// Five seconds at up to 240 Hz. Scan only when publishing the snapshot.
const ends = new Float64Array(1200), gaps = new Float32Array(1200)
let cursor = 0, drew = false

export function countDraw(begin: number, step: number, lite: number, canvas: HTMLCanvasElement, calls: number, triangles: number) {
  drawing += performance.now() - begin
  frames++
  drew = true
  picture.step = step
  picture.lite = lite
  picture.width = canvas.width
  picture.height = canvas.height
  picture.calls = calls
  picture.triangles = triangles
}

export function countFrame(now: number, begin: number) {
  script += performance.now() - begin
  if (!start) start = now
  if (drew) {
    drew = false
    if (last) {
      ends[cursor] = now
      gaps[cursor] = now - last
      cursor = (cursor + 1) % ends.length
    }
    last = now
  }
  if (now - start < 1000) return false
  Object.assign(meter, picture)
  meter.fps = frames * 1000 / (now - start)
  meter.jsMs = script / Math.max(1, frames)
  meter.drawMs = drawing / Math.max(1, frames)
  let worst = 0
  for (let i = 0; i < ends.length; i++) if (ends[i] > now - 5000) worst = Math.max(worst, gaps[i])
  meter.worstMs = worst
  start = now
  frames = script = drawing = 0
  return true
}
