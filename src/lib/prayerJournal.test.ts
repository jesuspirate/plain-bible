import { describe, expect, it } from 'vitest'
import { byMonth, cleanJournal, finds, longDuration, sameJournal, setAsideAfter, topicsOf, topicsOfPrayer } from './prayerJournal'

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime()

describe('prayer journal', () => {
  it('keeps only what is set', () => {
    expect(cleanJournal(undefined)).toEqual({})
    expect(cleanJournal({ fav: false, name: '  ', topic: 3, answered: 'x' })).toEqual({})
    expect(cleanJournal({ fav: true, name: ' For the children ', topic: 'Family', answered: 5, other: 1 })).toEqual({ fav: true, name: 'For the children', topic: 'Family', topics: ['Family'], answered: 5 })
    expect(cleanJournal({ name: 'x'.repeat(200) }).name).toHaveLength(80)
    expect(sameJournal({ fav: false }, {})).toBe(true)
    expect(sameJournal({ fav: true }, {})).toBe(false)
  })
  it('lists this month by day and folds earlier months', () => {
    const list = [at(2026, 11, 10, 11), at(2026, 11, 10, 3), at(2026, 11, 9), at(2026, 10, 29), at(2026, 10, 3), at(2025, 12, 25)].map(at => ({ at }))
    const { days, months } = byMonth(list, at(2026, 11, 10, 12))
    expect(days.map(d => [d.day, d.list.length])).toEqual([['2026-11-10', 2], ['2026-11-09', 1]])
    expect(months.map(m => [m.month, m.list.length])).toEqual([['2026-10', 2], ['2025-12', 1]])
    expect(byMonth([], at(2026, 11, 10))).toEqual({ days: [], months: [] })
  })
  it('finds by verse, date or name, whatever the accents', () => {
    const shown = ['Éphésiens 6:18', 'samedi 7 novembre 2026', 'Pour les enfants']
    expect(finds('eph 6', shown)).toBe(true)
    expect(finds('Éphésiens 6:18', shown)).toBe(true)
    expect(finds('7 nov', shown)).toBe(true)
    expect(finds('enfants', shown)).toBe(true)
    expect(finds('psaume', shown)).toBe(false)
    expect(finds('hesiens', shown)).toBe(false)
    expect(finds('', shown)).toBe(true)
  })
  it('says how long a group lasts', () => {
    expect(longDuration(20_000)).toBe('1 min')
    expect(longDuration(54 * 60_000)).toBe('54 min')
    expect(longDuration(89 * 60_000)).toBe('1 h 29')
  })
  it('keeps several topics, and reads the one an older app kept', () => {
    expect(cleanJournal({ topics: [' Family ', 'Thanks', 'Family', '', 4] })).toEqual({ topic: 'Family', topics: ['Family', 'Thanks'] })
    // Taking every topic off wins over the one an older app kept.
    expect(cleanJournal({ ...cleanJournal({ topic: 'Family' }), topics: [] })).toEqual({})
    expect(cleanJournal({ topics: Array.from({ length: 20 }, (_, i) => `T${i}`) }).topics).toHaveLength(12)
    expect(topicsOfPrayer({ topic: 'Healing' })).toEqual(['Healing'])
    expect(topicsOfPrayer({})).toEqual([])
    expect(sameJournal({ topic: 'Family' }, { topics: ['Family'] })).toBe(true)
  })
  it('offers its topics, then yours in the order you made them', () => {
    expect(topicsOf([])).toEqual(['Thanks', 'Family', 'Healing', 'Guidance', 'Church'])
    expect(topicsOf([{ topic: 'Work' }, {}, { topic: 'Family' }, { topic: 'Neighbors' }, { topic: 'Work' }]).slice(5)).toEqual(['Work', 'Neighbors'])
    expect(topicsOf([{ topics: ['Family', 'Work', 'Lent'] }, { topic: 'Work' }]).slice(5)).toEqual(['Work', 'Lent'])
  })
  it('stops offering an offered topic once you rename it', () => {
    // Thanks renamed to Thanksgiving: Thanks is set aside and doesn't come back.
    const aside = setAsideAfter([], 'Thanks', 'Thanksgiving')
    expect(aside).toEqual(['Thanks'])
    expect(topicsOf([{ topics: ['Thanksgiving', 'Family'] }], aside)).toEqual(['Family', 'Healing', 'Guidance', 'Church', 'Thanksgiving'])
    // A prayer that still has it (from another device) keeps it showing.
    expect(topicsOf([{ topics: ['Thanks'] }], aside)).toContain('Thanks')
    // Renaming one of yours to an offered name brings that one back.
    expect(setAsideAfter(aside, 'Thanksgiving', 'Thanks')).toEqual([])
    // Your own topics are never set aside; nothing is listed twice.
    expect(setAsideAfter([], 'Work', 'Jobs')).toEqual([])
    expect(setAsideAfter(aside, 'Thanks', 'Gratitude')).toEqual(['Thanks'])
  })
})
