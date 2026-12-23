import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { APP_LANGS } from '../../worker/src/known'
import { LANGS } from '../i18n'

vi.mock('./syncUrl', () => ({ SANDBOX: false, SYNC_URL: 'https://sync.example' }))
vi.mock('./install', () => Object.fromEntries(['fromMicrosoftStore', 'fromPlayStore', 'inMacApp', 'inStoreApp', 'installed', 'isAndroid', 'isIPhone'].map(k => [k, () => false])))
vi.mock('./nostr', () => ({ inFedi: () => false }))

const kept = new Map<string, string>()
beforeEach(() => {
  vi.useFakeTimers()
  kept.clear()
  vi.stubGlobal('__APP_VERSION__', '2026-12-23T10:00')
  vi.stubGlobal('navigator', { onLine: true, language: 'en' })
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v) } })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

it('says hello again a few minutes later when too many came at once, and loses nothing', async () => {
  const { hello } = await import('./hello')
  kept.set('plain-bible:tally', '{"pr":2}')
  const ask = vi.fn().mockResolvedValueOnce(new Response('{}', { status: 429 })).mockResolvedValue(new Response('{}'))
  vi.stubGlobal('fetch', ask)
  hello()
  await vi.advanceTimersByTimeAsync(1000)
  expect(ask).toHaveBeenCalledTimes(1)
  expect(kept.has('plain-bible:hello')).toBe(false)
  expect(JSON.parse(kept.get('plain-bible:tally')!).pr).toBe(2)
  await vi.advanceTimersByTimeAsync(240_000)
  expect(ask).toHaveBeenCalledTimes(2)
  expect(ask.mock.calls[1][0]).toContain('pr=2')
  expect(kept.has('plain-bible:hello')).toBe(true)
  expect(JSON.parse(kept.get('plain-bible:tally')!).pr).toBe(0)
})

it('gives up for now after a few tries', async () => {
  const { hello } = await import('./hello')
  const ask = vi.fn().mockImplementation(async () => new Response('{}', { status: 429 }))
  vi.stubGlobal('fetch', ask)
  hello()
  await vi.advanceTimersByTimeAsync(3_600_000)
  expect(ask).toHaveBeenCalledTimes(4)
})

it('is counted in every language the app speaks', () => {
  expect([...APP_LANGS].sort()).toEqual(LANGS.map(l => l.id).sort())
})
