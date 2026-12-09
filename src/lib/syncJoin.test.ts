import { describe, expect, it } from 'vitest'
import { joinLanguage, mergeDocs, type SyncDoc } from './sync'

// A new device's settings as the app first started there: nothing changed.
const fresh = (): SyncDoc => ({ v: 1, marks: {}, settings: { language: 'auto', version: 'KJV', theme: 'sepia', fontSize: 22 }, settingsT: {}, lang: 'en' })
// The account, from a device that kept the settings it first started with
// (French phone: LSG, Automatic) and changed only the text size.
const account = (): SyncDoc => ({ v: 1, marks: { 'John.3.16': { c: 'yellow', t: 5 } as any }, settings: { language: 'auto', version: 'LSG', theme: 'sepia', fontSize: 28 }, settingsT: { fontSize: 100 }, lang: 'fr' })

describe('a new device signing in', () => {
  it('takes the account settings it never changed itself', () => {
    const doc = mergeDocs(fresh(), account(), true)
    expect(doc.settings).toEqual({ language: 'auto', version: 'LSG', theme: 'sepia', fontSize: 28 })
  })
  it('used to keep its own first settings (the bug)', () => {
    expect(mergeDocs(fresh(), account()).settings.version).toBe('KJV')
  })
  it('keeps a setting changed here before signing in', () => {
    const here = { ...fresh(), settings: { ...fresh().settings, theme: 'dark' }, settingsT: { theme: 200 } }
    expect(mergeDocs(here, account(), true).settings.theme).toBe('dark')
  })
  it('speaks the language the other device showed when both are on Automatic', () => {
    const doc = joinLanguage(mergeDocs(fresh(), account(), true), fresh(), account(), 777)
    expect(doc.settings.language).toBe('fr')
    expect(doc.lang).toBe('fr')
    expect((doc.settingsT as Record<string, number>).language).toBe(777)
  })
  it('leaves Automatic alone when this device already speaks it', () => {
    const local = { ...fresh(), lang: 'fr' }
    expect(joinLanguage(mergeDocs(local, account(), true), local, account()).settings.language).toBe('auto')
  })
  it('leaves a language picked here alone', () => {
    const local = { ...fresh(), settings: { ...fresh().settings, language: 'es' }, settingsT: { language: 300 } }
    expect(joinLanguage(mergeDocs(local, account(), true), local, account()).settings.language).toBe('es')
  })
  it('takes an explicit language from the account', () => {
    const acct = { ...account(), settings: { ...account().settings, language: 'fr' } }
    expect(mergeDocs(fresh(), acct, true).settings.language).toBe('fr')
  })
})

describe('devices already in the account', () => {
  it('still keep their own first settings on a tie, so they never swap back and forth', () => {
    const a = mergeDocs(fresh(), account())
    const b = mergeDocs(account(), fresh())
    expect(a.settings.version).toBe('KJV')
    expect(b.settings.version).toBe('LSG')
  })
})
