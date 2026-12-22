// The numbers page must open whatever the daily hello was sent: anyone can
// call /hello, and a word like "constructor", which every plain object
// answers to, once passed for a Bible's or a voice's name and broke the page
// (with the reports waiting on it). Against a real in-memory SQLite database
// with every migration applied.
import { beforeEach, describe, expect, it } from 'vitest'
import worker, { type Env } from './index'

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

let sql: Sqlite, env: Env
const ctx = { waitUntil() {} } as unknown as ExecutionContext
const hello = (q: string) => worker.fetch(new Request(`https://sync.example/hello?${q}`, { headers: { Origin: 'https://example.com' } }), env, ctx)
const stats = () => worker.fetch(new Request('https://sync.example/stats', { method: 'POST', body: new URLSearchParams({ key: 'word' }) }), env, ctx)
const kinds = (like: string) => (sql.prepare('SELECT kind FROM hello WHERE kind LIKE ? ORDER BY kind').all(like) as { kind: string }[]).map(r => r.kind)

beforeEach(() => {
  sql = new DatabaseSync(':memory:')
  const dir = 'worker/migrations/'
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) sql.exec(readFileSync(dir + f, 'utf8'))
  env = { DB: d1(sql), RP_ID: 'example.com', RP_NAME: 'Test', ORIGINS: 'https://example.com', EMAIL_FROM: 'test@example.com', STATS_KEY: 'word' } as Env
})

describe('names sent with the daily hello, on the numbers page', () => {
  it('counts only the Bibles on the list as looked for', async () => {
    expect((await hello('bible=KJV&lk=niv,constructor,toString,__proto__')).status).toBe(200)
    expect(kinds('looked:%')).toEqual(['looked:niv'])
    const res = await stats()
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('NIV 1')
  })
  it('opens with a voice called like something every object has', async () => {
    expect((await hello('bible=KJV&am=listen&as=constructor,hays')).status).toBe(200)
    const res = await stats()
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('Barry Hays (BSB)')
  })
  it('opens again where such a name was already counted', async () => {
    const day = new Date().toISOString().slice(0, 10)
    sql.prepare("INSERT INTO hello (period, kind, n) VALUES (?, 'bible:KJV', 1), (?, 'looked', 1), (?, 'looked:constructor', 1)").run(day, day, day)
    expect((await stats()).status).toBe(200)
  })
})
