// Tests POST /auth/logout/others against a real in-memory SQLite database.
import { beforeEach, describe, expect, it } from 'vitest'
import worker, { b64url, type Env } from './index'

interface Sqlite {
  exec(sql: string): void
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } }
}
const node = (name: string) => import(name)
const { DatabaseSync } = await node('node:sqlite') as { DatabaseSync: new (path: string) => Sqlite }

function d1(sql: Sqlite): D1Database {
  const prep = (query: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => prep(query, a),
    first: async <T,>() => (sql.prepare(query).get(...args) as T | undefined) ?? null,
    all: async <T,>() => ({ results: sql.prepare(query).all(...args) as T[] }),
    run: async () => ({ meta: { changes: Number(sql.prepare(query).run(...args).changes) } }),
  })
  return {
    prepare: (q: string) => prep(q),
    batch: async (stmts: { run: () => Promise<unknown> }[]) => Promise.all(stmts.map(s => s.run())),
  } as unknown as D1Database
}

async function sha256(s: string) {
  return b64url.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))))
}

let sql: Sqlite, env: Env
const call = (method: string, path: string, token: string) =>
  worker.fetch(new Request(`https://sync.example${path}`, { method, headers: { Authorization: `Bearer ${token}` } }), env, { waitUntil() {} } as unknown as ExecutionContext)

beforeEach(async () => {
  sql = new DatabaseSync(':memory:')
  sql.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, created INTEGER NOT NULL);
    CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL, cred_id TEXT);
    CREATE TABLE credentials (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, public_key TEXT NOT NULL, counter INTEGER NOT NULL, transports TEXT, created INTEGER NOT NULL, last_used INTEGER, rp_id TEXT, name TEXT);
    CREATE TABLE data (user_id TEXT PRIMARY KEY, body TEXT NOT NULL, rev INTEGER NOT NULL, updated INTEGER NOT NULL);
    CREATE TABLE emails (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, hint TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE nostr_keys (pubkey TEXT PRIMARY KEY, user_id TEXT NOT NULL, created INTEGER NOT NULL, last_used INTEGER);
    CREATE TABLE approvals (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, pub TEXT NOT NULL, label TEXT NOT NULL, epk TEXT, sealed TEXT, created INTEGER NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE device_codes (code TEXT PRIMARY KEY, user_id TEXT NOT NULL, pub TEXT, label TEXT, epk TEXT, sealed TEXT, created INTEGER NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE push_subs (endpoint TEXT PRIMARY KEY, user_id TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE push_circles (endpoint TEXT NOT NULL, circle_id TEXT NOT NULL, sent INTEGER, PRIMARY KEY (endpoint, circle_id));
  `)
  env = { DB: d1(sql), RP_ID: 'example.com', RP_NAME: 'Test', ORIGINS: 'https://example.com', EMAIL_FROM: 'test@example.com' }
  const now = Date.now(), exp = now + 86_400_000
  sql.prepare('INSERT INTO users (id, created) VALUES (?, ?), (?, ?)').run('u1', now, 'u2', now)
  for (const [tok, uid] of [['cur-tok', 'u1'], ['other-1', 'u1'], ['other-2', 'u1'], ['u2-tok', 'u2']]) {
    sql.prepare('INSERT INTO sessions (token_hash, user_id, created, expires) VALUES (?, ?, ?, ?)').run(await sha256(tok), uid, now, exp)
  }
  sql.prepare('INSERT INTO approvals (id, user_id, pub, label, created, expires) VALUES (?, ?, ?, ?, ?, ?)').run('a1', 'u1', 'pub', 'iPad', now, exp)
  sql.prepare('INSERT INTO device_codes (code, user_id, created, expires) VALUES (?, ?, ?, ?)').run('123456', 'u1', now, exp)
  for (const [ep, uid] of [['https://push.example/mine', 'u1'], ['apns:lost-phone', 'u1'], ['https://push.example/u2', 'u2']]) {
    sql.prepare('INSERT INTO push_subs (endpoint, user_id, p256dh, auth, created) VALUES (?, ?, ?, ?, ?)').run(ep, uid, 'k', 'a', now)
    sql.prepare('INSERT INTO push_circles (endpoint, circle_id) VALUES (?, ?)').run(ep, 'c1')
  }
})

describe('POST /auth/logout/others', () => {
  it('revokes every other session for this account while keeping the current one and other accounts intact', async () => {
    const res = await call('POST', '/auth/logout/others', 'cur-tok')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, count: 2 })

    // Current device and another user stay signed in.
    expect((await call('GET', '/account', 'cur-tok')).status).toBe(200)
    expect((await call('GET', '/account', 'u2-tok')).status).toBe(200)

    // Other devices of this account are signed out.
    expect((await call('GET', '/account', 'other-1')).status).toBe(401)
    expect((await call('GET', '/account', 'other-2')).status).toBe(401)

    // Pending approvals and device codes are cleared too.
    expect(sql.prepare('SELECT COUNT(*) AS n FROM approvals WHERE user_id = ?').get('u1')).toEqual({ n: 0 })
    expect(sql.prepare('SELECT COUNT(*) AS n FROM device_codes WHERE user_id = ?').get('u1')).toEqual({ n: 0 })

    // With no address sent, no device of this account keeps notifications.
    expect(sql.prepare('SELECT COUNT(*) AS n FROM push_subs WHERE user_id = ?').get('u1')).toEqual({ n: 0 })
    expect(sql.prepare('SELECT COUNT(*) AS n FROM push_subs WHERE user_id = ?').get('u2')).toEqual({ n: 1 })

    // Running again reports 0 other devices.
    const again = await call('POST', '/auth/logout/others', 'cur-tok')
    expect(await again.json()).toEqual({ ok: true, count: 0 })
  })

  it("keeps this device's notifications and stops the other devices' ones", async () => {
    const res = await worker.fetch(new Request('https://sync.example/auth/logout/others', {
      method: 'POST', headers: { Authorization: 'Bearer cur-tok', 'Content-Type': 'application/json' },
      body: JSON.stringify({ keep: 'https://push.example/mine' }),
    }), env, { waitUntil() {} } as unknown as ExecutionContext)
    expect(res.status).toBe(200)
    expect(sql.prepare('SELECT endpoint FROM push_subs ORDER BY endpoint').all()).toEqual([{ endpoint: 'https://push.example/mine' }, { endpoint: 'https://push.example/u2' }])
    expect(sql.prepare('SELECT endpoint FROM push_circles ORDER BY endpoint').all()).toEqual([{ endpoint: 'https://push.example/mine' }, { endpoint: 'https://push.example/u2' }])
  })
})
