export type LinkState = 'off' | 'looking' | 'pairing' | 'waiting' | 'searching' | 'connected' | 'lost'
interface Neighbour {
  address: string
  gateway: string
  compatible: boolean
}
interface Search {
  address: string
  gateway: string
  rivals: Neighbour[]
  automatic?: boolean
  chosen?: string
}
export interface Link {
  readonly role: 'host' | 'join' | null
  readonly state: LinkState
  /** Half of the round trip is about the one-way delay, in milliseconds. */
  readonly rtt: number
  readonly search: Search | null
  look(): void
  select(address: string): void
  settings(page: 'hotspot' | 'wifi'): void
  host(): void
  /** Without an address, use the gateway of the Wi-Fi network. */
  join(address?: string): void
  leave(): void
  /** May be lost, repeated or arrive in the wrong order. At most 512 bytes. */
  sendFast(data: Uint8Array): void
  /** Arrives once and in order. Small JSON value. */
  sendSure(message: object): void
  onFast: ((data: Uint8Array) => void) | null
  onSure: ((message: any) => void) | null
  onState: ((state: LinkState, reason?: string) => void) | null
}

export interface Bridge<T = string> {
  onmessage: ((event: { data: string | ArrayBuffer }) => void) | null
  postMessage(message: T): void
}

declare global {
  interface Window { rivalLink?: Bridge<string | ArrayBuffer> }
}

export function createLink(bridge?: Bridge<string | ArrayBuffer>): Link {
  let role: Link['role'] = null, state: LinkState = 'off', rtt = 0
  let binary = false
  let search: Search | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  function change(next: LinkState, reason?: string) {
    state = next
    link.onState?.(next, reason)
  }
  function start(side: NonNullable<Link['role']>, address = '') {
    if (state !== 'off') link.leave()
    role = side
    if (!bridge) return change('lost', 'webview')
    if (side === 'join' && address && !validAddress(address)) return change('lost', 'address')
    change(side === 'host' ? 'waiting' : 'searching')
    bridge.postMessage(side === 'host' ? 'H' : 'J' + address)
  }
  // Android sends a fresh list whenever a route or neighbour changes. The two
  // special gateways are "ap" (sharing) and "-" (Wi-Fi without a gateway).
  function neighbours(body: string) {
    if (!search || state === 'connected') return
    const [local, ...others] = body.split(';')
    const [address, gateway] = local.split(',')
    const validGateway = (g: string) => g === 'ap' || g === '-' || validAddress(g)
    if (body && (!validAddress(address) || !validGateway(gateway))) return
    const rivals: Neighbour[] = []
    for (const entry of others) {
      const [ip, route, version] = entry.split(',')
      if (ip !== address && validAddress(ip) && validGateway(route))
        rivals.push({ address: ip, gateway: route, compatible: version === '1' })
    }
    clearTimeout(timer)
    role = null
    search = { address, gateway: gateway || '', rivals }
    const available = rivals.filter(r => r.compatible)
    const only = available.length === 1 ? available[0] : undefined
    // Give simultaneous guests a chance to appear before choosing one.
    if (only && ((gateway === 'ap' && (only.gateway === address || only.gateway === '-')) ||
        (only.gateway === 'ap' && (gateway === only.address || gateway === '-')))) {
      search.automatic = true
      timer = setTimeout(() => link.select(only.address), 500)
    }
    change('looking')
  }
  const link: Link = {
    get role() { return role },
    get state() { return state },
    get rtt() { return rtt },
    get search() { return search },
    onState: null, onFast: null, onSure: null,
    look() {
      link.leave()
      if (!bridge) return change('lost', 'webview')
      search = { address: '', gateway: '', rivals: [] }
      change('looking')
      bridge.postMessage('A')
    },
    select(address) {
      const rival = search?.rivals.find(r => r.address === address && r.compatible)
      if (!search || !rival || state !== 'looking') return
      clearTimeout(timer)
      search.chosen = address
      // Both devices see the same ranking, even if both report being APs
      // or both expect to join. A gateway wins, then an AP, then lower IPv4.
      const rank = (gateway: string, other: string) => other === gateway ? 0 : gateway === 'ap' ? 2 : 1
      const diff = rank(search.gateway, address) - rank(rival.gateway, search.address)
      role = (diff || ipNumber(address) - ipNumber(search.address)) > 0 ? 'host' : 'join'
      change('pairing')
      bridge?.postMessage((role === 'host' ? 'KH' : 'KJ') + address)
    },
    settings(page) { bridge?.postMessage(page === 'hotspot' ? 'Th' : 'Tw') },
    host() { start('host') },
    join(address) { start('join', address) },
    leave() {
      clearTimeout(timer)
      search = null
      if (state === 'off') return
      bridge?.postMessage('X')
      role = null
      rtt = 0
      change('off')
    },
    sendFast(data) {
      if (state !== 'connected' || data.length > 512) return
      if (binary) {
        const whole = data.buffer instanceof ArrayBuffer && data.byteLength === data.buffer.byteLength
        bridge?.postMessage(whole ? data.buffer as ArrayBuffer : data.slice().buffer)
      } else bridge?.postMessage('F' + btoa(String.fromCharCode(...data)))
    },
    sendSure(message) {
      if (state !== 'connected') return
      const json = JSON.stringify(message)
      if (json && new TextEncoder().encode(json).length <= 65536) bridge?.postMessage('S' + json)
    },
  }
  if (bridge) bridge.onmessage = ({ data }) => {
    if (state === 'off' || state === 'lost') return
    if (typeof data !== 'string') {
      if (binary && state === 'connected' && data instanceof ArrayBuffer && data.byteLength <= 512)
        link.onFast?.(new Uint8Array(data))
      return
    }
    const body = data.slice(1)
    switch (data[0]) {
      case 'N': if (state === 'looking') neighbours(body); break
      case 'T': if (state === 'looking') change('looking', 'settings'); break
      case 'W':
        if (state === 'waiting') change('waiting', body)
        else if (state === 'pairing' && body === 'version') change('lost', 'version')
        break
      case 'C':
        if (role && state !== 'connected') {
          binary = body === 'b'
          change('connected')
        }
        break
      case 'L':
        if (search && state !== 'connected' && body !== 'version') {
          if (search.address || state === 'pairing') neighbours('')
          clearTimeout(timer)
          timer = setTimeout(() => bridge.postMessage('A'), 1000)
        } else change('lost', body)
        break
      case 'R': if (/^\d+$/.test(body)) rtt = Number(body); break
      case 'P': link.onSure?.({ type: 'peerPaused', paused: body === '1' }); break
      case 'F': {
        if (state !== 'connected' || body.length > 684) return
        let bytes: string
        try { bytes = atob(body) } catch { return }
        if (bytes.length <= 512 && link.onFast) {
          const packet = new Uint8Array(bytes.length)
          for (let i = 0; i < bytes.length; i++) packet[i] = bytes.charCodeAt(i)
          link.onFast(packet)
        }
        break
      }
      case 'S': {
        if (state !== 'connected' || body.length > 65536) return
        let value
        try { value = JSON.parse(body) } catch { return }
        if (value && typeof value === 'object' && value.type !== 'peerPaused') link.onSure?.(value)
      }
    }
  }
  return link
}

function ipNumber(text: string) {
  return text.split('.').reduce((n, part) => n * 256 + Number(part), 0)
}

/** A different short label for every private IPv4 address on this network. */
export function phoneCode(address: string) {
  // Encode only the private range and put the changing digits first.
  let n = ipNumber(address)
  if (address.startsWith('10.')) n -= 0x0a000000
  else if (address.startsWith('172.')) n = n - 0xac100000 + 0x1000000
  else n = n - 0xc0a80000 + 0x1100000
  return Array.from({ length: 5 }, (_, i) => '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'[(n >>> (5 * i)) & 31]).join('')
}

export function validAddress(text: string | undefined): text is string {
  if (!text) return false
  const parts = text.split('.')
  return parts.length === 4 && parts.every(x => /^\d{1,3}$/.test(x) && +x < 256)
    && (+parts[0] === 10 || (+parts[0] === 192 && +parts[1] === 168)
        || (+parts[0] === 172 && +parts[1] >= 16 && +parts[1] <= 31))
}
