export type LinkState = 'off' | 'waiting' | 'searching' | 'connected' | 'lost'
export interface Link {
  readonly role: 'host' | 'join' | null
  readonly state: LinkState
  /** Half of the round trip is about the one-way delay, in milliseconds. */
  readonly rtt: number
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

export interface Bridge {
  onmessage: ((event: { data: string }) => void) | null
  postMessage(message: string): void
}

declare global {
  interface Window { rivalLink?: Bridge }
}

export function createLink(bridge?: Bridge): Link {
  let role: Link['role'] = null, state: LinkState = 'off', rtt = 0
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
  const link: Link = {
    get role() { return role },
    get state() { return state },
    get rtt() { return rtt },
    onState: null, onFast: null, onSure: null,
    host() { start('host') },
    join(address) { start('join', address) },
    leave() {
      if (state === 'off') return
      bridge?.postMessage('X')
      role = null
      rtt = 0
      change('off')
    },
    sendFast(data) {
      if (state === 'connected' && data.length <= 512)
        bridge?.postMessage('F' + btoa(String.fromCharCode(...data)))
    },
    sendSure(message) {
      if (state !== 'connected') return
      const json = JSON.stringify(message)
      if (json && new TextEncoder().encode(json).length <= 65536) bridge?.postMessage('S' + json)
    },
  }
  if (bridge) bridge.onmessage = ({ data }) => {
    if (typeof data !== 'string' || state === 'off' || state === 'lost') return
    const body = data.slice(1)
    switch (data[0]) {
      case 'W': if (state === 'waiting') change('waiting', body); break
      case 'C': if (state !== 'connected') change('connected'); break
      case 'L': change('lost', body); break
      case 'R': if (/^\d+$/.test(body)) rtt = Number(body); break
      case 'P': link.onSure?.({ type: 'peerPaused', paused: body === '1' }); break
      case 'F': {
        if (state !== 'connected' || body.length > 684) return
        let bytes: string
        try { bytes = atob(body) } catch { return }
        if (bytes.length <= 512) link.onFast?.(Uint8Array.from(bytes, c => c.charCodeAt(0)))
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

export function validAddress(text: string) {
  const parts = text.split('.')
  return parts.length === 4 && parts.every(x => /^\d{1,3}$/.test(x) && +x < 256)
    && (+parts[0] === 10 || (+parts[0] === 192 && +parts[1] === 168)
        || (+parts[0] === 172 && +parts[1] >= 16 && +parts[1] <= 31))
}
