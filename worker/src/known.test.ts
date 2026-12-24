// What the daily hello may add: only names the app has, a bounded number of
// app versions, and only so many a minute from one connection. Anyone can call
// /hello, so without this made-up names could add rows without end. Against a
// real in-memory SQLite database with every migration applied.
import { beforeEach, describe, expect, it } from 'vitest'
import worker, { type Env } from './index'
import { VERSIONS_A_DAY } from './known'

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
const hello = (q: string, ip = '203.0.113.7') => worker.fetch(new Request(`https://sync.example/hello?${q}`, { headers: { Origin: 'https://example.com', 'CF-Connecting-IP': ip } }), env, ctx)
const count = (kind: string) => (sql.prepare('SELECT SUM(n) AS n FROM hello WHERE kind = ?').get(kind) as { n: number | null }).n ?? 0
const rows = (like = '%') => (sql.prepare('SELECT COUNT(*) AS n FROM hello WHERE kind LIKE ?').get(like) as { n: number }).n
const minute = (ago: number) => new Date(Date.now() - ago * 60_000).toISOString().slice(0, 16)

beforeEach(() => {
  sql = new DatabaseSync(':memory:')
  const dir = 'worker/migrations/'
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) sql.exec(readFileSync(dir + f, 'utf8'))
  env = { DB: d1(sql), RP_ID: 'example.com', RP_NAME: 'Test', ORIGINS: 'https://example.com', EMAIL_FROM: 'test@example.com' } as Env
})

describe('names the daily hello is counted under', () => {
  it('knows the Bibles and voices the app names itself', () => {
    const src = readFileSync('scripts/build_data.py', 'utf8')
    const bibles = JSON.parse(readFileSync('worker/src/bibles.json', 'utf8')) as Record<string, string>
    const ebible = src.slice(src.indexOf('\nEBIBLE = {'), src.indexOf('\n}', src.indexOf('\nEBIBLE = {')))
    const ids = [...ebible.matchAll(/^ {4}"(\w+)": \("[^"]+", "([a-z-]+)"/gm)]
    expect(ids.length).toBeGreaterThan(40)
    for (const [, id, lang] of ids) expect(bibles[id], id).toBe(lang)
    for (const id of ['BSB', 'KJV', 'LSG', 'OSHB', 'GEZ', 'EthEn', 'EthFr', 'EthExtraEn']) expect(bibles).toHaveProperty(id)
  })
  it('counts real ones as before', async () => {
    const av = `${minute(60)}-abc1234`
    expect((await hello(`bible=arb_vd&lang=zh-hant&av=${av}&pr=2&am=listen&as=tresor,voice&ab=LSG&al=fr,cop-sa`)).status).toBe(200)
    for (const k of ['day', 'bible:arb_vd', 'lang:zh-hant', `app:${av}`, 'didin:arb_vd:pr', 'heardby:tresor', 'heardby:voice', 'heardin:LSG', 'heardlang:fr', 'heardlang:cop-sa']) expect(count(k), k).toBe(1)
    expect(count('totalin:arb_vd:pr')).toBe(2)
  })
  it('leaves made-up ones out, and still counts the device', async () => {
    for (let i = 0; i < 30; i++) expect((await hello(`bible=x${i}&lang=q${String.fromCharCode(97 + i % 26)}&pr=1&am=listen&as=v${i}&ab=b${i}&al=zz&av=2999-01-01T00:0${i % 10}`)).status).toBe(200)
    await hello('bible=constructor&av=2026-99-99T10:00')
    expect(count('day')).toBe(31)
    for (const like of ['bible:%', 'lang:%', 'app:%', 'didin:%', 'totalin:%', 'heardby:%', 'heardin:%', 'heardlang:%']) expect(rows(like), like).toBe(0)
  })
  it('counts each "still opening it" mark once, however often it is repeated', async () => {
    let writes = 0
    const db = env.DB, batch = db.batch.bind(db)
    env.DB = { prepare: db.prepare.bind(db), batch: (stmts: D1PreparedStatement[]) => { writes = stmts.length; return batch(stmts) } } as unknown as D1Database
    expect((await hello(`kept=${Array(4000).fill('7').join(',')},30`)).status).toBe(200)
    expect(writes).toBe(3)
    for (const k of ['day', 'kept:7', 'kept:30']) expect(count(k), k).toBe(1)
  })
  it('counts only so many different app versions a day, and those it has go on counting', async () => {
    const real = `${minute(1)}-abc1234`
    await hello(`av=${real}`)
    for (let i = 0; i < VERSIONS_A_DAY + 20; i++) await hello(`av=${minute(100 + i)}`)
    expect(rows('app:%')).toBe(VERSIONS_A_DAY)
    await hello(`av=${real}`)
    expect(count(`app:${real}`)).toBe(2)
  })
})

describe('hellos from one connection', () => {
  it('stops past the limit, without the address, and only that connection', async () => {
    const seen = new Map<string, number>()
    env.HELLO_LIMIT = { limit: async ({ key }: { key: string }) => { seen.set(key, (seen.get(key) ?? 0) + 1); return { success: seen.get(key)! <= 3 } } } as RateLimit
    const got: number[] = []
    for (let i = 0; i < 5; i++) got.push((await hello('lang=en')).status)
    expect(got).toEqual([200, 200, 200, 429, 429])
    expect((await hello('lang=en', '198.51.100.9')).status).toBe(200)
    expect(count('day')).toBe(4)
    expect([...seen.keys()].join()).not.toMatch(/203\.0|198\.51/)
  })
  it('counts as usual when the limiter fails', async () => {
    env.HELLO_LIMIT = { limit: async () => { throw new Error('down') } } as unknown as RateLimit
    expect((await hello('lang=en')).status).toBe(200)
    expect(count('day')).toBe(1)
  })
})
