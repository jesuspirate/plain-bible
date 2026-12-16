import { describe, expect, it } from 'vitest'
import { afterShow, cleanPassage, cleanVersions, endsAt, LIVE_CODE, LONGEST_MS, newCode, QUIET_MS, SHOWN_MAX } from './live'

const room = { owner: 'u', key: 'k', started: 0, last: 0, now: null, shown: [] }

describe('live sermon rooms', () => {
  it('takes only passages', () => {
    expect(cleanPassage({ b: 'Rom', c: 8, f: 28 })).toEqual({ b: 'Rom', c: 8, f: 28, t: 28 })
    expect(cleanPassage({ b: '1Cor', c: 13, f: 4, t: 7 })).toEqual({ b: '1Cor', c: 13, f: 4, t: 7 })
    expect(cleanPassage({ b: 'Ps', c: 23 })).toEqual({ b: 'Ps', c: 23 })
    expect(cleanPassage({ b: 'Rom', c: 8, f: 28, t: 3 })).toEqual({ b: 'Rom', c: 8, f: 28, t: 28 })
    for (const bad of [null, 'Rom 8', { b: '<x>', c: 1 }, { b: 'Rom', c: 0 }, { b: 'Rom', c: 1.5 }, { b: 'Rom', c: 8, f: 999 }]) expect(cleanPassage(bad)).toBeNull()
  })
  it('remembers what was shown, once in a row, and not forever', () => {
    let r = afterShow(room, { b: 'Rom', c: 8, f: 1, t: 2 }, 5)
    r = afterShow(r, { b: 'Rom', c: 8, f: 1, t: 2 }, 6)
    r = afterShow(r, { b: 'John', c: 15, f: 5, t: 5 }, 7)
    expect(r.shown.map(p => p.b)).toEqual(['Rom', 'John'])
    expect(r.last).toBe(7)
    for (let i = 0; i < SHOWN_MAX + 10; i++) r = afterShow(r, { b: 'Ps', c: 1 + (i % 150) }, 8)
    expect(r.shown.length).toBe(SHOWN_MAX)
  })
  it('ends after 90 quiet minutes, or 8 hours in', () => {
    expect(endsAt({ started: 0, last: 1000 })).toBe(1000 + QUIET_MS)
    expect(endsAt({ started: 0, last: LONGEST_MS })).toBe(LONGEST_MS)
  })
  it('makes four-digit codes', () => {
    for (let i = 0; i < 200; i++) expect(newCode()).toMatch(LIVE_CODE)
  })
  it('keeps one or two Bibles for a screen, nothing else', () => {
    expect(cleanVersions(['BSB'])).toEqual(['BSB'])
    expect(cleanVersions(['BSB', 'SpaRV'])).toEqual(['BSB', 'SpaRV'])
    expect(cleanVersions([])).toBeNull()
    expect(cleanVersions(['a', 'b', 'c'])).toBeNull()
    expect(cleanVersions(['<script>'])).toBeNull()
    expect(cleanVersions('BSB')).toBeNull()
  })
})
