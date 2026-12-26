// The rules only need finite arena coordinates and angles. Use binary64
// arithmetic throughout, independent of the WebView's math library.
const halfPi = Math.PI / 2
function wave(x: number, shift: number) {
  // Nearest quadrant, retaining the low bits of pi/2 at turns of 180 degrees.
  const n = Math.round(x / halfPi)
  const r = (x - n * halfPi) - n * 6.123233995736766e-17
  const q = (n + shift) & 3, t = -r * r
  // Taylor polynomials on [-pi/4, pi/4].
  const y = q & 1
    ? 1 + t * (1/2 + t * (1/24 + t * (1/720 + t * (1/40320 + t * (1/3628800 +
      t * (1/479001600 + t * (1/87178291200 + t/20922789888000)))))))
    : r * (1 + t * (1/6 + t * (1/120 + t * (1/5040 + t * (1/362880 + t * (1/39916800 +
      t * (1/6227020800 + t * (1/1307674368000 + t/355687428096000))))))))
  return q >= 2 ? -y : y
}
export const sin = (x: number) => wave(x, 0)
export const cos = (x: number) => wave(x, 1)

export function atan2(y: number, x: number) {
  // Reduce to the nearest eighth turn, so |r| <= tan(pi/8).
  const a = Math.abs(x), b = Math.abs(y)
  if (!b) return x < 0 || Object.is(x, -0) ? (Object.is(y, -0) ? -Math.PI : Math.PI) : y
  if (!a) return y < 0 ? -halfPi : halfPi
  const d = b > a ? a / b : b / a
  const diagonal = d > 0.41421356237309503
  const r = diagonal ? (d - 1) / (d + 1) : d
  const t = -r * r
  const p = 1/3 + t * (1/5 + t * (1/7 + t * (1/9 + t * (1/11 + t * (1/13 +
    t * (1/15 + t * (1/17 + t * (1/19 + t * (1/21 + t * (1/23 + t * (1/25 +
    t * (1/27 + t * (1/29 + t * (1/31 + t * (1/33 + t * (1/35 + t * (1/37 + t/39)))))))))))))))))
  let angle = (diagonal ? Math.PI / 4 : 0) + r * (1 + t * p)
  if (b > a) angle = halfPi - angle
  if (x < 0) angle = Math.PI - angle
  return y < 0 ? -angle : angle
}

// Halve the biased exponent for a first estimate, then five Newton steps.
// The scratch word order is detected once, never sent over the wire.
const value = new Float64Array([1])
const words = new Uint32Array(value.buffer)
const high = words[0] ? 0 : 1
export function sqrt(x: number): number {
  if (!(x > 0)) return 0
  if (x < 2.2250738585072014e-308) return sqrt(x * 18014398509481984) / 134217728
  value[0] = x
  words[high] = (words[high] >>> 1) + 0x1ff80000
  words[1 - high] = 0
  let y = value[0]
  for (let i = 0; i < 5; i++) y = (y + x / y) * 0.5
  return y
}
export const length = (x: number, z: number) => sqrt(x * x + z * z)
