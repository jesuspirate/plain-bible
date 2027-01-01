// Limits on sign-in emails, messages to the app's maker, verse pictures, live
// codes, Nostr sign-ins, prayer requests and reports hold when requests are sent side by side, not only one after
// another. Against a real in-memory SQLite database with every migration.
import { beforeEach, describe, expect, it, vi, afterEach } from 'vitest'
import worker, { LivePair, LiveRoom, LiveScreen, SCREEN_DIGITS_PER_HOUR, SERMONS_PER_HOUR, b64url, type Env } from './index'
import { CARD_H, CARD_W } from './card'
import { NOSTR_KIND, nostrEventId } from './nostr'
import { schnorr } from '@noble/curves/secp256k1.js'

interface Sqlite {
  exec(sql: string): void
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } }
}
const node = (name: string) => import(name)
const { DatabaseSync } = await node('node:sqlite') as { DatabaseSync: new (path: string) => Sqlite }
const { readdirSync, readFileSync } = await node('node:fs') as { readdirSync(p: string): string[]; readFileSync(p: string, e: 'utf8'): string }

/** Enough of D1 over node:sqlite. The real one answers over a network, so
 *  requests overlap: here too, each answer comes a moment after. */
function d1(sql: Sqlite): D1Database {
  const later = () => new Promise(done => setTimeout(done, 2))
  const prep = (query: string, args: unknown[] = []) => {
    const now = () => ({ meta: { changes: Number(sql.prepare(query).run(...args).changes) } })
    return {
      now,
      bind: (...a: unknown[]) => prep(query, a),
      first: async () => { const r = sql.prepare(query).get(...args) ?? null; await later(); return r },
      all: async () => { const r = { results: sql.prepare(query).all(...args) }; await later(); return r },
      run: async () => { const r = now(); await later(); return r },
    }
  }
  return { prepare: (q: string) => prep(q), batch: async (list: { now(): unknown }[]) => { const r = list.map(s => s.now()); await later(); return r } } as unknown as D1Database
}

/** Enough of a Durable Object namespace: one object per name, in memory. */
function namespace(make: (state: unknown) => { fetch(req: Request): Promise<Response> }) {
  const objects = new Map<string, { fetch(req: Request): Promise<Response> }>()
  const state = () => {
    const data = new Map<string, unknown>()
    return {
      storage: {
        get: async (k: string) => structuredClone(data.get(k)), put: async (k: string, v: unknown) => { data.set(k, structuredClone(v)) },
        deleteAll: async () => { data.clear() }, setAlarm: async () => {}, deleteAlarm: async () => {},
      },
      getWebSockets: () => [],
    }
  }
  return {
    idFromName: (name: string) => name,
    get: (name: string) => {
      if (!objects.has(name)) objects.set(name, make(state()))
      return { fetch: (url: string, init?: RequestInit) => objects.get(name)!.fetch(new Request(url, init)) }
    },
  }
}

let sql: Sqlite, env: Env, mails: number, stored: Set<string>
const send = (path: string, body: unknown, ip = '203.0.113.7', token?: string, method = 'POST') => worker.fetch(new Request(`https://sync.example${path}`, {
  method, body: body instanceof Uint8Array ? body as Uint8Array<ArrayBuffer> : JSON.stringify(body),
  headers: { Origin: 'https://example.com', 'CF-Connecting-IP': ip, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
}), env, { waitUntil() {} } as unknown as ExecutionContext)
const post = (...a: Parameters<typeof send>) => send(...a).then(r => r.status)
/** How many of `n` requests, all sent at once, were let through. */
const atOnce = async (n: number, one: (i: number) => Promise<number>) => {
  const said = await Promise.all(Array.from({ length: n }, (_, i) => one(i)))
  expect(said.filter(s => s !== 200 && s !== 429)).toEqual([])
  return said.filter(s => s === 200).length
}

beforeEach(async () => {
  sql = new DatabaseSync(':memory:')
  const dir = 'worker/migrations/'
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) sql.exec(readFileSync(dir + f, 'utf8'))
  stored = new Set()
  mails = 0
  vi.stubGlobal('fetch', async () => { mails++; return new Response('{}') })
  env = {
    DB: d1(sql), RP_ID: 'example.com', RP_NAME: 'Test', ORIGINS: 'https://example.com', EMAIL_FROM: 'test@example.com', RESEND_API_KEY: 'x', EMAIL_SECRET: 'test-secret',
    AUDIO: { head: async (k: string) => stored.has(k) ? {} : null, put: async (k: string) => { stored.add(k) } },
    LIVE: namespace(s => new LiveRoom(s as DurableObjectState)), LIVE_SCREEN: namespace(s => new LiveScreen(s as DurableObjectState)), LIVE_PAIR: namespace(s => new LivePair(s as DurableObjectState)),
  } as unknown as Env
  const now = Date.now(), hash = b64url.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('tok'))))
  sql.prepare('INSERT INTO users (id, created) VALUES (?, ?)').run('u1', now)
  sql.prepare('INSERT INTO sessions (token_hash, user_id, created, expires) VALUES (?, ?, ?, ?)').run(hash, 'u1', now, now + 86_400_000)
})
afterEach(() => { vi.unstubAllGlobals() })

describe('sent side by side', () => {
  it('sign-in emails stop at 6 from one network', async () => {
    expect(await atOnce(40, i => post('/auth/email/start', { email: `p${i}@example.org` }))).toBe(6)
    expect(mails).toBe(6)
  })
  it('sign-in emails stop at 5 to one address, from many networks', async () => {
    expect(await atOnce(40, i => post('/auth/email/start', { email: 'one@example.org' }, `203.0.113.${i}`))).toBe(5)
    expect(mails).toBe(5)
  })
  it('sign-in emails stop at 90 a day in all', async () => {
    expect(await atOnce(120, i => post('/auth/email/start', { email: `p${i}@example.org` }, `203.0.113.${i}`))).toBe(90)
    expect(mails).toBe(90)
  })
  it('a refused request leaves the code already sent as it was', async () => {
    for (let i = 0; i < 5; i++) expect(await post('/auth/email/start', { email: 'one@example.org' })).toBe(200)
    const code = () => sql.prepare('SELECT code_hash, tries, expires FROM email_codes').all()
    const was = code()
    expect(await post('/auth/email/start', { email: 'one@example.org' })).toBe(429)
    expect(code()).toEqual(was)
  })
  it('messages to the maker stop at 3 from one network, and 20 a day in all', async () => {
    expect(await atOnce(40, () => post('/suggest', { text: 'Hello' }))).toBe(3)
    expect(await atOnce(40, i => post('/suggest', { text: 'Hello' }, `198.51.100.${i}`))).toBe(17)
    expect(mails).toBe(20)
  })
  it('verse pictures stop at 20 from one network, and no more are kept', async () => {
    expect(await atOnce(40, i => post('/card', picture(i)))).toBe(20)
    expect(stored.size).toBe(20)
  })
  it('live codes stop at their limits', async () => {
    expect(await atOnce(60, () => post('/live/screen', {}))).toBe(SCREEN_DIGITS_PER_HOUR)
    expect(await atOnce(40, () => post('/live', {}, undefined, 'tok'))).toBe(SERMONS_PER_HOUR)
  })
  it('Nostr sign-ins stop at 60 from one network', async () => {
    expect(await atOnce(90, () => post('/auth/nostr/options', {}))).toBe(60)
  })
  it('new accounts by Nostr key stop at 20 from one network, and an account already there still signs in', async () => {
    const signIns = await Promise.all(Array.from({ length: 30 }, () => nostrSignIn()))
    expect(await atOnce(30, i => post('/auth/nostr/verify', signIns[i].body))).toBe(20)
    expect(sql.prepare('SELECT COUNT(*) AS n FROM nostr_keys').get()).toEqual({ n: 20 })
    const kept = signIns.find(s => sql.prepare('SELECT 1 FROM nostr_keys WHERE pubkey = ?').get(s.pubkey))!
    expect(await post('/auth/nostr/verify', (await nostrSignIn(kept.secret)).body)).toBe(200)
  })
  it('prayer requests to an Open door stop at 5 a day each, and a retry is still fine', async () => {
    circle('leader')
    const ask = (i: number) => post(`/circles/circle01/requests/request${i}`, { epk: 'k', body: 'b' }, undefined, 'tok', 'PUT')
    expect(await atOnce(30, ask)).toBe(5)
    const { id } = sql.prepare('SELECT id FROM circle_requests').get() as { id: string }
    expect(await ask(Number(id.slice(7)))).toBe(200)
    expect(sql.prepare('SELECT COUNT(*) AS n FROM circle_requests').get()).toEqual({ n: 5 })
  })
  it('reports stop at 30 a day each', async () => {
    circle(null)
    expect(await atOnce(50, () => post('/circles/circle01/report', { mid: 'mid-leader', what: 'words' }, undefined, 'tok'))).toBe(30)
    expect(sql.prepare('SELECT COUNT(*) AS n FROM circle_reports').get()).toEqual({ n: 30 })
  })
})

/** A circle with the signed-in account in it and one other person, who leads it if it's an Open door. */
function circle(leader: string | null) {
  const now = Date.now()
  sql.prepare('INSERT INTO users (id, created) VALUES (?, ?)').run('leader', now)
  sql.prepare('INSERT INTO circles (id, name, created, leader) VALUES (?, ?, ?, ?)').run('circle01', 'n', now, leader)
  for (const u of ['leader', 'u1']) sql.prepare('INSERT INTO circle_members (circle_id, user_id, mid, wrapped, name, joined) VALUES (?, ?, ?, ?, ?, ?)').run('circle01', u, `mid-${u}`, 'w', 'n', now)
}

/** A sign-in signed with a Nostr key, as Fedi does it, ready to send. Each asks from its own network. */
let asked = 0
async function nostrSignIn(secret = schnorr.utils.randomSecretKey()) {
  const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
  const { challengeId, challenge } = await (await send('/auth/nostr/options', {}, `198.51.100.${asked++ % 250}`)).json<{ challengeId: string; challenge: string }>()
  const e = { pubkey: hex(schnorr.getPublicKey(secret)), created_at: Math.floor(Date.now() / 1000), kind: NOSTR_KIND, content: '',
    tags: [['u', 'https://sync.example/auth/nostr/verify'], ['method', 'POST'], ['challenge', challenge]] }
  const id = await nostrEventId(e)
  const sig = hex(schnorr.sign(Uint8Array.from(id.match(/../g)!, b => parseInt(b, 16)), secret))
  return { secret, pubkey: e.pubkey, body: { challengeId, event: { ...e, id, sig } } }
}

/** The smallest thing the service takes for a picture, each a different one. */
function picture(i: number) {
  const chunk = (type: string, data: number[]) => [0, 0, 0, data.length, ...[...type].map(c => c.charCodeAt(0)), ...data, 0, 0, 0, 0]
  const size = (n: number) => [0, 0, n >> 8, n & 255]
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk('IHDR', [...size(CARD_W), ...size(CARD_H), 8, 6, 0, 0, 0]), ...chunk('IDAT', [i]), ...chunk('IEND', [])])
}
