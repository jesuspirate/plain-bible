// A circle prayer's audio may not grow past the size it declared: the
// circle's limit counts declared sizes. With the audio kept in R2, a piece
// sent too big must not stay there behind a row that counts a smaller one.
import { beforeEach, describe, expect, it } from 'vitest'
import worker, { type Env } from './index'

// Node's own modules, loaded by name so the worker's typecheck stays on
// Workers types alone (Node's types would let index.ts use Node globals).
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

type Value = string | number | bigint | null | Uint8Array
// node:sqlite binds an empty blob as NULL, where D1 keeps it empty: an empty
// text stands in for it (LENGTH 0, and no bytes when read back).
const value = (v: unknown): Value =>
  v instanceof ArrayBuffer ? (v.byteLength ? new Uint8Array(v.slice(0)) : '') : typeof v === 'boolean' ? (v ? 1 : 0) : v === undefined ? null : v as Value

/** Enough of D1 over node:sqlite to run the circle routes. */
function d1(sql: Sqlite) {
  const statement = (query: string, args: Value[] = []) => ({
    bind: (...a: unknown[]) => statement(query, a.map(value)),
    first: async () => (sql.prepare(query).get(...args) as Record<string, unknown> | undefined) ?? null,
    all: async () => ({ results: sql.prepare(query).all(...args) }),
    run: async () => ({ meta: { changes: Number(sql.prepare(query).run(...args).changes) } }),
  })
  return {
    prepare: (query: string) => statement(query),
    batch: async (list: ReturnType<typeof statement>[]) => {
      sql.exec('BEGIN')
      try { const out = []; for (const s of list) out.push(await s.run()); sql.exec('COMMIT'); return out } catch (e) { sql.exec('ROLLBACK'); throw e }
    },
  }
}

/** Enough of an R2 bucket. */
function r2() {
  const objects = new Map<string, Uint8Array>()
  return {
    objects,
    put: async (key: string, data: ArrayBuffer) => { objects.set(key, new Uint8Array(data.slice(0))) },
    get: async (key: string) => {
      const b = objects.get(key)
      return b ? { arrayBuffer: async () => b.slice().buffer } : null
    },
    delete: async (keys: string | string[]) => { for (const k of [keys].flat()) objects.delete(k) },
    list: async ({ prefix }: { prefix: string }) => ({ objects: [...objects.keys()].filter(k => k.startsWith(prefix)).map(key => ({ key })), truncated: false }),
  }
}

const CIRCLE = 'circle-test-1', ITEM = 'item-test-01', TOKEN = 'token-of-member-one'
let sql: Sqlite, bucket: ReturnType<typeof r2>, env: Env, waits: Promise<unknown>[]

async function call(method: string, path: string, body?: BodyInit) {
  const ctx = { waitUntil: (p: Promise<unknown>) => { waits.push(p) }, passThroughOnException() {} }
  const res = await worker.fetch(new Request(`https://sync.test${path}`, { method, body, headers: { Authorization: `Bearer ${TOKEN}` } }), env, ctx as unknown as ExecutionContext)
  await Promise.all(waits.splice(0))
  return res
}
const chunk = (n: number, size: number) => call('PUT', `/circles/${CIRCLE}/items/${ITEM}/${n}`, new Uint8Array(size).fill(7))
const row = (n: number) => sql.prepare('SELECT size, LENGTH(data) AS len FROM circle_chunks WHERE circle_id = ? AND item = ? AND n = ?').get(CIRCLE, ITEM, n)
const key = (n: number) => `circle-audio/${CIRCLE}/${ITEM}/${n}`

beforeEach(async () => {
  sql = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false })
  const dir = new URL('../migrations/', here)
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) sql.exec(readFileSync(new URL(f, dir), 'utf8'))
  bucket = r2()
  waits = []
  env = { DB: d1(sql), AUDIO: bucket, ORIGINS: '', RP_ID: 'sync.test', RP_NAME: 'test', EMAIL_FROM: '' } as unknown as Env
  const now = Date.now()
  sql.prepare('INSERT INTO users (id, created) VALUES (?, ?)').run('u1', now)
  sql.prepare('INSERT INTO sessions (token_hash, user_id, created, expires) VALUES (?, ?, ?, ?)')
    .run(await sha256(TOKEN), 'u1', now, now + 86_400_000)
  sql.prepare('INSERT INTO circles (id, name, created) VALUES (?, ?, ?)').run(CIRCLE, 'sealed-name', now)
  sql.prepare('INSERT INTO circle_members (circle_id, user_id, mid, wrapped, name, joined) VALUES (?, ?, ?, ?, ?, ?)').run(CIRCLE, 'u1', 'mid1', 'wrapped', 'me', now)
  // A prayer of two pieces that says it is 20 bytes in all.
  const made = await call('PUT', `/circles/${CIRCLE}/items/${ITEM}`, JSON.stringify({ body: 'sealed-body', chunks: 2, size: 20 }))
  expect(made.status).toBe(200)
})

describe('circle prayer audio in R2', () => {
  it('keeps a piece that fits, in R2, with its size on the row', async () => {
    expect((await chunk(0, 10)).status).toBe(200)
    expect(row(0)).toEqual({ size: 10, len: 0 })
    expect(bucket.objects.get(key(0))?.byteLength).toBe(10)
    const heard = await call('GET', `/circles/${CIRCLE}/items/${ITEM}/0`)
    expect((await heard.arrayBuffer()).byteLength).toBe(10)
  })

  it('a replacement too big for the declared size leaves nothing of itself in R2', async () => {
    expect((await chunk(0, 10)).status).toBe(200)
    expect((await chunk(0, 5000)).status).toBe(413)
    // Neither the oversized bytes nor a row standing for them stay.
    expect(bucket.objects.has(key(0))).toBe(false)
    expect(row(0)).toBeUndefined()
    expect((await call('GET', `/circles/${CIRCLE}/items/${ITEM}/0`)).status).toBe(404)
    // Sent again at its right size, the piece is whole again.
    expect((await chunk(0, 10)).status).toBe(200)
    expect(bucket.objects.get(key(0))?.byteLength).toBe(10)
    expect(row(0)).toEqual({ size: 10, len: 0 })
  })

  it('total R2 bytes never pass the declared size, however often too-big pieces are sent', async () => {
    expect((await chunk(0, 10)).status).toBe(200)
    expect((await chunk(1, 10)).status).toBe(200)
    for (let i = 0; i < 5; i++) {
      expect((await chunk(0, 1_000_000)).status).toBe(413)
      expect((await chunk(1, 1_000_000)).status).toBe(413)
      expect((await chunk(0, 10)).status).toBe(200)
    }
    const stored = [...bucket.objects.values()].reduce((s, b) => s + b.byteLength, 0)
    expect(stored).toBeLessThanOrEqual(20)
  })

  it('a too-big first piece is not kept either', async () => {
    expect((await chunk(0, 5000)).status).toBe(413)
    expect(bucket.objects.size).toBe(0)
    expect(row(0)).toBeUndefined()
  })

  it('a piece still held in the database keeps its bytes when a too-big one is refused', async () => {
    sql.prepare('INSERT INTO circle_chunks (circle_id, item, n, data, size) VALUES (?, ?, ?, ?, NULL)').run(CIRCLE, ITEM, 0, new Uint8Array(10).fill(3))
    expect((await chunk(0, 5000)).status).toBe(413)
    expect(bucket.objects.has(key(0))).toBe(false)
    const heard = new Uint8Array(await (await call('GET', `/circles/${CIRCLE}/items/${ITEM}/0`)).arrayBuffer())
    expect(heard.byteLength).toBe(10)
    expect(heard[0]).toBe(3)
  })
})

// A voice Pray for me: news once its audio is all there, and loud then, as
// a written one is (past the two-minute gap, with a sound). It used to go
// out as an ordinary quiet notice, which a notice just before could swallow.
describe('a voice Pray for me', () => {
  const VOICE = 'item-voice-01', PHONE = 'a'.repeat(64)
  let sent: { url: string; body: { aps: { sound?: string }; h?: number } }[]
  const realFetch = globalThis.fetch

  beforeEach(async () => {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair
    const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey) as ArrayBuffer)
    env = { ...env, APNS_KEY_ID: 'KEYID12345', APNS_KEY_P8: `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----` } as Env
    const now = Date.now()
    // The other member, whose phone has notifications on for the circle and
    // was told of something there a moment ago.
    sql.prepare('INSERT INTO users (id, created) VALUES (?, ?)').run('u2', now)
    sql.prepare('INSERT INTO circle_members (circle_id, user_id, mid, wrapped, name, joined) VALUES (?, ?, ?, ?, ?, ?)').run(CIRCLE, 'u2', 'mid2', 'wrapped', 'them', now)
    sql.prepare('INSERT INTO push_subs (endpoint, user_id, p256dh, auth, created) VALUES (?, ?, ?, ?, ?)').run('apns:' + PHONE, 'u2', 'production', 'apns', now)
    sql.prepare('INSERT INTO push_circles (endpoint, circle_id, sent) VALUES (?, ?, ?)').run('apns:' + PHONE, CIRCLE, now - 30_000)
    sent = []
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      sent.push({ url: String(url), body: JSON.parse(String(init.body)) })
      return new Response(null, { status: 200 })
    }) as typeof fetch
  })
  const restore = () => { globalThis.fetch = realFetch }

  it('rings loud once its audio is all there', async () => {
    try {
      const made = await call('PUT', `/circles/${CIRCLE}/items/${VOICE}`, JSON.stringify({ body: 'sealed-body', chunks: 2, size: 20, help: true }))
      expect(made.status).toBe(200)
      expect(sent).toHaveLength(0)
      expect((await call('PUT', `/circles/${CIRCLE}/items/${VOICE}/0`, new Uint8Array(10))).status).toBe(200)
      expect(sent).toHaveLength(0)
      expect((await call('PUT', `/circles/${CIRCLE}/items/${VOICE}/1`, new Uint8Array(10))).status).toBe(200)
      expect(sent).toHaveLength(1)
      expect(sent[0].url).toBe(`https://api.push.apple.com/3/device/${PHONE}`)
      expect(sent[0].body.h).toBe(1)
      expect(sent[0].body.aps.sound).toBe('default')
    } finally { restore() }
  })

  it('rings loud once, even when a piece is taken out and sent again', async () => {
    try {
      const path = `/circles/${CIRCLE}/items/${VOICE}`
      await call('PUT', path, JSON.stringify({ body: 'sealed-body', chunks: 1, size: 10, help: true }))
      for (let i = 0; i < 4; i++) {
        expect((await call('PUT', `${path}/0`, new Uint8Array(10))).status).toBe(200)
        expect((await call('PUT', `${path}/0`, new Uint8Array(5000))).status).toBe(413)
      }
      expect(sent.filter(s => s.body.h === 1)).toHaveLength(1)
    } finally { restore() }
  })

  it('rings loud at most three times in six hours, even when each request is deleted', async () => {
    const ask = async (i: number) => {
      const path = `/circles/${CIRCLE}/items/item-asked-0${i}`
      expect((await call('PUT', path, JSON.stringify({ body: 'sealed-body', chunks: 0, size: 0, help: true }))).status).toBe(200)
      expect((await call('DELETE', path)).status).toBe(200)
    }
    try {
      for (let i = 0; i < 8; i++) await ask(i)
      expect(sent.filter(s => s.body.h === 1)).toHaveLength(3)
      // Six hours later it may ring again, and the old count is gone.
      sql.prepare('UPDATE circle_loud SET at = at - ?').run(6 * 3_600_000)
      await ask(8)
      expect(sent.filter(s => s.body.h === 1)).toHaveLength(4)
      expect(sql.prepare('SELECT COUNT(*) AS n FROM circle_loud').get()).toEqual({ n: 1 })
    } finally { restore() }
  })

  it('an Open door leader is rung at most three times too, by one person deleting and asking again', async () => {
    try {
      sql.prepare('UPDATE circles SET leader = ? WHERE id = ?').run('u2', CIRCLE)
      for (let i = 0; i < 8; i++) {
        const path = `/circles/${CIRCLE}/requests/request-0${i}`
        expect((await call('PUT', path, JSON.stringify({ epk: 'epk', body: 'sealed-body', help: true }))).status).toBe(200)
        expect((await call('DELETE', path)).status).toBe(200)
      }
      expect(sent.filter(s => s.body.h === 1)).toHaveLength(3)
    } finally { restore() }
  })

  it('a test notice goes only to a phone the server has for this account, with what Apple said', async () => {
    const MINE = 'b'.repeat(64)
    const test = async () => await (await call('POST', '/push/test', JSON.stringify({ sub: { apns: MINE, env: 'production' }, text: 'It works' }))).json() as { known: boolean }
    try {
      // Not known for this account: nothing is sent.
      expect(await test()).toEqual({ known: false, circles: [], sent: false, status: null, reason: null })
      expect(sent).toHaveLength(0)
      sql.prepare('INSERT INTO push_subs (endpoint, user_id, p256dh, auth, created) VALUES (?, ?, ?, ?, ?)').run('apns:' + MINE, 'u1', 'production', 'apns', Date.now())
      sql.prepare('INSERT INTO push_circles (endpoint, circle_id) VALUES (?, ?)').run('apns:' + MINE, CIRCLE)
      expect(await test()).toEqual({ known: true, circles: [CIRCLE], sent: true, status: 200, reason: null })
      expect(sent).toHaveLength(1)
      expect(sent[0].url).toBe(`https://api.push.apple.com/3/device/${MINE}`)
      // Another account's phone is never sent to.
      sql.prepare('UPDATE push_subs SET user_id = ? WHERE endpoint = ?').run('u2', 'apns:' + MINE)
      expect((await test()).known).toBe(false)
      expect(sent).toHaveLength(1)
    } finally { restore() }
  })

  it('a voice prayer without Pray for me stays quiet, and waits out the gap', async () => {
    try {
      await call('PUT', `/circles/${CIRCLE}/items/${VOICE}`, JSON.stringify({ body: 'sealed-body', chunks: 1, size: 10 }))
      await call('PUT', `/circles/${CIRCLE}/items/${VOICE}/0`, new Uint8Array(10))
      expect(sent).toHaveLength(0)
    } finally { restore() }
  })
})
