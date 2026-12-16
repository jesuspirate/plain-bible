import { describe, expect, it } from 'vitest'
import { entryFor, restartLines } from './restarts'

describe('why the app started over', () => {
  const now = 1_800_000_000_000
  it('takes the reason the app gave just before reloading', () => {
    const e = entryFor(now, 'reload', { t: now - 900, why: 'update, quiet moment on the reader', at: 'read/KJV/John/3', vis: 'visible' }, null)
    expect(e.why).toBe('update, quiet moment on the reader')
    expect(e.at).toBe('read/KJV/John/3')
  })
  it('a reload nobody announced was not the app’s doing', () => {
    const e = entryFor(now, 'reload', null, { t: now - 4000, at: 'Prayer over read/KJV/John/3', hid: now - 30 })
    expect(e.why).toBe('reloaded, not by the app')
    expect(e.at).toBe('Prayer over read/KJV/John/3')
    expect(e.seen).toBe(now - 4000)
    expect(e.vis).toBe('visible')
    const away = entryFor(now, 'reload', null, { t: now - 400_000, at: 'read', hid: now - 300_000 })
    expect(away.vis).toBe('hidden')
    expect(away.seen).toBe(now - 300_000)
  })
  it('an old reason doesn’t explain a later reload', () => {
    expect(entryFor(now, 'reload', { t: now - 3_600_000, why: 'signed out' }, null).why).toBe('reloaded, not by the app')
  })
  it('an opening is an opening', () => {
    expect(entryFor(now, 'navigate', null, null).why).toBe('opened')
  })
  it('lists newest first and leaves plain openings out', () => {
    const lines = restartLines([
      { t: now, why: 'opened' },
      { t: now + 1000, why: 'update, while out of sight', at: 'read', vis: 'hidden' },
      { t: now + 2000, why: 'reloaded, not by the app', at: 'Prayer over read', seen: now - 58_000, vis: 'visible' },
    ])
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('reloaded, not by the app (Prayer over read), on screen 60 s before')
    expect(lines[1]).toContain('update, while out of sight (read), out of sight')
  })
})
