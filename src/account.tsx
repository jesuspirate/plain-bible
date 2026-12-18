// Settings → Account: optional sign-in, by email code or passkey, that keeps
// highlights, bookmarks and settings the same on every device.
import { noteRestart } from './lib/restarts'
import { useEffect, useRef, useState } from 'preact/hooks'
import { holdUpdate } from './lib/update'
import { Marks, saveMarks } from './lib/marks'
import {
  Account, accountInfo, changedAt, checkPasskey, stopPasskey, passkeysLikely, PasskeyInfo, NostrKeyInfo, removePasskey, removeNostrKey, renamePasskey, checkEmailSignIn, deleteAccount, docKey, emailSignInOn, loadAccount, mergeDocs, register,
  noteOwner, removeEmail, saveAccount, prepareSignIn, sendEmailCode, signIn, signOut, signOutOthers, SYNC_URL, SyncDoc, SyncError, syncNow, takeSwitched,
  verifyEmailCode, isPasskeyFail, pendingEmail, setPendingEmail,
} from './lib/sync'
import { go, Settings, useApp } from './state'
import { addDays, DAYS_EVENT, loadDays } from './lib/streaks'
import { addRead, loadRead, READ_EVENT } from './lib/readChapters'
import { latestPlace, ownPlace, PLACE_EVENT, takePlace } from './lib/place'
import { DeviceLink, PasteMove } from './move'
import { EnterDeviceCode } from './devicecode'
import { showTapHints } from './taphint'
import { PasskeyHelp, PasskeyWait, TestSiteNote } from './passkeyhelp'
import { KeyBackup } from './approve'
import { DownloadEverything } from './exporter'
import { inFedi, nostrPubkey, nostrSignIn } from './lib/nostr'
import { CheckIcon, KeyIcon, MailIcon, RefreshIcon, SignOutIcon, TrashIcon } from './icons'
import { locale, pickLang, t, tj, tn } from './i18n'
import { useLeave } from './motion'

export interface SyncApi {
  enabled: boolean
  account: Account | null
  busy: boolean
  error: string
  run: () => void
  signedIn: (token: string) => void
  signedOut: () => void
  /** Send everything to the account now; throws if it couldn't. */
  flush: () => Promise<void>
}

const T_KEY = 'plain-bible:settings-t'
/** Per-setting change times. An older single number applies to every setting. */
export function loadSettingsT(): Record<string, number> {
  try {
    const v = JSON.parse(localStorage.getItem(T_KEY) || '{}')
    return typeof v === 'number' ? { '*': v } : v
  } catch { return {} }
}
export function saveSettingsT(t: Record<string, number>) {
  try { localStorage.setItem(T_KEY, JSON.stringify(t)) } catch { /* ignore */ }
}
/** Record that these settings changed now. */
export function touchSettings(keys: string[]) {
  if (keys.length) saveSettingsT({ ...loadSettingsT(), ...Object.fromEntries(keys.map(k => [k, Date.now()])) })
}

/** The page open in Bible `from` (read/KJV/John/3?v=16) opens in `to`. A
 *  page open in another Bible (a link, a search result) stays as it is. */
export function toYourBible(from: string, to: string) {
  const h = location.hash.replace(/^#\/?/, '')
  const m = /^read\/([^/?]+)(.*)$/.exec(h)
  if (m && decodeURIComponent(m[1]) === from) go('read/' + encodeURIComponent(to) + m[2], true)
}

/** How long to wait before each try again after a sync that failed. */
const RETRY_WAITS = [5_000, 15_000, 45_000, 120_000, 300_000]

/** The sync engine: syncs on start, when the app comes back to the
 *  foreground, and a moment after any change. */
export function useSync(marks: Marks, setMarksState: (fn: (m: Marks) => Marks) => void,
  settings: Settings | undefined, setSettings: (fn: (s: Settings | undefined) => Settings | undefined) => void,
  validVersion: (id: string) => boolean): SyncApi {
  const [account, setAccountState] = useState<Account | null>(loadAccount)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const latest = useRef({ marks, settings })
  latest.current = { marks, settings }
  const running = useRef(false), again = useRef(false)
  const retries = useRef(0), retryTimer = useRef(0)
  const setAccount = (a: Account | null) => { saveAccount(a); setAccountState(a) }
  const localDoc = (): SyncDoc | null => latest.current.settings
    ? { v: 1, marks: latest.current.marks, settings: latest.current.settings as unknown as Record<string, unknown>, settingsT: loadSettingsT(), days: loadDays(), ...(Object.keys(loadRead()).length ? { read: loadRead() } : {}), ...(latestPlace() ? { place: latestPlace() } : {}), lang: pickLang(latest.current.settings.language) }
    : null

  // What this device last sent: if, after a sync, what's here still doesn't
  // match the account (something one side keeps and the other drops), it
  // isn't sent again and again, only once it changes here. Without this, one
  // such difference had every open device ask the server every two seconds.
  const tried = useRef('')
  /** Signed in, with something here the account hasn't got yet. */
  const unsent = () => {
    const a = loadAccount(), local = localDoc()
    if (!a || !local) return false
    const key = docKey(local)
    return key !== a.synced && key !== tried.current
  }
  const run = async () => {
    const acct = loadAccount(), local = localDoc()
    if (!SYNC_URL || !acct || !local) return
    if (running.current) { again.current = true; return }
    running.current = true; setBusy(true); holdUpdate('sync', true)
    tried.current = docKey(local)
    const joining = !acct.rev && !acct.synced
    try {
      const { doc, account: next } = await syncNow(acct, local)
      // Merge again with the current state, in case something changed while syncing.
      setMarksState(cur => { const m = mergeDocs({ ...doc, marks: cur }, doc).marks; saveMarks(m); return m })
      addDays(doc.days)
      addRead(doc.read)
      takePlace(doc.place)
      // A setting changed here while the sync was on its way (say, the theme
      // tapped) is newer than what came back: keep it, and send it next time.
      const nowT = loadSettingsT(), startT = local.settingsT
      const changedHere = Object.keys(nowT).filter(k => changedAt(nowT, k) > changedAt(startT, k))
      const remote = { ...doc.settings } as Partial<Settings> & Record<string, unknown>
      for (const k of changedHere) delete remote[k]
      // Retired; a device not yet updated may still send it.
      delete remote.favorite
      const ok = (id: unknown) => typeof id === 'string' && validVersion(id)
      if (JSON.stringify(doc.settings) !== JSON.stringify(local.settings)) {
        setSettings(s => s && ({
          ...s, ...remote,
          version: ok(remote.version) ? remote.version! : s.version,
        }))
      }
      // Signed in on a new device: the page open in the Bible it started
      // with turns to your Bible, at the same place.
      const mine = local.settings.version as string
      if (joining && ok(remote.version) && remote.version !== mine) toYourBible(mine, remote.version as string)
      saveSettingsT({ ...doc.settingsT as Record<string, number>, ...Object.fromEntries(changedHere.map(k => [k, nowT[k]])) })
      setAccount(next); setError('')
      retries.current = 0
      // Prayers sync too where turned on; that code loads only then.
      try { if (localStorage.getItem('plain-bible:prayer-sync')) import('./lib/prayerSync').then(m => m.syncPrayers()).catch(() => {}) } catch { /* ignore */ }
    } catch (e) {
      if (e instanceof SyncError && e.status === 401) { setAccount(null); setError(t('You were signed out. Sign in again to keep syncing.')) }
      else {
        setError((e as Error).message)
        // A weak connection (far from the router, say) drops a sync now and
        // then: try again by itself a few times, waiting longer each time,
        // so a new device still gets your things without anything tapped.
        const wait = RETRY_WAITS[retries.current++]
        if (wait) { clearTimeout(retryTimer.current); retryTimer.current = window.setTimeout(auto, wait) }
      }
      tried.current = '' // not sent: the next change, or coming back, tries again
    } finally {
      running.current = false; setBusy(false); holdUpdate('sync', false)
      if (again.current) { again.current = false; run() }
    }
  }

  // Everything works offline; changes made then are sent once back online.
  const auto = () => { if (navigator.onLine !== false) run() }
  // On start (once settings exist), whenever the app returns to the
  // foreground, and when the connection comes back.
  useEffect(() => { if (settings) auto() }, [!!settings])
  useEffect(() => {
    // Coming back: sync. Leaving: send where you read, if it moved, so the
    // next device you pick up can offer to continue there.
    const on = () => { if (document.visibilityState === 'visible' || unsent()) auto() }
    document.addEventListener('visibilitychange', on)
    addEventListener('online', auto)
    return () => { document.removeEventListener('visibilitychange', on); removeEventListener('online', auto) }
  }, [])
  // Shortly after local changes.
  useEffect(() => {
    if (!account || !unsent()) return
    const timer = setTimeout(() => { if (unsent()) auto() }, 2000)
    return () => clearTimeout(timer)
  }, [marks, settings, account?.token])
  // And shortly after a day is read or prayed.
  useEffect(() => {
    let timer = 0
    const on = () => {
      clearTimeout(timer)
      timer = window.setTimeout(() => { if (unsent()) auto() }, 2000)
    }
    addEventListener(DAYS_EVENT, on); addEventListener(READ_EVENT, on)
    return () => { clearTimeout(timer); removeEventListener(DAYS_EVENT, on); removeEventListener(READ_EVENT, on) }
  }, [])

  // And when the place you read moves: soon after a new chapter, and once a
  // minute at most while you scroll down one. Never on every verse.
  useEffect(() => {
    let timer = 0, chapter = ''
    const on = () => {
      const p = ownPlace(), now = p ? p.book + p.chapter : ''
      const turned = now !== chapter
      chapter = now
      if (timer && !turned) return
      clearTimeout(timer)
      timer = window.setTimeout(() => { timer = 0; if (unsent()) auto() }, turned ? 8000 : 60_000)
    }
    addEventListener(PLACE_EVENT, on)
    return () => { clearTimeout(timer); removeEventListener(PLACE_EVENT, on) }
  }, [])

  useEffect(() => { if (account) noteOwner(account.token) }, [account?.token])

  return {
    enabled: !!SYNC_URL, account, busy, error, run: () => { run() },
    signedIn: token => {
      setAccount({ token, rev: 0 }); setError(''); retries.current = 0
      // Another account's things were just cleared from here: start afresh,
      // so none of them is still on screen to sync into this one.
      if (takeSwitched()) { noteRestart('signed in to another account'); location.reload() }
      else setTimeout(run, 0)
    },
    signedOut: () => setAccount(null),
    flush: async () => {
      const acct = loadAccount(), local = localDoc()
      if (!acct || !local) return
      if (navigator.onLine === false) throw new SyncError("You're offline. Connect to the internet to sign in or sync.")
      await syncNow(acct, local)
      if (localStorage.getItem('plain-bible:prayer-sync')) await (await import('./lib/prayerSync')).syncPrayers()
    },
  }
}

const LEFT = 'plain-bible:left'
/** What the server said before signing out or deleting the account. */
type Safety = { offline: true } | { error: string } | { here: number; notSent: number; notHere: number; syncing: boolean }
type Checked = Extract<Safety, { syncing: boolean }>
const checked = (s: Safety | null): s is Checked => !!s && 'syncing' in s
/** Nothing would be lost by signing out: everything reached the account, and
 *  prayers that don't sync here stay here. */
const outOk = (s: Safety | null): s is Checked => checked(s) && !(s.syncing && s.notSent > 0)
/** Nothing in the account that isn't here too, unless you said to go without it. */
const deleteOk = (s: Safety | null, without: boolean): s is Checked => checked(s) && (s.notHere === 0 || without)
const prayerSyncing = () => { try { return !!localStorage.getItem('plain-bible:prayer-sync') } catch { return false } }

/** A copy of everything to keep, whatever the account does. */
function KeepACopy() {
  return (
    <div class="keep-copy">
      <p class="muted small">{t('Want your own copy too? One .zip with your highlights, notes, bookmarks and prayers, to keep anywhere.')}</p>
      <DownloadEverything />
    </div>
  )
}

/** Why signing out or deleting has to wait, or that it's being checked. */
function SafetyNote({ safety }: { safety: Safety | null }) {
  if (!safety) return <p class="muted">{t('Syncing first and making sure nothing is lost…')}</p>
  if ('offline' in safety) return <p>{t('You’re offline. Connect to the internet so your latest highlights, notes and prayers can reach your account first.')}</p>
  if ('error' in safety) return <p>{t('Your latest changes couldn’t reach your account: {error}. Try again in a moment.', { error: safety.error.replace(/\.$/, '') })}</p>
  return null
}

/** A button that acts only once pressed and held until it fills, so a slip
 *  of the finger (or the mouse) can't set it off. Enter or Space held works
 *  too. */
function HoldToConfirm({ label, busy, onDone, ms = 2500 }: { label: string; busy: string; onDone: () => void; ms?: number }) {
  const [held, setHeld] = useState(false)
  const timer = useRef(0)
  const start = () => {
    if (busy || timer.current) return
    setHeld(true)
    timer.current = window.setTimeout(() => { timer.current = 0; setHeld(false); onDone() }, ms)
  }
  const stop = () => { clearTimeout(timer.current); timer.current = 0; setHeld(false) }
  useEffect(() => stop, [])
  return (
    <button class={'hold-confirm' + (held ? ' held' : '')} style={{ '--hold-ms': `${ms}ms` }} disabled={!!busy}
      onPointerDown={e => { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); start() }}
      onPointerUp={stop} onPointerCancel={stop} onPointerLeave={stop} onContextMenu={e => e.preventDefault()}
      onKeyDown={e => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); start() } }}
      onKeyUp={e => { if (e.key === 'Enter' || e.key === ' ') stop() }}>
      <span class="hold-fill" aria-hidden="true" />
      <span class="hold-label">{busy || label}</span>
    </button>
  )
}

/** Just signed out, or deleted the account: said once, after the app starts afresh. */
export function LeftNote() {
  const leave = useLeave()
  const [note, setNote] = useState(() => { try { const n = sessionStorage.getItem(LEFT); sessionStorage.removeItem(LEFT); return n } catch { return null } })
  useEffect(() => { if (note) { const id = setTimeout(() => setNote(null), 6000); return () => clearTimeout(id) } }, [note])
  if (!note) return null
  return (
    <div ref={leave} class="move-welcome" role="status" onClick={() => setNote(null)}>
      <p>{note === 'deleted'
        ? <><strong>{t('Account deleted.')}</strong> {t('Your highlights, notes and prayers stay on this device.')}</>
        : <><strong>{t('Signed out.')}</strong> {t('Nothing of your account is left on this device.')}</>}</p>
    </div>
  )
}

/** Sign in with a 6-digit code sent by email, or with `token`, add an email
 *  to that account. A code rather than a link: on iPhone a link would open
 *  Safari, not the Home Screen app, and the two keep separate storage. */
export function EmailCode({ token, onToken, onAdded }: { token?: string; onToken?: (t: string) => void; onAdded?: (hint: string) => void }) {
  // A code already on its way (the page reloaded while you were in Mail):
  // straight back to the code box.
  const [pending] = useState(() => pendingEmail(!!token))
  const [email, setEmail] = useState(pending?.email ?? '')
  const [sent, setSent] = useState(!!pending)
  const box = useRef<HTMLDivElement>(null)
  const [code, setCode] = useState('')
  const [working, setWorking] = useState('')
  const [msg, setMsg] = useState('')
  const act = (label: string, fn: () => Promise<void>) => async () => {
    if (working) return
    setWorking(label); setMsg('')
    try { await fn() } catch (e) { setMsg((e as Error).message) } finally { setWorking('') }
  }
  const send = act('send', async () => {
    await sendEmailCode(email.trim(), token); setSent(true); setCode('')
    // Opened again where it was after a reload (see app.tsx); an invite's
    // address brings it back by itself.
    const place = box.current?.closest('.settings-sheet') ? 'settings' : /^#\/?(circles|join)/.test(location.hash) ? 'page' : 'circles'
    setPendingEmail({ email: email.trim(), at: Date.now(), adding: !!token, place })
  })
  // No account with this address yet: ask before making one. A second,
  // empty account made by a mistyped or other address is how a member ended
  // up in his circle twice (12-18).
  const [fresh, setFresh] = useState<{ code: string; hint: string }>()
  const check = (c: string, make = false) => act('check', async () => {
    const r = await verifyEmailCode(email.trim(), c, token, !token && !make)
    if (r.fresh) { setFresh({ code: c, hint: r.email ?? email.trim() }); return }
    setFresh(undefined)
    setPendingEmail(null)
    if (r.token) onToken?.(r.token)
    else if (r.added) onAdded?.(r.email ?? '')
  })()
  const submit = (fn: () => void) => (e: Event) => { e.preventDefault(); fn() }

  if (!sent) return (
    <div class="email-code" ref={box}>
      <form class="row wrap" onSubmit={submit(send)}>
        <input class="move-input" type="email" inputMode="email" autoComplete="email" placeholder={t('Your email')} value={email}
          onInput={e => setEmail((e.target as HTMLInputElement).value)} />
        <button class="primary" disabled={!!working || !/\S@\S+\.\S/.test(email)}>{working ? t('Sending…') : t('Email me a code')}</button>
      </form>
      {msg && <p class="note">{msg}</p>}
    </div>
  )
  const digits = code.replace(/\D/g, '')
  if (fresh) return (
    <div class="email-code confirm-card" role="alertdialog" aria-labelledby="fresh-title">
      <p id="fresh-title" class="confirm-title"><strong>{t('No account with {email} yet.', { email: email.trim() })}</strong></p>
      <p class="muted small">{t('Already have one? Use the email you made it with.')}</p>
      <div class="confirm-buttons">
        <button class="primary" disabled={!!working} onClick={() => check(fresh.code, true)}>{working === 'check' ? t('Checking…') : t('Make a new account')}</button>
        <button disabled={!!working} onClick={() => { setFresh(undefined); setSent(false); setCode(''); setMsg(''); setPendingEmail(null) }}>{t('Use another email')}</button>
      </div>
      {msg && <p class="note">{msg}</p>}
    </div>
  )
  return (
    <div class="email-code">
      <p class="muted small">{tj('We emailed a 6-digit code to {email}. It can take a minute; look in spam too.', { email: <strong>{email.trim()}</strong> })}</p>
      <form class="row wrap" onSubmit={submit(() => check(digits))}>
        <input class="move-input code" inputMode="numeric" autoComplete="one-time-code" placeholder={t('6-digit code')} maxLength={7} value={code}
          onInput={e => {
            const v = (e.target as HTMLInputElement).value
            setCode(v)
            // Filled in from the email (or typed): go straight on.
            if (v.replace(/\D/g, '').length === 6) check(v.replace(/\D/g, ''))
          }} />
        <button class="primary" disabled={!!working || digits.length !== 6}>{working === 'check' ? t('Checking…') : token ? t('Add email') : t('Sign in')}</button>
      </form>
      <div class="row wrap">
        <button class="link" disabled={!!working} onClick={send}>{working === 'send' ? t('Sending…') : t('Send a new code')}</button>
        <button class="link" disabled={!!working} onClick={() => { setSent(false); setMsg(''); setPendingEmail(null) }}>{t('Use another email')}</button>
      </div>
      {msg && <p class="note">{msg}</p>}
      {/* A new sending domain is sometimes held back or binned by mail services. */}
      <details class="account-more">
        <summary>{t('Code didn’t come?')}</summary>
        <p class="muted small">{t('Wait a minute, then look in Spam or Junk. If it’s there, mark it “Not spam” so the next one comes straight in.')}</p>
        {!token && <p class="muted small">{t('Still nothing? Use a passkey instead, or on a device that’s already signed in, open Settings → Account → Link another device.')}</p>}
      </details>
    </div>
  )
}

const stamp = (at: number) => {
  const d = new Date(at)
  return d.toLocaleString(locale(), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })
}

/** The account's passkeys, oldest first, with when each was made (the same
 *  date a password manager shows) and last used. The one this device signed
 *  in with says "This one". Edit names one, or removes it: never "This one",
 *  and only once it's known which one that is, so the wrong one can't go. */
function PasskeyList({ list, token, canRemove, busy, onChange }: {
  list: PasskeyInfo[]; token: string; canRemove: boolean; busy: boolean; onChange: (note: string) => void
}) {
  const [open, setOpen] = useState<{ id: string; step: 'edit' | 'remove' }>()
  const [name, setName] = useState('')
  const [working, setWorking] = useState('')
  const known = list.some(k => k.current)
  const run = (label: string, fn: () => Promise<string>) => async () => {
    setWorking(label); onChange('')
    try { onChange(await fn()) } catch (e) {
      const m = (e as Error).message
      onChange(m === 'Cancelled' ? '' : m)
    } finally { setWorking('') }
  }
  const check = run('check', async () => {
    const { id } = await checkPasskey(token)
    const n = list.findIndex(k => k.id === id) + 1
    return t('Passkey {n} is the one you just used. It now says “This one”.', { n })
  })
  const title = (k: PasskeyInfo, i: number) => k.name || t('Passkey {n}', { n: i + 1 })
  return <>
    {/* Stays after one use: with several passkeys, check each in turn. */}
    {working === 'check' ? (
      <div class="set-row set-static">
        <span class="set-icon" aria-hidden="true"><KeyIcon size={24} /></span>
        <span class="set-label passkey-label">{t('Waiting for passkey…')}</span>
        <button onClick={stopPasskey}>{t('Cancel')}</button>
      </div>
    ) : <button class="set-row" onClick={check} disabled={busy || !!working}>
      <span class="set-icon" aria-hidden="true"><KeyIcon size={24} /></span>
      <span class="set-label passkey-label">{t('Which passkey is mine?')}
        <span class="set-sub">{known ? t('Pick another one to see which it is. The one you pick says “This one”.')
          : t('Pick the one you use. It gets marked “This one”, then you can remove the others.')}</span></span>
    </button>}
    {list.map((k, i) => open?.id === k.id && open.step === 'remove' ? (
      <div key={k.id} class="set-row set-static passkey-ask" role="alertdialog" aria-labelledby={'ask-' + k.id}>
        <p id={'ask-' + k.id}><strong>{t('Remove {name}?', { name: title(k, i) })}</strong></p>
        <p>{t('It won’t sign in to your account anymore. Your password manager still keeps a copy: delete the one made {date} there too.', { date: stamp(k.created) })}</p>
        <div class="confirm-buttons">
          <button class="danger" disabled={!!working} onClick={run('remove', async () => {
            await removePasskey(token, k.id); setOpen(undefined)
            return t('Passkey removed. Now delete it in your password manager too.')
          })}>{working === 'remove' ? t('Removing…') : t('Remove')}</button>
          <button disabled={!!working} onClick={() => setOpen(undefined)}>{t('Cancel')}</button>
        </div>
      </div>
    ) : open?.id === k.id ? (
      <form key={k.id} class="set-row set-static passkey-ask" onSubmit={e => {
        e.preventDefault()
        run('name', async () => { await renamePasskey(token, k.id, name); setOpen(undefined); return t('Name saved.') })()
      }}>
        <label class="passkey-name">{t('Name of this passkey')}
          <input value={name} maxLength={40} autoFocus placeholder={t('For example: Bitwarden, iPhone Passwords')}
            onInput={e => setName((e.target as HTMLInputElement).value)} /></label>
        <p class="muted small">{t('Made {date}', { date: stamp(k.created) })}</p>
        <div class="confirm-buttons">
          <button type="submit" class="primary" disabled={!!working}>{working === 'name' ? t('Saving…') : t('Save name')}</button>
          {!k.current && known && canRemove && <button type="button" class="danger" disabled={!!working}
            onClick={() => setOpen({ id: k.id, step: 'remove' })}>{t('Remove this passkey')}</button>}
          <button type="button" disabled={!!working} onClick={() => setOpen(undefined)}>{t('Cancel')}</button>
        </div>
      </form>
    ) : (
      <div key={k.id} class="set-row set-static passkey-row">
        <span class="set-icon" aria-hidden="true"><KeyIcon size={24} /></span>
        <span class="set-label passkey-label">{title(k, i)}{k.current && <span class="passkey-this">{t('This one')}</span>}
          <span class="set-sub">{t('Made {date}', { date: stamp(k.created) })}</span>
          <span class="set-sub">{k.lastUsed ? t('Last used {date}', { date: stamp(k.lastUsed) }) : t('Never used to sign in')}{k.site && ` · ${k.site}`}</span>
          {k.current && <span class="set-sub">{t('You signed in with this one on this device')}</span>}
        </span>
        <button class="passkey-edit" disabled={busy || !!working} onClick={() => { onChange(''); setName(k.name ?? ''); setOpen({ id: k.id, step: 'edit' }) }}>{t('Edit')}</button>
      </div>
    ))}
  </>
}

/** The Fedi apps (one Nostr key each) that sign in to this account. The one
 *  on this device says "This one" and can't be removed from here; any other
 *  can, in two steps, unless it is the last way in. */
function NostrKeyList({ list, token, canRemove, busy, onChange }: {
  list: NostrKeyInfo[]; token: string; canRemove: boolean; busy: boolean; onChange: (note: string) => void
}) {
  const [asking, setAsking] = useState('')
  const [working, setWorking] = useState(false)
  const mine = nostrPubkey()
  const remove = (id: string) => async () => {
    setWorking(true); onChange('')
    try { await removeNostrKey(token, id); setAsking(''); onChange(t('Nostr key removed.')) }
    catch (e) { onChange((e as Error).message) }
    finally { setWorking(false) }
  }
  return <>{list.map(k => asking === k.id ? (
    <div key={k.id} class="set-row set-static passkey-ask" role="alertdialog" aria-labelledby={'ask-' + k.id}>
      <p id={'ask-' + k.id}><strong>{t('Remove this Nostr key?')}</strong></p>
      <p>{t('The Fedi app with this key won’t sign in to your account anymore.')}</p>
      <div class="confirm-buttons">
        <button class="danger" disabled={working} onClick={remove(k.id)}>{working ? t('Removing…') : t('Remove')}</button>
        <button class="primary" disabled={working} onClick={() => setAsking('')}>{t('Keep')}</button>
      </div>
    </div>
  ) : (
    <div key={k.id} class="set-row set-static passkey-row">
      <span class="set-icon" aria-hidden="true"><KeyIcon size={24} /></span>
      <span class="set-label passkey-label">{t('Nostr key (Fedi)')}{k.id === mine && <span class="passkey-this">{t('This one')}</span>}
        <span class="set-sub">{k.id.slice(0, 8)}… · {t('Made {date}', { date: stamp(k.created) })}</span>
        {k.lastUsed && <span class="set-sub">{t('Last used {date}', { date: stamp(k.lastUsed) })}</span>}
      </span>
      {k.id !== mine && canRemove && <button class="passkey-edit" disabled={busy || working} onClick={() => { onChange(''); setAsking(k.id) }}>{t('Remove')}</button>}
    </div>
  ))}</>
}

/** Settings → Account, all on one page: signed out, the ways in; signed in,
 *  who you are, sync, and the account's own buttons, as cards. */
const SIGNIN_HINT = 'plain-bible:signin-hint'

export function AccountSection() {
  const { sync } = useApp()
  const [msg, setMsg] = useState('')
  const [working, setWorking] = useState('')
  const [info, setInfo] = useState<{ passkeys: number; list?: PasskeyInfo[]; created: number; email: string | null; nostr?: boolean; nostrKeys?: NostrKeyInfo[] }>()
  const [email, setEmailOn] = useState(emailSignInOn)
  const [addEmail, setAddEmail] = useState(() => !!pendingEmail(true))
  // A passkey sheet that failed: which button, for Try again (see PasskeyHelp).
  const [failed, setFailed] = useState<'' | 'create' | 'login'>('')
  // A browser that can't make passkeys lists email first (see passkeysLikely).
  const [likely, setLikely] = useState(true)
  useEffect(() => { passkeysLikely().then(setLikely) }, [])
  // Email picked while the passkey was still awaited: its "canceled" is ours.
  const gaveUp = useRef(false)
  const acct = sync.account
  useEffect(() => { if (acct) accountInfo(acct.token).then(setInfo).catch(() => {}) }, [acct?.token, msg])
  useEffect(() => { if (!acct && SYNC_URL && navigator.onLine !== false) prepareSignIn() }, [acct?.token])
  useEffect(() => { if (SYNC_URL && navigator.onLine !== false) checkEmailSignIn().then(setEmailOn).catch(() => {}) }, [])
  // The first few times someone opens this page signed out, the tour's soft
  // fingertip shows the two ways in on the real buttons (taphint). It goes at
  // the first touch.
  useEffect(() => {
    if (acct || !email || inFedi() || !sync.enabled) return
    let shown = 0
    try { shown = +(localStorage.getItem(SIGNIN_HINT) ?? 0) } catch { return }
    if (shown >= 3) return
    const timer = setTimeout(() => {
      const seen = (el: Element | null) => { const r = el?.getBoundingClientRect(); return !!r && r.height > 0 && r.top > 0 && r.bottom < innerHeight - 90 }
      const steps = ([[document.querySelector('.signin-new'), t('New here? Start here')],
        [document.querySelector('.signin-way input[type=email]'), t('Or use your email')]] as const)
        .filter(([el]) => seen(el)).map(([el, label]) => ({ el: el!, label }))
      if (!steps.length) return
      try { localStorage.setItem(SIGNIN_HINT, String(shown + 1)) } catch { /* ignore */ }
      showTapHints(steps)
    }, 700)
    return () => clearTimeout(timer)
  }, [acct?.token, email])
  if (!sync.enabled) return null
  const passkeys = typeof PublicKeyCredential !== 'undefined'
  // Only inside Fedi, which has the person's Nostr key but no passkeys.
  const fedi = inFedi()

  const act = (label: string, fn: () => Promise<void>) => async () => {
    setWorking(label); setMsg(''); setFailed(''); gaveUp.current = false
    try { await fn() } catch (e) {
      const m = (e as Error).message
      if (gaveUp.current) return
      // The phone tells us only "canceled", also when it couldn't make or
      // find a passkey at all: say why, how to fix it, and offer email.
      if ((label === 'login' || label === 'create') && isPasskeyFail(e)) setFailed(label)
      // Safari also reports a passkey sheet that never opened as canceled.
      else if (m !== 'Cancelled') setMsg(m)
      else if (label === 'nostr') setMsg(t('Fedi didn’t sign in. Tap to try again.'))
      else if (label === 'login' || label === 'create') setMsg(t('The passkey request was canceled or timed out. Tap the button to try again.'))
    }
    finally { setWorking('') }
  }
  const create = act('create', async () => { const t = await register(); if (t) sync.signedIn(t) })
  const login = act('login', async () => {
    try { sync.signedIn(await signIn()) } catch (e) { prepareSignIn(); throw e }
  })
  const nostr = act('nostr', async () => {
    const r = await nostrSignIn(acct?.token)
    // Prayers already here go to the account at once (see nostrSignedIn).
    if (r.token) { sync.signedIn(r.token); setTimeout(() => import('./lib/prayerSync').then(m => m.syncPrayers()).catch(() => {}), 0) }
    else if (r.added) setMsg(t('You can now also sign in with Nostr in Fedi.'))
  })
  const toEmail = () => {
    const box = document.querySelector<HTMLInputElement>('.signin-way input[type=email]')
    box?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    box?.focus({ preventScroll: true })
  }
  const waiting = working === 'login' || working === 'create'
  const help = waiting ? email && !fedi && <PasskeyWait onEmail={() => { gaveUp.current = true; stopPasskey(); setWorking(''); toEmail() }} />
    : failed && <PasskeyHelp email={email && !fedi} onEmail={toEmail} onRetry={failed === 'create' ? create : login} />
  const fediButton = fedi && <>
    <div class="row wrap">
      <button class="primary" disabled={!!working} onClick={nostr}>{working === 'nostr' ? t('Waiting for Fedi…') : t('Sign in with Nostr')}</button>
    </div>
    <p class="muted small">{t('Fedi signs you in with your Nostr key. No email, no password. New here? It makes your account.')}</p>
  </>
  const addKey = act('add', async () => { await register(acct!.token); setMsg(t('Passkey added. You can now sign in with it on that device too.')) })
  // Signing out leaves nothing of the account here (see lib/signout), and
  // deleting it leaves nothing on the server. So before either, everything
  // is synced by itself and checked with the server: you can't sign out or
  // delete while something would be lost, and you're told why and what to do.
  const [confirming, setConfirm] = useState<'' | 'out' | 'delete'>('')
  const [safety, setSafety] = useState<Safety | null>(null)
  const [withoutThem, setWithoutThem] = useState(false)
  const check = async (): Promise<Safety> => {
    if (navigator.onLine === false) return { offline: true }
    try {
      await sync.flush()
      const c = await (await import('./lib/prayerSync')).prayerCheck()
      return { ...c, syncing: prayerSyncing() }
    } catch (e) { return { error: (e as Error).message } }
  }
  // Only the latest check counts (a card closed and opened again meanwhile).
  const checking = useRef(0)
  const recheck = async () => { const n = ++checking.current; setSafety(null); const s = await check(); if (n === checking.current) setSafety(s) }
  const ask = (which: 'out' | 'delete') => { setMsg(''); setWithoutThem(false); setConfirm(which); recheck() }
  const close = () => { checking.current++; setConfirm(''); setSafety(null) }
  const leave = async (note: 'out' | 'deleted', personal: boolean, prayers: boolean) => {
    await (await import('./lib/signout')).forgetAccount({ personal, prayers })
    try { sessionStorage.setItem(LEFT, note) } catch { /* ignore */ }
    sync.signedOut()
    noteRestart('signed out')
    location.reload()
  }
  const logout = act('logout', async () => {
    // Once more, in case something changed since the card opened.
    const s = await check()
    if (!outOk(s)) { setSafety(s); return }
    await signOut(acct!.token)
    // Prayers go from here only when the account holds every one of them.
    await leave('out', true, s.syncing && s.notSent === 0)
  })
  // Prayers in the account but not here, fetched before they're deleted with it.
  const bringHome = act('bring', async () => {
    const m = await import('./lib/prayerSync')
    if (m.prayerSyncOn()) await m.syncPrayers()
    else if (await m.turnOnPrayerSync() === 'needCode') {
      setMsg(t('This device can’t unlock your prayers by itself yet. Open Your prayers and tap Sync my prayers to finish.'))
      return
    }
    await recheck()
  })
  const [askDrop, setAskDrop] = useState(false)
  const dropEmail = act('email', async () => {
    setAskDrop(false)
    await removeEmail(acct!.token); setMsg(t('Email removed.'))
  })
  const [askOthers, setAskOthers] = useState(false)
  const logoutOthers = act('others', async () => {
    try {
      const r = await signOutOthers(acct!.token)
      setMsg(r.count ? t('Other devices were signed out.') : t('No other devices were signed in.'))
    } finally { setAskOthers(false) }
  })
  // What's on this device stays: the account it synced with is gone.
  const remove = act('delete', async () => {
    const s = await check()
    if (!deleteOk(s, withoutThem)) { setSafety(s); return }
    await deleteAccount(acct!.token)
    await leave('deleted', false, false)
  })

  if (!acct) {
    // A passkey first: nothing to wait for and no mail to lose. Email codes
    // are the way in for people without one, or on a browser without passkeys.
    // Fedi signs in with its Nostr key: the plain page, as it was.
    if (email && fedi) return (
      <div class="account">
        <TestSiteNote />
        <p class="muted">{t('Optional. Keep your highlights, notes, settings and prayers the same on all your devices.')}{' '}
          {passkeys ? t('Easiest with a passkey: Face ID, a fingerprint or your screen lock. No password.')
            : t('No password: we email you a code. New here? The same code makes your account.')}</p>
        {fediButton}
        {passkeys && <>
          <div class="row wrap">
            <button class="primary" disabled={!!working} onClick={login}>{working === 'login' ? t('Waiting for passkey…') : t('Sign in with a passkey')}</button>
            <button disabled={!!working} onClick={create}>{working === 'create' ? t('Waiting for passkey…') : t('New account with a passkey')}</button>
          </div>
          <p class="muted small">{t('No passkey? We can email you a code instead. New here? The same code makes your account.')}</p>
          {help}
        </>}
        <EmailCode onToken={sync.signedIn} />
        <details class="account-more">
          <summary>{t('Signed in on another device?')}</summary>
          <EnterDeviceCode />
        </details>
        {(msg || sync.error) && <p class="note">{msg || sync.error}</p>}
      </div>
    )
    // Shown more than told, like Audio: two small steps with the real
    // buttons in them, a passkey or an email code, and what comes after.
    // Where passkeys can't work (see passkeysLikely), email comes first.
    const passkeyWay = passkeys && <>
      <div class="signin-way">
        <span class="way-name"><KeyIcon size={22} />{t('Passkey')}<span class="what">{t('Face ID, a fingerprint or your screen lock')}</span></span>
        <div class="row wrap">
          <button class={likely ? 'primary' : ''} disabled={!!working} onClick={login}>{working === 'login' ? t('Waiting for passkey…') : t('Sign in with a passkey')}</button>
          <button class="signin-new" disabled={!!working} onClick={create}>{working === 'create' ? t('Waiting for passkey…') : t('New account with a passkey')}</button>
        </div>
      </div>
      {help}
    </>
    if (email) return (
      <div class="account">
        <TestSiteNote />
        <p class="muted">{t('Free and optional. Sign in to join Circles, and keep your highlights, notes, settings and prayers on all your devices.')}</p>
        <ol class="signin-steps">
          <li><span class="step-n">1</span><span class="step-body">
            <span class="step-title">{t('Pick one way in:')}</span>
            {likely && passkeyWay}
            <div class="signin-way">
              <span class="way-name"><MailIcon size={22} />{t('Email')}<span class="what">{t('We email you a 6-digit code. New here? It makes your account.')}</span></span>
              <EmailCode onToken={sync.signedIn} />
            </div>
            {!likely && passkeyWay}
          </span></li>
          <li><span class="step-n">2</span><span class="step-body">
            <span class="step-title">{t('That’s it, you’re in.')}</span>
            <span class="what">{t('Now you can make a circle, or join one from a link someone sends you.')}</span>
          </span></li>
        </ol>
        <details class="account-more">
          <summary>{t('Signed in on another device?')}</summary>
          <EnterDeviceCode />
        </details>
        {(msg || sync.error) && <p class="note">{msg || sync.error}</p>}
      </div>
    )
    return (
      <div class="account">
        <TestSiteNote />
        <p class="muted">{t('Optional. Keep your highlights, notes, settings and prayers the same on all your devices.')}{' '}
          {t('No email, no password: Face ID, a fingerprint or your screen lock unlocks it.')}</p>
        {fediButton}
        {passkeys ? (
          <div class="row wrap">
            <button class="primary" disabled={!!working} onClick={create}>{working === 'create' ? t('Waiting for passkey…') : t('Create account')}</button>
            <button disabled={!!working} onClick={login}>{working === 'login' ? t('Waiting for passkey…') : t('Sign in')}</button>
          </div>
        ) : !fedi && <p class="note">{t('This browser does not support passkeys.')}</p>}
        {help}
        <details class="account-more">
          <summary>{t('Signed in on another device?')}</summary>
          <EnterDeviceCode />
        </details>
        {(msg || sync.error) && <p class="note">{msg || sync.error}</p>}
      </div>
    )
  }

  const when = acct.lastSync ? new Date(acct.lastSync) : undefined
  const last = sync.busy ? t('Syncing…') : sync.error ? t('Couldn’t sync') : when
    ? t('Last synced {when}', { when: when.toDateString() === new Date().toDateString()
      ? when.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' })
      : when.toLocaleString(locale(), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) })
    : t('Sync is on')
  const keys = info?.passkeys ?? 0
  return (
    <div class="account account-page">
      <TestSiteNote />
      <div class="set-list">
        <div class="set-row set-static">
          <span class="set-icon" aria-hidden="true"><CheckIcon size={24} /></span>
          <span class="set-label">{info?.email ? t('Signed in as {email}', { email: info.email }) : t('Signed in')}
            {info && <span class="set-sub">{tn(keys, '{n} passkey', '{n} passkeys')} · {t('since {date}', { date: new Date(info.created).toLocaleDateString(locale(), { month: 'short', day: 'numeric', year: 'numeric' }) })}</span>}
          </span>
        </div>
      </div>

      <h2 class="set-kicker">{t('Sync')}</h2>
      <div class="set-list">
        <button class="set-row" onClick={sync.run} disabled={sync.busy}>
          <span class="set-icon" aria-hidden="true"><RefreshIcon size={24} /></span>
          <span class="set-label">{t('Sync now')}<span class="set-sub">{last}</span></span>
        </button>
        <DeviceLink row />
      </div>
      <KeyBackup />

      <h2 class="set-kicker">{t('Sign-in')}</h2>
      <div class="set-list">
        {email && !addEmail && <button class="set-row" onClick={() => setAddEmail(true)} disabled={!!working}>
          <span class="set-icon" aria-hidden="true"><MailIcon size={24} /></span>
          <span class="set-label">{info?.email ? t('Change email') : t('Add an email')}{!info?.email && <span class="set-sub">{t('Another way in if you lose your passkey')}</span>}</span>
        </button>}
        {info?.nostrKeys?.length ? <NostrKeyList list={info.nostrKeys} token={acct.token}
          canRemove={info.nostrKeys.length > 1 || !!info.email || !!info.passkeys} busy={!!working} onChange={note => setMsg(note)} /> : null}
        {fedi && !info?.nostrKeys?.some(k => k.id === nostrPubkey()) && <button class="set-row" onClick={nostr} disabled={!!working}>
          <span class="set-icon" aria-hidden="true"><KeyIcon size={24} /></span>
          <span class="set-label">{working === 'nostr' ? t('Waiting for Fedi…') : t('Add Nostr sign-in')}<span class="set-sub">{t('Sign in from Fedi with its Nostr key')}</span></span>
        </button>}
        {info?.list?.length ? <PasskeyList list={info.list} token={acct.token} canRemove={info.list.length > 1 || !!info.email || !!info.nostr}
          busy={!!working} onChange={note => setMsg(note)} /> : null}
        {/* Fedi has no passkeys to add. */}
        {(passkeys || !fedi) && <button class="set-row" onClick={addKey} disabled={!!working}>
          <span class="set-icon" aria-hidden="true"><KeyIcon size={24} /></span>
          <span class="set-label">{working === 'add' ? t('Waiting for passkey…') : keys ? t('Add another passkey') : t('Add a passkey')}
            <span class="set-sub">{keys ? t('Only for a device your passkeys don’t reach') : t('Face ID, a fingerprint or your screen lock')}</span></span>
        </button>}
        {email && info?.email && !!keys && <button class="set-row" onClick={() => setAskDrop(true)} disabled={!!working}><span class="set-icon" aria-hidden="true"><MailIcon size={24} /></span><span class="set-label">{t('Remove email')}</span></button>}
      </div>
      {/* Signed in here to the wrong account (a second, empty one made by
          email): the code from the device with the right one switches this
          one over. Before, only a signed-out device could type it. */}
      <details class="account-more">
        <summary>{t('Signed in on another device?')}</summary>
        <EnterDeviceCode switching />
      </details>
      {askDrop && <div class="confirm-card" role="alertdialog" aria-labelledby="drop-title">
        <p id="drop-title" class="confirm-title"><strong>{t('Stop signing in with this email? You’ll sign in with your passkey only.')}</strong></p>
        <div class="confirm-buttons">
          <button class="primary" disabled={!!working} onClick={dropEmail}>{working === 'email' ? t('Removing…') : t('Remove email')}</button>
          <button disabled={!!working} onClick={() => setAskDrop(false)}>{t('Cancel')}</button>
        </div>
      </div>}
      {addEmail && <EmailCode token={acct.token} onAdded={hint => { setAddEmail(false); setMsg(t('You can now also sign in with {email}.', { email: hint })) }} />}

      {confirming === 'out' ? (
        <div class="confirm-card" role="alertdialog" aria-labelledby="confirm-title">
          <p id="confirm-title"><strong>{safety && !outOk(safety) ? t('Not yet, so nothing is lost') : t('Sign out of this device?')}</strong></p>
          <SafetyNote safety={safety} />
          {checked(safety) && (safety.syncing && safety.notSent > 0
            ? <p>{tn(safety.notSent, '{n} prayer hasn’t reached your account yet. Wait a moment, then try again.', '{n} prayers haven’t reached your account yet. Wait a moment, then try again.')}</p>
            : <>
              <p>✓ {safety.syncing
                ? t('Everything is safe in your account: highlights, notes, prayers and circles. It all comes back when you sign in again.')
                : t('Your highlights, notes and circles are safe in your account. They come back when you sign in again.')}</p>
              {!safety.syncing && safety.notSent > 0 && <p class="small"><strong>{tn(safety.notSent,
                '{n} prayer is only on this device. It stays here after you sign out, but it isn’t on your other devices. Sync it first to keep it in your account too.',
                '{n} prayers are only on this device. They stay here after you sign out, but they aren’t on your other devices. Sync them first to keep them in your account too.')}</strong></p>}
            </>)}
          <div class="confirm-buttons">
            {!checked(safety) || !outOk(safety)
              ? <button class="primary" disabled={!safety || !!working} onClick={recheck}>{safety ? t('Try again') : t('Checking…')}</button>
              : <>
                {!safety.syncing && safety.notSent > 0 && <button class="primary" disabled={!!working} onClick={bringHome}>{working === 'bring' ? t('Waiting for passkey…') : t('Sync my prayers')}</button>}
                <button class={safety.syncing || !safety.notSent ? 'primary' : ''} disabled={!!working} onClick={logout}>{working === 'logout' ? t('Signing out…') : t('Sign out')}</button>
              </>}
            <button disabled={working === 'logout'} onClick={close}>{t('Cancel')}</button>
          </div>
          <KeepACopy />
        </div>
      ) : confirming === 'delete' ? (
        <div class="confirm-card danger" role="alertdialog" aria-labelledby="confirm-title">
          <p id="confirm-title"><strong>{t('Delete your account for good?')}</strong></p>
          <p>{t('This can’t be undone. Deleted on every device: your synced highlights, notes and settings, your synced prayers, and your place in every circle, with what you shared there.')}</p>
          <SafetyNote safety={safety} />
          {deleteOk(safety, withoutThem) ? <>
            <p class="small">{t('This device keeps its own highlights, notes and prayers.')}</p>
            <div class="confirm-buttons">
              <HoldToConfirm label={t('Hold to delete')} busy={working === 'delete' ? t('Deleting…') : ''} onDone={remove} />
              <button disabled={!!working} onClick={close}>{t('Cancel')}</button>
            </div>
            <p class="muted small">{t('Press and hold the red button until it fills.')}</p>
          </> : checked(safety) ? <>
            <p class="small"><strong>{tn(safety.notHere,
              '{n} prayer is in your account but not on this device. Deleting the account would lose it for good. Bring it here first, and it stays on this device.',
              '{n} prayers are in your account but not on this device. Deleting the account would lose them for good. Bring them here first, and they stay on this device.')}</strong></p>
            <div class="confirm-buttons">
              <button class="primary" disabled={!!working} onClick={bringHome}>{working === 'bring' ? t('Bringing them here…') : t('Bring them here')}</button>
              <button disabled={!!working} onClick={() => setWithoutThem(true)}>{t('Delete without them')}</button>
              <button disabled={!!working} onClick={close}>{t('Cancel')}</button>
            </div>
          </> : (
            <div class="confirm-buttons">
              <button class="primary" disabled={!safety || !!working} onClick={recheck}>{safety ? t('Try again') : t('Checking…')}</button>
              <button disabled={!!working} onClick={close}>{t('Cancel')}</button>
            </div>
          )}
          <KeepACopy />
        </div>
      ) : askOthers ? (
        <div class="confirm-card" role="alertdialog" aria-labelledby="others-title">
          <p id="others-title"><strong>{t('Sign out other devices')}</strong></p>
          <p>{t('This device stays signed in. Other devices will need to sign in again.')}</p>
          <div class="confirm-buttons">
            <button class="primary" disabled={!!working} onClick={logoutOthers}>{working === 'others' ? t('Signing out…') : t('Sign out')}</button>
            <button disabled={!!working} onClick={() => setAskOthers(false)}>{t('Cancel')}</button>
          </div>
        </div>
      ) : (
        <div class="set-list">
          <button class="set-row" onClick={() => ask('out')} disabled={!!working}><span class="set-icon" aria-hidden="true"><SignOutIcon size={24} /></span><span class="set-label">{t('Sign out')}</span></button>
          <button class="set-row" onClick={() => { setMsg(''); setAskOthers(true) }} disabled={!!working}><span class="set-icon" aria-hidden="true"><SignOutIcon size={24} /></span><span class="set-label">{t('Sign out other devices')}</span></button>
          <button class="set-row danger" onClick={() => ask('delete')} disabled={!!working}><span class="set-icon" aria-hidden="true"><TrashIcon size={24} /></span><span class="set-label">{t('Delete account')}</span></button>
        </div>
      )}
      {(msg || sync.error) && <p class="note">{msg || sync.error}</p>}
    </div>
  )
}
