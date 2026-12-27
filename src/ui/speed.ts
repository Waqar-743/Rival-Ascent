import type { PhoneFight } from '../net/phoneFight'
import type { meter } from '../render/meter'

type Picture = typeof meter
type Network = PhoneFight['diagnostics']
const ms = (n: number) => Math.round(n) + ' ms'
const size = (m: Picture) => m.width + '×' + m.height + ' · Lite ' + m.lite + ' · Step ' + m.step
const network = (n: Network) =>
  'Game ' + Math.round(n.speed * 100) + '% · Input ' + ms(n.delayMs) +
  ' · Ping ' + ms(n.rttMs) + ' · Stalls ' + n.stalls

/** Only created while Show speed is on. The meter publishes once a second.
 * Keep the last fight reading through films, pauses and the result screen. */
export class Speed {
  private from = 0
  private next = 0
  private count = 0
  private frames = 0
  private worst = 0
  private picture = ''
  private gpu = ''
  private net?: Network
  private rates = 0
  private delays = 0
  private pings = 0
  line = ''

  resume(now: number) {
    this.from = now
    this.next = now + 1000
  }

  sample(now: number, m: Picture, n?: Network) {
    if (now < this.next || !m.width) return false
    this.next = now + 1000
    this.count++
    this.frames += m.fps
    this.picture = size(m)
    this.gpu = m.gpu
    // The five-second window can still include loading or a long pause.
    if (now - this.from >= 5000) this.worst = Math.max(this.worst, m.worstMs)
    this.line = Math.round(m.fps) + ' fps · Longest ' + ms(m.worstMs) +
      ' · Script ' + ms(m.jsMs) + ' · Draw ' + ms(m.drawMs) + ' · ' + this.picture
    if (n) {
      this.line += ' · ' + network(n)
      this.rates += n.speed
      this.delays += n.delayMs
      this.pings += n.rttMs
      this.net = n
    }
    return true
  }

  summary() {
    if (!this.count) return ''
    const lines = [
      'Average ' + (this.frames / this.count).toFixed(1) + ' fps' +
        (this.worst ? ' · Slowest frame ' + ms(this.worst) : ''),
      this.picture,
      'GPU ' + (this.gpu || 'unknown'),
    ]
    if (this.net) lines.push(network({
      speed: this.rates / this.count, delayMs: this.delays / this.count,
      rttMs: this.pings / this.count, stalls: this.net.stalls,
    }))
    return lines.join('\n')
  }
}
