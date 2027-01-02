// Removing a Fedi app's Nostr key signs that app out, as removing a passkey
// does: it can't keep reading the account with the sign-in it already had.
import { beforeEach, describe, expect, it } from 'vitest'
import { schnorr } from '@noble/curves/secp256k1.js'
import { nostrEventId, NOSTR_KIND } from './nostr'
import worker, { b64url, type Env } from './index'

interface Sqlite {
  exec(sql: string): void
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } }
}
const node = (name: string) => import(name)
const { DatabaseSync } = await node('node:sqlite') as { DatabaseSync: new (path: string) => Sqlite }
const { readFileSync, readdirSync } = await node('node:fs') as { readFileSync(p: string, e: string): string; readdirSync(p: string): string[] }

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

const ORIGIN = 'https://example.com', HOST = 'https://sync.example'
let sql: Sqlite, env: Env
const call = async (method: string, path: string, token?: string, body?: unknown) => {
  const res = await worker.fetch(new Request(HOST + path, {
    method, ...(body ? { body: JSON.stringify(body) } : {}),
    headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  }), env, { waitUntil() {} } as unknown as ExecutionContext)
  return { status: res.status, body: await res.json() as { token: string; added?: boolean; challengeId: string; challenge: string } }
}
const toHex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
const fedi = () => { const secret = schnorr.utils.randomSecretKey(); return { secret, pubkey: toHex(schnorr.getPublicKey(secret)) } }
/** Signs in with a Nostr key, or adds it to the account of `token`. */
async function nostr(key: ReturnType<typeof fedi>, token?: string) {
  const { challengeId, challenge } = (await call('POST', '/auth/nostr/options')).body
  const e = { pubkey: key.pubkey, created_at: Math.floor(Date.now() / 1000), kind: NOSTR_KIND, content: '',
    tags: [['u', HOST + '/auth/nostr/verify'], ['method', 'POST'], ['challenge', challenge]] }
  const id = await nostrEventId(e)
  const sig = toHex(schnorr.sign(Uint8Array.from(id.match(/../g)!, b => parseInt(b, 16)), key.secret))
  return call('POST', '/auth/nostr/verify', token, { challengeId, event: { ...e, id, sig } })
}
const account = async (token: string) => (await call('GET', '/account', token)).status

beforeEach(() => {
  sql = new DatabaseSync(':memory:')
  const dir = 'worker/migrations/'
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) sql.exec(readFileSync(dir + f, 'utf8'))
  env = { DB: d1(sql), RP_ID: 'example.com', RP_NAME: 'Test', ORIGINS: ORIGIN, EMAIL_FROM: 'test@example.com' } as Env
})

describe('removing a Nostr key', () => {
  it('signs out the app that came in with it, and nobody else', async () => {
    const mine = fedi(), lost = fedi(), other = fedi()
    const here = (await nostr(mine)).body.token
    expect((await nostr(lost, here)).body.added).toBe(true)
    const there = (await nostr(lost)).body.token, stranger = (await nostr(other)).body.token
    expect([await account(here), await account(there), await account(stranger)]).toEqual([200, 200, 200])

    expect((await call('DELETE', '/auth/nostr', here, { pubkey: lost.pubkey })).status).toBe(200)
    expect([await account(here), await account(there), await account(stranger)]).toEqual([200, 401, 200])
  })
  it('signs out the app that made the account with it', async () => {
    const first = fedi(), second = fedi()
    const made = (await nostr(first)).body.token
    await nostr(second, made)
    const now = (await nostr(second)).body.token
    expect((await call('DELETE', '/auth/nostr', now, { pubkey: first.pubkey })).status).toBe(200)
    expect([await account(now), await account(made)]).toEqual([200, 401])
  })
  it('keeps the one removing it signed in, even when it came in with that key', async () => {
    const first = fedi(), second = fedi()
    const here = (await nostr(first)).body.token
    await nostr(second, here)
    expect((await call('DELETE', '/auth/nostr', here, { pubkey: first.pubkey })).status).toBe(200)
    expect(await account(here)).toBe(200)
  })
  it('is refused for a key of another account', async () => {
    const a = fedi(), b = fedi()
    const mine = (await nostr(a)).body.token, theirs = (await nostr(b)).body.token
    expect((await call('DELETE', '/auth/nostr', mine, { pubkey: b.pubkey })).status).toBe(404)
    expect(await account(theirs)).toBe(200)
  })
})
