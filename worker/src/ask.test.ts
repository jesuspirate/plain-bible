import { describe, expect, it } from 'vitest'
import { cleanAnswer, prompt } from './ask'

describe('Ask', () => {
  it('asks only with something to ask', () => {
    expect(prompt({ kind: 'find', q: '  ' })).toBeNull()
    expect(prompt({ kind: 'explain' })).toBeNull()
    expect(prompt({ kind: 'nope' as never, q: 'x' })).toBeNull()
    expect(prompt({ kind: 'find', q: 'eagles wings', lang: 'fr' })).toContain('in French')
    expect(prompt({ kind: 'word', q: 'grace', ref: 'Ephesians 2' })).toContain('«grace» in Ephesians 2')
  })
  it('keeps only real verses', () => {
    const a = cleanAnswer({ answer: 'Isaiah 40', verses: [
      { book: 'Isa', chapter: 40, verse: 31, to: 0, why: 'wings like eagles' },
      { book: 'Nope', chapter: 1, verse: 1, to: 0, why: '' },
      { book: 'John', chapter: 0, verse: 1, to: 0, why: '' },
      { book: 'Ps', chapter: 23, verse: 1, to: 3, why: '' },
      { book: 'Ps', chapter: 23, verse: 4, to: 2, why: '' },
    ] })
    expect(a.verses.map(v => `${v.book} ${v.chapter}:${v.verse}-${v.to}`)).toEqual(['Isa 40:31-0', 'Ps 23:1-3', 'Ps 23:4-0'])
    expect(cleanAnswer(null)).toEqual({ answer: '', verses: [] })
  })
})
