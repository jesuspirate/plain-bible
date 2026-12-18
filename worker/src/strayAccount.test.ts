// Stray second accounts (12-18): an email code asks before it makes a new
// account, and whoever made a small circle can remove someone. Against a
// real in-memory SQLite database with every migration applied.
import { beforeEach, describe, expect, it } from 'vitest'
import worker, { b64url, type Env } from './index'

interface Sqlite {
  exec(sql: string): void
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } }
}
const node = (name: string) => import(name)
const { DatabaseSync } = await node('node:sqlite') as { DatabaseSync: new (path: string) => Sqlite }
const { readdirSync, readFileSync } = await node('node:fs') as { readdirSync(p: string): string[]; readFileSync(p: string, e: 'utf8'): string }

function d1(sql: Sqlite): D1Database {
  const prep = (query: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => prep(query, a),
    first: async <T,>() => (sql.prepare(query).get(...args) as T | undefined) ?? null,
    all: async <T,>() => ({ results: sql.prepare(query).all(...args) as T[] }),
    run: async () => ({ meta: { changes: Number(sql.prepare(query).run(...args).changes) } }),
  })
  return { prepare: (q: string) => prep(q), batch: async (stmts: { run: () => Promise<unknown> }[]) => { for (const s of stmts) await s.run() } } as unknown as D1Database
}
const sha256 = async (s: string) => b64url.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))))

let sql: Sqlite, env: Env
const call = (method: string, path: string, token?: string, body?: unknown) =>
  worker.fetch(new Request(`https://sync.example${path}`, {
    method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }), env, { waitUntil() {} } as unknown as ExecutionContext)

const SMALL = 'circle-ssssssssss', REM = 'circle-rrrrrrrrrr'
const SECRET = 'test-secret'
const emailHash = async (email: string) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64url.encode(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(email))))
}
async function codeFor(email: string, code: string) {
  const h = await emailHash(email)
  sql.prepare('INSERT INTO email_codes (hash, code_hash, user_id, tries, expires) VALUES (?, ?, NULL, 0, ?)').run(h, await sha256(`${h}:${code}`), Date.now() + 600_000)
}
const users = () => (sql.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n

beforeEach(async () => {
  sql = new DatabaseSync(':memory:')
  const dir = 'worker/migrations/'
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) sql.exec(readFileSync(dir + f, 'utf8'))
  env = { DB: d1(sql), RP_ID: 'example.com', RP_NAME: 'Test', ORIGINS: 'https://example.com', EMAIL_FROM: 'test@example.com', RESEND_API_KEY: 'x', EMAIL_SECRET: SECRET, STATS_KEY: 'word' } as Env
  const now = Date.now()
  for (const [u, tok] of [['maker', 'maker-tok'], ['friend', 'friend-tok'], ['stray', 'stray-tok']]) {
    sql.prepare('INSERT INTO users (id, created) VALUES (?, ?)').run(u, now)
    sql.prepare('INSERT INTO sessions (token_hash, user_id, created, expires) VALUES (?, ?, ?, ?)').run(await sha256(tok), u, now, now + 86_400_000)
  }
  sql.prepare('INSERT INTO circles (id, name, created) VALUES (?, ?, ?)').run(SMALL, 'Small', now)
  sql.prepare('INSERT INTO circles (id, name, created, remnant_of) VALUES (?, ?, ?, ?)').run(REM, 'Remnant', now, 'circle-dddddddddd')
  for (const [c, u, m, at] of [[SMALL, 'maker', 'mid111111', now - 3000], [SMALL, 'friend', 'mid222222', now - 2000], [SMALL, 'stray', 'mid333333', now - 1000], [REM, 'maker', 'rid111111', now - 3000], [REM, 'stray', 'rid333333', now]] as const)
    sql.prepare('INSERT INTO circle_members (circle_id, user_id, mid, wrapped, name, joined) VALUES (?, ?, ?, ?, ?, ?)').run(c, u, m, 'w', u, at)
})

describe('email code for an address with no account', () => {
  it('asks first, keeps the code, and makes the account only when told to', async () => {
    await codeFor('new@example.com', '123456')
    const n = users()
    const asked = await (await call('POST', '/auth/email/verify', undefined, { email: 'new@example.com', code: '123456', ask: true })).json() as { fresh?: boolean; token?: string }
    expect(asked.fresh).toBe(true)
    expect(asked.token).toBeUndefined()
    expect(users()).toBe(n)
    const made = await (await call('POST', '/auth/email/verify', undefined, { email: 'new@example.com', code: '123456' })).json() as { token?: string; created?: boolean }
    expect(made.created).toBe(true)
    expect(made.token).toBeTruthy()
    expect(users()).toBe(n + 1)
  })

  it('signs in at once where the address has an account, even when asking', async () => {
    const h = await emailHash('friend@example.com')
    sql.prepare('INSERT INTO emails (hash, user_id, hint, created) VALUES (?, ?, ?, ?)').run(h, 'friend', 'f•••@example.com', Date.now())
    await codeFor('friend@example.com', '654321')
    const r = await (await call('POST', '/auth/email/verify', undefined, { email: 'friend@example.com', code: '654321', ask: true })).json() as { fresh?: boolean; token?: string }
    expect(r.fresh).toBeUndefined()
    expect(r.token).toBeTruthy()
  })

  it('still checks the code before saying anything', async () => {
    await codeFor('new@example.com', '123456')
    expect((await call('POST', '/auth/email/verify', undefined, { email: 'new@example.com', code: '000000', ask: true })).status).toBe(400)
  })
})

describe('removing someone from a small circle', () => {
  const members = (c: string) => (sql.prepare('SELECT user_id FROM circle_members WHERE circle_id = ? ORDER BY joined').all(c) as { user_id: string }[]).map(r => r.user_id)
  it('lets the one who made it remove someone, with no ban', async () => {
    expect((await call('DELETE', `/circles/${SMALL}/members/mid333333`, 'maker-tok')).status).toBe(200)
    expect(members(SMALL)).toEqual(['maker', 'friend'])
    expect(sql.prepare('SELECT 1 FROM circle_door_bans WHERE circle_id = ?').get(SMALL)).toBeUndefined()
  })
  it('refuses anyone else, and never in a Remnant', async () => {
    expect((await call('DELETE', `/circles/${SMALL}/members/mid333333`, 'friend-tok')).status).toBe(403)
    expect((await call('DELETE', `/circles/${REM}/members/rid333333`, 'maker-tok')).status).toBe(403)
    expect(members(SMALL)).toEqual(['maker', 'friend', 'stray'])
  })
  it('tells when each one came in', async () => {
    const feed = await (await call('GET', `/circles/${SMALL}`, 'maker-tok')).json() as { members: { mid: string; joined: number }[] }
    expect(feed.members.every(m => typeof m.joined === 'number')).toBe(true)
  })
})

describe('which way people sign in, on the stats page', () => {
  const counted = (kind: string) => (sql.prepare('SELECT SUM(n) AS n FROM hello WHERE kind = ?').get(kind) as { n: number | null }).n ?? 0
  it('counts the card, the new account and a later sign-in by email', async () => {
    await codeFor('new@example.com', '123456')
    await call('POST', '/auth/email/verify', undefined, { email: 'new@example.com', code: '123456', ask: true })
    await call('POST', '/auth/email/verify', undefined, { email: 'new@example.com', code: '123456' })
    await codeFor('new@example.com', '222222')
    await call('POST', '/auth/email/verify', undefined, { email: 'new@example.com', code: '222222', ask: true })
    expect([counted('email:fresh'), counted('made:email'), counted('in:email')]).toEqual([1, 1, 1])
  })
  it('counts a link or code for another device', async () => {
    expect((await call('POST', '/auth/handoff', 'maker-tok')).status).toBe(200)
    expect(counted('in:link')).toBe(1)
  })
  it('shows them on the page', async () => {
    sql.prepare("INSERT INTO hello (period, kind, n) VALUES (?, 'in:email', 3), (?, 'in:passkey', 9), (?, 'made:passkey', 2)").run(...Array(3).fill(new Date().toISOString().slice(0, 10)))
    const res = await worker.fetch(new Request('https://sync.example/stats', { method: 'POST', body: new URLSearchParams({ key: 'word' }) }), env, { waitUntil() {} } as unknown as ExecutionContext)
    const html = await res.text()
    expect(res.status).toBe(200)
    expect(html).toContain('Sign-ins')
    expect(html).toContain('9 passkey · 3 email')
    expect(html).toContain('New accounts')
  })
})
