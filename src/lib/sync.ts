// Optional account sync. Sign-in is by passkey or by a code sent by email;
// the server keeps one JSON document per account. Everything also works
// signed out.
import { startAuthentication, startRegistration, WebAuthnAbortService } from '@simplewebauthn/browser'
import { mergeMark, Marks, upgrade } from './marks'
import { Days, mergeDays } from './streaks'
import { mergeRead, readKey, type ReadChapters } from './readChapters'
import { PRF_SALT } from './prayerCrypto'
import { currentLang, t } from '../i18n'
import { newerPlace, parseSynced, type SyncedPlace } from './place'

export { SYNC_URL } from './syncUrl'
import { SYNC_URL } from './syncUrl'

export interface SyncDoc {
  v: 1
  marks: Marks
  settings: Record<string, unknown>
  /** when each setting last changed, ms since epoch. Older documents used
   *  one number for all settings. */
  settingsT: SettingsT
  /** the days you read and prayed, for streaks (see streaks.ts) */
  days?: Days
  /** the chapters you've read, book by book (see readChapters.ts) */
  read?: ReadChapters
  /** where you last read, on whichever device read last (see place.ts) */
  place?: SyncedPlace
  /** The app language the sending device shows. With the language left on
   *  Automatic, it is how a new device knows to speak French too. */
  lang?: string
}
export type SettingsT = Record<string, number> | number

/** When `key` last changed according to `t`. */
export function changedAt(t: SettingsT | undefined, key: string) {
  return typeof t === 'number' ? t : t?.[key] ?? t?.['*'] ?? 0
}

/** Settings no longer used. Left in the account by an older app, they made
 *  every device that synced see the account as "different from here" and
 *  sync again every two seconds, all day: the merge now drops them, so the
 *  account is cleaned the next time any device syncs. */
const RETIRED = ['favorite']

/** Merge two documents: each verse keeps its newest mark (removals included)
 *  and each of its notes keeps its newest version, each setting keeps its
 *  newest value, and a day read or prayed on either side stays done.
 *  `joining`: `a` is a device signing in to the account `b` for the first
 *  time. A setting never changed here (still as the app first started:
 *  English and the KJV on an English phone) then takes the account's value,
 *  so the new device gets your Bible, language and settings. Otherwise a tie
 *  keeps `a`: two devices that each kept their own first settings don't take
 *  each other's back and forth. */
export function mergeDocs(a: SyncDoc, b: SyncDoc | null | undefined, joining = false): SyncDoc {
  if (!b) return a
  const marks: Marks = { ...a.marks }
  for (const [k, m] of Object.entries(b.marks ?? {})) {
    marks[k] = mergeMark(marks[k], m)!
  }
  const settings: Record<string, unknown> = {}, settingsT: Record<string, number> = {}
  for (const k of new Set([...Object.keys(a.settings ?? {}), ...Object.keys(b.settings ?? {})])) {
    if (RETIRED.includes(k)) continue
    const ta = changedAt(a.settingsT, k), tb = changedAt(b.settingsT, k)
    const useB = k in (b.settings ?? {}) && (!(k in (a.settings ?? {})) || tb > ta || (joining && tb === ta))
    settings[k] = useB ? b.settings[k] : a.settings[k]
    settingsT[k] = useB ? tb : ta
  }
  const place = newerPlace(parseSynced(a.place), parseSynced(b.place))
  const read = mergeRead(a.read, b.read)
  const lang = a.lang ?? b.lang
  return { v: 1, marks, settings, settingsT, days: mergeDays(a.days, b.days), ...(Object.keys(read).length ? { read } : {}), ...(place ? { place } : {}), ...(lang ? { lang } : {}) }
}

/** A device joining the account, with its language never changed: when the
 *  account's language is Automatic too, it speaks the one your other device
 *  showed (French on a French iPhone), picked from now on. */
export function joinLanguage(doc: SyncDoc, local: SyncDoc, remote: SyncDoc | null | undefined, now = Date.now()): SyncDoc {
  const shown = remote?.lang
  if (!shown || changedAt(local.settingsT, 'language') > 0) return doc
  if (doc.settings.language !== 'auto' || shown === local.lang) return doc
  const settingsT = { ...(typeof doc.settingsT === 'number' ? { '*': doc.settingsT } : doc.settingsT), language: now }
  return { ...doc, settings: { ...doc.settings, language: shown }, settingsT, lang: shown }
}

/** Stable text for comparing documents without caring about key order. */
export function docKey(d: SyncDoc) {
  const marks = Object.keys(d.marks).sort().map(k => {
    const m = upgrade(d.marks[k])
    const ns = Object.keys(m.ns ?? {}).sort().map(id => { const x = m.ns![id]; return [id, x.n ?? null, x.t, x.c, x.v?.join() ?? ''] })
    return [k, m.c ?? '', m.b ?? 0, m.t, ns, m.r ? JSON.stringify(m.r) : '']
  })
  const settings = Object.keys(d.settings ?? {}).sort().map(k => [k, d.settings[k], changedAt(d.settingsT, k)])
  const days = Object.keys(d.days ?? {}).sort().map(k => [k, d.days![k]])
  const p = parseSynced(d.place)
  const key = JSON.stringify(p ? [marks, settings, days, [p.book, p.chapter, p.verse, p.version ?? '', p.t, p.dev, p.on, p.s ? [p.s.q, p.s.base, p.s.picked?.join() ?? '', p.s.at] : '']] : [marks, settings, days])
  // Added later: a document with no chapters read keeps the key it had.
  const read = readKey(d.read)
  return read ? key + '|' + read : key
}

// ---------------------------------------------------------------------------
// Local account state

const KEY = 'plain-bible:account'
export interface Account { token: string; rev: number; lastSync?: number; synced?: string }
export function loadAccount(): Account | null {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null') } catch { return null }
}
export function saveAccount(a: Account | null) {
  try { a ? localStorage.setItem(KEY, JSON.stringify(a)) : localStorage.removeItem(KEY) } catch { /* ignore */ }
}

/** Something sync (or the sync service) couldn't do, in your language. The
 *  service answers in English; those sentences are translated here too. */
export class SyncError extends Error {
  /** The passkey itself didn't work (canceled, or the phone couldn't make or
   *  find one), not the server: the app then shows how to fix it. */
  passkey = false
  constructor(message: string, public status = 0, public body?: any) { super(message === 'Cancelled' ? message : t(message)) }
}
/** iOS and Android give the page only "canceled" when no passkey can be made
 *  or found (passwords app off or removed, no screen lock…), so every failed
 *  passkey sheet counts the same. */
const passkeyFailed = (e: unknown) => {
  const err = new SyncError(cancelled(e) ? 'Cancelled' : (e as Error).message)
  err.passkey = true
  return err
}
export const isPasskeyFail = (e: unknown) => e instanceof SyncError && e.passkey

const TIMEOUT_MS = 15000
/** Your highlights and notes can be a big document: on weak Wi-Fi far from
 *  the router it can take longer than 15 s to come down. */
const DATA_TIMEOUT_MS = 60000
const offline = () => navigator.onLine === false
const unreachable = () => new SyncError(offline()
  ? t("You're offline. Connect to the internet to sign in or sync.")
  : t("Couldn't reach the sync server. Your highlights and settings are safe on this device. Try again in a minute."))

export async function api<T>(path: string, init: { method?: string; token?: string; body?: unknown; timeout?: number } = {}): Promise<T> {
  const headers: Record<string, string> = {}
  if (init.token) headers.Authorization = `Bearer ${init.token}`
  if (init.body !== undefined) headers['Content-Type'] = 'application/json'
  const req = () => fetch(SYNC_URL + path, {
    method: init.method ?? 'GET', headers, body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    // A stalled request would otherwise leave "Waiting for passkey…" up for minutes.
    signal: AbortSignal.timeout?.(init.timeout ?? TIMEOUT_MS),
  })
  let res: Response
  try {
    res = await req()
  } catch {
    // Mobile connections often drop the first request after waking up; one
    // quick retry hides that. Not for /verify: its challenge is single use.
    if (offline() || path.endsWith('/verify')) throw unreachable()
    await new Promise(r => setTimeout(r, 800))
    try { res = await req() } catch { throw unreachable() }
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new SyncError(body.error || t('Sync service error ({status})', { status: res.status }), res.status, body)
  return body as T
}

const cancelled = (e: unknown) => e instanceof Error && (e.name === 'NotAllowedError' || e.name === 'AbortError')

// The same tap that signs in also asks the passkey for its PRF secret, the
// one that unlocks the account key (see prayerSync). Then circles and
// prayers open with no second passkey sheet. The secret stays on this
// device: it is taken out before the answer goes to the server.
const withPrf = (options: any) => ({ ...options, extensions: { ...options.extensions, prf: { eval: { first: PRF_SALT } } } })
type Answer = { rawId: string; clientExtensionResults: { prf?: { results?: { first?: BufferSource } } } }
function takeSecret(response: Answer) {
  const first = response.clientExtensionResults?.prf?.results?.first
  delete response.clientExtensionResults?.prf
  if (!first) return null
  const secret = new Uint8Array(first instanceof ArrayBuffer ? first : (first as ArrayBufferView).buffer).slice()
  return { credId: response.rawId, secret }
}
async function keepFromPasskey(token: string, s: ReturnType<typeof takeSecret>) {
  await import('./prayerSync').then(m => m.passkeySignedIn(token, s)).catch(() => {})
}

/** Create an account, or with a token add a passkey to that account. */
export async function register(token?: string): Promise<string | undefined> {
  const { challengeId, options } = await api<{ challengeId: string; options: any }>('/auth/register/options', { method: 'POST', token, body: {} })
  let response
  try { response = await startRegistration({ optionsJSON: withPrf(options) }) } catch (e) {
    throw passkeyFailed(e)
  }
  // Only some passkeys give the secret as they're made (iCloud Keychain does).
  const secret = takeSecret(response as Answer)
  const r = await api<{ token?: string }>('/auth/register/verify', { method: 'POST', token, body: { challengeId, response } })
  if (r.token) await claim(r.token)
  setNoPasskey(false); setByEmail(false)
  const t = r.token ?? token
  if (t) await keepFromPasskey(t, secret)
  return r.token
}

// Sign-in options are fetched ahead of the tap. Safari only shows the passkey
// sheet if it opens soon after the tap, and a slow network in between makes it
// fail quietly, leaving the button stuck on "Waiting for passkey…".
type Options = { challengeId: string; options: any }
let prepared: { at: number; p: Promise<Options> } | null = null
const loginOptions = () => api<Options>('/auth/login/options', { method: 'POST', body: {} })
export function prepareSignIn() {
  if (prepared && Date.now() - prepared.at < 4 * 60_000) return
  const p = loginOptions()
  prepared = { at: Date.now(), p }
  p.catch(() => { if (prepared?.p === p) prepared = null })
}

export async function signIn(): Promise<string> {
  const ready = prepared && Date.now() - prepared.at < 4 * 60_000 ? prepared.p.catch(loginOptions) : loginOptions()
  prepared = null
  const { challengeId, options } = await ready
  let response
  try { response = await startAuthentication({ optionsJSON: withPrf(options) }) } catch (e) {
    throw passkeyFailed(e)
  }
  const secret = takeSecret(response as Answer)
  const { token } = await api<{ token: string }>('/auth/login/verify', { method: 'POST', body: { challengeId, response } })
  await claim(token)
  setNoPasskey(false); setByEmail(false)
  await keepFromPasskey(token, secret)
  return token
}

// Which account this device's things belong to. A sign-in to another one
// first clears what the last one left (see lib/signout), so nothing of one
// account ends up in another: not its keys, not its circles, not its
// highlights. Accounts are told apart by when they were made.
const OWNER = 'plain-bible:owner'
let switched = false
const owner = () => { try { return localStorage.getItem(OWNER) } catch { return null } }
const setOwner = (who: string) => { try { localStorage.setItem(OWNER, who) } catch { /* ignore */ } }
export async function claim(token: string) {
  const prev = owner()
  // Asked twice. Not knowing which account this is, a device that holds
  // another one's things stops here (the sign-in can simply be tried again)
  // rather than let them slip into this account.
  const info = await accountInfo(token).catch(() => accountInfo(token)).catch(e => { if (prev) throw e; return null })
  if (!info?.created) return
  const who = String(info.created)
  if (prev && prev !== who) {
    await import('./signout').then(m => m.forgetAccount({ personal: true }))
    switched = true
  }
  setOwner(who)
}
/** A sign-in that cleared another account's things: the app starts afresh. */
export const takeSwitched = () => { const s = switched; switched = false; return s }
/** Devices signed in before owners were kept: this one is the owner. */
export async function noteOwner(token: string) {
  if (owner()) return
  const info = await accountInfo(token).catch(() => null)
  if (info?.created && !owner()) setOwner(String(info.created))
}

export async function signOut(token: string) {
  // A device signing out stops hearing about its circles (see lib/push).
  try {
    if (localStorage.getItem('plain-bible:push-circles') && navigator.serviceWorker?.controller) {
      const sub = await (await navigator.serviceWorker.ready).pushManager?.getSubscription()
      if (sub) await api('/push', { method: 'DELETE', token, body: { endpoint: sub.endpoint } }).then(() => sub.unsubscribe())
    }
    // The iPhone app: its Apple push address.
    const native = localStorage.getItem('plain-bible:push-circles') && await (await import('./nativeNotify')).askNative<{ apns?: string } | 'denied' | null>({ op: 'register', ask: false })
    if (native && native !== 'denied' && native.apns) await api('/push', { method: 'DELETE', token, body: { endpoint: 'apns:' + native.apns } })
    localStorage.removeItem('plain-bible:push-circles')
  } catch { /* ignore */ }
  return api('/auth/logout', { method: 'POST', token }).catch(() => {})
}
/** Signs every other device out of the account, and stops their circle
 *  notifications; this one stays signed in, its notifications on. */
export async function signOutOthers(token: string) {
  const keep = await import('./push').then(m => m.pushAddress(), () => undefined)
  return api<{ ok: boolean; count: number }>('/auth/logout/others', { method: 'POST', token, body: { keep: keep ?? '' } })
}
export const deleteAccount = (token: string) => api('/account', { method: 'DELETE', token })
/** A passkey on the account. `current` marks the one this device signed in
 *  with; `site` is the address it belongs to, once known. */
export interface PasskeyInfo { id: string; name: string | null; created: number; lastUsed: number | null; site: string | null; current: boolean }
export const accountInfo = (token: string) => api<{ created: number; passkeys: number; list?: PasskeyInfo[]; updated: number | null; email: string | null; nostr?: boolean; nostrKeys?: NostrKeyInfo[] }>('/account', { token })
export type NostrKeyInfo = { id: string; created: number; lastUsed: number | null }
export const removeNostrKey = (token: string, pubkey: string) => api('/auth/nostr', { method: 'DELETE', token, body: { pubkey } })
export const renamePasskey = (token: string, id: string, name: string) => api<{ name: string | null }>('/auth/passkey', { method: 'PUT', token, body: { id, name } })
export const removePasskey = (token: string, id: string) => api('/auth/passkey', { method: 'DELETE', token, body: { id } })

/** Whether this browser can likely make or find a passkey at all. Some
 *  can't, yet still say they can: a Mac browser that Apple hasn't let use
 *  the passwords app (Zen, other small browsers) never opens the passkey
 *  window and just waits. Asked once, quickly; unsure counts as yes, so
 *  Safari and Chrome keep the passkey first, as before. */
/** The per-PR test address (pr-N.…pages.dev), with its own test sync. Not
 *  a test build served from a myquietbible.com address, which uses the real
 *  sync and real passkeys. */
export const onTestAddress = () => import.meta.env.VITE_TEST_SITE === '1' && location.hostname.endsWith('.pages.dev')
let likely: Promise<boolean> | null = null
/** What this browser said about passkeys, once asked (see passkeysLikely):
 *  false = none here at all, so unlocking circles needn't wait for one. */
export let passkeysHere: boolean | undefined
export function passkeysLikely(): Promise<boolean> {
  if (typeof PublicKeyCredential === 'undefined') return Promise.resolve(false)
  // The test site (pr-N.…pages.dev) is another address with its own test
  // accounts: passkeys made on myquietbible.com never show there, so its
  // sign-in starts with the email code.
  likely ??= (async () => {
    const PKC = PublicKeyCredential as any
    const ask = async () => {
      // Newer browsers say what they have: no passkeys here and none from a
      // phone nearby (QR code) leaves only USB security keys.
      const caps = await PKC.getClientCapabilities?.().catch(() => null)
      if (caps && caps.passkeyPlatformAuthenticator === false && caps.hybridTransport === false) return false
      if (caps && (caps.passkeyPlatformAuthenticator || caps.hybridTransport)) return true
      return PKC.isUserVerifyingPlatformAuthenticatorAvailable ? !!(await PKC.isUserVerifyingPlatformAuthenticatorAvailable()) : true
    }
    let yes = true
    try { yes = await Promise.race([ask(), new Promise<boolean>(r => setTimeout(() => r(true), 1500))]) } catch { /* unsure: yes */ }
    passkeysHere = yes
    return yes
  })()
  return onTestAddress() ? likely.then(() => false) : likely
}

/** Stop waiting for a passkey: a password manager's window that closed
 *  without an answer would otherwise leave it waiting for minutes. */
export const stopPasskey = () => WebAuthnAbortService.cancelCeremony()
/** Ask for a passkey only to learn which one this device uses. */
export async function checkPasskey(token: string) {
  const { challengeId, options } = await loginOptions()
  let response
  try { response = await startAuthentication({ optionsJSON: options }) } catch (e) {
    throw passkeyFailed(e)
  }
  return api<{ id: string }>('/auth/passkey/check', { method: 'POST', token, body: { challengeId, response } })
}

// Email sign-in, where the server has it turned on. Remembered, so the form
// is there at once next time, offline included.
const EMAIL_KEY = 'plain-bible:email-signin'
// On unless the server last said it's off: email sign-in is the usual case,
// and starting from "off" showed the older passkey-only Account page for a
// moment, then swapped in the real one once the server answered.
export function emailSignInOn() {
  try { return localStorage.getItem(EMAIL_KEY) !== '0' } catch { return true }
}
export async function checkEmailSignIn(): Promise<boolean> {
  const on = !!(await api<{ email?: boolean }>('/')).email
  try { localStorage.setItem(EMAIL_KEY, on ? '1' : '0') } catch { /* ignore */ }
  return on
}
/** An email code on its way, kept for its 15 minutes: on iPhone, going to
 *  Mail for the code can reload the page (the Home Screen app always does,
 *  Safari when it's short of memory), and the code box must still be there
 *  when you come back. Only the address and when; never the code. */
const PENDING = 'plain-bible:email-pending'
/** `place`: where to open again after a reload: Settings → Account, or
 *  Circles; an invite (#/join/…) keeps its own address. */
export interface PendingEmail { email: string; at: number; adding?: boolean; place: 'settings' | 'circles' | 'page' }
export function pendingEmail(adding = false): PendingEmail | null {
  try {
    const p = JSON.parse(localStorage.getItem(PENDING) || 'null') as PendingEmail | null
    if (!p || Date.now() - p.at > 15 * 60_000) return null
    return !!p.adding === adding ? p : null
  } catch { return null }
}
export function setPendingEmail(p: PendingEmail | null) {
  try { p ? localStorage.setItem(PENDING, JSON.stringify(p)) : localStorage.removeItem(PENDING) } catch { /* ignore */ }
}

/** Email a 6-digit code. With a token, it adds the address to that account. */
export const sendEmailCode = (email: string, token?: string) =>
  api('/auth/email/start', { method: 'POST', token, body: { email, lang: currentLang() } })
/** A token to sign in with, or with a token, the address added. `ask`: an
 *  address with no account yet makes none, `fresh` says so, and the same
 *  code then makes it once the person says yes (ask false). */
export async function verifyEmailCode(email: string, code: string, token?: string, ask = false) {
  const r = await api<{ token?: string; added?: boolean; email?: string; passkeys?: number; fresh?: boolean }>('/auth/email/verify', { method: 'POST', token, body: { email, code, ...(ask ? { ask } : {}) } })
  if (r.token) { await claim(r.token); setNoPasskey(!r.passkeys); setByEmail(true) }
  return r
}

// This device signed in with an email code. Its circles and prayers then
// unlock by approval from another device (or the typed key), not by first
// waiting on a passkey: email is often chosen because passkeys don't work
// here. The passkey stays one tap away on that card.
const BY_EMAIL = 'plain-bible:signed-in-by-email'
export const signedInByEmail = () => { try { return localStorage.getItem(BY_EMAIL) === '1' } catch { return false } }
const setByEmail = (on: boolean) => { try { on ? localStorage.setItem(BY_EMAIL, '1') : localStorage.removeItem(BY_EMAIL) } catch { /* ignore */ } }

// Whether the account has no passkey (one signed in by email), so unlocking
// prayers and circles doesn't ask for a passkey that isn't there.
const NO_PASSKEY = 'plain-bible:no-passkey'
export const noPasskey = () => { try { return localStorage.getItem(NO_PASSKEY) === '1' } catch { return false } }
export const setNoPasskey = (none: boolean) => { try { none ? localStorage.setItem(NO_PASSKEY, '1') : localStorage.removeItem(NO_PASSKEY) } catch { /* ignore */ } }
export const removeEmail = (token: string) => api('/auth/email', { method: 'DELETE', token })

interface Remote { rev: number; updated: number | null; body: SyncDoc | null }

/** Pull, merge with local, push if anything changed. Returns the merged
 *  document and the new account state. */
export async function syncNow(account: Account, local: SyncDoc): Promise<{ doc: SyncDoc; account: Account }> {
  // Signed in here, never synced yet: this device is joining the account.
  const joining = !account.rev && !account.synced
  let remote = await api<Remote>('/data', { token: account.token, timeout: DATA_TIMEOUT_MS })
  for (let attempt = 0; attempt < 4; attempt++) {
    let doc = mergeDocs(local, remote.body, joining)
    if (joining) doc = joinLanguage(doc, local, remote.body)
    const key = docKey(doc)
    if (remote.body && key === docKey(remote.body)) {
      return { doc, account: { ...account, rev: remote.rev, lastSync: Date.now(), synced: key } }
    }
    try {
      const r = await api<{ rev: number }>('/data', { method: 'PUT', token: account.token, body: { rev: remote.rev, body: doc }, timeout: DATA_TIMEOUT_MS })
      return { doc, account: { ...account, rev: r.rev, lastSync: Date.now(), synced: key } }
    } catch (e) {
      if (e instanceof SyncError && e.status === 409) { remote = e.body as Remote; local = doc; continue }
      throw e
    }
  }
  throw new SyncError('Sync kept conflicting; try again in a moment.')
}
