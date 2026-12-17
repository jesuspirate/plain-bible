import { describe, expect, it } from 'vitest'
import { busy, cameBack, heldAway, holdUpdate, isNews, onScreen, openOver, opensToSomething, READING } from './update'

// A page with nothing open, or with one thing matching `open`.
let reading = true
const page = (open = '', active?: { matches: (s: string) => boolean; isContentEditable?: boolean }) => ({
  activeElement: (active ?? null) as unknown as Element,
  querySelector: (s: string) => (s === READING ? (reading ? {} : null) : open && s.split(', ').includes(open) ? {} : null) as Element | null,
})
const later = Date.now() + 60_000

describe('updating while out of sight', () => {
  it('goes ahead when the app was left on the word', () => {
    reading = true
    expect(openOver(page())).toBe(false)
  })
  it('waits when Circles, the prayer screen, Settings or search was left open', () => {
    reading = true
    for (const s of ['dialog[open]', '[role="dialog"]', '[aria-modal="true"]', '.sb-open']) expect(openOver(page(s))).toBe(true)
  })
  it('waits when the app was left on a list', () => {
    reading = false
    expect(openOver(page())).toBe(true)
    reading = true
  })
})

describe('updating by itself', () => {
  it('goes ahead on a quiet page', () => {
    expect(busy(later, page())).toBe(false)
  })
  it('waits while something is open, selected or reading aloud', () => {
    for (const s of ['dialog[open]', '[role="dialog"]', '.sb-open', '.selbar', '.listen', '.picked']) expect(busy(later, page(s))).toBe(true)
  })
  it('waits while typing', () => {
    expect(busy(later, page('', { matches: s => s.includes('textarea') }))).toBe(true)
    expect(busy(later, page('', { matches: () => false, isContentEditable: true }))).toBe(true)
    expect(busy(later, page('', { matches: () => false }))).toBe(false)
  })
  it('waits on any page other than the reader (a list would come back at its top)', () => {
    reading = false
    expect(busy(later, page())).toBe(true)
    reading = true
  })
  it('waits while a prayer or a sync holds it', () => {
    holdUpdate('prayer', true)
    expect(busy(later, page())).toBe(true)
    holdUpdate('prayer', false)
    expect(busy(later, page())).toBe(false)
  })
})

describe('updating while away', () => {
  const el = (tag: string, value = '', type = 'text') => ({ value, type, isContentEditable: false, textContent: '', matches: (s: string) => s.split(', ').includes(tag) })
  it('goes ahead out of sight, even on a list or with a menu open', () => {
    expect(heldAway({ activeElement: null })).toBe(false)
    expect(heldAway({ activeElement: el('button') as unknown as Element })).toBe(false)
  })
  it('waits for words typed and not sent', () => {
    expect(heldAway({ activeElement: el('textarea', 'Lord, ') as unknown as Element })).toBe(true)
    expect(heldAway({ activeElement: el('input', 'grace') as unknown as Element })).toBe(true)
    expect(heldAway({ activeElement: el('input', '') as unknown as Element })).toBe(false)
    expect(heldAway({ activeElement: el('input', 'on', 'checkbox') as unknown as Element })).toBe(false)
  })
  it('waits while a reading or a prayer plays, or a prayer is recorded', () => {
    for (const why of ['listen', 'prayer-playing', 'prayer']) {
      holdUpdate(why, true)
      expect(heldAway({ activeElement: null })).toBe(true)
      holdUpdate(why, false)
      expect(heldAway({ activeElement: null })).toBe(false)
    }
  })
})

describe('opened to something', () => {
  it('waits when opened to one verse or to pray', () => {
    expect(opensToSomething('#/read/KJV/Ps/119?v=105')).toBe(true)
    expect(opensToSomething('#/read/BSB/John/3?shared=1&v=16&e=18')).toBe(true)
    expect(opensToSomething('#/pray')).toBe(true)
    expect(opensToSomething('#/carry')).toBe(true)
  })
  it('waits when opened to a circle, an invite or any page but the reader', () => {
    expect(opensToSomething('#/circles')).toBe(true)
    expect(opensToSomething('#/circles/abc123')).toBe(true)
    expect(opensToSomething('#/join/xyz')).toBe(true)
    expect(opensToSomething('#/settings')).toBe(true)
    expect(opensToSomething('#/read/KJV/John/3?shared=1')).toBe(true)
  })
  it('switches right away on a plain opening', () => {
    expect(opensToSomething('')).toBe(false)
    expect(opensToSomething('#/read')).toBe(false)
    expect(opensToSomething('#/read/KJV/Ps/119')).toBe(false)
    expect(opensToSomething('#/')).toBe(false)
  })
})

describe('on screen', () => {
  const now = Date.now()
  it('believes the page when it says it is visible', () => {
    expect(onScreen('visible', false, 0, now)).toBe(true)
    expect(onScreen('hidden', false, now, now)).toBe(false)
  })
  it('in the Mac app, a click a moment ago says it is on screen even if the page says hidden', () => {
    expect(onScreen('hidden', true, now - 10_000, now)).toBe(true)
    expect(onScreen('hidden', true, now - 10 * 60_000, now)).toBe(false)
  })
})

describe('one update, one switch', () => {
  it('a version that started up is no news when the site has this very version', () => {
    // Safari telling the new page, late, that its own version started up.
    expect(isNews('2026-12-15 · 7886253', '2026-12-15 · 7886253')).toBe(false)
  })
  it('is news when the site has another version, or the site could not be asked', () => {
    expect(isNews('2026-12-15 · 7886253', '2026-12-15 · 376ee27')).toBe(true)
    expect(isNews(null, '2026-12-15 · 376ee27')).toBe(true)
  })
  it('a page that came back on the version it was switching away from finishes the switch', () => {
    expect(cameBack('2026-12-15 · 376ee27', '2026-12-15 · 376ee27')).toBe(true)
  })
  it('a page that arrived on the new version, or opened plainly, has nothing to finish', () => {
    expect(cameBack('2026-12-15 · 376ee27', '2026-12-15 · 7886253')).toBe(false)
    expect(cameBack(null, '2026-12-15 · 7886253')).toBe(false)
  })
})

describe('the open book', () => {
  it('finds the chapter on a big screen too (inside the open book)', () => {
    expect(READING).toContain('.reader > .spread-box > article.chapter')
    expect(READING).toContain('.reader > article.chapter')
  })
})
