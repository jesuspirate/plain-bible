import { describe, expect, it } from 'vitest'
import { APP_VERSION, byVersion, versionName } from './versions'

describe('app versions', () => {
  it('takes only a version as the app says it', () => {
    expect(APP_VERSION.test('2026-12-02T18:04-abc1234')).toBe(true)
    expect(APP_VERSION.test('2026-12-02T18:04')).toBe(true)
    expect(APP_VERSION.test('2026-12-02 · abc1234')).toBe(false)
    expect(APP_VERSION.test('<script>')).toBe(false)
  })
  it('names a version by its day, time and commit', () => {
    expect(versionName('2026-12-02T18:04-abc1234')).toBe('Dec 2, 18:04 · abc1234')
    expect(versionName('2026-12-02T18:04')).toBe('Dec 2, 18:04')
  })
  it('puts the newest first and the oldest together', () => {
    const m = new Map([['2026-11-20T10:00-aaaaaaa', 1], ['2026-12-02T18:04-ccccccc', 6], ['2026-12-01T09:00-bbbbbbb', 3], ['2026-11-01T10:00-0000000', 2]])
    const r = byVersion(m, 2)
    expect(r.newest).toBe('2026-12-02T18:04-ccccccc')
    expect(r.total).toBe(12)
    expect(r.rows).toEqual([
      { label: 'Dec 2, 18:04 · ccccccc (newest)', n: 6, newest: true },
      { label: 'Dec 1, 09:00 · bbbbbbb', n: 3 },
      { label: 'Older', n: 3 },
    ])
  })
})
