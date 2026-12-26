import type { Intent } from '../contract'
import { neutral } from '../sim/cpu'
import { length } from '../sim/math'

const buttons = ['sprint', 'guard', 'punch', 'low', 'special', 'jump', 'dodge', 'kickHeld', 'kickReleased'] as const
const stride = 6, header = 9, tag = 0x51
const unit = Math.PI / 32768
const finite = (x: number) => Number.isFinite(x) ? x : 0

// Round once. Both the sender and the receiver play the decoded bytes.
export function pack(input: Intent, yaw: number) {
  const view = new DataView(new ArrayBuffer(stride))
  const x = Math.min(1, Math.max(-1, finite(input.x)))
  const y = Math.min(1, Math.max(-1, finite(input.y)))
  const scale = 127 / Math.max(1, length(x, y))
  view.setInt8(0, Math.round(x * scale))
  view.setInt8(1, Math.round(y * scale))
  view.setInt16(2, Math.round((finite(yaw) % (2 * Math.PI)) / unit))
  let bits = 0
  for (let i = 0; i < buttons.length; i++) if (input[buttons[i]]) bits |= 1 << i
  view.setUint16(4, bits)
  return new Uint8Array(view.buffer)
}

export function unpack(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const x = view.getInt8(0), y = view.getInt8(1), bits = view.getUint16(4)
  const scale = Math.max(127, length(x, y))
  const input = neutral()
  input.x = x / scale
  input.y = y / scale
  for (let i = 0; i < buttons.length; i++) input[buttons[i]] = !!(bits & (1 << i))
  return { input, yaw: view.getInt16(2) * unit }
}

export const blank = pack(neutral(), 0)

// Big endian. Sample k is taken on step k and played on step k + delay.
// The sender can't get more than delay steps ahead of us, so a window of
// 2 * delay always includes the oldest sample that might still be missing.
export function packet(seed: number, step: number, delay: number, local: Map<number, Uint8Array>) {
  const count = Math.min(step, 2 * delay)
  const bytes = new Uint8Array(header + count * stride)
  const view = new DataView(bytes.buffer)
  view.setUint8(0, tag)
  view.setUint32(1, seed)
  view.setUint32(5, step)
  for (let i = 0; i < count; i++) bytes.set(local.get(step - i)!, header + i * stride)
  return bytes
}

export function receive(bytes: Uint8Array, seed: number, step: number, delay: number, remote: Map<number, Uint8Array>) {
  if (!(bytes instanceof Uint8Array) || bytes[0] !== tag || bytes.length <= header || bytes.length > 512) return 0
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const last = view.getUint32(5)
  const count = Math.min(last, 2 * delay)
  if (view.getUint32(1) !== (seed >>> 0) || bytes.length !== header + count * stride ||
      last <= step - delay || last > step + delay) return 0
  for (let i = header; i < bytes.length; i += stride) {
    const x = view.getInt8(i), y = view.getInt8(i + 1)
    if (Math.abs(x) > 127 || Math.abs(y) > 127 || x*x + y*y > 127.71 * 127.71 ||
        view.getUint16(i + 4) >= 1 << buttons.length) return 0
  }
  for (let i = 0; i < count && last - i > step - delay; i++) {
    const at = header + i * stride
    if (!remote.has(last - i)) remote.set(last - i, bytes.slice(at, at + stride))
  }
  return last
}
