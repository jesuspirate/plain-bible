// Adding a passkey to an account needs its sign-in to the end: a device
// signed out after asking for the challenge can't leave a passkey behind.
import { beforeEach, describe, expect, it } from 'vitest'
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

const ORIGIN = 'https://example.com'
let sql: Sqlite, env: Env
const post = async (path: string, body: unknown, token?: string) => {
  const res = await worker.fetch(new Request(`https://sync.example${path}`, {
    method: 'POST', body: JSON.stringify(body),
    headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  }), env, { waitUntil() {} } as unknown as ExecutionContext)
  return { status: res.status, body: await res.json() as { token?: string; added?: boolean; challengeId: string; options: { challenge: string } } }
}
const digest = async (b: Uint8Array<ArrayBuffer>) => new Uint8Array(await crypto.subtle.digest('SHA-256', b))
const text = (s: string) => Uint8Array.from(new TextEncoder().encode(s))

/** What a new passkey answers to `challenge` (no attestation). */
async function made(challenge: string) {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair
  const point = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey) as ArrayBuffer)
  const id = crypto.getRandomValues(new Uint8Array(16))
  // The public key as COSE: EC2, ES256, P-256, x, y.
  const cose = [0xa5, 1, 2, 3, 0x26, 0x20, 1, 0x21, 0x58, 32, ...point.slice(1, 33), 0x22, 0x58, 32, ...point.slice(33)]
  // Domain, flags (present, with a key), count, maker, id, key.
  const auth = [...await digest(text('example.com')), 0x41, 0, 0, 0, 0, ...new Array<number>(16).fill(0), 0, 16, ...id, ...cose]
  const word = (s: string) => [0x60 + s.length, ...text(s)]
  const attestation = [0xa3, ...word('fmt'), ...word('none'), ...word('attStmt'), 0xa0, ...word('authData'), 0x58, auth.length, ...auth]
  return {
    id: b64url.encode(id), rawId: b64url.encode(id), type: 'public-key', clientExtensionResults: {},
    response: {
      clientDataJSON: b64url.encode(text(JSON.stringify({ type: 'webauthn.create', challenge, origin: ORIGIN }))),
      attestationObject: b64url.encode(new Uint8Array(attestation)),
    },
  }
}
const ask = async (token?: string) => {
  const { body } = await post('/auth/register/options', {}, token)
  return { challengeId: body.challengeId, response: await made(body.options.challenge) }
}
const passkeys = (user: string) => sql.prepare('SELECT id FROM credentials WHERE user_id = ?').all(user).length

beforeEach(async () => {
  sql = new DatabaseSync(':memory:')
  const dir = 'worker/migrations/'
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) sql.exec(readFileSync(dir + f, 'utf8'))
  env = { DB: d1(sql), RP_ID: 'example.com', RP_NAME: 'Test', ORIGINS: ORIGIN, EMAIL_FROM: 'test@example.com' } as Env
  const now = Date.now()
  for (const u of ['u1', 'u2']) sql.prepare('INSERT INTO users (id, created) VALUES (?, ?)').run(u, now)
  for (const [token, user] of [['mine', 'u1'], ['lost', 'u1'], ['other', 'u2']]) {
    sql.prepare('INSERT INTO sessions (token_hash, user_id, created, expires) VALUES (?, ?, ?, ?)').run(b64url.encode(await digest(text(token))), user, now, now + 86_400_000)
  }
})

describe('adding a passkey', () => {
  it('works while signed in, and a new account needs no sign-in', async () => {
    const added = await post('/auth/register/verify', await ask('mine'), 'mine')
    expect([added.status, added.body.added]).toEqual([200, true])
    expect(passkeys('u1')).toBe(1)
    const fresh = await post('/auth/register/verify', await ask())
    expect(fresh.status).toBe(200)
    expect(fresh.body.token).toBeTruthy()
  })
  it('is refused to a device signed out since it asked', async () => {
    const withToken = await ask('lost'), without = await ask('lost')
    expect((await post('/auth/logout/others', {}, 'mine')).status).toBe(200)
    expect((await post('/auth/register/verify', withToken, 'lost')).status).toBe(401)
    expect((await post('/auth/register/verify', without)).status).toBe(401)
    expect(passkeys('u1')).toBe(0)
  })
  it('is refused with the sign-in of another account', async () => {
    expect((await post('/auth/register/verify', await ask('mine'), 'other')).status).toBe(400)
    expect(passkeys('u1') + passkeys('u2')).toBe(0)
  })
})
