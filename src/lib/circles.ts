// Circles: a few people who share verses and prayers with each other. Each
// circle has its own key, known only to its members' devices. Everything
// shared is sealed with it here before it leaves the device, so the server
// only learns who is in a circle and when they share, never what.
//
// Each member keeps the circle key on the server locked with their own
// account key (the same key that encrypts synced prayers), so it follows
// them to their other devices. An invite link carries a secret after the #,
// which browsers never send anywhere, and that secret unlocks the circle key
// for one new member. Loaded only when circles are opened or used.
import { meta, partsOf, prayers } from './prayers'
import { forgetSent, keepSent as keepPrayerSent } from './prayerShared'
import { aesKey, b64url, keyCode, open, prayerKey, seal } from './prayerCrypto'
import { api, loadAccount, SYNC_URL, SyncError } from './sync'
import { keepStorage, unlockKey } from './prayerSync'
import { cleanVerse, cleanVerses, PrayerVerse, sameVerses, versesOf } from './prayerVerses'
import { shareLink } from './native'
import { SANDBOX } from './syncUrl'
import { setInCircles } from '../state'
import { Days, fromShared, loadDays, shareable } from './streaks'
import { noteLatest, noteLead } from './circleNews'
import { forget, keepNames } from './push'
import { currentLang, t } from '../i18n'

const enc = new TextEncoder(), dec = new TextDecoder()
const CHUNK = 1_000_000
const newId = () => b64url.encode(crypto.getRandomValues(new Uint8Array(12)))

/** What a member shares. Each kind is sealed whole, so new kinds need no
 *  change on the server, and apps that don't know a kind skip it. Reading
 *  together ("read John 3 today") can come later as a kind of its own,
 *  sent only by people who turn it on for themselves. */
/** A verse carries its reference; whoever reads it sees it in their own
 *  Bible (see lib/passage). `text` and `version` are the sender's words,
 *  shown only when the reader's Bibles lack the passage, and `size` is how
 *  many verses the sender's Bible has in that chapter, to notice when the
 *  reader's Bible numbers it differently. */
export type Shared =
  | { k: 'verse' | 'bookmark'; verse: PrayerVerse; version: string; text: string; size?: number; note?: string }
  /** a note of yours: `note` is the note itself, `text` the verses it's on */
  | { k: 'note'; verse: PrayerVerse; version: string; text: string; size?: number; note: string }
  /** `prayed`: when it was prayed, which can be long before it was shared */
  | { k: 'prayer'; ms: number; parts: { ms: number; type: string; size: number }[]; verse?: PrayerVerse; verses?: PrayerVerse[]; note?: string; prayed?: number; edited?: number; re?: string }
  /** a prayer request, in a few words, for the whole circle to pray for.
   *  Each one who prays taps 🙏 (`amens`); nobody marks it answered.
   *  `again`: asked once more, after everyone had prayed. */
  | { k: 'ask'; note: string; again?: boolean; verses?: PrayerVerse[]; edited?: number; help?: boolean }
/* `edited`: when the one who shared it last changed its words or verses. */

/** `door`: an Open door circle, which you lead or are a member of. */
/** `remnant`: this circle is the Remnant (prayer team) of that Open door circle. */
export interface CircleInfo { id: string; name: string; members: number; door?: 'lead' | 'member'; remnant?: string }
/** `streak`: the days they read and prayed, if they show their streaks here. */
/** `joined`: when they came in (feeds kept by older versions have none). */
export interface Member { mid: string; name: string; streak?: Days; joined?: number }
export interface Reply { id: string; by: string; at: number; text: string }
/** The reactions besides 🙏 (which is `amens`): love, strength, and
 *  encouragement. Sealed, so only the circle knows which were given. */
export const REACTS = ['love', 'strength', 'cheer'] as const
export type Reaction = typeof REACTS[number]
/** `amenAt`: when each 🙏 was given, by member (missing in feeds kept by older versions).
 *  `reacts`: each member's other reactions, and when they last added one. */
export interface FeedItem {
  id: string; by: string; at: number; body: Shared; chunks: number; amens: string[]; amenAt?: Record<string, number>; replies: Reply[]
  reacts?: Record<string, { at: number; e: Reaction[]; a?: number; p?: number }>
}
/** When the one who asked marked their prayer request answered (kept with
 *  their sealed reactions; anyone else's mark is ignored). */
export const answeredAt = (i: FeedItem) => i.body.k === 'ask' ? i.reacts?.[i.by]?.a : undefined
/** When the one who asked prayed for their own request (from its prayer
 *  screen): their 🙏 shows on it then, never before. */
export const askerPrayedAt = (i: FeedItem) => i.body.k === 'ask' ? i.reacts?.[i.by]?.p : undefined
/** When it belongs in the circle's days: a prayer on the day it was prayed
 *  (never later than it was shared), anything else when it was shared. */
export const dayAt = (i: FeedItem) => i.body.k === 'prayer' && i.body.prayed ? Math.min(i.body.prayed, i.at) : i.at
/** `name`: the circle's name as it is now, if someone renamed it.
 *  `blocked`: the members you blocked here; nothing of theirs is in `items`. */
export interface Feed { me: string; name?: string; members: Member[]; items: FeedItem[]; blocked?: string[]; door?: Door; remnant?: Remnant }
/** An Open door circle, as the feed tells it. `lead`: the leader's place in
 *  it. `prayed`: how many prayed with each thing shared. `pub`: the leader's
 *  key, which prayer requests are sealed to. Only the leader gets `id` and
 *  `link` (the open link, sealed) and `priv` (their key, locked). */
export interface Door { lead: string; open: boolean; pub: string; prayed: Record<string, number>; id?: string | null; link?: string | null; priv?: string; remnant?: string | true; named?: string | null }
/** A Remnant: a small circle that prays for an Open door's prayer requests.
 *  `of`: that Open door circle. `priv`: its key, sealed with this circle's. */
export interface Remnant { of: string; priv: string; since: number }

function token() {
  const a = loadAccount()
  if (!SYNC_URL || !a) throw new SyncError('Sign in first, under Settings → Account.')
  return a.token
}

// ---- keys ----------------------------------------------------------------------

/** The key that locks this account's copies of circle keys. 'needCode' when
 *  the passkey can't unlock the account key and it has to be typed in. */
async function lockKey(code?: string): Promise<CryptoKey | 'needCode'> {
  const raw = await lockRaw(code)
  return raw === 'needCode' ? raw : aesKey(raw, 'circle lock v1')
}
async function lockRaw(code?: string): Promise<Uint8Array | 'needCode'> {
  let raw = await meta.get<Uint8Array>('acct')
  if (!raw) {
    // Kept as the account key too, so turning prayer sync off later
    // doesn't lock the circles again.
    const r = (await meta.get<Uint8Array>('key')) ?? await unlockKey(code)
    if (r === 'needCode') return r
    raw = r
    await meta.set('acct', raw)
    keepStorage()
  }
  return raw
}

const keys = new Map<string, CryptoKey>()
const circleKey = async (id: string, raw: Uint8Array) => {
  if (!keys.has(id)) keys.set(id, await aesKey(raw, 'circle v1'))
  return keys.get(id)!
}
async function rawKeys() { return (await meta.get<Record<string, Uint8Array>>('circle-keys')) ?? {} }
async function keyOf(id: string) {
  const raw = (await rawKeys())[id]
  if (!raw) throw new SyncError('This circle isn’t unlocked on this device yet. Open Circles to unlock it.')
  return circleKey(id, raw)
}

const sealJson = async (key: CryptoKey, v: unknown, aad: string) => b64url.encode(await seal(key, enc.encode(JSON.stringify(v)), aad))
const openJson = async (key: CryptoKey, s: string, aad: string): Promise<unknown> => JSON.parse(dec.decode(await open(key, b64url.decode(s), aad)))
const text = (v: unknown, max: number) => typeof v === 'string' ? v.slice(0, max) : ''

// ---- circles -------------------------------------------------------------------

/** The circles kept from last time, for offline. */
export const keptCircles = async () => (await meta.get<CircleInfo[]>('circles')) ?? []

/** The circles you're in. With `unlock` (a tap, or a typed code) it also
 *  unlocks any this device hasn't seen yet, which can ask for the passkey;
 *  without, those are only counted, so just opening Circles never asks. */
/** `stale`: circles whose copy here was locked with a key no device holds
 *  any more (see startOver); a new invite opens them again. */
export async function listCircles(unlock = false, code?: string): Promise<{ circles: CircleInfo[]; locked: number; stale: number } | 'needCode'> {
  // The passkey goes first, in the same tap (see unlockKey).
  const locking = unlock ? lockKey(code).then(k => ({ k }), (e: Error) => ({ e })) : undefined
  const { circles, lead } = await api<{ circles: { id: string; name: string; wrapped: string; members: number; latest?: number | null; door?: 'lead' | 'member' | null; remnant?: string | null }[]; lead?: Lead }>('/circles', { token: token() })
  noteLatest(circles)
  await meta.set('door-lead', lead ?? null)
  noteLead(lead, circles.some(c => c.door === 'lead'))
  const raws = await rawKeys()
  let lock: CryptoKey | undefined
  const out: CircleInfo[] = []
  let unlocked = 0, failed = 0, locked = 0
  for (const c of circles) {
    if (!raws[c.id]) {
      if (!locking && !(await meta.get('acct')) && !(await meta.get('key'))) { locked++; continue }
      if (!lock) {
        const r = await (locking ?? lockKey(code).then(k => ({ k }), (e: Error) => ({ e }))) as { k: CryptoKey | 'needCode' } | { e: Error }
        if ('e' in r) throw r.e
        if (r.k === 'needCode') return r.k
        lock = r.k
      }
      const raw = await open(lock, b64url.decode(c.wrapped), `circle/${c.id}`).catch(() => undefined)
      // One circle that won't open mustn't hide the others.
      if (!raw) { failed++; continue }
      raws[c.id] = raw
      unlocked++
    }
    const name = await openJson(await circleKey(c.id, raws[c.id]), c.name, `${c.id}/name`).catch(() => 'Circle')
    out.push({ id: c.id, name: text(name, 80) || 'Circle', members: c.members, ...(c.door ? { door: c.door } : {}), ...(c.remnant ? { remnant: c.remnant } : {}) })
  }
  await meta.set('circle-keys', raws)
  await meta.set('circles', out)
  setInCircles(out.length, out.filter(c => c.door !== 'member').length)
  keepNames(out).catch(() => {})
  // None would open: either this device holds some other account's key, or
  // the account started over with a new key and those need a new invite.
  if (failed && !unlocked) {
    const { keyId } = await api<{ keyId: string | null }>('/prayers', { token: token() })
    const raw = await meta.get<Uint8Array>('acct')
    if (!keyId || !raw || (await prayerKey(raw)).id !== keyId) {
      await meta.set('acct', undefined)
      throw new SyncError('Some circles couldn’t be unlocked on this device. Open Circles again to unlock them with your passkey.')
    }
  }
  return { circles: out, locked, stale: failed }
}

/** `door`: an Open door circle, led by you (see openDoor). */
export async function createCircle(name: string, me: string, code?: string, door = false, remnantOf?: { circle: string; door: Door; name: string }): Promise<string | 'needCode'> {
  const lock = await lockKey(code)
  if (lock === 'needCode') return lock
  const id = newId(), raw = crypto.getRandomValues(new Uint8Array(32))
  const key = await circleKey(id, raw)
  // A Remnant: the door's key goes with it, sealed with the new circle's own
  // key, so everyone in the Remnant (and nobody else) can open the requests.
  let remnant: { of: string; priv: string } | undefined
  if (remnantOf) {
    if (!remnantOf.door.priv) throw new SyncError('Only the circle’s leader can do that here.')
    const pkcs8 = await open(lock, b64url.decode(remnantOf.door.priv), `door/${remnantOf.circle}`)
    remnant = { of: remnantOf.circle, priv: await sealJson(key, { k: b64url.encode(pkcs8), name: remnantOf.name }, `remnant/${id}`) }
  }
  let doorKeys: { pub: string; priv: string } | undefined
  if (door) {
    // The leader's own key pair: prayer requests are sealed to it, so only
    // the leader can read them. Its private half goes up locked with the
    // account key, for the leader's other devices.
    const { EC } = await import('./approve')
    const pair = await crypto.subtle.generateKey(EC, true, ['deriveBits']) as CryptoKeyPair
    doorKeys = {
      pub: b64url.encode(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
      priv: b64url.encode(await seal(lock, new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey)), `door/${id}`)),
    }
  }
  await api('/circles', {
    method: 'POST', token: token(), body: {
      id, name: await sealJson(key, name, `${id}/name`), me: await sealJson(key, me, `${id}/me`),
      wrapped: b64url.encode(await seal(lock, raw, `circle/${id}`)), ...(doorKeys ? { door: doorKeys } : {}), ...(remnant ? { remnant } : {}),
    },
  })
  await meta.set('circle-keys', { ...(await rawKeys()), [id]: raw })
  await listCircles().catch(() => {})
  return id
}

/** A link that lets one more person in, for a week. */
export async function inviteLink(circle: string) {
  const raw = (await rawKeys())[circle]
  if (!raw) throw new SyncError('This circle isn’t unlocked on this device yet.')
  const id = newId(), secret = crypto.getRandomValues(new Uint8Array(16))
  const wrapped = b64url.encode(await seal(await aesKey(secret, 'circle invite v1'), raw, `invite/${id}`))
  await api(`/circles/${circle}/invites`, { method: 'POST', token: token(), body: { id, wrapped } })
  return shareLink(`#/join?i=${id}&k=${b64url.encode(secret)}`)
}

/** The invite in a link someone sent, pasted in: its id and secret.
 *  `door`: an Open door link (d=), which many can use. */
export function parseInviteLink(s: string): { i: string; k: string; door?: boolean } | undefined {
  // Some notes apps hand the link back with "&" written as "&amp;".
  const m = /[?&](i|d)=([\w-]{8,40})&(?:amp;)?k=([\w-]{16,40})/.exec(s.trim())
  return m ? { i: m[2], k: m[3], ...(m[1] === 'd' ? { door: true } : {}) } : undefined
}

/** The words of an invite, then the link alone on its last line. The link
 *  goes inside the text (not as a separate share-sheet URL): iOS "Copy"
 *  puts a separate URL on the clipboard as a second item, and some apps
 *  paste only the first one, so the link went missing. */
export function inviteMessage(lines: string[], link: string) {
  return [...lines, link].join('\n\n')
}

export interface Invite { circle: string; name: string; by: string; members: number; already: boolean; raw: Uint8Array; door?: boolean }
/** What an invite link (or an Open door link) opens, before you join. */
export async function readInvite(id: string, secret: string, door = false): Promise<Invite> {
  const r = await api<{ circle: string; wrapped: string; name: string; by: string | null; members: number; already: boolean }>(`/circles/${door ? 'door' : 'invite'}/${encodeURIComponent(id)}`, { token: loadAccount()?.token })
  const raw = await open(await aesKey(b64url.decode(secret), 'circle invite v1'), b64url.decode(r.wrapped), `${door ? 'door' : 'invite'}/${id}`)
    .catch(() => { throw new SyncError('This invite link is incomplete. Ask for it to be sent again.') })
  const key = await circleKey(r.circle, raw)
  const name = await openJson(key, r.name, `${r.circle}/name`).catch(() => 'Circle')
  const by = r.by ? await openJson(key, r.by, `${r.circle}/me`).catch(() => '') : ''
  return { circle: r.circle, name: text(name, 80) || 'Circle', by: text(by, 60), members: r.members, already: r.already, raw, ...(door ? { door } : {}) }
}

export async function joinCircle(id: string, invite: Invite, me: string, code?: string): Promise<'joined' | 'needCode'> {
  const lock = await lockKey(code)
  if (lock === 'needCode') return lock
  const key = await circleKey(invite.circle, invite.raw)
  await api(`/circles/${invite.door ? 'door' : 'invite'}/${encodeURIComponent(id)}`, {
    method: 'POST', token: token(), body: {
      wrapped: b64url.encode(await seal(lock, invite.raw, `circle/${invite.circle}`)), me: await sealJson(key, me, `${invite.circle}/me`),
    },
  })
  await meta.set('circle-keys', { ...(await rawKeys()), [invite.circle]: invite.raw })
  await listCircles().catch(() => {})
  return 'joined'
}

/** An invite to a circle you're already in: it opens the circle on this
 *  device, and where this device holds your key without asking, it also
 *  replaces your copy on the server (one that no device of yours could open
 *  any more, say after starting over). */
export async function openInvited(id: string, invite: Invite, me: string) {
  await meta.set('circle-keys', { ...(await rawKeys()), [invite.circle]: invite.raw })
  if (await meta.get('acct') || await meta.get('key')) {
    const lock = await lockKey()
    const key = await circleKey(invite.circle, invite.raw)
    if (lock !== 'needCode') {
      await api(`/circles/${invite.door ? 'door' : 'invite'}/${encodeURIComponent(id)}`, {
        method: 'POST', token: token(), body: {
          wrapped: b64url.encode(await seal(lock, invite.raw, `circle/${invite.circle}`)), me: await sealJson(key, me, `${invite.circle}/me`),
        },
      }).catch(() => {})
    }
  }
  await listCircles().catch(() => {})
}

// ---- joining with a code ----------------------------------------------------------
// A member makes a 6-digit code; the person joining types it, which leaves a
// public key; the member taps Allow and their device seals the circle key to
// it. Guessing a code gets nobody in: the member still has to allow, after
// checking that both screens show the same four digits.

/** The member's side: a code for one person, for 15 minutes. */
// The code stays the same while it's open: showing the code box again (it
// came back after the screen redrew, or someone tapped twice) shows the
// same code instead of making another one under the person typing it.
const madeCodes = new Map<string, Promise<{ code: string; expires: number }>>()
export function makeCode(circle: string): Promise<{ code: string; expires: number }> {
  let p = madeCodes.get(circle)
  if (!p) {
    p = api<{ code: string; expires: number }>(`/circles/${circle}/code`, { method: 'POST', token: token() })
    madeCodes.set(circle, p)
    p.catch(() => madeCodes.delete(circle))
    return p
  }
  return p.then(c => {
    if (Date.now() < c.expires - 60_000) return c
    madeCodes.delete(circle)
    return makeCode(circle)
  })
}
/** The code is done with: let in, canceled, or expired. */
export const doneWithCode = (circle: string) => { madeCodes.delete(circle) }
export const dropCode = (circle: string, code: string) => {
  doneWithCode(circle)
  return api(`/circles/${circle}/code/${code}`, { method: 'DELETE', token: token() }).catch(() => {})
}
/** Who typed the code, once someone has, with the four digits their screen shows. */
export async function codeAsk(circle: string, code: string): Promise<{ label: string; match: string; pub: string } | null> {
  const r = await api<{ pub: string | null; label: string | null }>(`/circles/${circle}/code/${code}`, { token: token() })
  if (!r.pub) return null
  const { matchCode } = await import('./approve')
  return { label: r.label || 'device', match: await matchCode(r.pub), pub: r.pub }
}
export async function allowCode(circle: string, code: string, pub: string) {
  const raw = (await rawKeys())[circle]
  if (!raw) throw new SyncError('This circle isn’t unlocked on this device yet.')
  const { EC, shared } = await import('./approve')
  const pair = await crypto.subtle.generateKey(EC, false, ['deriveBits']) as CryptoKeyPair
  const epk = b64url.encode(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)))
  const sealed = b64url.encode(await seal(await shared(pair.privateKey, pub, `code ${code}`), raw, `code/${code}`))
  await api(`/circles/${circle}/code/${code}`, { method: 'PUT', token: token(), body: { epk, sealed } })
}

export interface Typed { code: string; pub: string; priv: CryptoKey; match: string }
/** The joining side: type the code. Returns the four digits to compare. */
// One key for each code typed here, kept while it's in use. A second tap,
// or trying again after a dropped answer, sends the same key, so the four
// digits never change under anyone (a new key would show new digits).
const codeKeys = new Map<string, Promise<{ pub: string; priv: CryptoKey }>>()
const typing = new Map<string, Promise<Typed>>()
export function typeCode(code: string): Promise<Typed> {
  let p = typing.get(code)
  if (!p) {
    p = sendCode(code).finally(() => typing.delete(code))
    typing.set(code, p)
  }
  return p
}
async function sendCode(code: string): Promise<Typed> {
  const { EC, deviceLabel, matchCode } = await import('./approve')
  let key = codeKeys.get(code)
  if (!key) {
    key = (async () => {
      const pair = await crypto.subtle.generateKey(EC, false, ['deriveBits']) as CryptoKeyPair
      return { pub: b64url.encode(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))), priv: pair.privateKey }
    })()
    codeKeys.set(code, key)
    key.catch(() => codeKeys.delete(code))
  }
  const { pub, priv } = await key
  try {
    await api('/circles/code', { method: 'POST', token: token(), body: { code, pub, label: deviceLabel() } })
  } catch (e) {
    // A wrong or expired code: nothing of it is kept.
    if (e instanceof SyncError && e.status === 404) codeKeys.delete(code)
    throw e
  }
  return { code, pub, priv, match: await matchCode(pub) }
}
export const stopWaiting = (typed: Typed) => {
  codeKeys.delete(typed.code)
  return api(`/circles/code/${typed.code}`, { method: 'DELETE', token: token() }).catch(() => {})
}
/** Once allowed: join, and the circle opens here. Null while still waiting. */
export async function joinWithCode(typed: Typed, me: string, code?: string): Promise<CircleInfo | 'needCode' | null> {
  const r = await api<{ circle: string; epk: string | null; sealed: string | null }>(`/circles/code/${typed.code}`, { token: token() })
  if (!r.sealed || !r.epk) return null
  const { shared } = await import('./approve')
  const raw = await open(await shared(typed.priv, r.epk, `code ${typed.code}`), b64url.decode(r.sealed), `code/${typed.code}`)
  await meta.set('circle-keys', { ...(await rawKeys()), [r.circle]: raw })
  const lock = await lockKey(code)
  if (lock === 'needCode') return lock
  const key = await circleKey(r.circle, raw)
  await api(`/circles/code/${typed.code}/join`, {
    method: 'POST', token: token(), body: {
      wrapped: b64url.encode(await seal(lock, raw, `circle/${r.circle}`)), me: await sealJson(key, me, `${r.circle}/me`),
    },
  })
  codeKeys.delete(typed.code)
  const list = await listCircles().catch(() => null)
  return (list && list !== 'needCode' ? list.circles.find(c => c.id === r.circle) : undefined) ?? { id: r.circle, name: t('Circle'), members: 0 }
}

/** Give the circle a new name, for everyone in it. */
export async function renameCircle(circle: string, name: string) {
  const sealed = await sealJson(await keyOf(circle), name, `${circle}/name`)
  await api(`/circles/${circle}/name`, { method: 'PUT', token: token(), body: { name: sealed } })
  await keepCircleName(circle, name)
}

/** The kept list (and the names notifications use) with this circle's new name. */
async function keepCircleName(circle: string, name: string) {
  const kept = await keptCircles()
  if (!kept.some(c => c.id === circle && c.name !== name)) return
  const out = kept.map(c => c.id === circle ? { ...c, name } : c)
  await meta.set('circles', out)
  keepNames(out).catch(() => {})
}

export async function leaveCircle(circle: string) {
  await api(`/circles/${circle}/me`, { method: 'DELETE', token: token() })
  const raws = await rawKeys()
  delete raws[circle]
  await meta.set('circle-keys', raws)
  await meta.set(`circle:${circle}`, undefined)
  const left = (await keptCircles()).filter(c => c.id !== circle)
  await meta.set('circles', left)
  forget(circle)
  setInCircles(left.length, left.filter(c => c.door !== 'member').length)
  await meta.set(`door-asks:${circle}`, undefined)
}

// ---- what's shared ---------------------------------------------------------------

/** One shared thing as it came off the server, or undefined if it isn't one
 *  this app knows. */
export function cleanShared(v: unknown): Shared | undefined {
  const x = v as Record<string, unknown> | null
  if (!x || typeof x !== 'object') return
  const note = text(x.note, 2000) || undefined
  if (x.k === 'verse' || x.k === 'bookmark' || x.k === 'note') {
    const verse = cleanVerse(x.verse)
    if (!verse) return
    const size = Number.isInteger(x.size) && (x.size as number) > 0 ? x.size as number : undefined
    const base = { verse, version: text(x.version, 20), text: text(x.text, 8000), ...(size ? { size } : {}) }
    if (x.k === 'note') return note ? { k: 'note', ...base, note } : undefined
    return { k: x.k, ...base, note }
  }
  const edited = Number.isFinite(x.edited) && (x.edited as number) > 0 ? { edited: x.edited as number } : {}
  if (x.k === 'ask') {
    const verses = cleanVerses(x.verses)
    return note ? { k: 'ask', note, ...(x.again === true ? { again: true } : {}), ...(x.help === true ? { help: true } : {}), ...(verses.length ? { verses } : {}), ...edited } : undefined
  }
  if (x.k === 'prayer' && Array.isArray(x.parts)) {
    const parts = x.parts.filter(p => p && Number.isInteger(p.size) && p.size > 0 && typeof p.type === 'string')
      .map(p => ({ ms: Number(p.ms) || 0, type: text(p.type, 60), size: p.size as number }))
    if (!parts.length) return
    const prayed = Number.isFinite(x.prayed) && (x.prayed as number) > 0 ? x.prayed as number : undefined
    const verses = cleanVerses(x.verses)
    // `re`: prayed for this prayer request, and sent back to the one who asked.
    const re = typeof x.re === 'string' && /^[\w-]{1,64}$/.test(x.re) ? { re: x.re } : {}
    return { k: 'prayer', ms: Number(x.ms) || 0, parts, verse: cleanVerse(x.verse), ...(verses.length > 1 ? { verses } : {}), note, ...(prayed ? { prayed } : {}), ...re, ...edited }
  }
}

/** The circle as kept from last time, for offline. */
export const keptFeed = (circle: string) => meta.get<Feed>(`circle:${circle}`)

export async function loadFeed(circle: string): Promise<Feed> {
  const key = await keyOf(circle)
  const r = await api<{
    me: string; name?: string | null; members: { mid: string; name: string; streak?: string | null; joined?: number }[]; items: { id: string; mid: string; at: number; body: string; chunks: number }[]
    amens: { item: string; mid: string; at?: number }[]; replies?: { item: string; id: string; mid: string; at: number; body: string }[]
    reacts?: { item: string; mid: string; at: number; body: string }[]; blocked?: string[]; door?: Door; remnant?: Remnant
  }>(`/circles/${circle}`, { token: token() })
  // Someone you blocked: nothing they share, write, or react with shows here.
  const blocked = new Set(r.blocked ?? [])
  const shown = <T extends { mid: string }>(rows: T[]) => rows.filter(x => !blocked.has(x.mid))
  r.items = shown(r.items); r.amens = shown(r.amens); r.replies = shown(r.replies ?? []); r.reacts = shown(r.reacts ?? [])
  const members: Member[] = await Promise.all(r.members.map(async m => ({
    mid: m.mid, name: text(await openJson(key, m.name, `${circle}/me`).catch(() => ''), 60) || 'Someone', ...(m.joined ? { joined: m.joined } : {}),
    ...(m.streak ? { streak: fromShared(await openJson(key, m.streak, `${circle}/streak/${m.mid}`).catch(() => undefined)) } : {}),
  })))
  const amens = new Map<string, string[]>(), amenAt = new Map<string, Record<string, number>>()
  for (const a of r.amens) {
    amens.set(a.item, [...(amens.get(a.item) ?? []), a.mid])
    if (a.at) amenAt.set(a.item, { ...amenAt.get(a.item), [a.mid]: a.at })
  }
  const replies = new Map<string, Reply[]>()
  for (const x of r.replies ?? []) {
    const said = text(await openJson(key, x.body, `${circle}/${x.item}/${x.id}`).catch(() => ''), 2000)
    if (said) replies.set(x.item, [...(replies.get(x.item) ?? []), { id: x.id, by: x.mid, at: x.at, text: said }])
  }
  const reacts = new Map<string, Record<string, { at: number; e: Reaction[]; a?: number; p?: number }>>()
  for (const x of r.reacts ?? []) {
    const v = await openJson(key, x.body, reactAad(circle, x.item, x.mid)).catch(() => undefined)
    const e = cleanReacts(v), o = v as { a?: unknown; p?: unknown } | undefined
    const time = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : undefined
    const answered = time(o?.a), prayed = time(o?.p)
    if (e.length || answered || prayed) reacts.set(x.item, { ...reacts.get(x.item), [x.mid]: { at: x.at, e, ...(answered ? { a: answered } : {}), ...(prayed ? { p: prayed } : {}) } })
  }
  const items: FeedItem[] = []
  for (const i of r.items) {
    const body = cleanShared(await openJson(key, i.body, `${circle}/${i.id}`).catch(() => undefined))
    if (body) items.push({ id: i.id, by: i.mid, at: i.at, body, chunks: i.chunks, amens: amens.get(i.id) ?? [], amenAt: amenAt.get(i.id) ?? {}, replies: replies.get(i.id) ?? [], reacts: reacts.get(i.id) ?? {} })
  }
  // Prayers you deleted from Your prayers: out of this circle too, for everyone.
  await takeOutDeleted(circle, r.me, items)
  // Someone may have renamed it since the list was last fetched.
  const name = r.name ? text(await openJson(key, r.name, `${circle}/name`).catch(() => ''), 80) : ''
  if (name) await keepCircleName(circle, name)
  const feed: Feed = { me: r.me, ...(name ? { name } : {}), members, items, ...(blocked.size ? { blocked: [...blocked] } : {}), ...(r.door ? { door: r.door } : {}), ...(r.remnant ? { remnant: r.remnant } : {}) }
  await meta.set(`circle:${circle}`, feed)
  return feed
}

/** Reactions as they came out of their seal: known ones, once each, in order. */
export const cleanReacts = (v: unknown): Reaction[] =>
  Array.isArray((v as { e?: unknown })?.e) ? REACTS.filter(x => ((v as { e: unknown[] }).e).includes(x)) : []
/** Tied to the member, so the server can't pass one person's off as another's. */
const reactAad = (circle: string, item: string, mid: string) => `${circle}/${item}/react/${mid}`

export interface News { item: boolean; replies: Set<string>; amens: Set<string>; reacts: Set<string> }
/** What's new for you in a feed since `since`: things others shared, their
 *  replies, and their 🙏 and other reactions on what you shared. The same
 *  rule the server uses for the dot, so looking at the circle clears it. */
export function newsIn(feed: Feed, since: number) {
  const items = new Map<string, News>()
  let latest = 0
  for (const i of feed.items) {
    const item = i.by !== feed.me && i.at > since
    const replies = new Set(i.replies.filter(r => r.by !== feed.me && r.at > since).map(r => r.id))
    const amens = new Set(i.by === feed.me ? Object.entries(i.amenAt ?? {}).filter(([m, at]) => m !== feed.me && at > since).map(([m]) => m) : [])
    const reacts = new Set(i.by === feed.me ? Object.entries(i.reacts ?? {}).filter(([m, x]) => m !== feed.me && x.at > since).map(([m]) => m) : [])
    if (i.by !== feed.me) latest = Math.max(latest, i.at)
    for (const r of i.replies) if (r.by !== feed.me) latest = Math.max(latest, r.at)
    if (i.by === feed.me) for (const [m, at] of Object.entries(i.amenAt ?? {})) if (m !== feed.me) latest = Math.max(latest, at)
    if (i.by === feed.me) for (const [m, x] of Object.entries(i.reacts ?? {})) if (m !== feed.me) latest = Math.max(latest, x.at)
    if (item || replies.size || amens.size || reacts.size) items.set(i.id, { item, replies, amens, reacts })
  }
  return { items, latest }
}

/** A share part way out: what trying again needs to carry on where it
 *  stopped instead of sending everything again. */
export type Sending = { id: string; body: string; sealed?: Uint8Array; chunks: number; next: number; listed: boolean }
/** `onProgress`: bytes out of the total, as they go. `held`: keeps a share
 *  that stopped part way, so trying again with the same holder carries on. */
export type Upload = { onProgress?: (done: number, total: number) => void; held?: { s?: Sending } }

/** What the share itself counts for, besides its audio. */
const HEAD = 4000

/** One piece of a prayer's audio, with how far it got as it goes (fetch
 *  can't tell that). A dropped connection, or the service failing for a
 *  moment (a long prayer to several circles is many pieces), gets a few
 *  more tries, each after a longer wait, before the share stops. */
const WAITS = [800, 2500, 6000, 12000]
function putChunk(url: string, tok: string, piece: Uint8Array, onSent: (n: number) => void, tries = 0): Promise<void> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest()
    x.open('PUT', url)
    x.setRequestHeader('Authorization', `Bearer ${tok}`)
    x.setRequestHeader('Content-Type', 'application/octet-stream')
    x.timeout = 120_000
    x.upload.onprogress = e => onSent(e.loaded)
    const again = (fail: () => void) => {
      onSent(0)
      if (tries < WAITS.length && navigator.onLine !== false) setTimeout(() => putChunk(url, tok, piece, onSent, tries + 1).then(resolve, reject), WAITS[tries])
      else fail()
    }
    const dropped = () => again(() => reject(new SyncError('The connection dropped while sending. Try again.')))
    x.onerror = dropped
    x.ontimeout = dropped
    x.onload = () => {
      if (x.status >= 200 && x.status < 300) { onSent(piece.length); return resolve() }
      let error = ''
      try { error = JSON.parse(x.responseText).error } catch { /* not JSON */ }
      const fail = () => reject(new SyncError(error || t('Sync service error ({status})', { status: x.status }), x.status))
      // Busy or failing for a moment: worth another try. Anything else (too
      // large, full, not yours) would only fail the same way again.
      if (x.status >= 500 || x.status === 429) again(fail)
      else fail()
    }
    x.send(piece as unknown as XMLHttpRequestBodyInit)
  })
}

async function send(circle: string, body: Shared, audio?: Uint8Array, up: Upload = {}) {
  const tok = token()
  // Carried on only once the server has it: before that, what's sent is
  // made again, in case the words were changed in between.
  let s = up.held?.s?.listed ? up.held.s : undefined
  if (!s) {
    const key = await keyOf(circle), id = newId()
    const sealed = audio && await seal(key, audio, `${circle}/${id}/audio`)
    s = { id, body: await sealJson(key, body, `${circle}/${id}`), sealed, chunks: sealed ? Math.ceil(sealed.length / CHUNK) : 0, next: 0, listed: false }
    if (up.held) up.held.s = s
  }
  const { id, sealed, chunks } = s, total = HEAD + (sealed?.length ?? 0)
  const report = (n: number) => up.onProgress?.(Math.min(n, total), total)
  report(s.listed ? HEAD + s.next * CHUNK : 0)
  if (!s.listed) {
    // Busy or failing for a moment: tried again, like the audio below.
    // (Sending it twice is harmless: the server keeps the first.)
    for (let tries = 0; ; tries++) {
      try { await api(`/circles/${circle}/items/${id}`, { method: 'PUT', token: tok, body: { body: s.body, chunks, size: sealed?.length ?? 0, ...(body.k === 'ask' && body.help ? { help: true } : {}) } }); break } catch (e) {
        const status = e instanceof SyncError ? e.status ?? 0 : 0
        if (tries >= WAITS.length || !(status >= 500 || status === 429) || navigator.onLine === false) throw e
        await new Promise(r => setTimeout(r, WAITS[tries]))
      }
    }
    s.listed = true
  }
  for (; s.next < chunks; s.next++) {
    const at = HEAD + s.next * CHUNK
    report(at)
    await putChunk(`${SYNC_URL}/circles/${circle}/items/${id}/${s.next}`, tok, sealed!.subarray(s.next * CHUNK, (s.next + 1) * CHUNK), n => report(at + n))
  }
  report(total)
  if (up.held) up.held.s = undefined
  // Your own prayer plays from here without downloading it again.
  if (audio) await meta.set(`circle-audio:${circle}/${id}`, audio.buffer)
  return id
}

/** Change what you shared: a request's words and verses, a prayer's verses.
 *  Sealed again whole, marked edited; only the one who shared it can. */
export async function editShared(circle: string, item: string, body: Shared) {
  const clean = cleanShared({ ...body, edited: Date.now() })
  if (!clean) return // a request with no words (Save is off then)
  await api(`/circles/${circle}/items/${item}/body`, { method: 'PUT', token: token(), body: { body: await sealJson(await keyOf(circle), clean, `${circle}/${item}`) } })
}
/** A prayer's verses were changed: its copies in these circles follow, so
 *  everyone there sees the verses it has now. Only a copy that still had
 *  the prayer's verses of before (`before`) follows: one whose verses were
 *  chosen for that circle (changed there, or some left out when sharing)
 *  is that circle's own and stays. One way only. Words and audio are
 *  untouched. A circle that can't be reached now is left as it was. */
export async function followVerses(prayerId: string, circles: string[], before: PrayerVerse[], standard = (v: PrayerVerse) => v) {
  const p = await prayers.get(prayerId)
  if (!p) return
  const verses = versesOf(p).map(standard), was = before.map(standard)
  await Promise.all(circles.map(async circle => {
    try {
      const feed = await loadFeed(circle)
      for (const i of feed.items) {
        if (i.by !== feed.me || i.body.k !== 'prayer' || i.body.prayed !== p.at || !sameVerses(sharedVerses(i.body), was) || sameVerses(was, verses)) continue
        await editShared(circle, i.id, withVerses(i.body, verses))
      }
    } catch { /* offline, or no longer in that circle */ }
  }))
}

/** A body with these verses in place of its own (the first one is `verse`
 *  on a prayer, for apps that show only one). */
export function withVerses(body: Shared, verses: PrayerVerse[]): Shared {
  if (body.k === 'ask') { const { verses: _, ...rest } = body; return verses.length ? { ...rest, verses } : rest }
  if (body.k === 'prayer') { const { verse: _v, verses: _vs, ...rest } = body; return { ...rest, ...(verses[0] ? { verse: verses[0] } : {}), ...(verses.length > 1 ? { verses } : {}) } }
  return body
}
/** The verses on a request or a prayer, all of them. */
export const sharedVerses = (body: Shared): PrayerVerse[] =>
  body.k === 'ask' ? body.verses ?? [] : body.k === 'prayer' ? body.verses ?? (body.verse ? [body.verse] : []) : []

/** Verses as they are, as a bookmark (others can bookmark them too with a
 *  tap), or with one of your notes on them. */
export function shareVerse(circle: string, k: 'verse' | 'bookmark' | 'note', verse: PrayerVerse, version: string, quote: string, note?: string, size?: number, up?: Upload) {
  if (k === 'note' && !note) throw new SyncError('That note is empty.')
  const base = { verse, version, text: quote, ...(size ? { size } : {}) }
  return send(circle, k === 'note' ? { k, ...base, note: note! } : { k, ...base, note: note || undefined }, undefined, up)
}

/** `standard`: the prayer's verses as everyone numbers them (see versification).
 *  `verse` is the first, for apps that show only one; `verses` all of them. */
export async function sharePrayer(circle: string, prayerId: string, note?: string, standard = (v: PrayerVerse) => v, up?: Upload, only?: PrayerVerse[], re?: string) {
  const p = await prayers.get(prayerId)
  if (!p) throw new SyncError('That prayer is no longer on this device.')
  const parts = partsOf(p)
  const audio = new Uint8Array(parts.reduce((n, x) => n + x.audio.byteLength, 0))
  parts.reduce((o, x) => { audio.set(new Uint8Array(x.audio), o); return o + x.audio.byteLength }, 0)
  const verses = (only ?? versesOf(p)).map(standard)
  const id = await send(circle, {
    k: 'prayer', ms: p.ms, verse: verses[0], ...(verses.length > 1 ? { verses } : {}), note: note || undefined, prayed: p.at,
    parts: parts.map(x => ({ ms: x.ms, type: x.type, size: x.audio.byteLength })), ...(re ? { re } : {}),
  }, audio, up)
  // So it shows as shared there, even before the circle is opened again.
  await keepPrayerSent(circle, p.at).catch(() => {})
  return id
}

/** A shared prayer's recording, part by part. Kept on the device once heard. */
export async function prayerAudio(circle: string, item: FeedItem): Promise<{ type: string; audio: ArrayBuffer }[]> {
  if (item.body.k !== 'prayer') return []
  const kept = `circle-audio:${circle}/${item.id}`
  let all = await meta.get<ArrayBuffer>(kept)
  if (!all) {
    const tok = token(), pieces: Uint8Array[] = []
    for (let n = 0; n < item.chunks; n++) {
      const res = await fetch(`${SYNC_URL}/circles/${circle}/items/${item.id}/${n}`, { headers: { Authorization: `Bearer ${tok}` } })
        .catch(() => { throw new SyncError('Connect to the internet to hear this prayer the first time.') })
      if (!res.ok) throw new SyncError(t('Sync service error ({status})', { status: res.status }), res.status)
      pieces.push(new Uint8Array(await res.arrayBuffer()))
    }
    const sealed = new Uint8Array(pieces.reduce((s, x) => s + x.length, 0))
    pieces.reduce((o, x) => { sealed.set(x, o); return o + x.length }, 0)
    all = (await open(await keyOf(circle), sealed, `${circle}/${item.id}/audio`)).buffer as ArrayBuffer
    await meta.set(kept, all)
  }
  let o = 0
  return item.body.parts.map(p => ({ type: p.type, audio: all!.slice(o, o += p.size) }))
}

// Streaks a circle sees: sealed like everything else. What was last sent
// to each circle is remembered, so nothing is sent twice.
const SENT = 'plain-bible:streak-sent'
const sentStreaks = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(SENT) || '{}') } catch { return {} } }
const keepSent = (s: Record<string, string>) => { try { localStorage.setItem(SENT, JSON.stringify(s)) } catch { /* ignore */ } }

/** Show this circle your streaks (as of now), or stop showing them. `mid`
 *  is your place in the circle, which ties what's sealed to you. */
export async function shareStreak(circle: string, mid: string, on: boolean) {
  const sent = sentStreaks()
  if (!on) {
    await api(`/circles/${circle}/streak`, { method: 'DELETE', token: token() })
    delete sent[circle]
  } else {
    const now = JSON.stringify(shareable(loadDays()))
    const streak = await sealJson(await keyOf(circle), JSON.parse(now), `${circle}/streak/${mid}`)
    await api(`/circles/${circle}/streak`, { method: 'PUT', token: token(), body: { streak } })
    sent[circle] = now
  }
  keepSent(sent)
}

/** Keep the circles that see your streaks up to date: after a day is read
 *  or prayed, and once a day. Sends only what changed. */
export async function pushStreaks(ids: string[]) {
  const now = JSON.stringify(shareable(loadDays()))
  for (const id of ids) {
    if (sentStreaks()[id] === now) continue
    const mid = (await keptFeed(id))?.me ?? (await loadFeed(id)).me
    await shareStreak(id, mid, true)
  }
}

export const amen = (circle: string, item: string, on: boolean) =>
  api(`/circles/${circle}/items/${item}/amen`, { method: on ? 'PUT' : 'DELETE', token: token() })

/** Your reactions on something shared, all of them (none takes them away).
 *  `added`: one was just given, which tells whoever shared it. */
export async function react(circle: string, item: string, mid: string, e: Reaction[], added: boolean, own: { a?: number; p?: number } = {}) {
  const path = `/circles/${circle}/items/${item}/react`
  const { a, p } = own
  if (!e.length && !a && !p) return api(path, { method: 'DELETE', token: token() })
  return api(path, { method: 'PUT', token: token(), body: { body: await sealJson(await keyOf(circle), { e, ...(a ? { a } : {}), ...(p ? { p } : {}) }, reactAad(circle, item, mid)), added } })
}

/** A prayer request for the whole circle: everyone in it reads it and
 *  prays. `again`: the same request once more, after everyone prayed. */
/** `help`: sent with Pray for me, when praying is hard: it stands out for everyone. */
export const askPrayer = (circle: string, note: string, again = false, verses: PrayerVerse[] = [], help = false) =>
  send(circle, { k: 'ask', note: note.trim().slice(0, 2000), ...(again ? { again: true } : {}), ...(help ? { help: true } : {}), ...(verses.length ? { verses } : {}) })

/** The same prayer request asked before, by the same person, in the same
 *  words: Ask again is a new request, and these are the earlier rounds. */
export const earlierAsks = (feed: Feed, i: FeedItem) => i.body.k !== 'ask' || !i.body.again ? []
  : feed.items.filter(x => x.id !== i.id && x.body.k === 'ask' && x.by === i.by && x.at < i.at && x.body.note === (i.body as { note: string }).note)
/** How many of those earlier rounds someone prayed for (the one who asked:
 *  those they prayed for themselves, from the prayer screen). */
export const prayedBefore = (earlier: FeedItem[], mid: string) =>
  earlier.filter(x => mid === x.by ? !!askerPrayedAt(x) : x.amens.includes(mid)).length

/** Who in the circle a prayer request waits on: everyone but the one who
 *  asked. `prayed`: those of them who tapped 🙏. */
export function askedOf(feed: Feed, i: FeedItem) {
  const others = feed.members.filter(m => m.mid !== i.by).map(m => m.mid)
  const prayed = others.filter(m => i.amens.includes(m))
  return { others, prayed, all: others.length > 0 && prayed.length === others.length }
}

/** Prayer requests from others that you haven't prayed for yet, from the
 *  last two weeks: they wait for you at the top of the circle, gently. */
export const waitingFor = (feed: Feed, now = Date.now()) =>
  feed.items.filter(i => i.body.k === 'ask' && i.by !== feed.me && !i.amens.includes(feed.me) && !answeredAt(i) && now - i.at < 14 * 86400_000)

/** A few words back on something shared. */
export async function reply(circle: string, item: string, said: string) {
  const id = newId()
  await api(`/circles/${circle}/items/${item}/replies/${id}`, { method: 'PUT', token: token(), body: { body: await sealJson(await keyOf(circle), said, `${circle}/${item}/${id}`) } })
}
export const removeReply = (circle: string, item: string, id: string) =>
  api(`/circles/${circle}/items/${item}/replies/${id}`, { method: 'DELETE', token: token() })

/** Block someone in this circle, or stop: you no longer see what they share
 *  or write here. They aren't told. */
export async function block(circle: string, mid: string, on: boolean) {
  await api(`/circles/${circle}/blocks/${mid}`, { method: on ? 'PUT' : 'DELETE', token: token() })
}
/** Report something to the app's maker. Everything is sealed, so the words
 *  you saw are sent along with it, by you, on purpose. */
export async function report(circle: string, about: { mid: string; item?: string; reply?: string; what: string }) {
  await api(`/circles/${circle}/report`, { method: 'POST', token: token(), body: about })
}

// Prayers deleted from Your prayers, known by when they were prayed. Each
// circle takes out your copies the next time it loads, so a delete made
// offline still reaches every circle once you're back online.
const UNSHARE = 'prayers-unshare'

/** A prayer deleted from Your prayers: take it out of every circle you
 *  shared it in (from any of your devices), with its replies and reactions. */
export async function unsharePrayer(prayed: number) {
  const left = (await meta.get<number[]>(UNSHARE).catch(() => undefined)) ?? []
  if (!left.includes(prayed)) await meta.set(UNSHARE, [...left, prayed].slice(-500))
  for (const c of await keptCircles().catch(() => [])) await loadFeed(c.id).catch(() => {})
}

/** Exported for tests. */
export async function takeOutDeleted(circle: string, me: string, items: FeedItem[]) {
  const gone = new Set((await meta.get<number[]>(UNSHARE).catch(() => undefined)) ?? [])
  if (!gone.size) return
  for (const i of [...items]) {
    if (i.by !== me || i.body.k !== 'prayer' || !i.body.prayed || !gone.has(i.body.prayed)) continue
    try {
      await api(`/circles/${circle}/items/${i.id}`, { method: 'DELETE', token: token() })
    } catch (e) {
      // Already gone (another of your devices took it out) is just as good.
      if (!(e instanceof SyncError && e.status === 404)) continue
    }
    items.splice(items.indexOf(i), 1)
    await forgetSent(circle, i.body.prayed).catch(() => {})
    await meta.set(`circle-audio:${circle}/${i.id}`, undefined).catch(() => {})
  }
}

export async function removeShared(circle: string, item: string) {
  await api(`/circles/${circle}/items/${item}`, { method: 'DELETE', token: token() })
  const body = (await keptFeed(circle).catch(() => undefined))?.items.find(i => i.id === item)?.body
  if (body?.k === 'prayer' && body.prayed) await forgetSent(circle, body.prayed).catch(() => {})
  await meta.set(`circle-audio:${circle}/${item}`, undefined)
}

/** The account key as a code, for a device whose passkey can't unlock it. */
export async function accountKeyCode() {
  const raw = (await meta.get<Uint8Array>('acct')) ?? (await meta.get<Uint8Array>('key'))
  return raw ? keyCode(raw) : ''
}

// ---- Open door circles ---------------------------------------------------------
// A circle someone leads (a podcast, a ministry) that people join through one
// link, for as long as the leader leaves it open. Only the leader shares. The
// others pray with what's shared and can send the leader a prayer request,
// sealed so only the leader reads it. They never see each other.

/** Whether this account may lead one: 'yes', 'asked' (waiting for a yes), or null. */
export type Lead = 'yes' | 'asked' | null
export const keptLead = async () => (await meta.get<Lead>('door-lead')) ?? null
/** Ask My Quiet Bible to let you lead an Open door circle, saying what you lead. */
export async function askToLead(note: string) {
  const { lead } = await api<{ lead: Lead }>('/circles/lead', { method: 'POST', token: token(), body: { note, lang: currentLang() } })
  await meta.set('door-lead', lead)
  return lead
}

const doorLinkOf = (id: string, secret: Uint8Array) => shareLink(`#/join?d=${id}&k=${b64url.encode(secret)}`)

/** Open the door: one link anyone can use to join, until it's closed. A new
 *  one replaces the old, which stops working. */
export async function openDoor(circle: string, named = false) {
  const raw = (await rawKeys())[circle]
  if (!raw) throw new SyncError('This circle isn’t unlocked on this device yet.')
  const id = newId(), secret = crypto.getRandomValues(new Uint8Array(16))
  const wrapped = b64url.encode(await seal(await aesKey(secret, 'circle invite v1'), raw, `door/${id}`))
  const link = await sealJson(await keyOf(circle), { id, k: b64url.encode(secret) }, `${circle}/door`)
  // A door with a short address: the address moves to this new link.
  await api(`/circles/${circle}/door`, { method: 'PUT', token: token(), body: { id, wrapped, link, ...(named ? { k: b64url.encode(secret) } : {}) } })
  return doorLinkOf(id, secret)
}

/** An Open door's short address, myquietbible.com/<name> (see the worker's
 *  doorNameOk). Typed in any way, kept in small letters and dashes. */
export const cleanDoorName = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
export const shortLink = (name: string) => SANDBOX ? `https://myquietbible.com/${name}` : `${location.origin}/${name}`
/** Give the open door a short address. The server keeps the link's secret
 *  so the name can hand it out; prayer requests stay sealed to the leader. */
export async function nameDoor(circle: string, door: Door, name: string) {
  if (!door.open || !door.link) throw new SyncError(t('Open the door first.'))
  const v = await openJson(await keyOf(circle), door.link, `${circle}/door`) as { k?: string }
  if (!v?.k) throw new SyncError(t('Open the door first.'))
  await api(`/circles/${circle}/door/name`, { method: 'PUT', token: token(), body: { name, k: v.k } })
}
export const unnameDoor = (circle: string) => api(`/circles/${circle}/door/name`, { method: 'DELETE', token: token() })
/** A short address, opened: the door's own link (the hash part), for anyone. */
export async function doorByName(name: string) {
  const r = await api<{ d: string; k: string }>(`/circles/named/${encodeURIComponent(name)}`)
  return `#/join?d=${r.d}&k=${r.k}`
}
export const closeDoor = (circle: string) => api(`/circles/${circle}/door`, { method: 'DELETE', token: token() })
/** The open link again, for the leader (from any of their devices). */
export async function doorLink(circle: string, door: Door) {
  if (!door.open || !door.link) return ''
  const v = await openJson(await keyOf(circle), door.link, `${circle}/door`) as { id?: string; k?: string }
  return v?.id && v.k ? doorLinkOf(v.id, b64url.decode(v.k)) : ''
}

/** The leader takes someone out. The open link won't let them back in. */
export const removeMember = (circle: string, mid: string) => api(`/circles/${circle}/members/${mid}`, { method: 'DELETE', token: token() })

/** `n`: how many prayed for it (the leader, and anyone in its Remnant).
 *  `name`: the name the one who asked goes by, sent with newer requests.
 *  `mine`: you prayed for it (in a Remnant). */
export interface DoorRequest { id: string; at: number; prayed?: number | null; text: string; by?: string; n?: number; name?: string; mine?: boolean; own?: boolean; help?: boolean }
const askAad = (circle: string, id: string) => `${circle}/request/${id}`
const ASKED = (circle: string) => `door-asks:${circle}`

/** A prayer request to the leader, sealed to the leader's key: nobody else
 *  can read it, not even others in the circle. A copy stays on this device. */
/** `help`: sent with Pray for me, when praying is hard: it stands out for whoever prays. */
export async function sendRequest(circle: string, pub: string, said: string, name = '', help = false) {
  const { EC, shared } = await import('./approve')
  const id = newId()
  const pair = await crypto.subtle.generateKey(EC, false, ['deriveBits']) as CryptoKeyPair
  const epk = b64url.encode(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)))
  const body = await sealJson(await shared(pair.privateKey, pub, `door ${circle}`), { text: said, ...(name ? { name } : {}), ...(help ? { help: true } : {}) }, askAad(circle, id))
  // help: only so the notification can be loud. Never the words.
  await api(`/circles/${circle}/requests/${id}`, { method: 'PUT', token: token(), body: { epk, body, ...(help ? { help: true } : {}) } })
  const kept = (await meta.get<Record<string, { text: string; at: number }>>(ASKED(circle))) ?? {}
  await meta.set(ASKED(circle), { ...kept, [id]: { text: said, at: Date.now() } })
}

/** Your own requests here, newest first, and whether the leader prayed. */
export async function myRequests(circle: string): Promise<DoorRequest[]> {
  const kept = (await meta.get<Record<string, { text: string; at: number }>>(ASKED(circle))) ?? {}
  const { requests } = await api<{ requests: { id: string; at: number; prayed: number | null; n?: number }[] }>(`/circles/${circle}/requests`, { token: token() })
  return requests.map(r => ({ id: r.id, at: r.at, prayed: r.prayed, n: r.n ?? +!!r.prayed, text: kept[r.id]?.text ?? '' }))
}

/** All the requests, for the leader, opened with the leader's key. */
export async function leaderRequests(circle: string, door: Door, code?: string): Promise<DoorRequest[] | 'needCode'> {
  if (!door.priv) return []
  const lock = await lockKey(code)
  if (lock === 'needCode') return lock
  const { EC, shared } = await import('./approve')
  const pkcs8 = await open(lock, b64url.decode(door.priv), `door/${circle}`)
  const priv = await crypto.subtle.importKey('pkcs8', pkcs8 as BufferSource, EC, false, ['deriveBits'])
  const { requests } = await api<{ requests: { id: string; mid: string; at: number; epk: string; body: string; prayed: number | null; n?: number }[] }>(`/circles/${circle}/requests`, { token: token() })
  const out: DoorRequest[] = []
  for (const r of requests) {
    const v = await openJson(await shared(priv, r.epk, `door ${circle}`), r.body, askAad(circle, r.id)).catch(() => undefined) as { text?: unknown; help?: unknown } | undefined
    const said = text(v?.text, 2000)
    if (said) out.push({ id: r.id, at: r.at, prayed: r.prayed, n: r.n ?? +!!r.prayed, text: said, by: r.mid, ...(v?.help === true ? { help: true } : {}) })
  }
  return out
}

// ---- A Remnant -------------------------------------------------------------------
// A few seasoned believers an Open door's leader invites into a small circle
// of their own, to pray with the leader for the requests that come in
// through the door. The one who asked sees how many prayed, never who.

/** Make the Remnant for the Open door circle you lead. */
export const createRemnant = (circle: string, door: Door, doorName: string, name: string, me: string, code?: string) =>
  createCircle(name, me, code, false, { circle, door, name: doorName })

/** The door's requests, for someone in its Remnant, opened with the door's
 *  key (which came sealed with the Remnant's own). `door`: its name. */
export async function remnantRequests(circle: string, remnant: Remnant): Promise<{ door: string; list: DoorRequest[] }> {
  const v = await openJson(await keyOf(circle), remnant.priv, `remnant/${circle}`) as { k?: string; name?: string }
  if (!v?.k) return { door: '', list: [] }
  const { EC, shared } = await import('./approve')
  const priv = await crypto.subtle.importKey('pkcs8', b64url.decode(v.k) as BufferSource, EC, false, ['deriveBits'])
  const { requests } = await api<{ requests: { id: string; at: number; epk: string; body: string; n: number; mine: number; own?: number }[] }>(`/circles/${circle}/newcomers`, { token: token() })
  const list: DoorRequest[] = []
  for (const r of requests) {
    const o = await openJson(await shared(priv, r.epk, `door ${remnant.of}`), r.body, askAad(remnant.of, r.id)).catch(() => undefined) as { text?: unknown; name?: unknown; help?: unknown } | undefined
    const said = text(o?.text, 2000)
    if (said) list.push({ id: r.id, at: r.at, text: said, name: text(o?.name, 60), n: r.n, mine: !!r.mine, ...(r.own ? { own: true } : {}), ...(o?.help === true ? { help: true } : {}) })
  }
  return { door: text(v.name, 80), list }
}
/** Someone in the Remnant prayed for it. The one who asked is told, the first time. */
export const remnantPrayed = (circle: string, id: string) => api(`/circles/${circle}/newcomers/${id}/prayed`, { method: 'PUT', token: token() })
/** The leader prayed for it: the one who asked is told. */
export const markPrayed = (circle: string, id: string) => api(`/circles/${circle}/requests/${id}/prayed`, { method: 'PUT', token: token() })
export async function removeRequest(circle: string, id: string) {
  await api(`/circles/${circle}/requests/${id}`, { method: 'DELETE', token: token() })
  const kept = await meta.get<Record<string, { text: string; at: number }>>(ASKED(circle))
  if (kept?.[id]) { delete kept[id]; await meta.set(ASKED(circle), kept) }
}

// ---- Graduation: from an Open door into its Remnant ----------------------------------
// The leader invites one person from the door. The Remnant's key goes to them
// sealed with the door's own key, and the server hands it to nobody else.

const GRAD_AAD = (door: string, mid: string) => `graduate/${door}/${mid}`
export interface Graduates { remnant: string | null; invites: { mid: string; at: number; expires: number }[]; joined: string[] }
/** The leader's view: who was invited, until when, and who is in the Remnant. */
export const graduates = (door: string) => api<Graduates>(`/circles/${door}/graduate`, { token: token() })
/** The leader invites the door member `mid` (known as `name` there) into the Remnant. */
export async function inviteToRemnant(door: string, remnant: string, mid: string, name: string) {
  const raw = (await rawKeys())[remnant]
  if (!raw) throw new SyncError('This circle isn’t unlocked on this device yet. Open Circles to unlock it.')
  const wrapped = b64url.encode(await seal(await keyOf(door), raw, GRAD_AAD(door, mid)))
  const sealedName = await sealJson(await circleKey(remnant, raw), name, `${remnant}/waiting`)
  return api<{ ok: true; expires: number }>(`/circles/${door}/graduate/${mid}`, { method: 'PUT', token: token(), body: { wrapped, name: sealedName } })
}
export interface RemnantInvite { remnant: string; raw: Uint8Array; name: string; expires: number }
/** Someone in an Open door: an invite into its Remnant, if one is waiting for them. */
export async function myRemnantInvite(door: string, me: string): Promise<RemnantInvite | null> {
  const r = await api<{ invite: { remnant_id: string; wrapped: string; at: number; expires: number; name: string } | null }>(`/circles/${door}/graduate`, { token: token() })
  if (!r.invite) return null
  const raw = await open(await keyOf(door), b64url.decode(r.invite.wrapped), GRAD_AAD(door, me)).catch(() => null)
  if (!raw) return null
  const name = await openJson(await circleKey(r.invite.remnant_id, raw), r.invite.name, `${r.invite.remnant_id}/name`).catch(() => '')
  return { remnant: r.invite.remnant_id, raw, name: text(name, 80), expires: r.invite.expires }
}
export async function joinRemnant(door: string, inv: RemnantInvite, me: string, code?: string): Promise<CircleInfo | 'needCode'> {
  const lock = await lockKey(code)
  if (lock === 'needCode') return lock
  const key = await circleKey(inv.remnant, inv.raw)
  await api(`/circles/${door}/graduate/join`, {
    method: 'POST', token: token(), body: {
      wrapped: b64url.encode(await seal(lock, inv.raw, `circle/${inv.remnant}`)), me: await sealJson(key, me, `${inv.remnant}/me`),
    },
  })
  await meta.set('circle-keys', { ...(await rawKeys()), [inv.remnant]: inv.raw })
  await listCircles().catch(() => {})
  return (await keptCircles()).find(c => c.id === inv.remnant) ?? { id: inv.remnant, name: inv.name, members: 0 }
}
/** Not now: the invite just ends. */
export const declineRemnant = (door: string) => api(`/circles/${door}/graduate`, { method: 'DELETE', token: token() })
/** In a Remnant: who has been invited from its door and hasn't answered yet. */
export async function remnantWaiting(remnant: string): Promise<{ name: string; by: string; expires: number }[]> {
  const r = await api<{ waiting: { name: string; by: string | null; expires: number }[] }>(`/circles/${remnant}/waiting`, { token: token() })
  const key = await keyOf(remnant)
  const out = []
  for (const w of r.waiting) {
    const name = text(await openJson(key, w.name, `${remnant}/waiting`).catch(() => ''), 60)
    if (name) out.push({ name, by: w.by ?? '', expires: w.expires })
  }
  return out
}
