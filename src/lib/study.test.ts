import { describe, expect, it } from 'vitest'
import { bothChanged, fromSealed, insertAt, isEmpty, matches, newPage, quote, toSealed, StudyPage } from './study'

const page = (o: Partial<StudyPage>): StudyPage => ({ id: 'abc123', title: '', text: '', c: 1, t: 1, ...o })

describe('study pages', () => {
  it('puts a verse on lines of its own, wherever the cursor is', () => {
    expect(insertAt('', 0, 'V')).toEqual({ text: 'V\n', caret: 2 })
    expect(insertAt('Hello', 5, 'V')).toEqual({ text: 'Hello\nV\n', caret: 8 })
    expect(insertAt('Hello\nworld', 6, 'V')).toEqual({ text: 'Hello\nV\nworld', caret: 8 })
    expect(insertAt('ab', 1, 'V').text).toBe('a\nV\nb')
    expect(insertAt('ab', 99, 'V').text).toBe('ab\nV\n')
  })

  it('quotes a verse with where it is from', () => {
    expect(quote(' For God so loved the world. ', 'John 3:16')).toBe('For God so loved the world. (John 3:16)')
  })

  it('finds pages by every word typed, without minding accents or case', () => {
    const p = { title: 'Né de nouveau', text: 'Nicodème vint de nuit' }
    expect(matches(p, 'nicodeme NUIT')).toBe(true)
    expect(matches(p, 'ne nouveau')).toBe(true)
    expect(matches(p, 'nicodeme jour')).toBe(false)
    expect(matches(p, '  ')).toBe(true)
  })

  it('knows an empty page', () => {
    expect(isEmpty({ title: ' ', text: '\n' })).toBe(true)
    expect(isEmpty({ title: '', text: 'x' })).toBe(false)
    expect(isEmpty(newPage('John.3'))).toBe(true)
    expect(newPage('John.3').at).toBe('John.3')
  })

  it('keeps both versions when a page changed on two devices', () => {
    const mine = page({ text: 'mine', t: 100, st: 50 })
    const theirs = page({ text: 'theirs', t: 120 })
    const both = bothChanged(mine, theirs, 130)
    expect(both.text).toBe('theirs')
    expect(both.earlier).toEqual({ title: '', text: 'mine', t: 100 })
    expect(both.t).toBe(130)
    expect(both.st).toBe(50)
    // The newer one in front, whichever side it came from.
    expect(bothChanged(page({ text: 'mine', t: 200 }), theirs, 130).text).toBe('mine')
    // Nothing to keep when both say the same.
    expect(bothChanged(page({ text: 'same', t: 100 }), page({ text: 'same', t: 120 }), 130).earlier).toBeUndefined()
    // Always newer than what the account holds, so it can be sent.
    expect(bothChanged(mine, page({ text: 'x', t: 999 }), 130).t).toBe(1000)
  })

  it('reads back only what a page should hold', () => {
    const p = page({ title: 'T', text: 'body', c: 5, t: 9, at: 'John.3', st: 7 })
    const sealed = JSON.parse(JSON.stringify(toSealed(p)))
    expect(sealed.st).toBeUndefined()
    expect(fromSealed('abc123', sealed)).toEqual({ id: 'abc123', title: 'T', text: 'body', c: 5, t: 9, at: 'John.3' })
    expect(fromSealed('x', null)).toBeUndefined()
    expect(fromSealed('x', { text: 'no time' })).toBeUndefined()
    expect(fromSealed('x', { t: 3, title: 7, text: ['a'], at: '../x' })).toEqual({ id: 'x', title: '', text: '', c: 3, t: 3 })
  })
})
