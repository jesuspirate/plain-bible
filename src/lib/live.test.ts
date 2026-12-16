import { describe, expect, it } from 'vitest'
import { isCode, keptText, samePassage, sermonList } from './live'

describe('live sermons', () => {
  it('turns a page’s references into the sermon, in order, each once', () => {
    const list = sermonList([
      { book: 'Rom', chapter: 8, from: 1, to: 2 }, { book: 'Rom', chapter: 8, from: 28, to: 28 },
      { book: 'Rom', chapter: 8, from: 1, to: 2 }, { book: 'Ps', chapter: 23 },
    ])
    expect(list).toEqual([{ b: 'Rom', c: 8, f: 1, t: 2 }, { b: 'Rom', c: 8, f: 28, t: 28 }, { b: 'Ps', c: 23 }])
    expect(samePassage({ b: 'Rom', c: 8, f: 28 }, { b: 'Rom', c: 8, f: 28, t: 28 })).toBe(true)
    expect(samePassage({ b: 'Rom', c: 8 }, { b: 'Rom', c: 8, f: 1 })).toBe(false)
  })
  it('keeps what was shown, one reference a line', () => {
    expect(keptText([{ b: 'Rom', c: 8 }, { b: 'John', c: 15 }, { b: 'Rom', c: 8 }], p => `${p.b} ${p.c}`)).toBe('Rom 8\nJohn 15')
  })
  it('knows a code', () => {
    expect(['4827', '1000'].every(isCode)).toBe(true)
    expect(['0123', '482', '48271', 'abcd'].some(isCode)).toBe(false)
  })
})

import { isLinkHandle } from './liveState'
describe('lasting square', () => {
  it('knows a link name from a sermon code', () => {
    expect(isLinkHandle('RCfMNopaLKQuI4nDeQ5Oh7')).toBe(true)
    expect(isLinkHandle('4827')).toBe(false)
    expect(isLinkHandle('RCfMNopaLKQuI4nDeQ5Oh7/../x')).toBe(false)
  })
})
