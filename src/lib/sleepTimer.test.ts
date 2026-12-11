import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSleepTimer } from './sleepTimer'

describe('sleepTimer', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-09T22:00:00Z'))
    if (typeof window === 'undefined') (globalThis as unknown as { window: typeof globalThis }).window = globalThis
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('starts off and pauses at chapter end only when set to chapter', () => {
    const expired = vi.fn(), changed = vi.fn()
    const s = createSleepTimer(expired, changed)
    expect(s.status()).toEqual({ active: false, choice: 'off' })
    expect(s.atChapterEnd()).toBe(false)

    s.set('chapter')
    expect(s.status()).toEqual({ active: true, choice: 'chapter' })
    expect(s.atChapterEnd()).toBe(true)
    expect(s.status()).toEqual({ active: false, choice: 'off' })
    expect(expired).not.toHaveBeenCalled()
  })

  it('counts down and expires after the chosen minutes', () => {
    const expired = vi.fn(), changed = vi.fn()
    const s = createSleepTimer(expired, changed)
    s.set(15)
    expect(s.status()).toEqual({ active: true, choice: 15, remainingMin: 15 })

    vi.advanceTimersByTime(5 * 60_000)
    expect(s.status().remainingMin).toBe(10)
    expect(expired).not.toHaveBeenCalled()

    vi.advanceTimersByTime(10 * 60_000)
    expect(expired).toHaveBeenCalledTimes(1)
    expect(s.status()).toEqual({ active: false, choice: 'off' })
  })

  it('cancels cleanly on clear or switching to off', () => {
    const expired = vi.fn(), changed = vi.fn()
    const s = createSleepTimer(expired, changed)
    s.set(30)
    s.clear()
    vi.advanceTimersByTime(40 * 60_000)
    expect(expired).not.toHaveBeenCalled()
    expect(s.status()).toEqual({ active: false, choice: 'off' })
  })
})
