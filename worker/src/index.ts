// My Quiet Bible sync: accounts you sign in to with a passkey or a code sent by
// email, and one small JSON document per account (highlights, bookmarks,
// settings). No passwords, no tracking, and email addresses are never
// stored, only a fingerprint of them. The app works fully without it.
import { startDailyPost } from './daily'
import { byVersion } from './versions'
import { originAllowed, passkeyDomain } from './origins'
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server'
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server'
import { send, vapidPublic, type PushAnswer, type Subscription, type Vapid } from './push'
import { APNS_PREFIX, APNS_TOKEN, isApnsEnv, sendApns, type Apns, apnsBody } from './apns'
import { checkNostrEvent, NOSTR_WRAP } from './nostr'
import { plainBookName } from '../../src/lib/bookList'
import { suggestionMail } from './suggest'
import { CARD_ID, CARD_MAX, cardId, isCard } from './card'
import { litCountries, MAP_DAYS, MAP_FLOOR, prayedIn } from './world'
import { hasMarks } from './hasMarks'
import { isAppLang, isAppVersion, isBible, isBibleLang, VERSIONS_A_DAY } from './known'
import { cleanVersions, LIVE_CODE, newCode, SCREEN_HANDLE } from './live'
export { LiveRoom, LiveScreen, LivePair } from './live'

export interface Env {
  DB: D1Database
  RP_ID: string
  RP_NAME: string
  ORIGINS: string
  /** Email sign-in is on when both are set (see EMAIL_FROM). */
  RESEND_API_KEY?: string
  EMAIL_SECRET?: string
  EMAIL_FROM: string
  /** Where report notices go. Unset: hello@myquietbible.com. A secret, so no
   *  personal address is ever in the code. */
  REPORT_EMAIL?: string
  /** Notifications are on when set: the service's P-256 key as JWK (made
   *  once by the deploy script, then never changed, or every device would
   *  have to turn notifications on again). */
  VAPID_KEY?: string
  /** Notifications in the App Store iPhone app are on when both are set:
   *  an APNs key from developer.apple.com (the whole .p8 text) and its Key ID. */
  APNS_KEY_P8?: string
  APNS_KEY_ID?: string
  /** The private numbers page (/stats?key=…) is on when this is set. */
  STATS_KEY?: string
  /** The maker's own sign-in email. When set, the numbers page shows one of
   *  that account's bookmarks under its title, a new one each time. Only that
   *  one account is ever read. */
  STATS_EMAIL?: string
  /** The daily verse on X starts at 6:30 AM New York time when set: a
   *  GitHub fine-grained token for jesuspirate/plain-bible with only
   *  "Actions: read and write", used to start the posting job (see
   *  wrangler.toml [triggers] and .github/workflows/social.yml). */
  SOCIAL_DISPATCH_TOKEN?: string
  /** Recorded Bible readings the app serves itself (/audio/…), when the
   *  account has R2 storage (scripts/deploy_sync.sh). Verse pictures for
   *  shared links' cards live there too, under cards/ (card.ts). */
  AUDIO?: R2Bucket
  /** Live sermon rooms (live.ts), one per 4-digit code. */
  LIVE?: DurableObjectNamespace
  /** Church screens (live.ts): one per screen, and the 4 digits it shows while waiting. */
  LIVE_SCREEN?: DurableObjectNamespace
  LIVE_PAIR?: DurableObjectNamespace
  /** How many daily hellos one connection may send a minute (wrangler.toml). */
  HELLO_LIMIT?: RateLimit
}

const DAY = 86_400_000
const SESSION_DAYS = 365
const CHALLENGE_MS = 5 * 60_000
const MAX_BODY = 2_000_000
// Prayers: encrypted audio, sent in chunks that each fit in a row.
const CHUNK_MAX = 1_100_000
const MAX_CHUNKS = 64
const PRAYER_QUOTA = 300_000_000
// Device links: a sign-in (and the prayer key) for another device, packed
// and encrypted there. The whole-device moves from the old address ended,
// so a link is a few kilobytes and lives an hour.
const MOVE_ID = /^[A-Za-z0-9_-]{22}$/
const MOVE_MAX_CHUNKS = 2
const MOVE_CHUNK_MAX = 100_000
const LINK_HOURS = 1
// Anyone may leave one, so keep that small: per network address, and in all.
const MOVE_CHUNKS_PER_IP = 10
const MOVE_BYTES_PER_IP = 500_000
const MOVE_BYTES_TOTAL = 20_000_000

class HttpError extends Error {
  constructor(public status: number, message: string, public extra?: object) { super(message) }
}

// ---------------------------------------------------------------------------
// Encoding and crypto helpers

export const b64url = {
  encode(bytes: Uint8Array): string {
    let s = ''
    for (const b of bytes) s += String.fromCharCode(b)
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  },
  decode(s: string): Uint8Array<ArrayBuffer> {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))
    return Uint8Array.from(bin, c => c.charCodeAt(0))
  },
}
const random = (n: number) => b64url.encode(crypto.getRandomValues(new Uint8Array(n)))
async function sha256(s: string) {
  return b64url.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))))
}
/** Group IPv6 addresses by their /64 prefix so privacy-extension rotations
 *  share one rate-limit bucket. */
function normIp(raw: string): string {
  if (!raw.includes(':')) return raw
  const [head, tail] = raw.toLowerCase().split('::')
  const h = head ? head.split(':') : []
  const t = tail !== undefined ? (tail ? tail.split(':') : []) : []
  const groups = tail !== undefined ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h
  return groups.slice(0, 4).map(g => g.padStart(4, '0')).join(':') + '::/64'
}
/** Who's asking, for limits only: a keyed fingerprint of the network address,
 *  never the address itself. */
async function ipKey(req: Request, env?: Env) {
  const ip = normIp(req.headers.get('CF-Connecting-IP') ?? 'unknown')
  if (env?.EMAIL_SECRET) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.EMAIL_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    return b64url.encode(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('ip:' + ip)))).slice(0, 22)
  }
  return (await sha256('ip:' + ip)).slice(0, 22)
}

/** Counts one more request against its limits, or gives null when one of them
 *  is reached. The check and the write are one statement, so requests sent
 *  side by side can't all slip under. `is`: whose; a limit with no `by` is for
 *  everyone together. Answers with the way to take it back out. */
async function countOne(db: D1Database, table: 'email_sends' | 'suggest_sends' | 'card_sends' | 'live_claims', is: Record<string, string>, now: number,
  limits: { by?: string; ms: number; max: number }[]) {
  const cols = Object.keys(is), args: (string | number)[] = [...Object.values(is), now]
  const arg = (v: number) => `?${args.push(v)}`
  const room = limits.map(l => `(SELECT COUNT(*) FROM ${table} WHERE ${l.by ? `${l.by} = ?${cols.indexOf(l.by) + 1} AND ` : ''}at > ${arg(now - l.ms)}) < ${arg(l.max)}`)
  const row = await db.prepare(`INSERT INTO ${table} (${cols.join(', ')}, at) SELECT ${[...cols, 'at'].map((_, i) => `?${i + 1}`).join(', ')}
    WHERE ${room.join(' AND ')} RETURNING rowid AS id`).bind(...args).first<{ id: number }>()
  return row && { undo: () => db.prepare(`DELETE FROM ${table} WHERE rowid = ?`).bind(row.id).run() }
}

// ---------------------------------------------------------------------------
// HTTP plumbing

function cors(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get('Origin') ?? ''
  if (!allowed(env, origin)) return {}
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Expose-Headers': 'X-Study-Time',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}
const origins = (env: Env) => env.ORIGINS.split(',').map(s => s.trim()).filter(Boolean)
const allowed = (env: Env, origin: string) => originAllowed(origins(env), origin)
/** The calling address and its passkey domain. Passkeys belong to one
 *  domain, so the old and new addresses each have their own; both sign in
 *  to the same accounts. */
function site(req: Request, env: Env) {
  const origin = req.headers.get('Origin') ?? ''
  if (!allowed(env, origin)) return { origin: origins(env), rpID: env.RP_ID }
  return { origin, rpID: passkeyDomain(new URL(origin).hostname, env.RP_ID) }
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

async function readJson<T>(req: Request): Promise<T> {
  const text = await req.text()
  if (text.length > MAX_BODY) throw new HttpError(413, 'Too large')
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw new HttpError(400, 'Invalid JSON') }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new HttpError(400, 'Invalid JSON')
  return parsed as T
}

async function session(req: Request, env: Env): Promise<string> {
  const m = /^Bearer (\S+)$/.exec(req.headers.get('Authorization') ?? '')
  if (!m) throw new HttpError(401, 'Not signed in')
  const row = await env.DB.prepare('SELECT user_id FROM sessions WHERE token_hash = ? AND expires > ?')
    .bind(await sha256(m[1]), Date.now()).first<{ user_id: string }>()
  if (!row) throw new HttpError(401, 'Not signed in')
  return row.user_id
}

/** A sign-in made with a passkey remembers which one, for "This one", and one
 *  made with a Nostr key which key ("nostr:<pubkey>"): removing either signs out
 *  the devices that came in with it. */
async function newSession(env: Env, userId: string, credId: string | null = null) {
  const token = random(32), now = Date.now()
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, created, expires, cred_id) VALUES (?, ?, ?, ?, ?)')
    .bind(await sha256(token), userId, now, now + SESSION_DAYS * DAY, credId).run()
  return token
}

const bearer = (req: Request) => /^Bearer (\S+)$/.exec(req.headers.get('Authorization') ?? '')?.[1]

/** Password managers that say who they are when a passkey is made (its
 *  AAGUID), for the passkey's first name. Others start unnamed. */
const KNOWN: Record<string, string> = {
  'fbfc3007-154e-4ecc-8c0b-6e020557d7bd': 'iCloud Keychain',
  'dd4ec289-e01d-41c9-bb89-70fa845d4bf2': 'iCloud Keychain',
  'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4': 'Google Password Manager',
  'adce0002-35bc-c60a-648b-0b25f1f05503': 'Chrome',
  'd548826e-79b4-db40-a3d8-11116f7e8349': 'Bitwarden',
  'bada5566-a7aa-401f-bd96-45619a55120d': '1Password',
  'b84e4048-15dc-4dd0-8640-f4f60813c8af': 'NordPass',
  '531126d6-e717-415c-9320-3d9aa6981239': 'Dashlane',
  '50726f74-6f6e-5061-7373-50726f746f6e': 'Proton Pass',
  'fdb141b2-5d84-443e-8a35-4698c205a502': 'KeePassXC',
  '53414d53-554e-4700-0000-000000000000': 'Samsung Pass',
  '08987058-cadc-4b81-b6e1-30de50dcbe96': 'Windows Hello',
  '9ddd1817-af5a-4672-a2b9-3e3dd95000a9': 'Windows Hello',
  '6028b017-b1d4-4c02-b4b3-afcdafc96bb2': 'Windows Hello',
}
const NAME_MAX = 40

/** Checks a passkey's answer to a sign-in challenge, and notes its use. */
async function assertion(env: Env, body: { challengeId: string; response: AuthenticationResponseJSON }, origin: string | string[], rpID: string) {
  const ch = await takeChallenge(env, body.challengeId, 'webauthn')
  if (typeof body.response?.id !== 'string' || !body.response.id) throw new HttpError(400, 'Bad request')
  const cred = await env.DB.prepare('SELECT id, user_id, public_key, counter, transports FROM credentials WHERE id = ?')
    .bind(body.response.id).first<{ id: string; user_id: string; public_key: string; counter: number; transports: string | null }>()
  if (!cred) throw new HttpError(404, 'This passkey is not linked to an account. It may have been deleted.')
  const v = await verifyAuthenticationResponse({
    response: body.response, expectedChallenge: ch.challenge,
    expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: false,
    credential: { id: cred.id, publicKey: b64url.decode(cred.public_key), counter: cred.counter, transports: cred.transports ? JSON.parse(cred.transports) : undefined },
  }).catch(e => { throw new HttpError(400, String(e.message || e)) })
  if (!v.verified) throw new HttpError(400, 'Passkey could not be verified')
  await env.DB.prepare('UPDATE credentials SET counter = ?, last_used = ?, rp_id = ? WHERE id = ?')
    .bind(v.authenticationInfo.newCounter, Date.now(), rpID, cred.id).run()
  return cred
}

const NOSTR_CHALLENGE = 'nostr:'
async function takeChallenge(env: Env, id: unknown, kind: 'webauthn' | 'nostr' = 'webauthn') {
  if (typeof id !== 'string') throw new HttpError(400, 'Missing challenge')
  const row = await env.DB.prepare('DELETE FROM challenges WHERE id = ? RETURNING challenge, user_id, expires')
    .bind(id).first<{ challenge: string; user_id: string | null; expires: number }>()
  if (!row || row.expires < Date.now()) throw new HttpError(400, 'Challenge expired, please try again')
  const isNostr = row.challenge.startsWith(NOSTR_CHALLENGE)
  if ((kind === 'nostr') !== isNostr) throw new HttpError(400, 'Bad challenge')
  return isNostr ? { ...row, challenge: row.challenge.slice(NOSTR_CHALLENGE.length) } : row
}

async function saveChallenge(env: Env, challenge: string, userId: string | null, kind: 'webauthn' | 'nostr' = 'webauthn') {
  const id = random(16), now = Date.now()
  const stored = kind === 'nostr' ? NOSTR_CHALLENGE + challenge : challenge
  await env.DB.batch([
    env.DB.prepare('DELETE FROM challenges WHERE expires < ?').bind(now),
    env.DB.prepare('INSERT INTO challenges (id, challenge, user_id, expires) VALUES (?, ?, ?, ?)').bind(id, stored, userId, now + CHALLENGE_MS),
  ])
  return id
}

// ---------------------------------------------------------------------------
// Email sign-in: a 6-digit code to type into the app. A code rather than a
// link, because on iPhone a link opens Safari, not the Home Screen app, and
// the two keep separate storage.

const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/
const CODE_MINUTES = 15
const CODE_TRIES = 5
const SENDS_PER_HOUR = 5
// From one network address, so a few people can't use up the day's sends
// below and switch email sign-in off for everyone.
const IP_SENDS_PER_HOUR = 6
const IP_SENDS_PER_DAY = 12
// Resend's free plan sends up to 100 a day.
const SENDS_PER_DAY = 90

const emailOn = (env: Env) => !!(env.RESEND_API_KEY && env.EMAIL_SECRET)
function cleanEmail(v: unknown) {
  const e = typeof v === 'string' ? v.trim().toLowerCase() : ''
  if (e.length > 254 || !EMAIL.test(e)) throw new HttpError(400, 'That doesn’t look like an email address.')
  return e
}
/** A keyed fingerprint, so a copy of the database doesn't reveal addresses. */
async function emailHash(env: Env, email: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.EMAIL_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64url.encode(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(email))))
}
/** On 2026-11-20 a deploy replaced EMAIL_SECRET by mistake, so addresses saved
 *  before then stopped matching, and signing in by email made a new, empty
 *  account instead. Such an account (made since then, with no passkey, Fedi
 *  key, or saved content) gives its address up when the person proves the
 *  address again from their real account (Settings → Account → Change email). */
const EMAIL_SECRET_RESET = Date.UTC(2026, 10, 20, 16, 59)
async function strayEmailAccount(env: Env, userId: string) {
  const [user, cred, nostr] = await Promise.all([
    env.DB.prepare('SELECT created FROM users WHERE id = ?').bind(userId).first<{ created: number }>(),
    env.DB.prepare('SELECT 1 FROM credentials WHERE user_id = ?').bind(userId).first(),
    env.DB.prepare('SELECT 1 FROM nostr_keys WHERE user_id = ?').bind(userId).first(),
  ])
  if (!user || user.created < EMAIL_SECRET_RESET || cred || nostr) return false
  // Only an empty one: an account someone uses by email alone (highlights,
  // notes, prayers, circles, study pages) never loses its address this way.
  const [data, kept] = await Promise.all([
    env.DB.prepare('SELECT body FROM data WHERE user_id = ?').bind(userId).first<{ body: string }>(),
    env.DB.prepare(`SELECT 1 FROM prayer_parts WHERE user_id = ?1 UNION ALL SELECT 1 FROM circle_members WHERE user_id = ?1
      UNION ALL SELECT 1 FROM study_pages WHERE user_id = ?1 UNION ALL SELECT 1 FROM prayer_keys WHERE user_id = ?1 LIMIT 1`).bind(userId).first(),
  ])
  return !kept && !hasMarks(data?.body)
}

const emailHint = (email: string) => { const [name, domain] = email.split('@'); return `${name[0]}•••@${domain}` }

// The code email in the language the app is in (src/lib/sync.ts sends it).
const CODE_MAIL = {
  en: { subject: '{code} is your My Quiet Bible code', is: 'Your My Quiet Bible code is', type: 'Type it into the app to sign in. It works for {min} minutes.', ignore: 'If you didn’t ask for it, you can ignore this email.' },
  fr: { subject: '{code} est votre code My Quiet Bible', is: 'Votre code My Quiet Bible est', type: 'Saisissez-le dans l’application pour vous connecter. Il reste valable {min}\u00a0minutes.', ignore: 'Si vous ne l’avez pas demandé, vous pouvez ignorer cet e-mail.' },
  es: { subject: '{code} es tu código de My Quiet Bible', is: 'Tu código de My Quiet Bible es', type: 'Escríbelo en la app para iniciar sesión. Sirve durante {min} minutos.', ignore: 'Si no lo pediste, puedes ignorar este correo.' },
}

async function sendCode(env: Env, to: string, code: string, lang?: string) {
  const w = lang && Object.hasOwn(CODE_MAIL, lang) ? CODE_MAIL[lang as keyof typeof CODE_MAIL] : CODE_MAIL.en
  const type = w.type.replace('{min}', String(CODE_MINUTES))
  // Plain and link-free on purpose: mail filters trust short transactional
  // mail with a matching text part, and no tracking or links to judge.
  const text = `${w.is} ${code}\n\n${type}\n\n${w.ignore}\n\n— My Quiet Bible`
  const html = `<!doctype html><html lang="${lang && Object.hasOwn(CODE_MAIL, lang) ? lang : 'en'}"><head><meta charset="utf-8"><title>My Quiet Bible</title></head>
<body><div style="font-family:Georgia,serif;font-size:17px;line-height:1.5;color:#3b2f22">
<p>${w.is}</p><p style="font-size:32px;letter-spacing:6px;margin:8px 0 16px"><strong>${code}</strong></p>
<p>${type}</p>
<p style="color:#8a7a66;font-size:14px">${w.ignore}</p>
<p style="color:#8a7a66;font-size:14px">— My Quiet Bible</p></div></body></html>`
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: env.EMAIL_FROM, to: [to], subject: w.subject.replace('{code}', code), text, html,
      // Each code its own message, so Gmail doesn't fold new codes under old ones.
      headers: { 'X-Entity-Ref-ID': crypto.randomUUID() },
    }),
  }).catch(() => null)
  if (!res?.ok) {
    console.error('email not sent', res?.status, await res?.text().catch(() => ''))
    throw new HttpError(502, 'The email couldn’t be sent. Try again in a few minutes.')
  }
}

/** A note to the app's maker that something in a circle was reported.
 *  Never blocks the report: it's kept either way, on the /stats page. */
async function tellAboutReport(env: Env, what: string) {
  const text = `Someone reported this in a circle:\n\n${what}\n\nOpen the private stats page (/stats on the sync service) to remove it, take the person out of the circle, or keep it. Apple asks for an answer within 24 hours.\n\n— My Quiet Bible`
  await tellMaker(env, 'Something was reported in a circle', text)
}
const MAKER_MAIL_PER_DAY = 20
let makerMail = { day: '', n: 0 }
async function tellMaker(env: Env, subject: string, text: string) {
  if (!emailOn(env)) return
  const day = new Date().toISOString().slice(0, 10)
  if (makerMail.day !== day) makerMail = { day, n: 0 }
  if (makerMail.n >= MAKER_MAIL_PER_DAY) return
  makerMail.n++
  await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.EMAIL_FROM, to: [env.REPORT_EMAIL || 'hello@myquietbible.com'], subject, text }),
  }).then(r => { if (!r.ok) console.error('maker email', r.status) }, e => console.error('maker email', e))
}

// ---------------------------------------------------------------------------
// Suggestions: anyone, signed in or not, can write to the app's maker from
// Settings. It's sent by email (to REPORT_EMAIL) and never stored. A reply
// address only if the person types one, then Reply in the mail answers them.
// The app adds its version, kind of device and language, nothing else.

const SUGGEST_PER_HOUR = 3
const SUGGEST_PER_DAY = 5
// Kept well below Resend's 100/day free plan so suggestions can't crowd out sign-in codes.
const SUGGEST_ALL_PER_DAY = 20

async function suggestRoute(req: Request, env: Env) {
  if (!emailOn(env)) throw new HttpError(404, 'Suggestions aren’t set up yet.')
  if (!allowed(env, req.headers.get('Origin') ?? '')) throw new HttpError(403, 'Not from the app')
  const made = suggestionMail(await readJson(req))
  if (!made.ok) {
    if (made.why === 'empty') throw new HttpError(400, 'Write something first.')
    if (made.why === 'long') throw new HttpError(413, 'That’s a bit long. Please make it shorter.')
    throw new HttpError(400, 'That email address doesn’t look right.')
  }
  const { mail } = made
  const db = env.DB, now = Date.now(), ip = await ipKey(req, env)
  if (!await countOne(db, 'suggest_sends', { ip }, now, [{ by: 'ip', ms: HOUR, max: SUGGEST_PER_HOUR }, { by: 'ip', ms: DAY, max: SUGGEST_PER_DAY }, { ms: DAY, max: SUGGEST_ALL_PER_DAY }])) {
    throw new HttpError(429, 'Too many messages for now. Please try again tomorrow.')
  }
  await db.prepare('DELETE FROM suggest_sends WHERE at < ?').bind(now - DAY).run()
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: env.EMAIL_FROM, to: [env.REPORT_EMAIL || 'hello@myquietbible.com'], subject: mail.subject, text: mail.text,
      ...(mail.replyTo ? { reply_to: mail.replyTo } : {}),
    }),
  }).catch(() => null)
  if (!res?.ok) {
    console.error("report not sent", res?.status)
    throw new HttpError(502, 'It couldn’t be sent. Try again in a few minutes.')
  }
  return json({ ok: true })
}

async function emailStart(req: Request, env: Env) {
  if (!emailOn(env)) throw new HttpError(404, 'Email sign-in isn’t set up yet.')
  const adding = req.headers.has('Authorization') ? await session(req, env) : null
  const body = await readJson<{ email: string; lang?: string }>(req)
  const email = cleanEmail(body.email)
  const hash = await emailHash(env, email), now = Date.now(), db = env.DB, ip = await ipKey(req, env)
  if (!await countOne(db, 'email_sends', { hash, ip }, now, [{ by: 'hash', ms: HOUR, max: SENDS_PER_HOUR },
    { by: 'ip', ms: HOUR, max: IP_SENDS_PER_HOUR }, { by: 'ip', ms: DAY, max: IP_SENDS_PER_DAY }, { ms: DAY, max: SENDS_PER_DAY }])) {
    // Which limit it was, for the words.
    const [mine, here] = await Promise.all([
      db.prepare('SELECT COUNT(*) AS n FROM email_sends WHERE hash = ? AND at > ?').bind(hash, now - HOUR).first<{ n: number }>(),
      db.prepare('SELECT COUNT(*) AS n, COUNT(CASE WHEN at > ? THEN 1 END) AS h FROM email_sends WHERE ip = ? AND at > ?').bind(now - HOUR, ip, now - DAY).first<{ n: number; h: number }>(),
    ])
    if ((mine?.n ?? 0) >= SENDS_PER_HOUR) throw new HttpError(429, 'Several codes were already sent to this address. Use the newest one, or try again in an hour.')
    if ((here?.h ?? 0) >= IP_SENDS_PER_HOUR || (here?.n ?? 0) >= IP_SENDS_PER_DAY) throw new HttpError(429, 'Too many sign-in emails from here. Try again later, or use a passkey.')
    throw new HttpError(429, 'Too many sign-in emails today. Please try again tomorrow, or use a passkey.')
  }
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0')
  await db.batch([
    db.prepare('DELETE FROM email_sends WHERE at < ?').bind(now - DAY),
    db.prepare('DELETE FROM email_codes WHERE expires < ?').bind(now),
    db.prepare(`INSERT INTO email_codes (hash, code_hash, user_id, tries, expires) VALUES (?, ?, ?, 0, ?)
      ON CONFLICT(hash) DO UPDATE SET code_hash = excluded.code_hash, user_id = excluded.user_id, tries = 0, expires = excluded.expires`)
      .bind(hash, await sha256(`${hash}:${code}`), adding, now + CODE_MINUTES * 60_000),
  ])
  await sendCode(env, email, code, body.lang)
  return json({ ok: true })
}

async function emailVerify(req: Request, env: Env) {
  if (!emailOn(env)) throw new HttpError(404, 'Email sign-in isn’t set up yet.')
  // `ask`: an address with no account yet makes none at once: the answer
  // says so (`fresh`) and keeps the code, and the app asks "Make a new
  // account?" first. A member who typed another address than the one he
  // signed up with got a second, empty account without knowing (12-18).
  const body = await readJson<{ email: string; code: string; ask?: boolean }>(req)
  const email = cleanEmail(body.email), digits = String(body.code ?? '').replace(/\D/g, '')
  const hash = await emailHash(env, email), db = env.DB
  // Each try counts, so the code can't be guessed.
  const row = await db.prepare('UPDATE email_codes SET tries = tries + 1 WHERE hash = ? AND expires > ? RETURNING code_hash, user_id, tries')
    .bind(hash, Date.now()).first<{ code_hash: string; user_id: string | null; tries: number }>()
  const expired = 'That code has expired. Send yourself a new one.'
  if (!row || row.tries > CODE_TRIES) throw new HttpError(400, expired)
  const codeHash = digits.length === 6 ? await sha256(`${hash}:${digits}`) : ''
  if (!codeHash || codeHash !== row.code_hash) {
    throw new HttpError(400, row.tries >= CODE_TRIES ? expired : 'That code isn’t right. Check the newest email and try again.')
  }
  if (body.ask && !row.user_id && !await db.prepare('SELECT 1 FROM emails WHERE hash = ?').bind(hash).first())
  {
    await countWay(db, 'email:fresh')
    return json({ fresh: true, email: emailHint(email) })
  }
  const used = await db.prepare('DELETE FROM email_codes WHERE hash = ? AND code_hash = ?').bind(hash, codeHash).run()
  if (!used.meta.changes) throw new HttpError(400, expired)
  const owner = await db.prepare('SELECT user_id FROM emails WHERE hash = ?').bind(hash).first<{ user_id: string }>()
  const hint = emailHint(email), now = Date.now()
  // Adding (or changing) the address of the signed-in account.
  if (row.user_id) {
    if (await session(req, env) !== row.user_id) throw new HttpError(400, expired)
    if (owner && owner.user_id !== row.user_id && !await strayEmailAccount(env, owner.user_id))
      throw new HttpError(409, 'This email already signs in to another My Quiet Bible account.')
    await db.batch([
      // The address may still sit with a stray account (checked above): it
      // moves here, or the insert broke on the address already being there.
      db.prepare('DELETE FROM emails WHERE user_id = ? OR hash = ?').bind(row.user_id, hash),
      db.prepare('INSERT INTO emails (hash, user_id, hint, created) VALUES (?, ?, ?, ?)').bind(hash, row.user_id, hint, now),
    ])
    return json({ added: true, email: hint })
  }
  if (owner) {
    const n = await db.prepare('SELECT COUNT(*) AS n FROM credentials WHERE user_id = ?').bind(owner.user_id).first<{ n: number }>()
    await countWay(db, 'in:email')
    return json({ token: await newSession(env, owner.user_id), passkeys: n?.n ?? 0 })
  }
  // An address not seen before makes a new account.
  const userId = random(16)
  await db.batch([
    db.prepare('INSERT INTO users (id, created) VALUES (?, ?)').bind(userId, now),
    db.prepare('INSERT INTO emails (hash, user_id, hint, created) VALUES (?, ?, ?, ?)').bind(hash, userId, hint, now),
  ])
  await countWay(db, 'made:email')
  return json({ token: await newSession(env, userId), created: true, passkeys: 0 })
}

// ---------------------------------------------------------------------------
// Nostr sign-in, for Fedi: its mini apps have the person's Nostr key
// (NIP-07, window.nostr) but no passkeys. The app signs a one-time challenge
// with it; the key's public half finds the account. Only that public key is
// kept. Prayers stay end to end encrypted: the key seals its own copy of the
// account key (NIP-44), which the server can't open.

const NOSTR_KEYS_MAX = 20
// Per network address, so one script can't make accounts without end. Kept
// generous: a church hall or a Fedi meetup can share one address.
const NOSTR_TRIES_PER_HOUR = 60
const NOSTR_NEW_PER_HOUR = 20
const NOSTR_NEW_PER_DAY = 50

async function nostrStart(req: Request, env: Env) {
  const db = env.DB, now = Date.now(), ip = await ipKey(req, env)
  const here = await db.prepare('SELECT COUNT(*) AS n FROM nostr_tries WHERE ip = ? AND at > ? AND made = 0').bind(ip, now - HOUR).first<{ n: number }>()
  if ((here?.n ?? 0) >= NOSTR_TRIES_PER_HOUR) throw new HttpError(429, 'Too many sign-ins from here. Try again later.')
  await db.batch([
    db.prepare('DELETE FROM nostr_tries WHERE at < ?').bind(now - DAY),
    db.prepare('INSERT INTO nostr_tries (ip, at, made) VALUES (?, ?, 0)').bind(ip, now),
  ])
  const challenge = random(32)
  return json({ challengeId: await saveChallenge(env, challenge, null, 'nostr'), challenge })
}

async function nostrVerify(req: Request, env: Env) {
  const adding = req.headers.has('Authorization') ? await session(req, env) : null
  const body = await readJson<{ challengeId: string; event: unknown }>(req)
  const ch = await takeChallenge(env, body.challengeId, 'nostr')
  // The address the app signed for: this very route (src/lib/nostr.ts).
  const u = new URL(req.url)
  const pubkey = await checkNostrEvent(body.event, ch.challenge, Date.now(), u.origin + u.pathname, 'POST')
  if (!pubkey) throw new HttpError(400, 'Fedi’s answer couldn’t be checked. Please try again.')
  const db = env.DB, now = Date.now()
  const owner = await db.prepare('SELECT user_id FROM nostr_keys WHERE pubkey = ?').bind(pubkey).first<{ user_id: string }>()
  // Adding (or changing) the Nostr key of the signed-in account.
  if (adding) {
    if (owner && owner.user_id !== adding) throw new HttpError(409, 'This Nostr key already signs in to another My Quiet Bible account.')
    // Several Fedi apps (each its own key) can sign in to one account, like
    // several passkeys. Each one opens the account and its prayers.
    if (!owner) {
      const n = await db.prepare('SELECT COUNT(*) AS n FROM nostr_keys WHERE user_id = ?').bind(adding).first<{ n: number }>()
      if ((n?.n ?? 0) >= NOSTR_KEYS_MAX) throw new HttpError(413, 'Too many Nostr keys on this account. Remove one first.')
      await db.prepare('INSERT INTO nostr_keys (pubkey, user_id, created, last_used) VALUES (?, ?, ?, ?)').bind(pubkey, adding, now, now).run()
    }
    return json({ added: true, pubkey })
  }
  if (owner) {
    const [n] = await Promise.all([
      db.prepare('SELECT COUNT(*) AS n FROM credentials WHERE user_id = ?').bind(owner.user_id).first<{ n: number }>(),
      db.prepare('UPDATE nostr_keys SET last_used = ? WHERE pubkey = ?').bind(now, pubkey).run(),
    ])
    await countWay(db, 'in:nostr')
    return json({ token: await newSession(env, owner.user_id, NOSTR_WRAP + pubkey), passkeys: n?.n ?? 0, pubkey })
  }
  // A key not seen before makes a new account, a limited number per address.
  const ip = await ipKey(req, env)
  const made = await db.prepare('SELECT COUNT(*) AS n, SUM(at > ?) AS h FROM nostr_tries WHERE ip = ? AND at > ? AND made = 1')
    .bind(now - HOUR, ip, now - DAY).first<{ n: number; h: number | null }>()
  if ((made?.h ?? 0) >= NOSTR_NEW_PER_HOUR || (made?.n ?? 0) >= NOSTR_NEW_PER_DAY) throw new HttpError(429, 'Too many sign-ins from here. Try again later.')
  const userId = random(16)
  await db.batch([
    db.prepare('INSERT INTO nostr_tries (ip, at, made) VALUES (?, ?, 1)').bind(ip, now),
    db.prepare('INSERT INTO users (id, created) VALUES (?, ?)').bind(userId, now),
    db.prepare('INSERT INTO nostr_keys (pubkey, user_id, created, last_used) VALUES (?, ?, ?, ?)').bind(pubkey, userId, now, now),
  ])
  await countWay(db, 'made:nostr')
  return json({ token: await newSession(env, userId, NOSTR_WRAP + pubkey), created: true, passkeys: 0, pubkey })
}

// ---------------------------------------------------------------------------
// Routes

// Prayer sync. The app encrypts each recording with a key only the user's
// devices hold, so all of this is opaque bytes plus ids and sizes.
const PRAYER_ID = /^[a-z0-9]{4,40}$/
const bytes = (v: unknown) => v instanceof ArrayBuffer ? v : new Uint8Array(v as number[]).buffer

// Prayer audio lives in R2 (env.AUDIO) when the account has it: the free
// plan's database stops taking anything new at 500 MB. Its row keeps an
// empty `data` and the byte count in `size` (migration 0025). Older rows
// still hold their bytes, until moveOldAudio takes them over.
const STORED = 'COALESCE(size, LENGTH(data))'
const prayerKey = (user: string, prayer: string, part?: number, n?: number) => `prayer-audio/${user}/${prayer}/${part === undefined ? '' : `${part}/${n}`}`
const circleKey = (circle: string, item?: string, n?: number) => `circle-audio/${circle}/${item === undefined ? '' : `${item}/${n ?? ''}`}`
/** A piece of audio from its row: here, or in R2 when the row is empty. */
async function audioOf(env: Env, data: unknown, key: string): Promise<ArrayBuffer | null> {
  const b = bytes(data)
  if (b.byteLength || !env.AUDIO) return b.byteLength ? b : null
  const obj = await env.AUDIO.get(key)
  return obj ? obj.arrayBuffer() : null
}
/** Every piece of audio under a prefix, gone from R2. */
async function dropAudio(env: Env, prefix: string) {
  if (!env.AUDIO) return
  let cursor: string | undefined
  do {
    const list = await env.AUDIO.list({ prefix, cursor })
    if (list.objects.length) await env.AUDIO.delete(list.objects.map(o => o.key))
    cursor = list.truncated ? list.cursor : undefined
  } while (cursor)
}
/** Pieces still held in the database go over to R2, a few at a time, which
 *  makes room for everything else (the free plan's 500 MB). Each row is
 *  emptied only once its copy is safely in R2. */
async function moveOldAudio(env: Env, most = 25) {
  const bucket = env.AUDIO
  if (!bucket) return 0
  const db = env.DB
  let moved = 0
  const circle = await db.prepare('SELECT circle_id, item, n, data FROM circle_chunks WHERE size IS NULL LIMIT ?').bind(most)
    .all<{ circle_id: string; item: string; n: number; data: unknown }>()
  for (const r of circle.results) {
    const b = bytes(r.data), key = circleKey(r.circle_id, r.item, r.n)
    if (b.byteLength) await bucket.put(key, b)
    const res = await db.prepare("UPDATE circle_chunks SET data = X'', size = ? WHERE circle_id = ? AND item = ? AND n = ? AND size IS NULL").bind(b.byteLength, r.circle_id, r.item, r.n).run()
    if (!res.meta.changes && b.byteLength) await bucket.delete(key).catch(() => {})
    moved++
  }
  if (moved >= most) return moved
  const own = await db.prepare('SELECT user_id, prayer, part, n, data FROM prayer_chunks WHERE size IS NULL LIMIT ?').bind(most - moved)
    .all<{ user_id: string; prayer: string; part: number; n: number; data: unknown }>()
  for (const r of own.results) {
    const b = bytes(r.data), key = prayerKey(r.user_id, r.prayer, r.part, r.n)
    if (b.byteLength) await bucket.put(key, b)
    const res = await db.prepare("UPDATE prayer_chunks SET data = X'', size = ? WHERE user_id = ? AND prayer = ? AND part = ? AND n = ? AND size IS NULL").bind(b.byteLength, r.user_id, r.prayer, r.part, r.n).run()
    if (!res.meta.changes && b.byteLength) await bucket.delete(key).catch(() => {})
    moved++
  }
  return moved
}

async function prayerRoute(req: Request, env: Env, parts: string[], ctx: ExecutionContext): Promise<Response> {
  const userId = await session(req, env)
  const db = env.DB
  const [a, b, c] = parts
  // Each device's check for new prayers moves one old piece out of the database.
  if (req.method === 'GET' && !a) ctx.waitUntil(moveOldAudio(env, 1).catch(() => {}))
  // Everything there is, so a device can see what it is missing.
  if (req.method === 'GET' && !a) {
    const [key, list, gone] = await Promise.all([
      db.prepare('SELECT key_id FROM prayer_keys WHERE user_id = ?').bind(userId).first<{ key_id: string }>(),
      db.prepare('SELECT prayer, part, chunks, size FROM prayer_parts WHERE user_id = ? ORDER BY prayer, part').bind(userId).all(),
      db.prepare('SELECT prayer FROM prayer_gone WHERE user_id = ?').bind(userId).all<{ prayer: string }>(),
    ])
    // Passkeys: an account signed in only by email has none to unlock the key with.
    const passkeys = await db.prepare('SELECT COUNT(*) AS n FROM credentials WHERE user_id = ?').bind(userId).first<{ n: number }>()
    return json({ keyId: key?.key_id ?? null, passkeys: passkeys?.n ?? 0, parts: list.results, gone: gone.results.map(r => r.prayer) })
  }
  // The key's fingerprint is set once, by the first device to turn sync on.
  if (a === 'key' && !b && req.method === 'PUT') {
    const { keyId } = await readJson<{ keyId: string }>(req)
    if (typeof keyId !== 'string' || !/^[\w-]{8,64}$/.test(keyId)) throw new HttpError(400, 'Bad key id')
    await db.prepare('INSERT INTO prayer_keys (user_id, key_id, created) VALUES (?, ?, ?) ON CONFLICT(user_id) DO NOTHING').bind(userId, keyId, Date.now()).run()
    const cur = await db.prepare('SELECT key_id FROM prayer_keys WHERE user_id = ?').bind(userId).first<{ key_id: string }>()
    if (cur?.key_id !== keyId) throw new HttpError(409, 'This account already has a prayer key', { keyId: cur?.key_id })
    return json({ ok: true })
  }
  // Starting over with a new key, when no device of theirs holds the old one.
  // What the old key locked can't be opened by anyone any more, so it goes:
  // the synced prayers and the passkeys' copies of the old key. Circles stay;
  // each needs a new invite to open with the new key (see the invite join).
  if (a === 'key' && b === 'new' && !c && req.method === 'POST') {
    const { keyId } = await readJson<{ keyId: string }>(req)
    if (typeof keyId !== 'string' || !/^[\w-]{8,64}$/.test(keyId)) throw new HttpError(400, 'Bad key id')
    await db.batch([
      db.prepare('INSERT INTO prayer_keys (user_id, key_id, created) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET key_id = excluded.key_id, created = excluded.created')
        .bind(userId, keyId, Date.now()),
      db.prepare('DELETE FROM prayer_wraps WHERE user_id = ?').bind(userId),
      db.prepare('DELETE FROM approvals WHERE user_id = ?').bind(userId),
      db.prepare('DELETE FROM prayer_chunks WHERE user_id = ?').bind(userId),
      db.prepare('DELETE FROM prayer_parts WHERE user_id = ?').bind(userId),
      db.prepare('DELETE FROM study_pages WHERE user_id = ?').bind(userId),
    ])
    await dropAudio(env, prayerKey(userId, '').slice(0, -1))
    return json({ ok: true })
  }
  // The key wrapped for one passkey.
  if (a === 'wrap' && b && !c) {
    if (req.method === 'GET') {
      const row = await db.prepare('SELECT wrapped FROM prayer_wraps WHERE cred_id = ? AND user_id = ?').bind(b, userId).first<{ wrapped: string }>()
      if (!row) throw new HttpError(404, 'No key for this passkey')
      return json({ wrapped: row.wrapped })
    }
    if (req.method === 'PUT') {
      const { wrapped } = await readJson<{ wrapped: string }>(req)
      if (typeof wrapped !== 'string' || wrapped.length > 500) throw new HttpError(400, 'Bad request')
      // A passkey's copy, or the Nostr key's ("nostr:<pubkey>"), sealed in
      // Fedi with NIP-44 so only that key opens it.
      const cred = b.startsWith(NOSTR_WRAP)
        ? await db.prepare('SELECT 1 FROM nostr_keys WHERE pubkey = ? AND user_id = ?').bind(b.slice(NOSTR_WRAP.length), userId).first()
        : await db.prepare('SELECT 1 FROM credentials WHERE id = ? AND user_id = ?').bind(b, userId).first()
      if (!cred) throw new HttpError(404, 'Not your passkey')
      await db.prepare('INSERT INTO prayer_wraps (cred_id, user_id, wrapped, created) VALUES (?, ?, ?, ?) ON CONFLICT(cred_id) DO UPDATE SET wrapped = excluded.wrapped')
        .bind(b, userId, wrapped, Date.now()).run()
      return json({ ok: true })
    }
  }
  if (!a || !PRAYER_ID.test(a)) throw new HttpError(404, 'Not found')
  // Deleting a prayer deletes it on every device.
  if (req.method === 'DELETE' && !b) {
    await db.batch([
      db.prepare('DELETE FROM prayer_chunks WHERE user_id = ? AND prayer = ?').bind(userId, a),
      db.prepare('DELETE FROM prayer_parts WHERE user_id = ? AND prayer = ?').bind(userId, a),
      db.prepare('INSERT INTO prayer_gone (user_id, prayer, at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').bind(userId, a, Date.now()),
    ])
    await dropAudio(env, prayerKey(userId, a))
    return json({ ok: true })
  }
  const part = Number(b), n = Number(c)
  if (!Number.isInteger(part) || part < 0 || part > 999 || !Number.isInteger(n) || n < 0 || n >= MAX_CHUNKS) throw new HttpError(404, 'Not found')
  if (req.method === 'GET') {
    const row = await db.prepare('SELECT data FROM prayer_chunks WHERE user_id = ? AND prayer = ? AND part = ? AND n = ?').bind(userId, a, part, n).first<{ data: unknown }>()
    const audio = row && await audioOf(env, row.data, prayerKey(userId, a, part, n))
    if (!audio) throw new HttpError(404, 'Not found')
    return new Response(audio, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } })
  }
  if (req.method === 'PUT') {
    const of = Number(new URL(req.url).searchParams.get('of'))
    if (!Number.isInteger(of) || of < 1 || of > MAX_CHUNKS || n >= of) throw new HttpError(400, 'Bad chunk')
    const data = await req.arrayBuffer()
    if (!data.byteLength || data.byteLength > CHUNK_MAX) throw new HttpError(413, 'Chunk too large')
    if (await db.prepare('SELECT 1 FROM prayer_gone WHERE user_id = ? AND prayer = ?').bind(userId, a).first()) throw new HttpError(410, 'Deleted')
    // The limit counts the bytes actually stored, finished parts or not (a
    // part that is never finished would otherwise take room for free). The
    // check and the write are one statement, so uploads sent side by side
    // can't all slip under it, and a chunk being replaced isn't counted twice.
    // In R2 when there is one: the row then holds only the size.
    const r2 = !!env.AUDIO, key = prayerKey(userId, a, part, n)
    const stored = await db.prepare(`INSERT INTO prayer_chunks (user_id, prayer, part, n, of, data, size) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?9
      WHERE (SELECT COALESCE(SUM(${STORED}), 0) FROM prayer_chunks WHERE user_id = ?1 AND NOT (prayer = ?2 AND part = ?3 AND n = ?4)) + ?7 <= ?8
      ON CONFLICT DO UPDATE SET of = excluded.of, data = excluded.data, size = excluded.size`)
      .bind(userId, a, part, n, of, r2 ? new ArrayBuffer(0) : data, data.byteLength, PRAYER_QUOTA, r2 ? data.byteLength : null).run()
    if (!stored.meta.changes) throw new HttpError(413, 'Your synced prayers have reached the storage limit')
    if (r2) {
      try { await env.AUDIO!.put(key, data) } catch (e) {
        // Not kept: the row goes too, so the part never looks whole without it.
        await db.prepare('DELETE FROM prayer_chunks WHERE user_id = ? AND prayer = ? AND part = ? AND n = ?').bind(userId, a, part, n).run()
        throw e
      }
    }
    // The part is listed once all its chunks are in.
    const have = await db.prepare(`SELECT COUNT(*) AS c, SUM(${STORED}) AS size FROM prayer_chunks WHERE user_id = ? AND prayer = ? AND part = ? AND of = ?`)
      .bind(userId, a, part, of).first<{ c: number; size: number }>()
    if (have?.c === of) {
      await db.prepare('INSERT INTO prayer_parts (user_id, prayer, part, chunks, size, created) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET chunks = excluded.chunks, size = excluded.size')
        .bind(userId, a, part, of, have.size, Date.now()).run()
    }
    return json({ ok: true, complete: have?.c === of })
  }
  throw new HttpError(404, 'Not found')
}

// Study pages (study mode). Each page is sealed on the device with the
// account's prayer key; here it is opaque bytes, its id and when it changed.
// The newest change wins: a page sent with an older time than the one kept
// is refused (409) with the time kept, and the device fetches that instead.
const STUDY_ID = /^[a-z0-9]{6,40}$/
const STUDY_MAX = 1_000_000
const STUDY_QUOTA = 50_000_000

async function studyRoute(req: Request, env: Env, parts: string[]): Promise<Response> {
  const userId = await session(req, env)
  const db = env.DB
  const [id, more] = parts
  if (req.method === 'GET' && !id) {
    const list = await db.prepare('SELECT id, t, size FROM study_pages WHERE user_id = ?').bind(userId).all<{ id: string; t: number; size: number }>()
    return json({ pages: list.results.map(r => ({ id: r.id, t: r.t, gone: !r.size })) })
  }
  if (!id || more || !STUDY_ID.test(id)) throw new HttpError(404, 'Not found')
  if (req.method === 'GET') {
    const row = await db.prepare('SELECT t, data FROM study_pages WHERE user_id = ? AND id = ?').bind(userId, id).first<{ t: number; data: unknown }>()
    if (!row?.data) throw new HttpError(404, 'Not found')
    return new Response(bytes(row.data), { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Study-Time': String(row.t) } })
  }
  const t = Number(new URL(req.url).searchParams.get('t'))
  if (!Number.isSafeInteger(t) || t <= 0 || t > Date.now() + DAY) throw new HttpError(400, 'Bad request')
  const kept = await db.prepare('SELECT t FROM study_pages WHERE user_id = ? AND id = ?').bind(userId, id).first<{ t: number }>()
  if (kept && kept.t > t) throw new HttpError(409, 'Changed on another device', { t: kept.t })
  if (req.method === 'PUT') {
    const data = await req.arrayBuffer()
    if (!data.byteLength || data.byteLength > STUDY_MAX) throw new HttpError(413, 'Chunk too large')
    // The check and the write are one statement, so pages sent side by side
    // can't all slip under the limit or overwrite a newer concurrent edit.
    const stored = await db.prepare(`INSERT INTO study_pages (user_id, id, t, data, size) SELECT ?1, ?2, ?3, ?4, ?5
      WHERE (SELECT COALESCE(SUM(size), 0) FROM study_pages WHERE user_id = ?1 AND id <> ?2) + ?5 <= ?6
      ON CONFLICT DO UPDATE SET t = excluded.t, data = excluded.data, size = excluded.size WHERE excluded.t >= study_pages.t`)
      .bind(userId, id, t, data, data.byteLength, STUDY_QUOTA).run()
    if (!stored.meta.changes) {
      const cur = await db.prepare('SELECT t FROM study_pages WHERE user_id = ? AND id = ?').bind(userId, id).first<{ t: number }>()
      if (cur && cur.t > t) throw new HttpError(409, 'Changed on another device', { t: cur.t })
      throw new HttpError(413, 'Your study pages have reached the storage limit')
    }
    return json({ ok: true })
  }
  // Deleting keeps the row, empty, so other devices delete it too.
  if (req.method === 'DELETE') {
    const res = await db.prepare(`INSERT INTO study_pages (user_id, id, t, data, size) VALUES (?, ?, ?, NULL, 0)
      ON CONFLICT DO UPDATE SET t = excluded.t, data = NULL, size = 0 WHERE excluded.t >= study_pages.t`).bind(userId, id, t).run()
    if (!res.meta.changes) {
      const cur = await db.prepare('SELECT t FROM study_pages WHERE user_id = ? AND id = ?').bind(userId, id).first<{ t: number }>()
      if (cur && cur.t > t) throw new HttpError(409, 'Changed on another device', { t: cur.t })
    }
    return json({ ok: true })
  }
  throw new HttpError(404, 'Not found')
}

// A device link. Anyone may leave one; it is encrypted on the device, kept
// an hour, and found only by its random id, which travels in the link with
// the key. Limits keep strangers from filling the database with it.
async function moveRoute(req: Request, env: Env, parts: string[]): Promise<Response> {
  const db = env.DB
  const [id, n0] = parts
  if (req.method === 'POST' && !id) {
    await db.prepare('DELETE FROM moves WHERE expires < ?').bind(Date.now()).run()
    return json({ id: random(16) })
  }
  if (!id || !MOVE_ID.test(id)) throw new HttpError(404, 'Not found')
  if (req.method === 'GET' && n0 === undefined) {
    const row = await db.prepare('SELECT COUNT(*) AS c, MAX(of) AS of FROM moves WHERE id = ? AND expires > ?').bind(id, Date.now()).first<{ c: number; of: number | null }>()
    if (!row?.c || row.c !== row.of) throw new HttpError(404, 'This link has expired or was never finished. Make a new one on the other device.')
    return json({ chunks: row.of })
  }
  if (req.method === 'DELETE' && n0 === undefined) {
    await db.prepare('DELETE FROM moves WHERE id = ?').bind(id).run()
    return json({ ok: true })
  }
  const n = Number(n0)
  if (!Number.isInteger(n) || n < 0 || n >= MOVE_MAX_CHUNKS) throw new HttpError(404, 'Not found')
  if (req.method === 'GET') {
    const row = await db.prepare('SELECT data FROM moves WHERE id = ? AND n = ? AND expires > ?').bind(id, n, Date.now()).first<{ data: unknown }>()
    if (!row) throw new HttpError(404, 'Not found')
    return new Response(bytes(row.data), { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } })
  }
  if (req.method === 'PUT') {
    const of = Number(new URL(req.url).searchParams.get('of'))
    if (!Number.isInteger(of) || of < 1 || of > MOVE_MAX_CHUNKS || n >= of) throw new HttpError(400, 'Bad chunk')
    const data = await req.arrayBuffer()
    if (!data.byteLength || data.byteLength > MOVE_CHUNK_MAX) throw new HttpError(413, 'Chunk too large')
    const now = Date.now(), ip = await ipKey(req, env)
    await db.prepare('DELETE FROM moves WHERE expires < ?').bind(now).run()
    const [mine, all] = await Promise.all([
      db.prepare('SELECT COUNT(*) AS c, COALESCE(SUM(size), 0) AS b FROM moves WHERE ip = ? AND expires > ?').bind(ip, now).first<{ c: number; b: number }>(),
      db.prepare('SELECT COALESCE(SUM(size), 0) AS b FROM moves WHERE expires > ?').bind(now).first<{ b: number }>(),
    ])
    if ((mine?.c ?? 0) >= MOVE_CHUNKS_PER_IP || (mine?.b ?? 0) + data.byteLength > MOVE_BYTES_PER_IP) throw new HttpError(429, 'Too many links from here. Try again in an hour.')
    if ((all?.b ?? 0) + data.byteLength > MOVE_BYTES_TOTAL) throw new HttpError(503, 'Links are busy right now. Try again in an hour.')
    const res = await db.prepare(`INSERT INTO moves (id, n, of, data, expires, ip, size) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
      WHERE (SELECT COUNT(*) FROM moves WHERE ip = ?6 AND expires > ?8 AND NOT (id = ?1 AND n = ?2)) < ?9
        AND (SELECT COALESCE(SUM(size), 0) FROM moves WHERE ip = ?6 AND expires > ?8 AND NOT (id = ?1 AND n = ?2)) + ?7 <= ?10
        AND (SELECT COALESCE(SUM(size), 0) FROM moves WHERE expires > ?8 AND NOT (id = ?1 AND n = ?2)) + ?7 <= ?11
      ON CONFLICT DO UPDATE SET of = excluded.of, data = excluded.data, size = excluded.size`)
      .bind(id, n, of, data, now + LINK_HOURS * 3_600_000, ip, data.byteLength, now, MOVE_CHUNKS_PER_IP, MOVE_BYTES_PER_IP, MOVE_BYTES_TOTAL).run()
    if (!res.meta.changes) throw new HttpError(429, 'Too many links from here. Try again in an hour.')
    return json({ ok: true })
  }
  throw new HttpError(404, 'Not found')
}

// Circles. Members share verses and prayers, each sealed with the circle's
// key on the device; here they're opaque text and bytes, plus who and when.
const CIRCLE_ID = /^[\w-]{8,40}$/
/** An Open door's short address, myquietbible.com/<name>: 3 to 40 small
 *  letters, digits and dashes, with a letter, never a dash at either end, and
 *  never one of the site's own folders. (Files have a dot, so never match.) */
export const DOOR_NAME = /^(?=.*[a-z])[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$/
export const DOOR_NAMES_KEPT = new Set(['welcome', 'support', 'stats', 'privacy', 'assets', 'data', 'bibles', 'i18n', 'audio', 'audio-times', 'brand', 'dict',
  'welcome-img', 'share', 'join', 'door', 'read', 'circles', 'pray', 'study', 'live', 'tv', 'pr', 'sandbox', 'app', 'api', 'admin', 'help', 'about',
  'login', 'signin', 'account', 'settings', 'search', 'give', 'donate', 'store', 'download', 'test', 'myquietbible', 'quietbible', 'bible'])
export const doorNameOk = (v: unknown): v is string => typeof v === 'string' && DOOR_NAME.test(v) && !DOOR_NAMES_KEPT.has(v) && !v.includes('--')
const SEALED_MAX = 20_000
const CIRCLE_QUOTA = 1_000_000_000
const MAX_CIRCLES = 20
const MAX_MEMBERS = 50
const CODE_MS = 15 * 60_000
const CODE_MISSES = 10
const HOUR = 3_600_000
const INVITE_DAYS = 7
/** How long an invite from an Open door into its Remnant waits for an answer. */
const GRADUATE_DAYS = 14
/** Open door circles: how many people one holds, and how many prayer
 *  requests one person may send its leader in a day. */
const DOOR_MAX = 300
const ASKS_PER_DAY = 5
/** How many prayed for the Open door prayer request `q` (its leader, and
 *  anyone in its Remnant). Older ones, from before anyone but the leader
 *  could, count the leader's mark. */
const PRAYED_N = `((SELECT COUNT(*) FROM circle_request_prayers p WHERE p.circle_id = q.circle_id AND p.id = q.id)
  + (CASE WHEN q.prayed IS NOT NULL AND NOT EXISTS (SELECT 1 FROM circle_request_prayers p JOIN circles d ON d.id = p.circle_id
    WHERE p.circle_id = q.circle_id AND p.id = q.id AND p.user_id = d.leader) THEN 1 ELSE 0 END))`
const sealedText = (v: unknown, max = SEALED_MAX) => typeof v === 'string' && v.length > 0 && v.length <= max && /^[\w-]+$/.test(v)

/** A guess at a code, counted as a wrong one before it's looked up and taken
 *  back out (`right`) when it wasn't. The limit's check and its write are one
 *  statement, so guesses sent side by side can't all slip under it. */
async function guess(db: D1Database, table: 'circle_code_misses' | 'device_code_misses' | 'live_pair_misses', who: string, now: number) {
  const by = table === 'circle_code_misses' ? 'user_id' : 'ip'
  const row = await db.prepare(`INSERT INTO ${table} (${by}, at) SELECT ?1, ?2
    WHERE (SELECT COUNT(*) FROM ${table} WHERE ${by} = ?1 AND at > ?3) < ?4 RETURNING rowid AS id`).bind(who, now, now - HOUR, CODE_MISSES).first<{ id: number }>()
  if (!row) throw new HttpError(429, 'Too many wrong codes. Try again in an hour.')
  return {
    right: () => db.prepare(`DELETE FROM ${table} WHERE rowid = ?`).bind(row.id).run(),
    wrong: () => db.prepare(`DELETE FROM ${table} WHERE at < ?`).bind(now - HOUR).run(),
  }
}

/** The member's row in the circle, or 404 (not 403: a stranger can't tell
 *  whether the circle exists). */
async function membership(db: D1Database, circle: string, userId: string) {
  const row = await db.prepare('SELECT mid FROM circle_members WHERE circle_id = ? AND user_id = ?').bind(circle, userId).first<{ mid: string }>()
  if (!row) throw new HttpError(404, 'Not found')
  return row.mid
}

/** The accounts the member `m` blocked in circle `c` (inside a query that names them so). */
const BLOCKED = 'SELECT bm.user_id FROM circle_blocks bl JOIN circle_members bm ON bm.circle_id = bl.circle_id AND bm.mid = bl.mid WHERE bl.user_id = m.user_id AND bl.circle_id = c.id'
const REPORTS_PER_DAY = 30

/** How many people the circle can hold: more for an Open door one. */
const capOf = async (db: D1Database, circle: string) =>
  (await db.prepare('SELECT leader FROM circles WHERE id = ?').bind(circle).first<{ leader: string | null }>())?.leader ? DOOR_MAX : MAX_MEMBERS
/** One more of an anonymous daily count (on the /stats page). */
const countUp = (db: D1Database, kind: string) =>
  db.prepare('INSERT INTO hello (period, kind, n) VALUES (?, ?, 1) ON CONFLICT (period, kind) DO UPDATE SET n = n + 1').bind(new Date().toISOString().slice(0, 10), kind).run()

/** Which way people sign in, for the /stats page: only how many, by day.
 *  `in:` a sign-in to an account that was there, `made:` a new account,
 *  `email:fresh` the "No account with this email yet" card. A count that
 *  fails never fails the sign-in. */
const countWay = (db: D1Database, kind: string) => countUp(db, kind).catch(() => {})

/** leaveCircle, run, with the audio of what they shared gone from R2 too
 *  (and the whole circle's, when it closed). `more`: written with it. */
/** The one who made a small circle: its first member still in it. */
async function madeIt(db: D1Database, circle: string, userId: string) {
  const first = await db.prepare('SELECT user_id FROM circle_members WHERE circle_id = ? ORDER BY joined, rowid LIMIT 1').bind(circle).first<{ user_id: string }>()
  return first?.user_id === userId
}

async function leave(env: Env, circle: string, userId: string, more: D1PreparedStatement[] = []) {
  const db = env.DB
  const mine = await db.prepare('SELECT id FROM circle_items WHERE circle_id = ? AND user_id = ? AND chunks > 0').bind(circle, userId).all<{ id: string }>()
  await db.batch([...leaveCircle(db, circle, userId), ...more])
  for (const i of mine.results) await dropAudio(env, circleKey(circle, i.id))
  if (!(await db.prepare('SELECT 1 FROM circles WHERE id = ?').bind(circle).first())) await dropAudio(env, circleKey(circle))
}

/** Take a member out, with what they shared. The last one out closes the circle. */
function leaveCircle(db: D1Database, circle: string, userId: string) {
  const mine = 'SELECT id FROM circle_items WHERE circle_id = ?1 AND user_id = ?2'
  return [
    db.prepare(`DELETE FROM circle_chunks WHERE circle_id = ?1 AND item IN (${mine})`).bind(circle, userId),
    db.prepare(`DELETE FROM circle_amens WHERE circle_id = ?1 AND (user_id = ?2 OR item IN (${mine}))`).bind(circle, userId),
    db.prepare(`DELETE FROM circle_reacts WHERE circle_id = ?1 AND (user_id = ?2 OR item IN (${mine}))`).bind(circle, userId),
    db.prepare(`DELETE FROM circle_replies WHERE circle_id = ?1 AND (user_id = ?2 OR item IN (${mine}))`).bind(circle, userId),
    db.prepare('DELETE FROM circle_items WHERE circle_id = ?1 AND user_id = ?2').bind(circle, userId),
    db.prepare('DELETE FROM circle_invites WHERE circle_id = ?1 AND user_id = ?2').bind(circle, userId),
    db.prepare('DELETE FROM remnant_invites WHERE circle_id = ?1 AND (user_id = ?2 OR by_user = ?2)').bind(circle, userId),
    db.prepare('DELETE FROM circle_codes WHERE circle_id = ?1 AND (user_id = ?2 OR joiner = ?2)').bind(circle, userId),
    db.prepare('DELETE FROM circle_request_prayers WHERE circle_id = ?1 AND id IN (SELECT id FROM circle_requests WHERE circle_id = ?1 AND user_id = ?2)').bind(circle, userId),
    db.prepare('DELETE FROM circle_requests WHERE circle_id = ?1 AND user_id = ?2').bind(circle, userId),
    // The Open door's leader leaving its Remnant lets it go: it no longer
    // reads the door's prayer requests, and the leader can make another.
    db.prepare('UPDATE circles SET remnant_of = NULL, remnant_priv = NULL, remnant_since = NULL WHERE id = ?1 AND remnant_of IN (SELECT id FROM circles WHERE leader = ?2)').bind(circle, userId),
    db.prepare(`DELETE FROM circle_blocks WHERE circle_id = ?1 AND (user_id = ?2 OR mid IN (SELECT mid FROM circle_members WHERE circle_id = ?1 AND user_id = ?2))`).bind(circle, userId),
    db.prepare('DELETE FROM circle_members WHERE circle_id = ?1 AND user_id = ?2').bind(circle, userId),
    db.prepare('DELETE FROM push_circles WHERE circle_id = ?1 AND endpoint IN (SELECT endpoint FROM push_subs WHERE user_id = ?2)').bind(circle, userId),
    // The leader of an Open door circle leaving closes it, for everyone.
    db.prepare('DELETE FROM circle_members WHERE circle_id = ?1 AND EXISTS (SELECT 1 FROM circles WHERE id = ?1 AND leader = ?2)').bind(circle, userId),
    ...['circle_chunks', 'circle_amens', 'circle_reacts', 'circle_replies', 'circle_items', 'circle_invites', 'circle_blocks', 'circle_requests', 'circle_request_prayers', 'circle_door_bans', 'circle_codes', 'push_circles', 'remnant_invites', 'door_names', 'circle_loud'].map(t =>
      db.prepare(`DELETE FROM ${t} WHERE circle_id = ?1 AND NOT EXISTS (SELECT 1 FROM circle_members WHERE circle_id = ?1)`).bind(circle)),
    db.prepare('DELETE FROM circles WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM circle_members WHERE circle_id = ?1)').bind(circle),
    // An Open door that closed takes its Remnant's link to it along.
    db.prepare('UPDATE circles SET remnant_of = NULL, remnant_priv = NULL, remnant_since = NULL WHERE remnant_of = ?1 AND NOT EXISTS (SELECT 1 FROM circles WHERE id = ?1)').bind(circle),
    // Invites into a Remnant that's gone, or no longer tied to its door, end with it.
    db.prepare('DELETE FROM remnant_invites WHERE remnant_id = ?1 AND NOT EXISTS (SELECT 1 FROM circles WHERE id = ?1 AND remnant_of = remnant_invites.circle_id)').bind(circle),
  ]
}

// ---------------------------------------------------------------------------
// Notifications: "something new in <circle>", on the devices that asked.

const PUSH_GAP = 2 * 60_000
/** A Pray for me request rings loud (past the two-minute gap, with a sound)
 *  only while its sender hasn't sent much else there lately: at most three
 *  things in six hours, so it can't be used to ring a circle over and over.
 *  After that it is an ordinary quiet notice. The loud ones are also counted
 *  on their own (circle_loud), or deleting each request and sending another
 *  would start the count again. */
const LOUD_MAX = 3
const LOUD_MS = 6 * 3600_000
async function helpOk(db: D1Database, table: 'circle_items' | 'circle_requests', circle: string, userId: string, now: number) {
  const since = now - LOUD_MS
  const there = await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE circle_id = ? AND user_id = ? AND at > ?`).bind(circle, userId, since).first<{ n: number }>()
  if ((there?.n ?? 0) > LOUD_MAX) return false
  await db.prepare('DELETE FROM circle_loud WHERE at <= ?').bind(since).run()
  // The check and the write are one statement, so requests sent side by side
  // can't all ring.
  const res = await db.prepare(`INSERT INTO circle_loud (circle_id, user_id, at) SELECT ?1, ?2, ?3
    WHERE (SELECT COUNT(*) FROM circle_loud WHERE circle_id = ?1 AND user_id = ?2 AND at > ?4) < ?5`).bind(circle, userId, now, since, LOUD_MAX).run()
  return !!res.meta.changes
}
const vapid = (env: Env): Vapid | undefined => {
  if (!env.VAPID_KEY) return undefined
  try { return { jwk: JSON.parse(env.VAPID_KEY), subject: 'mailto:hello@myquietbible.com' } } catch { return undefined }
}
// The iPhone app: com.myquietbible.ios, in the developer team that publishes it.
const apns = (env: Env): Apns | undefined =>
  env.APNS_KEY_P8 && env.APNS_KEY_ID ? { p8: env.APNS_KEY_P8, keyId: env.APNS_KEY_ID, teamId: 'VBV7MKN8BZ', topic: 'com.myquietbible.ios' } : undefined
const isApns = (endpoint: string) => endpoint.startsWith(APNS_PREFIX)

/** Tell the other members' devices (or only `to`, whose prayer was prayed
 *  with) that something is new in this circle. At most once every two
 *  minutes per device and circle; the notification on the phone stays one
 *  per circle either way. */
const PUSH_BATCH = 40
async function notifyCircle(env: Env, circle: string, from: string, to?: string, help = false) {
  const v = vapid(env), a = apns(env)
  if (!v && !a) return
  const now = Date.now()
  const rows = (await env.DB.prepare(`SELECT s.endpoint, s.p256dh, s.auth FROM push_circles p JOIN push_subs s ON s.endpoint = p.endpoint
    JOIN circle_members m ON m.circle_id = p.circle_id AND m.user_id = s.user_id
    WHERE p.circle_id = ?1 AND s.user_id != ?2 AND (?3 IS NULL OR s.user_id = ?3) AND (?6 = 1 OR p.sent IS NULL OR p.sent < ?4)
      AND NOT EXISTS (SELECT 1 FROM circle_blocks bl JOIN circle_members bm ON bm.circle_id = bl.circle_id AND bm.mid = bl.mid
        WHERE bl.circle_id = ?1 AND bl.user_id = s.user_id AND bm.user_id = ?2)
    ORDER BY COALESCE(p.sent, 0) ASC LIMIT ?5`)
    .bind(circle, from, to ?? null, now - PUSH_GAP, PUSH_BATCH, help ? 1 : 0).all<Subscription>()).results
    .filter(r => isApns(r.endpoint) ? !!a : !!v)
  if (!rows.length) return
  await env.DB.batch(rows.map(r => env.DB.prepare('UPDATE push_circles SET sent = ? WHERE endpoint = ? AND circle_id = ?').bind(now, r.endpoint, circle)))
  const gone: string[] = []
  const one = (r: Subscription) => isApns(r.endpoint)
    ? sendApns(r.endpoint.slice(APNS_PREFIX.length), isApnsEnv(r.p256dh) ? r.p256dh : 'production', help ? `help-${circle}` : circle, a!, apnsBody(circle, help))
    : send(r, help ? { c: circle, h: 1 } : { c: circle }, v!, help ? `help-${circle}` : circle)
  await Promise.all(rows.map(r => one(r).then(ok => { if (!ok) gone.push(r.endpoint) }, e => console.error('push', e))))
  if (gone.length) await env.DB.batch(gone.flatMap(e => [
    env.DB.prepare('DELETE FROM push_circles WHERE endpoint = ?').bind(e),
    env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(e),
  ]))
}

// Only the browsers' own push services: Chrome and Android (Google),
// Firefox (Mozilla), Safari (Apple), Edge (Windows). Nothing else is ever
// sent a request by this server. The iPhone app's devices are only a token
// (stored as apns:<token>); they're sent to Apple's two fixed addresses
// (worker/src/apns.ts), which are under push.apple.com too.
const PUSH_HOSTS = /^https:\/\/(fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[\w-]+\.notify\.windows\.com)(:443)?\//
const cleanSub = (v: unknown): Subscription => {
  const s = v as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown }; apns?: unknown; env?: unknown } | null
  // The App Store iPhone app: its Apple push token, and which Apple server.
  if (s && 'apns' in s) {
    if (typeof s.apns !== 'string' || !APNS_TOKEN.test(s.apns) || !isApnsEnv(s.env)) throw new HttpError(400, 'Bad request')
    return { endpoint: APNS_PREFIX + s.apns, p256dh: s.env, auth: 'apns' }
  }
  const endpoint = s?.endpoint, p256dh = s?.keys?.p256dh, auth = s?.keys?.auth
  if (typeof endpoint !== 'string' || endpoint.length > 1000 || !PUSH_HOSTS.test(endpoint) || !sealedText(p256dh, 200) || !sealedText(auth, 100)) throw new HttpError(400, 'Bad request')
  try {
    const pub = b64url.decode(p256dh as string), secret = b64url.decode(auth as string)
    if (pub.length !== 65 || pub[0] !== 4 || secret.length !== 16) throw new HttpError(400, 'Bad request')
  } catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(400, 'Bad request') }
  return { endpoint, p256dh: p256dh as string, auth: auth as string }
}

async function pushRoute(req: Request, env: Env, parts: string[]): Promise<Response> {
  const db = env.DB
  const [a, b] = parts
  // The key browsers subscribe with. null: notifications aren't set up.
  if (a === 'key' && !b && req.method === 'GET') {
    const v = vapid(env)
    return json({ key: v ? vapidPublic(v.jwk) : null, apns: !!apns(env) })
  }
  const userId = await session(req, env)
  // This device stops hearing about anything (signing out).
  if (!a && req.method === 'DELETE') {
    const { endpoint } = await readJson<{ endpoint: string }>(req)
    if (typeof endpoint !== 'string' || !endpoint) throw new HttpError(400, 'Bad request')
    await db.batch([
      db.prepare('DELETE FROM push_circles WHERE endpoint = ? AND EXISTS (SELECT 1 FROM push_subs s WHERE s.endpoint = ?1 AND s.user_id = ?2)').bind(endpoint, userId),
      db.prepare('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?').bind(endpoint, userId),
    ])
    return json({ ok: true })
  }
  // "Send me a test": where this device stands with the server (which of
  // its circles it hears about), and a notice sent straight to it, with
  // what the push service answered. Only ever to the device asking, and
  // only if it is this account's. Its words come from the app, in its language.
  if (a === 'test' && !b && req.method === 'POST') {
    const { sub, text } = await readJson<{ sub: unknown; text: unknown }>(req)
    const s = cleanSub(sub)
    if (typeof text !== 'string' || !text.trim() || text.length > 200) throw new HttpError(400, 'Bad request')
    const mine = await db.prepare('SELECT p256dh, auth FROM push_subs WHERE endpoint = ? AND user_id = ?').bind(s.endpoint, userId).first<{ p256dh: string; auth: string }>()
    // Not this account's (the server forgot it, or never had it): nothing is
    // sent, and the app sets it up again.
    if (!mine) return json({ known: false, circles: [], sent: false, status: null, reason: null })
    const circles = (await db.prepare('SELECT circle_id FROM push_circles WHERE endpoint = ?').bind(s.endpoint).all<{ circle_id: string }>()).results.map(r => r.circle_id)
    const v = vapid(env), ap = apns(env)
    if (isApns(s.endpoint) ? !ap : !v) throw new HttpError(503, 'Notifications aren’t set up yet. Try again later.')
    const out: PushAnswer = {}
    // Something that fails before the push service is even asked (a bad
    // key, a refused request) is said here too, not as "Something went wrong".
    let ok = false
    try {
      ok = isApns(s.endpoint)
        ? await sendApns(s.endpoint.slice(APNS_PREFIX.length), isApnsEnv(s.p256dh) ? s.p256dh : 'production', 'test', ap!,
          { aps: { alert: { body: text.trim() }, sound: 'default' }, c: '' }, out)
        : await send(s, { t: 'lead', text: text.trim() }, v!, 'test', out)
    } catch (e) {
      console.error('push test', e)
      return json({ known: true, circles, sent: false, status: null, reason: String((e as Error)?.message ?? e).slice(0, 120) })
    }
    return json({ known: true, circles, sent: ok && !!out.status && out.status < 300, status: out.status ?? null, reason: out.reason ?? (ok ? null : 'gone') })
  }
  // One circle, on or off, for this device.
  if (a === 'circles' && b && CIRCLE_ID.test(b)) {
    const { sub } = await readJson<{ sub: unknown }>(req)
    const s = cleanSub(sub)
    if (req.method === 'PUT') {
      await membership(db, b, userId)
      if (isApns(s.endpoint) ? !apns(env) : !vapid(env)) throw new HttpError(503, 'Notifications aren’t set up yet. Try again later.')
      const n = await db.prepare('SELECT COUNT(*) AS n FROM push_subs WHERE user_id = ?').bind(userId).first<{ n: number }>()
      if ((n?.n ?? 0) >= 20 && !(await db.prepare('SELECT 1 FROM push_subs WHERE endpoint = ?').bind(s.endpoint).first())) throw new HttpError(413, 'Too many devices have notifications on')
      await db.batch([
        db.prepare('DELETE FROM push_circles WHERE endpoint = ?1 AND EXISTS (SELECT 1 FROM push_subs WHERE endpoint = ?1 AND user_id != ?2)').bind(s.endpoint, userId),
        db.prepare(`INSERT INTO push_subs (endpoint, user_id, p256dh, auth, created) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`).bind(s.endpoint, userId, s.p256dh, s.auth, Date.now()),
        db.prepare('INSERT INTO push_circles (endpoint, circle_id) VALUES (?, ?) ON CONFLICT DO NOTHING').bind(s.endpoint, b),
      ])
      return json({ ok: true })
    }
    if (req.method === 'DELETE') {
      await db.prepare('DELETE FROM push_circles WHERE endpoint = ?1 AND circle_id = ?2 AND EXISTS (SELECT 1 FROM push_subs s WHERE s.endpoint = ?1 AND s.user_id = ?3)').bind(s.endpoint, b, userId).run()
      return json({ ok: true })
    }
  }
  throw new HttpError(404, 'Not found')
}

async function circleRoute(req: Request, env: Env, parts: string[], ctx: ExecutionContext): Promise<Response> {
  const db = env.DB, now = Date.now()
  const [a, b, c, d, e] = parts
  // Looking at an invite needs no account yet, so the link can say who it's
  // from before asking you to make one. It's sealed: the link's secret opens it.
  const looking = (a === 'invite' || a === 'door' || a === 'named') && b && !c && req.method === 'GET'
  const userId = looking ? await session(req, env).catch(() => '') : await session(req, env)

  // The circles you're in, with your locked copy of each key, and when
  // someone else last shared, replied, or prayed with something of yours
  // (so the app can show a quiet dot; it says nothing of what).
  if (req.method === 'GET' && !a) {
    const rows = await db.prepare(`SELECT c.id, c.name, m.mid, m.wrapped, (SELECT COUNT(*) FROM circle_members x WHERE x.circle_id = c.id) AS members,
      MAX(COALESCE((SELECT MAX(at) FROM circle_items i WHERE i.circle_id = c.id AND i.user_id != m.user_id AND i.user_id NOT IN (${BLOCKED})), 0),
        COALESCE((SELECT MAX(at) FROM circle_replies r WHERE r.circle_id = c.id AND r.user_id != m.user_id AND r.user_id NOT IN (${BLOCKED})), 0),
        COALESCE((SELECT MAX(a.at) FROM circle_amens a JOIN circle_items i ON i.circle_id = a.circle_id AND i.id = a.item
          WHERE a.circle_id = c.id AND a.user_id != m.user_id AND i.user_id = m.user_id AND a.user_id NOT IN (${BLOCKED})), 0),
        COALESCE((SELECT MAX(x.at) FROM circle_reacts x JOIN circle_items i ON i.circle_id = x.circle_id AND i.id = x.item
          WHERE x.circle_id = c.id AND x.user_id != m.user_id AND i.user_id = m.user_id AND x.user_id NOT IN (${BLOCKED})), 0),
        COALESCE((SELECT MAX(q.at) FROM circle_requests q WHERE q.circle_id = c.id AND c.leader = m.user_id), 0),
        COALESCE((SELECT MAX(q.prayed) FROM circle_requests q WHERE q.circle_id = c.id AND q.user_id = m.user_id), 0),
        COALESCE((SELECT MAX(p.at) FROM circle_request_prayers p JOIN circle_requests q ON q.circle_id = p.circle_id AND q.id = p.id
          WHERE p.circle_id = c.id AND q.user_id = m.user_id AND p.user_id != m.user_id), 0),
        COALESCE((SELECT MAX(q.at) FROM circle_requests q WHERE q.circle_id = c.remnant_of AND q.at >= c.remnant_since), 0),
        COALESCE((SELECT MAX(g.at) FROM remnant_invites g WHERE g.circle_id = c.id AND g.user_id = m.user_id AND g.expires > ?2), 0)) AS latest,
      CASE WHEN c.leader IS NULL THEN NULL WHEN c.leader = m.user_id THEN 'lead' ELSE 'member' END AS door,
      c.remnant_of AS remnant
      FROM circle_members m JOIN circles c ON c.id = m.circle_id WHERE m.user_id = ?1 ORDER BY m.joined`).bind(userId, now).all()
    const lead = await db.prepare('SELECT allowed, asked FROM door_leaders WHERE user_id = ?').bind(userId).first<{ allowed: number | null; asked: number }>()
    return json({ circles: rows.results, lead: lead ? (lead.allowed ? 'yes' : 'asked') : null })
  }
  if (req.method === 'POST' && !a) {
    const { id, name, wrapped, me, door, remnant } = await readJson<{ id: string; name: string; wrapped: string; me: string; door?: { pub: string; priv: string }; remnant?: { of: string; priv: string } }>(req)
    if (typeof id !== 'string' || !CIRCLE_ID.test(id) || !sealedText(name, 2000) || !sealedText(wrapped, 500) || !sealedText(me, 2000)) throw new HttpError(400, 'Bad request')
    if (door && (!sealedText(door.pub, 200) || !sealedText(door.priv, 1000))) throw new HttpError(400, 'Bad request')
    if (remnant && (door || typeof remnant.of !== 'string' || !CIRCLE_ID.test(remnant.of) || !sealedText(remnant.priv, 2000))) throw new HttpError(400, 'Bad request')
    // A Remnant: made only by the Open door's leader, one for each door.
    if (remnant && !(await db.prepare('SELECT 1 FROM circles WHERE id = ? AND leader = ?').bind(remnant.of, userId).first())) throw new HttpError(403, 'Only the circle’s leader can do that here.')
    if (remnant && await db.prepare('SELECT 1 FROM circles WHERE remnant_of = ?').bind(remnant.of).first()) throw new HttpError(409, 'This circle already has a Remnant.')
    if (door && !(await db.prepare('SELECT 1 FROM door_leaders WHERE user_id = ? AND allowed IS NOT NULL').bind(userId).first())) throw new HttpError(403, 'Open door circles need a yes from My Quiet Bible first.')
    // One Open door circle each: the one link you share.
    if (door && await db.prepare('SELECT 1 FROM circles WHERE leader = ?').bind(userId).first()) throw new HttpError(409, 'You already lead an Open door circle.')
    const n = await db.prepare('SELECT COUNT(*) AS n FROM circle_members WHERE user_id = ?').bind(userId).first<{ n: number }>()
    if ((n?.n ?? 0) >= MAX_CIRCLES) throw new HttpError(413, `You can be in up to ${MAX_CIRCLES} circles`)
    if (await db.prepare('SELECT 1 FROM circles WHERE id = ?').bind(id).first()) throw new HttpError(409, 'Try again')
    await db.batch([
      db.prepare('INSERT INTO circles (id, name, created, leader, door_pub, door_priv, remnant_of, remnant_priv, remnant_since) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(id, name, now, door ? userId : null, door?.pub ?? null, door?.priv ?? null, remnant?.of ?? null, remnant?.priv ?? null, remnant ? now : null),
      db.prepare('INSERT INTO circle_members (circle_id, user_id, mid, wrapped, name, joined) VALUES (?, ?, ?, ?, ?, ?)').bind(id, userId, random(9), wrapped, me, now),
    ])
    return json({ ok: true })
  }

  // Joining with a code, on the joining side: type it (which leaves your
  // public key), wait for the member who made it to allow you, then join.
  if (a === 'code') {
    if (!b && req.method === 'POST') {
      const { code, pub, label } = await readJson<{ code: string; pub: string; label: string }>(req)
      if (typeof code !== 'string' || !/^\d{6}$/.test(code) || !sealedText(pub, 200) || typeof label !== 'string' || label.length > 60) throw new HttpError(400, 'Bad request')
      const tried = await guess(db, 'circle_code_misses', userId, now)
      // The same ask again (a second tap, or a retry after a dropped answer)
      // finds its own request and changes nothing.
      const row = await db.prepare('UPDATE circle_codes SET joiner = ?, pub = ?, label = ? WHERE code = ? AND (joiner IS NULL OR (joiner = ? AND pub = ?)) AND expires > ? RETURNING code')
        .bind(userId, pub, label, code, userId, pub, now).first()
      if (!row) {
        await tried.wrong()
        throw new HttpError(404, 'That code isn’t right, or it has expired. Check it and try again.')
      }
      await tried.right()
      return json({ ok: true })
    }
    if (!b || !/^\d{6}$/.test(b) || d) throw new HttpError(404, 'Not found')
    const row = await db.prepare('SELECT circle_id, epk, sealed FROM circle_codes WHERE code = ? AND joiner = ? AND expires > ?').bind(b, userId, now)
      .first<{ circle_id: string; epk: string | null; sealed: string | null }>()
    if (req.method === 'DELETE' && !c) {
      await db.prepare('DELETE FROM circle_codes WHERE code = ? AND joiner = ?').bind(b, userId).run()
      return json({ ok: true })
    }
    if (!row) throw new HttpError(404, 'This code has expired. Ask for a new one.')
    if (req.method === 'GET' && !c) return json({ circle: row.circle_id, epk: row.epk, sealed: row.sealed })
    if (req.method === 'POST' && c === 'join') {
      if (!row.sealed) throw new HttpError(409, 'Not allowed in yet.')
      const { wrapped, me } = await readJson<{ wrapped: string; me: string }>(req)
      if (!sealedText(wrapped, 500) || !sealedText(me, 2000)) throw new HttpError(400, 'Bad request')
      const circle = row.circle_id
      const already = await db.prepare('SELECT 1 FROM circle_members WHERE circle_id = ? AND user_id = ?').bind(circle, userId).first()
      if (!already) {
        if (await db.prepare('SELECT 1 FROM circle_door_bans WHERE circle_id = ? AND user_id = ?').bind(circle, userId).first()) throw new HttpError(403, 'This circle’s leader took you out of it.')
        const [members, mine] = await Promise.all([
          db.prepare('SELECT COUNT(*) AS n FROM circle_members WHERE circle_id = ?').bind(circle).first<{ n: number }>(),
          db.prepare('SELECT COUNT(*) AS n FROM circle_members WHERE user_id = ?').bind(userId).first<{ n: number }>(),
        ])
        const most = await capOf(db, circle)
        if ((members?.n ?? 0) >= most) throw new HttpError(413, `A circle can have up to ${most} people`)
        if ((mine?.n ?? 0) >= MAX_CIRCLES) throw new HttpError(413, `You can be in up to ${MAX_CIRCLES} circles`)
      }
      await db.batch([
        db.prepare(`INSERT INTO circle_members (circle_id, user_id, mid, wrapped, name, joined) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT DO UPDATE SET wrapped = excluded.wrapped`).bind(circle, userId, random(9), wrapped, me, now),
        db.prepare('DELETE FROM circle_codes WHERE code = ?').bind(b),
      ])
      return json({ ok: true, circle })
    }
    throw new HttpError(404, 'Not found')
  }

  // Invites. Anyone signed in who has the link can look, and join once.
  if (a === 'invite' && b && !c) {
    if (!CIRCLE_ID.test(b)) throw new HttpError(404, 'Not found')
    const inv = await db.prepare(`SELECT i.circle_id, i.wrapped, c.name, m.name AS by_name, (SELECT COUNT(*) FROM circle_members x WHERE x.circle_id = i.circle_id) AS members
      FROM circle_invites i JOIN circles c ON c.id = i.circle_id LEFT JOIN circle_members m ON m.circle_id = i.circle_id AND m.user_id = i.user_id
      WHERE i.id = ? AND i.expires > ?`).bind(b, now)
      .first<{ circle_id: string; wrapped: string; name: string; by_name: string | null; members: number }>()
    if (!inv) throw new HttpError(404, 'This invite has been used or has expired. Ask for a new one.')
    const already = !!userId && !!(await db.prepare('SELECT 1 FROM circle_members WHERE circle_id = ? AND user_id = ?').bind(inv.circle_id, userId).first())
    if (req.method === 'GET') return json({ circle: inv.circle_id, wrapped: inv.wrapped, name: inv.name, by: inv.by_name, members: inv.members, already })
    if (req.method === 'POST' && userId) {
      const { wrapped, me } = await readJson<{ wrapped: string; me: string }>(req)
      // Already in: a new invite replaces your locked copy of the circle key,
      // for someone whose old copy no device of theirs can open any more.
      if (already) {
        if (!sealedText(wrapped, 500)) return json({ ok: true, circle: inv.circle_id })
        const taken = await db.prepare('DELETE FROM circle_invites WHERE id = ? AND expires > ? RETURNING circle_id').bind(b, now).first()
        if (!taken) throw new HttpError(404, 'This invite has been used or has expired. Ask for a new one.')
        await db.prepare('UPDATE circle_members SET wrapped = ? WHERE circle_id = ? AND user_id = ?').bind(wrapped, inv.circle_id, userId).run()
        return json({ ok: true, circle: inv.circle_id })
      }
      if (!sealedText(wrapped, 500) || !sealedText(me, 2000)) throw new HttpError(400, 'Bad request')
      if (await db.prepare('SELECT 1 FROM circle_door_bans WHERE circle_id = ? AND user_id = ?').bind(inv.circle_id, userId).first()) throw new HttpError(403, 'This circle’s leader took you out of it.')
      const most = await capOf(db, inv.circle_id)
      if (inv.members >= most) throw new HttpError(413, `A circle can have up to ${most} people`)
      const n = await db.prepare('SELECT COUNT(*) AS n FROM circle_members WHERE user_id = ?').bind(userId).first<{ n: number }>()
      if ((n?.n ?? 0) >= MAX_CIRCLES) throw new HttpError(413, `You can be in up to ${MAX_CIRCLES} circles`)
      // Used up in the same step as joining, so one link can't let in two people.
      const taken = await db.prepare('DELETE FROM circle_invites WHERE id = ? AND expires > ? RETURNING circle_id').bind(b, now).first()
      if (!taken) throw new HttpError(404, 'This invite has been used or has expired. Ask for a new one.')
      await db.prepare('INSERT INTO circle_members (circle_id, user_id, mid, wrapped, name, joined) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
        .bind(inv.circle_id, userId, random(9), wrapped, me, now).run()
      return json({ ok: true, circle: inv.circle_id })
    }
  }

  // An Open door's short address: gives back its link, while the door is open.
  if (a === 'named' && b && !c) {
    if (!doorNameOk(b)) throw new HttpError(404, 'Not found')
    const row = await db.prepare('SELECT c.door_id, n.k FROM door_names n JOIN circles c ON c.id = n.circle_id WHERE n.name = ?').bind(b).first<{ door_id: string | null; k: string }>()
    if (!row) throw new HttpError(404, 'Not found')
    if (!row.door_id) throw new HttpError(404, 'This Open door link has been closed. Ask for the new one.')
    return json({ d: row.door_id, k: row.k })
  }
  // An Open door link: anyone who has it may look, and join, as many times
  // as the leader leaves it open. Nobody taken out comes back in through it.
  if (a === 'door' && b && !c) {
    if (!CIRCLE_ID.test(b)) throw new HttpError(404, 'Not found')
    const door = await db.prepare(`SELECT c.id, c.name, c.leader, c.door_wrapped, m.name AS by_name, (SELECT COUNT(*) FROM circle_members x WHERE x.circle_id = c.id) AS members
      FROM circles c LEFT JOIN circle_members m ON m.circle_id = c.id AND m.user_id = c.leader WHERE c.door_id = ?`).bind(b)
      .first<{ id: string; name: string; leader: string; door_wrapped: string; by_name: string | null; members: number }>()
    if (!door) throw new HttpError(404, 'This Open door link has been closed. Ask for the new one.')
    const already = !!userId && !!(await db.prepare('SELECT 1 FROM circle_members WHERE circle_id = ? AND user_id = ?').bind(door.id, userId).first())
    if (req.method === 'GET') return json({ circle: door.id, wrapped: door.door_wrapped, name: door.name, by: door.by_name, members: door.members, already, door: true })
    if (req.method === 'POST' && userId) {
      const { wrapped, me } = await readJson<{ wrapped: string; me: string }>(req)
      if (!sealedText(wrapped, 500)) throw new HttpError(400, 'Bad request')
      if (already) {
        await db.prepare('UPDATE circle_members SET wrapped = ? WHERE circle_id = ? AND user_id = ?').bind(wrapped, door.id, userId).run()
        return json({ ok: true, circle: door.id })
      }
      if (!sealedText(me, 2000)) throw new HttpError(400, 'Bad request')
      if (await db.prepare('SELECT 1 FROM circle_door_bans WHERE circle_id = ? AND user_id = ?').bind(door.id, userId).first()) throw new HttpError(403, 'This circle’s leader took you out of it.')
      if (door.members >= DOOR_MAX) throw new HttpError(413, `A circle can have up to ${DOOR_MAX} people`)
      const n = await db.prepare('SELECT COUNT(*) AS n FROM circle_members WHERE user_id = ?').bind(userId).first<{ n: number }>()
      if ((n?.n ?? 0) >= MAX_CIRCLES) throw new HttpError(413, `You can be in up to ${MAX_CIRCLES} circles`)
      const res = await db.prepare('INSERT INTO circle_members (circle_id, user_id, mid, wrapped, name, joined) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
        .bind(door.id, userId, random(9), wrapped, me, now).run()
      if (res.meta.changes) ctx.waitUntil(countUp(db, 'door:join'))
      return json({ ok: true, circle: door.id })
    }
  }

  // Asking to lead an Open door circle. The app's maker says yes on /stats.
  if (a === 'lead' && !b && req.method === 'POST') {
    const { note, lang } = await readJson<{ note: string; lang?: string }>(req)
    const words = isAppLang(lang) ? lang : 'en'
    const said = typeof note === 'string' ? note.trim().slice(0, 300) : ''
    if (!said) throw new HttpError(400, 'Bad request')
    const was = await db.prepare('SELECT allowed FROM door_leaders WHERE user_id = ?').bind(userId).first<{ allowed: number | null }>()
    if (was?.allowed) return json({ lead: 'yes' })
    await db.prepare('INSERT INTO door_leaders (user_id, asked, note, lang) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET note = excluded.note, lang = excluded.lang').bind(userId, now, said, words).run()
    if (!was) ctx.waitUntil(tellMaker(env, 'Someone asked to lead an Open door circle', `Someone asked to lead an Open door circle. In their words:\n\n${said}\n\nOpen the private stats page (/stats on the sync service) to say yes, or not now.\n\n— My Quiet Bible`))
    return json({ lead: 'asked' })
  }

  if (!a || !CIRCLE_ID.test(a)) throw new HttpError(404, 'Not found')
  const circle = a
  const mid = await membership(db, circle, userId)
  // An Open door circle: only its leader shares, invites, or renames it.
  const room = await db.prepare('SELECT leader, door_id, door_pub, door_priv, door_link, remnant_of, remnant_priv, remnant_since FROM circles WHERE id = ?').bind(circle)
    .first<{ leader: string | null; door_id: string | null; door_pub: string | null; door_priv: string | null; door_link: string | null
      remnant_of: string | null; remnant_priv: string | null; remnant_since: number | null }>()
  const door = !!room?.leader, leading = door && room!.leader === userId
  const leaderOnly = () => { if (door && !leading) throw new HttpError(403, 'Only the circle’s leader can do that here.') }

  // Who's in it and what's been shared, newest first.
  if (req.method === 'GET' && !b) {
    // Each look at a circle moves one old piece of audio out of the database.
    ctx.waitUntil(moveOldAudio(env, 1).catch(() => {}))
    const [named, members, items, amens, replies, reacts, blocked] = await Promise.all([
      db.prepare('SELECT name FROM circles WHERE id = ?').bind(circle).first<{ name: string }>(),
      db.prepare('SELECT mid, name, streak, joined FROM circle_members WHERE circle_id = ? ORDER BY joined').bind(circle).all(),
      db.prepare(`SELECT i.id, m.mid, i.at, i.body, i.chunks, i.size FROM circle_items i JOIN circle_members m ON m.circle_id = i.circle_id AND m.user_id = i.user_id
        WHERE i.circle_id = ?1 AND (i.chunks = 0 OR i.chunks = (SELECT COUNT(*) FROM circle_chunks k WHERE k.circle_id = ?1 AND k.item = i.id))
        ORDER BY i.at DESC LIMIT 300`).bind(circle).all(),
      db.prepare(`SELECT a.item, m.mid, a.at FROM circle_amens a JOIN circle_members m ON m.circle_id = a.circle_id AND m.user_id = a.user_id
        WHERE a.circle_id = ? ORDER BY a.at`).bind(circle).all<{ item: string; mid: string; at: number }>(),
      db.prepare(`SELECT r.item, r.id, m.mid, r.at, r.body FROM circle_replies r JOIN circle_members m ON m.circle_id = r.circle_id AND m.user_id = r.user_id
        WHERE r.circle_id = ? ORDER BY r.at`).bind(circle).all(),
      db.prepare(`SELECT x.item, m.mid, x.at, x.body FROM circle_reacts x JOIN circle_members m ON m.circle_id = x.circle_id AND m.user_id = x.user_id
        WHERE x.circle_id = ? ORDER BY x.at`).bind(circle).all(),
      db.prepare('SELECT mid FROM circle_blocks WHERE circle_id = ? AND user_id = ?').bind(circle, userId).all<{ mid: string }>(),
    ])
    if (!door) return json({ me: mid, name: named?.name, members: members.results, items: items.results, amens: amens.results, replies: replies.results, reacts: reacts.results,
      blocked: blocked.results.map(r => r.mid), ...(room?.remnant_of ? { remnant: { of: room.remnant_of, priv: room.remnant_priv, since: room.remnant_since } } : {}) })
    // Open door: everyone sees how many prayed with each thing, and nobody
    // but the leader sees who. The others see only the leader and themselves.
    const lead = (await db.prepare('SELECT mid FROM circle_members WHERE circle_id = ? AND user_id = ?').bind(circle, room!.leader).first<{ mid: string }>())?.mid ?? ''
    const prayed: Record<string, number> = {}
    for (const x of amens.results) prayed[x.item] = (prayed[x.item] ?? 0) + 1
    // Its Remnant, if it has one: the leader gets its id, to open it; the
    // others learn only that a few more people read their requests.
    const remnant = (await db.prepare('SELECT id FROM circles WHERE remnant_of = ?').bind(circle).first<{ id: string }>())?.id
    const seen = <T>(rows: T[]) => leading ? rows : rows.filter(r => { const m = (r as { mid: string }).mid; return m === lead || m === mid })
    return json({ me: mid, name: named?.name, members: seen(members.results), items: seen(items.results), amens: seen(amens.results), replies: seen(replies.results),
      reacts: seen(reacts.results), blocked: blocked.results.map(r => r.mid),
      door: { lead, open: !!room!.door_id, pub: room!.door_pub, prayed, ...(remnant ? { remnant: leading ? remnant : true } : {}),
        ...(leading ? { id: room!.door_id, link: room!.door_link, priv: room!.door_priv, named: (await db.prepare('SELECT name FROM door_names WHERE circle_id = ?').bind(circle).first<{ name: string }>())?.name ?? null } : {}) } })
  }
  // Open door, the leader's side: open the link (or a new one in its place), or close it.
  if (b === 'door' && !c) {
    if (!leading) throw new HttpError(403, 'Only the circle’s leader can do that here.')
    if (req.method === 'PUT') {
      const { id, wrapped, link, k } = await readJson<{ id: string; wrapped: string; link: string; k?: string }>(req)
      if (typeof id !== 'string' || !CIRCLE_ID.test(id) || !sealedText(wrapped, 500) || !sealedText(link, 500) || (k !== undefined && !sealedText(k, 64))) throw new HttpError(400, 'Bad request')
      await db.batch([
        db.prepare('UPDATE circles SET door_id = ?, door_wrapped = ?, door_link = ? WHERE id = ?').bind(id, wrapped, link, circle),
        // A named door opened again: its short address moves to the new link.
        ...(k ? [db.prepare('UPDATE door_names SET k = ? WHERE circle_id = ?').bind(k, circle)] : []),
      ])
      return json({ ok: true })
    }
    if (req.method === 'DELETE') {
      await db.prepare('UPDATE circles SET door_id = NULL, door_wrapped = NULL, door_link = NULL WHERE id = ?').bind(circle).run()
      return json({ ok: true })
    }
  }
  // Open door, the leader's short address: myquietbible.com/<name>. The
  // leader sends the open link's secret with it; first come, first served.
  if (b === 'door' && c === 'name' && !d) {
    if (!leading) throw new HttpError(403, 'Only the circle’s leader can do that here.')
    if (req.method === 'PUT') {
      const { name, k } = await readJson<{ name: string; k: string }>(req)
      if (!doorNameOk(name) || !sealedText(k, 64)) throw new HttpError(400, 'Bad request')
      const taken = await db.prepare('SELECT circle_id FROM door_names WHERE name = ?').bind(name).first<{ circle_id: string }>()
      if (taken && taken.circle_id !== circle) throw new HttpError(409, 'That address is taken. Try another.')
      await db.batch([
        db.prepare('DELETE FROM door_names WHERE circle_id = ?').bind(circle),
        db.prepare('INSERT INTO door_names (name, circle_id, k, at) VALUES (?, ?, ?, ?)').bind(name, circle, k, now),
      ])
      return json({ ok: true })
    }
    if (req.method === 'DELETE') {
      await db.prepare('DELETE FROM door_names WHERE circle_id = ?').bind(circle).run()
      return json({ ok: true })
    }
  }
  // Open door, the leader takes someone out: the link won't let them back.
  // A small circle: the one who made it (its first member still in it) can
  // remove someone, say a second account of the same person, left behind
  // when they moved phones (12-18). No ban there: a new invite brings them
  // back. Not in a Remnant, which its Open door's leader looks after.
  if (b === 'members' && c && /^[\w-]{4,20}$/.test(c) && !d && req.method === 'DELETE') {
    if (door) { if (!leading) throw new HttpError(403, 'Only the circle’s leader can do that here.') }
    else if (room?.remnant_of || !await madeIt(db, circle, userId)) throw new HttpError(403, 'Only the one who made this circle can do that.')
    const who = await db.prepare('SELECT user_id FROM circle_members WHERE circle_id = ? AND mid = ?').bind(circle, c).first<{ user_id: string }>()
    if (!who || who.user_id === userId) throw new HttpError(404, 'They’re no longer in this circle.')
    await leave(env, circle, who.user_id, door
      ? [db.prepare('INSERT INTO circle_door_bans (circle_id, user_id, at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').bind(circle, who.user_id, now)] : [])
    return json({ ok: true })
  }
  // Open door prayer requests: sealed to the leader's key, so only the
  // leader reads them. Each person sees only their own (and whether the
  // leader prayed); the leader sees them all.
  if (b === 'requests' && door) {
    if (!c && req.method === 'GET') {
      const rows = leading
        ? await db.prepare(`SELECT q.id, m.mid, q.at, q.epk, q.body, q.prayed, ${PRAYED_N} AS n FROM circle_requests q JOIN circle_members m ON m.circle_id = q.circle_id AND m.user_id = q.user_id
            WHERE q.circle_id = ? ORDER BY q.at DESC LIMIT 300`).bind(circle).all()
        : await db.prepare(`SELECT q.id, q.at, q.prayed, ${PRAYED_N} AS n FROM circle_requests q WHERE q.circle_id = ? AND q.user_id = ? ORDER BY q.at DESC LIMIT 50`).bind(circle, userId).all()
      return json({ requests: rows.results })
    }
    if (!c || !CIRCLE_ID.test(c)) throw new HttpError(404, 'Not found')
    if (!d && req.method === 'PUT') {
      if (leading) throw new HttpError(400, 'Bad request')
      const { epk, body, help } = await readJson<{ epk: string; body: string; help?: unknown }>(req)
      if (!sealedText(epk, 200) || !sealedText(body, 6000)) throw new HttpError(400, 'Bad request')
      const sent = await db.prepare('SELECT COUNT(*) AS n FROM circle_requests WHERE circle_id = ? AND user_id = ? AND at > ?').bind(circle, userId, now - DAY).first<{ n: number }>()
      if ((sent?.n ?? 0) >= ASKS_PER_DAY) throw new HttpError(429, 'That’s all the prayer requests for today. Try again tomorrow.')
      const res = await db.prepare('INSERT INTO circle_requests (circle_id, id, user_id, at, epk, body) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING').bind(circle, c, userId, now, epk, body).run()
      // The leader is told, and its Remnant, if it has one ("something new", as always).
      const remnant = res.meta.changes ? (await db.prepare('SELECT id FROM circles WHERE remnant_of = ?').bind(circle).first<{ id: string }>())?.id : undefined
      const loud = !!res.meta.changes && help === true && await helpOk(db, 'circle_requests', circle, userId, now)
      if (res.meta.changes) ctx.waitUntil(Promise.all([countUp(db, 'door:ask'), notifyCircle(env, circle, userId, room!.leader!, loud), remnant ? notifyCircle(env, remnant, userId, undefined, loud) : undefined]))
      return json({ ok: true })
    }
    if (d === 'prayed' && !e && req.method === 'PUT') {
      if (!leading) throw new HttpError(403, 'Only the circle’s leader can do that here.')
      const prior = await db.prepare('SELECT 1 FROM circle_request_prayers WHERE circle_id = ? AND id = ?').bind(circle, c).first()
      const row = await db.prepare('UPDATE circle_requests SET prayed = ? WHERE circle_id = ? AND id = ? AND prayed IS NULL RETURNING user_id').bind(now, circle, c).first<{ user_id: string }>()
      if (row) await db.prepare('INSERT INTO circle_request_prayers (circle_id, id, user_id, at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING').bind(circle, c, userId, now).run()
      if (row) ctx.waitUntil(Promise.all([countUp(db, 'door:prayed'), prior ? Promise.resolve() : notifyCircle(env, circle, userId, row.user_id)]))
      return json({ ok: true })
    }
    if (!d && req.method === 'DELETE') {
      const gone = await db.prepare('DELETE FROM circle_requests WHERE circle_id = ? AND id = ? AND (user_id = ? OR ?) RETURNING id').bind(circle, c, userId, leading ? 1 : 0).first()
      if (gone) await db.prepare('DELETE FROM circle_request_prayers WHERE circle_id = ? AND id = ?').bind(circle, c).run()
      return json({ ok: true })
    }
  }
  // A Remnant: the prayer requests that came in through its Open door since
  // it was made, still sealed (its people open them with the door's key,
  // which only they hold), and how many prayed for each.
  if (b === 'newcomers' && room?.remnant_of) {
    const of = room.remnant_of, since = room.remnant_since ?? now
    const doorRow = await db.prepare('SELECT leader FROM circles WHERE id = ?').bind(of).first<{ leader: string | null }>()
    if (!doorRow?.leader) throw new HttpError(404, 'Not found')
    if (!c && req.method === 'GET') {
      const rows = await db.prepare(`SELECT q.id, q.at, q.epk, q.body, ${PRAYED_N} AS n,
          EXISTS (SELECT 1 FROM circle_request_prayers p WHERE p.circle_id = q.circle_id AND p.id = q.id AND p.user_id = ?3) AS mine,
          q.user_id = ?3 AS own
        FROM circle_requests q WHERE q.circle_id = ?1 AND q.at >= ?2 ORDER BY q.at DESC LIMIT 300`).bind(of, since, userId).all()
      return json({ requests: rows.results })
    }
    if (c && CIRCLE_ID.test(c) && d === 'prayed' && !e && req.method === 'PUT') {
      const q = await db.prepare(`SELECT q.user_id, q.prayed, ${PRAYED_N} AS n FROM circle_requests q WHERE q.circle_id = ? AND q.id = ? AND q.at >= ?`).bind(of, c, since)
        .first<{ user_id: string; prayed: number | null; n: number }>()
      if (!q) throw new HttpError(404, 'Not found')
      const res = await db.prepare('INSERT INTO circle_request_prayers (circle_id, id, user_id, at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING').bind(of, c, userId, now).run()
      if (userId === doorRow.leader && !q.prayed) await db.prepare('UPDATE circle_requests SET prayed = ? WHERE circle_id = ? AND id = ?').bind(now, of, c).run()
      // Told once, at the first prayer: never a stream of pings.
      if (res.meta.changes) ctx.waitUntil(Promise.all([countUp(db, 'door:prayed'), q.n ? Promise.resolve() : notifyCircle(env, of, userId, q.user_id)]))
      return json({ ok: true })
    }
  }
  // Graduation: the Open door's leader invites one person from the door into
  // its Remnant. Only that person is ever handed the invite; it works once,
  // ends after two weeks (or at once on Not now), and the leader, the person,
  // and the Remnant can all see where it stands.
  if (b === 'graduate' && door) {
    const remnant = (await db.prepare('SELECT id FROM circles WHERE remnant_of = ?').bind(circle).first<{ id: string }>())?.id
    if (!c && req.method === 'GET') {
      if (leading) {
        // Kept 60 days after ending, so "Invite ended" can show for a while.
        const [invites, joined] = await Promise.all([
          db.prepare(`SELECT m.mid, g.at, g.expires FROM remnant_invites g JOIN circle_members m ON m.circle_id = g.circle_id AND m.user_id = g.user_id
            WHERE g.circle_id = ? AND g.remnant_id = ? AND g.expires > ?`).bind(circle, remnant ?? '', now - 60 * DAY).all(),
          db.prepare(`SELECT m.mid FROM circle_members m JOIN circle_members r ON r.user_id = m.user_id AND r.circle_id = ?
            WHERE m.circle_id = ? AND m.user_id != ?`).bind(remnant ?? '', circle, userId).all<{ mid: string }>(),
        ])
        return json({ remnant: remnant ?? null, invites: invites.results, joined: joined.results.map(r => r.mid) })
      }
      const g = remnant ? await db.prepare('SELECT g.remnant_id, g.wrapped, g.at, g.expires, c.name FROM remnant_invites g JOIN circles c ON c.id = g.remnant_id WHERE g.circle_id = ? AND g.user_id = ? AND g.remnant_id = ? AND g.expires > ?')
        .bind(circle, userId, remnant, now).first() : null
      const inIt = !!g && !!(await db.prepare('SELECT 1 FROM circle_members WHERE circle_id = ? AND user_id = ?').bind(remnant, userId).first())
      return json({ invite: g && !inIt ? g : null })
    }
    if (c === 'join' && !d && req.method === 'POST') {
      if (leading || !remnant) throw new HttpError(404, 'Not found')
      const { wrapped, me } = await readJson<{ wrapped: string; me: string }>(req)
      if (!sealedText(wrapped, 500) || !sealedText(me, 2000)) throw new HttpError(400, 'Bad request')
      const g = await db.prepare('SELECT 1 FROM remnant_invites WHERE circle_id = ? AND user_id = ? AND remnant_id = ? AND expires > ?').bind(circle, userId, remnant, now).first()
      if (!g) throw new HttpError(404, 'This invite has been used or has expired. Ask for a new one.')
      const members = await db.prepare('SELECT COUNT(*) AS n FROM circle_members WHERE circle_id = ?').bind(remnant).first<{ n: number }>()
      const most = await capOf(db, remnant)
      if ((members?.n ?? 0) >= most) throw new HttpError(413, `A circle can have up to ${most} people`)
      const n = await db.prepare('SELECT COUNT(*) AS n FROM circle_members WHERE user_id = ?').bind(userId).first<{ n: number }>()
      if ((n?.n ?? 0) >= MAX_CIRCLES) throw new HttpError(413, `You can be in up to ${MAX_CIRCLES} circles`)
      await db.batch([
        db.prepare('INSERT INTO circle_members (circle_id, user_id, mid, wrapped, name, joined) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING').bind(remnant, userId, random(9), wrapped, me, now),
        db.prepare('DELETE FROM remnant_invites WHERE circle_id = ? AND user_id = ?').bind(circle, userId),
      ])
      ctx.waitUntil(notifyCircle(env, remnant, userId))
      return json({ ok: true, circle: remnant })
    }
    // Not now: the invite just ends. The leader sees "Invite ended", not why.
    if (!c && req.method === 'DELETE') {
      await db.prepare('UPDATE remnant_invites SET expires = ? WHERE circle_id = ? AND user_id = ? AND expires > ?').bind(now, circle, userId, now).run()
      return json({ ok: true })
    }
    if (c && /^[\w-]{4,20}$/.test(c) && !d && req.method === 'PUT') {
      if (!leading) throw new HttpError(403, 'Only the circle’s leader can do that here.')
      if (!remnant) throw new HttpError(404, 'Not found')
      const { wrapped, name } = await readJson<{ wrapped: string; name: string }>(req)
      if (!sealedText(wrapped, 500) || !sealedText(name, 2000)) throw new HttpError(400, 'Bad request')
      const who = await db.prepare('SELECT user_id FROM circle_members WHERE circle_id = ? AND mid = ?').bind(circle, c).first<{ user_id: string }>()
      if (!who || who.user_id === userId) throw new HttpError(404, 'They’re no longer in this circle.')
      if (await db.prepare('SELECT 1 FROM circle_members WHERE circle_id = ? AND user_id = ?').bind(remnant, who.user_id).first()) return json({ ok: true })
      await db.prepare(`INSERT INTO remnant_invites (circle_id, remnant_id, user_id, by_user, wrapped, name, at, expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT DO UPDATE SET remnant_id = excluded.remnant_id, by_user = excluded.by_user, wrapped = excluded.wrapped, name = excluded.name, at = excluded.at, expires = excluded.expires`)
        .bind(circle, remnant, who.user_id, userId, wrapped, name, now, now + GRADUATE_DAYS * DAY).run()
      ctx.waitUntil(notifyCircle(env, circle, userId, who.user_id))
      return json({ ok: true, expires: now + GRADUATE_DAYS * DAY })
    }
  }
  // A Remnant: who has been invited from its Open door and hasn't answered
  // yet (their names sealed with the Remnant's key), so the team knows.
  if (b === 'waiting' && !c && req.method === 'GET' && room?.remnant_of) {
    const rows = await db.prepare(`SELECT g.name, g.at, g.expires, m.mid AS by FROM remnant_invites g LEFT JOIN circle_members m ON m.circle_id = g.remnant_id AND m.user_id = g.by_user
      WHERE g.remnant_id = ? AND g.circle_id = ? AND g.expires > ? ORDER BY g.at`).bind(circle, room.remnant_of, now).all()
    return json({ waiting: rows.results })
  }
  // Joining with a code, on the member's side: make one, see who typed it,
  // and allow them by sealing the circle key to their public key.
  if (b === 'code') {
    leaderOnly()
    if (!c && req.method === 'POST') {
      const open = await db.prepare('SELECT COUNT(*) AS n FROM circle_codes WHERE circle_id = ? AND expires > ?').bind(circle, now).first<{ n: number }>()
      if ((open?.n ?? 0) >= 5) throw new HttpError(429, 'Several codes are already waiting. Try again in a few minutes.')
      await db.prepare('DELETE FROM circle_codes WHERE expires < ?').bind(now).run()
      for (let i = 0; i < 5; i++) {
        const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0')
        const res = await db.prepare('INSERT INTO circle_codes (code, circle_id, user_id, created, expires) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
          .bind(code, circle, userId, now, now + CODE_MS).run()
        if (res.meta.changes) return json({ code, expires: now + CODE_MS })
      }
      throw new HttpError(503, 'Try again')
    }
    if (!c || !/^\d{6}$/.test(c) || d) throw new HttpError(404, 'Not found')
    if (req.method === 'DELETE') {
      await db.prepare('DELETE FROM circle_codes WHERE code = ? AND circle_id = ? AND user_id = ?').bind(c, circle, userId).run()
      return json({ ok: true })
    }
    const row = await db.prepare('SELECT pub, label, sealed FROM circle_codes WHERE code = ? AND circle_id = ? AND user_id = ? AND expires > ?').bind(c, circle, userId, now)
      .first<{ pub: string | null; label: string | null; sealed: string | null }>()
    if (!row) throw new HttpError(404, 'This code has expired. Make a new one.')
    if (req.method === 'GET') return json({ pub: row.pub, label: row.label, allowed: !!row.sealed })
    if (req.method === 'PUT') {
      const { epk, sealed } = await readJson<{ epk: string; sealed: string }>(req)
      if (!sealedText(epk, 200) || !sealedText(sealed, 500)) throw new HttpError(400, 'Bad request')
      const res = await db.prepare('UPDATE circle_codes SET epk = ?, sealed = ? WHERE code = ? AND circle_id = ? AND user_id = ? AND joiner IS NOT NULL AND sealed IS NULL AND expires > ?')
        .bind(epk, sealed, c, circle, userId, now).run()
      if (!res.meta.changes) throw new HttpError(404, 'They stopped waiting. Make a new code.')
      return json({ ok: true })
    }
  }
  // The circle's own name: anyone in it may change it. It's sealed with
  // the circle's key, so this side never knows what it says.
  if (b === 'name' && !c && req.method === 'PUT') {
    leaderOnly()
    const { name } = await readJson<{ name: string }>(req)
    if (!sealedText(name, 2000)) throw new HttpError(400, 'Bad request')
    await db.prepare('UPDATE circles SET name = ? WHERE id = ?').bind(name, circle).run()
    return json({ ok: true })
  }
  // Your name in this circle.
  if (b === 'me' && !c) {
    if (req.method === 'PUT') {
      const { me } = await readJson<{ me: string }>(req)
      if (!sealedText(me, 2000)) throw new HttpError(400, 'Bad request')
      await db.prepare('UPDATE circle_members SET name = ? WHERE circle_id = ? AND user_id = ?').bind(me, circle, userId).run()
      return json({ ok: true })
    }
    if (req.method === 'DELETE') { await leave(env, circle, userId); return json({ ok: true }) }
  }
  // Your streaks, for this circle to see, if you turned that on.
  if (b === 'streak' && !c) {
    if (req.method === 'PUT') {
      const { streak } = await readJson<{ streak: string }>(req)
      if (!sealedText(streak, 12000)) throw new HttpError(400, 'Bad request')
      await db.prepare('UPDATE circle_members SET streak = ?, streak_at = ? WHERE circle_id = ? AND user_id = ?').bind(streak, now, circle, userId).run()
      return json({ ok: true })
    }
    if (req.method === 'DELETE') {
      await db.prepare('UPDATE circle_members SET streak = NULL, streak_at = NULL WHERE circle_id = ? AND user_id = ?').bind(circle, userId).run()
      return json({ ok: true })
    }
  }
  // Block someone in this circle: you stop seeing what they share or write
  // here, and hearing about it. They aren't told.
  if (b === 'blocks' && c && /^[\w-]{4,20}$/.test(c) && !d) {
    if (c === mid) throw new HttpError(400, 'Bad request')
    if (req.method === 'PUT') {
      await db.prepare('INSERT INTO circle_blocks (user_id, circle_id, mid, at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING').bind(userId, circle, c, now).run()
      return json({ ok: true })
    }
    if (req.method === 'DELETE') {
      await db.prepare('DELETE FROM circle_blocks WHERE user_id = ? AND circle_id = ? AND mid = ?').bind(userId, circle, c).run()
      return json({ ok: true })
    }
  }
  // Report something someone shared or wrote. It's sealed here, so `what` is
  // the words the person reporting saw, sent by them on purpose.
  if (b === 'report' && !c && req.method === 'POST') {
    const r = await readJson<{ mid: string; item?: string; reply?: string; what: string }>(req)
    const what = typeof r.what === 'string' ? r.what.trim().slice(0, 4000) : ''
    const id = (v: unknown) => v == null ? null : typeof v === 'string' && CIRCLE_ID.test(v) ? v : undefined
    const item = id(r.item), reply = id(r.reply)
    if (typeof r.mid !== 'string' || r.mid === mid || !what || item === undefined || reply === undefined) throw new HttpError(400, 'Bad request')
    const about = await db.prepare('SELECT user_id FROM circle_members WHERE circle_id = ? AND mid = ?').bind(circle, r.mid).first<{ user_id: string }>()
    if (!about) throw new HttpError(404, 'They’re no longer in this circle.')
    const sent = await db.prepare('SELECT COUNT(*) AS n FROM circle_reports WHERE by_user = ? AND at > ?').bind(userId, now - DAY).first<{ n: number }>()
    if ((sent?.n ?? 0) >= REPORTS_PER_DAY) throw new HttpError(429, 'Too many reports today. Try again tomorrow.')
    await db.prepare('INSERT INTO circle_reports (id, circle_id, by_user, about, item, reply, what, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(random(12), circle, userId, about.user_id, item, reply, what, now).run()
    ctx.waitUntil(tellAboutReport(env, what))
    return json({ ok: true })
  }
  if (b === 'invites' && !c && req.method === 'POST') {
    leaderOnly()
    const { id, wrapped } = await readJson<{ id: string; wrapped: string }>(req)
    if (typeof id !== 'string' || !CIRCLE_ID.test(id) || !sealedText(wrapped, 500)) throw new HttpError(400, 'Bad request')
    const open = await db.prepare('SELECT COUNT(*) AS n FROM circle_invites WHERE circle_id = ? AND expires > ?').bind(circle, now).first<{ n: number }>()
    if ((open?.n ?? 0) >= 20) throw new HttpError(413, 'Too many unused invites. Try again in a few days.')
    await db.batch([
      db.prepare('DELETE FROM circle_invites WHERE expires < ?').bind(now),
      db.prepare('INSERT INTO circle_invites (id, circle_id, user_id, wrapped, expires) VALUES (?, ?, ?, ?, ?)').bind(id, circle, userId, wrapped, now + INVITE_DAYS * DAY),
    ])
    return json({ ok: true, expires: now + INVITE_DAYS * DAY })
  }
  if (b !== 'items' || !c || !CIRCLE_ID.test(c)) throw new HttpError(404, 'Not found')
  const item = c
  const own = () => db.prepare('SELECT chunks, size, help FROM circle_items WHERE circle_id = ? AND id = ? AND user_id = ?').bind(circle, item, userId).first<{ chunks: number; size: number; help: number | null }>()

  if (!d) {
    if (req.method === 'PUT') {
      leaderOnly()
      // help: a Pray for me request, so its notification is loud. Only the
      // flag: the words stay sealed.
      const { body, chunks, size, help } = await readJson<{ body: string; chunks: number; size: number; help?: unknown }>(req)
      if (!sealedText(body) || !Number.isInteger(chunks) || chunks < 0 || chunks > MAX_CHUNKS || !Number.isInteger(size) || size < 0 || size > MAX_CHUNKS * CHUNK_MAX) throw new HttpError(400, 'Bad request')
      const used = await db.prepare('SELECT COALESCE(SUM(size), 0) AS n FROM circle_items WHERE circle_id = ?').bind(circle).first<{ n: number }>()
      if ((used?.n ?? 0) + size > CIRCLE_QUOTA) throw new HttpError(413, 'This circle is full. Delete some older prayers to make room.')
      // Checked again inside the write, so items sent side by side can't all slip under the limit.
      const res = await db.prepare(`INSERT INTO circle_items (circle_id, id, user_id, at, body, chunks, size) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
        WHERE (SELECT COALESCE(SUM(size), 0) FROM circle_items WHERE circle_id = ?1) + ?7 <= ?8 ON CONFLICT DO NOTHING`)
        .bind(circle, item, userId, now, body, chunks, size, CIRCLE_QUOTA).run()
      if (!res.meta.changes && !(await own())) throw new HttpError(409, 'Try again')
      const loud = !!res.meta.changes && help === true && await helpOk(db, 'circle_items', circle, userId, now)
      // A prayer is news once its audio is all there (see the chunks below):
      // a voice Pray for me keeps its loudness until then.
      if (res.meta.changes && !chunks) ctx.waitUntil(notifyCircle(env, circle, userId, undefined, loud))
      else if (loud) await db.prepare('UPDATE circle_items SET help = 1 WHERE circle_id = ? AND id = ?').bind(circle, item).run()
      return json({ ok: true })
    }
    if (req.method === 'DELETE') {
      if (!(await own())) throw new HttpError(404, 'Not found')
      await db.batch(['circle_chunks', 'circle_amens', 'circle_reacts', 'circle_replies'].map(t => db.prepare(`DELETE FROM ${t} WHERE circle_id = ? AND item = ?`).bind(circle, item)).concat(
        db.prepare('DELETE FROM circle_items WHERE circle_id = ? AND id = ?').bind(circle, item)))
      await dropAudio(env, circleKey(circle, item))
      return json({ ok: true })
    }
  }
  // Its words or verses changed by the one who shared it: sealed again
  // whole, under the same address. Quiet: nobody is told.
  if (d === 'body' && !e && req.method === 'PUT') {
    leaderOnly()
    const { body } = await readJson<{ body: string }>(req)
    if (!sealedText(body)) throw new HttpError(400, 'Bad request')
    const res = await db.prepare('UPDATE circle_items SET body = ? WHERE circle_id = ? AND id = ? AND user_id = ?').bind(body, circle, item, userId).run()
    if (!res.meta.changes) throw new HttpError(404, 'Not found')
    return json({ ok: true })
  }
  // Replies: anyone in the circle may write one; only its writer removes it.
  if (d === 'replies' && e && CIRCLE_ID.test(e)) {
    if (req.method === 'PUT') {
      leaderOnly()
      const { body } = await readJson<{ body: string }>(req)
      if (!sealedText(body, 6000)) throw new HttpError(400, 'Bad request')
      if (!(await db.prepare('SELECT 1 FROM circle_items WHERE circle_id = ? AND id = ?').bind(circle, item).first())) throw new HttpError(404, 'Not found')
      const n = await db.prepare('SELECT COUNT(*) AS n FROM circle_replies WHERE circle_id = ? AND item = ?').bind(circle, item).first<{ n: number }>()
      if ((n?.n ?? 0) >= 200) throw new HttpError(413, 'This has as many replies as it can hold')
      const res = await db.prepare('INSERT INTO circle_replies (circle_id, item, id, user_id, at, body) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING').bind(circle, item, e, userId, now, body).run()
      if (res.meta.changes) ctx.waitUntil(notifyCircle(env, circle, userId))
      return json({ ok: true })
    }
    if (req.method === 'DELETE') {
      await db.prepare('DELETE FROM circle_replies WHERE circle_id = ? AND item = ? AND id = ? AND user_id = ?').bind(circle, item, e, userId).run()
      return json({ ok: true })
    }
  }
  if (d === 'amen' && !e) {
    if (req.method === 'PUT') {
      const it = await db.prepare('SELECT user_id FROM circle_items WHERE circle_id = ? AND id = ?').bind(circle, item).first<{ user_id: string }>()
      if (!it) throw new HttpError(404, 'Not found')
      const res = await db.prepare('INSERT INTO circle_amens (circle_id, item, user_id, at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING').bind(circle, item, userId, now).run()
      // A 🙏 is news only to the one who shared it (as with the dot).
      if (res.meta.changes) ctx.waitUntil(notifyCircle(env, circle, userId, it.user_id))
      return json({ ok: true })
    }
    if (req.method === 'DELETE') {
      await db.prepare('DELETE FROM circle_amens WHERE circle_id = ? AND item = ? AND user_id = ?').bind(circle, item, userId).run()
      return json({ ok: true })
    }
  }
  // Your reactions on it (❤️ 💪 🙌), sealed. `added`: one was just given,
  // which makes it news to whoever shared it; taking one back isn't.
  if (d === 'react' && !e) {
    if (req.method === 'PUT') {
      leaderOnly()
      const { body, added } = await readJson<{ body: string; added?: boolean }>(req)
      if (!sealedText(body, 500)) throw new HttpError(400, 'Bad request')
      const it = await db.prepare('SELECT user_id FROM circle_items WHERE circle_id = ? AND id = ?').bind(circle, item).first<{ user_id: string }>()
      if (!it) throw new HttpError(404, 'Not found')
      await db.prepare(`INSERT INTO circle_reacts (circle_id, item, user_id, at, body) VALUES (?1, ?2, ?3, ?4, ?5)
        ON CONFLICT DO UPDATE SET body = excluded.body, at = CASE WHEN ?6 THEN excluded.at ELSE circle_reacts.at END`).bind(circle, item, userId, now, body, added ? 1 : 0).run()
      if (added) ctx.waitUntil(notifyCircle(env, circle, userId, it.user_id))
      return json({ ok: true })
    }
    if (req.method === 'DELETE') {
      await db.prepare('DELETE FROM circle_reacts WHERE circle_id = ? AND item = ? AND user_id = ?').bind(circle, item, userId).run()
      return json({ ok: true })
    }
  }
  // A prayer's sealed audio, one chunk at a time.
  const n = Number(d)
  if (!d || e || !Number.isInteger(n) || n < 0 || n >= MAX_CHUNKS) throw new HttpError(404, 'Not found')
  if (req.method === 'GET') {
    const row = await db.prepare('SELECT data FROM circle_chunks WHERE circle_id = ? AND item = ? AND n = ?').bind(circle, item, n).first<{ data: unknown }>()
    const audio = row && await audioOf(env, row.data, circleKey(circle, item, n))
    if (!audio) throw new HttpError(404, 'Not found')
    // Heard from the database: it moves over to R2 (one more piece too) while this goes out.
    if (env.AUDIO && bytes(row.data).byteLength) ctx.waitUntil(moveOldAudio(env, 1).catch(() => {}))
    return new Response(audio, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } })
  }
  if (req.method === 'PUT') {
    const it = await own()
    if (!it || n >= it.chunks) throw new HttpError(404, 'Not found')
    const data = await req.arrayBuffer()
    if (!data.byteLength || data.byteLength > CHUNK_MAX) throw new HttpError(413, 'Chunk too large')
    // The circle's limit counts each item at the size it declared, so its
    // audio may not grow past that: the chunks stored, with this one in
    // place of any it replaces, must fit. Checked inside each write.
    // In R2 when there is one: the row then holds only the size. R2 first,
    // so a piece is never counted as there before its bytes are.
    const r2 = !!env.AUDIO
    if (r2) await env.AUDIO!.put(circleKey(circle, item, n), data)
    const fits = `(SELECT COALESCE(SUM(${STORED}), 0) FROM circle_chunks WHERE circle_id = ?1 AND item = ?2 AND n != ?3) + ?5 <= ?6`
    const row = r2 ? new ArrayBuffer(0) : data, size = r2 ? data.byteLength : null
    const res = await db.prepare(`INSERT INTO circle_chunks (circle_id, item, n, data, size) SELECT ?1, ?2, ?3, ?4, ?7 WHERE ${fits} ON CONFLICT DO NOTHING`)
      .bind(circle, item, n, row, data.byteLength, it.size, size).run()
    if (!res.meta.changes) {
      const replaced = await db.prepare(`UPDATE circle_chunks SET data = ?4, size = ?7 WHERE circle_id = ?1 AND item = ?2 AND n = ?3 AND ${fits}`)
        .bind(circle, item, n, row, data.byteLength, it.size, size).run()
      if (!replaced.meta.changes) {
        // Too big for what it said. Its bytes already went over this piece's
        // R2 copy, so they must not stay there: a row counting the smaller
        // piece would otherwise stand for them, and the circle's limit (the
        // sizes declared) could be passed without end. The piece goes, row
        // and copy, and is whole again once sent at its right size. A row
        // still holding its bytes in the database keeps them (they are what
        // is heard), and only the R2 copy goes.
        if (r2) {
          await db.prepare('DELETE FROM circle_chunks WHERE circle_id = ? AND item = ? AND n = ? AND size IS NOT NULL').bind(circle, item, n).run()
          await env.AUDIO!.delete(circleKey(circle, item, n))
        }
        throw new HttpError(413, 'This prayer is larger than it said it would be')
      }
    }
    // Each piece sent moves a few old ones out of the database too.
    if (r2) ctx.waitUntil(moveOldAudio(env, 1).catch(() => {}))
    // The last piece of a prayer's audio: now the others can hear it.
    if (res.meta.changes && ((await db.prepare('SELECT COUNT(*) AS n FROM circle_chunks WHERE circle_id = ? AND item = ?').bind(circle, item).first<{ n: number }>())?.n === it.chunks)) {
      // A voice Pray for me rings loud, as a written one does. Once: a piece
      // taken out (too big, above) and sent again completes it again.
      const loud = it.help === 1 && !!(await db.prepare('UPDATE circle_items SET help = NULL WHERE circle_id = ? AND id = ? AND help = 1').bind(circle, item).run()).meta.changes
      ctx.waitUntil(notifyCircle(env, circle, userId, undefined, loud))
    }
    return json({ ok: true })
  }
  throw new HttpError(404, 'Not found')
}

// A new device asking for the account key, and a device that holds it
// passing it on, sealed to the new one's public key.
const APPROVE_ID = /^[\w-]{16,40}$/
async function approveRoute(req: Request, env: Env, parts: string[]): Promise<Response> {
  const userId = await session(req, env)
  const db = env.DB, now = Date.now()
  const [id] = parts
  if (!id) {
    if (req.method === 'GET') {
      const rows = await db.prepare('SELECT id, pub, label, created AS at FROM approvals WHERE user_id = ? AND sealed IS NULL AND expires > ? ORDER BY created')
        .bind(userId, now).all()
      return json({ requests: rows.results })
    }
    if (req.method === 'POST') {
      const { pub, label } = await readJson<{ pub: string; label: string }>(req)
      if (!sealedText(pub, 200) || typeof label !== 'string' || label.length > 60) throw new HttpError(400, 'Bad request')
      const open = await db.prepare('SELECT COUNT(*) AS n FROM approvals WHERE user_id = ? AND expires > ?').bind(userId, now).first<{ n: number }>()
      if ((open?.n ?? 0) >= 5) throw new HttpError(429, 'Too many devices waiting. Try again tomorrow.')
      const rid = random(16)
      await db.batch([
        db.prepare('DELETE FROM approvals WHERE expires < ?').bind(now),
        db.prepare('INSERT INTO approvals (id, user_id, pub, label, created, expires) VALUES (?, ?, ?, ?, ?, ?)').bind(rid, userId, pub, label, now, now + DAY),
      ])
      return json({ id: rid })
    }
  }
  if (!id || !APPROVE_ID.test(id) || parts.length > 1) throw new HttpError(404, 'Not found')
  if (req.method === 'GET') {
    const row = await db.prepare('SELECT epk, sealed FROM approvals WHERE id = ? AND user_id = ? AND expires > ?').bind(id, userId, now).first<{ epk: string | null; sealed: string | null }>()
    if (!row) throw new HttpError(404, 'This request has expired. Ask again.')
    return json(row)
  }
  if (req.method === 'PUT') {
    const { epk, sealed } = await readJson<{ epk: string; sealed: string }>(req)
    if (!sealedText(epk, 200) || !sealedText(sealed, 500)) throw new HttpError(400, 'Bad request')
    const res = await db.prepare('UPDATE approvals SET epk = ?, sealed = ? WHERE id = ? AND user_id = ? AND sealed IS NULL AND expires > ?').bind(epk, sealed, id, userId, now).run()
    if (!res.meta.changes) throw new HttpError(404, 'That device stopped waiting. Ask it to try again.')
    return json({ ok: true })
  }
  if (req.method === 'DELETE') {
    await db.prepare('DELETE FROM approvals WHERE id = ? AND user_id = ?').bind(id, userId).run()
    return json({ ok: true })
  }
  throw new HttpError(404, 'Not found')
}

// Signing in another device with a code. The signed-in side makes the code,
// sees who typed it, and allows them by sealing a sign-in to their public
// key. The new side isn't signed in yet: it types the code (leaving its
// public key) and picks up what was sealed to it. Guessing a code gets
// nobody in: the signed-in person still has to allow, after checking that
// both screens show the same four digits.
async function deviceCodeRoute(req: Request, env: Env, parts: string[]): Promise<Response> {
  const db = env.DB, now = Date.now()
  const [code, step] = parts
  if (!code) {
    if (req.method !== 'POST') throw new HttpError(404, 'Not found')
    const userId = await session(req, env)
    const open = await db.prepare('SELECT COUNT(*) AS n FROM device_codes WHERE user_id = ? AND expires > ?').bind(userId, now).first<{ n: number }>()
    if ((open?.n ?? 0) >= 5) throw new HttpError(429, 'Several codes are already waiting. Try again in a few minutes.')
    await db.prepare('DELETE FROM device_codes WHERE expires < ?').bind(now).run()
    for (let i = 0; i < 5; i++) {
      const c = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0')
      const res = await db.prepare('INSERT INTO device_codes (code, user_id, created, expires) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING')
        .bind(c, userId, now, now + CODE_MS).run()
      if (res.meta.changes) return json({ code: c, expires: now + CODE_MS })
    }
    throw new HttpError(503, 'Try again')
  }
  if (!/^\d{6}$/.test(code) || parts.length > 2) throw new HttpError(404, 'Not found')

  // The new device, not signed in.
  if (req.method === 'POST' && step === 'ask') {
    const { pub, label } = await readJson<{ pub: string; label: string }>(req)
    if (!sealedText(pub, 200) || typeof label !== 'string' || label.length > 60) throw new HttpError(400, 'Bad request')
    const ip = await ipKey(req, env)
    const tried = await guess(db, 'device_code_misses', ip, now)
    // The same ask again (a second tap, a retry) finds its own request.
    const row = await db.prepare('UPDATE device_codes SET pub = ?, label = ? WHERE code = ? AND (pub IS NULL OR pub = ?) AND expires > ? RETURNING code')
      .bind(pub, label, code, pub, now).first()
    if (!row) {
      await tried.wrong()
      throw new HttpError(404, 'That code isn’t right, or it has expired. Check it and try again.')
    }
    await tried.right()
    return json({ ok: true })
  }
  if (req.method === 'POST' && step === 'take') {
    const { pub } = await readJson<{ pub: string }>(req)
    if (!sealedText(pub, 200)) throw new HttpError(400, 'Bad request')
    const row = await db.prepare('SELECT epk, sealed FROM device_codes WHERE code = ? AND pub = ? AND expires > ?').bind(code, pub, now)
      .first<{ epk: string | null; sealed: string | null }>()
    if (!row) throw new HttpError(404, 'That code was closed on the other device, or it expired. Make a new one there.')
    // Picked up: it's done with.
    if (row.sealed) await db.prepare('DELETE FROM device_codes WHERE code = ?').bind(code).run()
    return json(row)
  }
  if (req.method === 'POST' && step === 'stop') {
    const { pub } = await readJson<{ pub: string }>(req)
    if (!sealedText(pub, 200)) throw new HttpError(400, 'Bad request')
    await db.prepare('UPDATE device_codes SET pub = NULL, label = NULL WHERE code = ? AND pub = ? AND sealed IS NULL').bind(code, pub).run()
    return json({ ok: true })
  }

  // The signed-in device that made the code.
  if (step) throw new HttpError(404, 'Not found')
  const userId = await session(req, env)
  if (req.method === 'GET') {
    const row = await db.prepare('SELECT pub, label FROM device_codes WHERE code = ? AND user_id = ? AND expires > ?').bind(code, userId, now)
      .first<{ pub: string | null; label: string | null }>()
    if (!row) throw new HttpError(404, 'This code has expired.')
    return json(row)
  }
  if (req.method === 'PUT') {
    const { pub, epk, sealed } = await readJson<{ pub: string; epk: string; sealed: string }>(req)
    if (!sealedText(pub, 200) || !sealedText(epk, 200) || !sealedText(sealed)) throw new HttpError(400, 'Bad request')
    const res = await db.prepare('UPDATE device_codes SET epk = ?, sealed = ? WHERE code = ? AND user_id = ? AND pub = ? AND sealed IS NULL AND expires > ?')
      .bind(epk, sealed, code, userId, pub, now).run()
    if (!res.meta.changes) throw new HttpError(404, 'That device stopped waiting. Ask it to type the code again.')
    return json({ ok: true })
  }
  if (req.method === 'DELETE') {
    await db.prepare('DELETE FROM device_codes WHERE code = ? AND user_id = ?').bind(code, userId).run()
    return json({ ok: true })
  }
  throw new HttpError(404, 'Not found')
}

// ---------------------------------------------------------------------------
// Counting how many use the app, without knowing who (src/lib/hello.ts).
// Each device says hello at most once a day with a few yes/no answers; the
// service adds one to some counters. No id, no address, nothing else kept.

/** The Monday that starts the ISO week a day falls in, like "2026-11-30". */
export const mondayOf = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7))).toISOString().slice(0, 10)

/** The ISO week a day falls in, like "2026-W45". */
export function isoWeek(d: Date) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7))
  const y = t.getUTCFullYear()
  const week = Math.ceil(((t.getTime() - Date.UTC(y, 0, 1)) / DAY + 1) / 7)
  return `${y}-W${String(week).padStart(2, '0')}`
}

// The app's languages (src/i18n.ts): an id like "de" or "zh-hant". Emails and
// notifications have words in English, French and Spanish; the others read English.
const LANGS = ['en', 'fr', 'es']
const KEEPS = ['7', '30', '90']
// The last nine: grace when prayer falls behind (src/lib/tally.ts).
const TALLIES = ['pr', 'ch', 'sh', 'bm', 'hl', 'nt', 'se', 'wb', 'wa', 'fs', 'fo', 'fh', 'ga', 'fp', 'rs', 'rn', 'bo', 'ra']
// What's also counted by the Bible open on the device: pray, read, share,
// highlight, bookmark, note, search.
const BY_BIBLE = ['pr', 'ch', 'sh', 'hl', 'bm', 'nt', 'se']
// Bibles still under copyright that people look for by name (src/lib/looked.ts PAID).
const PAID_NAMES: Record<string, string> = {
  niv: 'NIV', esv: 'ESV', nlt: 'NLT', nkjv: 'NKJV', csb: 'CSB', nasb: 'NASB', nrsv: 'NRSV', rsv: 'RSV', amp: 'Amplified', msg: 'The Message',
  cev: 'CEV', gnt: 'Good News', nirv: 'NIrV', net: 'NET', tpt: 'Passion', nabre: 'NABRE', mev: 'MEV', ncv: 'NCV',
  s21: 'Segond 21', nbs: 'NBS', colombe: 'Colombe', semeur: 'Semeur', pdv: 'Parole de Vie', tob: 'TOB', jerusalem: 'Jérusalem',
  rvr1960: 'RVR 1960', nvi: 'NVI', ntv: 'NTV', lbla: 'LBLA', dhh: 'DHH',
}
// Choices kept on purpose, as the app names them (src/lib/hello.ts CHOICES),
// with what each is, for the numbers page.
const CHOICES: [string, string][] = [
  ['vp', 'Bible switcher in the search bar'], ['ap', 'Read along icon in the search bar'],
  ['db', 'Brown prayer buttons'], ['dh', 'Honey prayer buttons'],
  ['ff', 'Bars don’t fade while scrolling'], ['hc', 'Clock hidden on an upright iPad'],
  ['os', 'Read along over highlights: Soft'], ['ou', 'Read along over highlights: Underline'],
  ['ps', 'Slow pen for highlights'],
  ['xs', 'Extra button: Saved'], ['xt', 'Extra button: Study mode'], ['xa', 'Extra button: Read along'],
  ['tm', 'Teaching mode'], ['hb', 'Hide the bars while reading (big screen)'], ['hs', 'Bars slide away upright too'], ['su', 'Open book on an upright tablet'],
]
const TURNS = ['stack', 'slide', 'off']
const HEARD_MODES = ['listen', 'along']
// Who reads aloud (src/lib/recordings.ts ids, the phone's voice, or nobody).
const VOICES: Record<string, string> = { hays: 'Barry Hays (BSB)', david: 'David (KJV)', tresor: 'Trésor Sonore (LSG)', voice: 'The phone’s voice', silent: 'No voice (highlight only)' }
/** What a list calls `id`, or the id itself when it isn't on it. Only the
 *  list's own names: a plain object also answers to "constructor". */
const listed = (names: Record<string, string>, id: string) => Object.hasOwn(names, id) ? names[id] : id
const PLATFORMS: [string, string][] = [['ios', 'iPhone & iPad app'], ['mac', 'Mac app'], ['android', 'Android app'], ['windows', 'Windows app'], ['fedi', 'In Fedi'], ['phone', 'Phone browser'], ['computer', 'Computer browser']]
const regionName = (c: string) => { try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(c) ?? c } catch { return c } }
const langName = (l: string) => { try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(l.replace(/-(han[st])$/, (_, x: string) => '-' + x[0].toUpperCase() + x.slice(1))) ?? l } catch { return l } }

async function helloRoute(req: Request, env: Env) {
  // Only the app itself counts (a stray visit to the address doesn't).
  if (!allowed(env, req.headers.get('Origin') ?? '')) throw new HttpError(403, 'Not from the app')
  // Far more hellos from one connection than a full church opening the app
  // at once: the app tries again a little later (src/lib/hello.ts), so
  // nobody's count is lost. Cloudflare's limiter keeps a fingerprint of the
  // address for about a minute; nothing goes in the database. If the limiter
  // itself fails, count as usual.
  if (env.HELLO_LIMIT) {
    const { success } = await env.HELLO_LIMIT.limit({ key: await ipKey(req, env) }).catch(() => ({ success: true }))
    if (!success) return json({ ok: false }, 429)
  }
  const q = new URL(req.url).searchParams, now = new Date()
  const day = now.toISOString().slice(0, 10)
  const counts: [string, string][] = [[day, 'day']]
  if (q.get('new') === '1') counts.push([day, 'new'])
  if (q.get('home') === '1') counts.push([day, 'home'])
  if (q.get('week') === '1') counts.push([isoWeek(now), 'week'])
  if (q.get('month') === '1') counts.push([day.slice(0, 7), 'month'])
  const lang = q.get('lang')
  if (isAppLang(lang)) counts.push([day, `lang:${lang}`])
  // Since its first hello under this count, and still opening a week, a
  // month, three months later (each told once by the device, so counted once
  // here: a long list of the same one must not become thousands of writes).
  if (q.get('start') === '1') counts.push([day, 'start'])
  for (const n of new Set((q.get('kept') ?? '').split(','))) if (KEEPS.includes(n)) counts.push([day, `kept:${n}`])
  const bible = q.get('bible'), on = q.get('on'), h = Number(q.get('h') ?? NaN), wd = Number(q.get('wd') ?? NaN)
  const bibleOk = isBible(bible)
  if (bibleOk) counts.push([day, `bible:${bible}`])
  if (on && PLATFORMS.some(([id]) => id === on)) counts.push([day, `on:${on}`])
  // Which version of the app it opens (when it was built, and its commit).
  const av = q.get('av')
  const version = isAppVersion(av, now.getTime()) ? `app:${av}` : undefined
  if (Number.isInteger(h) && h >= 0 && h < 24) counts.push([day, `hour:${h}`])
  if (Number.isInteger(wd) && wd >= 0 && wd < 7) counts.push([day, `wd:${wd}`])
  // How pages turn on one page (Stack, Side by side, None), and on a screen
  // wide enough for the open book, two pages or one.
  const tn = q.get('tn'), pg = q.get('pg')
  if (tn && TURNS.includes(tn)) counts.push([day, `turn:${tn}`])
  if (pg === '1' || pg === '2') counts.push([day, `pages:${pg}`])
  // Choices kept on purpose that this device picked: one each.
  for (const c of new Set((q.get('op') ?? '').split(','))) if (CHOICES.some(([id]) => id === c)) counts.push([day, `choice:${c}`])
  // What happened since the last hello, counted on the day it happened: the
  // day of that hello ("td"), if it's a day of the last 40.
  const td = q.get('td') ?? '', tdAt = Date.parse(`${td}T12:00:00Z`)
  const at = /^\d{4}-\d{2}-\d{2}$/.test(td) && td <= day && now.getTime() - tdAt < 40 * DAY ? td : day
  const atDate = new Date(`${at}T12:00:00Z`)
  // How many prayers, chapters, shares, bookmarks, highlights, notes and
  // searches, and that this device did each (once that day, and once that
  // week and month when it says it's the first time).
  const adds: [string, string, number][] = counts.map(([period, kind]) => [period, kind, 1])
  const firstIn = (k: string) => new Set((q.get(k) ?? '').split(','))
  const dw = firstIn('dw'), dm = firstIn('dm')
  for (const k of TALLIES) {
    const n = Number(q.get(k) ?? 0)
    if (!Number.isInteger(n) || n <= 0) continue
    adds.push([at, `total:${k}`, Math.min(n, 500)], [at, `did:${k}`, 1])
    // The same, by the Bible the device has open (Jet 12-18: what each
    // Bible's readers do). No id, only the Bible's short name.
    if (bibleOk && BY_BIBLE.includes(k)) adds.push([at, `didin:${bible}:${k}`, 1], [at, `totalin:${bible}:${k}`, Math.min(n, 500)])
    if (dw.has(k)) adds.push([isoWeek(atDate), `did-week:${k}`, 1])
    if (dm.has(k)) adds.push([at.slice(0, 7), `did-month:${k}`, 1])
  }
  // Bibles we can't have (NIV, ESV…) looked for by name in a Bible list
  // since the last hello (src/lib/looked.ts): each once, by its short id.
  const looked = [...new Set((q.get('lk') ?? '').split(',').filter(x => Object.hasOwn(PAID_NAMES, x)))].slice(0, 12)
  if (looked.length) {
    adds.push([at, 'looked', 1])
    for (const x of looked) adds.push([at, `looked:${x}`, 1])
  }
  // Listened since the last hello (src/lib/heard.ts): each kind once.
  const said = (k: string, ok: (x: string) => boolean) => [...new Set((q.get(k) ?? '').split(',').filter(ok))].slice(0, 12)
  const modes = said('am', x => HEARD_MODES.includes(x))
  if (modes.length) {
    adds.push([at, 'heard', 1])
    if (q.get('aw') === '1') adds.push([isoWeek(atDate), 'heard-week', 1])
    if (q.get('amo') === '1') adds.push([at.slice(0, 7), 'heard-month', 1])
    for (const m of modes) adds.push([at, `heard:${m}`, 1])
    for (const x of said('as', x => Object.hasOwn(VOICES, x))) adds.push([at, `heardby:${x}`, 1])
    for (const x of said('ab', isBible)) adds.push([at, `heardin:${x}`, 1])
    for (const x of said('al', isBibleLang)) adds.push([at, `heardlang:${x}`, 1])
  }
  // The prayer map: prayed, and counting on the map (at most once in any 7
  // days, see src/lib/hello.ts). Only the country Cloudflare guesses from the
  // address is kept, added to that day's count; never the address itself.
  const cc = prayedIn(req, q)
  if (cc) adds.push([day, `prayedin:${cc}`, 1])
  const writes = adds.map(([period, kind, n]) =>
    env.DB.prepare('INSERT INTO hello (period, kind, n) VALUES (?, ?, ?) ON CONFLICT (period, kind) DO UPDATE SET n = n + excluded.n').bind(period, kind, n))
  // A version already seen today always counts; a new one only while the day
  // has room (known.ts VERSIONS_A_DAY).
  if (version) writes.push(env.DB.prepare(`INSERT INTO hello (period, kind, n) SELECT ?1, ?2, 1
    WHERE EXISTS (SELECT 1 FROM hello WHERE period = ?1 AND kind = ?2)
      OR (SELECT COUNT(*) FROM hello WHERE period = ?1 AND kind >= 'app:' AND kind < 'app;') < ?3
    ON CONFLICT (period, kind) DO UPDATE SET n = n + 1`).bind(day, version, VERSIONS_A_DAY))
  await env.DB.batch(writes)
  return json({ ok: true })
}

async function worldRoute(req: Request, env: Env, ctx?: ExecutionContext) {
  // Everyone sees the same answer, so it's kept at the edge for an hour.
  const cache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default
  const key = new Request(new URL('/world', req.url).toString())
  const hit = await cache?.match(key)
  if (hit) return new Response(hit.body, hit)
  const since = new Date(Date.now() - (MAP_DAYS - 1) * DAY).toISOString().slice(0, 10)
  const { results } = await env.DB.prepare(
    "SELECT kind, SUM(n) AS n FROM hello WHERE kind LIKE 'prayedin:%' AND period >= ? AND period NOT LIKE '%W%' GROUP BY kind"
  ).bind(since).all<{ kind: string; n: number }>()
  const res = new Response(JSON.stringify({ c: litCountries(results) }), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' },
  })
  if (cache) { const put = cache.put(key, res.clone()); ctx ? ctx.waitUntil(put) : await put }
  return res
}

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

// The maker's own page, dressed as the bridge of a quiet ship looking down on
// the world (his idea): still stars and a planet's edge drawn with CSS alone
// (no images, nothing fetched, nothing moving), calm console cards. Always
// dark, with big bright text for easy reading.
const STARS = [
  ['12% 18%', '#ffffff', 1.3], ['27% 72%', '#cfe8ff', 1], ['41% 33%', '#ffffff', 1], ['58% 81%', '#ffe9c4', 1.2], ['66% 12%', '#ffffff', 1],
  ['79% 47%', '#cfe8ff', 1.3], ['91% 76%', '#ffffff', 1], ['6% 58%', '#ffe9c4', 1], ['34% 91%', '#ffffff', 1], ['85% 22%', '#ffffff', 1],
  ['50% 55%', '#cfe8ff', 1], ['19% 40%', '#ffffff', 1], ['72% 64%', '#ffffff', 1], ['96% 40%', '#cfe8ff', 1], ['3% 90%', '#ffffff', 1.2],
// Faint on purpose: the stars sit far behind, the numbers come first.
].map(([at, c, r]) => `radial-gradient(${r}px ${r}px at ${at},${c}55 98%,transparent)`).join(',')
// The Observatory's own tab picture: a small sky-blue blob, so its browser tab
// is easy to tell apart from the app's flame. Drawn inline (nothing fetched);
// the PNG is for browsers that don't show SVG tab pictures (older Safari).
const STATS_ICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M33 5C47 4 60 14 59 30C58 44 50 59 33 59C17 59 5 49 5 34C5 18 17 6 33 5Z" fill="#6fb7e8"/><ellipse cx="24" cy="22" rx="7" ry="5" fill="#fff" opacity=".45" transform="rotate(-30 24 22)"/></svg>'
const STATS_ICON = `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${encodeURIComponent(STATS_ICON_SVG)}">` +
  '<link rel="icon" type="image/png" sizes="32x32" href="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAADvElEQVR4AdSXXWgTWRTHz5lp3HbtqrF1k9SlCLuwfZB9WHfZVXzpg9ZERAStKL6IKCg1sagoqFDUJ5HaNPrikyC+WPxANEn1QRBF/MAHX0SlCkpNphW1RZrYZOZ4bs2dzjSfUxrE4d6cO+ee8z+/ublzQxT4ztePCbDhIqkd/e9bgjFtXTCaPBSMa0dC0eT2PdEh/87rn9xOFrXiFRDCoWiigwtea/pFG1GN7DMEuowIx5HoKCCcJTSiLiU9zDA3g/Hk5i6isvplA8TThGLaFpeaegmIES64hn2zuRdsPK8CwgokuPAxrg0wyNqCgTlnSYBdt4fqg7HkdQA6j4ANuRwnZhGDXA3FkseKJRUF6Lg53FST1h8hwOpiyQ78h0OxxIlC8QUB9t4ebVR1/R4CthRKmp4P9wfjia1Tc/MAdjwmVzY9do0DF3E3208qwu9uF/y3sA6WN9eBt77GnKt4YGBPZ3xkvjU+D6B2WNvLAUu5m21erQL/LqyF5rku+NmF4FIQWhpngYACBxdv0DkGpQ5bU2wA+/qTYncftAbU1SD85amdKGr1I9/Uz7Kls6d8I4JN1iibQsagXSw81xowm4vw6ltdE+OMATD6RZ8YO/ngVfB2xof+kDk2AKbbKCekHf1iAMmbnGVQeKqlQUDkXI6MDvrfMsEECN760IyIS+SEtOM6wfP341yMYCxD8GYkAw8H0/z0vAQyyKFFUszj2gSAbCavuNRNfM7C3TcpeDCYgoGPGRBQcm561pgj8yYBkKZz0kkdR5YQx2XCJACQ7f2UAdWwZMArqTsJQEpWOqtvaUDWmARASkpnNS2/USMRv/eZrGECkKEOSmdVLcENQP6NzBUxARqaG+/zOTCa81fNoIKXreImQNdi3plIV6yTMz4m0Nxtv9pqmACiGILSzd8RN6jKxcKRLkTbCWYDCPs9T4HgHFTjIhhU53m6p0rbAMQkAR0gAvM1Eb4Z6YjbTi3D1FStPIBIwDdco7paOTDBfWYa0W5e3f5CYnkAIqi7reGtrqr/ANEdcT/tTmCwxu5wwHe6mEZBABF8euWCd26/t5UI9/O+0ITPSecN95p/XZeXKi70igKISbFjewOek+46z2+EtJGf5hIRlDwriOiFQdCZzhqLe/ye+0KnVC8JIBO7WjHbu8p3kZ9mfeKzZz4o8D//V2gnpA6OOfLNUjuiuqQ34PszEvD2nF3TNMZzZVtFAFaVvnbUw23eB2G/r4+hzoT93uPfrK+vZ9WCJ9bYSsaOASoRtcaUG38FAAD//+AbTXEAAAAGSURBVAMAfwA8UJ2m868AAAAASUVORK5CYII=">'
const STATS_STYLE = `html{background:${STARS},#05060f;background-size:240px 240px;background-attachment:fixed;color-scheme:dark}
body{font:20px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif;max-width:46em;margin:0 auto;padding:28px 16px 56px;color:#eef3ff;background:transparent;min-height:100vh}
body:before,body:after{content:'';position:fixed;inset:0;z-index:-1;pointer-events:none}
body:before{background:radial-gradient(ellipse 60% 40% at 85% 8%,#2a1d5244,transparent 70%)}
body:after{background:radial-gradient(circle at 50% 100%,#0c2a4a 0,#0a1f38 58%,#4fa8e0aa 59.3%,#1d4f7a55 60.5%,transparent 66%) 50% calc(100% + 72vmax)/150vmax 150vmax no-repeat}
h1{font-size:1.7em;line-height:1.15;margin:0 0 24px;letter-spacing:.05em;text-transform:uppercase;color:#bfe9f7;font-weight:600}
.why{margin:-2px 0 10px}.own{display:block;padding:14px 0 4px}.own input{margin-top:8px;max-width:8em;display:block}.verse{margin:-14px 0 8px;font-size:1.05em;line-height:1.45}.verse a{color:#e9d6a8;text-decoration:none}.verse .t{font-style:italic;display:inline;font-size:1em;color:inherit;margin:0}.verse span{display:block;font-style:normal;font-size:.8em;color:#c9b88f;margin-top:4px}
h2{font-size:1.05em;letter-spacing:.06em;text-transform:uppercase;color:#bfe9f7;margin:32px 0 12px;border-bottom:1px solid #9fd8f033;padding-bottom:6px}
h2:before{content:'\\25B8  ';color:#e9d6a8}
/* Tiles share each row; a short last row stretches, so no tile ever sits beside an empty gap. */
.grid{display:flex;flex-wrap:wrap;gap:12px;margin-top:12px}.card b.long{font-size:1.7em;line-height:1.4}@media (max-width:480px){.card b.long{font-size:1.25em}}.grid>.card{flex:1 1 calc((100% - (var(--cols,3) - 1) * 12px) / var(--cols,3));min-width:8em;box-sizing:border-box}
h3{font-size:.85em;letter-spacing:.06em;text-transform:uppercase;color:#9fc3d6;margin:20px 0 0;font-weight:600}
.choose{margin-top:36px;border:2px solid #9fd8f040;border-radius:14px;padding:4px 16px 16px;background:#0a1226f2}.choose summary{cursor:pointer;font-weight:bold;color:#bfe9f7;padding:14px 0;font-size:1.1em}
.pick{border:0;border-bottom:1px solid #9fd8f01f;margin:0;padding:12px 0;display:flex;flex-wrap:wrap;gap:8px;align-items:center}.pick legend{float:left;width:100%;padding:0 0 8px;font-size:1em}
.pick label{flex:1 1 6em;display:flex;align-items:center;justify-content:center;gap:8px;min-height:46px;border:2px solid #9fd8f040;border-radius:12px;cursor:pointer;color:#b9c7e6}
.pick label:has(input:checked){border-color:#e9d6a8;color:#fff;font-weight:bold;background:#e9d6a81f}.pick input[type=radio]{width:22px;height:22px;margin:0;accent-color:#e9d6a8}
.card{border:2px solid #9fd8f040;border-radius:14px;padding:14px 16px;background:#0a1226f7}
.card b{display:block;font-size:2.4em;line-height:1.1;color:#fff;font-variant-numeric:tabular-nums}.card span{color:#b9c7e6;font-size:.85em}
div.wide{overflow-x:auto;margin-top:12px;border-radius:12px}@media (max-width:520px){table{font-size:.75em!important}td,th{padding:6px 5px!important}}@media (max-width:440px){td:nth-child(3),th:nth-child(3){display:none}}table{border-collapse:collapse;width:100%;font-size:.85em;white-space:nowrap;background:#0a1226f7;border-radius:12px}td,th{text-align:right;padding:6px 10px;border-bottom:1px solid #9fd8f026;font-variant-numeric:tabular-nums}
th{color:#bfe9f7}td:first-child,th:first-child{text-align:left}p.note{color:#b9c7e6;font-size:.85em}
input,button{font:inherit;font-size:1.1em;padding:12px 14px;border-radius:12px;border:2px solid #9fd8f066;width:100%;box-sizing:border-box;margin-top:10px;background:#0a1226;color:#eef3ff}
button{background:#e9d6a8;color:#1a1408;border-color:#e9d6a8;font-weight:bold;min-height:56px;cursor:pointer}p.error{color:#ff8a80;font-weight:bold}
.metrics{display:grid;gap:16px;margin-top:8px}.metric{border:2px solid #9fd8f040;border-radius:16px;padding:6px 16px 16px;background:#0a1226f7}
.metric h2{margin:10px 0 12px;border:0;padding:0}.metric h2 small{display:block;text-transform:none;letter-spacing:0;color:#9fc3d6;font-weight:400;font-size:.8em;margin-top:2px}
.spans{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}@media (max-width:560px){.spans{grid-template-columns:1fr 1fr}}
.span small{display:block;color:#9fc3d6;font-size:.75em;text-transform:uppercase;letter-spacing:.05em}.span b{display:block;font-size:2.2em;line-height:1.1;color:#fff;font-variant-numeric:tabular-nums}.span span{display:block;color:#b9c7e6;font-size:.75em;line-height:1.3}
.span.ever b{color:#e9d6a8}
.metric.choices{margin-top:16px}.choices td small{color:#9fc3d6}
.more{margin-top:28px;border:2px solid #9fd8f040;border-radius:14px;padding:4px 16px 16px;background:#0a1226cc}.more>summary{cursor:pointer;font-weight:bold;color:#bfe9f7;padding:14px 0;font-size:1.1em;min-height:24px}
.report{--red:#ff8a80;border:2px solid var(--red);border-radius:14px;padding:14px 16px;background:#1a0d18ee;color:#eef3ff;margin-bottom:16px;scroll-margin-top:16px}
.report pre{white-space:pre-wrap;font:inherit;margin:8px 0}.report .when{color:#b9c7e6;font-size:.85em;margin:0}
.report .acts{display:grid;grid-template-columns:1fr 1fr;gap:10px;align-items:stretch;margin-top:6px}
.report .acts .bad{display:flex;flex-direction:column;gap:10px}.report .acts button{margin:0;height:100%}.report .acts .bad button{height:auto;flex:1 0 auto}
.report button.del{background:transparent;color:var(--red);border-color:var(--red);font-weight:normal;font-size:1em}
.report button.keep{font-size:1.2em}
.report .ask{border:2px solid var(--red);border-radius:12px;padding:12px 14px;margin-top:6px}.report .ask p{margin:0 0 4px;font-weight:bold;font-size:1.1em}
.report .ask small{display:block;color:#b9c7e6;margin-bottom:10px}
.mark{margin:20px 0 0;padding:14px 18px;border-left:3px solid #e9d6a8;background:#0a1226f2;border-radius:0 12px 12px 0;color:#f3e6c4;font-size:1.05em}`
// Under the title, a word from God rather than about the maker: Acts 5:29,
// or one of his own bookmarks (see myVerse).
const ACTS_5_29 = '« Pierre et les apôtres répondirent: Il faut obéir à Dieu plutôt qu’aux hommes. »'
const verseLine = (v: MyVerse | string) => typeof v === 'object'
  ? `<p class="verse" lang="${esc(v.lang)}"><a href="${esc(v.href)}"><span class="t" id="vt">…</span><span>${esc(v.ref)}</span></a></p>
<script>(()=>{const s=document.getElementById('vt'),a=s.parentNode,v=${JSON.stringify({ u: v.url, b: v.book, c: v.chapter, f: v.from, t: v.to })};
const no=e=>{s.textContent=${JSON.stringify(ACTS_5_29)};a.href='https://myquietbible.com/#/read/LSG/Acts/5?v=29';a.lastChild.textContent='Actes 5:29 (LSG)';const w=document.getElementById('vwhy');w.textContent='Acts 5:29 shows because '+e+'.';w.hidden=false};
fetch(v.u).then(r=>r.ok?r.json():Promise.reject('your Bible ('+v.u.split('/').pop()+') answered '+r.status)).then(d=>{const ch=(d.books[v.b]||[])[v.c-1]||[],w=[];for(let i=v.f;i<=v.t;i++)if(ch[i-1])w.push(ch[i-1].replace(/\{([^{}|]*)\|[^{}]*\}/g,'$1'));
if(!w.length)return no(v.b+' '+v.c+':'+v.f+' isn’t in that Bible');s.textContent='« '+w.join(' ')+' »'}).catch(e=>no(typeof e==='string'?e:'your Bible couldn’t load here'))})()</script><p class="note why" id="vwhy" hidden></p>`
  : `<p class="verse" lang="fr"><a href="https://myquietbible.com/#/read/LSG/Acts/5?v=29"><span class="t">${ACTS_5_29}</span><span>Actes 5:29 (LSG)</span></a></p>${v ? `<p class="note why">Acts 5:29 shows because ${esc(v)}.</p>` : ''}`
interface MyVerse { lang: string; href: string; ref: string; url: string; book: string; chapter: number; from: number; to: number }
/** One of the maker's bookmarks, picked at random each time the page opens,
 *  in his own Bible. Read from the one account STATS_EMAIL signs in to, and
 *  only its bookmarks; the words themselves are fetched by his browser from
 *  the app's site, like the app does. Nothing set or nothing saved: none. */
/** When it can't, a few words on why, shown small under Acts 5:29 (only
 *  the maker sees this page), so a setup slip is easy to spot. */
async function myVerse(env: Env): Promise<MyVerse | string> {
  if (!env.STATS_EMAIL) return 'the STATS_EMAIL secret hasn’t reached the sync service yet'
  if (!env.EMAIL_SECRET) return 'email sign-in is off on the sync service'
  try {
    // Forgiving about how the secret was typed: quotes, <>, "mailto:", spaces,
    // and several addresses separated by commas or spaces (the first that
    // belongs to an account with synced data wins).
    const emails = env.STATS_EMAIL.toLowerCase().replace(/mailto:/g, '').split(/[\s,;<>"']+/).filter(e => e.includes('@'))
    let row: { body: string } | null = null, known = false
    for (const e of emails) {
      const hash = await emailHash(env, e)
      row = await env.DB.prepare('SELECT d.body FROM emails e JOIN data d ON d.user_id = e.user_id WHERE e.hash = ?').bind(hash).first<{ body: string }>()
      if (row) break
      known ||= !!(await env.DB.prepare('SELECT 1 FROM emails WHERE hash = ?').bind(hash).first())
    }
    if (!row) {
      const shown = emails.map(emailHint).join(', ') || 'nothing that looks like an email'
      return known ? 'the account with that email has nothing synced yet'
        : `no account signs in with the STATS_EMAIL address (it reads as ${shown}; compare with the email shown in Settings → Account, or add that email there)`
    }
    const doc = JSON.parse(row.body) as { marks?: Record<string, { b?: 1; v?: string }>; settings?: { version?: unknown; language?: unknown } }
    const keys = Object.entries(doc.marks ?? {}).filter(([, m]) => m?.b === 1).map(([k]) => k.split('.'))
      .map(([book, c, v]) => ({ book, chapter: +c, verse: +v })).filter(k => /^\w+$/.test(k.book) && k.chapter > 0 && k.verse > 0)
    if (!keys.length) return 'the account with that email has no synced bookmarks (is it the account your devices sync to?)'
    // Bookmarks on neighbouring verses are one passage, as in Saved.
    const has = new Set(keys.map(k => `${k.book}.${k.chapter}.${k.verse}`))
    const starts = keys.filter(k => !has.has(`${k.book}.${k.chapter}.${k.verse - 1}`))
    const pick = starts[Math.floor(Math.random() * starts.length)]
    let to = pick.verse
    while (has.has(`${pick.book}.${pick.chapter}.${to + 1}`) && to - pick.verse < 9) to++
    const set = doc.settings ?? {}
    const version = typeof set.version === 'string' && /^[\w-]+$/.test(set.version) ? set.version : 'LSG'
    const lang = set.language === 'en' || set.language === 'es' || set.language === 'fr' ? set.language : version === 'LSG' ? 'fr' : 'en'
    const verses = to > pick.verse ? `${pick.verse}-${to}` : `${pick.verse}`
    return {
      lang, book: pick.book, chapter: pick.chapter, from: pick.verse, to,
      ref: `${plainBookName(pick.book, lang)} ${pick.chapter}:${verses} (${version})`,
      href: `https://myquietbible.com/#/read/${version}/${pick.book}/${pick.chapter}?v=${pick.verse}${to > pick.verse ? `&e=${to}` : ''}`,
      url: `https://myquietbible.com/data/bibles/${version}.json`,
    }
  } catch (e) { console.error('stats verse', e); return 'reading your bookmarks failed' }
}
const statsPage = (body: string, status = 200, verse: MyVerse | string = '') => new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>MQB Observatory</title>${STATS_ICON}<style>${STATS_STYLE}</style></head><body><h1>MQB Observatory</h1>${verseLine(verse)}${body}</body></html>`,
  // Never shown inside another site's frame, where a page could line its own
  // buttons up over "Say yes" or "Remove" once the word is typed in.
  { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "frame-ancestors 'none'", 'X-Frame-Options': 'DENY' } })

/** One number on the numbers page. A tile at 0 stays out of the way unless
 *  the maker asked to see it anyway (see chooser). */
interface Tile { id: string; label: string; value: string; sub: string; zero?: boolean }
/** Tiles that come and go together (a share of each Bible, say), shown or
 *  hidden as one. */
interface Group { id: string; title: string; tiles: Tile[]; last?: string }
interface Section { title: string; tiles: Tile[]; groups?: Group[] }
/** Rows of even tiles: as few gaps in the last row as can be (4 tiles make
 *  2 rows of 2, 7 make 4 and 3), so no tile sits alone under a full row. */
const cols = (n: number) => n <= 3 ? n : [3, 4, 2].reduce((best, c) => (c - n % c) % c < (best - n % best) % best ? c : best)
const gridHtml = (tiles: Tile[]) => `<div class="grid" style="--cols:${cols(tiles.length)}">${tiles.map(tileHtml).join('')}</div>`
const tileHtml = (t: Tile) => `<div class="card">${esc(t.label)}<b${t.value.length > 6 ? ' class="long"' : ''}>${esc(t.value)}</b><span>${esc(t.sub)}</span></div>`
type Layout = Map<string, string>
const shows = (layout: Layout, id: string, zero: boolean) => layout.get(id) === 'show' || (!zero && layout.get(id) !== 'hide')
function sectionHtml(sec: Section, layout: Layout) {
  const isZero = (t: Tile) => !!t.zero || t.value === '0' || t.value === '0%'
  const tiles = sec.tiles.filter(t => shows(layout, t.id, isZero(t)))
  const groups = (sec.groups ?? []).filter(g => g.tiles.length && shows(layout, g.id, false))
  if (!tiles.length && !groups.length) return ''
  return `<h2>${esc(sec.title)}</h2>${tiles.length ? gridHtml(tiles) : ''}
${groups.map(g => `<h3>${esc(g.title)}, ${esc(g.last ?? 'last 30 days')}</h3>${gridHtml(g.tiles)}`).join('')}`
}
/** "Choose what shows": for each tile, Show (even at 0), Unless 0 (the
 *  usual), or Hide. Big round choices, one row per tile. */
function chooser(sections: Section[], layout: Layout, key: string) {
  const row = (id: string, label: string) => {
    const how = layout.get(id) ?? 'auto'
    return `<fieldset class="pick"><legend>${esc(label)}</legend><input type="hidden" name="all" value="${esc(id)}">${([['show', 'Show'], ['auto', 'Unless 0'], ['hide', 'Hide']] as const)
      .map(([v, l]) => `<label><input type="radio" name="how:${esc(id)}" value="${v}"${how === v ? ' checked' : ''}>${l}</label>`).join('')}</fieldset>`
  }
  return `<details class="choose"><summary>Choose what shows</summary><p class="note">Tiles at 0 stay out of the way. Choose Show to keep one in sight anyway, or Hide to put one away.</p><form method="post" action="/stats"><input type="hidden" name="key" value="${esc(key)}">
${sections.map(sec => `<h3>${esc(sec.title)}</h3>${sec.tiles.map(t => row(t.id, t.label)).join('')}${(sec.groups ?? []).map(g => row(g.id, g.title)).join('')}`).join('')}
<h3>Other</h3>${row('mark', 'Devices found, without an ad')}${row('table', 'Day by day table')}
<label class="own">Your own family’s devices, left out of All devices ever<input type="number" name="own" min="0" max="99" inputmode="numeric" value="${esc(layout.get('own') ?? '0')}"></label>
<button type="submit" name="act" value="layout">Save</button></form></details>`
}

/** Two strings equal, compared in the same time whatever they hold. */
async function same(a: string, b: string) {
  const [x, y] = await Promise.all([sha256(a), sha256(b)])
  let d = 0
  for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i)
  return d === 0
}
// Wrong words, kept only in this Worker's memory for a minute.
const statsMisses = new Map<string, number[]>()

/** The private numbers page, for the app's maker only. The word is typed in
 *  a password box and sent in the request body, never in the address, so it
 *  stays out of history, bookmarks and logs; a password manager can fill it. */
async function statsRoute(req: Request, env: Env) {
  if (!env.STATS_KEY) throw new HttpError(404, 'Not found')
  const form = (error = '') => statsPage(`${error ? `<p class="error">${esc(error)}</p>` : ''}
<form method="post" action="/stats"><input type="text" name="username" value="numbers" autocomplete="username" hidden>
<label>Your word<input type="password" name="key" autocomplete="current-password" autofocus required></label>
<button type="submit">Show the numbers</button></form>`, error ? 403 : 200)
  if (req.method === 'GET') return form()
  const ip = normIp(req.headers.get('CF-Connecting-IP') ?? ''), at = Date.now()
  if (statsMisses.size > 500) {
    for (const [k, ts] of statsMisses) {
      const keep = ts.filter(t => at - t < 60_000)
      if (keep.length) statsMisses.set(k, keep); else statsMisses.delete(k)
    }
  }
  const recent = (statsMisses.get(ip) ?? []).filter(t => at - t < 60_000)
  if (recent.length) statsMisses.set(ip, recent); else statsMisses.delete(ip)
  if (recent.length >= 5) return form('Too many tries. Wait a minute.')
  // Counted before anything is waited for, so tries sent side by side can't
  // all slip under the limit. The right word is taken back out.
  statsMisses.set(ip, [...recent, at])
  const sent = await req.formData().catch(() => null)
  const key = String(sent?.get('key') ?? '')
  if (!(await same(key, env.STATS_KEY))) return form('That word isn’t right.')
  const tries = statsMisses.get(ip) ?? [], mine = tries.indexOf(at)
  if (mine >= 0) statsMisses.set(ip, tries.filter((_, i) => i !== mine))
  const act = String(sent?.get('act') ?? ''), which = String(sent?.get('report') ?? '')
  // Removing and taking someone out are two steps: the first press only asks.
  const asking = act === 'ask-remove' || act === 'ask-out' ? act : ''
  if (act && which && !asking) await moderate(env, act, which)
  // Asking to lead an Open door circle: yes, or not now (they can ask again).
  const who = String(sent?.get('who') ?? '')
  if (who && act === 'lead-yes') {
    const res = await env.DB.prepare('UPDATE door_leaders SET allowed = ? WHERE user_id = ? AND allowed IS NULL').bind(Date.now(), who).run()
    if (res.meta.changes) await tellLeader(env, who)
  }
  if (who && act === 'lead-no') await env.DB.prepare('DELETE FROM door_leaders WHERE user_id = ? AND allowed IS NULL').bind(who).run()
  // Which tiles show: Show, Hide, or the usual (unless 0), for each listed.
  if (act === 'layout') {
    const listed = sent!.getAll('all').map(String).filter(id => /^[a-z0-9-]{1,40}$/.test(id)).slice(0, 100)
    const set = listed.map(id => [id, String(sent!.get(`how:${id}`) ?? '')] as const).filter(([, how]) => how === 'show' || how === 'hide')
    // How many of the devices are the maker's own family's, left out of Lifetime.
    const own = Math.min(99, Math.max(0, Math.floor(Number(sent!.get('own') ?? 0)) || 0))
    await env.DB.batch([env.DB.prepare('DELETE FROM stats_layout'), ...[...set, ...(own ? [['own', String(own)] as const] : [])]
      .map(([id, how]) => env.DB.prepare('INSERT OR REPLACE INTO stats_layout (id, how) VALUES (?, ?)').bind(id, how))])
  }
  const leadAsks = (await env.DB.prepare('SELECT user_id, note, asked FROM door_leaders WHERE allowed IS NULL ORDER BY asked LIMIT 20')
    .all<{ user_id: string; note: string | null; asked: number }>()).results
  const leadList = leadAsks.length ? `<h2>Asking to lead an Open door circle</h2>
${leadAsks.map(l => `<div class="report"><p class="when">${new Date(l.asked).toISOString().slice(0, 16).replace('T', ' ')} UTC</p><pre>${esc(l.note ?? '')}</pre>
<form method="post" action="/stats"><input type="hidden" name="key" value="${esc(key)}"><input type="hidden" name="who" value="${esc(l.user_id)}">
<div class="acts"><button name="act" value="lead-no" class="del">Not now</button><button name="act" value="lead-yes" class="keep">Say yes</button></div></form></div>`).join('')}` : ''
  const reports = (await env.DB.prepare('SELECT id, what, at, item, reply FROM circle_reports WHERE done IS NULL ORDER BY at LIMIT 50')
    .all<{ id: string; what: string; at: number; item: string | null; reply: string | null }>()).results
  const reportForm = (id: string, inner: string) => `<form method="post" action="/stats#r-${esc(id)}"><input type="hidden" name="key" value="${esc(key)}"><input type="hidden" name="report" value="${esc(id)}">${inner}</form>`
  const reportActs = (r: { id: string; item: string | null; reply: string | null }) => {
    if (asking && r.id === which) {
      const out = asking === 'ask-out'
      return reportForm(r.id, `<div class="ask"><p>${out ? 'Take this person out of the circle?' : 'Remove this from the circle?'}</p>
<small>${out ? 'Everything they shared in that circle goes too. This can’t be undone.' : 'It’s gone for everyone in the circle. This can’t be undone.'}</small>
<div class="acts"><button name="act" value="${out ? 'out' : 'remove'}" class="del">${out ? 'Take them out' : 'Remove it'}</button><button name="act" value="" class="keep">Cancel</button></div></div>`)
    }
    return reportForm(r.id, `<div class="acts"><div class="bad">${r.item || r.reply ? '<button name="act" value="ask-remove" class="del">Remove it</button>' : ''}<button name="act" value="ask-out" class="del">Take the person out of the circle</button></div>
<button name="act" value="keep" class="keep">Keep it, it’s fine</button></div>`)
  }
  const reportList = reports.length ? `<h2>Reported, waiting for you</h2>
${reports.map(r => `<div class="report" id="r-${esc(r.id)}"><p class="when">${new Date(r.at).toISOString().slice(0, 16).replace('T', ' ')} UTC</p><pre>${esc(r.what)}</pre>
${reportActs(r)}</div>`).join('')}` : ''
  const now = new Date(), day = now.toISOString().slice(0, 10)
  const week = Date.now() - 7 * DAY
  const count = (sql: string, ...args: unknown[]) => env.DB.prepare(sql).bind(...args).first<{ n: number }>().then(r => r?.n ?? 0)
  const [rows, accounts, circles, newAccounts, activeCircles, shared, prayedWith, notified, doors, doorsOpen, doorPeople, hiddenRows] = await Promise.all([
    env.DB.prepare('SELECT period, kind, n FROM hello').all<{ period: string; kind: string; n: number }>(),
    count('SELECT COUNT(*) AS n FROM users'),
    count('SELECT COUNT(*) AS n FROM circles'),
    count('SELECT COUNT(*) AS n FROM users WHERE created > ?', week),
    count('SELECT COUNT(DISTINCT circle_id) AS n FROM circle_items WHERE at > ?', week),
    count('SELECT COUNT(*) AS n FROM circle_items WHERE at > ?', week),
    count('SELECT COUNT(*) AS n FROM circle_amens WHERE at > ?', week),
    count('SELECT COUNT(DISTINCT user_id) AS n FROM push_subs'),
    count('SELECT COUNT(*) AS n FROM circles WHERE leader IS NOT NULL'),
    count('SELECT COUNT(*) AS n FROM circles WHERE leader IS NOT NULL AND door_id IS NOT NULL'),
    count('SELECT COUNT(*) AS n FROM circle_members m JOIN circles c ON c.id = m.circle_id WHERE c.leader IS NOT NULL AND m.user_id != c.leader'),
    env.DB.prepare('SELECT id, how FROM stats_layout').all<{ id: string; how: string }>(),
  ])
  const layout: Layout = new Map(hiddenRows.results.map(r => [r.id, r.how]))
  const own = Number(layout.get('own') ?? 0) || 0
  const byPK = new Map<string, number>()
  const byKind = new Map<string, { period: string; n: number }[]>()
  for (const r of rows.results) {
    byPK.set(`${r.period}\0${r.kind}`, r.n)
    const list = byKind.get(r.kind)
    if (list) list.push({ period: r.period, n: r.n }); else byKind.set(r.kind, [{ period: r.period, n: r.n }])
  }
  const get = (period: string, kind: string) => byPK.get(`${period}\0${kind}`) ?? 0
  const sum = (kind: string, from = '') => {
    let total = 0
    for (const r of byKind.get(kind) ?? []) if (r.period >= from) total += r.n
    return total
  }
  const ever = Math.max(0, sum('new') - own)
  const since30 = new Date(now.getTime() - 29 * DAY).toISOString().slice(0, 10)
  const since7 = new Date(now.getTime() - 6 * DAY).toISOString().slice(0, 10)
  const n = (x: number) => x.toLocaleString('en')
  const pct = (part: number, whole: number) => whole ? `${Math.round(100 * part / whole)}%` : '0%'
  // Shares of the last 30 days' hellos: kind of device, Bible, app language.
  const split = (prefix: string, name: (id: string) => string, keep = 6, unit = 'daily hello', from = since30): Tile[] => {
    const totals = new Map<string, number>()
    let all = 0
    for (const [kind, list] of byKind) {
      if (!kind.startsWith(prefix)) continue
      let x = 0
      for (const r of list) if (r.period >= from && !r.period.includes('W')) x += r.n
      if (x > 0) { totals.set(kind.slice(prefix.length), x); all += x }
    }
    const list = [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, keep)
    return list.map(([id, x]) => ({ id: '', label: name(id), value: pct(x, all), sub: `${n(x)} ${unit}${x === 1 ? '' : 's'}` }))
  }
  // The busiest hour and day of the week for opening the app, last 30 days.
  const busiest = (prefix: string, span: number) => {
    let best = -1, top = 0
    for (let i = 0; i < span; i++) { const x = sum(prefix + i, since30); if (x > top) { top = x; best = i } }
    return best
  }
  const hour = busiest('hour:', 24), weekday = busiest('wd:', 7)
  const mapRows: { kind: string; n: number }[] = []
  for (const [kind, list] of byKind) {
    if (!kind.startsWith('prayedin:')) continue
    let total = 0
    for (const r of list) if (r.period >= since7) total += r.n
    if (total > 0) mapRows.push({ kind, n: total })
  }
  const mapLit = litCountries(mapRows), mapAny = mapRows.length
  // Still opening N days after a device's first day under this count, out of
  // the devices whose first day is at least N days ago.
  const kept = (days: number, label: string): Tile => {
    const before = new Date(now.getTime() - days * DAY).toISOString().slice(0, 10)
    let old = 0
    for (const r of byKind.get('start') ?? []) if (r.period <= before) old += r.n
    const still = sum(`kept:${days}`)
    return { id: `kept${days}`, label, value: pct(still, old), sub: `${n(still)} of ${n(old)} devices still opening it`, zero: !still }
  }
  // What people did, each counted once per device: told with the device's
  // next daily hello and counted on the day it happened (see helloRoute), so
  // a day fills in as its devices come back, mostly by the next day. That's
  // why the day to read is yesterday, not today.
  const yesterday = new Date(now.getTime() - DAY).toISOString().slice(0, 10)
  const opened = get(yesterday, 'day')
  const ofOpened = (x: number) => opened ? `${Math.round(100 * x / opened)}% of ${n(opened)} devices` : 'devices'
  const DID: [string, string, string, string][] = [
    // kind, what they did, one of it, many of it
    ['pr', 'Prayed', 'prayer', 'prayers'],
    ['sh', 'Shared a verse', 'share', 'shares'],
    ['ch', 'Read a chapter', 'chapter', 'chapters'],
    ['hl', 'Highlighted', 'verse', 'verses'],
    ['bm', 'Bookmarked', 'bookmark', 'bookmarks'],
    ['nt', 'Wrote a note', 'note', 'notes'],
    ['se', 'Searched', 'search', 'searches'],
  ]
  const GRACE: [string, string, string, string][] = [
    ['wb', 'Saw Welcome back', 'time', 'times'],
    ['wa', 'Prayed on Welcome back', 'prayer', 'prayers'],
    ['fo', 'Opened Pray for me', 'time', 'times'],
    ['fh', 'Sent Pray for me', 'request', 'requests'],
    ['ga', 'Prayed again within 3 days of asking', 'time', 'times'],
    ['fp', 'Prayed for someone’s Pray for me', 'prayer', 'prayers'],
    ['rs', 'Sent their prayer back', 'prayer', 'prayers'],
    ['rn', 'Turned on the gentle reminder', 'time', 'times'],
  ]
  const many = (x: number, one: string, more: string) => `${n(x)} ${x === 1 ? one : more}`
  const didDay: Tile[] = DID.map(([k, label, one, more]) => {
    const x = get(yesterday, `did:${k}`), total = get(yesterday, `total:${k}`)
    return { id: `y-${k}`, label, value: n(x), sub: `${ofOpened(x)} · ${many(total, one, more)}` }
  })
  const weekId = isoWeek(now), weekDevices = get(weekId, 'week')
  // App versions: today's devices, and the last 7 days'.
  const appCounts = (from: string) => {
    const m = new Map<string, number>()
    for (const r of rows.results) if (r.kind.startsWith('app:') && r.period >= from && !r.period.includes('W')) m.set(r.kind.slice(4), (m.get(r.kind.slice(4)) ?? 0) + r.n)
    return m
  }
  const appWeek = byVersion(appCounts(since7))
  // "Newest" is the newest seen this week, so today's share is against that.
  const appToday = { newest: appWeek.newest, total: [...appCounts(day).values()].reduce((a, x) => a + x, 0) }
  const ofWeek = (x: number) => weekDevices ? `${Math.round(100 * x / weekDevices)}% of ${n(weekDevices)} devices` : 'devices'
  const weekTotal = (k: string) => sum(`total:${k}`, mondayOf(now))
  const didWeek: Tile[] = DID.map(([k, label, one, more]) => {
    const x = get(weekId, `did-week:${k}`)
    return { id: `w-${k}`, label, value: n(x), sub: `${ofWeek(x)} · ${many(weekTotal(k), one, more)}` }
  })
  // ---- Metrics: what matters most, first and alone (Jet 12-11): the
  // prayer map, prayers, circles, Open doors and Remnants, for yesterday
  // (a day fills in with the next day's hellos), this week, this month and
  // ever. Everything else is folded away below. Days and weeks in UTC.
  const monday = mondayOf(now), monthStart = `${day.slice(0, 7)}-01`
  const ms = (d: string) => Date.parse(`${d}T00:00:00Z`)
  const [yMs, tMs, wMs, mMs] = [ms(yesterday), ms(day), ms(monday), ms(monthStart)]
  type Four = [number, number, number, number]
  // Rows of a table with an "at": how many (and how many circles) in each span.
  const spans = async (table: string, distinct = '', where = '') => {
    const col = (cond: string) => distinct ? `COUNT(DISTINCT CASE WHEN ${cond} THEN ${distinct} END)` : `SUM(CASE WHEN ${cond} THEN 1 ELSE 0 END)`
    const r = await env.DB.prepare(`SELECT ${col('at >= ?1 AND at < ?2')} AS y, ${col('at >= ?3')} AS w, ${col('at >= ?4')} AS m, ${distinct ? `COUNT(DISTINCT ${distinct})` : 'COUNT(*)'} AS e FROM ${table} ${where}`)
      .bind(yMs, tMs, wMs, mMs).first<{ y: number | null; w: number | null; m: number | null; e: number | null }>()
    return [r?.y ?? 0, r?.w ?? 0, r?.m ?? 0, r?.e ?? 0] as Four
  }
  const [activeC, sharedC, amensC, remnantPrayers, remnantsMade] = await Promise.all([
    spans('circle_items', 'circle_id'),
    spans('circle_items'),
    spans('circle_amens'),
    spans('circle_request_prayers'),
    spans('(SELECT created AS at FROM circles WHERE remnant_of IS NOT NULL)'),
  ])
  // The prayer map: countries with any praying device in each span.
  const countriesIn = (from: string, to = '9999') => {
    let c = 0
    for (const [kind, list] of byKind) if (kind.startsWith('prayedin:') && list.some(r => r.period >= from && r.period < to && !r.period.includes('W') && r.n > 0)) c++
    return c
  }
  const helloSpans = (kind: string): Four => [get(yesterday, kind), sum(kind, monday), sum(kind, monthStart), sum(kind)]
  const prayers = helloSpans('total:pr'), joins = helloSpans('door:join'), asks = helloSpans('door:ask'), doorPrayed = helloSpans('door:prayed')
  const prayDevices = [get(yesterday, 'did:pr'), get(weekId, 'did-week:pr'), get(day.slice(0, 7), 'did-month:pr')]
  const remnantsNow = (await env.DB.prepare('SELECT COUNT(*) AS n FROM circles WHERE remnant_of IS NOT NULL').first<{ n: number }>())?.n ?? 0
  // Which way in: sign-ins and new accounts by passkey, email, Fedi's Nostr
  // key, or a link/code from another device (counted since 12-18). "Ever"
  // is the accounts as they stand now, by what they can sign in with.
  const WAYS = [['passkey', 'passkey'], ['email', 'email'], ['nostr', 'Fedi'], ['link', 'link or code']] as const
  const waySpans = (pre: string) => WAYS.map(([k]) => helloSpans(`${pre}:${k}`))
  const signIns = waySpans('in'), made = waySpans('made'), freshAsked = helloSpans('email:fresh')
  const byWay = (rows: Four[], i: number) => WAYS.map(([, label], w) => rows[w][i] ? `${n(rows[w][i])} ${label}` : '').filter(Boolean).join(' · ')
  const total = (rows: Four[], i: number) => rows.reduce((t, r) => t + r[i], 0)
  const have = await env.DB.prepare(`SELECT COUNT(*) AS all_n,
      SUM(EXISTS (SELECT 1 FROM credentials c WHERE c.user_id = u.id)) AS pk,
      SUM(EXISTS (SELECT 1 FROM emails e WHERE e.user_id = u.id)) AS em,
      SUM(EXISTS (SELECT 1 FROM emails e WHERE e.user_id = u.id) AND NOT EXISTS (SELECT 1 FROM credentials c WHERE c.user_id = u.id)) AS em_only,
      SUM(EXISTS (SELECT 1 FROM nostr_keys k WHERE k.user_id = u.id)) AS ns FROM users u`)
    .first<{ all_n: number; pk: number | null; em: number | null; em_only: number | null; ns: number | null }>()
  const SPANS = ['Yesterday', 'This week', 'This month', 'Ever']
  interface Metric { name: string; what: string; cells: { v: number; sub: string }[] }
  const plural = (x: number, one: string, more = one + 's') => `${n(x)} ${x === 1 ? one : more}`
  const metrics: Metric[] = [
    // Who opened the app: each device once a day, week, month; Ever = all
    // devices since the count began (less the maker's own family's).
    { name: 'Opened the app', what: 'devices, and how many were new', cells: [
      { v: get(yesterday, 'day'), sub: `${n(get(yesterday, 'new'))} new · ${n(get(day, 'day'))} so far today` },
      { v: get(weekId, 'week'), sub: `${n(sum('new', monday))} new` },
      { v: get(day.slice(0, 7), 'month'), sub: `${n(sum('new', monthStart))} new` },
      { v: ever, sub: own ? `not counting your own ${n(own)}` : 'since the count began' },
    ] },
    { name: 'Sign-ins', what: 'which way people came in', cells: [
      ...[0, 1, 2, 3].map(i => ({ v: total(signIns, i), sub: byWay(signIns, i) })),
    ] },
    { name: 'New accounts', what: 'and how each was made', cells: [
      ...[0, 1, 2].map(i => ({ v: total(made, i), sub: [byWay(made, i), freshAsked[i] ? `${n(freshAsked[i])} asked “no account yet”` : ''].filter(Boolean).join(' · ') })),
      { v: have?.all_n ?? 0, sub: `${n(have?.pk ?? 0)} with a passkey · ${n(have?.em ?? 0)} with email (${n(have?.em_only ?? 0)} email only)${have?.ns ? ` · ${n(have.ns)} Fedi` : ''}` },
    ] },
    { name: 'Prayer map', what: 'countries with someone praying', cells: [
      { v: countriesIn(yesterday, day), sub: '' }, { v: countriesIn(monday), sub: '' }, { v: countriesIn(monthStart), sub: '' },
      { v: countriesIn(''), sub: `${n(mapLit.length)} lit now` },
    ] },
    { name: 'Prayers', what: 'recorded, and by how many devices', cells: [
      ...prayers.slice(0, 3).map((v, i) => ({ v, sub: plural(prayDevices[i], 'device') })),
      { v: prayers[3], sub: 'since the count began' },
    ] },
    { name: 'Circles', what: 'circles that shared something', cells: [
      ...activeC.slice(0, 3).map((v, i) => ({ v, sub: `${plural(sharedC[i], 'share')} · ${n(amensC[i])} 🙏` })),
      { v: circles, sub: `made · ${plural(sharedC[3], 'share')} kept` },
    ] },
    { name: 'Open doors', what: 'people who came in through a link', cells: [
      ...joins.slice(0, 3).map((v, i) => ({ v, sub: `${plural(asks[i], 'request')} · ${n(doorPrayed[i])} prayed` })),
      { v: joins[3], sub: `${plural(doors, 'door')} · ${n(doorPeople)} in them now` },
    ] },
    { name: 'The Remnant', what: 'prayers for newcomers', cells: [
      ...remnantPrayers.slice(0, 3).map((v, i) => ({ v, sub: remnantsMade[i] ? `${plural(remnantsMade[i], 'new Remnant')}` : '' })),
      { v: remnantPrayers[3], sub: plural(remnantsNow, 'Remnant') },
    ] },
  ]
  const metricsHtml = `<div class="metrics">${metrics.map(m => `<section class="metric"><h2>${esc(m.name)} <small>${esc(m.what)}</small></h2><div class="spans">${m.cells.map((c, i) =>
    `<div class="span${i === 3 ? ' ever' : ''}"><small>${SPANS[i]}</small><b>${n(c.v)}</b>${c.sub ? `<span>${esc(c.sub)}</span>` : ''}</div>`).join('')}</div></section>`).join('')}</div>`
  const sections: Section[] = [
    { title: 'Today', tiles: [
      { id: 'today', label: 'Devices', value: n(get(day, 'day')), sub: 'opened the app today' },
      { id: 'today-new', label: 'New devices', value: n(get(day, 'new')), sub: 'opened it for the first time today' },
      { id: 'today-home', label: 'On a Home Screen', value: n(get(day, 'home')), sub: 'of today’s devices' },
      { id: 'today-latest', label: 'On the newest version', value: pct(appToday.newest ? get(day, `app:${appToday.newest}`) : 0, appToday.total), sub: `${n(appToday.total - (appToday.newest ? get(day, `app:${appToday.newest}`) : 0))} of today’s devices opened an older one`, zero: !appToday.total },
    ] },
    { title: 'Yesterday', tiles: [
      { id: 'y-day', label: 'Devices', value: n(opened), sub: 'opened the app' },
      ...didDay,
      { id: 'y-heard', label: 'Listened', value: n(get(yesterday, 'heard')), sub: ofOpened(get(yesterday, 'heard')) },
    ] },
    { title: 'This week', groups: [
      // Which version of the app devices opened: the first opening of each
      // day, before any update that day, so a day behind is normal; older
      // than that is a device the update hasn't reached yet.
      { id: 'app-versions', title: 'App versions', last: 'last 7 days', tiles: appWeek.rows.map(r => ({ id: '', label: r.label, value: pct(r.n, appWeek.total), sub: `${n(r.n)} device day${r.n === 1 ? '' : 's'}` })) },
    ], tiles: [
      { id: 'week', label: 'Devices', value: n(weekDevices), sub: 'opened the app since Monday' },
      ...didWeek,
      { id: 'heard-week', label: 'Listened', value: n(get(weekId, 'heard-week')), sub: ofWeek(get(weekId, 'heard-week')) },
      { id: 'week-accounts', label: 'New accounts', value: n(newAccounts), sub: 'in the last 7 days' },
      { id: 'week-active', label: 'Active circles', value: n(activeCircles), sub: 'shared something, last 7 days' },
      { id: 'week-shared', label: 'Shared in circles', value: n(shared), sub: 'verses, notes and prayers, last 7 days' },
      { id: 'week-prayed', label: 'Prayed with', value: n(prayedWith), sub: '🙏 on something shared, last 7 days' },
      { id: 'week-door-in', label: 'Came in', value: n(sum('door:join', since7)), sub: 'through an Open door link, last 7 days' },
      { id: 'week-door-ask', label: 'Prayer requests', value: n(sum('door:ask', since7)), sub: 'sent to Open door leaders, last 7 days' },
      { id: 'week-door-prayed', label: 'Prayed for', value: n(sum('door:prayed', since7)), sub: 'requests a leader prayed for, last 7 days' },
    ] },
    // Grace when prayer falls behind: how many devices saw or did each, this
    // week (each device once), and how many times. Counts only.
    { title: 'Grace: Pray for me', tiles: GRACE.map(([k, label, one, more]) => {
      const x = get(weekId, `did-week:${k}`)
      return { id: `g-${k}`, label, value: n(x), sub: `devices since Monday · ${many(weekTotal(k), one, more)}` }
    }) },
    // How people read: two pages or one on big screens, and how a page
    // turns on one page. Shares of the last 7 days' daily hellos, so a device
    // that opens every day counts every day.
    { title: 'How pages turn', tiles: [], groups: [
      { id: 'pages', title: 'Big screens: two pages or one', last: 'last 7 days', tiles: split('pages:', id => id === '2' ? 'Two pages' : 'One page', 2, 'device day', since7) },
      { id: 'turns', title: 'Chapter turn, on one page', last: 'last 7 days', tiles: split('turn:', id => id === 'slide' ? 'Side by side' : id === 'off' ? 'None' : 'Stack', 3, 'device day', since7) },
    ] },
    // Listening (src/lib/heard.ts): once a day per device whatever it played,
    // counted on the day it happened.
    { title: 'Listening', tiles: [
      { id: 'heard-share', label: 'Of all openings', value: pct(sum('heard', since30), sum('day', since30)), sub: 'daily hellos with listening, last 30 days', zero: !sum('heard', since30) },
    ], groups: [
      { id: 'heard-how', title: 'Listen or Read along', tiles: split('heard:', id => id === 'listen' ? 'Listen (picked verses)' : 'Read along', 6, 'listening day') },
      { id: 'heard-by', title: 'Voices', tiles: split('heardby:', id => listed(VOICES, id), 6, 'listening day') },
      { id: 'heard-in', title: 'Bibles listened to', tiles: split('heardin:', id => id, 6, 'listening day') },
      { id: 'heard-lang', title: 'Languages listened in', tiles: split('heardlang:', langName, 6, 'listening day') },
    ] },
    // The prayer map (worldRoute): countries with praying devices in the
    // last 7 days, and those with enough of them to light up. No numbers
    // per country, here either.
    { title: 'Prayer map', tiles: [
      { id: 'map-lit', label: 'Countries lit', value: n(mapLit.length), sub: `with ${MAP_FLOOR}+ praying devices, last ${MAP_DAYS} days`, zero: !mapLit.length },
      { id: 'map-any', label: 'Countries praying', value: n(mapAny), sub: `any praying device, last ${MAP_DAYS} days`, zero: !mapAny },
      { id: 'map-names', label: 'Lit now', value: mapLit.length ? mapLit.map(regionName).join(', ') : 'None yet', sub: 'what everyone sees after Amen', zero: !mapLit.length },
    ] },
    { title: 'This month', tiles: [
      { id: 'month', label: 'Devices', value: n(get(day.slice(0, 7), 'month')), sub: 'opened the app this month' },
      { id: 'month-new', label: 'New in 30 days', value: n(sum('new', since30)), sub: 'devices opened it for the first time' },
      ...DID.map(([k, label]): Tile => ({ id: `m-${k}`, label, value: n(get(day.slice(0, 7), `did-month:${k}`)), sub: 'devices this month' })),
      { id: 'heard-month', label: 'Listened', value: n(get(day.slice(0, 7), 'heard-month')), sub: 'devices this month' },
      { id: 'hour', label: 'Busiest hour', value: hour < 0 ? '' : `${hour % 12 || 12} ${hour < 12 ? 'AM' : 'PM'}`, sub: 'when most open it first each day', zero: hour < 0 },
      { id: 'weekday', label: 'Busiest day', value: weekday < 0 ? '' : ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][weekday], sub: 'of the week, last 30 days', zero: weekday < 0 },
    ], groups: [
      { id: 'devices', title: 'Kind of device', tiles: split('on:', id => PLATFORMS.find(([p]) => p === id)?.[1] ?? id) },
      { id: 'bibles', title: 'Bibles', tiles: split('bible:', id => id) },
      { id: 'languages', title: 'App languages', tiles: split('lang:', langName) },
    ] },
    { title: 'Lifetime', tiles: [
      { id: 'ever', label: 'All devices ever', value: n(ever), sub: own ? `since the count began, not counting your own ${n(own)}` : 'counted since the count began' },
      { id: 'accounts', label: 'Accounts', value: n(accounts), sub: 'signed up to sync' },
      { id: 'circles', label: 'Circles', value: n(circles), sub: 'made so far' },
      { id: 'notified', label: 'Notifications on', value: n(notified), sub: 'accounts hearing from their circles' },
      { id: 'doors', label: 'Open door circles', value: n(doors), sub: `${n(doorsOpen)} with the door open now` },
      { id: 'door-people', label: 'People in them', value: n(doorPeople), sub: 'not counting the leaders' },
      { id: 'total-pr', label: 'Prayers recorded', value: n(sum('total:pr')), sub: 'since this count began', zero: !sum('total:pr') },
      { id: 'total-ch', label: 'Chapters read', value: n(sum('total:ch')), sub: 'open half a minute or more', zero: !sum('total:ch') },
      { id: 'total-sh', label: 'Verses shared', value: n(sum('total:sh')), sub: 'outside the app or in circles', zero: !sum('total:sh') },
      { id: 'total-bm', label: 'Bookmarks saved', value: n(sum('total:bm')), sub: 'since this count began', zero: !sum('total:bm') },
      { id: 'total-hl', label: 'Verses highlighted', value: n(sum('total:hl')), sub: 'since this count began', zero: !sum('total:hl') },
      { id: 'total-nt', label: 'Notes written', value: n(sum('total:nt')), sub: 'since this count began', zero: !sum('total:nt') },
      { id: 'total-se', label: 'Searches', value: n(sum('total:se')), sub: 'since this count began', zero: !sum('total:se') },
      kept(7, 'Still opening after a week'),
      kept(30, 'Still opening after a month'),
      kept(90, 'Still opening after 3 months'),
    ] },
  ]
  // Daily and weekly first, then the day by day table, then the rest.
  const FIRST = 4
  const shortDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' })
  const days = [...new Set(rows.results.filter(r => r.kind === 'day').map(r => r.period))].sort().reverse().slice(0, 14)
  // A quiet word among the stars: every device here found the app on its
  // own, with no ads and no social media. No target, no countdown.
  const found = ever && layout.get('mark') !== 'hide' ? `${n(ever)} device${ever === 1 ? ' has' : 's have'} found My Quiet Bible, all without a single ad.` : ''
  // ---- Choices kept on purpose (Jet 12-16): how many devices pick each, so
  // it shows over time whether people want them. Out of the devices that
  // opened the app in each span (device-days), and Bible order in Saved out
  // of the devices that day too.
  const back = (days: number) => new Date(now.getTime() - days * DAY).toISOString().slice(0, 10)
  const between = (kind: string, from: string, to: string) => { let x = 0; for (const r of byKind.get(kind) ?? []) if (r.period >= from && r.period < to && !r.period.includes('W')) x += r.n; return x }
  const SPAN_CHOICE: [string, string, string][] = [['Yesterday', yesterday, day], ['Last 7 days', back(7), day], ['7 days before', back(14), back(7)], ['Last 30 days', back(30), day]]
  const choiceRow = (label: string, kind: string) => {
    const cells = SPAN_CHOICE.map(([, from, to]) => { const x = between(kind, from, to), all = between('day', from, to); return { x, all } })
    if (!cells.some(c => c.x)) return ''
    const [, w, before] = cells
    const now7 = w.all ? w.x / w.all : 0, was7 = before.all ? before.x / before.all : 0
    const way = !before.all || !w.all ? '' : now7 > was7 * 1.1 ? ' ↑' : now7 < was7 * 0.9 ? ' ↓' : ' →'
    return `<tr><td>${esc(label)}</td>${cells.map((c, i) => `<td>${pct(c.x, c.all)}${i === 1 ? way : ''}<br><small>${n(c.x)}</small></td>`).join('')}</tr>`
  }
  const choiceRows = [choiceRow('Bible order in Saved (picked)', 'did:bo'), choiceRow('Read along icon in the search bar (tapped)', 'did:ra'), ...CHOICES.map(([id, label]) => choiceRow(label, `choice:${id}`))].filter(Boolean)
  const choicesHtml = `<section class="metric choices"><h2>Choices kept on purpose <small>share of devices that opened the app, by span · ↑↓ last 7 days against the 7 before</small></h2>${choiceRows.length
    ? `<div class="wide"><table><tr><th>Choice</th>${SPAN_CHOICE.map(([l]) => `<th>${l}</th>`).join('')}</tr>${choiceRows.join('')}</table></div>`
    : '<p class="note">No device has picked one yet. Counts start with the next app update.</p>'}</section>`
  // ---- What each Bible's readers do (Jet 12-18), last 30 days: for the
  // Bibles most opened, how many of their device-days prayed, read, shared…
  // and how many of each. Out of that Bible's own device-days.
  const BIBLE_COLS: [string, string][] = [['pr', 'Prayed'], ['ch', 'Read'], ['sh', 'Shared'], ['hl', 'Highlighted'], ['bm', 'Bookmarked'], ['nt', 'Notes'], ['se', 'Searched']]
  const in30 = (kind: string) => between(kind, since30, '9999')
  const bibleIds = [...byKind.keys()].filter(k => k.startsWith('bible:')).map(k => k.slice(6))
    .map(id => ({ id, opened: in30(`bible:${id}`) })).filter(b => b.opened).sort((a, b) => b.opened - a.opened).slice(0, 8)
  const bibleAll = bibleIds.reduce((x, b) => x + b.opened, 0) + [...byKind.keys()].filter(k => k.startsWith('bible:') && !bibleIds.some(b => `bible:${b.id}` === k)).reduce((x, k) => x + in30(k), 0)
  const anyByBible = [...byKind.keys()].some(k => k.startsWith('didin:'))
  const bibleRows = bibleIds.map(b => `<tr><td>${esc(b.id)}<br><small>${pct(b.opened, bibleAll)} · ${n(b.opened)}</small></td>${BIBLE_COLS.map(([k]) => {
    const x = in30(`didin:${b.id}:${k}`), total = in30(`totalin:${b.id}:${k}`)
    return `<td>${x ? `${pct(x, b.opened)}<br><small>${n(total)}</small>` : '·'}</td>`
  }).join('')}</tr>`)
  // Looked for a Bible we can't have, by name (NIV, ESV…), last 30 days:
  // how many device-days, and which names.
  const lookedDays = in30('looked'), openedDays = between('day', since30, '9999')
  const lookedNames = [...byKind.keys()].filter(k => k.startsWith('looked:')).map(k => ({ name: listed(PAID_NAMES, k.slice(7)), x: in30(k) }))
    .filter(l => l.x).sort((a, b) => b.x - a.x)
  const lookedHtml = `<h3>Looked for a Bible we don’t have <small>typed its name in a Bible list, last 30 days</small></h3>${[...byKind.keys()].some(k => k === 'looked')
    ? `<p class="note"><b>${n(lookedDays)}</b> of ${n(openedDays)} device-days (${pct(lookedDays, openedDays)})${lookedNames.length ? ': ' + lookedNames.map(l => `${esc(l.name)} ${n(l.x)}`).join(' · ') : ''}</p>`
    : '<p class="note">Nobody yet. This starts counting with this update.</p>'}`
  const biblesHtml = !bibleIds.length || layout.get('by-bible') === 'hide' ? '' : `<section class="metric choices"><h2>What each Bible’s readers do <small>last 30 days · under each Bible: its share of openings · in each box: share of its device-days that did it, and how many</small></h2>
<div class="wide"><table><tr><th>Bible</th>${BIBLE_COLS.map(([, l]) => `<th>${l}</th>`).join('')}</tr>${bibleRows.join('')}</table></div>${anyByBible ? '' : '<p class="note">What each Bible’s readers do starts counting with this update, so the boxes fill in from the next days.</p>'}${lookedHtml}</section>`
  return statsPage(`${reportList}${leadList}${metricsHtml}${biblesHtml}${choicesHtml}${found ? `<p class="mark">\u2726 ${esc(found)}</p>` : ''}
<details class="more"><summary>Everything else</summary>
${sections.slice(0, FIRST).map(sec => sectionHtml(sec, layout)).join('')}
${layout.get('table') === 'hide' ? '' : `<h2>Day by day</h2><div class="wide"><table><tr><th>Day</th><th>Opened</th><th>New</th><th>Prayed</th><th>Shared</th><th>Read</th><th>Heard</th></tr>
${days.map(d => `<tr><td>${shortDay(d)}</td>${[get(d, 'day'), get(d, 'new')].map(x => `<td>${n(x)}</td>`).join('')}${['did:pr', 'did:sh', 'did:ch', 'heard'].map(k => `<td>${d === day ? '…' : n(get(d, k))}</td>`).join('')}</tr>`).join('')}
</table></div><p class="note">Devices, each once a day. Prayed, shared, read and heard (listened) are told with a device’s next daily hello, so a day fills in once its devices come back, mostly by the next day.</p>`}
${sections.slice(FIRST).map(sec => sectionHtml(sec, layout)).join('')}
<p class="note">Each device says hello at most once a day, with no name, id or address, so these count devices, not people.
On the first day, every device already using the app counts as new. Days are in UTC.</p>
${chooser(sections, layout, key)}</details>`, 200, await myVerse(env))
}

/** "You can lead an Open door circle now", on each device of theirs that
 *  hears from circles, in the language they asked in. The app also shows it
 *  as a card in Circles, for a device without notifications. */
const LEAD_WORDS: Record<string, string> = {
  en: 'You can lead an Open door circle now. Open Circles to make it.',
  fr: 'Vous pouvez maintenant animer un cercle Porte ouverte. Ouvrez Cercles pour le créer.',
  es: 'Ya puedes dirigir un círculo Puerta abierta. Abre Círculos para crearlo.',
}
async function tellLeader(env: Env, userId: string) {
  const v = vapid(env), a = apns(env)
  if (!v && !a) return
  const lang = (await env.DB.prepare('SELECT lang FROM door_leaders WHERE user_id = ?').bind(userId).first<{ lang: string | null }>())?.lang ?? 'en'
  const text = LEAD_WORDS[lang] ?? LEAD_WORDS.en
  const subs = (await env.DB.prepare('SELECT endpoint, p256dh, auth FROM push_subs WHERE user_id = ?').bind(userId).all<Subscription>()).results
  await Promise.all(subs.map(r => (isApns(r.endpoint)
    ? a ? sendApns(r.endpoint.slice(APNS_PREFIX.length), isApnsEnv(r.p256dh) ? r.p256dh : 'production', 'lead', a, { aps: { alert: { body: text } } }) : Promise.resolve(true)
    : v ? send(r, { t: 'lead', text }, v, 'lead') : Promise.resolve(true)).catch(e => console.error('lead push', e))))
}

/** What the maker decided about a report: remove what was reported, take
 *  the person out of the circle (with everything they shared there), or
 *  keep it. */
async function moderate(env: Env, act: string, id: string) {
  const db = env.DB
  const r = await db.prepare('SELECT circle_id, about, item, reply FROM circle_reports WHERE id = ? AND done IS NULL').bind(id)
    .first<{ circle_id: string; about: string; item: string | null; reply: string | null }>()
  if (!r) return
  if (act === 'remove' && r.reply && r.item) await db.prepare('DELETE FROM circle_replies WHERE circle_id = ? AND item = ? AND id = ? AND user_id = ?').bind(r.circle_id, r.item, r.reply, r.about).run()
  else if (act === 'remove' && r.item) {
    const own = await db.prepare('SELECT 1 FROM circle_items WHERE circle_id = ? AND id = ? AND user_id = ?').bind(r.circle_id, r.item, r.about).first()
    if (own) await db.batch(['circle_chunks', 'circle_amens', 'circle_reacts', 'circle_replies'].map(t => db.prepare(`DELETE FROM ${t} WHERE circle_id = ? AND item = ?`).bind(r.circle_id, r.item))
      .concat(db.prepare('DELETE FROM circle_items WHERE circle_id = ? AND id = ?').bind(r.circle_id, r.item)))
    if (own) await dropAudio(env, circleKey(r.circle_id, r.item))
  } else if (act === 'out') {
    const door = await db.prepare('SELECT leader FROM circles WHERE id = ?').bind(r.circle_id).first<{ leader: string | null }>()
    const ban = door?.leader && door.leader !== r.about
      ? [db.prepare('INSERT INTO circle_door_bans (circle_id, user_id, at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').bind(r.circle_id, r.about, Date.now())]
      : []
    await leave(env, r.circle_id, r.about, ban)
  } else if (act !== 'keep') return
  await db.prepare('UPDATE circle_reports SET done = ? WHERE id = ?').bind(Date.now(), id).run()
}

/** A chapter of a recorded reading: <voice>/<Book>/<chapter>.mp3, from the
 *  service's own storage, in pieces when the player asks for a range (it
 *  does, to start a chapter at a verse). Files never change once there. */
async function audioRoute(req: Request, env: Env, key: string): Promise<Response> {
  if (!env.AUDIO || !/^[a-z]+\/[1-3]?[A-Za-z]+\/\d{1,3}\.mp3$/.test(key)) throw new HttpError(404, 'Not found')
  if (req.method === 'HEAD') {
    const head = await env.AUDIO.head(key)
    if (!head) throw new HttpError(404, 'Not found')
    const headers = new Headers()
    head.writeHttpMetadata(headers)
    headers.set('Content-Type', 'audio/mpeg')
    headers.set('ETag', head.httpEtag)
    headers.set('Accept-Ranges', 'bytes')
    headers.set('Cache-Control', 'public, max-age=31536000, immutable')
    headers.set('Access-Control-Allow-Origin', '*')
    headers.set('Content-Length', String(head.size))
    return new Response(null, { status: 200, headers })
  }
  const obj = await env.AUDIO.get(key, { range: req.headers, onlyIf: req.headers })
  if (!obj) throw new HttpError(404, 'Not found')
  const headers = new Headers()
  obj.writeHttpMetadata(headers)
  headers.set('Content-Type', 'audio/mpeg')
  headers.set('ETag', obj.httpEtag)
  headers.set('Accept-Ranges', 'bytes')
  headers.set('Cache-Control', 'public, max-age=31536000, immutable')
  headers.set('Access-Control-Allow-Origin', '*')
  if (!('body' in obj)) return new Response(null, { status: 304, headers })
  let status = 200
  const r = obj.range as { offset?: number; length?: number; suffix?: number } | undefined
  if (r && req.headers.has('Range')) {
    const length = r.suffix !== undefined ? Math.min(r.suffix, obj.size) : r.length ?? Math.max(0, obj.size - (r.offset ?? 0))
    const start = r.suffix !== undefined ? obj.size - length : r.offset ?? 0
    if (start < 0 || start >= obj.size || length <= 0 || start + length > obj.size) {
      headers.set('Content-Range', `bytes */${obj.size}`)
      return new Response(null, { status: 416, headers })
    }
    headers.set('Content-Range', `bytes ${start}-${start + length - 1}/${obj.size}`)
    headers.set('Content-Length', String(length))
    status = 206
  } else headers.set('Content-Length', String(obj.size))
  return new Response(obj.body, { status, headers })
}

// Verse pictures for shared links' cards (card.ts): sent once from a Mac or
// computer, kept, and shown to Facebook, X and WhatsApp when they read the link.
const CARDS_PER_HOUR = 20
const CARDS_PER_DAY = 60
const CARDS_ALL_PER_DAY = 3000

async function cardSend(req: Request, env: Env): Promise<Response> {
  if (!env.AUDIO) throw new HttpError(404, 'Not found')
  if (!allowed(env, req.headers.get('Origin') ?? '')) throw new HttpError(403, 'Not from the app')
  if (Number(req.headers.get('Content-Length') ?? 0) > CARD_MAX) throw new HttpError(413, 'Too large')
  const db = env.DB, now = Date.now(), ip = await ipKey(req, env)
  const body = new Uint8Array(await req.arrayBuffer())
  if (body.byteLength > CARD_MAX) throw new HttpError(413, 'Too large')
  if (!isCard(body)) throw new HttpError(400, 'Bad request')
  if (!await countOne(db, 'card_sends', { ip }, now, [{ by: 'ip', ms: HOUR, max: CARDS_PER_HOUR }, { by: 'ip', ms: DAY, max: CARDS_PER_DAY }, { ms: DAY, max: CARDS_ALL_PER_DAY }])) {
    throw new HttpError(429, 'Too many links from here. Try again in an hour.')
  }
  const id = await cardId(body), key = `cards/${id}.png`
  // The same verse in the same look is the same picture: kept once.
  if (!await env.AUDIO.head(key)) {
    await env.AUDIO.put(key, body, { httpMetadata: { contentType: 'image/png', cacheControl: 'public, max-age=31536000, immutable' } })
  }
  await db.prepare('DELETE FROM card_sends WHERE at < ?').bind(now - DAY).run()
  return json({ id })
}

async function cardGet(req: Request, env: Env, name: string): Promise<Response> {
  const id = name.replace(/\.png$/, '')
  if (!env.AUDIO || !CARD_ID.test(id)) throw new HttpError(404, 'Not found')
  const key = `cards/${id}.png`
  const obj = req.method === 'HEAD' ? await env.AUDIO.head(key) : await env.AUDIO.get(key)
  if (!obj) throw new HttpError(404, 'Not found')
  const body = req.method === 'HEAD' ? null : (obj as R2ObjectBody).body
  return new Response(body, { headers: {
    'Content-Type': 'image/png', 'Content-Length': String(obj.size), ETag: obj.httpEtag,
    'Cache-Control': 'public, max-age=31536000, immutable', 'Access-Control-Allow-Origin': '*',
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'",
  } })
}

// ---- live sermons (live.ts) ---------------------------------------------------
const liveRoom = (env: Env, code: string) => env.LIVE!.get(env.LIVE!.idFromName('live:' + code))
const liveScreen = (env: Env, handle: string) => env.LIVE_SCREEN!.get(env.LIVE_SCREEN!.idFromName('screen:' + handle))
const livePair = (env: Env, pair: string) => env.LIVE_PAIR!.get(env.LIVE_PAIR!.idFromName('pair:' + pair))
/** A preacher's lasting link: the same kind of object as a church screen,
 *  apart from screens, pointing at whichever sermon they started last. Its
 *  name comes from the account, so the square on a countdown slide never
 *  changes; only the sync service moves it, so its key needs no secret. */
const liveLink = (env: Env, handle: string) => env.LIVE_SCREEN!.get(env.LIVE_SCREEN!.idFromName('link:' + handle))
export const linkHandle = async (userId: string) => (await sha256('live-link:' + userId)).slice(0, 22)
const LINK_KEY = 'live-link'
async function pointLink(env: Env, userId: string, room?: string) {
  if (!env.LIVE_SCREEN) return null
  const handle = await linkHandle(userId), link = liveLink(env, handle)
  await doPost(link, 'init', { key: LINK_KEY }) // already there: 409, kept as it is
  if (room) await doPost(link, 'show', { key: LINK_KEY, room })
  return handle
}
const doPost = (stub: DurableObjectStub, action: string, body: unknown) => stub.fetch(`https://live/${action}`, { method: 'POST', body: JSON.stringify(body) })

// Only 9000 four-digit codes exist for sermons and for waiting screens, each
// held for half an hour or more, so one asker must not be able to take them
// all: screens' digits are limited by network address (no account is
// needed), sermons by account. A waiting screen asks about twice an hour.
export const SCREEN_DIGITS_PER_HOUR = 30
export const SERMONS_PER_HOUR = 12
/** Counts one more code for `who`, or refuses (429) once they've had `max` in
 *  the last hour (in words the app already translates). */
async function liveClaim(env: Env, who: string, max: number) {
  const db = env.DB, now = Date.now()
  const claim = await countOne(db, 'live_claims', { who }, now, [{ by: 'who', ms: HOUR, max }])
  if (!claim) throw new HttpError(429, 'Too many links from here. Try again in an hour.')
  await db.prepare('DELETE FROM live_claims WHERE at < ?').bind(now - HOUR).run()
  return claim
}

/** A church screen asks for 4 digits to show; the preacher types them (Add a screen). */
async function screenRoute(req: Request, env: Env, parts: string[]): Promise<Response> {
  if (!env.LIVE_SCREEN || !env.LIVE_PAIR) throw new HttpError(503, 'Something went wrong')
  if (parts.length !== 0 || req.method !== 'POST') throw new HttpError(404, 'Not found')
  // A screen already made asks for new digits (they last half an hour) with its own key.
  const was = await readJson<{ handle?: string; key?: string }>(req).catch(() => ({} as { handle?: string; key?: string }))
  const who = 'screen:' + await ipKey(req, env)
  const claim = await liveClaim(env, who, SCREEN_DIGITS_PER_HOUR)
  let handle = random(16), key = random(24)
  if (typeof was.handle === 'string' && SCREEN_HANDLE.test(was.handle) && typeof was.key === 'string'
    && (await doPost(liveScreen(env, was.handle), 'check', { key: was.key })).ok) { handle = was.handle; key = was.key }
  else if (!(await doPost(liveScreen(env, handle), 'init', { key })).ok) { await claim.undo(); throw new HttpError(503, 'Something went wrong') }
  for (let i = 0; i < 12; i++) {
    const pair = newCode()
    const res = await doPost(livePair(env, pair), 'claim', { handle, key })
    if (res.ok) return json({ pair, handle, key, until: (await res.json<{ until: number }>()).until })
  }
  // No code was had, so none is counted.
  await claim.undo()
  throw new HttpError(503, 'Something went wrong')
}

/** The preacher puts the sermon on a screen: by its 4 digits the first time,
 *  by the key it got then every time after. */
async function sermonOnScreen(req: Request, env: Env, code: string): Promise<Response> {
  if (!env.LIVE_SCREEN || !env.LIVE_PAIR) throw new HttpError(503, 'Something went wrong')
  const body = await readJson<{ key?: string; pair?: string; handle?: string; skey?: string; v?: unknown }>(req)
  const v = cleanVersions(body.v)
  if (!v || typeof body.key !== 'string') throw new HttpError(400, 'Bad request')
  if (!(await doPost(liveRoom(env, code), 'check', { key: body.key })).ok) throw new HttpError(403, 'Not found')
  let handle = body.handle, skey = body.skey
  if (typeof body.pair === 'string') {
    // Only 9000 codes: wrong ones are counted by network address, like the
    // device codes, so nobody can try them all and take a church's screen.
    const tried = await guess(env.DB, 'live_pair_misses', await ipKey(req, env), Date.now())
    const res = LIVE_CODE.test(body.pair) ? await doPost(livePair(env, body.pair), 'take', {}) : null
    if (!res?.ok) {
      await tried.wrong()
      throw new HttpError(404, 'Not found')
    }
    await tried.right()
    ;({ handle, key: skey } = await res.json<{ handle: string; key: string }>())
  }
  if (typeof handle !== 'string' || !SCREEN_HANDLE.test(handle) || typeof skey !== 'string') throw new HttpError(400, 'Bad request')
  const res = await doPost(liveScreen(env, handle), 'show', { key: skey, room: code, v })
  if (!res.ok) throw new HttpError(404, 'Not found')
  return json({ handle, skey })
}

async function liveRoute(req: Request, env: Env, parts: string[]): Promise<Response> {
  if (!env.LIVE) throw new HttpError(503, 'Something went wrong')
  if (parts[0] === 'screen') return screenRoute(req, env, parts.slice(1))
  // The preacher's own lasting square, for slides and bulletins.
  if (parts[0] === 'link' && parts.length === 1 && req.method === 'GET') {
    const handle = await pointLink(env, await session(req, env))
    if (!handle) throw new HttpError(503, 'Something went wrong')
    return json({ handle })
  }
  // A preacher starts one: a free code and the key that moves it.
  if (parts.length === 0 && req.method === 'POST') {
    const userId = await session(req, env)
    const claim = await liveClaim(env, 'user:' + userId, SERMONS_PER_HOUR)
    const key = random(24)
    for (let i = 0; i < 12; i++) {
      const code = newCode()
      const res = await liveRoom(env, code).fetch('https://live/claim', { method: 'POST', body: JSON.stringify({ owner: userId, key }) })
      if (res.ok) {
        const ends = (await res.json<{ ends: number }>()).ends
        // People who scanned the lasting square early join now.
        const handle = await pointLink(env, userId, code).catch(() => null)
        return json({ code, key, ends, handle })
      }
    }
    await claim.undo()
    throw new HttpError(503, 'Something went wrong')
  }
  const [code, action = 'get'] = parts
  if (!code || !LIVE_CODE.test(code) || parts.length > 2) throw new HttpError(404, 'Not found')
  if (action === 'screen' && req.method === 'POST') return sermonOnScreen(req, env, code)
  if (action === 'get' && req.method !== 'GET') throw new HttpError(404, 'Not found')
  if (action !== 'get' && (req.method !== 'POST' || !['show', 'count', 'end'].includes(action))) throw new HttpError(404, 'Not found')
  const res = await liveRoom(env, code).fetch(`https://live/${action}`, { method: 'POST', body: action === 'get' ? '{}' : await req.text() })
  return new Response(res.body, { status: res.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
}

/** Phones following a sermon open a WebSocket. Answered before the usual
 *  headers are added, since a 101 answer can't take them. */
async function liveSocket(req: Request, env: Env, code?: string, screen?: string, link?: string): Promise<Response> {
  const origin = req.headers.get('Origin') ?? ''
  if (origin && !allowed(env, origin)) return json({ error: 'Not found' }, 403)
  if (link && env.LIVE_SCREEN) return liveLink(env, link).fetch('https://live/ws', { headers: { Upgrade: 'websocket' } })
  if (screen && env.LIVE_SCREEN) return liveScreen(env, screen).fetch('https://live/ws', { headers: { Upgrade: 'websocket' } })
  if (!code || !env.LIVE || !LIVE_CODE.test(code)) return json({ error: 'Not found' }, 404)
  return liveRoom(env, code).fetch('https://live/ws', { headers: { Upgrade: 'websocket' } })
}

const decodeSeg = (s: string) => { try { return decodeURIComponent(s) } catch { throw new HttpError(400, 'Bad request') } }

async function route(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const { pathname } = new URL(req.url)
  const key = `${req.method} ${pathname}`
  const { origin, rpID } = site(req, env)
  if (pathname === '/move' || pathname.startsWith('/move/')) {
    return moveRoute(req, env, pathname.split('/').slice(2).filter(Boolean))
  }
  if (pathname === '/prayers' || pathname.startsWith('/prayers/')) {
    return prayerRoute(req, env, pathname.split('/').slice(2).filter(Boolean).map(decodeSeg), ctx)
  }
  if (pathname === '/study' || pathname.startsWith('/study/')) {
    return studyRoute(req, env, pathname.split('/').slice(2).filter(Boolean))
  }
  if (pathname === '/devicecode' || pathname.startsWith('/devicecode/')) {
    return deviceCodeRoute(req, env, pathname.split('/').slice(2).filter(Boolean))
  }
  if (pathname === '/approve' || pathname.startsWith('/approve/')) {
    return approveRoute(req, env, pathname.split('/').slice(2).filter(Boolean))
  }
  if (pathname === '/circles' || pathname.startsWith('/circles/')) {
    return circleRoute(req, env, pathname.split('/').slice(2).filter(Boolean).map(decodeSeg), ctx)
  }
  if (pathname === '/push' || pathname.startsWith('/push/')) {
    return pushRoute(req, env, pathname.split('/').slice(2).filter(Boolean))
  }
  if (pathname === '/live' || pathname.startsWith('/live/')) {
    return liveRoute(req, env, pathname.split('/').slice(2).filter(Boolean))
  }
  if (pathname.startsWith('/card/') && (req.method === 'GET' || req.method === 'HEAD')) {
    return cardGet(req, env, pathname.slice(6))
  }
  if (pathname.startsWith('/audio/') && (req.method === 'GET' || req.method === 'HEAD')) {
    return audioRoute(req, env, decodeSeg(pathname.slice(7)))
  }

  switch (key) {
    case 'GET /hello': return helloRoute(req, env)
    case 'GET /world': return worldRoute(req, env, ctx)
    case 'POST /suggest': return suggestRoute(req, env)
    case 'POST /card': return cardSend(req, env)
    case 'GET /stats': case 'POST /stats': return statsRoute(req, env)
    case 'GET /': return json({ service: 'plain-bible-sync', ok: true, email: emailOn(env), push: !!vapid(env), apns: !!apns(env) })

    // Sign in (or sign up) with a code sent by email, or add an email to
    // the signed-in account.
    case 'POST /auth/email/start': return emailStart(req, env)
    // Sign in (or sign up) with a Nostr key, or add one to the signed-in
    // account. The app only offers it inside Fedi (see src/lib/nostr.ts).
    case 'POST /auth/nostr/options': return nostrStart(req, env)
    case 'POST /auth/nostr/verify': return nostrVerify(req, env)
    case 'POST /auth/email/verify': return emailVerify(req, env)
    case 'DELETE /auth/email': {
      const userId = await session(req, env)
      const [n, nostr] = await Promise.all([
        env.DB.prepare('SELECT COUNT(*) AS n FROM credentials WHERE user_id = ?').bind(userId).first<{ n: number }>(),
        env.DB.prepare('SELECT 1 FROM nostr_keys WHERE user_id = ?').bind(userId).first(),
      ])
      if (!n?.n && !nostr) throw new HttpError(400, 'Add a passkey first. Without your email or a passkey, you couldn’t sign in again.')
      await env.DB.prepare('DELETE FROM emails WHERE user_id = ?').bind(userId).run()
      return json({ ok: true })
    }

    // Create an account, or add another passkey to the signed-in account.
    case 'POST /auth/register/options': {
      const existing = req.headers.has('Authorization') ? await session(req, env) : null
      const userId = existing ?? random(16)
      const creds = existing
        ? (await env.DB.prepare('SELECT id, transports FROM credentials WHERE user_id = ?').bind(existing).all<{ id: string; transports: string | null }>()).results
        : []
      const options = await generateRegistrationOptions({
        rpName: env.RP_NAME, rpID,
        userID: b64url.decode(userId),
        userName: env.RP_NAME,
        userDisplayName: env.RP_NAME,
        attestationType: 'none',
        excludeCredentials: creds.map(c => ({ id: c.id, transports: c.transports ? JSON.parse(c.transports) : undefined })),
        authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
      })
      const challengeId = await saveChallenge(env, options.challenge, userId)
      return json({ challengeId, options })
    }

    case 'POST /auth/register/verify': {
      const body = await readJson<{ challengeId: string; response: RegistrationResponseJSON }>(req)
      const ch = await takeChallenge(env, body.challengeId)
      if (!ch.user_id) throw new HttpError(400, 'Bad challenge')
      // Adding to an account that's there: still signed in to it now, not only
      // when the challenge was asked for. A device signed out in between
      // ("Sign out other devices") must not leave a passkey behind.
      const isNew = !(await env.DB.prepare('SELECT 1 FROM users WHERE id = ?').bind(ch.user_id).first())
      if (!isNew && await session(req, env) !== ch.user_id) throw new HttpError(400, 'Bad challenge')
      const v = await verifyRegistrationResponse({
        response: body.response, expectedChallenge: ch.challenge,
        expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: false,
      }).catch(e => { throw new HttpError(400, String(e.message || e)) })
      if (!v.verified) throw new HttpError(400, 'Passkey could not be verified')
      const { credential } = v.registrationInfo
      const now = Date.now()
      await env.DB.batch([
        ...(isNew ? [env.DB.prepare('INSERT INTO users (id, created) VALUES (?, ?)').bind(ch.user_id, now)] : []),
        env.DB.prepare('INSERT INTO credentials (id, user_id, public_key, counter, transports, created, rp_id, name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(credential.id, ch.user_id, b64url.encode(credential.publicKey), credential.counter,
            credential.transports ? JSON.stringify(credential.transports) : null, now, rpID, KNOWN[v.registrationInfo.aaguid] ?? null),
      ])
      if (isNew) await countWay(env.DB, 'made:passkey')
      return json({ token: isNew ? await newSession(env, ch.user_id, credential.id) : undefined, added: !isNew })
    }

    // Sign in with any passkey saved for this site (no username).
    case 'POST /auth/login/options': {
      const options = await generateAuthenticationOptions({ rpID, userVerification: 'preferred' })
      return json({ challengeId: await saveChallenge(env, options.challenge, null), options })
    }

    case 'POST /auth/login/verify': {
      const cred = await assertion(env, await readJson<{ challengeId: string; response: AuthenticationResponseJSON }>(req), origin, rpID)
      await countWay(env.DB, 'in:passkey')
      return json({ token: await newSession(env, cred.user_id, cred.id) })
    }

    // "Which passkey is mine?" for a device signed in before sign-ins
    // remembered it, or by email: the passkey tapped becomes "This one".
    case 'POST /auth/passkey/check': {
      const userId = await session(req, env)
      const cred = await assertion(env, await readJson<{ challengeId: string; response: AuthenticationResponseJSON }>(req), origin, rpID)
      if (cred.user_id !== userId) throw new HttpError(400, 'This passkey belongs to another account.')
      await env.DB.prepare('UPDATE sessions SET cred_id = ? WHERE token_hash = ?').bind(cred.id, await sha256(bearer(req)!)).run()
      return json({ id: cred.id })
    }

    // Give a passkey a name of your own; an empty one goes back to its number.
    case 'PUT /auth/passkey': {
      const userId = await session(req, env)
      const { id, name } = await readJson<{ id: string; name: string }>(req)
      if (typeof id !== 'string' || typeof name !== 'string') throw new HttpError(400, 'Bad request')
      const clean = name.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX)
      const res = await env.DB.prepare('UPDATE credentials SET name = ? WHERE id = ? AND user_id = ?').bind(clean || null, id, userId).run()
      if (!res.meta.changes) throw new HttpError(404, 'Not your passkey')
      return json({ name: clean || null })
    }

    // Forget a passkey. Not the last way in, and the device's password
    // manager still keeps its copy until it's deleted there too.
    case 'DELETE /auth/passkey': {
      const userId = await session(req, env)
      const { id } = await readJson<{ id: string }>(req)
      if (typeof id !== 'string') throw new HttpError(400, 'Bad request')
      const [keys, mail, nostr] = await Promise.all([
        env.DB.prepare('SELECT id FROM credentials WHERE user_id = ?').bind(userId).all<{ id: string }>(),
        env.DB.prepare('SELECT 1 FROM emails WHERE user_id = ?').bind(userId).first(),
        env.DB.prepare('SELECT 1 FROM nostr_keys WHERE user_id = ?').bind(userId).first(),
      ])
      if (!keys.results.some(k => k.id === id)) throw new HttpError(404, 'Not your passkey')
      if (keys.results.length === 1 && !mail && !nostr) throw new HttpError(400, 'This is your only way to sign in. Add another passkey or an email first.')
      const curHash = await sha256(bearer(req)!)
      await env.DB.batch([
        env.DB.prepare('DELETE FROM credentials WHERE id = ? AND user_id = ?').bind(id, userId),
        env.DB.prepare('DELETE FROM prayer_wraps WHERE cred_id = ? AND user_id = ?').bind(id, userId),
        // Revoke other devices' sessions made with this passkey, while keeping the caller's own active session.
        env.DB.prepare('DELETE FROM sessions WHERE cred_id = ? AND user_id = ? AND token_hash != ?').bind(id, userId, curHash),
        env.DB.prepare('UPDATE sessions SET cred_id = NULL WHERE cred_id = ? AND user_id = ?').bind(id, userId),
      ])
      return json({ ok: true })
    }

    // Forget one Fedi app's Nostr key, and the copy of the prayer key it
    // sealed. Not the last way in. That app is signed out too, as with a passkey.
    case 'DELETE /auth/nostr': {
      const userId = await session(req, env)
      const { pubkey } = await readJson<{ pubkey: string }>(req)
      if (typeof pubkey !== 'string') throw new HttpError(400, 'Bad request')
      const [keys, mail, nostr] = await Promise.all([
        env.DB.prepare('SELECT 1 FROM credentials WHERE user_id = ?').bind(userId).first(),
        env.DB.prepare('SELECT 1 FROM emails WHERE user_id = ?').bind(userId).first(),
        env.DB.prepare('SELECT pubkey FROM nostr_keys WHERE user_id = ?').bind(userId).all<{ pubkey: string }>(),
      ])
      if (!nostr.results.some(k => k.pubkey === pubkey)) throw new HttpError(404, 'Bad request')
      if (nostr.results.length === 1 && !keys && !mail) throw new HttpError(400, 'This is your only way to sign in. Add another passkey or an email first.')
      const curHash = await sha256(bearer(req)!)
      await env.DB.batch([
        env.DB.prepare('DELETE FROM nostr_keys WHERE pubkey = ? AND user_id = ?').bind(pubkey, userId),
        env.DB.prepare('DELETE FROM prayer_wraps WHERE cred_id = ? AND user_id = ?').bind(NOSTR_WRAP + pubkey, userId),
        env.DB.prepare('DELETE FROM sessions WHERE cred_id = ? AND user_id = ? AND token_hash != ?').bind(NOSTR_WRAP + pubkey, userId, curHash),
        env.DB.prepare('UPDATE sessions SET cred_id = NULL WHERE cred_id = ? AND user_id = ?').bind(NOSTR_WRAP + pubkey, userId),
      ])
      return json({ ok: true })
    }

    // A second sign-in for the same account, carried to the app's new
    // address inside a move, so signing out on one doesn't sign out both.
    case 'POST /auth/handoff': {
      const userId = await session(req, env)
      // A link or a 6-digit code for another device of the same account.
      await countWay(env.DB, 'in:link')
      return json({ token: await newSession(env, userId) })
    }

    case 'POST /auth/logout': {
      const token = bearer(req)
      if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run()
      return json({ ok: true })
    }

    case 'POST /auth/logout/others': {
      const userId = await session(req, env)
      const curHash = await sha256(bearer(req)!)
      // This device's own notification address, if it has one: the others'
      // stop too, or a lost phone would still hear about the circles.
      const sent = req.headers.get('Content-Type')?.includes('json') ? await readJson<{ keep?: unknown }>(req) : {}
      const keep = typeof sent.keep === 'string' && sent.keep.length <= 1000 ? sent.keep : ''
      const res = await env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').bind(userId, curHash).run()
      await env.DB.batch([
        env.DB.prepare('DELETE FROM approvals WHERE user_id = ?').bind(userId),
        env.DB.prepare('DELETE FROM device_codes WHERE user_id = ?').bind(userId),
        env.DB.prepare('DELETE FROM push_circles WHERE endpoint IN (SELECT endpoint FROM push_subs WHERE user_id = ?1 AND endpoint != ?2)').bind(userId, keep),
        env.DB.prepare('DELETE FROM push_subs WHERE user_id = ? AND endpoint != ?').bind(userId, keep),
      ])
      return json({ ok: true, count: res.meta.changes ?? 0 })
    }

    case 'GET /account': {
      const userId = await session(req, env)
      const [user, keys, data, email, mine, nostr] = await Promise.all([
        env.DB.prepare('SELECT created FROM users WHERE id = ?').bind(userId).first<{ created: number }>(),
        env.DB.prepare('SELECT id, created, last_used, rp_id, name FROM credentials WHERE user_id = ? ORDER BY created')
          .bind(userId).all<{ id: string; created: number; last_used: number | null; rp_id: string | null; name: string | null }>(),
        env.DB.prepare('SELECT updated FROM data WHERE user_id = ?').bind(userId).first<{ updated: number }>(),
        env.DB.prepare('SELECT hint FROM emails WHERE user_id = ?').bind(userId).first<{ hint: string }>(),
        env.DB.prepare('SELECT cred_id FROM sessions WHERE token_hash = ?').bind(await sha256(bearer(req)!)).first<{ cred_id: string | null }>(),
        env.DB.prepare('SELECT pubkey, created, last_used FROM nostr_keys WHERE user_id = ? ORDER BY created')
          .bind(userId).all<{ pubkey: string; created: number; last_used: number | null }>(),
      ])
      // The passkey this device signed in with is told apart by its
      // credential id: the one the session was made with.
      const list = keys.results.map(k => ({ id: k.id, name: k.name, created: k.created, lastUsed: k.last_used, site: k.rp_id, current: k.id === mine?.cred_id }))
      return json({ created: user?.created, passkeys: list.length, list, updated: data?.updated ?? null, email: email?.hint ?? null,
        nostr: nostr.results.length > 0, nostrKeys: nostr.results.map(k => ({ id: k.pubkey, created: k.created, lastUsed: k.last_used })) })
    }

    case 'DELETE /account': {
      const userId = await session(req, env)
      // Out of every circle first, taking what they shared with them.
      const circles = await env.DB.prepare('SELECT circle_id FROM circle_members WHERE user_id = ?').bind(userId).all<{ circle_id: string }>()
      for (const c of circles.results) await leave(env, c.circle_id, userId)
      await env.DB.prepare('DELETE FROM push_circles WHERE endpoint IN (SELECT endpoint FROM push_subs WHERE user_id = ?)').bind(userId).run()
      await env.DB.batch(['circle_replies', 'circle_amens', 'circle_reacts', 'circle_invites', 'remnant_invites', 'circle_blocks', 'circle_requests', 'circle_request_prayers', 'circle_loud', 'door_leaders', 'prayer_chunks', 'prayer_parts', 'prayer_gone', 'study_pages', 'prayer_wraps', 'prayer_keys', 'data', 'emails', 'email_codes', 'nostr_keys', 'approvals', 'push_subs', 'sessions', 'credentials', 'challenges'].map(t =>
        env.DB.prepare(`DELETE FROM ${t} WHERE user_id = ?`).bind(userId)).concat(
        env.DB.prepare('DELETE FROM users WHERE id = ?').bind(userId)))
      await dropAudio(env, prayerKey(userId, '').slice(0, -1))
      return json({ ok: true })
    }

    // The account's document. Writes name the revision they were based on;
    // if someone else wrote in between, the client gets 409 with the newer
    // copy, merges, and tries again.
    case 'GET /data': {
      const userId = await session(req, env)
      const row = await env.DB.prepare('SELECT body, rev, updated FROM data WHERE user_id = ?').bind(userId)
        .first<{ body: string; rev: number; updated: number }>()
      return json(row ? { rev: row.rev, updated: row.updated, body: JSON.parse(row.body) } : { rev: 0, updated: null, body: null })
    }

    case 'PUT /data': {
      const userId = await session(req, env)
      const { rev, body } = await readJson<{ rev: number; body: unknown }>(req)
      if (!Number.isInteger(rev) || rev < 0 || typeof body !== 'object' || body === null) throw new HttpError(400, 'Bad request')
      const text = JSON.stringify(body), now = Date.now()
      const res = rev === 0
        ? await env.DB.prepare('INSERT INTO data (user_id, body, rev, updated) VALUES (?, ?, 1, ?) ON CONFLICT(user_id) DO NOTHING').bind(userId, text, now).run()
        : await env.DB.prepare('UPDATE data SET body = ?, rev = rev + 1, updated = ? WHERE user_id = ? AND rev = ?').bind(text, now, userId, rev).run()
      if (!res.meta.changes) {
        const cur = await env.DB.prepare('SELECT body, rev, updated FROM data WHERE user_id = ?').bind(userId).first<{ body: string; rev: number; updated: number }>()
        throw new HttpError(409, 'Changed elsewhere', cur ? { rev: cur.rev, updated: cur.updated, body: JSON.parse(cur.body) } : { rev: 0, updated: null, body: null })
      }
      return json({ rev: rev + 1, updated: now })
    }
  }
  throw new HttpError(404, 'Not found')
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const wsPath = new URL(req.url).pathname
    const ws = /^\/live\/(\d{4})\/ws$/.exec(wsPath), sws = /^\/live\/screen\/([A-Za-z0-9_-]{16,40})\/ws$/.exec(wsPath)
    const lws = /^\/live\/link\/([A-Za-z0-9_-]{22})\/ws$/.exec(wsPath)
    if ((ws || sws || lws) && req.headers.get('Upgrade')?.toLowerCase() === 'websocket') return liveSocket(req, env, ws?.[1], sws?.[1], lws?.[1])
    const headers = cors(req, env)
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    let res: Response
    try {
      res = await route(req, env, ctx)
    } catch (e) {
      if (e instanceof HttpError) res = json({ error: e.message, ...e.extra }, e.status)
      else { console.error(e); res = json({ error: 'Something went wrong' }, 500) }
    }
    for (const [k, v] of Object.entries(headers)) res.headers.set(k, v)
    return res
  },
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(startDailyPost(env, new Date(event.scheduledTime)).catch(e => console.error(e)))
    // Old prayer audio, a few pieces at a time, out of the database into R2.
    ctx.waitUntil(moveOldAudio(env, 10).catch(e => console.error(e)))
    ctx.waitUntil(env.DB.prepare('DELETE FROM sessions WHERE expires < ?').bind(Date.now()).run().catch(e => console.error(e)))
  },
}
