// An Open door's short address (myquietbible.com/<name>), against a real
// in-memory SQLite database with every migration applied.
import { beforeEach, describe, expect, it } from 'vitest'
import worker, { b64url, doorNameOk, type Env } from './index'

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

const DOOR = 'door-aaaaaaaaaaaa', CIRCLE = 'circle-aaaaaaaaaa', OTHER = 'circle-bbbbbbbbbb'
beforeEach(async () => {
  sql = new DatabaseSync(':memory:')
  // Run from the repository's root, as npm test does.
  const dir = 'worker/migrations/'
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) sql.exec(readFileSync(dir + f, 'utf8'))
  env = { DB: d1(sql), RP_ID: 'example.com', RP_NAME: 'Test', ORIGINS: 'https://example.com', EMAIL_FROM: 'test@example.com' }
  const now = Date.now()
  for (const [u, tok] of [['lead', 'lead-tok'], ['lead2', 'lead2-tok'], ['member', 'member-tok']]) {
    sql.prepare('INSERT INTO users (id, created) VALUES (?, ?)').run(u, now)
    sql.prepare('INSERT INTO sessions (token_hash, user_id, created, expires) VALUES (?, ?, ?, ?)').run(await sha256(tok), u, now, now + 86_400_000)
  }
  sql.prepare('INSERT INTO circles (id, name, created, leader, door_id, door_wrapped, door_link) VALUES (?, ?, ?, ?, ?, ?, ?)').run(CIRCLE, 'Grace', now, 'lead', DOOR, 'w', 'l')
  sql.prepare('INSERT INTO circles (id, name, created, leader) VALUES (?, ?, ?, ?)').run(OTHER, 'Other', now, 'lead2')
  for (const [c, u, m] of [[CIRCLE, 'lead', 'm1'], [CIRCLE, 'member', 'm2'], [OTHER, 'lead2', 'm3']])
    sql.prepare('INSERT INTO circle_members (circle_id, user_id, mid, wrapped, name, joined) VALUES (?, ?, ?, ?, ?, ?)').run(c, u, m, 'w', u, now)
})

describe('Open door short address', () => {
  it('accepts plain names and refuses the site’s own folders', () => {
    for (const ok of ['gracechurch', 'grace-church', 'st-marks-2', 'abc']) expect(doorNameOk(ok)).toBe(true)
    for (const no of ['welcome', 'support', 'stats', 'ab', '-grace', 'grace-', 'Grace', 'gr ace', 'grace.html', '1234', 'a--b', 'x'.repeat(41)]) expect(doorNameOk(no)).toBe(false)
  })

  it('lets the leader name the door, and gives its link to anyone', async () => {
    expect((await call('PUT', `/circles/${CIRCLE}/door/name`, 'lead-tok', { name: 'gracechurch', k: 'secretKey1' })).status).toBe(200)
    const res = await call('GET', '/circles/named/gracechurch')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ d: DOOR, k: 'secretKey1' })
    const feed = await (await call('GET', `/circles/${CIRCLE}`, 'lead-tok')).json() as { door: { named: string } }
    expect(feed.door.named).toBe('gracechurch')
  })

  it('lets only the leader name it, and never takes another door’s name', async () => {
    expect((await call('PUT', `/circles/${CIRCLE}/door/name`, 'member-tok', { name: 'mine', k: 'k' })).status).toBe(403)
    await call('PUT', `/circles/${CIRCLE}/door/name`, 'lead-tok', { name: 'gracechurch', k: 'k1' })
    expect((await call('PUT', `/circles/${OTHER}/door/name`, 'lead2-tok', { name: 'gracechurch', k: 'k2' })).status).toBe(409)
  })

  it('moves the name: one per door, and to the new link when the door opens again', async () => {
    await call('PUT', `/circles/${CIRCLE}/door/name`, 'lead-tok', { name: 'gracechurch', k: 'k1' })
    await call('PUT', `/circles/${CIRCLE}/door/name`, 'lead-tok', { name: 'grace', k: 'k1' })
    expect((await call('GET', '/circles/named/gracechurch')).status).toBe(404)
    await call('DELETE', `/circles/${CIRCLE}/door`, 'lead-tok')
    expect((await call('GET', '/circles/named/grace')).status).toBe(404)
    await call('PUT', `/circles/${CIRCLE}/door`, 'lead-tok', { id: 'door-bbbbbbbbbbbb', wrapped: 'w2', link: 'l2', k: 'k2' })
    expect(await (await call('GET', '/circles/named/grace')).json()).toEqual({ d: 'door-bbbbbbbbbbbb', k: 'k2' })
  })

  it('lets the name go with the circle', async () => {
    await call('PUT', `/circles/${CIRCLE}/door/name`, 'lead-tok', { name: 'gracechurch', k: 'k1' })
    expect((await call('DELETE', `/circles/${CIRCLE}/door/name`, 'lead-tok')).status).toBe(200)
    expect((await call('GET', '/circles/named/gracechurch')).status).toBe(404)
  })
})
