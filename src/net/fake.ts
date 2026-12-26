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
