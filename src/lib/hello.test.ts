import { describe, expect, it } from 'vitest'
import { helloQuery, isoWeek, periods, type Kept } from './hello'

describe('hello', () => {
  it('names ISO weeks', () => {
    expect(isoWeek(new Date('2026-11-04T12:00:00Z'))).toBe('2026-W45')
    expect(isoWeek(new Date('2027-01-01T12:00:00Z'))).toBe('2026-W53')
    expect(isoWeek(new Date('2026-01-01T12:00:00Z'))).toBe('2026-W01')
  })
  it('says hello once a day, with only yes/no answers', () => {
    const now = periods(new Date('2026-11-04T09:00:00Z'))
    const q = (last: Kept | null, home = false, lang?: string) => helloQuery(last, now, home, lang)?.q ?? null
    const was = (d: string): Kept => ({ ...periods(new Date(d)), first: '2026-11-01' })
    expect(q(null)).toBe('new=1&week=1&month=1&lang=en&start=1')
    expect(q({ ...now, first: now.day }, true)).toBeNull()
    expect(q(was('2026-11-03T09:00:00Z'), true, 'fr')).toBe('home=1&lang=fr')
    expect(q(was('2026-11-01T09:00:00Z'))).toBe('week=1&lang=en')
    expect(q({ ...periods(new Date('2026-10-31T09:00:00Z')), first: '2026-10-31' })).toBe('week=1&month=1&lang=en')
  })
  it('says which version of the app it opens', () => {
    const now = periods(new Date('2026-11-04T09:00:00Z'))
    const r = helloQuery({ ...periods(new Date('2026-11-03T09:00:00Z')), first: '2026-11-01' }, now, false, 'en', { app: '2026-11-02T18:04-abc1234' })!
    expect(new URLSearchParams(r.q).get('av')).toBe('2026-11-02T18:04-abc1234')
  })
  it('starts counting days for a device from before, once', () => {
    const now = periods(new Date('2026-11-04T09:00:00Z'))
    const r = helloQuery(periods(new Date('2026-11-03T09:00:00Z')), now, false)!
    expect(r.q).toBe('lang=en&start=1')
    expect(r.keep.first).toBe('2026-11-04')
  })
  it('tells once that a device still opens after a week, a month, three months', () => {
    const now = periods(new Date('2026-12-05T09:00:00Z'))
    const r = helloQuery({ ...periods(new Date('2026-12-04T09:00:00Z')), first: '2026-11-04', kept: [7] }, now, false)!
    expect(r.q).toBe('lang=en&kept=30')
    expect(r.keep.kept).toEqual([7, 30])
    expect(helloQuery({ ...r.keep, day: '2026-12-04' }, now, false)!.q).toBe('lang=en')
  })
  it('adds where and when it opens, and the counts since the last hello', () => {
    const now = periods(new Date('2026-11-04T09:00:00Z'))
    const r = helloQuery({ ...periods(new Date('2026-11-03T09:00:00Z')), first: '2026-11-03' }, now, false, 'fr',
      { version: 'LSG', platform: 'mac', hour: 7, weekday: 0, tally: { pr: 2, ch: 0, bm: 1 } })!
    expect(r.q).toBe('lang=fr&bible=LSG&on=mac&h=7&wd=0&td=2026-11-03&pr=2&bm=1&dw=pr%2Cbm&dm=pr%2Cbm')
  })
  it('says what was listened to, and whether it is the first listening this week or month', () => {
    const now = periods(new Date('2026-11-24T09:00:00Z'))
    const last: Kept = { ...periods(new Date('2026-11-23T09:00:00Z')), first: '2026-11-20' }
    const heard = { m: ['along', 'listen'], s: ['tresor'], b: ['LSG'], l: ['fr'] }
    const r = helloQuery(last, now, false, 'fr', { heard })!
    expect(r.q).toBe('lang=fr&td=2026-11-23&am=along%2Clisten&as=tresor&ab=LSG&al=fr&aw=1&amo=1')
    expect(r.keep).toMatchObject({ heardWeek: '2026-W48', heardMonth: '2026-11' })
    const next = helloQuery({ ...r.keep, day: '2026-11-23' }, now, false, 'fr', { heard })!
    expect(next.q).toBe('lang=fr&td=2026-11-23&am=along%2Clisten&as=tresor&ab=LSG&al=fr')
    expect(helloQuery(last, now, false, 'fr', { heard: {} })!.q).toBe('lang=fr')
  })
  it('says a praying device counts on the prayer map, at most once in any 7 days', () => {
    const now = periods(new Date('2026-11-27T09:00:00Z'))
    const last: Kept = { ...periods(new Date('2026-11-26T09:00:00Z')), first: '2026-08-01', kept: [7, 30, 90] }
    const r = helloQuery(last, now, false, 'en', { tally: { pr: 1 }, map: true })!
    expect(r.q).toBe('lang=en&td=2026-11-26&pr=1&dw=pr&dm=pr&pw=1')
    expect(r.keep.mapDay).toBe('2026-11-27')
    // Six days later: not yet; seven: again.
    expect(helloQuery({ ...r.keep, day: '2026-12-02' }, periods(new Date('2026-12-03T09:00:00Z')), false, 'en', { tally: { pr: 1 }, map: true })!.q).toBe('week=1&month=1&lang=en&td=2026-12-02&pr=1&dw=pr&dm=pr')
    expect(helloQuery({ ...r.keep, day: '2026-12-03' }, periods(new Date('2026-12-04T09:00:00Z')), false, 'en', { tally: { pr: 1 }, map: true })!.q).toBe('week=1&month=1&lang=en&td=2026-12-03&pr=1&dw=pr&dm=pr&pw=1')
    // Unticked, or no prayer: never.
    expect(helloQuery(last, now, false, 'en', { tally: { pr: 1 }, map: false })!.q).toBe('lang=en&td=2026-11-26&pr=1&dw=pr&dm=pr')
    expect(helloQuery(last, now, false, 'en', { tally: { ch: 3 }, map: true })!.q).toBe('lang=en&td=2026-11-26&ch=3&dw=ch&dm=ch')
  })
  it('tells the day things happened, and each kind once a week and once a month', () => {
    const last: Kept = { ...periods(new Date('2026-12-01T09:00:00Z')), first: '2026-11-01', kept: [7, 30], didWeek: ['2026-W49', ['ch']], didMonth: ['2026-12', ['ch']] }
    const r = helloQuery(last, periods(new Date('2026-12-02T09:00:00Z')), false, 'en', { tally: { ch: 2, pr: 1 } })!
    expect(r.q).toBe('lang=en&td=2026-12-01&ch=2&pr=1&dw=pr&dm=pr')
    expect(r.keep.didWeek).toEqual(['2026-W49', ['ch', 'pr']])
    // A new week: each kind again for the week, not for the month.
    const later = helloQuery({ ...r.keep, ...periods(new Date('2026-12-07T09:00:00Z')) }, periods(new Date('2026-12-08T09:00:00Z')), false, 'en', { tally: { pr: 1 } })!
    expect(later.q).toBe('lang=en&td=2026-12-07&pr=1&dw=pr')
    // Nothing done: no day, and what was kept stays.
    const none = helloQuery(last, periods(new Date('2026-12-02T09:00:00Z')), false, 'en', {})!
    expect(none.q).toBe('lang=en')
    expect(none.keep.didWeek).toEqual(['2026-W49', ['ch']])
  })
  it('says how pages turn, and two pages or one on a wide screen', () => {
    const now = periods(new Date('2026-12-02T09:00:00Z'))
    const last: Kept = { ...periods(new Date('2026-12-01T09:00:00Z')), first: '2026-11-01', kept: [7, 30] }
    expect(helloQuery(last, now, false, 'en', { turn: 'slide' })!.q).toBe('lang=en&tn=slide')
    expect(helloQuery(last, now, false, 'en', { turn: 'stack', pages: 1 })!.q).toBe('lang=en&tn=stack&pg=1')
    expect(helloQuery(last, now, false, 'en', { turn: 'stack', pages: 2 })!.q).toBe('lang=en&pg=2')
  })
})

describe('choices kept on purpose', async () => {
  const { pickedChoices, helloQuery, periods } = await import('./hello')
  it('names only the choices that differ from the default', () => {
    expect(pickedChoices({})).toEqual([])
    expect(pickedChoices({ versionPill: true, discs: 'honey', fadeBars: false, overHl: 'deeper', extraButton: 'study' }, true)).toEqual(['vp', 'dh', 'ff', 'xt', 'tm'])
  })
  it('tells them in the hello, and nothing it does not know', () => {
    const q = new URLSearchParams(helloQuery(null, periods(new Date('2026-12-16T10:00:00Z')), false, 'en', { choices: ['vp', 'zz', 'tm'] })!.q)
    expect(q.get('op')).toBe('vp,tm')
    expect(new URLSearchParams(helloQuery(null, periods(new Date('2026-12-16T10:00:00Z')), false, 'en', {})!.q).has('op')).toBe(false)
  })
  it('tells which paid Bibles were looked for by name', () => {
    const now = { day: '2026-12-18', week: '2026-W51', month: '2026-12' }
    expect(helloQuery(null, now, false, 'en', { looked: ['niv', 'esv'] })!.q).toContain('lk=niv%2Cesv')
    expect(helloQuery(null, now, false, 'en', { looked: [] })!.q).not.toContain('lk=')
  })
})
