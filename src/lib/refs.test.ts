import { describe, expect, it } from 'vitest'
import { parseRef, refChoices, spoken } from './refs'

describe('spoken references', () => {
  it.each([
    ['Exodus chapter 3 verse three', { book: 'Exod', chapter: 3, verse: 3 }],
    ['Exodus chapter 3 verse three.', { book: 'Exod', chapter: 3, verse: 3 }],
    ['Genesis chapter 4', { book: 'Gen', chapter: 4 }],
    ['John three sixteen', { book: 'John', chapter: 3, verse: 16 }], ['Psaume vingt et un', { book: 'Ps', chapter: 21 }], ['Psalm twenty three', { book: 'Ps', chapter: 23 }], ['Psaume soixante-douze', { book: 'Ps', chapter: 72 }],
    ['John chapter three verse sixteen', { book: 'John', chapter: 3, verse: 16 }],
    ['Psalm one hundred nineteen verse one hundred five', { book: 'Ps', chapter: 119, verse: 105 }],
    ['first Corinthians chapter thirteen verses four to seven', { book: '1Cor', chapter: 13, verse: 4, verseEnd: 7 }],
    ['Exode chapitre trois verset deux à cinq', { book: 'Exod', chapter: 3, verse: 2, verseEnd: 5 }],
    ['Genèse chapitre quatre', { book: 'Gen', chapter: 4 }],
    ['Psaume quatre-vingt-onze', { book: 'Ps', chapter: 91 }],
    ['Psaume cent dix-neuf verset cent cinq', { book: 'Ps', chapter: 119, verse: 105 }],
    ['premier Jean chapitre un', { book: '1John', chapter: 1 }],
    ['the book of Ruth chapter 1', { book: 'Ruth', chapter: 1 }],
    ['John 3:16', { book: 'John', chapter: 3, verse: 16 }],
  ])('%s', (q, want) => expect(parseRef(q)).toEqual(want))

  it('leaves ordinary words alone', () => {
    expect(parseRef('love one another')).toBeUndefined()
    expect(spoken('aucune arme')).toBe('aucune arme')
  })
})

describe('chapter and verses typed with any mark between', () => {
  const want = { book: 'Deut', chapter: 18, verse: 15, verseEnd: 22 }
  it.each(['deut 18-15-22', 'deut 18 15 22', 'deut 18 15-22', 'deut 18:15 22', 'deut 18:15-22', 'deut 18.15.22', 'deut 18,15-22',
    'deut 18–15–22', 'Deut 18—15—22', 'deut-18-15-22', 'deut 18 - 15 - 22', 'deut 18:15—22', 'Deuteronomy 18 15 to 22', 'Deutéronome 18-15-22',
  ])('%s', q => expect(parseRef(q)).toEqual(want))
  it.each([
    ['1cor 2-12', { book: '1Cor', chapter: 2, verse: 12 }],
    ['1 cor 13-4-7', { book: '1Cor', chapter: 13, verse: 4, verseEnd: 7 }],
    ['Jean 3,16', { book: 'John', chapter: 3, verse: 16 }],
    ['John three sixteen to eighteen', { book: 'John', chapter: 3, verse: 16, verseEnd: 18 }],
    ['deut 18-15-', { book: 'Deut', chapter: 18, verse: 15 }],
    ['deut 18-15-2', { book: 'Deut', chapter: 18, verse: 15 }],
    ['deut 18:15-2', { book: 'Deut', chapter: 18, verse: 15 }],
  ])('%s', (q, ref) => expect(parseRef(q)).toEqual(ref))
})

describe('a short name that fits several books', () => {
  // Philemon has one chapter, Philippians four.
  const has = (b: string, ch: number) => (({ Phil: 4, Phlm: 1, John: 21, Job: 42, Joel: 3, Jonah: 4, Josh: 24 } as Record<string, number>)[b] ?? 0) >= ch
  it('means the book that has that chapter', () => {
    expect(parseRef('Phi 4:7', has)).toEqual({ book: 'Phil', chapter: 4, verse: 7 })
    expect(parseRef('Phi 1:7', has)).toBeUndefined()
  })
  it('stays unsure without the Bible', () => expect(parseRef('Phi 4:7')).toBeUndefined())
  it('offers each book that fits', () => {
    expect(refChoices('Phi 1:7', has).map(r => r.book)).toEqual(['Phil', 'Phlm'])
    expect(refChoices('Phi 4:7', has).map(r => r.book)).toEqual(['Phil'])
  })
})
