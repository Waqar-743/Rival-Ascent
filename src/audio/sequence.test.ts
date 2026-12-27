import test from 'node:test'
import assert from 'node:assert/strict'
import { sequence } from './sequence'

// Inspect scheduled intervals on an audio clock, independently of a sound card.
function schedule(theme: 'fight' | 'final', lite: boolean) {
  let panners = 0
  const edges: [number, number][] = []
  const node = () => ({
    connect() { return this },
    gain: { setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {} },
    playbackRate: {}, pan: {},
    start(at: number) { edges.push([at, 1]) },
    stop(at: number) { edges.push([at, -1]) },
  })
  const ctx = {
    currentTime: 0, createGain: node, createBufferSource: node,
    createStereoPanner() { panners++; return node() },
  }
  const track = sequence(ctx as unknown as BaseAudioContext, {} as AudioBuffer, {} as AudioNode, theme, lite)
  for (let i = 0; i < 2400; i++) {
    ctx.currentTime = i / 30
    track.update(1)
  }
  let peak = 0, now = 0
  for (const [, change] of edges.sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    now += change
    peak = Math.max(peak, now)
  }
  return { peak, panners, sources: edges.length / 2, section: track.section.split(' +')[0] }
}

test('lite fight music keeps the tempo with fewer concurrent sources and no stereo panners', () => {
  for (const theme of ['fight', 'final'] as const) {
    const full = schedule(theme, false), lite = schedule(theme, true)
    console.log({ theme, full, lite })
    assert.equal(lite.section, full.section)
    assert.ok(lite.sources > 500 && lite.sources < full.sources)
    assert.ok(lite.peak <= 10 && lite.peak < full.peak)
    assert.equal(lite.panners, 0)
  }
})
