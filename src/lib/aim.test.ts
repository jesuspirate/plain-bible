import { describe, expect, it } from 'vitest'
import { heading } from './aim'

// A list open to the left of the pointer.
const list = { left: 100, right: 400, top: 200, bottom: 500 }

describe('heading', () => {
  it('knows a slanted path to the list, down or up', () => {
    expect(heading({ x: 600, y: 220 }, { x: 560, y: 260 }, list)).toBe(true)
    expect(heading({ x: 600, y: 460 }, { x: 570, y: 440 }, list)).toBe(true)
  })
  it('a move down the rows is not a move to the list, even a little slanted', () => {
    expect(heading({ x: 600, y: 220 }, { x: 600, y: 260 }, list)).toBe(false)
    expect(heading({ x: 600, y: 220 }, { x: 595, y: 260 }, list)).toBe(false)
  })
  it('moving away from the list is not', () => {
    expect(heading({ x: 600, y: 220 }, { x: 640, y: 230 }, list)).toBe(false)
  })
  it('forgives a line that just misses a corner', () => {
    expect(heading({ x: 600, y: 180 }, { x: 550, y: 180 }, list)).toBe(true)
    expect(heading({ x: 600, y: 100 }, { x: 550, y: 100 }, list)).toBe(false)
  })
})
