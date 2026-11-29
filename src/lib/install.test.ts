import { describe, expect, it } from 'vitest'
import { homeScreenGap } from './install'

describe('Home Screen card comes back', () => {
  it('waits longer each time, then once a month, and never stops for good', () => {
    const days = [0, 1, 2, 3, 4, 5, 9].map(n => homeScreenGap(n) / 864e5)
    expect(days).toEqual([0, 2, 4, 7, 14, 30, 30])
  })
})
