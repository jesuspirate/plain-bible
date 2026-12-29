// A church screen waiting to be added shows 4 digits. Only 9000 codes
// exist, so wrong guesses are counted by network address: nobody can try
// them all and take a screen that is waiting in a church.
import { beforeEach, describe, expect, it } from 'vitest'
import worker, { LivePair, LiveRoom, LiveScreen, SCREEN_DIGITS_PER_HOUR, SERMONS_PER_HOUR, type Env } from './index'

// Node's own modules, loaded by name so the worker's typecheck stays on
// Workers types alone (as in circleAudio.test.ts).
interface Sqlite {
  exec(sql: string): void
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } }
}
const node = (name: string) => import(name)
const { DatabaseSync } = await node('node:sqlite') as { DatabaseSync: new (path: string, o: { enableForeignKeyConstraints: boolean }) => Sqlite }
const { readdirSync, readFileSync } = await node('node:fs') as { readdirSync(d: URL): string[]; readFileSync(f: URL, e: 'utf8'): string }
const here = (import.meta as unknown as { url: string }).url
const sha256 = async (s: string) => btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/** Enough of D1 over node:sqlite. */
function d1(sql: Sqlite) {
  const statement = (query: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => statement(query, a),
    first: async () => (sql.prepare(query).get(...args) as Record<string, unknown> | undefined) ?? null,
    all: async () => ({ results: sql.prepare(query).all(...args) }),
    run: async () => ({ meta: { changes: Number(sql.prepare(query).run(...args).changes) } }),
  })
  return {
    prepare: (query: string) => statement(query),
    batch: async (list: ReturnType<typeof statement>[]) => { const out = []; for (const s of list) out.push(await s.run()); return out },
  }
}

/** Enough of a Durable Object namespace: one object per name, in memory. */
function namespace(make: (state: unknown) => { fetch(req: Request): Promise<Response> }) {
  const objects = new Map<string, { fetch(req: Request): Promise<Response> }>()
  const state = () => {
    const data = new Map<string, unknown>()
    return {
      storage: {
        get: async (k: string) => structuredClone(data.get(k)),
        put: async (k: string, v: unknown) => { data.set(k, structuredClone(v)) },
        deleteAll: async () => { data.clear() },
        setAlarm: async () => {},
        deleteAlarm: async () => {},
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

const TOKEN = 'token-of-the-preacher'
let env: Env
let db: Sqlite

async function call(path: string, body: unknown, ip = '203.0.113.7', auth = false) {
  const headers: Record<string, string> = { 'CF-Connecting-IP': ip, 'Content-Type': 'application/json' }
  if (auth) headers.Authorization = `Bearer ${TOKEN}`
  const ctx = { waitUntil() {}, passThroughOnException() {} }
  return worker.fetch(new Request(`https://sync.test${path}`, { method: 'POST', body: JSON.stringify(body), headers }), env, ctx as unknown as ExecutionContext)
}

beforeEach(async () => {
  const sql = db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false })
  const dir = new URL('../migrations/', here)
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) sql.exec(readFileSync(new URL(f, dir), 'utf8'))
  env = {
    DB: d1(sql), ORIGINS: '', RP_ID: 'sync.test', RP_NAME: 'test', EMAIL_FROM: '',
    LIVE: namespace(s => new LiveRoom(s as DurableObjectState)),
    LIVE_SCREEN: namespace(s => new LiveScreen(s as DurableObjectState)),
    LIVE_PAIR: namespace(s => new LivePair(s as DurableObjectState)),
  } as unknown as Env
  const now = Date.now()
  sql.prepare('INSERT INTO users (id, created) VALUES (?, ?)').run('u1', now)
  sql.prepare('INSERT INTO sessions (token_hash, user_id, created, expires) VALUES (?, ?, ?, ?)').run(await sha256(TOKEN), 'u1', now, now + 86_400_000)
})

/** The real database answers over a network, so requests overlap: here too,
 *  each answer comes a moment after it was worked out. */
function slowDatabase() {
  const later = () => new Promise(done => setTimeout(done, 5))
  const slow = (st: ReturnType<ReturnType<typeof d1>['prepare']>): typeof st => ({
    bind: (...a) => slow(st.bind(...a)), first: async () => { const r = await st.first(); await later(); return r },
    all: async () => { const r = await st.all(); await later(); return r }, run: async () => { const r = await st.run(); await later(); return r },
  })
  const quick = d1(db)
  env = { ...env, DB: { ...quick, prepare: (q: string) => slow(quick.prepare(q)) } as unknown as D1Database }
}

async function sermon() {
  const res = await call('/live', {}, undefined, true)
  expect(res.status).toBe(200)
  return res.json() as Promise<{ code: string; key: string }>
}
async function waitingScreen() {
  const res = await call('/live/screen', {}, '198.51.100.9')
  expect(res.status).toBe(200)
  return res.json() as Promise<{ pair: string; handle: string; key: string }>
}
const wrong = (pair: string) => String(1000 + ((Number(pair) - 1000 + 1) % 9000))

describe('adding a church screen by its 4 digits', () => {
  it('the right digits add the screen', async () => {
    const s = await sermon(), screen = await waitingScreen()
    const res = await call(`/live/${s.code}/screen`, { key: s.key, pair: screen.pair, v: ['BSB'] })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ handle: screen.handle, skey: screen.key })
  })

  it('stops guessing after 10 wrong codes in an hour, and the waiting screen is never taken', async () => {
    const s = await sermon(), screen = await waitingScreen()
    let guess = screen.pair
    for (let i = 0; i < 10; i++) {
      guess = wrong(guess)
      expect((await call(`/live/${s.code}/screen`, { key: s.key, pair: guess, v: ['BSB'] })).status).toBe(404)
    }
    // Even the right digits are refused from here now, and the screen still waits.
    expect((await call(`/live/${s.code}/screen`, { key: s.key, pair: screen.pair, v: ['BSB'] })).status).toBe(429)
    // Someone else, from another network, adds it as usual.
    const res = await call(`/live/${s.code}/screen`, { key: s.key, pair: screen.pair, v: ['BSB'] }, '192.0.2.44')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ handle: screen.handle, skey: screen.key })
  })

  it('guesses sent side by side are held to the same 10', async () => {
    const s = await sermon(), screen = await waitingScreen()
    slowDatabase()
    const guesses = Array.from({ length: 40 }, (_, i) => String(1000 + ((Number(screen.pair) - 1000 + 1 + i) % 9000)))
    const said = await Promise.all(guesses.map(pair => call(`/live/${s.code}/screen`, { key: s.key, pair, v: ['BSB'] }).then(r => r.status)))
    expect(said.filter(x => x === 404)).toHaveLength(10)
    expect(said.filter(x => x === 429)).toHaveLength(30)
  })

  it('screens added with the right digits are not counted as wrong ones', async () => {
    const s = await sermon()
    for (let i = 0; i < 12; i++) {
      const screen = await waitingScreen()
      expect((await call(`/live/${s.code}/screen`, { key: s.key, pair: screen.pair, v: ['BSB'] })).status).toBe(200)
    }
    expect(db.prepare('SELECT COUNT(*) AS n FROM live_pair_misses').get()).toEqual({ n: 0 })
  })

  it('a code that is not 4 digits counts as a wrong one', async () => {
    const s = await sermon()
    for (let i = 0; i < 10; i++) expect((await call(`/live/${s.code}/screen`, { key: s.key, pair: 'x', v: ['BSB'] })).status).toBe(404)
    expect((await call(`/live/${s.code}/screen`, { key: s.key, pair: '1234', v: ['BSB'] })).status).toBe(429)
  })

  it('a screen already added is reached by its key, with no limit from wrong digits', async () => {
    const s = await sermon(), screen = await waitingScreen()
    let guess = screen.pair
    for (let i = 0; i < 10; i++) { guess = wrong(guess); await call(`/live/${s.code}/screen`, { key: s.key, pair: guess, v: ['BSB'] }) }
    const res = await call(`/live/${s.code}/screen`, { key: s.key, handle: screen.handle, skey: screen.key, v: ['BSB'] })
    expect(res.status).toBe(200)
  })
})

// The 6 digits for another device, and for joining a circle, hold to the same
// ten wrong ones an hour, however fast they are sent.
describe('6-digit codes sent side by side', () => {
  const ask = { pub: 'p'.repeat(87), label: 'Phone' }
  const both: [string, (code: string) => Promise<Response>, string][] = [
    ['another device', code => call(`/devicecode/${code}/ask`, ask), 'device_code_misses'],
    ['joining a circle', code => call('/circles/code', { ...ask, code }, undefined, true), 'circle_code_misses'],
  ]
  for (const [name, send, table] of both) it(name, async () => {
    const now = Date.now()
    db.prepare('INSERT INTO device_codes (code, user_id, created, expires) VALUES (?, ?, ?, ?)').run('999999', 'u1', now, now + 60_000)
    db.prepare('INSERT INTO circle_codes (code, circle_id, user_id, created, expires) VALUES (?, ?, ?, ?, ?)').run('999999', 'circle-1', 'u2', now, now + 60_000)
    slowDatabase()
    // The right code is let through and isn't counted.
    expect((await send('999999')).status).toBe(200)
    expect(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toEqual({ n: 0 })
    const said = await Promise.all(Array.from({ length: 40 }, (_, i) => send(String(100000 + i)).then(r => r.status)))
    expect(said.filter(x => x === 404)).toHaveLength(10)
    expect(said.filter(x => x === 429)).toHaveLength(30)
  })
})

// Only 9000 codes exist for each, held half an hour or more: one asker must
// not be able to hold them all and stop everyone else.
describe('nobody can hold every live code', () => {
  const claims = () => (db.prepare('SELECT COUNT(*) AS n FROM live_claims').get() as { n: number }).n

  it('a network gets a limited number of screen digits an hour; another network still gets its own', async () => {
    for (let i = 0; i < SCREEN_DIGITS_PER_HOUR; i++) expect((await call('/live/screen', {}, '198.51.100.9')).status).toBe(200)
    const refused = await call('/live/screen', {}, '198.51.100.9')
    expect(refused.status).toBe(429)
    // Asking again is still refused, and nothing more is handed out.
    const before = claims()
    expect((await call('/live/screen', {}, '198.51.100.9')).status).toBe(429)
    expect(claims()).toBe(before)
    // A church elsewhere gets digits, and a preacher can still add that screen.
    const other = await call('/live/screen', {}, '192.0.2.44')
    expect(other.status).toBe(200)
    const screen = await other.json() as { pair: string; handle: string; key: string }
    const s = await sermon()
    const res = await call(`/live/${s.code}/screen`, { key: s.key, pair: screen.pair, v: ['BSB'] })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ handle: screen.handle, skey: screen.key })
  })

  it('digits asked for over an hour ago no longer count', async () => {
    for (let i = 0; i < SCREEN_DIGITS_PER_HOUR; i++) expect((await call('/live/screen', {}, '198.51.100.9')).status).toBe(200)
    expect((await call('/live/screen', {}, '198.51.100.9')).status).toBe(429)
    db.prepare('UPDATE live_claims SET at = at - 3600001').run()
    expect((await call('/live/screen', {}, '198.51.100.9')).status).toBe(200)
  })

  it('an account starts a limited number of sermons an hour, and the ones it started still work', async () => {
    const first = await sermon()
    for (let i = 1; i < SERMONS_PER_HOUR; i++) await sermon()
    expect((await call('/live', {}, undefined, true)).status).toBe(429)
    const screen = await waitingScreen()
    const res = await call(`/live/${first.code}/screen`, { key: first.key, pair: screen.pair, v: ['BSB'] })
    expect(res.status).toBe(200)
  })
})
