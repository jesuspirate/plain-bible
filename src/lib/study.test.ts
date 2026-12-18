import { describe, expect, it } from 'vitest'
import { addVerses, folders, folderMark, recent, inGroup, joinable, joinPages, missingFrom, relatedPages, bothChanged, carryNotes, deleted, fromSealed, insertAt, isEmpty, matches, newPage, newWords, pageFor, passageKey, passageTitle, quote, toSealed, StudyPage } from './study'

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
    expect(quote(' For God so loved the world. ', 'John 3:16')).toBe('“For God so loved the world.” (John 3:16)')
    expect(quote('Car Dieu a tant aimé le monde', 'Jean 3:16', 'fr')).toBe('«\u00a0Car Dieu a tant aimé le monde\u00a0» (Jean 3:16)')
  })

  it('finds pages by every word typed, without minding accents or case', () => {
    const p = { title: 'Né de nouveau', text: 'Nicodème vint de nuit' }
    expect(matches(p, 'nicodeme NUIT')).toBe(true)
    expect(matches(p, 'ne nouveau')).toBe(true)
    expect(matches(p, 'nicodeme jour')).toBe(false)
    expect(matches(p, '  ')).toBe(true)
  })

  it('never writes back a page that was deleted while it was open', () => {
    // Deleted here: the device holds the deletion mark.
    expect(deleted(page({ st: 5 }), page({ gone: true, t: 9 }))).toBe(true)
    expect(deleted(page({}), page({ gone: true, t: 9 }))).toBe(true)
    // The deletion was sent and the mark dropped: a page that had synced and is no longer kept.
    expect(deleted(page({ st: 5 }), undefined)).toBe(true)
    // A new page not saved yet, and a page still kept, are written as usual.
    expect(deleted(page({}), undefined)).toBe(false)
    expect(deleted(page({ st: 5 }), page({ t: 5, st: 5 }))).toBe(false)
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

import { linesOf, nextMark, toggleList } from './study'
describe('simple editing', () => {
  it('finds the whole lines a selection touches', () => {
    const s = 'one\ntwo\nthree'
    expect(linesOf(s, 5, 6)).toEqual({ from: 4, to: 7 })
    expect(linesOf(s, 1, 9)).toEqual({ from: 0, to: 13 })
    expect(linesOf(s, 0, 8)).toEqual({ from: 0, to: 7 })
  })
  it('makes lines a list and back', () => {
    expect(toggleList('a\n\nb', 'bullet')).toBe('• a\n\n• b')
    expect(toggleList('• a\n• b', 'bullet')).toBe('a\nb')
    expect(toggleList('a\nb\nc', 'number')).toBe('1. a\n2. b\n3. c')
    expect(toggleList('• a\n• b', 'number')).toBe('1. a\n2. b')
    expect(toggleList('1. a\n2. b', 'number')).toBe('a\nb')
    expect(toggleList('  - a', 'bullet')).toBe('  a')
  })
  it('carries a list on to the next line', () => {
    expect(nextMark('• grace')).toEqual({ mark: '• ' })
    expect(nextMark('3. faith')).toEqual({ mark: '4. ' })
    expect(nextMark('  - x')).toEqual({ mark: '  - ' })
    expect(nextMark('• ')).toEqual({ end: true })
    expect(nextMark('plain')).toBeUndefined()
  })
})

import { pageName } from './study'
describe('page names', () => {
  it('uses the title, else the day, with the time when the day has two pages', () => {
    const a = { id: 'a', title: '', c: new Date(2026, 10, 30, 9, 5).getTime() }
    const b = { id: 'b', title: '', c: new Date(2026, 10, 30, 19, 40).getTime() }
    const c = { id: 'c', title: 'Born again', c: new Date(2026, 10, 29).getTime() }
    expect(pageName(c, [a, b, c], 'en-US')).toBe('Born again')
    expect(pageName(a, [a, c], 'en-US')).toBe('Monday, November 30')
    expect(pageName(a, [a, b, c], 'en-US')).toBe('Monday, November 30 · 9:05 AM')
    expect(pageName(a, [a, { ...b, gone: true as const }], 'en-US')).toBe('Monday, November 30')
  })
})

describe('pages started from verses', () => {
  it('knows the verses, in any order', () => {
    expect(passageKey('Gen', 37, [4, 3])).toBe('Gen.37:3,4')
    expect(passageTitle('Gen', 37, [6, 3, 4])).toBe(passageTitle('Gen', 37, [3, 4]) + ', ' + passageTitle('Gen', 37, [6]))
  })
  it('reopens the newest page for the verses, and old pages by their name', () => {
    const a = page({ id: 'a', v: 'Gen.37:3,4', t: 5 }), b = page({ id: 'b', v: 'Gen.37:3,4', t: 9 }), gone = page({ id: 'g', v: 'Gen.37:3,4', t: 20, gone: true })
    expect(pageFor([a, b, gone], 'Gen.37:3,4', 'x', 'Gen.37')?.id).toBe('b')
    expect(pageFor([a], 'Gen.37:5', 'x', 'Gen.37')).toBeUndefined()
    const legacy = page({ id: 'l', title: 'Genesis 37:3–4', at: 'Gen.37', t: 3 })
    expect(pageFor([legacy], 'Gen.37:3,4', 'Genesis 37:3–4', 'Gen.37')?.id).toBe('l')
    expect(pageFor([legacy, a], 'Gen.37:3,4', 'Genesis 37:3–4', 'Gen.37')?.id).toBe('a')
  })
  it('adds only what is new in a quick note', () => {
    expect(newWords('Bad things happen', page({ text: '« v »\n\nBad things happen\n' }))).toBe('')
    expect(newWords('Bad things happen. It seems so.', page({ text: '« v »\n\nBad things happen\nmore', nn: ['Bad things happen'] }))).toBe('. It seems so.')
    expect(newWords('Bad things', page({ text: 'I erased it', nn: ['Bad things'] }))).toBe('')
    expect(newWords('Something else', page({ text: 'old', nn: ['Bad things'] }))).toBe('Something else')
    expect(newWords('  ', page({}))).toBe('')
  })
  it('a note that grew goes on where it ended the page', () => {
    expect(carryNotes(page({ text: 'q\n\nIt seems\n', nn: ['It seems'] }), ['It seems jealousy grows.'])).toBe('q\n\nIt seems jealousy grows.\n')
    expect(carryNotes(page({ text: 'q\n\nIt seems\nmine', nn: ['It seems'] }), ['It seems jealousy grows.'])).toBe('q\n\nIt seems\nmine\n\njealousy grows.\n')
    expect(carryNotes(page({ text: 'q\n', nn: [] }), ['a', 'b'])).toBe('q\n\na\n\nb\n')
    expect(carryNotes(page({ text: 'q\n\na\n', nn: ['a'] }), ['a'])).toBe('q\n\na\n')
  })
  it('the verses travel with the page', () => {
    const p = page({ t: 4, v: 'Gen.37:3,4', nn: ['hi'] })
    expect(fromSealed('abc123', JSON.parse(JSON.stringify(toSealed(p))))).toMatchObject({ v: 'Gen.37:3,4', nn: ['hi'] })
    expect(fromSealed('abc123', { t: 4, title: '', text: '', v: 'bad key', nn: [1] })?.v).toBeUndefined()
  })

  it('opens the page that already holds the verses, and offers the pages on their chapter', () => {
    const a = page({ id: 'a', title: 'Acts 7:1–2', v: 'Acts.7:1,2', t: 1 })
    const b = page({ id: 'b', title: 'Acts 7:2–3', v: 'Acts.7:2,3', t: 2 })
    const c = page({ id: 'c', title: 'Sunday', text: 'See Acts 7:30 and John 3:16', t: 3 })
    const d = page({ id: 'd', title: 'Genesis 1:1', v: 'Gen.1:1', t: 4 })
    const all = [a, b, c, d]
    // Verses inside a page's own verses are that page's.
    expect(pageFor(all, passageKey('Acts', 7, [3]), 'Acts 7:3', 'Acts.7')?.id).toBe('b')
    expect(pageFor(all, passageKey('Acts', 7, [2]), 'Acts 7:2', 'Acts.7')?.id).toBe('b')
    expect(pageFor(all, passageKey('Acts', 7, [4]), 'Acts 7:4', 'Acts.7')).toBeUndefined()
    // The closest first; a page that only writes of the chapter counts too.
    const rel = relatedPages(all, 'Acts', 7, [4])
    expect(rel.map(r => r.page.id)).toEqual(['b', 'a', 'c'])
    expect(rel.map(r => r.near)).toEqual([true, false, false])
    expect(relatedPages([{ ...a, gone: true }, d], 'Acts', 7, [4])).toEqual([])
  })

  it('adds verses to the end of a page, which then remembers them', () => {
    const b = page({ title: 'Acts 7:2–3', v: 'Acts.7:2,3', text: '“Brothers” (Acts 7:2–3)\n\nMine.\n', nn: ['Mine.'], t: 5 })
    expect(missingFrom(b, 'Acts', 7, [3, 4])).toEqual([4])
    const out = addVerses(b, 'Acts', 7, [3, 4], '“So Abraham left” (Acts 7:4)', ['New words'], 10)
    expect(out.text).toBe('“Brothers” (Acts 7:2–3)\n\nMine.\n\n“So Abraham left” (Acts 7:4)\n\nNew words\n')
    expect(out.v).toBe('Acts.7:2,3,4')
    expect(out.title).toBe('Acts 7:2–4')
    expect(out.nn).toEqual(['Mine.', 'New words'])
    expect(out.t).toBe(10)
    // A name you gave stays; a page about another chapter keeps its verses.
    expect(addVerses({ ...b, title: 'Stephen' }, 'Acts', 7, [4], 'Q', []).title).toBe('Stephen')
    const other = addVerses(page({ title: 'Sunday', text: 'Hello' }), 'Acts', 7, [4], 'Q', [])
    expect(other.v).toBeUndefined()
    expect(other.text).toBe('Hello\n\nQ\n')
  })

  it('keeps a folder you made, even with no pages in it, and syncs it', () => {
    const a = { ...newPage(), id: 'a', c: 3, t: 3, g: 'Sermons' }
    const empty = folderMark('  Youth  ', 5), again = folderMark('Sermons', 1)
    expect(empty).toMatchObject({ g: 'Youth', k: 'folder' })
    expect(folders([a], [empty, again]).map(f => [f.name, f.pages.length])).toEqual([['Youth', 0], ['Sermons', 1]])
    expect(fromSealed('x', toSealed(empty))).toMatchObject({ g: 'Youth', k: 'folder' })
    expect(fromSealed('x', { ...toSealed(empty), g: '' })).toBeUndefined()
    expect(fromSealed('x', toSealed(a))?.k).toBeUndefined()
  })

  it('lists pages newest first, in your folders, and joins the pages of one chapter', () => {
    const a = page({ id: 'a', title: 'Acts 7:1–2', v: 'Acts.7:1,2', text: 'A\n', c: 1, t: 1 })
    const b = page({ id: 'b', title: 'Stephen', v: 'Acts.7:2,3', text: 'B\n', c: 2, t: 9 })
    const g = page({ id: 'g', title: 'Genesis 1:1', v: 'Gen.1:1', c: 3 })
    const s = page({ id: 's', title: 'Sunday', text: 'no verses', c: 4 })
    expect(recent([a, s, b, g]).map(p => p.id).join('')).toBe('sgba')
    expect(folders([s, b, a, g])).toEqual([])
    const mine = inGroup(s, ' Sermons ', 50), moved = inGroup(g, 'Sermons', 50), study = inGroup(a, 'Acts', 50)
    expect(mine.g).toBe('Sermons')
    expect(mine.t).toBe(50)
    expect(folders([study, mine, b, moved]).map(x => [x.name, x.pages.map(p => p.id).join('')])).toEqual([['Sermons', 'sg'], ['Acts', 'a']])
    expect(inGroup(mine, '').g).toBeUndefined()
    expect(fromSealed('x', toSealed(mine))?.g).toBe('Sermons')
    expect(joinable([s, b, a, g]).map(x => x.pages.length)).toEqual([2])
    const one = joinPages([b, a], 20)
    expect(one.id).toBe('a')
    expect(one.title).toBe('Acts 7:1–3')
    expect(one.v).toBe('Acts.7:1,2,3')
    expect(one.text).toBe('A\n\nStephen\nB\n')
    expect(one.t).toBe(20)
  })
})

describe('favorite pages', () => {
  it('stars and unstars a page as a change of its own, and it travels sealed', async () => {
    const { starred, toSealed, fromSealed, favsFirst, newPage } = await import('./study')
    const p = { ...newPage(undefined, 1000), title: 'Sermon' }
    const on = starred(p, true, 500)
    expect(on.f).toBe(true)
    expect(on.t).toBe(1001)
    expect(fromSealed(on.id, toSealed(on))?.f).toBe(true)
    const off = starred(on, false, 5000)
    expect('f' in off).toBe(false)
    expect(fromSealed(off.id, toSealed(off))?.f).toBeUndefined()
    expect(fromSealed('x', { ...toSealed(on), f: 'yes' })?.f).toBeUndefined()
    const a = { ...p, id: 'a' }, b = { ...on, id: 'b' }, c = { ...p, id: 'c' }
    expect(favsFirst([a, b, c]).map(x => x.id)).toEqual(['b', 'a', 'c'])
  })
})
