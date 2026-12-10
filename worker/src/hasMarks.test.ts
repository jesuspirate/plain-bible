import { describe, expect, it } from 'vitest'
import { hasMarks } from './hasMarks'

describe('hasMarks', () => {
  it('sees an empty account as empty', () => {
    expect(hasMarks(undefined)).toBe(false)
    expect(hasMarks(JSON.stringify({ v: 1, marks: {}, settings: { theme: 'sepia' } }))).toBe(false)
    // A removal record only (no color, bookmark or note).
    expect(hasMarks(JSON.stringify({ marks: { 'John.3.16': { t: 5 } } }))).toBe(false)
  })
  it('sees highlights, bookmarks and notes', () => {
    expect(hasMarks(JSON.stringify({ marks: { 'John.3.16': { c: '#fff193', t: 1 } } }))).toBe(true)
    expect(hasMarks(JSON.stringify({ marks: { 'John.3.16': { b: 1, t: 1 } } }))).toBe(true)
    expect(hasMarks(JSON.stringify({ marks: { 'John.3.16': { ns: { a: { text: 'x' } }, t: 1 } } }))).toBe(true)
  })
  it('keeps the address when the document cannot be read', () => {
    expect(hasMarks('{not json')).toBe(true)
  })
})
