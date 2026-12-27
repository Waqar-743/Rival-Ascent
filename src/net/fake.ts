import { createLink, type Bridge } from './link'

/** Two tabs or two Link instances in a test. No socket, server or Android APIs. */
export function fakeLink(room = 'rival-ascent-dev') {
  let channel: BroadcastChannel | undefined, timer: ReturnType<typeof setTimeout> | undefined
  let heartbeat: ReturnType<typeof setInterval> | undefined, seen = 0
  let me = '', peer = '', hosting = false
  const emit = (data: string) => bridge.onmessage?.({ data })
  const send = (message: string) => channel?.postMessage({ from: me, to: peer, message })
  const bridge: Bridge = {
    onmessage: null,
    postMessage(command) {
      if (command === 'X') {
        if (peer) send('Lleft')
        channel?.close()
        channel = undefined
        clearTimeout(timer)
        clearInterval(heartbeat)
        peer = ''
      } else if (command === 'H' || command.startsWith('J')) {
        me = Math.random().toString(36)
        hosting = command === 'H'
        const correct = command === 'J' || command === 'J192.168.43.1'
        channel = new BroadcastChannel(room)
        channel.onmessage = ({ data: { from, to, message } }) => {
          if ((to && to !== me) || (peer && from !== peer)) return
          if (!peer && hosting && message === 'join') {
            peer = from
            send('accept')
          } else if (!peer && correct && message === 'host') {
            send('join')
            return
          } else if (!peer && !hosting && message === 'accept') {
            peer = from
            clearTimeout(timer)
          } else {
            if (peer && to === me) {
              seen = Date.now()
              if (message !== 'ping') emit(message)
            }
            return
          }
          // A tab can disappear without firing pagehide. Mirror the native
          // timeout, including while there are no inputs (lobby and films).
          seen = Date.now()
          heartbeat = setInterval(() => {
            if (Date.now() - seen >= 15000) emit('Llost')
            else send('ping')
          }, 1000)
          emit('C')
          emit('R14')
        }
        if (hosting) {
          emit('W192.168.43.1')
          send('host')
        } else {
          if (correct) send('join')
          timer = setTimeout(() => emit('Lsearch'), 8000)
        }
      } else if (peer) send(command)
    },
  }
  return createLink(bridge)
}

export interface Hotspot {
  rtt: number
  jitter?: number
  loss?: number
  batch?: number
  dropFast?: number
  seed?: number
}

/** Deterministic millisecond clock. The worker polls outgoing data at most
 * 8 ms apart. The radio can hold a whole batch, then deliver it together.
 * Reliable messages stay ordered and retry after 90 ms as in Peer. */
export function fakeHotspot(options: Hotspot) {
  if (options.loss !== undefined && (options.loss < 0 || options.loss >= 1)) throw new RangeError('Invalid loss')
  let now = 0, sent = 0, seed = options.seed ?? 42
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  const queue = new Map<number, (() => void)[]>()
  function port() {
    let ordered = 0
    function send(fast: boolean, deliver: () => void) {
      if (fast && ++sent === options.dropFast) return
      let at = Math.ceil(now / 8) * 8
      while (random() < (options.loss ?? 0)) {
        if (fast) return
        at += 90
      }
      at += Math.max(1, Math.round(options.rtt / 2 + (random() * 2 - 1) * (options.jitter ?? 0)))
      if (options.batch) at = Math.ceil(at / options.batch) * options.batch
      if (!fast) ordered = at = Math.max(at, ordered)
      if (!queue.has(at)) queue.set(at, [])
      queue.get(at)!.push(deliver)
    }
    const end = {
      get rtt() { return options.rtt },
      onFast: null as ((data: Uint8Array) => void) | null,
      onSure: null as ((value: object) => void) | null,
      sendFast(data: Uint8Array) { send(true, () => other(end).onFast?.(data)) },
      sendSure(value: object) { send(false, () => other(end).onSure?.(value)) },
    }
    return end
  }
  const ports = [port(), port()]
  function other(end: typeof ports[number]) { return end === ports[0] ? ports[1] : ports[0] }
  return {
    ports,
    advance() {
      queue.get(++now)?.forEach(deliver => deliver())
      queue.delete(now)
      return now
    },
  }
}
