import { describe, expect, it } from 'vitest'
import { startDailyPost } from './daily'

describe('daily verse timer', () => {
  const calls: { url: string; init: RequestInit }[] = []
  const send = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(null, { status: 204 }) }) as unknown as typeof fetch
  const env = { SOCIAL_DISPATCH_TOKEN: 't' }

  it('starts the job at 6:30 in New York, winter and summer', async () => {
    calls.length = 0
    expect(await startDailyPost(env, new Date('2026-12-02T11:30:00Z'), send)).toBe(true)
    expect(await startDailyPost(env, new Date('2027-06-02T10:30:00Z'), send)).toBe(true)
    expect(calls).toHaveLength(2)
    expect(calls[0].url).toBe('https://api.github.com/repos/jesuspirate/plain-bible/actions/workflows/social.yml/dispatches')
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ ref: 'main', inputs: { mode: 'post' } })
  })

  it('does nothing at the other cron time or without a token', async () => {
    calls.length = 0
    expect(await startDailyPost(env, new Date('2026-12-02T10:30:00Z'), send)).toBe(false)
    expect(await startDailyPost(env, new Date('2027-06-02T11:30:00Z'), send)).toBe(false)
    expect(await startDailyPost({}, new Date('2026-12-02T11:30:00Z'), send)).toBe(false)
    expect(calls).toHaveLength(0)
  })
})
