// The private numbers page has one lock, a word, and allows five wrong ones
// a minute from one network. Tries sent side by side, or from other
// addresses of the same IPv6 network, are held to the same five.
import { describe, expect, it } from 'vitest'
import worker, { type Env } from './index'

const env = { ORIGINS: 'https://example.com', RP_ID: 'example.com', RP_NAME: 'Test', EMAIL_FROM: '', STATS_KEY: 'word' } as unknown as Env
const ctx = { waitUntil() {} } as unknown as ExecutionContext
const attempt = async (key: string, ip: string) => (await worker.fetch(new Request('https://sync.example/stats', {
  method: 'POST', body: new URLSearchParams({ key }), headers: { 'CF-Connecting-IP': ip },
}), env, ctx)).text()
const looked = (pages: string[]) => pages.filter(p => p.includes('That word isn’t right.')).length

describe('wrong words on the numbers page', () => {
  it('stop after five, one after another', async () => {
    const pages = []
    for (let i = 0; i < 8; i++) pages.push(await attempt('no', '203.0.113.1'))
    expect(looked(pages)).toBe(5)
    expect(pages[7]).toContain('Too many tries')
  })
  it('stop after five, sent side by side', async () => {
    expect(looked(await Promise.all(Array.from({ length: 50 }, () => attempt('no', '203.0.113.2'))))).toBe(5)
  })
  it('stop after five, from many addresses of one IPv6 network', async () => {
    const pages = []
    for (let i = 1; i <= 20; i++) pages.push(await attempt('no', `2001:db8:1:2::${i.toString(16)}`))
    expect(looked(pages)).toBe(5)
    // Another network still gets its own tries.
    expect(await attempt('no', '2001:db8:1:3::1')).toContain('That word isn’t right.')
  })
  it('the right word is never counted as a wrong one', async () => {
    const db = { prepare: () => { throw new Error('past the lock') } }
    const opened = async () => (await worker.fetch(new Request('https://sync.example/stats', {
      method: 'POST', body: new URLSearchParams({ key: 'word' }), headers: { 'CF-Connecting-IP': '203.0.113.4' },
    }), { ...env, DB: db } as unknown as Env, ctx)).status
    for (let i = 0; i < 8; i++) expect(await opened()).toBe(500)
    expect(await attempt('no', '203.0.113.4')).toContain('That word isn’t right.')
  })
})
