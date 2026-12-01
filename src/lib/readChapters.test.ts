import { describe, expect, it } from 'vitest'
import { cleanRead, mergeRead, readIn, readKey } from './readChapters'
import { docKey, mergeDocs, type SyncDoc } from './sync'

describe('chapters read', () => {
  it('keeps only whole chapters, once each, in order', () => {
    expect(cleanRead({ John: [3, 1, 3, 0, 2.5, 'x'], Mark: [], '': [1] })).toEqual({ John: [1, 3] })
    expect(cleanRead(null)).toEqual({})
    expect(cleanRead([1])).toEqual({})
  })
  it('joins two devices: a chapter read anywhere is read', () => {
    expect(mergeRead({ John: [1, 2] }, { John: [2, 9], Acts: [1] })).toEqual({ John: [1, 2, 9], Acts: [1] })
  })
  it('counts within the book', () => {
    expect(readIn({ John: [1, 2, 9] }, 'John', 21)).toBe(3)
    expect(readIn({ John: [1, 2, 9] }, 'Mark', 16)).toBe(0)
  })
  it('syncs with the account, without changing documents that have none', () => {
    const base: SyncDoc = { v: 1, marks: {}, settings: {}, settingsT: {}, days: {} }
    expect(docKey(base)).toBe(docKey({ ...base, read: {} }))
    const merged = mergeDocs({ ...base, read: { John: [1] } }, { ...base, read: { John: [2] } })
    expect(merged.read).toEqual({ John: [1, 2] })
    expect(docKey(merged)).toContain(readKey({ John: [1, 2] }))
    expect('read' in mergeDocs(base, base)).toBe(false)
  })
})
