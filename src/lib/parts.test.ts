import { describe, expect, it, vi } from 'vitest'
import { allSpots, keepSpot, playParts, spotOf } from './parts'

const store: Record<string, string> = {}
vi.stubGlobal('localStorage', { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v } })

// A stand-in for the audio player: enough to follow where it is and what it plays.
function fakeAudio() {
  const el: any = {
    src: '', currentTime: 0, duration: NaN, paused: true, ended: false, readyState: 0,
    play() { el.paused = false; el.onplay?.(); return Promise.resolve() },
    pause() { el.paused = true; el.onpause?.() },
  }
  return el as HTMLAudioElement & { paused: boolean }
}

describe('playParts', () => {
  it('plays the parts in turn, with time counted across the whole prayer', () => {
    const el = fakeAudio(), times: number[] = []
    let ended = false
    playParts(el, ['a', 'b'], [3000, 2000], { time: ms => times.push(ms), playing: () => {}, end: () => { ended = true }, fail: () => {} })
    expect(el.src).toBe('a')
    el.currentTime = 1; el.ontimeupdate!(new Event('timeupdate'))
    el.onended!(new Event('ended'))
    expect(el.src).toBe('b')
    el.currentTime = 1; el.ontimeupdate!(new Event('timeupdate'))
    expect(times).toEqual([1000, 4000])
    el.onended!(new Event('ended'))
    expect(ended).toBe(true)
  })

  it('jumps into another part, and keeps a pause a pause', () => {
    const el = fakeAudio()
    let playing = true
    const p = playParts(el, ['a', 'b'], [3000, 2000], { time: () => {}, playing: on => { playing = on }, end: () => {}, fail: () => {} })
    p.pause()
    expect(playing).toBe(false)
    p.seek(4500)
    expect(el.src).toBe('b')
    expect(el.currentTime).toBe(1.5)
    expect(el.paused).toBe(true)
    p.seek(500)
    expect(el.src).toBe('a')
    expect(el.currentTime).toBe(.5)
    p.resume()
    expect(playing).toBe(true)
  })

  it('waits, paused, when the browser won’t let it sound yet, and the next tap carries on', async () => {
    const el = fakeAudio()
    el.play = () => Promise.reject(new DOMException('no tap', 'NotAllowedError'))
    let playing: boolean | undefined, failed = false
    const p = playParts(el, ['a'], [3000], { time: () => {}, playing: on => { playing = on }, end: () => {}, fail: () => { failed = true } })
    await Promise.resolve(); await Promise.resolve()
    expect(playing).toBe(false)
    expect(failed).toBe(false)
    el.play = () => { el.paused = false; el.onplay?.(new Event('play')); return Promise.resolve() }
    p.resume()
    expect(playing).toBe(true)
  })

  it('still gives up on audio that can’t be played', async () => {
    const el = fakeAudio()
    el.play = () => Promise.reject(new DOMException('bad file', 'NotSupportedError'))
    let failed = false
    playParts(el, ['a'], [3000], { time: () => {}, playing: () => {}, end: () => {}, fail: () => { failed = true } })
    await Promise.resolve(); await Promise.resolve()
    expect(failed).toBe(true)
  })

  it('says nothing more once stopped', () => {
    const el = fakeAudio()
    let calls = 0
    const p = playParts(el, ['a'], [1000], { time: () => {}, playing: () => { calls++ }, end: () => {}, fail: () => {} })
    calls = 0
    p.stop()
    expect(calls).toBe(0)
    expect(el.onpause).toBe(null)
  })

  it('keeps where a prayer was paused, carries on from there, and forgets it at the end', () => {
    const el = fakeAudio()
    const p = playParts(el, ['a', 'b'], [3000, 2000], { time: () => {}, playing: () => {}, end: () => {}, fail: () => {} }, { spot: 'p:x' })
    el.currentTime = 1.5; el.onended!(new Event('ended')); el.currentTime = 1; el.ontimeupdate!(new Event('timeupdate'))
    p.pause()
    expect(spotOf('p:x')).toBe(4000)
    p.stop()
    // The app comes back: it starts again in the second part, a second in.
    const again = fakeAudio()
    playParts(again, ['a', 'b'], [3000, 2000], { time: () => {}, playing: () => {}, end: () => {}, fail: () => {} }, { spot: 'p:x', from: spotOf('p:x') })
    expect(again.src).toBe('b')
    expect(again.currentTime).toBe(1)
    expect(again.paused).toBe(false)
    again.onended!(new Event('ended'))
    expect(spotOf('p:x')).toBeUndefined()
  })

  it('keeps only the latest spots', () => {
    for (let i = 0; i < 45; i++) keepSpot(`p:${i}`, 5000)
    expect(Object.keys(allSpots()).length).toBe(40)
    keepSpot('p:44')
    expect(spotOf('p:44')).toBeUndefined()
  })
})

describe('playParts after the lock screen', () => {
  it('counts on when the player plays on but its clock stands still', () => {
    vi.useFakeTimers()
    try {
      const el = fakeAudio(), times: number[] = []
      ;(el as any).duration = 60
      const p = playParts(el, ['a'], [60000], { time: ms => times.push(ms), playing: () => {}, end: () => {}, fail: () => {} })
      el.currentTime = 10; el.ontimeupdate!(new Event('timeupdate'))
      expect(p.at()).toBe(10000)
      // The phone unlocks: still playing, the clock stuck at 10 s.
      vi.advanceTimersByTime(3000)
      expect(p.at()).toBeGreaterThanOrEqual(12500)
      expect(times[times.length - 1]).toBeGreaterThanOrEqual(12500)
      // Never past the end of the part.
      vi.advanceTimersByTime(120000)
      expect(p.at()).toBe(60000)
      // The clock moves again: it is believed at once.
      el.currentTime = 30; el.ontimeupdate!(new Event('timeupdate'))
      expect(p.at()).toBe(30000)
      p.stop()
    } finally { vi.useRealTimers() }
  })

  it('stands still while paused', () => {
    vi.useFakeTimers()
    try {
      const el = fakeAudio()
      ;(el as any).duration = 60
      const p = playParts(el, ['a'], [60000], { time: () => {}, playing: () => {}, end: () => {}, fail: () => {} })
      el.currentTime = 10; el.ontimeupdate!(new Event('timeupdate'))
      p.pause()
      vi.advanceTimersByTime(5000)
      expect(p.at()).toBe(10000)
      p.stop()
    } finally { vi.useRealTimers() }
  })
})
