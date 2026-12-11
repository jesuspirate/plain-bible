// Which addresses the sync service answers (worker/src/origins.ts).
import { describe, expect, it } from 'vitest'
import { originAllowed, passkeyDomain } from '../../worker/src/origins'
import { passkeyDomain as appPasskeyDomain } from './syncUrl'

describe('originAllowed', () => {
  const live = ['https://myquietbible.com']
  const test = ['https://*.myquietbible-test.pages.dev']
  it('answers the listed address only', () => {
    expect(originAllowed(live, 'https://myquietbible.com')).toBe(true)
    expect(originAllowed(live, 'https://evil.com')).toBe(false)
    expect(originAllowed(live, 'https://pr-1.myquietbible.com')).toBe(false)
  })
  it('answers each pull request address under a *. entry', () => {
    expect(originAllowed(test, 'https://pr-12.myquietbible-test.pages.dev')).toBe(true)
    expect(originAllowed(test, 'https://a1b2c3.myquietbible-test.pages.dev')).toBe(true)
  })
  it('never answers look-alikes', () => {
    expect(originAllowed(test, 'https://myquietbible-test.pages.dev.evil.com')).toBe(false)
    expect(originAllowed(test, 'https://x.y.myquietbible-test.pages.dev')).toBe(false)
    expect(originAllowed(test, 'http://pr-1.myquietbible-test.pages.dev')).toBe(false)
    expect(originAllowed(test, 'https://evil-myquietbible-test.pages.dev')).toBe(false)
    expect(originAllowed(test, '')).toBe(false)
  })
})

describe('passkeyDomain', () => {
  it('gives the sandbox the main address passkeys', () => {
    expect(passkeyDomain('sandbox.myquietbible.com', 'myquietbible.com')).toBe('myquietbible.com')
    expect(appPasskeyDomain('sandbox.myquietbible.com')).toBe('myquietbible.com')
  })
  it('keeps every other address its own', () => {
    expect(passkeyDomain('myquietbible.com', 'myquietbible.com')).toBe('myquietbible.com')
    expect(passkeyDomain('pr-12.myquietbible-test.pages.dev', 'myquietbible.com')).toBe('pr-12.myquietbible-test.pages.dev')
    expect(passkeyDomain('evilmyquietbible.com', 'myquietbible.com')).toBe('evilmyquietbible.com')
    expect(appPasskeyDomain('myquietbible.com')).toBe('myquietbible.com')
    expect(appPasskeyDomain('evilmyquietbible.com')).toBe('evilmyquietbible.com')
    expect(appPasskeyDomain('pr-3.myquietbible-test.pages.dev')).toBe('pr-3.myquietbible-test.pages.dev')
  })
  it('the sandbox is on the sync service list', () => {
    expect(originAllowed(['https://myquietbible.com', 'https://sandbox.myquietbible.com'], 'https://sandbox.myquietbible.com')).toBe(true)
  })
})
