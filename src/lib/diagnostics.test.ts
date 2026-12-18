import { describe, expect, it } from 'vitest'
import { tapCounter, TAPS, GAP } from './diagnostics'

describe('tapCounter', () => {
  it('fires on the seventh tap in a row', () => {
    const tap = tapCounter()
    const hits = Array.from({ length: TAPS }, (_, i) => tap(i * 200))
    expect(hits).toEqual([...Array(TAPS - 1).fill(false), true])
  })
  it('starts counting again after a pause', () => {
    const tap = tapCounter()
    for (let i = 0; i < TAPS - 1; i++) tap(i * 200)
    expect(tap((TAPS - 2) * 200 + GAP + 1)).toBe(false)
  })
  it('needs a whole new run to fire again', () => {
    const tap = tapCounter()
    for (let i = 0; i < TAPS; i++) tap(i * 100)
    expect(tap(TAPS * 100)).toBe(false)
  })
})
