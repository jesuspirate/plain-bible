// Circles: a few people sharing what they read and pray. #/circles lists
// yours, #/circles/<id> shows one, and #/join?… is an invite link. Loaded
// only when one of these opens, or when something is shared.
import { createContext, type ComponentChildren } from 'preact'
import { useContext, useEffect, useRef, useState } from 'preact/hooks'
import {
  accountKeyCode, amen, block, report, type Reply, dayAt, CircleInfo, createCircle, Feed, FeedItem, Invite, inviteLink, inviteMessage, joinCircle, keptCircles, keptFeed,
  leaveCircle, listCircles, renameCircle, type News, type Shared, openInvited, react, type Reaction, REACTS, makeCode, dropCode, doneWithCode, codeAsk, allowCode, typeCode, stopWaiting, joinWithCode, Typed, loadFeed, newsIn, parseInviteLink, prayerAudio, readInvite, removeReply, removeShared, reply, sharePrayer, shareStreak, shareVerse,
  type Sending, type Upload, askToLead, cleanDoorName, closeDoor, doorByName, nameDoor, shortLink, type Door, type DoorRequest, doorLink, keptLead, type Lead, leaderRequests, markPrayed, myRequests, openDoor, removeMember, removeRequest, sendRequest,
  createRemnant, remnantRequests, remnantPrayed, type Remnant,
  graduates, type Graduates, inviteToRemnant, myRemnantInvite, type RemnantInvite, joinRemnant, declineRemnant, remnantWaiting,
  askPrayer, askedOf, waitingFor, answeredAt, askerPrayedAt, earlierAsks, prayedBefore, editShared, withVerses, sharedVerses,
} from './lib/circles'
import { CARRY_SENT, streaks } from './lib/streaks'
import { useDays } from './streaks'
import { duration, partsOf, Prayer, prayers } from './lib/prayers'
import { circlesWithAll, loadShared, SHARED_EVENT, SharedIn } from './lib/prayerShared'
import { playable } from './lib/mp4'
import { audioUrl, dropAudioUrl } from './lib/audioUrl'
import { MAX_TIED, PrayerVerse, verseLabel, versesOf } from './lib/prayerVerses'
import { chapterSize, inYourBible, readerVersions, Shown } from './lib/passage'
import { renumbered, toStandard } from './lib/versification'
import { EmailCode } from './account'
import { emailSignInOn, isPasskeyFail, loadAccount, noPasskey, passkeysHere, passkeysLikely, pendingEmail, signedInByEmail, prepareSignIn, register, signIn, stopPasskey, SYNC_URL } from './lib/sync'
import { PasskeyHelp, PasskeyWait, TestSiteNote } from './passkeyhelp'
import { inFedi, nostrSignIn } from './lib/nostr'
import { AskApproval } from './approve'
import { startOver } from './lib/prayerSync'
import { markKey, newNoteId, notesCovering, setNote, tidy } from './lib/marks'
import { canShare, copyText } from './lib/native'
import { inOtherApp } from './lib/install'
import { ASK_PRAYED, go, openCircles, openSettings, pickVerses, prayFor, takeCircleBack, type CircleSpot, prayedNowFor, prayerPrayedNowFor, readPath, Route, ShareRequest, useApp } from './state'
import { hasNews, leadNews, leadSeen, markSeen, seenAt, useCircleNews } from './lib/circleNews'
import { byDay, dayOf } from './lib/circleDays'
import { AskIcon, BackIcon, BellIcon, BookIcon, BookmarkIcon, CircleIcon, CloseIcon, NoteIcon, PauseIcon, OpenDoorIcon, PlayIcon, RemnantIcon, ReturnIcon, CheckIcon } from './icons'
import { keepSpot, playParts, spotOf, tapPlayer, type PartsPlayer } from './lib/parts'
import { SeekBar } from './seekbar'
import { blockedHelp, clearNotifications, prepareKey, pushOn, pushSupport, testPush, turnOff, turnOn } from './lib/push'
import { Sheet } from './ui'
import { nowPlaying } from './lib/nowplaying'
import './circles.css'
import { locale, t, tj, tn } from './i18n'
import { tally } from './lib/tally'

const NAME = 'plain-bible:circle-name'
const lastName = () => { try { return localStorage.getItem(NAME) || '' } catch { return '' } }
const keepName = (s: string) => { try { localStorage.setItem(NAME, s) } catch { /* ignore */ } }
const message = (e: unknown) => {
  const m = (e as Error).message
  return m === 'Cancelled' ? t('The passkey request was canceled. Tap to try again.') : m
}
/** A passage someone shared, in the reader's own Bible: undefined while it's
 *  looked up (so their words never flash first), null if there's nothing
 *  to show. The sender's words are only the last resort (see lib/passage). */
function usePassage(verse: PrayerVerse | undefined, theirs?: { text: string; version: string; size?: number }) {
  const { data, settings, byId } = useApp()
  const ids = verse ? readerVersions(settings, id => byId.get(id)?.lang).filter(id => byId.get(id)?.books.includes(verse.book) ?? true) : []
  const [shown, setShown] = useState<Shown | null>()
  const at = verse ? `${verse.book} ${verse.chapter}:${verse.verses.join()}` : ''
  useEffect(() => {
    let alive = true
    setShown(undefined)
    if (!verse) { setShown(null); return }
    inYourBible(id => data.bible(id), ids, verse, theirs).then(s => { if (alive) setShown(s ?? null) }, () => { if (alive) setShown(null) })
    return () => { alive = false }
  }, [at, ids.join()])
  return shown
}

/** Another verse a prayer was prayed using: a link to it in your own Bible. */
function MoreVerse({ verse }: { verse: PrayerVerse }) {
  const { settings } = useApp()
  const shown = usePassage(verse)
  const nav = useNav()
  const at = shown?.at ?? verse
  return <button class="link c-ref c-ref-more" onClick={() => { nav.away(); go(readPath(shown?.version ?? settings.version, at.book, at.chapter, at.verses[0])) }}>
    {t('With {verse}', { verse: verseLabel(at) })}{shown && <span class="muted small"> ({shown.version})</span>}
  </button>
}

/** Long words folded to a few lines, with More to read the rest (shown
 *  only when there is more). Keeps cards short enough to scroll past. */
function Clamp({ lines, children, class: cls, after }: { lines: number; children: ComponentChildren; class: string; after?: ComponentChildren }) {
  const [open, setOpen] = useState(false)
  const [more, setMore] = useState(false)
  const box = useRef<HTMLParagraphElement>(null)
  useEffect(() => { const el = box.current; if (el && !open) setMore(el.scrollHeight > el.clientHeight + 2) })
  return <>
    <p ref={box} class={cls + (open ? '' : ' c-clamp')} style={{ '--lines': lines }}>{children}</p>
    {(more || after) && <p class="c-more-row">{after}{more && <button class="link small c-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('Show less') : t('More')}</button>}</p>}
  </>
}

/** A verse on a prayer request: its reference, which opens it in your own Bible. */
function AskVerse({ verse }: { verse: PrayerVerse; from?: string }) {
  const { settings } = useApp()
  const nav = useNav()
  // Only the reference: tap it to read the verse in your own Bible.
  return <button class="link c-ref c-ask-verse" onClick={() => { nav.away(); go(readPath(settings.version, verse.book, verse.chapter, verse.verses[0])) }}>📖 {verseLabel(verse)}</button>
}

/** The passage's words, said plainly when they had to be the sender's. */
function Passage({ shown, small, from, onOpen }: { shown: Shown | null | undefined; small?: boolean; from: string; onOpen?: () => void }) {
  const { settings } = useApp()
  if (shown === null) return null
  // Tap the words themselves to read them in your Bible (same place as the
  // reference under them). Not when the finger was selecting text.
  const tap = shown && onOpen ? () => { if (!String(window.getSelection?.() ?? '')) onOpen() } : undefined
  return <>
    <p class={'c-quote' + (small ? ' small' : '') + (shown ? '' : ' c-quote-wait') + (tap ? ' c-quote-open' : '')} aria-busy={!shown}
      role={tap ? 'link' : undefined} tabIndex={tap ? 0 : undefined} onClick={tap}
      onKeyDown={tap ? (e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tap() } }) : undefined}>{shown?.text}</p>
    {shown && !shown.yours && <p class="muted small">{t('Your {version} doesn’t have this here, so it’s shown as {name} shared it ({theirs}).', { version: settings.version, name: from, theirs: shown.version })}</p>}
  </>
}

/** The day is said above each group, so only the hour, except among the new. */
const when = (at: number, day = false) => new Date(at).toLocaleString(locale(), day ? { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' } : { hour: 'numeric', minute: '2-digit' })

/** How the circles move between their pages. Inside the prayer screen it
 *  keeps track (its back button steps out), and anything that leads to the
 *  Bible closes it first; as #/circles pages, the URL does. */
interface Nav { sheet: boolean; open: (c?: { id: string; name: string }) => void; away: () => void
  /** Change the order: the card's header shows ‹ back instead of Done. */
  arranging?: boolean; setArranging?: (on: boolean) => void }
const NavCtx = createContext<Nav>({ sheet: false, open: c => go(c ? `circles/${c.id}` : 'circles'), away: () => {} })
const useNav = () => useContext(NavCtx)

/** Circles inside the prayer screen: the list, or one circle. */
export function CirclesPanel({ circle, onOpen, onAway, arranging, setArranging }: { circle?: string; onOpen: (c?: { id: string; name: string }) => void; onAway: () => void; arranging?: boolean; setArranging?: (on: boolean) => void }) {
  if (!SYNC_URL) return <p class="muted">{t('Circles aren’t available in this copy of the app.')}</p>
  return (
    <NavCtx.Provider value={{ sheet: true, open: onOpen, away: onAway, arranging, setArranging }}>
      {!loadAccount() ? <SignedOut /> : circle ? <CircleView key={circle} id={circle} /> : <CircleList />}
    </NavCtx.Provider>
  )
}

function SignedOut() {
  const { sheet } = useNav()
  return (
    <div class="circles">
      {!sheet && <h1 class="title-with-icon"><CircleIcon size="1.3em" /> {t('Circles')}</h1>}
      <p>{t('Share the verses you read and the prayers you pray with a few people you choose: family, a friend, a small group.')}</p>
      <p class="muted">{t('Everything you share is encrypted on your device, so only the people in your circle can read or hear it.')}</p>
      <SignIn />
    </div>
  )
}

/** Back to the word, with the prayer screen open on Circles (or one circle). */
function toSheet(circle?: { id: string; name: string }) {
  go('read', true)
  setTimeout(() => openCircles(circle), 60)
}

export function CirclesPage({ route }: { route: Route }) {
  useEffect(() => { document.title = t('Circles') + ' · My Quiet Bible' }, [])
  // Circles live in the prayer screen; #/circles (an older link) opens them there.
  const at = route.path[0] === 'circles' ? route.path[1] : undefined
  useEffect(() => {
    if (route.path[0] !== 'circles') return
    if (!at) { toSheet(); return }
    keptCircles().then(cs => toSheet({ id: at, name: cs.find(c => c.id === at)?.name ?? t('Circle') }))
  }, [route.path.join('/')])
  if (route.path[0] === 'circles') return null
  if (!SYNC_URL) return <div class="circles"><h1 class="title-with-icon"><CircleIcon size="1.3em" /> {t('Circles')}</h1><p class="muted">{t('Circles aren’t available in this copy of the app.')}</p></div>
  // An invite opens even before you have an account: it says who it's
  // from, then makes the account right there, without leaving the page.
  // An Open door's short address (myquietbible.com/<name>, sent here by
  // index.html or 404.html): look up its link, then open it as any invite.
  if (route.path[0] === 'door') return <DoorByName name={route.path[1] ?? ''} />
  if (route.path[0] === 'join') {
    const door = route.params.get('d')
    return <Join id={door ?? route.params.get('i') ?? ''} secret={route.params.get('k') ?? ''} door={!!door} />
  }
  if (!loadAccount()) return <SignedOut />
  return route.path[1] ? <CircleView id={route.path[1]} /> : <CircleList />
}

function DoorByName({ name }: { name: string }) {
  const [msg, setMsg] = useState('')
  useEffect(() => {
    doorByName(name).then(hash => location.replace(hash), e => setMsg((e as { status?: number }).status === 404 && !(e as Error).message.includes('closed') ? t('Nothing is at this address. Check how it’s written.') : message(e)))
  }, [name])
  return (
    <div class="circles">
      <h1>{t('Come in')}</h1>
      {msg ? <p class="note">{msg}</p> : <p class="muted">{t('Opening the invite…')}</p>}
    </div>
  )
}

/** Make an account or sign in, here, with a passkey. No email, no password. */
/** Set by a sign-in here: the list opens with "You're signed in". */
let justSignedIn = false

function SignIn({ joining }: { joining?: boolean }) {
  const { sync } = useApp()
  // Signed in: Circles say so first (see CircleList), not just swap the page.
  const welcome = (token: string) => { justSignedIn = true; sync.signedIn(token) }
  const [working, setWorking] = useState('')
  const [msg, setMsg] = useState('')
  const [failed, setFailed] = useState<'' | 'create' | 'login'>('')
  // The email code goes right here: an invite stays open, and nobody is sent
  // off to Settings.
  const [byEmail, setByEmail] = useState(() => !!pendingEmail())
  // A browser that can't make passkeys (a Mac browser Apple hasn't let use
  // the passwords app) starts with the email code; the passkey is a tap away.
  const [likely, setLikely] = useState(true)
  const [tryPasskey, setTryPasskey] = useState(false)
  // Email picked while the passkey was still awaited: its "canceled" is ours.
  const gaveUp = useRef(false)
  useEffect(() => { if (navigator.onLine !== false) prepareSignIn(); passkeysLikely().then(setLikely) }, [])
  // Inside Fedi: no passkeys there, but the person's Nostr key signs in.
  if (inFedi()) return <NostrSignIn />
  if (typeof PublicKeyCredential === 'undefined') {
    // No passkeys here (Android WebView: the Amazon and Huawei app, and other
    // in-app browsers): an email code makes the account right here instead.
    if (!emailSignInOn()) return <p class="note">{t('This browser can’t use passkeys, which circles need. Try Safari or Chrome.')}</p>
    return (
      <div class="c-card">
      <TestSiteNote />
        <p class="small">{t('No password: we email you a code. New here? The same code makes your account.')}</p>
        <EmailCode onToken={welcome} />
      </div>
    )
  }
  const act = (label: 'create' | 'login', fn: () => Promise<string | undefined>) => async () => {
    setWorking(label); setMsg(''); setFailed(''); setByEmail(false); gaveUp.current = false
    try { const token = await fn(); if (token) welcome(token) } catch (e) {
      // "Canceled" is all the phone says, also when it can't make a passkey
      // (passwords app off or removed): show why, how to fix it, and email.
      if (gaveUp.current) { /* went to email */ }
      else if (isPasskeyFail(e)) setFailed(label)
      else setMsg((e as Error).message)
      if (label === 'login') prepareSignIn()
    } finally { setWorking('') }
  }
  const create = act('create', () => register())
  const login = act('login', signIn)
  const email = emailSignInOn()
  const toEmail = () => {
    gaveUp.current = true; stopPasskey(); setWorking(''); setFailed(''); setByEmail(true)
    // The email box, in view and ready to type in.
    setTimeout(() => {
      const box = document.querySelector<HTMLInputElement>('.c-by-email input[type=email]')
      box?.scrollIntoView({ behavior: 'smooth', block: 'center' }); box?.focus({ preventScroll: true })
    }, 50)
  }
  if (email && !likely && !tryPasskey) return (
    <div class="c-card">
      <TestSiteNote />
      <p class="small">{t('No password: we email you a code. New here? The same code makes your account.')}</p>
      <EmailCode onToken={welcome} />
      <button class="link c-email" onClick={() => setTryPasskey(true)}>{t('Use a passkey instead')}</button>
    </div>
  )
  return (
    <div class="c-card">
      <TestSiteNote />
      <p class="small">{email ? t('Circles need a free account. Easiest with a passkey: Face ID, a fingerprint or your screen lock. No password.')
        : joining ? t('To join, make a free account with a passkey: your phone unlocks it with Face ID, a fingerprint or your screen lock. No email, no password.')
        : t('Circles need a free account with a passkey: your phone unlocks it with Face ID, a fingerprint or your screen lock. No email, no password.')}</p>
      <div class="c-row">
        <button class="c-btn primary" disabled={!!working} onClick={create}>{working === 'create' ? t('Waiting for passkey…') : t('Create account')}</button>
        <button class="c-btn" disabled={!!working} onClick={login}>{working === 'login' ? t('Waiting for passkey…') : t('I have one: sign in')}</button>
      </div>
      {working ? email && <PasskeyWait onEmail={toEmail} />
        : failed ? <PasskeyHelp email={email} onRetry={failed === 'create' ? create : login} onToken={welcome} />
        : byEmail ? <div class="c-by-email">
          <p class="small">{t('We email you a 6-digit code. New here? It makes your account.')}</p>
          <EmailCode onToken={welcome} />
        </div>
        /* An email code works for circles too, right here. */
        : email && <button class="link c-email" onClick={toEmail}>{t('No passkey? Use your email')}</button>}
      {msg && <p class="note small">{msg}</p>}
    </div>
  )
}

/** Make an account or sign in with Fedi's Nostr key: one tap does both. */
function NostrSignIn() {
  const { sync } = useApp()
  const [working, setWorking] = useState(false)
  const [msg, setMsg] = useState('')
  const go = async () => {
    setWorking(true); setMsg('')
    try {
      const r = await nostrSignIn()
      // Prayers already here go to the account at once (see nostrSignedIn).
      if (r.token) { sync.signedIn(r.token); setTimeout(() => import('./lib/prayerSync').then(m => m.syncPrayers()).catch(() => {}), 0) }
    } catch (e) {
      const m = (e as Error).message
      setMsg(m === 'Cancelled' ? t('Fedi didn’t sign in. Tap to try again.') : m)
    } finally { setWorking(false) }
  }
  return (
    <div class="c-card">
      <p class="small">{t('Circles need a free account. In Fedi, your Nostr key makes it: no email, no password.')}</p>
      <div class="c-row">
        <button class="c-btn primary" disabled={working} onClick={go}>{working ? t('Waiting for Fedi…') : t('Sign in with Nostr')}</button>
      </div>
      {msg && <p class="note small">{msg}</p>}
    </div>
  )
}

/** The account key typed in, for a device whose passkey can't unlock it. */
function CodeEntry({ busy, onCode, onCancel, onApproved, onPasskey }: { busy: boolean; onCode: (code: string) => void; onCancel: () => void; onApproved: () => void; onPasskey?: () => void }) {
  const [code, setCode] = useState('')
  // The key box stays folded away until asked for: open, it looked like the
  // place to type the 4 digits.
  const [typing, setTyping] = useState(false)
  return (
    <div class="c-card">
      <p class="muted">{t('Circles are locked on this device.')}</p>
      <AskApproval onDone={onApproved} />
      {!typing ? <div class="c-row">
        <button class="c-btn" onClick={() => setTyping(true)}>{t('Type my key instead')}</button>
        <button class="c-btn" onClick={onCancel}>{t('Cancel')}</button>
      </div> : <>
        <p class="muted small">{t('Or type your key from there (Circles → Show my key):')}</p>
        <input class="c-code" value={code} onInput={e => setCode((e.target as HTMLInputElement).value)} placeholder={t('Your key')}
          autoComplete="off" autoCorrect="off" autoCapitalize="characters" spellcheck={false} />
        <div class="c-row">
          <button class="c-btn primary" disabled={busy || !code.trim()} onClick={() => onCode(code)}>{busy ? t('Unlocking…') : t('Unlock')}</button>
          <button class="c-btn" onClick={onCancel}>{t('Cancel')}</button>
        </div>
      </>}
      {onPasskey && <p class="c-paste"><button class="link small" onClick={onPasskey}>{t('Unlock with my passkey')}</button></p>}
      <StartOver onDone={onApproved} />
    </div>
  )
}

/** The way out when no device can open your circles or prayers any more:
 *  a new key here. Circles then need a new invite each. */
function StartOver({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  if (!open) return <p class="c-paste"><button class="link small" onClick={() => setOpen(true)}>{t('None of my devices can open them')}</button></p>
  const begin = async () => {
    setBusy(true); setMsg('')
    try { await startOver(); onDone() } catch (e) { setMsg(message(e)) } finally { setBusy(false) }
  }
  return (
    <div class="c-card">
      <p class="small">{t('First check the other places you use My Quiet Bible. On iPhone, Safari and the Home Screen app keep separate keys. If one of them opens your circles, tap “Approve from my other phone” above and allow it there.')}</p>
      <p class="small">{t('If nothing opens them, start over with a new key. Prayers saved on this phone stay. Prayers kept only on the server can’t be opened by anyone and are removed. To get back into a circle, ask someone in it for a new invite link.')}</p>
      <div class="c-row">
        <button class="c-btn primary" disabled={busy} onClick={begin}>{busy ? t('Starting over…') : t('Start over with a new key')}</button>
        <button class="c-btn" disabled={busy} onClick={() => setOpen(false)}>{t('Cancel')}</button>
      </div>
      {msg && <p class="note small">{msg}</p>}
    </div>
  )
}

// The last list seen, so Circles opens with it already in place (see warmCircles).
let lastList: CircleInfo[] | undefined
// Once read, it's kept in memory: opening Circles again doesn't wait for the
// phone's storage (the list still refreshes itself once it shows).
export const warmList = () => lastList ? Promise.resolve() : keptCircles().then(k => { lastList = k })

function CircleList() {
  const [carry, setCarry] = useState(() => { const n = carryNext; carryNext = false; return n })
  const nav = useNav()
  // Just signed in: a clear yes before anything else, once.
  const [welcomed] = useState(() => { const w = justSignedIn; justSignedIn = false; return w })
  const { settings, update } = useApp()
  // Change the order: moves stay a draft until Save; ‹ back leaves them.
  const [arrangingHere, setArrangingHere] = useState(false)
  const arranging = nav.setArranging ? !!nav.arranging : arrangingHere
  const [draft, setDraft] = useState<string[]>([])
  const setArranging = (on: boolean) => { if (on) setDraft(arranged?.map(c => c.id) ?? []); (nav.setArranging ?? setArrangingHere)(on) }
  useEffect(() => () => nav.setArranging?.(false), [])
  useCircleNews()
  const [list, setList] = useState<CircleInfo[] | undefined>(lastList)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [needCode, setNeedCode] = useState<'list' | 'create' | ''>('')
  const [making, setMaking] = useState(false)
  const [name, setName] = useState('')
  const [me, setMe] = useState(lastName)
  const [key, setKey] = useState('')
  const [locked, setLocked] = useState(0)
  const [stale, setStale] = useState(0)
  const [joining, setJoining] = useState(false)
  // Open door: whether this account may lead one, and whether this one will be.
  const [lead, setLead] = useState<Lead>(null)
  const [door, setDoor] = useState(false)
  useEffect(() => { keptLead().then(setLead) }, [list])
  // One Open door circle each: once you lead one, it's never offered again.
  const leadsOne = !!list?.some(c => c.door === 'lead')
  const canLead = lead === 'yes' && !leadsOne
  useEffect(() => { if (leadsOne) leadSeen() }, [leadsOne])
  // "Start your own circle", from inside an Open door circle.
  useEffect(() => { if (startMaking) { startMaking = false; setMaking(true) } }, [])
  // Opening the form brings it into view with the circle's name ready to
  // type. iPhones only show the keyboard for a focus made during the tap, so
  // the tap focuses a stand-in field at once, and the name field takes over.
  const nameField = useRef<HTMLInputElement>(null)
  const stand = useRef<HTMLInputElement | null>(null)
  const startForm = () => {
    const s = document.createElement('input')
    s.setAttribute('aria-hidden', 'true')
    s.style.cssText = 'position:fixed;top:40%;left:0;width:1px;height:1px;opacity:0;font-size:16px;border:0;padding:0'
    document.body.appendChild(s); s.focus({ preventScroll: true })
    stand.current = s
    setJoining(false); setMaking(true)
  }
  useEffect(() => {
    const s = stand.current; stand.current = null
    if (!making || !s) return
    const f = nameField.current
    if (f) { f.parentElement?.scrollIntoView({ block: 'center', behavior: 'smooth' }); f.focus({ preventScroll: true }) }
    s.remove()
  }, [making])

  const load = async (unlock = false, code?: string) => {
    setBusy(true); setMsg('')
    try {
      const r = await listCircles(unlock, code)
      if (r === 'needCode') setNeedCode('list')
      else { setList(lastList = r.circles); setLocked(r.locked); setStale(r.stale); setNeedCode('') }
    } catch (e) { setMsg(message(e)) } finally { setBusy(false) }
  }
  // What's kept shows at once (and offline); the server fills in the rest.
  // Unlocking can ask for the passkey, so that waits for a tap.
  useEffect(() => { keptCircles().then(k => { setList(lastList = k); if (navigator.onLine !== false) load() }) }, [])
  // Unlocking can wait on a passkey window that never opens (Zen and other
  // small Mac browsers): a filling bar, then the other ways in.
  const [unlocking, setUnlocking] = useState(false)
  useEffect(() => { passkeysLikely() }, [])
  const unlock = async () => { setUnlocking(true); try { await load(true) } finally { setUnlocking(false) } }
  // No passkey asked here: an account without one, a device signed in by
  // email, or a browser with no passkeys. Unlock goes to the approval card.
  const [tryingPasskey, setTryingPasskey] = useState(false)
  const quiet = !tryingPasskey && (noPasskey() || signedInByEmail() || passkeysHere === false)
  // From that card, the passkey after all (where it could work).
  const withPasskey = !noPasskey() && passkeysHere !== false
    ? async () => {
      (await import('./lib/prayerSync')).usePasskeyNext(); setNeedCode(''); setTryingPasskey(true)
      try { await unlock() } finally { setTryingPasskey(false) }
    } : undefined
  // Circles with a prayer request waiting for your prayer come first, so
  // they're seen. Counted from what's kept on this device; a circle with
  // something new is fetched first (quietly), so a fresh request counts too.
  const [waits, setWaits] = useState<Record<string, number>>({})
  // One waiting request, asked again: who asked, said on the row.
  const [again, setAgain] = useState<Record<string, string>>({})
  // Someone asked with Pray for me: said loudly on the row, with their name.
  const [help, setHelp] = useState<Record<string, string>>({})
  useEffect(() => {
    let live = true
    ;(async () => {
      const out: Record<string, number> = {}, by: Record<string, string> = {}, needs: Record<string, string> = {}
      for (const c of list ?? []) {
        if (c.door) continue
        const f = (hasNews(c.id) && navigator.onLine !== false ? await loadFeed(c.id).catch(() => undefined) : undefined) ?? await keptFeed(c.id).catch(() => undefined)
        const w = f ? waitingFor(f) : []
        if (w.length) out[c.id] = w.length
        const one = w.length === 1 && w[0].body.k === 'ask' && w[0].body.again ? f!.members.find(m => m.mid === w[0].by)?.name : undefined
        if (one) by[c.id] = one
        const h = w.find(i => i.body.k === 'ask' && i.body.help)
        const who = h && f!.members.find(m => m.mid === h.by)?.name
        if (who) needs[c.id] = who
      }
      if (live) { setWaits(out); setAgain(by); setHelp(needs) }
    })()
    return () => { live = false }
  }, [list])
  // The person's own order first (new circles go to the bottom), then any
  // circle with a prayer waiting floats to the top until it's prayed for.
  const order = arranging ? draft : settings.circleOrder ?? []
  const at = (id: string) => { const i = order.indexOf(id); return i < 0 ? order.length : i }
  // A Remnant grows out of its Open door, so it sits right under it and
  // moves with it (when you're in both). `under` is the door a Remnant hangs from.
  const under = (c: CircleInfo) => c.remnant && list?.some(d => d.id === c.remnant) ? c.remnant : ''
  const glue = (cs: CircleInfo[]) => cs.filter(c => !under(c)).flatMap(c => [c, ...cs.filter(r => under(r) === c.id)])
  const arranged = list && [...list].filter(c => !under(c)).sort((a, b) => at(a.id) - at(b.id))
  const waitsWith = (c: CircleInfo) => !!waits[c.id] || !!list?.some(r => under(r) === c.id && waits[r.id])
  const shown = arranging ? arranged : list && glue([...arranged!].sort((a, b) => +waitsWith(b) - +waitsWith(a)).concat(list.filter(c => !!under(c))))
  const move = (i: number, by: number) => {
    const ids = arranged!.map(c => c.id), j = i + by
    if (j < 0 || j >= ids.length) return
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
    setDraft(ids)
  }
  const saveOrder = () => { update({ circleOrder: arranged!.map(c => c.id) }); setArranging(false) }

  const create = async (code?: string) => {
    if (!name.trim() || !me.trim()) return
    setBusy(true); setMsg('')
    try {
      keepName(me.trim())
      const id = await createCircle(name.trim(), me.trim(), code, door && canLead)
      if (id === 'needCode') { setNeedCode('create'); return }
      nav.open({ id, name: name.trim() })
    } catch (e) { setMsg(message(e)) } finally { setBusy(false) }
  }

  // Pray for me fills the sheet on its own until sent or cancelled.
  const carriers = list?.filter(c => !c.door) ?? []
  if (carry && carriers.length) return (
    <div class="circles">
      {!nav.sheet && <h1 class="title-with-icon"><CircleIcon size="1.3em" /> {t('Circles')}</h1>}
      <CarryMe circles={carriers} onDone={() => setCarry(false)} />
    </div>
  )

  return (
    <div class="circles">
      {!nav.sheet && (arranging
        ? <h1><button class="settings-back" onClick={() => setArranging(false)}><BackIcon class="back-ico" /> {t('Change the order')}</button></h1>
        : <h1 class="title-with-icon"><CircleIcon size="1.3em" /> {t('Circles')}</h1>)}
      <TestSiteNote />
      {welcomed && !arranging && <p class="c-welcome" role="status"><CheckIcon size={24} />{t('Signed in')}</p>}
      {!arranging && <p class="muted">{t('Share verses and prayers with a few people you choose. Everything is encrypted on your device; only your circle can read or hear it.')}</p>}
      {needCode
        ? <CodeEntry busy={busy} onCode={c => needCode === 'create' ? create(c) : load(true, c)} onCancel={() => setNeedCode('')}
          onPasskey={needCode === 'list' ? withPasskey : undefined}
          onApproved={() => needCode === 'create' ? create() : load(true)} />
        : <>
          {locked > 0 && (
            <div class="c-card">
              <p class="small">{tn(locked, 'One circle isn’t unlocked on this device yet.', '{n} circles aren’t unlocked on this device yet.')}</p>
              <button class="c-btn primary" disabled={busy} onClick={unlock}>{quiet ? (busy ? t('Unlocking…') : t('Unlock')) : busy ? t('Waiting for passkey…') : t('Unlock with my passkey')}</button>
              {unlocking && busy && !quiet && <PasskeyWait other={t('Unlock another way')} onEmail={() => import('./lib/prayerSync').then(m => m.skipPasskey())} />}
            </div>
          )}
          {stale > 0 && (
            <div class="c-card">
              <p class="small">{tn(stale, 'One circle can’t be opened with your new key yet. Ask someone in it to send you a new invite link, then open it here.', '{n} circles can’t be opened with your new key yet. Ask someone in them to send you a new invite link, then open it here.')}</p>
            </div>
          )}
          {leadNews() && !leadsOne && !making && (
            <div class="c-card c-door open c-lead-yes">
              <p class="c-card-title">{t('You can lead an Open door circle now')}</p>
              <p class="muted small">{t('My Quiet Bible said yes. Make your circle, then open the door to get the link you share.')}</p>
              <button class="c-btn primary c-ask-btn" onClick={() => { leadSeen(); setLead('yes'); setDoor(true); startForm() }}>{t('Make my Open door circle')}</button>
              <p class="c-paste"><button class="link small" onClick={leadSeen}>{t('Later')}</button></p>
            </div>
          )}
          {list?.length && arranging ? (<>
            <ul class="c-list c-arrange">
              {shown!.map((c, i) => (
                <li><div class="c-arrange-row">
                  <strong>{c.name}</strong>
                  <button class="c-move" disabled={i === 0} aria-label={t('Move up')} onClick={() => move(i, -1)}>↑</button>
                  <button class="c-move" disabled={i === shown!.length - 1} aria-label={t('Move down')} onClick={() => move(i, 1)}>↓</button>
                </div></li>
              ))}
            </ul>
            <button class="c-btn primary c-arrange-done" onClick={saveOrder}>{t('Save')}</button>
          </>) : list?.length ? (<>
            {/* Pray for me: first, big, never missed when praying is hard. */}
            {list.some(c => !c.door) && <button class="c-btn primary c-carry-btn" onClick={() => setCarry(true)}><AskIcon size={26} /> {t('Pray for me')}</button>}
            <ul class="c-list">
              {shown!.map(c => (
                <li class={[help[c.id] ? 'c-waits c-help' : waits[c.id] ? 'c-waits' : '', c.remnant || c.door ? 'c-marked' : '', under(c) ? 'c-under' : ''].filter(Boolean).join(' ')}><button class="c-open" onClick={() => nav.open(c)}>
                  <strong>{c.remnant ? <RemnantIcon class="c-mark-icon" /> : c.door ? <OpenDoorIcon class="c-mark-icon" /> : null}{c.name}{hasNews(c.id) && <span class="news-dot" aria-label={t(', something new')} />}</strong>
                  <span class="muted">{help[c.id] ? <span class="c-new-word c-help-word">{reactEmoji('pray', settings.prayTone)} {t('{name} needs your prayer', { name: help[c.id] })}</span> : waits[c.id] ? <span class="c-new-word">{reactEmoji('pray', settings.prayTone)} {again[c.id] ? t('{name} asked again', { name: again[c.id] }) : t('Ready for your prayer')}{waits[c.id] > 1 ? ` · ${waits[c.id]}` : ''}</span> : hasNews(c.id) ? <span class="c-new-word">{t('Something new')}</span> : c.door ? `${t('Open door')} · ${tn(c.members, '{n} person', '{n} people')}` : c.members === 1 ? t('Just you so far') : tn(c.members, '{n} person', '{n} people')} ›</span>
                </button></li>
              ))}
            </ul>
            {list.length > 1 && <p class="c-paste"><button class="link small" onClick={() => setArranging(true)}>{t('Change the order')}</button></p>}
          </>) : list && !busy && !locked && <p>{t('You’re not in a circle yet. Join one with a code, or make your own.')}</p>}
          {arranging ? null : making ? (
            <div class="c-card">
              <label class="c-label">{t('Name of the circle')}<input ref={nameField} value={name} maxLength={60} placeholder={t('Family, Tuesday group…')} onInput={e => setName((e.target as HTMLInputElement).value)} /></label>
              <label class="c-label">{t('Your name')}<input value={me} maxLength={40} placeholder={t('How the others will see you')} onInput={e => setMe((e.target as HTMLInputElement).value)} /></label>
              {canLead && <>
                <div class="seg c-pick c-kind-pick" role="radiogroup" aria-label={t('Kind of circle')}>
                  <button role="radio" aria-checked={!door} class={!door ? 'on' : ''} onClick={() => setDoor(false)}>{t('Small circle')}</button>
                  <button role="radio" aria-checked={door} class={door ? 'on' : ''} onClick={() => setDoor(true)}>{t('Open door')}</button>
                </div>
                {door && <p class="muted small">{t('Only you share. People join with one link you post, until you close it. They can pray with what you share and send you prayer requests only you can read. They never see each other.')}</p>}
              </>}
              <p class="muted small c-rules">{t('Circles are for kind words. Anything hateful, abusive or sexual can be reported, and it’s removed along with whoever shared it.')}</p>
              <div class="c-row">
                <button class="c-btn primary" disabled={busy || !name.trim() || !me.trim()} onClick={() => create()}>{busy ? t('Making…') : door && canLead ? t('Make Open door circle') : t('Make circle')}</button>
                <button class="c-btn" onClick={() => setMaking(false)}>{t('Cancel')}</button>
              </div>
              {lead !== 'yes' && <AskToLead lead={lead} onAsked={setLead} />}
            </div>
          ) : joining ? <JoinCode onCancel={() => setJoining(false)} /> : (
            <div class="c-row c-two">
              <button class="c-btn primary" onClick={() => setJoining(true)}>{t('Enter a code')}</button>
              <button class="c-btn" onClick={startForm}>{t('New circle')}</button>
            </div>
          )}
          {!joining && !making && !arranging && <PasteInvite />}
        </>}
      {msg && <p class="note small">{msg} {!needCode && <button class="link" onClick={() => load()}>{t('Try again')}</button>}</p>}
      {!arranging && <div class="c-foot">
        {key
          ? <><p class="c-key"><code>{key.replace(/-/g, '-​')}</code></p>
            <p><button class="link small" onClick={() => copyText(key).then(() => setMsg(t('Copied.')), () => {})}>{t('Copy')}</button></p>
            <p class="muted small">{t('Only needed on a device whose passkey can’t unlock your circles. Keep it private: it opens your circles and your synced prayers.')}</p></>
          : <button class="link small" onClick={() => accountKeyCode().then(k => setKey(k || t('Open a circle on this device first.')))}>{t('Show my key')}</button>}
      </div>}
    </div>
  )
}

/** Checks something every few seconds while shown. */
function useEvery(ms: number, fn: () => Promise<boolean | void>, on: boolean) {
  const f = useRef(fn)
  f.current = fn
  useEffect(() => {
    if (!on) return
    let stop = false, t = 0
    const tick = async () => { if (stop) return; const done = await f.current().catch(() => false); if (!done && !stop) t = window.setTimeout(tick, ms) }
    t = window.setTimeout(tick, ms)
    return () => { stop = true; clearTimeout(t) }
  }, [on, ms])
}

const spaced = (code: string) => `${code.slice(0, 3)} ${code.slice(3)}`

/** A member's side of joining with a code: the code, then "Let them in?". */
function ShowCode({ circle, onDone, onAllowed }: { circle: string; onDone: () => void; onAllowed: () => void }) {
  const [code, setCode] = useState<{ code: string; expires: number }>()
  const [ask, setAsk] = useState<{ label: string; match: string; pub: string }>()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [done, setDone] = useState(false)
  useEffect(() => { makeCode(circle).then(setCode, e => setMsg(message(e))) }, [circle])
  useEvery(2500, async () => {
    if (!code) return
    if (Date.now() > code.expires) { doneWithCode(circle); setMsg(t('This code has expired.')); return true }
    const a = await codeAsk(circle, code.code)
    if (a) { setAsk(a); return true }
  }, !!code && !ask && !done && !msg)
  const close = () => { if (code && !done) dropCode(circle, code.code); onDone() }
  const allow = async () => {
    setBusy(true); setMsg('')
    try { await allowCode(circle, code!.code, ask!.pub); doneWithCode(circle); setDone(true); onAllowed() } catch (e) { setMsg(message(e)) } finally { setBusy(false) }
  }
  return (
    <div class="c-card c-codebox">
      {done ? <>
        <p class="c-card-title">{t('They’re in')}</p>
        <p class="muted small">{t('They’ll show up here as soon as their phone finishes joining.')}</p>
        <button class="c-btn primary" onClick={onDone}>{t('Done')}</button>
      </> : ask ? <>
        <p class="c-card-title">{t('Let their {device} in?', { device: t(ask.label) })}</p>
        <p class="muted small">{t('Only if their screen shows these same digits:')}</p>
        <p class="c-bigcode" aria-label={ask.match.split('').join(' ')}>{ask.match}</p>
        <div class="c-row c-two">
          <button class="c-btn primary" disabled={busy} onClick={allow}>{busy ? t('Letting in…') : t('Allow')}</button>
          <button class="c-btn" disabled={busy} onClick={close}>{t('Not them')}</button>
        </div>
      </> : <>
        <p class="c-card-title">{t('Their code')}</p>
        <p class="c-bigcode" aria-label={code?.code.split('').join(' ')}>{code ? spaced(code.code) : '··· ···'}</p>
        <p class="muted small">{tj('On their phone: Circles → {enter}. Works once, for 15 minutes. Keep this open.', { enter: <strong>{t('Enter a code')}</strong> })}</p>
        <button class="c-btn" onClick={close}>{t('Cancel')}</button>
      </>}
      {msg && <p class="note small">{msg}</p>}
    </div>
  )
}

/** The joining side: type the code, compare four digits, wait for Allow. */
function JoinCode({ onCancel }: { onCancel: () => void }) {
  const nav = useNav()
  const [code, setCode] = useState('')
  const [me, setMe] = useState(lastName)
  const [typed, setTyped] = useState<Typed>()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [needKey, setNeedKey] = useState(false)
  const digits = code.replace(/\D/g, '').slice(0, 6)
  const send = async () => {
    if (digits.length !== 6 || !me.trim()) return
    setBusy(true); setMsg('')
    try { keepName(me.trim()); setTyped(await typeCode(digits)) } catch (e) { setMsg(message(e)) } finally { setBusy(false) }
  }
  const finish = async (key?: string) => {
    const r = await joinWithCode(typed!, me.trim(), key)
    if (r === 'needCode') { setNeedKey(true); return true }
    if (r) { setNeedKey(false); nav.open(r); return true }
    return false
  }
  useEvery(2500, async () => { try { return await finish() } catch (e) { setMsg(message(e)); return true } }, !!typed && !needKey && !msg)
  const cancel = () => { if (typed) stopWaiting(typed); onCancel() }
  if (needKey) return <CodeEntry busy={busy} onCode={k => { setBusy(true); finish(k).catch(e => setMsg(message(e))).finally(() => setBusy(false)) }}
    onCancel={cancel} onApproved={() => finish()} />
  return (
    <div class="c-card c-codebox">
      {typed ? <>
        <p class="c-card-title">{t('Ask them to tap Allow')}</p>
        <p class="muted small">{t('Their screen shows these same digits:')}</p>
        <p class="c-bigcode" aria-label={typed.match.split('').join(' ')}>{typed.match}</p>
        <p class="muted small">{t('Waiting for them…')}</p>
        <button class="c-btn" onClick={cancel}>{t('Cancel')}</button>
      </> : <>
        <p class="c-card-title">{t('Enter the code')}</p>
        <input class="c-code-input" value={digits} inputMode="numeric" autoComplete="one-time-code" maxLength={7} placeholder="000000"
          aria-label={t('The 6-digit code')} onInput={e => { setCode((e.target as HTMLInputElement).value); setMsg('') }} />
        <label class="c-label">{t('Your name')}<input value={me} maxLength={40} placeholder={t('How the others will see you')} onInput={e => setMe((e.target as HTMLInputElement).value)} /></label>
        <div class="c-row c-two">
          <button class="c-btn primary" disabled={busy || digits.length !== 6 || !me.trim()} onClick={send}>{busy ? t('Checking…') : t('Join')}</button>
          <button class="c-btn" onClick={cancel}>{t('Cancel')}</button>
        </div>
      </>}
      {msg && <p class="note small">{msg}</p>}
    </div>
  )
}

/** An invite link opened somewhere else (say in Safari, while you read in
 *  the app on your Home Screen) can be pasted here instead. */
function PasteInvite() {
  const nav = useNav()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [msg, setMsg] = useState('')
  const use = (s: string) => {
    const l = parseInviteLink(s)
    if (l) { nav.away(); go(`join?${l.door ? 'd' : 'i'}=${l.i}&k=${l.k}`) }
    else setMsg(t('That isn’t a whole invite link. Copy it again from the message.'))
  }
  const paste = async () => {
    try { const s = await navigator.clipboard.readText(); setText(s); use(s) } catch { setOpen(true) }
  }
  if (!open) return <p class="c-paste"><button class="link small" onClick={() => { setOpen(true); paste() }}>{t('Have an invite link? Paste it')}</button></p>
  return (
    <div class="c-row c-paste">
      <input class="c-code" value={text} placeholder={t('Paste the invite link')} onInput={e => { setText((e.target as HTMLInputElement).value); setMsg('') }}
        autoComplete="off" autoCorrect="off" autoCapitalize="none" spellcheck={false} />
      <button class="c-btn" disabled={!text.trim()} onClick={() => use(text)}>{t('Open')}</button>
      {msg && <p class="note small">{msg}</p>}
    </div>
  )
}

// A phone's browser, not the app on its Home Screen. Links always open
// there (an iPhone never opens one in a Home Screen app), and the two keep
// separate accounts, so joining here would leave the app outside the circle.
// Not inside a store app (the Huawei and Amazon app is its own WebView, never
// "standalone"): there the invite already opened in the app.
const inBrowser = () => !((navigator as { standalone?: boolean }).standalone === true || matchMedia('(display-mode: standalone)').matches)
  && !inOtherApp() && matchMedia('(pointer: coarse)').matches

function OpenInApp() {
  const [copied, setCopied] = useState(false)
  return (
    <div class="c-card">
      <p><strong>{t('Have My Quiet Bible on your Home Screen?')}</strong> {t('Open this invite there, so you join with the account you already use:')}</p>
      <p class="small">{tj('Copy it, open the app, then Circles → {paste}.', { paste: <strong>{t('Have an invite link? Paste it')}</strong> })}</p>
      <button class="c-btn primary" onClick={() => copyText(location.href).then(() => setCopied(true), () => {})}>{copied ? t('Copied: now open the app') : t('Copy invite')}</button>
      <p class="muted small">{t('No app yet? Join right here below.')}</p>
    </div>
  )
}

function Join({ id, secret, door = false }: { id: string; secret: string; door?: boolean }) {
  const [invite, setInvite] = useState<Invite>()
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [needCode, setNeedCode] = useState(false)
  const [me, setMe] = useState(lastName)
  useEffect(() => {
    if (!id || !secret) { setMsg(t('This invite link is incomplete. Ask for it to be sent again.')); return }
    readInvite(id, secret, door).then(async i => {
      if (!i.already) { setInvite(i); return }
      await openInvited(id, i, lastName() || t('Me'))
      toSheet({ id: i.circle, name: i.name })
    }, e => setMsg(message(e)))
  }, [id, secret, door])
  const join = async (code?: string) => {
    if (!invite || !me.trim()) return
    setBusy(true); setMsg('')
    try {
      keepName(me.trim())
      const r = await joinCircle(id, invite, me.trim(), code)
      if (r === 'needCode') { setNeedCode(true); return }
      toSheet({ id: invite.circle, name: invite.name })
    } catch (e) { setMsg(message(e)) } finally { setBusy(false) }
  }
  return (
    <div class="circles">
      <h1>{door ? t('Come in') : t('Join a circle')}</h1>
      {inBrowser() && invite && !needCode && <OpenInApp />}
      {invite && (needCode ? <CodeEntry busy={busy} onCode={join} onCancel={() => setNeedCode(false)} onApproved={() => join()} /> : (
        <div class="c-card">
          <p>{invite.by ? tj('{name} invited you to {circle}', { name: <strong>{invite.by}</strong>, circle: <strong>{invite.name}</strong> }) : tj('You’re invited to {circle}', { circle: <strong>{invite.name}</strong> })}
            <span class="muted"> · {invite.door ? t('Open door') : tn(invite.members, '{n} person', '{n} people')}</span></p>
          {invite.door
            ? <p class="muted small">{t('{name} shares verses and prayers here. You can pray along with 🙏 and send {name} a prayer request that only {name} can read. Nobody else in the circle sees you or what you send.', { name: invite.by || t('The leader') })}</p>
            : <p class="muted small">{t('A private circle to read the word and pray together. You’ll see what they share, and they’ll see only what you choose to share, one tap at a time. Everything is encrypted: not even the server can read it.')}</p>}
          <p class="muted small c-rules">{t('Circles are for kind words. Anything hateful, abusive or sexual can be reported, and it’s removed along with whoever shared it.')}</p>
          {!loadAccount() ? <SignIn joining /> : <>
            <label class="c-label">{t('Your name')}<input value={me} maxLength={40} placeholder={invite.door && invite.by ? t('How {name} will see you', { name: invite.by }) : t('How the others will see you')} onInput={e => setMe((e.target as HTMLInputElement).value)} /></label>
            <button class="c-btn primary" disabled={busy || !me.trim()} onClick={() => join()}>{busy ? t('Joining…') : t('Join {circle}', { circle: invite.name })}</button>
          </>}
        </div>
      ))}
      {!invite && !msg && <p class="muted">{t('Opening the invite…')}</p>}
      {msg && <p class="note">{msg}</p>}
    </div>
  )
}

// What each circle held when last seen, so one opens with it already in place
// (see warmFeed) instead of as a bare title that fills in a moment later.
const lastFeed = new Map<string, Feed>()
/** How many days each circle showed, for coming back to a post further down. */
const lastLimit = new Map<string, number>()
export const warmFeed = (id: string) => lastFeed.has(id) ? Promise.resolve() : keptFeed(id).then(f => { if (f) lastFeed.set(id, f) })

function CircleView({ id }: { id: string }) {
  const nav = useNav()
  const { settings, update } = useApp()
  const [info, setInfo] = useState(() => lastList?.find(c => c.id === id))
  const [feed, setShown] = useState(() => lastFeed.get(id))
  const setFeed = (f: Feed) => { lastFeed.set(id, f); setShown(f) }
  const [msg, setMsg] = useState('')
  const [invite, setInvite] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [showCode, setShowCode] = useState(false)
  // Let in with a code: look every few seconds (for two minutes at most)
  // until their phone finishes joining, so they show up here on their own.
  const [joining, setJoining] = useState<{ was: number; until: number }>()
  // Back from picking a post's verses on the page: that post, in view.
  const [back] = useState(() => takeCircleBack(id))
  const [page, setPage] = useState<'shared' | 'requests' | 'newcomers' | 'people' | undefined>(back ? 'shared' : undefined)
  const [limit, setShowing] = useState(() => back ? lastLimit.get(id) ?? PAGE : PAGE)
  const setLimit = (f: (n: number) => number) => setShowing(n => { const m = f(n); lastLimit.set(id, m); return m })
  // Days opened or folded by hand; the rest follow the rule (the latest open).
  const [dayOpen, setDayOpen] = useState<Record<number, boolean>>({})
  // What came in since you last looked shows first, marked, until you next
  // come back. Looking at it clears the dot.
  const [since] = useState(() => seenAt(id))
  // The name as it is now (someone in the circle may have changed it).
  const named = (name: string) => {
    setInfo(i => i ? { ...i, name } : { id, name, members: 0 })
    if (nav.sheet) nav.open({ id, name })
  }
  const load = () => loadFeed(id).then(f => {
    setFeed(f); setMsg(''); markSeen(id, newsIn(f, 0).latest, true); clearNotifications(id).catch(() => {})
    if (f.name && f.name !== info?.name) named(f.name)
  }, e => setMsg(message(e)))
  useEffect(() => {
    keptCircles().then(cs => setInfo(cs.find(c => c.id === id)))
    const kept = lastFeed.get(id)
    if (kept) markSeen(id, newsIn(kept, 0).latest)
    else keptFeed(id).then(f => { if (f) { setFeed(f); markSeen(id, newsIn(f, 0).latest) } })
    load()
    const back = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', back)
    // Prayed for a request here, from the prayer screen: show it at once.
    addEventListener(ASK_PRAYED, load)
    return () => { document.removeEventListener('visibilitychange', back); removeEventListener(ASK_PRAYED, load) }
  }, [id])
  useEvery(2500, async () => {
    if (!joining || Date.now() > joining.until) { setJoining(undefined); return true }
    const f = await loadFeed(id)
    setFeed(f)
    if (f.members.length > joining.was) { setJoining(undefined); setShowCode(false); return true }
  }, !!joining)
  useEffect(() => { if (info) document.title = `${info.name} · My Quiet Bible` }, [info])

  // One tap: make the link and open the share sheet. If the phone says the
  // tap was too long ago (Safari does, after a slow network), the button
  // turns into "Send invite link" and the next tap sends it at once.
  const sendInvite = async (link: string) => {
    const text = inviteMessage([
      info?.name ? t('Come read the word and pray with “{circle}” in My Quiet Bible. This private link is just for you: it works once, for 7 days.', { circle: info.name })
        : t('Come read the word and pray with my circle in My Quiet Bible. This private link is just for you: it works once, for 7 days.'),
      t('Already have My Quiet Bible? Copy this link and paste it in Circles there.'),
    ], link)
    if (canShare) {
      // The link is in the text, not a separate url: see inviteMessage.
      try { await navigator.share({ title: 'My Quiet Bible', text }); setSent(true) } catch (e) {
        if ((e as Error).name !== 'AbortError') setInvite(link)
      }
    } else await copyText(link).then(() => { setSent(true); setMsg(t('Invite link copied. Paste it in a message to the person you’re inviting.')) }, () => setInvite(link))
  }
  const makeInvite = async () => {
    setBusy(true); setMsg(''); setSent(false)
    try { const link = await inviteLink(id); setInvite(link); await sendInvite(link) } catch (e) { setMsg(message(e)) } finally { setBusy(false) }
  }
  // The card opens at the very bottom of the page: bring all of it into view,
  // red button included, instead of leaving only Stay on screen.
  const leaveCard = useRef<HTMLDivElement>(null)
  useEffect(() => { if (leaving) leaveCard.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [leaving])
  const leave = async () => {
    setBusy(true)
    try {
      await leaveCircle(id)
      if (settings.shareStreaks.includes(id)) update({ shareStreaks: settings.shareStreaks.filter(x => x !== id) })
      nav.open()
    } catch (e) { setMsg(message(e)); setBusy(false) }
  }
  const nameOf = (mid: string) => mid === feed?.me ? t('You') : feed?.members.find(m => m.mid === mid)?.name ?? t('Someone who left')
  const fav = settings.version
  const news = feed ? newsIn(feed, since).items : undefined
  // A few days at a time, then a clear end: never an endless stack.
  const waiting = feed && !feed.door ? waitingFor(feed) : []
  const { days, more } = feed ? byDay(feed.items.filter(i => !waiting.includes(i)), news!, limit, dayAt) : { days: [], more: false }
  // Open door: you lead it, or you're one of the many who came in.
  const door = feed?.door
  const leading = !!door && door.lead === feed?.me
  const guest = !!door && !leading
  const leader = door ? nameOf(door.lead) : ''
  // A circle with only you in it starts on People, where the invite is.
  const tab = page ?? (feed && !guest && feed.members.length < 2 && !feed.items.length ? 'people' : 'shared')

  const sharedList = feed && <>
    {!door && <AskCircle circle={id} name={info?.name ?? t('this circle')} onSent={load} />}
    {/* Requests you haven't prayed for wait here, gently, until you do. */}
    {waiting.length > 0 && (
      <section class="c-day c-day-new c-waiting">
        <h3 class="c-day-name">{t('Ready for your prayer')}</h3>
        <ol class="c-feed">{waiting.map(item => <Item circle={id} item={item} mine={false} me={feed.me} nameOf={nameOf} fav={fav} onChange={load} news={news!.get(item.id)} others={askedOf(feed, item).others} earlier={earlierAsks(feed, item)} sentBack={sentBackIn(feed, item.id)} reBy={item.body.k === 'prayer' && item.body.re ? feed.items.find(x => x.id === (item.body as { re?: string }).re)?.by : undefined} circleName={info?.name} back={back?.item === item.id ? back : undefined} />)}</ol>
      </section>
    )}
    {!feed.items.length && <p class="muted c-empty">{guest ? t('Nothing shared yet. When {name} shares a verse or a prayer, it shows here.', { name: leader })
      : t('Nothing shared yet. While reading, select verses and tap Circle to share them, as a bookmark, or with your note. Prayers share from Your prayers.')}</p>}
    {/* Each day is one row, as in Your prayers, and a tap opens or folds
        it. What's new is always open; with nothing new, the latest day is. */}
    {days.map((d, i) => {
      const isOpen = d.day === 'new' || (dayOpen[d.day] ?? (i === 0 || (!!back && d.items.some(x => x.id === back.item))))
      const by = [...new Set(d.items.map(x => x.by))].map(nameOf).join(', ')
      return (
        <section class={'c-day' + (d.day === 'new' ? ' c-day-new' : '')}>
          {d.day === 'new' ? <h3 class="c-day-name">{t('New since you last looked')}</h3> : (
            <h3 class="c-day-fold"><button aria-expanded={isOpen} onClick={() => setDayOpen({ ...dayOpen, [d.day]: !isOpen })}>
              <strong>{dayName(d.day)}</strong>
              <span class="c-day-sum"><span class="muted">{by}</span>{d.items.slice(0, 6).map(x => <KindSign k={x.body.k} tone={settings.prayTone} size={16} />)}</span>
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" class={isOpen ? 'open' : ''}><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" /></svg>
            </button></h3>
          )}
          {isOpen && (
            <ol class="c-feed">
              {d.items.map(item => <Item circle={id} item={item} mine={item.by === feed.me} me={feed.me} nameOf={nameOf} fav={fav} onChange={load} news={news!.get(item.id)} door={door} others={item.body.k === 'ask' ? askedOf(feed, item).others : undefined} earlier={earlierAsks(feed, item)} sentBack={sentBackIn(feed, item.id)} circleName={info?.name} back={back?.item === item.id ? back : undefined} />)}
            </ol>
          )}
        </section>
      )
    })}
    {more
      ? <button class="c-btn c-earlier" onClick={() => setLimit(n => n + PAGE)}>{t('Show earlier days')}</button>
      : feed.items.length > 0 && <p class="c-end">{t('That’s everything shared in {circle}.', { circle: info?.name ?? t('this circle') })}</p>}
  </>

  // Leaving: an Open door circle's leader closes it for everyone; the
  // others just go (and can come back while the door is open).
  const leaveDoor = door && (leaving
    ? <SureCard title={leading ? t('Close {circle} for everyone?', { circle: info?.name ?? t('this circle') }) : t('Leave {circle}?', { circle: info?.name ?? t('this circle') })}
      said={leading ? t('Everything shared here and every prayer request is removed, and everyone in it is let go. This can’t be undone.')
        : t('Your prayer requests here are removed. You can come back with the Open door link while it’s open.')}
      del={busy ? t('Leaving…') : leading ? t('Close it for everyone') : t('Leave')} keep={t('Stay')} busy={busy} onDelete={leave} onKeep={() => setLeaving(false)} />
    : <button class="link small" onClick={() => setLeaving(true)}>{leading ? t('Close this circle') : t('Leave this circle')}</button>)

  // Open door, for everyone but its leader: the same Shared tab the leader
  // has, and a Requests tab with their own prayer requests and the rest.
  if (feed && guest) return (
    <div class="circles c-door-guest">
      {!nav.sheet && <h1><button class="settings-back" onClick={() => nav.open()}><BackIcon class="back-ico" /> {info?.name ?? t('Circle')}</button></h1>}
      <div class="seg c-tabs" role="tablist">
        <button role="tab" aria-selected={tab !== 'requests'} class={tab !== 'requests' ? 'on' : ''} onClick={() => setPage('shared')}>{t('Shared')}</button>
        <button role="tab" aria-selected={tab === 'requests'} class={tab === 'requests' ? 'on' : ''} onClick={() => setPage('requests')}>{t('Requests')}</button>
      </div>
      {msg && <p class="note small">{msg}</p>}
      {tab === 'requests' ? <>
        {door?.remnant && <GraduateInvite circle={id} me={feed.me} myName={feed.members.find(m => m.mid === feed.me)?.name ?? ''} leader={leader} />}
        <p class="muted small c-door-line">{t('An Open door circle led by {name}', { name: leader })}</p>
        <AskPrayer circle={id} door={door!} leader={leader} feed={feed} />
        <Notify circle={id} name={info?.name} />
        <div class="c-foot c-guest-end" ref={leaveCard}>{leaveDoor}{!leaving && <StartOwn />}</div>
      </> : sharedList}
    </div>
  )

  return (
    <div class="circles">
      {!nav.sheet && <h1><button class="settings-back" onClick={() => nav.open()}><BackIcon class="back-ico" /> {info?.name ?? t('Circle')}</button></h1>}
      {feed && (
        <div class="seg c-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'shared'} class={tab === 'shared' ? 'on' : ''} onClick={() => setPage('shared')}>{t('Shared')}</button>
          {leading && <button role="tab" aria-selected={tab === 'requests'} class={tab === 'requests' ? 'on' : ''} onClick={() => setPage('requests')}>{t('Requests')}</button>}
          {feed.remnant && <button role="tab" aria-selected={tab === 'newcomers'} class={tab === 'newcomers' ? 'on' : ''} onClick={() => setPage('newcomers')}>{t('Newcomers')}</button>}
          <button role="tab" aria-selected={tab === 'people'} class={tab === 'people' ? 'on' : ''} onClick={() => setPage('people')}>{t('People')}</button>
        </div>
      )}
      {msg && <p class="note small">{msg}</p>}
      {feed && leading && tab === 'requests' && <>
        <RemnantCard circle={id} door={door!} doorName={info?.name ?? ''} me={feed.members.find(m => m.mid === feed.me)?.name ?? ''} />
        <LeaderRequests circle={id} door={door!} nameOf={nameOf} />
      </>}
      {feed && leading && tab === 'people' && <>
        <DoorLink circle={id} door={door!} name={info?.name ?? ''} onChange={load} />
        <Notify circle={id} name={info?.name} />
        <DoorPeople circle={id} door={door!} feed={feed} onChange={load} />
        <Rename circle={id} name={info?.name ?? ''} onDone={named} />
        <div class="c-foot" ref={leaveCard}>{leaveDoor}</div>
      </>}
      {feed && !door && tab === 'people' && <>
        <p class="c-members">{feed.members.map(m => m.mid === feed.me ? t('You') : m.name).join(', ')}</p>
        {feed.remnant && <RemnantWaiting circle={id} feed={feed} />}
        <Notify circle={id} name={info?.name} />
        <StreakBoard circle={id} name={info?.name} feed={feed} onChange={load} />
        <Blocking circle={id} feed={feed} onChange={load} />
        {showCode ? <ShowCode circle={id} onDone={() => { setShowCode(false); load() }} onAllowed={() => setJoining({ was: feed?.members.length ?? 1, until: Date.now() + 120_000 })} /> : (
          <div class="c-card">
            <p class="c-card-title">{t('Invite someone')}</p>
            <div class="c-row c-two">
              <button class="c-btn primary" onClick={() => { setMsg(''); setPage('people'); setShowCode(true) }}>{t('Show a code')}</button>
              {invite && !sent
                ? <button class="c-btn" onClick={() => sendInvite(invite)}>{canShare ? t('Send the link') : t('Copy the link')}</button>
                : <button class="c-btn" disabled={busy} onClick={makeInvite}>{busy ? t('Making link…') : t('Send a link')}</button>}
            </div>
            <p class="muted small">{sent ? t('Link sent.') + ' ' : ''}{t('A code is for someone beside you or on a call. A link works from far away, once, for 7 days.')}</p>
          </div>
        )}
        <Rename circle={id} name={info?.name ?? ''} onDone={named} />
        <div class="c-foot">
          {leaving
            ? <div class="confirm-card danger" role="alertdialog" aria-labelledby="leave-title" ref={leaveCard}>
              <p id="leave-title" class="confirm-title"><strong>{t('Leave {circle}?', { circle: info?.name ?? t('this circle') })}</strong></p>
              <p>{t('What you shared here is removed for everyone. To come back, ask someone in it for a new invite.')}</p>
              <div class="confirm-buttons">
                <button class="leave-confirm" disabled={busy} onClick={leave}>{busy ? t('Leaving…') : t('Leave and remove what I shared')}</button>
                <button disabled={busy} onClick={() => setLeaving(false)}>{t('Stay')}</button>
              </div>
            </div>
            : <button class="link small" onClick={() => setLeaving(true)}>{t('Leave this circle')}</button>}
        </div>
      </>}
      {feed?.remnant && tab === 'newcomers' && <NewcomerRequests circle={id} remnant={feed.remnant} />}
      {feed && tab === 'shared' && sharedList}
    </div>
  )
}

/** The circle's name, which anyone in it can change for everyone. */
function Rename({ circle, name, onDone }: { circle: string; name: string; onDone: (name: string) => void }) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(name)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const save = async (e: Event) => {
    e.preventDefault()
    const next = value.trim()
    if (!next || next === name) { setEditing(false); return }
    setBusy(true); setErr('')
    try { await renameCircle(circle, next); onDone(next); setEditing(false) } catch (e) {
      setErr(navigator.onLine === false ? t('You’re offline. Try again once you’re connected.') : message(e))
    } finally { setBusy(false) }
  }
  return (
    <div class="c-card c-rename">
      {editing ? (
        <form onSubmit={save}>
          <label class="c-label">{t('Name of the circle')}<input value={value} maxLength={60} autoFocus onInput={e => setValue((e.target as HTMLInputElement).value)} /></label>
          <p class="muted small">{t('Everyone in the circle will see the new name.')}</p>
          <div class="c-row c-two">
            <button type="button" class="c-btn" onClick={() => { setEditing(false); setValue(name); setErr('') }}>{t('Cancel')}</button>
            <button class="c-btn primary" disabled={busy || !value.trim()}>{busy ? t('Saving…') : t('Save name')}</button>
          </div>
        </form>
      ) : (
        <div class="c-rename-row">
          <span class="c-rename-text"><span class="muted small">{t('Circle name')}</span><strong>{name || t('Circle')}</strong></span>
          <button class="c-btn" onClick={() => { setValue(name); setEditing(true) }}>{t('Rename')}</button>
        </div>
      )}
      {err && <p class="note small">{err}</p>}
    </div>
  )
}

/** How many things show at first, and each time you ask for earlier days. */
const PAGE = 8

/** "Today", "Yesterday", or the day itself. */
function dayName(day: number) {
  const today = dayOf(Date.now())
  if (day === today) return t('Today')
  if (day === dayOf(today - 12 * 3600e3)) return t('Yesterday')
  return new Date(day).toLocaleDateString(locale(), { weekday: 'long', month: 'long', day: 'numeric', ...(new Date(day).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) })
}

/** Notifications for this circle, on this phone: one big switch. They say
 *  only "Something new in Family", never what, and put no number on the icon. */
function Notify({ circle, name = t('this circle') }: { circle: string; name?: string }) {
  const [support, setSupport] = useState(pushSupport)
  const [on, setOn] = useState(() => pushOn(circle))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [test, setTest] = useState<'' | 'sending' | 'sent' | string>('')
  const sendTest = async () => {
    setTest('sending')
    try {
      const r = await testPush(circle)
      setTest(r.sent ? 'sent' : t('Not delivered ({why}).', { why: r.why }))
    } catch (e) { setTest(navigator.onLine === false ? t('You’re offline. Try again once you’re connected.') : message(e)) }
  }
  // The server's key, fetched now, so the tap can go straight to the phone's question.
  useEffect(() => { if (support === 'ok' && !on) prepareKey().catch(() => {}) }, [])
  if (support === 'no') return null
  const toggle = async () => {
    // Started before anything else: an iPhone only asks "Allow
    // notifications?" straight from a tap.
    const doing = on ? turnOff(circle) : turnOn(circle)
    setBusy(true); setErr('')
    try { await doing; setOn(!on) } catch (e) {
      setSupport(pushSupport())
      setErr(navigator.onLine === false ? t('You’re offline. Try again once you’re connected.') : message(e))
    } finally { setBusy(false) }
  }
  return (
    <div class="c-card c-notify">
      {support === 'install' ? <>
        <p class="c-notify-head"><BellIcon class="c-notify-ico" /> <strong>{t('Notifications')}</strong></p>
        <p class="small">{tj('On iPhone, notifications only work once My Quiet Bible is on your Home Screen. Tap Share, then {add}, and open My Quiet Bible from there. Then turn them on here.', { add: <strong>{t('Add to Home Screen')}</strong> })}</p>
      </> : support === 'old' ? <>
        <p class="c-notify-head"><BellIcon class="c-notify-ico" /> <strong>{t('Notifications')}</strong></p>
        <p class="small">{t('Notifications need iOS 16.4 or newer. Update your iPhone in Settings → General → Software Update to turn them on.')}</p>
      </> : support === 'blocked' && !on ? <>
        <p class="c-notify-head"><BellIcon class="c-notify-ico" /> <strong>{t('Notifications')}</strong></p>
        <p class="small">{blockedHelp()} {t('Then come back and turn them on here.')}</p>
      </> : (
        <button class="c-switch-row" role="switch" aria-checked={on} disabled={busy} onClick={toggle}>
          <BellIcon class="c-notify-ico" />
          <span class="c-switch-text">
            <strong>{busy ? (on ? t('Turning off…') : t('Turning on…')) : t('Notify me')}</strong>
            <span class="muted small">{on
              ? t('On for this phone: a quiet notice when there’s something new in {circle}. It never shows what was shared.', { circle: name })
              : t('A quiet notice on this phone when someone in {circle} shares, replies, or prays with you.', { circle: name })}</span>
          </span>
          <span class={'c-switch' + (on ? ' on' : '')} aria-hidden="true"><span /></span>
        </button>
      )}
      {on && !busy && support === 'ok' && (
        <p class="small c-notify-test">
          <button class="link" disabled={test === 'sending'} onClick={sendTest}>{t('Send a test notice')}</button>
          {test && test !== 'sending' && <span class="muted"> {test === 'sent' ? t('Sent. It should arrive in a few seconds.') : test}</span>}
        </p>
      )}
      {err && <p class="note small">{err}</p>}
    </div>
  )
}

/** Streaks, for those in the circle who chose to show them: days in a row
 *  reading and praying, longest first. Yours shows live from this device. */
function StreakBoard({ circle, name, feed, onChange }: { circle: string; name?: string; feed: Feed; onChange: () => void }) {
  const { settings, update } = useApp()
  const days = useDays()
  const on = settings.shareStreaks.includes(circle)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const toggle = async () => {
    setBusy(true); setErr('')
    try {
      await shareStreak(circle, feed.me, !on)
      update({ shareStreaks: on ? settings.shareStreaks.filter(x => x !== circle) : [...settings.shareStreaks, circle] })
      onChange()
    } catch (e) { setErr(navigator.onLine === false ? t('You’re offline. Try again once you’re connected.') : message(e)) } finally { setBusy(false) }
  }
  const rows = feed.members
    .map(m => m.mid === feed.me ? (on ? { name: t('You'), me: true, ...streaks(days) } : undefined) : m.streak ? { name: m.name, me: false, ...streaks(m.streak) } : undefined)
    .filter(r => !!r)
    .sort((a, b) => b.read + b.pray - a.read - a.pray)
  const others = rows.filter(r => !r.me).length
  return (
    <div class="c-card c-streaks">
      {rows.length > 0 && (
        <ul class="c-streak-list" aria-label={t('Streaks')}>
          {rows.map(r => (
            <li class={r.me ? 'me' : ''}>
              <strong>{r.name}</strong>
              <span title={t('Days in a row reading')}>📖 {r.read}{r.readToday && <span class="streak-check" aria-label={t(', today')}>✓</span>}</span>
              <span title={t('Days in a row praying')}>🙏 {r.pray}{r.prayToday && <span class="streak-check" aria-label={t(', today')}>✓</span>}</span>
            </li>
          ))}
        </ul>
      )}
      <label class="c-streak-toggle">
        <input type="checkbox" checked={on} disabled={busy} onChange={toggle} />
        <span>{name ? t('Show my streaks to {circle}', { circle: name }) : t('Show my streaks to this circle')}
          <span class="muted small"> · {on
            ? others ? t('Days in a row reading and praying, and whether you have today. Nothing else.') : t('Others see theirs here once they turn this on too.')
            : others ? t('See how each other is doing, and keep each other going.') : t('They’ll see how many days in a row you’ve read and prayed. Nothing else.')}</span>
        </span>
      </label>
      {err && <p class="note small">{err}</p>}
    </div>
  )
}

/** Prayers sent back to a request this session, before the circle catches up. */
const sentBackNow = new Set<string>()
/** You already sent a prayer back for this request: one of your prayers in
 *  the circle answers it. Then the Send button never shows again. */
const sentBackIn = (feed: { me: string; items: FeedItem[] }, item: string) =>
  sentBackNow.has(item) || feed.items.some(x => x.by === feed.me && x.body.k === 'prayer' && (x.body as { re?: string }).re === item)

function Item({ circle, item, mine, me, nameOf, fav, onChange, news, door, others, circleName, earlier = [], back, reBy, sentBack }: {
  circle: string; item: FeedItem; mine: boolean; me: string; nameOf: (mid: string) => string; fav: string; onChange: () => void
  /** a prayer request: everyone it waits on (all but the one who asked) */
  others?: string[]
  circleName?: string
  /** a prayer sent back for someone's request: who asked */
  reBy?: string
  /** a request you already sent a prayer back for */
  sentBack?: boolean
  /** Asked again: the same request's earlier rounds, to show who prayed before */
  earlier?: FeedItem[]
  /** what's new on it since you last looked */
  news?: News
  /** an Open door circle: 🙏 shows as a count, and only its leader writes back */
  door?: Door
  /** back from picking its verses on the page: it comes into view, lit a moment */
  back?: CircleSpot
}) {
  const { marks, setMarks, settings } = useApp()
  const here = useRef<HTMLLIElement>(null)
  const [lit, setLit] = useState(!!back)
  useEffect(() => {
    if (!back) return
    // Once the circle card has opened; the card scrolls, never the page behind it.
    const go = setTimeout(() => {
      const el = here.current, box = el?.closest('.pray-list')
      if (!el) return
      if (!box) return el.scrollIntoView({ block: 'center' })
      // Below the card's own title bar, which stays on top.
      const r = el.getBoundingClientRect(), b = box.getBoundingClientRect(), head = box.querySelector('.pray-head')?.getBoundingClientRect().height ?? 0
      box.scrollTop += r.top - b.top - head - Math.max(16, (b.height - head - r.height) / 2)
    }, 350)
    const off = setTimeout(() => setLit(false), 2800)
    return () => { clearTimeout(go); clearTimeout(off) }
  }, [])
  const b = item.body
  // Your own 🙏 and reactions show the moment you tap; the circle catches up.
  const [tapped, setTapped] = useState<{ prayed?: boolean; reacts?: Reaction[]; answered?: number }>({})
  useEffect(() => setTapped({}), [item])
  // Just prayed for it on the prayer screen: shown at once, the circle catches up.
  const justNow = b.k === 'ask' ? prayedNowFor(item.id) : undefined
  const prayed = tapped.prayed ?? (item.amens.includes(me) || (!!justNow && !mine))
  const amens = prayed === item.amens.includes(me) ? item.amens : prayed ? [...item.amens, me] : item.amens.filter(m => m !== me)
  const reacts: Record<string, Reaction[]> = Object.fromEntries(Object.entries(item.reacts ?? {}).map(([m, x]) => [m, x.e]))
  if (tapped.reacts) reacts[me] = tapped.reacts
  const myReacts = reacts[me] ?? []
  const emoji = (r: Reaction | 'pray') => reactEmoji(r, settings.prayTone)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  // React's emojis, popped up over the card; ⋯ and what it holds.
  const [pop, setPop] = useState(false)
  const [menu, setMenu] = useState(false)
  const popBox = useRef<HTMLDivElement>(null), menuBox = useRef<HTMLDivElement>(null)
  const held = useRef(false)
  // Held down, React opens at once (as holding 🙏 picks a skin tone).
  const holdToOpen = (open: () => void) => {
    let timer = 0
    const stop = () => clearTimeout(timer)
    return {
      onPointerDown: () => { held.current = false; timer = window.setTimeout(() => { held.current = true; open() }, 380) },
      onPointerUp: stop, onPointerLeave: stop, onPointerCancel: stop,
      onContextMenu: (e: Event) => e.preventDefault(),
    }
  }
  // What opens comes into view, so the emojis are where your eyes are.
  useEffect(() => { if (pop) popBox.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [pop])
  useEffect(() => { if (menu) menuBox.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [menu])
  // A tap anywhere else closes the emojis.
  useEffect(() => {
    if (!pop) return
    const away = (e: PointerEvent) => { if (!(e.target as Element).closest?.('.c-react-at')) setPop(false) }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [pop])
  const [writing, setWriting] = useState(false)
  const [said, setSaid] = useState('')
  const [err, setErr] = useState('')
  const [kept, setKept] = useState('')
  // Reporting the shared thing itself ({}), or one reply on it.
  const [reporting, setReporting] = useState<{ reply?: Reply } | null>(null)
  const act = (fn: () => Promise<unknown>) => async () => {
    setBusy(true); setErr('')
    try { await fn(); onChange() } catch (e) { setErr(message(e)) } finally { setBusy(false) }
  }
  const send = act(async () => { await reply(circle, item.id, said.trim()); setSaid(''); setWriting(false) })
  const tap = (fn: () => Promise<unknown>, undo: () => void) => async () => {
    setErr('')
    try { await fn(); onChange() } catch (e) { undo(); setErr(message(e)) }
  }
  const pray = () => { if (!prayed && b.k === 'ask' && b.help && !mine) tally('fp'); setTapped(x => ({ ...x, prayed: !prayed })); tap(() => amen(circle, item.id, !prayed), () => setTapped(x => ({ ...x, prayed: undefined })))() }
  const toggle = (r: Reaction) => {
    const on = !myReacts.includes(r)
    const next = REACTS.filter(x => x === r ? on : myReacts.includes(x))
    setTapped(x => ({ ...x, reacts: next }))
    tap(() => react(circle, item.id, me, next, on, mine ? { a: answered || undefined, p: selfPrayed || undefined } : {}), () => setTapped(x => ({ ...x, reacts: undefined })))()
  }
  // A prayer request: only the one who asked marks it answered, at any time.
  const answered = tapped.answered ?? answeredAt(item) ?? 0
  const selfPrayed = askerPrayedAt(item) ?? (justNow && mine ? Date.now() : 0)
  const markAnswered = (on: boolean) => {
    const a = on ? Date.now() : 0
    setTapped(x => ({ ...x, answered: a }))
    tap(() => react(circle, item.id, me, myReacts, false, { a: a || undefined, p: selfPrayed || undefined }), () => setTapped(x => ({ ...x, answered: undefined })))()
  }
  // Who gave what, in the order of the buttons; nobody, nothing.
  // On a prayer request, the one who asked shows 🙏 only once they prayed
  // for it themselves, from its prayer screen (a stray 🙏 doesn't count).
  const who = [['pray', b.k === 'ask' ? [...(selfPrayed ? [item.by] : []), ...amens.filter(m => m !== item.by)] : amens] as const, ...REACTS.map(r => [r, Object.keys(reacts).filter(m => reacts[m].includes(r))] as const)].filter(([, ms]) => ms.length)
  // Never the sender's Bible: the reader's own, unless theirs lacks it.
  const shown = usePassage(b.k === 'ask' ? undefined : b.verse, b.k === 'prayer' || b.k === 'ask' ? undefined : { text: b.text, version: b.version, size: b.size })
  // The passage as your Bible numbers it (the Psalms differ in some).
  const verse = shown?.at ?? (b.k === 'ask' ? undefined : b.verse)
  const nav = useNav()
  const open = (v: PrayerVerse) => { nav.away(); go(readPath(shown?.version ?? fav, v.book, v.chapter, v.verses[0])) }
  const ref = (v: PrayerVerse) => <button class="link c-ref" onClick={() => open(v)}>{verseLabel(v)}{shown && <span class="muted small"> ({shown.version})</span>}</button>
  // Keep it as your own: a bookmark, or a copy of the note in your notes.
  const bookmarked = !!verse && verse.verses.every(n => marks[markKey(verse.book, verse.chapter, n)]?.b)
  const bookmark = () => {
    if (!verse) return
    const now = Date.now()
    setMarks(all => {
      const out = { ...all }
      for (const n of verse.verses) { const k = markKey(verse.book, verse.chapter, n); out[k] = tidy({ ...all[k], b: 1, t: now }) }
      return out
    })
    setKept(t('Bookmarked. It’s in your Saved.'))
  }
  const keepNote = () => {
    if (b.k !== 'note' || !verse) return
    setMarks(all => setNote(all, markKey(verse.book, verse.chapter, verse.verses[0]), newNoteId(), `${b.note}\n— ${nameOf(item.by)}`, Date.now(), verse.verses))
    setKept(t('Added to your notes on this verse.'))
  }
  // What was shared, in one word and one sign: a prayer, a bookmark, a note
  // or a verse. Told apart at a glance, before reading anything.
  const kind = b.k === 'ask' ? t('Prayer request') : b.k === 'bookmark' ? t('Bookmark') : b.k === 'note' ? t('Note') : b.k === 'prayer' ? t('Prayer') : t('Verse')
  // One pill for each person: the signs they gave, then their name. Those
  // new since you last looked come first, and stand out.
  const isNew = (m: string) => !!(news?.amens.has(m) || news?.reacts.has(m))
  // Your own request or prayer: its words (a request) and verses can change.
  // Verses are picked on the page, as for Your prayers, then back here.
  // Back from picking them: the edit is open again, as it was, with the verses picked.
  const [editing, setEditing] = useState<{ note: string; verses: PrayerVerse[] } | undefined>(back?.edit)
  const pickFor = (body: Shared, verses: PrayerVerse[], edit?: string) => {
    pickVerses({ verses, from: verses, circle: { id: circle, name: circleName ?? '', item: item.id, body, edit } })
    nav.away()
  }
  const saveEdit = () => editing && act(async () => {
    await editShared(circle, item.id, withVerses({ ...b, note: editing.note.trim() } as Shared, editing.verses)); setEditing(undefined)
  })()
  const givers = [...new Set(who.flatMap(([, ms]) => ms))].sort((x, y) => +isNew(y) - +isNew(x))
    .map(m => ({ m, gave: who.filter(([, ms]) => ms.includes(m)).map(([r]) => r) }))
  // Just two of you in a private circle: the other one is plainly the one
  // who prays, so they're named ("Sam prayed for you"), never "Everyone".
  const pair = !door && others?.length === 1 ? others[0] : undefined
  // Open door: how many pray with it, never who (the leader sees who on People).
  const praying = door ? (door.prayed[item.id] ?? 0) - +item.amens.includes(me) + +prayed : 0
  const guest = !!door && door.lead !== me
  return (
    <li ref={here} class={'c-item c-kind-' + b.k + (news ? ' c-new' : '') + ((door ? praying : who.length) ? ' c-reacted' : '') + (lit ? ' back-lit' : '') + (b.k === 'ask' && b.help && !answered ? ' c-help-item' : '')}>
      {door && praying > 0 && (
        <ul class="c-on-top" aria-label={t('Reactions')}>
          <li class={'c-pill' + (news?.amens.size ? ' new' : '')} aria-label={tn(praying, '{n} praying', '{n} praying')}>
            <span class="c-pill-emoji" aria-hidden="true">{emoji('pray')}</span><span class="c-pill-name" aria-hidden="true">{praying}</span>
          </li>
        </ul>
      )}
      {/* What the circle gave back sits on the card's top edge: each sign
          with who gave it. Never a line of words that reads like the sharer. */}
      {!door && who.length > 0 && (
        <ul class="c-on-top" aria-label={t('Reactions')}>
          {givers.map(({ m, gave }) => (
            <li class={'c-pill' + (isNew(m) ? ' new' : '')}>
              {gave.map(r => <>
                <span class="c-pill-emoji" role="img" aria-label={r === 'pray' ? t('Praying') : REACT_WORDS[r]()}>{emoji(r)}</span>
                {/* Asked again: prayed for it before too, so 🙏×2, ×3… */}
                {r === 'pray' && earlier.length > 0 && prayedBefore(earlier, m) > 0 && <span class="c-pill-times">×{prayedBefore(earlier, m) + 1}</span>}
              </>)}
              <span class="c-pill-name">{nameOf(m)}</span>
            </li>
          ))}
        </ul>
      )}
      <div class="c-item-head">
        <span class={'c-kind c-kind-' + b.k} aria-hidden="true">
          <KindSign k={b.k} tone={settings.prayTone} />
        </span>
        <div class="c-item-who">
          <p class="c-item-by"><strong>{nameOf(item.by)}</strong>{news?.item && <span class="c-new-tag">{t('New')}</span>}</p>
          <p class="c-item-what"><span class="c-item-kind">{kind}</span><span class="muted"> · {when(dayAt(item), !!news || dayOf(dayAt(item)) !== dayOf(item.at))}{(b.k === 'ask' || b.k === 'prayer') && b.edited ? ` · ${t('Edited')}` : ''}</span></p>
        </div>
      </div>
      {b.k === 'ask' ? <>
        {/* Your own Pray for me says loudly who carried you: not the
            recordings to sit through, just that they prayed. */}
        {b.help && !answered && (mine || !prayed) && (() => {
          const heard = mine ? (others ?? []).filter(m => amens.includes(m)).length : 0
          return <p class="c-help-banner"><AskIcon size={24} /> {!mine ? t('{name} needs your prayer', { name: nameOf(item.by) }) : heard && pair ? t('{name} prayed for you', { name: nameOf(pair) }) : heard ? tn(heard, '{n} person prayed for you', '{n} people prayed for you') : t('Pray for me')}</p>
        })()}
        {b.again && <p class="c-ask-again"><AgainIcon /> {t('Asked again')}</p>}
        {editing ? <div class="c-edit">
          <label class="c-label">{t('What can we pray for?')}
            <textarea rows={3} maxLength={2000} value={editing.note} autoFocus onInput={e => setEditing({ ...editing, note: (e.target as HTMLTextAreaElement).value })} /></label>
          {/* The verses as chips, and + Add a verse right after them on the same line. */}
          <ul class="c-edit-verses">{editing.verses.map(v => (
            <li><span>{verseLabel(v)}</span><button class="c-edit-x" aria-label={t('Remove')} onClick={() => setEditing({ ...editing, verses: editing.verses.filter(x => x !== v) })}><CloseIcon size={18} /></button></li>
          ))}<li class="c-edit-add-at"><button class="c-btn c-edit-add" onClick={() => pickFor({ ...b, note: editing.note.trim() || b.note }, editing.verses, editing.note)}>+ {t('Add a verse')}</button></li></ul>
          <div class="c-row c-two">
            <button class="c-btn" onClick={() => setEditing(undefined)}>{t('Cancel')}</button>
            <button class="c-btn primary" disabled={busy || !editing.note.trim()} onClick={saveEdit}>{busy ? t('Sending…') : t('Save')}</button>
          </div>
        </div> : <>
          <Clamp class="c-note c-note-main c-ask-said" lines={4}>{b.note}</Clamp>
          {b.verses && b.verses.length > 0 && <p class="c-ask-verses">{b.verses.map(v => <AskVerse verse={v} />)}</p>}
        </>}
        <Prayed others={others ?? []} pair={pair && nameOf(pair)} said={!!(pair && b.help && mine)} amens={amens} mine={mine} prayed={prayed} onPray={pray} again={act(() => askPrayer(circle, b.note, true, b.verses))} busy={busy} emoji={emoji('pray')}
          by={nameOf(item.by)} onPrayNow={() => prayFor({ circle, circleName: circleName ?? '', item: item.id, by: mine ? '' : nameOf(item.by), note: b.note, ...(b.help && !mine ? { help: true } : {}),
            ...(mine ? { own: { me, e: myReacts, ...(answered ? { a: answered } : {}) } } : {}) })}
          answered={answered} onAnswered={markAnswered} before={prayedBefore(earlier, me)} />
        {justNow && <AfterPrayer circle={circle} item={item.id} to={mine ? '' : nameOf(item.by)} sentBack={!!sentBack} onSent={onChange} />}
      </> : b.k === 'prayer' ? <>
        {reBy && <p class="c-ask-again c-prayed-for"><AskIcon size={18} /> {reBy === me ? t('Prayed for you') : t('Praying for {name}', { name: nameOf(reBy) })}</p>}
        <PrayerPlayer circle={circle} item={item} onError={setErr} />
        {b.note && <p class="c-note c-prayer-note">{b.note}</p>}
        {verse && <button class="link c-ref" onClick={() => open(verse)}>{t('With {verse}', { verse: verseLabel(verse) })}{shown && <span class="muted small"> ({shown.version})</span>}</button>}
        {verse && <Passage shown={shown} small from={nameOf(item.by)} onOpen={() => open(verse)} />}
        {b.verses?.slice(1).map(v => <MoreVerse verse={v} />)}
      </> : b.k === 'note' ? <>
        <p class="c-note c-note-main">{b.note}</p>
        <Passage shown={shown} small from={nameOf(item.by)} onOpen={() => open(verse!)} />
        {ref(verse!)}
      </> : <>
        <Passage shown={shown} from={nameOf(item.by)} onOpen={() => open(verse!)} />
        {ref(verse!)}
        {b.note && <p class="c-note">{b.note}</p>}
      </>}
      {item.replies.length > 0 && (
        <ul class="c-replies">
          {item.replies.map(r => (
            <li class={news?.replies.has(r.id) ? 'c-new-reply' : ''}>{news?.replies.has(r.id) && <span class="c-new-tag">{t('New')}</span>}<strong>{nameOf(r.by)}</strong> {r.text}
              {r.by === me && <button class="link small" disabled={busy} aria-label={t('Remove your reply')} onClick={act(() => removeReply(circle, item.id, r.id))}>{t('Remove')}</button>}
              {r.by !== me && <button class="link small c-report" onClick={() => { setReporting({ reply: r }); setMenu(false) }}>{t('Report')}</button>}</li>
          ))}
        </ul>
      )}
      {writing && (
        <div class="c-reply">
          <textarea rows={2} maxLength={1000} value={said} placeholder={b.k === 'prayer' || b.k === 'ask' ? t('Pray with them in a few words…') : t('Write back…')}
            autoFocus onInput={e => setSaid((e.target as HTMLTextAreaElement).value)} />
          <div class="c-row">
            <button class="c-btn small primary" disabled={busy || !said.trim()} onClick={send}>{busy ? t('Sending…') : t('Send')}</button>
            <button class="c-btn small" onClick={() => { setWriting(false); setSaid('') }}>{t('Cancel')}</button>
          </div>
        </div>
      )}
      {/* Open door, for everyone but its leader: pray with it, keep it, or
          report it. No writing back, so nobody here hears from strangers. */}
      {guest && <>
        <div class="c-respond-row">
          {!mine && verse && b.k !== 'prayer' && (b.k === 'note'
            ? <button class="c-respond" onClick={keepNote}>{t('Keep note')}</button>
            : !bookmarked && <button class="c-respond" onClick={bookmark}>{t('Bookmark')}</button>)}
          <button class={'c-respond c-pray-with' + (prayed ? ' on' : '')} aria-pressed={prayed} onClick={pray}>
            <span aria-hidden="true">{emoji('pray')}</span> {prayed ? t('Praying') : t('Pray with')}
          </button>
        </div>
        <p class="c-guest-foot"><button class="link small c-report" onClick={() => setReporting({})}>{t('Report')}</button></p>
      </>}
      {/* ⋯ (edit, remove, report, keep) on the left; Reply and React on the
          right. React pops the emojis up over the card, tapped or held. */}
      {!guest && !writing && (
        <div class="c-respond-row">
          <button class={'c-more-btn' + (menu ? ' on' : '')} aria-expanded={menu} aria-label={t('More')} title={t('More')}
            onClick={() => { setMenu(!menu); setPop(false); setConfirm(false) }}><DotsIcon /></button>
          {/* Prayed already, in silence? One quiet tap says so, beside Reply. */}
          {b.k === 'ask' && !mine && !prayed && !answered && <button class="link c-prayed-quiet" onClick={pray}>{t('I already prayed')}</button>}
          <span class="spacer" />
          <button class="c-respond" onClick={() => { setWriting(true); setPop(false); setMenu(false) }}>{t('Reply')}</button>
          <span class="c-react-at">
            <button class={'c-respond' + (pop ? ' on' : '')} aria-expanded={pop} {...holdToOpen(() => { setPop(true); setMenu(false) })}
              onClick={() => { if (held.current) { held.current = false; return } setPop(!pop); setMenu(false) }}>{t('React')}</button>
            {pop && (
              <div class="c-react-pop" role="group" aria-label={t('Reactions')} ref={popBox}>
                {b.k !== 'ask' && <button class={'c-react' + (prayed ? ' on' : '')} aria-pressed={prayed} onClick={() => { pray(); setPop(false) }}
                  aria-label={prayed ? t('Praying') : t('Pray with')} title={prayed ? t('Praying') : t('Pray with')}>
                  <span class="c-react-emoji" aria-hidden="true">{emoji('pray')}</span>
                </button>}
                {REACTS.map(r => {
                  const on = myReacts.includes(r)
                  return (
                    <button class={'c-react' + (on ? ' on' : '')} aria-pressed={on} onClick={() => { toggle(r); setPop(false) }} aria-label={REACT_WORDS[r]()} title={REACT_WORDS[r]()}>
                      <span class="c-react-emoji" aria-hidden="true">{emoji(r)}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </span>
        </div>
      )}
      {menu && !writing && !guest && (
        <div class="c-menu" ref={menuBox}>
          {!mine && verse && b.k !== 'prayer' && (b.k === 'note'
            ? <button class="c-btn c-menu-btn" onClick={() => { keepNote(); setMenu(false) }}>{t('Keep note')}</button>
            : !bookmarked && <button class="c-btn c-menu-btn" onClick={() => { bookmark(); setMenu(false) }}>{t('Bookmark')}</button>)}
          {/* Your own request: its words and verses; your prayer: its verses. */}
          {mine && !confirm && b.k === 'ask' && <button class="c-btn c-menu-btn" onClick={() => { setEditing({ note: b.note, verses: b.verses ?? [] }); setMenu(false) }}>{t('Edit')}</button>}
          {mine && !confirm && b.k === 'prayer' && <button class="c-btn c-menu-btn" onClick={() => { setMenu(false); pickFor(b, sharedVerses(b)) }}>{t('Change verses')}</button>}
          {mine && (confirm
            ? <div class="c-row c-two"><button class="c-btn danger-quiet" disabled={busy} onClick={act(() => removeShared(circle, item.id))}>{t('Remove for everyone')}</button><button class="c-btn primary" onClick={() => setConfirm(false)}>{t('Keep')}</button></div>
            : <button class="c-btn c-menu-btn c-menu-danger" onClick={() => setConfirm(true)}>{t('Remove')}</button>)}
          {!mine && <button class="c-btn c-menu-btn" onClick={() => { setReporting({}); setMenu(false) }}>{t('Report')}</button>}
        </div>
      )}
      {reporting && <ReportCard circle={circle} item={item} reply={reporting.reply} nameOf={nameOf}
        onDone={(said, blocked) => { setReporting(null); if (said) setKept(said); if (blocked) onChange() }} />}
      {kept && <p class="muted small">{kept}</p>}
      {err && <p class="note small">{err}</p>}
    </li>
  )
}

/** The words someone reported, as they saw them, for the app's maker to
 *  read (everything is sealed, so this is the only way they reach anyone). */
function reportedWords(item: FeedItem, reply: Reply | undefined, nameOf: (mid: string) => string) {
  if (reply) return `${nameOf(reply.by)} replied: ${reply.text}`
  const b = item.body, who = nameOf(item.by)
  if (b.k === 'ask') return `${who} asked for prayer: ${b.note}`
  if (b.k === 'prayer') return `${who} shared a spoken prayer${b.note ? ` with these words: ${b.note}` : ' (audio only)'}`
  const verse = `${verseLabel(b.verse)} (${b.version}): ${b.text}`
  return b.k === 'note' ? `${who} shared a note: ${b.note}\n\nOn ${verse}` : `${who} shared ${verse}${b.note ? `\n\nWith: ${b.note}` : ''}`
}

/** "Report this?": straight to the app's maker, and optionally block them
 *  too. A card in place, never a browser pop-up. */
function ReportCard({ circle, item, reply, nameOf, onDone }: {
  circle: string; item: FeedItem; reply?: Reply; nameOf: (mid: string) => string
  /** `said`: what to show after; `blocked`: they were blocked too */
  onDone: (said?: string, blocked?: boolean) => void
}) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => card.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), [])
  const mid = reply?.by ?? item.by, name = nameOf(mid)
  const send = (andBlock: boolean) => async () => {
    setBusy(true); setErr('')
    try {
      await report(circle, { mid, item: item.id, ...(reply ? { reply: reply.id } : {}), what: reportedWords(item, reply, nameOf) })
      if (andBlock) await block(circle, mid, true)
      onDone(t('Thank you. We’ll look at it within 24 hours.'), andBlock)
    } catch (e) { setErr(message(e)); setBusy(false) }
  }
  return (
    <div class="confirm-card danger c-report-card" role="alertdialog" aria-labelledby={`report-${item.id}`} ref={card}>
      <p id={`report-${item.id}`} class="confirm-title"><strong>{reply ? t('Report this reply?') : t('Report this?')}</strong></p>
      <p>{t('It’s sent to My Quiet Bible, and we act on it within 24 hours. {name} isn’t told who reported it.', { name })}</p>
      <div class="confirm-buttons">
        <button class="leave-confirm" disabled={busy} onClick={send(false)}>{busy ? t('Sending…') : t('Report')}</button>
        <button class="leave-confirm" disabled={busy} onClick={send(true)}>{t('Report and block {name}', { name })}</button>
        <button disabled={busy} onClick={() => onDone()}>{t('Cancel')}</button>
      </div>
      {err && <p class="note small">{err}</p>}
    </div>
  )
}

/** Block someone in this circle (or stop): what they share or write here no
 *  longer shows for you, and they aren't told. */
function Blocking({ circle, feed, onChange }: { circle: string; feed: Feed; onChange: () => void }) {
  const [asking, setAsking] = useState<string>()
  const [removing, setRemoving] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const others = feed.members.filter(m => m.mid !== feed.me)
  if (!others.length) return null
  const blocked = new Set(feed.blocked ?? [])
  // The one who made the circle (its first member, as the server orders
  // them) can also remove someone: a stray second account of the same
  // person, say. Not in a Remnant, which its Open door's leader looks after.
  const maker = !feed.remnant && feed.members[0]?.mid === feed.me
  // Two with the same name (one person's two accounts): when each came in
  // tells them apart.
  const twin = (m: { name: string }) => others.filter(o => o.name === m.name).length > 1
  const set = (mid: string, on: boolean) => async () => {
    setBusy(true); setErr('')
    try { await block(circle, mid, on); setAsking(undefined); onChange() } catch (e) { setErr(message(e)) } finally { setBusy(false) }
  }
  const out = async () => {
    setBusy(true); setErr('')
    try { await removeMember(circle, removing!); setRemoving(undefined); onChange() } catch (e) { setErr(message(e)) } finally { setBusy(false) }
  }
  const who = others.find(m => m.mid === asking)
  const gone = others.find(m => m.mid === removing)
  return (
    <div class="c-card c-blocking">
      <p class="c-card-title">{t('Block someone')}</p>
      <p class="muted small">{t('You stop seeing what they share or write in this circle. They aren’t told.')}</p>
      {gone ? <SureCard title={t('Remove {name} from this circle?', { name: gone.name })} said={t('What they shared here goes too. A new invite can bring them back.')}
        del={busy ? t('Removing…') : t('Remove')} keep={t('Keep')} busy={busy} onDelete={out} onKeep={() => setRemoving(undefined)} />
      : who ? (
        <div class="confirm-card danger" role="alertdialog" aria-labelledby="block-title">
          <p id="block-title" class="confirm-title"><strong>{t('Block {name}?', { name: who.name })}</strong></p>
          <div class="confirm-buttons">
            <button class="leave-confirm" disabled={busy} onClick={set(who.mid, true)}>{busy ? t('Blocking…') : t('Block')}</button>
            <button disabled={busy} onClick={() => setAsking(undefined)}>{t('Cancel')}</button>
          </div>
        </div>
      ) : (
        <ul class="c-block-list">
          {others.map(m => (
            <li><span>{m.name}{blocked.has(m.mid) && <span class="muted small"> · {t('blocked')}</span>}
              {twin(m) && m.joined && <span class="muted small"> · {t('joined {day}', { day: new Date(m.joined).toLocaleString(locale(), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) })}</span>}</span>
              <span class="c-block-acts">
              {blocked.has(m.mid)
                ? <button class="c-btn small" disabled={busy} onClick={set(m.mid, false)}>{t('Unblock')}</button>
                : <button class="c-btn small" disabled={busy} onClick={() => setAsking(m.mid)}>{t('Block')}</button>}
              {maker && <button class="c-btn small c-del-quiet" disabled={busy} onClick={() => setRemoving(m.mid)}>{t('Remove')}</button>}</span></li>
          ))}
        </ul>
      )}
      {err && <p class="note small">{err}</p>}
    </div>
  )
}

/** The sign of what was shared: a prayer, a bookmark, a note or a verse. */
function KindSign({ k, tone, size = 22 }: { k: Shared['k']; tone: string; size?: number }) {
  return k === 'ask' ? <AskIcon size={size} class="c-sign" />
    : k === 'prayer' ? <span class="c-sign" style={{ fontSize: size + 2 }}>{reactEmoji('pray', tone)}</span>
    : k === 'bookmark' ? <BookmarkIcon size={size - 2} class="c-sign c-sign-bm" /> : k === 'note' ? <NoteIcon size={size} class="c-sign" /> : <BookIcon size={size} class="c-sign" />
}

/** Who prayed for a prayer request: a quiet bar and "2 of 3 prayed", and
 *  one big button. Nobody is named for not praying. Only the one who asked
 *  marks it answered, and once it is, they can ask again. */
function Prayed({ others, pair, said, amens, mine, prayed, onPray, again, busy, emoji, by, onPrayNow, answered, onAnswered, before }: {
  others: string[]
  /** the one other person, by name, when it's just the two of you */
  pair?: string
  /** the big Pray for me line above already says who prayed */
  said?: boolean
  amens: string[]; mine: boolean; prayed: boolean; onPray: () => void; again: () => void; busy: boolean; emoji: string
  /** who asked, and praying for it out loud now (marked prayed once kept) */
  by: string; onPrayNow: () => void
  /** when the one who asked marked it answered (0: not yet). God can answer
   *  before everyone has prayed, so they can mark it at any time. */
  answered: number; onAnswered: (on: boolean) => void
  /** asked again: how many earlier rounds you prayed for */
  before: number
}) {
  const n = others.filter(m => amens.includes(m)).length, all = others.length > 0 && n === others.length
  const count = t('{n} of {total} prayed', { n, total: others.length })
  // Two of you: say plainly who prayed, and no "0 of 1" while waiting.
  const done = pair ? (mine ? t('{name} prayed for you', { name: pair }) : t('You prayed for {name}', { name: by })) : t('Everyone prayed')
  if (answered) return (
    <div class="c-asked answered">
      <p class="c-asked-said"><strong class="c-answered">✓ {t('Answered')}</strong>{others.length > 0 && (all || !pair) && <span class="muted small"> · {all ? done : count}</span>}</p>
      {/* Answered once, and needed again later: the same words, asked anew. */}
      {mine && <div class="c-asked-two">
        <button class="c-btn c-pray-big c-answered-btn" aria-pressed="true" onClick={() => onAnswered(false)}>✓ {t('Answered')}</button>
        <button class="c-btn c-pray-big" disabled={busy} onClick={again}>{busy ? t('Sending…') : t('Ask again')}</button>
      </div>}
    </div>
  )
  return (
    <div class={'c-asked' + (all ? ' all' : '') + (pair ? ' pair' : '')}>
      {/* One line: how many prayed, and the bar beside it. */}
      {/* Two of you: the one who asked reads "Sam prayed for you"; the one
          who prayed has ✓ You prayed on the button, and that's enough. */}
      {(!pair || (all && mine && !said)) && <div class="c-asked-line">
        <p class="c-asked-said"><strong>{all ? `${done} ${emoji}` : count}</strong></p>
        {others.length > 0 && !all && <div class="c-asked-bar" aria-hidden="true"><span style={{ width: `${Math.round(100 * n / others.length)}%` }} /></div>}
      </div>}
      {/* The one who asked prays for it too, and marks it answered when God
          answers, even before everyone has prayed. */}
      {mine && <div class="c-asked-two">
        <button class="c-btn c-pray-big primary" onClick={onPrayNow}>{emoji} {t('Pray for this')}</button>
        <button class="c-btn c-pray-big c-answered-btn" onClick={() => onAnswered(true)}>✓ {t('Mark answered')}</button>
      </div>}
      {/* Pray for it now, out loud: it's marked prayed once the prayer is
          kept. Prayed already, in silence? One quiet tap says so. */}
      {!mine && (prayed
        ? <button class="c-prayed-done" aria-pressed="true" onClick={onPray}>✓ {t('You prayed')}</button>
        : <>
          {before > 0 && <p class="c-prayed-before">{emoji} {t('You prayed for this before')}</p>}
          <button class="c-btn c-pray-big primary" onClick={onPrayNow}>{emoji} {t('Pray for {name}', { name: by })}</button>
        </>)}
    </div>
  )
}

/** Back from praying for a request: Amen, and nothing more (no verse is
 *  added to a prayer for someone's request). */
function AfterPrayer({ circle, item, to, sentBack, onSent }: { circle: string; item: string; to: string; sentBack: boolean; onSent: () => void }) {
  // Lands where you prayed: the request comes into view.
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { const id = setTimeout(() => box.current?.closest('.c-item')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 350); return () => clearTimeout(id) }, [])
  // The prayer you just said for them can go to them too, with its verses
  // and a few words: only if you tap, never by itself.
  const { data, settings } = useApp()
  const prayer = to ? prayerPrayedNowFor(item) : undefined
  const [open, setOpen] = useState(false)
  const [words, setWords] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(sentBack)
  // How far the prayer got on its way, 0 to 1: shown as a bar while it goes.
  const [part, setPart] = useState(0)
  // Kept across tries, so a dropped connection carries on where it stopped.
  const held = useRef<NonNullable<Upload['held']>>({})
  const [msg, setMsg] = useState('')
  const send = async () => {
    if (!prayer || busy) return
    setBusy(true); setMsg(''); setPart(0)
    try {
      const b = await data.bible(settings.version).catch(() => undefined)
      await sharePrayer(circle, prayer, words.trim(), v => toStandard(b, v), { held: held.current, onProgress: (done, total) => setPart(total ? done / total : 0) }, undefined, item)
      tally('rs')
      sentBackNow.add(item)
      setSent(true); setOpen(false); onSent()
    } catch (e) { setMsg(navigator.onLine === false ? t('You’re offline. Share again once you’re connected.') : message(e)) } finally { setBusy(false) }
  }
  // Sent already (here, or before the circle was opened again): just that.
  if (sent || sentBack) return (
    <div class="c-after" ref={box}>
      {to && <p class="c-after-sent" role="status">✓ {t('Sent to {name}', { name: to })}</p>}
    </div>
  )
  return (
    <div class="c-after" ref={box}>
      <p class="c-after-amen">{t('Amen. He heard you.')}</p>
      {prayer && (busy ? <div class="c-after-going" role="status" aria-live="polite">
            <p class="c-after-going-said">{t('Sending…')} <span class="muted">{Math.round(part * 100)}%</span></p>
            <div class="c-asked-bar c-after-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part * 100)} aria-label={t('Sending…')}><span style={{ width: `${Math.max(4, Math.round(part * 100))}%` }} /></div>
          </div>
        : open ? <div class="c-after-send">
            <textarea rows={2} maxLength={1000} value={words} placeholder={t('Add a note about this prayer (optional)')} onInput={e => setWords((e.target as HTMLTextAreaElement).value)} />
            <p class="muted small">{t('Everyone in the circle will be able to hear this prayer.')}</p>
            <div class="c-row c-two">
              <button class="c-btn" onClick={() => setOpen(false)}>{t('Cancel')}</button>
              <button class="c-btn primary" disabled={busy} onClick={send}>{busy ? t('Sending…') : t('Send')}</button>
            </div>
          </div>
        : <button class="c-btn primary c-after-btn" onClick={() => setOpen(true)}><PlayIcon size={20} /> {t('Send my prayer to {name}', { name: to })}</button>)}
      {msg && <p class="note small">{msg}</p>}
    </div>
  )
}

/** ⋯: more you can do with something shared. */
const DotsIcon = () => (
  <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="currentColor"><circle cx="5" cy="12" r="2.3" /><circle cx="12" cy="12" r="2.3" /><circle cx="19" cy="12" r="2.3" /></svg>
)

/** Asked again: a round arrow. */
const AgainIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M20 12a8 8 0 1 1-2.6-5.9" /><path d="M20 4v4.5h-4.5" />
  </svg>
)

/** Ask the whole circle to pray: a few words everyone in it reads. */
function AskCircle({ circle, name, onSent }: { circle: string; name: string; onSent: () => void }) {
  const [open, setOpen] = useState(false)
  const [said, setSaid] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const send = async () => {
    setBusy(true); setMsg('')
    try { await askPrayer(circle, said); setSaid(''); setOpen(false); onSent() }
    catch (e) { setMsg(navigator.onLine === false ? t('You’re offline. Try again once you’re connected.') : message(e)) } finally { setBusy(false) }
  }
  return (
    <div class={open ? 'c-card c-ask' : 'c-ask-top'}>
      {open ? <>
        <label class="c-label">{t('What can we pray for?')}
          <textarea rows={3} maxLength={2000} value={said} autoFocus onInput={e => setSaid((e.target as HTMLTextAreaElement).value)} /></label>
        <p class="muted small">{t('Everyone in {circle} can read it and pray.', { circle: name })}</p>
        <div class="c-row c-two">
          <button class="c-btn" onClick={() => { setOpen(false); setSaid('') }}>{t('Cancel')}</button>
          <button class="c-btn primary" disabled={busy || !said.trim()} onClick={send}>{busy ? t('Sending…') : t('Send')}</button>
        </div>
      </> : <button class="c-btn primary c-ask-btn" onClick={() => { setOpen(true); setMsg('') }}><AskIcon size={22} /> {t('Ask for prayer')}</button>}
      {msg && <p class="note small">{msg}</p>}
    </div>
  )
}

/** Set by #/carry (and, later, a widget button): Circles opens with Carry me ready. */
let carryNext = false
export const carryOnOpen = () => { carryNext = true }

/** Pray for me: when praying is hard, one tap asks your circles to pray for
 *  you. It goes as an ordinary prayer request, only when you send it;
 *  nothing about how often anyone prays is ever counted or shown. Open, it
 *  fills the Circles sheet by itself, the list out of sight, with nothing
 *  to read: the circles, the words (ready to send), Send. */
function CarryMe({ circles, onDone }: { circles: CircleInfo[]; onDone: () => void }) {
  const [said, setSaid] = useState(() => t('I’m struggling to pray. Please pray for me.'))
  const [picks, setPicks] = useState<string[]>(() => circles.map(c => c.id))
  useEffect(() => tally('fo'), [])
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [msg, setMsg] = useState('')
  const chosen = circles.filter(c => picks.includes(c.id))
  const toggle = (id: string) => setPicks(picks.includes(id) ? picks.filter(x => x !== id) : [...picks, id])
  const send = async () => {
    setBusy(true); setMsg('')
    try {
      for (const c of chosen) await askPrayer(c.id, said, false, [], true)
      tally('fh')
      setSent(true)
      try { localStorage.setItem(CARRY_SENT, String(Date.now())) } catch { /* private mode */ }
    } catch (e) { setMsg(navigator.onLine === false ? t('You’re offline. Try again once you’re connected.') : message(e)) } finally { setBusy(false) }
  }
  if (sent) return (
    <div class="c-carry c-carry-done" role="status">
      <p class="c-carry-sent"><CheckIcon size={30} /> {t('Sent. They’ll carry you in prayer.')}</p>
      <button class="link c-carry-back" onClick={onDone}><BackIcon class="back-ico" /> {t('Circles')}</button>
    </div>
  )
  return (
    <div class="c-carry">
      <p class="c-carry-title"><AskIcon size={30} /> {t('Pray for me')}</p>
      {circles.length > 1 && (
        <div class="c-circles-pick" role="group" aria-label={t('Circles')}>
          {circles.map(c => <button aria-pressed={picks.includes(c.id)} class={picks.includes(c.id) ? 'on' : ''} onClick={() => toggle(c.id)}>{picks.includes(c.id) && '✓ '}{c.name}</button>)}
        </div>
      )}
      <textarea rows={3} maxLength={2000} value={said} aria-label={t('Pray for me')} onInput={e => setSaid((e.target as HTMLTextAreaElement).value)} />
      <button class="c-btn primary c-carry-btn" disabled={busy || !said.trim() || !chosen.length} onClick={send}>{busy ? t('Sending…') : t('Send')}</button>
      <button class="link c-carry-back" onClick={onDone}>{t('Cancel')}</button>
      {msg && <p class="note small">{msg}</p>}
    </div>
  )
}

/** Love, strength, encouragement. The hands take the skin tone picked for 🙏. */
const reactEmoji = (r: Reaction | 'pray', tone: string) =>
  r === 'pray' ? '🙏' + tone : r === 'love' ? '❤️' : r === 'strength' ? '💪' + tone : '🙌' + tone
const REACT_WORDS: Record<Reaction, () => string> = {
  love: () => t('Love'), strength: () => t('Strength'), cheer: () => t('Encouragement'),
}

function PrayerPlayer({ circle, item, onError }: { circle: string; item: FeedItem; onError: (m: string) => void }) {
  const [state, setState] = useState<'idle' | 'loading' | 'playing' | 'paused'>('idle')
  const [pos, setPos] = useState(0)
  const audio = useRef<{ el: HTMLAudioElement; urls: string[]; ctl: PartsPlayer }>()
  const mounted = useRef(true)
  const spot = `c:${circle}:${item.id}`
  const release = () => {
    const a = audio.current
    if (a) { a.ctl ? a.ctl.stop() : a.el.pause(); a.urls.forEach(dropAudioUrl); audio.current = undefined }
    if (mounted.current) { setState('idle'); setPos(0) }
  }
  useEffect(() => () => { mounted.current = false; release() }, [])
  const play = async () => {
    // Playing: a tap pauses, the next carries on from there.
    const ctl = audio.current?.ctl
    if (ctl) { state === 'paused' ? ctl.resume() : ctl.pause(); return }
    if (state !== 'idle') return
    setState('loading')
    // Made on the tap: the first time, the prayer is fetched before it plays.
    const el = tapPlayer()
    let parts
    try { parts = await prayerAudio(circle, item) } catch (e) { el.pause(); if (mounted.current) { setState('idle'); onError(message(e)) } return }
    if (!mounted.current) { el.pause(); return }
    const ms = item.body.k === 'prayer' ? item.body.parts.map(p => p.ms) : []
    // One plain file per part: an iPhone stops a fragmented recording early.
    const urls = parts.map(p => audioUrl(playable(p.audio, p.type), p.type))
    nowPlaying(t('Prayer'))
    setState('playing')
    const player = playParts(el, urls, urls.map((_, i) => ms[i] ?? 0), { time: setPos, playing: on => { if (mounted.current) setState(on ? 'playing' : 'paused') }, end: release, fail: release },
      { spot, from: spotOf(spot) })
    audio.current = { el, urls, ctl: player }
  }
  const total = item.body.k === 'prayer' ? item.body.ms : 0
  // Where the sound is right now, for a bar that glides (kept the same between renders).
  const glide = useRef(() => audio.current?.ctl?.at() ?? 0).current
  // Left partway (here, or before the app was closed): it shows where, and carries on from there.
  const left = state === 'idle' ? spotOf(spot) : undefined
  const [, bump] = useState(0)
  return (
    <div class="c-prayer">
      <button class="c-play" aria-label={state === 'playing' ? t('Pause') : t('Play this prayer')} onClick={play}>
        {state === 'playing'
          ? <PauseIcon size={22} />
          : <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor" /></svg>}
      </button>
      <span>{t('A prayer')} <span class="muted">· {state === 'loading' ? t('Opening…') : duration(total)}</span></span>
      {(state === 'playing' || state === 'paused')
        ? <SeekBar pos={pos} total={total} onSeek={ms => audio.current?.ctl.seek(ms)} live={state === 'playing' ? glide : undefined} />
        : left !== undefined && <SeekBar pos={left} total={total} onSeek={ms => { keepSpot(spot, ms); bump(n => n + 1) }} />}
    </div>
  )
}

/** 0.42 as "42 %" or "42%", the way the reader's language writes it. */
const percent = (n: number) => new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: 0 }).format(Math.min(1, Math.max(0, n)))

/** A recording's length in words, like "4 min 35 s", in the reader's own language
 *  (no new strings: the browser knows the unit names). */
export function spokenLength(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000)), m = Math.floor(s / 60), r = s % 60
  try {
    const f = (n: number, unit: string) => new Intl.NumberFormat(locale(), { style: 'unit', unit, unitDisplay: 'short' }).format(n)
    return m ? (r ? `${f(m, 'minute')} ${f(r, 'second')}` : f(m, 'minute')) : f(r, 'second')
  } catch { return duration(ms) }
}

/** Share verses, a bookmark, a note or a prayer with one of your circles:
 *  one tap to choose the circle (if there's more than one), and Share. */
export function ShareSheet({ request, onClose }: { request: ShareRequest; onClose: () => void }) {
  const { marks, setMarks, data, settings } = useApp()
  const [list, setList] = useState<CircleInfo[]>()
  // One circle or several: each gets its own copy.
  const [picks, setPicks] = useState<string[]>([])
  const [words, setWords] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [done, setDone] = useState(false)
  const [what, setWhat] = useState('')
  // A prayer's length and its verses, shown apart so 4:35 is never read as a chapter and verse.
  const [said, setSaid] = useState<{ ms: number; verses: PrayerVerse[] }>()
  // Verses left out of this share (by place in the list): the prayer itself keeps them.
  const [dropped, setDropped] = useState(new Set<number>())
  const flip = (i: number) => setDropped(o => { const n = new Set(o); n.has(i) ? n.delete(i) : n.add(i); return n })
  // A day's prayers: each one shared on its own, so it keeps the day it was
  // prayed. What already went to a circle isn't sent there again on a retry.
  const many = 'prayers' in request
  const sent = useRef(new Set<string>())
  // Circles that already have the prayer (or every one of the day's) are
  // grayed out, so nothing goes to the same circle twice.
  const [shared, setShared] = useState<SharedIn>()
  const [had, setHad] = useState(new Set<string>())
  // Your notes on exactly these verses (or covering the one verse).
  const v = 'verse' in request ? request.verse : undefined
  const notes = v ? notesCovering(marks, v.book, v.chapter, v.verses[0]).filter(x => v.verses.length === 1 || x.verses.join() === v.verses.join()) : []
  const bookmarked = !!v && v.verses.every(n => marks[markKey(v.book, v.chapter, n)]?.b)
  const [kind, setKind] = useState<'verse' | 'bookmark' | 'note'>(() => 'verse' in request && request.note ? 'note' : bookmarked ? 'bookmark' : 'verse')
  const [noteId, setNoteId] = useState(() => (notes.find(x => 'verse' in request && x.n === request.note) ?? notes[notes.length - 1])?.id ?? '')
  const theNote = 'verse' in request && request.note && !notes.some(x => x.id === noteId) ? request.note : notes.find(x => x.id === noteId)?.n
  useEffect(() => {
    const ids = 'prayers' in request ? request.prayers : 'prayer' in request ? [request.prayer] : []
    Promise.all([
      keptCircles(),
      Promise.all(ids.map(id => prayers.get(id).catch(() => undefined))),
      ids.length ? loadShared().then(x => x.shared).catch(() => undefined) : undefined,
    ]).then(([all, ps, sh]) => {
      let cs = all
      const kept = ps.filter((p): p is Prayer => !!p)
      const full = sh ? circlesWithAll(sh, kept.map(p => p.at)) : new Set<string>()
      // An Open door circle someone else leads takes no shares.
      cs = cs.filter(c => c.door !== 'member')
      const first = cs.find(c => !full.has(c.id))
      setList(cs); setShared(sh); setHad(full); setPicks(first ? [first.id] : [])
      if ('prayers' in request) { setWhat(tn(kept.length, '{n} prayer', '{n} prayers')); setSaid({ ms: kept.reduce((n, p) => n + p.ms, 0), verses: [] }) }
      else if ('prayer' in request && kept[0]) { setWhat(t('Your prayer')); setSaid({ ms: kept[0].ms, verses: versesOf(kept[0]) }) }
    })
    if ('verse' in request) setWhat(verseLabel(request.verse))
  }, [])
  const chosen = (list ?? []).filter(c => picks.includes(c.id))
  const toggle = (id: string) => setPicks(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id])
  // How far the share has got, 0 to 1, shown as a bar while it goes.
  const [progress, setProgress] = useState<number>()
  const [failed, setFailed] = useState(false)
  // A prayer that stopped part way: trying again carries on from there.
  const held = useRef(new Map<string, { s?: Sending }>())
  // What was sent before it stopped, so trying again doesn't send the bar back.
  const went = useRef({ before: 0 })
  const send = async () => {
    if (!picks.length) return
    const again = failed
    setBusy(true); setMsg(''); setFailed(false)
    if (!again) { went.current.before = 0; setProgress(0) }
    try {
      // Everything to send first, each weighed by its size, so the bar moves
      // at the pace of the bytes, across every circle and prayer.
      const bytes = (p?: Prayer) => p ? partsOf(p).reduce((n, x) => n + x.audio.byteLength, 0) : 0
      const jobs: { pick: string; id?: string; w: number }[] = []
      for (const pick of picks) {
        if ('prayers' in request) {
          for (const id of request.prayers) {
            if (sent.current.has(`${pick}/${id}`)) continue
            // Gone since the list was opened, or in that circle already: nothing to send.
            const p = await prayers.get(id)
            if (!p || shared?.get(pick)?.has(p.at)) continue
            jobs.push({ pick, id, w: 4000 + bytes(p) })
          }
        } else if ('prayer' in request) jobs.push({ pick, id: request.prayer, w: 4000 + bytes(await prayers.get(request.prayer)) })
        else jobs.push({ pick, w: 4000 })
      }
      let before = again ? went.current.before : 0
      const all = before + jobs.reduce((n, j) => n + j.w, 0) || 1
      const firsts = new Set<string>()
      const b = await data.bible('verse' in request ? request.version : settings.version).catch(() => undefined)
      for (const [i, job] of jobs.entries()) {
        const { pick, id } = job
        const key = `${pick}/${id ?? ''}`
        if (!held.current.has(key)) held.current.set(key, {})
        const up: Upload = { held: held.current.get(key), onProgress: (n, total) => setProgress((before + job.w * n / total) / all) }
        // The reference goes in standard numbering, so each reader finds it
        // in their own Bible (see lib/passage), with how many verses your
        // Bible has in that chapter, so one that numbers it differently
        // doesn't show them the wrong verse.
        if ('prayers' in request) {
          // The few words go with the first one only.
          const first = !firsts.has(pick)
          firsts.add(pick)
          await sharePrayer(pick, id!, first ? words.trim() : '', v => toStandard(b, v), up)
          sent.current.add(key)
        } else if ('prayer' in request) {
          await sharePrayer(pick, request.prayer, words.trim(), v => toStandard(b, v), up, said?.verses.filter((_, i) => !dropped.has(i)))
        } else {
          const v = request.verse
          const size = renumbered(b, v.book) ? 0 : chapterSize(b, v.book, v.chapter)
          await shareVerse(pick, kind, toStandard(b, v), request.version, request.text, kind === 'note' ? theNote : words.trim(), size, up)
          tally('sh')
        }
        before += job.w
        went.current.before = before
        setProgress(before / all)
        // That circle has it all now: shown as shared, and a second tap
        // won't send it there twice.
        if (jobs[i + 1]?.pick !== pick) {
          setPicks(p => p.filter(x => x !== pick))
          if (list && list.length > 1) setHad(h => new Set(h).add(pick))
        }
      }
      // Shared as a bookmark is one of yours too, if it wasn't yet.
      if ('verse' in request && kind === 'bookmark' && !bookmarked) {
        const v = request.verse, now = Date.now()
        setMarks(all => {
          const out = { ...all }
          for (const n of v.verses) { const k = markKey(v.book, v.chapter, n); out[k] = tidy({ ...all[k], b: 1, t: now }) }
          return out
        })
      }
      if (!('verse' in request)) dispatchEvent(new Event(SHARED_EVENT))
      setDone(true)
      setTimeout(onClose, 900)
    } catch (e) {
      setFailed(true)
      setMsg(navigator.onLine === false ? t('You’re offline. Share again once you’re connected.') : message(e))
    } finally { setBusy(false) }
  }
  const canNote = notes.length > 0 || ('verse' in request && !!request.note)
  const left = (list ?? []).filter(c => !had.has(c.id))
  const allHad = !!list?.length && !left.length
  return (
    <Sheet title={t('Share with your circle')} onClose={onClose}>
      <div class="c-share">
        {said ? <div class="c-said">
          <p class="c-said-head"><strong>{what}</strong> <span class="c-len"><PlayIcon size={16} /> {spokenLength(said.ms)}</span></p>
          {said.verses.map((v, i) => {
            const off = dropped.has(i), name = verseLabel(v)
            // A × beside each verse leaves it out of this share; tapped again it comes back.
            return <p class={'c-said-verse' + (off ? ' off' : '')}><BookIcon size={20} /> <strong>{name}</strong>
              <button type="button" class="c-said-x" aria-label={`${t(off ? 'Undo' : 'Remove')} ${name}`} title={t(off ? 'Undo' : 'Remove')} onClick={() => flip(i)}>
                {off ? <ReturnIcon size={20} /> : <CloseIcon size={18} />}</button></p>
          })}
          {/* A prayer started straight away (the widget, the app icon's Pray)
              may hold only the verse that was on screen: pick others on the
              page, then this card opens again with them. */}
          {'prayer' in request && !busy && !done && said.verses.length < MAX_TIED &&
            <button type="button" class="c-btn c-said-add" onClick={() => { pickVerses({ prayer: request.prayer, verses: said.verses, from: said.verses, share: true }); onClose() }}>+ {t('Add a verse')}</button>}
        </div> : <p><strong>{what}</strong></p>}
        {'verse' in request && <>
          <div class="seg c-pick" role="radiogroup" aria-label={t('Share as')}>
            <button role="radio" aria-checked={kind === 'verse'} class={kind === 'verse' ? 'on' : ''} onClick={() => setKind('verse')}>{t('Verse')}</button>
            <button role="radio" aria-checked={kind === 'bookmark'} class={kind === 'bookmark' ? 'on' : ''} onClick={() => setKind('bookmark')}>{t('Bookmark')}</button>
            {canNote && <button role="radio" aria-checked={kind === 'note'} class={kind === 'note' ? 'on' : ''} onClick={() => setKind('note')}>{t('My note')}</button>}
          </div>
          {kind === 'note' && notes.length > 1 && (
            <ul class="c-notes">{notes.map(x => (
              <li><label><input type="radio" name="c-note" checked={noteId === x.id} onChange={() => setNoteId(x.id)} /> <span>{x.n}</span></label></li>
            ))}</ul>
          )}
          {kind === 'note' && notes.length <= 1 && theNote && <p class="c-note c-note-main">{theNote}</p>}
          <p class="c-quote small">{request.text}</p>
          {kind === 'bookmark' && <p class="muted small">{bookmarked ? t('They can bookmark it too, with one tap.') : t('It goes in your bookmarks too. They can bookmark it with one tap.')}</p>}
        </>}
        {list && list.length > 1 && (
          <div class="c-circles-pick" role="group" aria-label={t('Circles')}>
            {list.map(c => had.has(c.id)
              ? <button disabled class="had">{c.name} · {t('Already shared')}</button>
              : <button aria-pressed={picks.includes(c.id)} class={picks.includes(c.id) ? 'on' : ''} onClick={() => toggle(c.id)}>{picks.includes(c.id) && '✓ '}{c.name}</button>)}
          </div>
        )}
        {left.length > 1 && picks.length < 2 && <p class="muted small c-pick-more">{t('Tap more circles to share with them too')}</p>}
        {allHad && !done && <p class="muted">✓ {t('Already shared with {circle}.', { circle: list!.map(c => c.name).join(', ') })}</p>}
        {kind !== 'note' && <textarea rows={2} maxLength={1000} value={words} placeholder={many ? t('Add a note about these prayers (optional)') : 'prayer' in request ? t('Add a note about this prayer (optional)') : t('Add a few words (optional)')} onInput={e => setWords((e.target as HTMLTextAreaElement).value)} />}
        {many && <p class="muted small">{chosen.length ? t('Everyone in {circle} will be able to hear these prayers.', { circle: chosen.map(c => c.name).join(', ') }) : t('Everyone in the circle will be able to hear these prayers.')}</p>}
        {'prayer' in request && <p class="muted small">{chosen.length ? t('Everyone in {circle} will be able to hear this prayer.', { circle: chosen.map(c => c.name).join(', ') }) : t('Everyone in the circle will be able to hear this prayer.')}</p>}
        {progress !== undefined && (busy || done || failed) && (
          <div class={`c-progress${failed ? ' failed' : done ? ' done' : ''}`} role="progressbar" aria-label={t('Sharing…')}
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
            <span style={{ width: `${Math.max(3, progress * 100)}%` }} />
          </div>
        )}
        <button class={busy || done ? 'c-btn primary going' : 'c-btn primary'} disabled={busy || done || !picks.length || (kind === 'note' && !theNote)} onClick={send}>{done ? t('Shared ✓') : busy ? `${t('Sharing…')} ${percent(progress ?? 0)}` : failed && picks.length ? t('Try again') : allHad ? t('Already shared')
          : chosen.length === 2 ? t('Share with {a} and {b}', { a: chosen[0].name, b: chosen[1].name })
          : chosen.length > 1 ? t('Share with {n} circles', { n: chosen.length }) : chosen.length ? t('Share with {circle}', { circle: chosen[0].name }) : t('Share with circle')}</button>
        {msg && <p class={failed ? 'note small c-share-failed' : 'note small'} role={failed ? 'alert' : undefined}>{msg}</p>}
        {list && !list.length && <p class="muted">{t('You’re not in a circle on this device yet. Open Circles, beside 🙏.')}</p>}
      </div>
    </Sheet>
  )
}

// ---- Open door circles -------------------------------------------------------
// A circle someone leads (a podcast, a ministry) that people join through one
// link. Only the leader shares; the others pray along (🙏) and can send the
// leader a prayer request only the leader reads. They never see each other.

/** Set by "Start a circle" inside an Open door circle: the list opens on New circle. */
let startMaking = false

/** "Are you sure?", in place, never a browser pop-up: the quiet red one on
 *  the left, the big bold Keep on the right. */
function SureCard({ title, said, del, keep, busy, onDelete, onKeep }: {
  title: string; said?: string; del: string; keep: string; busy?: boolean; onDelete: () => void; onKeep: () => void
}) {
  return (
    <div class="confirm-card danger c-sure" role="alertdialog" aria-label={title}>
      <p class="confirm-title"><strong>{title}</strong></p>
      {said && <p class="small">{said}</p>}
      <div class="c-sure-row">
        <button class="c-btn c-del-quiet" disabled={busy} onClick={onDelete}>{del}</button>
        <button class="c-btn primary c-keep" disabled={busy} onClick={onKeep}>{keep}</button>
      </div>
    </div>
  )
}

/** Asking My Quiet Bible to lead an Open door circle, from New circle. */
function AskToLead({ lead, onAsked }: { lead: Lead; onAsked: (l: Lead) => void }) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  if (lead === 'asked') return <p class="muted small c-lead-ask">{t('You asked to lead an Open door circle. You can make one here as soon as My Quiet Bible says yes.')}</p>
  if (!open) return <p class="c-paste c-lead-ask"><button class="link small" onClick={() => setOpen(true)}>{t('Leading a podcast or a ministry? Ask for an Open door circle')}</button></p>
  const ask = async () => {
    setBusy(true); setMsg('')
    try { onAsked(await askToLead(note.trim())); setOpen(false) } catch (e) { setMsg(message(e)) } finally { setBusy(false) }
  }
  return (
    <div class="c-lead-ask">
      <p class="small">{t('In an Open door circle, only you share. People join with one link you post, and they can send you prayer requests. They never see each other.')}</p>
      <label class="c-label">{t('What do you lead?')}<textarea rows={2} maxLength={300} value={note} placeholder={t('A podcast, a church group…')} onInput={e => setNote((e.target as HTMLTextAreaElement).value)} /></label>
      <div class="c-row c-two">
        <button class="c-btn" onClick={() => setOpen(false)}>{t('Cancel')}</button>
        <button class="c-btn primary" disabled={busy || !note.trim()} onClick={ask}>{busy ? t('Sending…') : t('Ask')}</button>
      </div>
      {msg && <p class="note small">{msg}</p>}
    </div>
  )
}

/** The leader's link: share it while the door is open, or close it. */
function DoorLink({ circle, door, name, onChange }: { circle: string; door: Door; name: string; onChange: () => void }) {
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [closing, setClosing] = useState(false)
  // A short address, once the leader made one, is the link to post.
  useEffect(() => { if (door.open && door.named) setLink(shortLink(door.named)); else doorLink(circle, door).then(setLink, () => setLink('')) }, [circle, door.link, door.open, door.named])
  const share = async (l: string) => {
    const text = inviteMessage([t('Come pray with “{circle}” in My Quiet Bible. Open this link to come in.', { circle: name })], l)
    if (canShare) { try { await navigator.share({ title: 'My Quiet Bible', text }) } catch { /* closed */ } }
    else await copyText(l).then(() => setMsg(t('Link copied. Post it with your podcast, videos or messages.')), () => {})
  }
  const act = (fn: () => Promise<unknown>) => async () => {
    setBusy(true); setMsg('')
    try { await fn(); onChange() } catch (e) { setMsg(message(e)) } finally { setBusy(false) }
  }
  return (
    <div class={'c-card c-door' + (door.open ? ' open' : '')}>
      <p class="c-card-title">{door.open ? t('The door is open') : t('The door is closed')}</p>
      {door.open ? <>
        <p class="muted small">{t('Anyone with this link can come in. Post it with your podcast, videos or messages.')}</p>
        {link && <p class="c-door-link"><code>{link}</code></p>}
        {closing
          ? <SureCard title={t('Close the door?')} said={t('This link stops working, so nobody new can come in. People already here stay. Opening the door again makes a new link.')}
            del={busy ? t('Closing…') : t('Close the door')} keep={t('Keep it open')} busy={busy} onDelete={act(async () => { await closeDoor(circle); setClosing(false) })} onKeep={() => setClosing(false)} />
          : <>
            <div class="c-row c-two">
              <button class="c-btn" disabled={!link} onClick={() => copyText(link).then(() => setMsg(t('Link copied. Post it with your podcast, videos or messages.')), () => {})}>{t('Copy the link')}</button>
              {canShare && <button class="c-btn primary" disabled={!link} onClick={() => share(link)}>{t('Share the link')}</button>}
            </div>
            <DoorName circle={circle} door={door} onChange={onChange} />
            <p class="c-paste"><button class="link small" onClick={() => setClosing(true)}>{t('Close the door')}</button></p>
          </>}
      </> : <>
        <p class="muted small">{t('Nobody new can come in. People already here stay. Open it to get a link anyone can use to join, until you close it.')}</p>
        <button class="c-btn primary" disabled={busy} onClick={act(async () => { const l = await openDoor(circle, !!door.named); const short = door.named ? shortLink(door.named) : l; setLink(short); await share(short) })}>{busy ? t('Opening…') : t('Open the door')}</button>
      </>}
      {msg && <p class="note small">{msg}</p>}
    </div>
  )
}

/** A short address for the open door, myquietbible.com/<name>, easy to say
 *  from a pulpit or print under a QR code. */
function DoorName({ circle, door, onChange }: { circle: string; door: Door; onChange: () => void }) {
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(door.named ?? '')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const host = shortLink('').replace(/^https?:\/\//, '')
  const clean = cleanDoorName(name)
  const save = async () => {
    setBusy(true); setMsg('')
    try { await nameDoor(circle, door, clean); setEditing(false); onChange() } catch (e) { setMsg(message(e)) } finally { setBusy(false) }
  }
  if (!editing) return <p class="c-paste"><button class="link small" onClick={() => { setName(door.named ?? ''); setEditing(true) }}>{door.named ? t('Change the short address') : t('Make a short address')}</button></p>
  return (
    <div class="c-door-name">
      <label class="c-label">{t('Short address')}
        <span class="c-prefix-field"><span class="muted" aria-hidden="true">{host}</span>
          <input value={name} maxLength={60} autoCapitalize="none" autoCorrect="off" spellcheck={false} placeholder={t('your-church')}
            onInput={e => { setName((e.target as HTMLInputElement).value); setMsg('') }} onKeyDown={e => { if (e.key === 'Enter' && clean.length >= 3) save() }} /></span>
      </label>
      <p class="muted small">{clean.length >= 3 ? host + clean : t('Letters a to z, numbers and dashes.')}</p>
      <div class="c-row c-two">
        <button class="c-btn" onClick={() => setEditing(false)}>{t('Cancel')}</button>
        <button class="c-btn primary" disabled={busy || clean.length < 3 || clean === door.named} onClick={save}>{busy ? t('Saving…') : t('Save')}</button>
      </div>
      {msg && <p class="note small">{msg}</p>}
    </div>
  )
}

/** Who came in, for the leader, who can take anyone out. */
function DoorPeople({ circle, door, feed, onChange }: { circle: string; door: Door; feed: Feed; onChange: () => void }) {
  const [asking, setAsking] = useState<string>()
  const [inviting, setInviting] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [grads, setGrads] = useState<Graduates>()
  const remnant = typeof door.remnant === 'string' ? door.remnant : undefined
  const loadGrads = () => { if (remnant) graduates(circle).then(setGrads, () => {}) }
  useEffect(loadGrads, [circle, remnant])
  const others = feed.members.filter(m => m.mid !== feed.me)
  const who = others.find(m => m.mid === asking)
  const toInvite = others.find(m => m.mid === inviting)
  const out = async () => {
    setBusy(true); setErr('')
    try { await removeMember(circle, asking!); setAsking(undefined); onChange() } catch (e) { setErr(message(e)) } finally { setBusy(false) }
  }
  const invite = async () => {
    setBusy(true); setErr('')
    try { await inviteToRemnant(circle, remnant!, inviting!, toInvite!.name); setInviting(undefined); loadGrads() } catch (e) { setErr(message(e)) } finally { setBusy(false) }
  }
  const now = Date.now()
  // Where each person stands with the Remnant: in it, invited, or an invite that ended.
  const standing = (mid: string) => {
    if (!grads) return undefined
    if (grads.joined.includes(mid)) return { line: '✓ ' + t('In the Remnant'), done: true }
    const g = grads.invites.find(i => i.mid === mid)
    if (!g) return undefined
    return g.expires > now
      ? { line: t('Invited {day} · waiting until {end}', { day: shortDay(g.at), end: shortDay(g.expires) }), waiting: true }
      : { line: t('Invite ended {day}, no answer', { day: shortDay(g.expires) }), ended: true }
  }
  return (
    <div class="c-card c-blocking">
      <p class="c-card-title">{others.length ? tn(others.length, '{n} person came in', '{n} people came in') : t('Nobody has come in yet')}</p>
      <p class="muted small">{t('They see only you and what you share. They never see each other.')}</p>
      {who ? <SureCard title={t('Take {name} out?', { name: who.name })} said={t('They leave the circle with their prayer requests, and the link won’t let them back in.')}
        del={busy ? t('Taking out…') : t('Take out')} keep={t('Keep')} busy={busy} onDelete={out} onKeep={() => setAsking(undefined)} />
        : toInvite ? (
          <div class="confirm-card c-grad-ask" role="alertdialog" aria-label={t('Invite {name} into the Remnant?', { name: toInvite.name })}>
            <p class="confirm-title"><strong>{t('Invite {name} into the Remnant?', { name: toInvite.name })}</strong></p>
            <p class="small">{t('{name} will see the names of the people in your Remnant, and they’ll see {name}. {name} will read and pray for newcomers’ requests, and stays in this circle too.', { name: toInvite.name })}</p>
            <div class="c-sure-row">
              <button class="c-btn" disabled={busy} onClick={() => setInviting(undefined)}>{t('Not now')}</button>
              <button class="c-btn primary c-keep" disabled={busy} onClick={invite}>{busy ? t('Inviting…') : t('Invite')}</button>
            </div>
          </div>
        ) : others.length > 0 && (
        <ul class="c-block-list c-door-people">
          {others.map(m => {
            const st = standing(m.mid)
            return <li>
              <span class="c-person"><span>{m.name}</span>{st && <span class={'muted small c-grad-line' + (st.done ? ' c-grad-in' : '')}>{st.line}</span>}</span>
              <span class="c-person-acts">
                {remnant && grads && !st?.done && !st?.waiting && <button class="c-btn small" disabled={busy} onClick={() => { setErr(''); setInviting(m.mid) }}>{st?.ended ? t('Invite again') : t('Invite into the Remnant')}</button>}
                <button class="c-btn small c-del-quiet" disabled={busy} onClick={() => setAsking(m.mid)}>{t('Take out')}</button>
              </span>
            </li>
          })}
        </ul>
      )}
      {err && <p class="note small">{err}</p>}
    </div>
  )
}

/** A day, short: "Dec 29". */
const shortDay = (at: number) => new Date(at).toLocaleDateString(locale(), { month: 'short', day: 'numeric' })

/** Someone in an Open door: the leader's invite into its Remnant, at the top
 *  of their Requests. Only they see it, and they choose. */
function GraduateInvite({ circle, me, myName, leader }: { circle: string; me: string; myName: string; leader: string }) {
  const nav = useNav()
  const [inv, setInv] = useState<RemnantInvite | null>()
  const [name, setName] = useState(myName)
  const [busy, setBusy] = useState(false)
  const [needCode, setNeedCode] = useState(false)
  const [msg, setMsg] = useState('')
  useEffect(() => { myRemnantInvite(circle, me).then(setInv, () => setInv(null)) }, [circle, me])
  useEffect(() => { setName(myName) }, [myName])
  if (!inv) return null
  const join = async (code?: string) => {
    if (!name.trim()) return
    setBusy(true); setMsg('')
    try {
      const r = await joinRemnant(circle, inv, name.trim(), code)
      if (r === 'needCode') { setNeedCode(true); return }
      nav.open(r)
    } catch (e) { setMsg(message(e)) } finally { setBusy(false) }
  }
  const notNow = async () => {
    setBusy(true); setMsg('')
    try { await declineRemnant(circle); setInv(null) } catch (e) { setMsg(message(e)) } finally { setBusy(false) }
  }
  if (needCode) return <CodeEntry busy={busy} onCode={join} onCancel={() => setNeedCode(false)} onApproved={() => join()} />
  const remnant = inv.name || t('The Remnant')
  return (
    <div class="c-card c-grad-invite">
      <p class="c-card-title">{t('{name} invites you into {circle}', { name: leader, circle: remnant })}</p>
      <p class="small">{t('A small team that prays for the people who come through this door. In it, you see each other’s names. You stay here too.')}</p>
      <label class="c-label">{t('Your name')}<input value={name} maxLength={40} onInput={e => setName((e.target as HTMLInputElement).value)}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); join() } }} /></label>
      <div class="c-sure-row">
        <button class="c-btn" disabled={busy} onClick={notNow}>{t('Not now')}</button>
        <button class="c-btn primary c-keep" disabled={busy || !name.trim()} onClick={() => join()}>{busy ? t('Joining…') : t('Join')}</button>
      </div>
      <p class="muted small">{t('Only you and {name} see this. It ends {day} if you don’t answer.', { name: leader, day: shortDay(inv.expires) })}</p>
      {msg && <p class="note small">{msg}</p>}
    </div>
  )
}

/** In a Remnant: the people invited from its Open door who haven't answered yet. */
function RemnantWaiting({ circle, feed }: { circle: string; feed: Feed }) {
  const [list, setList] = useState<{ name: string; by: string; expires: number }[]>([])
  useEffect(() => { remnantWaiting(circle).then(setList, () => {}) }, [circle])
  if (!list.length) return null
  return (
    <div class="c-card c-grad-waiting">
      <p class="c-card-title">{t('Waiting')}</p>
      <ul class="c-block-list">
        {list.map(w => {
          const by = feed.members.find(m => m.mid === w.by)?.name
          return <li><span class="c-person"><span>{w.name}</span><span class="muted small c-grad-line">{by && t('Invited by {name} · until {day}', { name: by, day: shortDay(w.expires) })}</span></span></li>
        })}
      </ul>
    </div>
  )
}

/** The prayer requests sent to the leader, opened with the leader's own key. */
function LeaderRequests({ circle, door, nameOf }: { circle: string; door: Door; nameOf: (mid: string) => string }) {
  const [list, setList] = useState<DoorRequest[]>()
  const [needCode, setNeedCode] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [asking, setAsking] = useState<string>()
  const load = async (code?: string) => {
    setBusy(true); setMsg('')
    try {
      const r = await leaderRequests(circle, door, code)
      if (r === 'needCode') setNeedCode(true)
      else { setList(r); setNeedCode(false) }
    } catch (e) { setMsg(message(e)) } finally { setBusy(false) }
  }
  useEffect(() => { load() }, [circle])
  const act = (fn: () => Promise<unknown>) => async () => {
    setBusy(true); setMsg('')
    try { await fn(); setAsking(undefined); await load() } catch (e) { setMsg(message(e)); setBusy(false) }
  }
  if (needCode) return <CodeEntry busy={busy} onCode={c => load(c)} onCancel={() => setNeedCode(false)} onApproved={() => load()} />
  return (
    <div class="c-requests">
      <p class="muted small">{door.remnant ? t('Only you and your Remnant can read these. When someone prays, the one who asked is told.') : t('Only you can read these. When you tap I prayed, they’re told.')}</p>
      {list && !list.length && <p class="muted c-empty">{t('No prayer requests yet. When someone here sends you one, it shows here.')}</p>}
      {!list && !msg && <p class="muted">{t('Opening…')}</p>}
      <ol class="c-feed">
        {list?.map(r => (
          <li class={'c-item c-request' + (r.help && !r.prayed ? ' c-help-item' : '')}>
            {r.help && !r.prayed && <p class="c-help-banner"><AskIcon size={24} /> {t('{name} needs your prayer', { name: nameOf(r.by ?? '') })}</p>}
            <p class="c-item-by"><strong>{nameOf(r.by ?? '')}</strong> <span class="muted small">· {when(r.at, true)}</span></p>
            <p class="c-note c-note-main">{r.text}</p>
            {door.remnant && (r.n ?? 0) > 0 && <p class="muted small c-prayed-n">🙏 {tn(r.n!, '{n} person prayed', '{n} people prayed')}</p>}
            {asking === r.id
              ? <SureCard title={t('Remove this prayer request?')} said={t('It’s gone for good, for you and for them.')} del={t('Remove')} keep={t('Keep')} busy={busy}
                onDelete={act(() => removeRequest(circle, r.id))} onKeep={() => setAsking(undefined)} />
              : <div class="c-sure-row">
                <button class="c-btn c-del-quiet" disabled={busy} onClick={() => setAsking(r.id)}>{t('Remove')}</button>
                {r.prayed
                  ? <span class="c-prayed">✓ {t('You prayed')}</span>
                  : <button class="c-btn primary c-keep" disabled={busy} onClick={act(() => { if (r.help) tally('fp'); return markPrayed(circle, r.id) })}>🙏 {t('I prayed')}</button>}
              </div>}
          </li>
        ))}
      </ol>
      {msg && <p class="note small">{msg}</p>}
    </div>
  )
}

/** Everyone but the leader: a prayer request, sealed so only the leader can read it. */
function AskPrayer({ circle, door, leader, feed }: { circle: string; door: Door; leader: string; feed: Feed }) {
  const [open, setOpen] = useState(false)
  const [said, setSaid] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [mine, setMine] = useState<DoorRequest[]>([])
  const [asking, setAsking] = useState<string>()
  // Pray for me: the same loud ask as in small circles, here to the leader (and its Remnant).
  const [help, setHelp] = useState(false)
  const load = () => myRequests(circle).then(setMine, () => {})
  // Again each time the circle is fetched (coming back to it, say), so "prayed for this" shows.
  useEffect(() => { load() }, [circle, feed])
  const send = async () => {
    setBusy(true); setMsg('')
    // With a Remnant, the name you go by here goes along, so they know who they pray for.
    const me = door.remnant ? feed.members.find(m => m.mid === feed.me)?.name ?? '' : ''
    try {
      await sendRequest(circle, door.pub, said.trim(), me, help); if (help) { tally('fh'); try { localStorage.setItem(CARRY_SENT, String(Date.now())) } catch { /* private mode */ } } setSaid(''); setOpen(false); setHelp(false)
      setMsg(door.remnant ? t('Sent. {name} and a small prayer team will pray for you.', { name: leader }) : t('Sent. Only {name} can read it.', { name: leader })); load()
    }
    catch (e) { setMsg(navigator.onLine === false ? t('You’re offline. Try again once you’re connected.') : message(e)) } finally { setBusy(false) }
  }
  const remove = async (id: string) => {
    setBusy(true)
    try { await removeRequest(circle, id); setAsking(undefined); load() } catch (e) { setMsg(message(e)) } finally { setBusy(false) }
  }
  return (
    <div class="c-card c-ask">
      {open ? <>
        <label class="c-label">{t('What can {name} pray for?', { name: leader })}
          <textarea rows={3} maxLength={1000} value={said} autoFocus onInput={e => setSaid((e.target as HTMLTextAreaElement).value)} /></label>
        <p class="muted small">{door.remnant ? t('Only {name} and a small prayer team can read this. Nobody else in the circle sees it.', { name: leader }) : t('Only {name} can read this. Nobody else in the circle sees it.', { name: leader })}</p>
        <div class="c-row c-two">
          <button class="c-btn" onClick={() => { setOpen(false); setSaid(''); setHelp(false) }}>{t('Cancel')}</button>
          <button class="c-btn primary" disabled={busy || !said.trim()} onClick={send}>{busy ? t('Sending…') : t('Send to {name}', { name: leader })}</button>
        </div>
      </> : <>
        <button class="c-btn primary c-carry-btn" onClick={() => { tally('fo'); setHelp(true); setSaid(t('I’m struggling to pray. Please pray for me.')); setOpen(true); setMsg('') }}><AskIcon size={26} /> {t('Pray for me')}</button>
        <button class="c-btn c-ask-btn" onClick={() => { setHelp(false); setOpen(true); setMsg('') }}>{t('Ask {name} to pray for you', { name: leader })}</button>
      </>}
      {msg && <p class="muted small">{msg}</p>}
      {mine.length > 0 && (
        <ul class="c-my-asks" aria-label={t('Your prayer requests')}>
          {mine.map(r => (
            <li>
              {r.text ? <p class="c-note">{r.text}</p> : <p class="muted small">{t('A prayer request')}</p>}
              <p class="small">{(r.n ?? 0) > 1 || ((r.n ?? 0) === 1 && !r.prayed) ? <strong>🙏 {tn(r.n!, '{n} person prayed for you', '{n} people prayed for you')}</strong>
                : r.prayed ? <strong>🙏 {t('{name} prayed for this', { name: leader })}</strong> : <span class="muted">{t('Sent {when}', { when: when(r.at, true) })}</span>}
                {asking !== r.id && <button class="link small" onClick={() => setAsking(r.id)}>{t('Remove')}</button>}</p>
              {asking === r.id && <SureCard title={t('Remove this prayer request?')} said={t('It’s gone for good, for you and for {name}.', { name: leader })}
                del={t('Remove')} keep={t('Keep')} busy={busy} onDelete={() => remove(r.id)} onKeep={() => setAsking(undefined)} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// ---- A Remnant ------------------------------------------------------------------
// A few seasoned believers the leader invites into a small circle of their
// own, to pray with the leader for what comes in through the door. Nobody is
// labeled: the people who ask see only how many prayed.

/** On the leader's Requests tab: make the Remnant, or open it. */
function RemnantCard({ circle, door, doorName, me }: { circle: string; door: Door; doorName: string; me: string }) {
  const nav = useNav()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState(() => t('The Remnant'))
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [needCode, setNeedCode] = useState(false)
  if (typeof door.remnant === 'string') {
    const id = door.remnant
    return (
      <button class="c-btn c-remnant-open" onClick={() => keptCircles().then(cs => nav.open(cs.find(c => c.id === id) ?? { id, name: t('The Remnant') }))}>{t('Your Remnant prays for these with you')} ›</button>
    )
  }
  const make = async (code?: string) => {
    setBusy(true); setMsg('')
    try {
      const id = await createRemnant(circle, door, doorName, name.trim(), me || 'Someone', code)
      if (id === 'needCode') { setNeedCode(true); return }
      nav.open({ id, name: name.trim() })
    } catch (e) { setMsg(message(e)) } finally { setBusy(false) }
  }
  if (needCode) return <CodeEntry busy={busy} onCode={c => make(c)} onCancel={() => setNeedCode(false)} onApproved={() => make()} />
  if (!open) return (
    <button class="c-card c-remnant-add" onClick={() => setOpen(true)}>
      <span class="c-remnant-plus" aria-hidden="true"><svg viewBox="0 0 24 24" width="24" height="24"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" /></svg></span>
      <span><strong class="c-card-title">{t('Add the Remnant')}</strong>
        <span class="muted small">{t('A few seasoned believers you invite, who pray for these requests with you. The people who ask see how many prayed, never who.')}</span></span>
    </button>
  )
  return (
    <div class="c-card">
      <p class="c-card-title">{t('Add the Remnant')}</p>
      <p class="muted small">{t('It’s a small circle of its own. Invite people who have walked with God a while. Prayer requests sent from now on show there too.')}</p>
      <label class="c-label">{t('Circle name')}<input value={name} maxLength={40} onInput={e => setName((e.target as HTMLInputElement).value)} /></label>
      <div class="c-row c-two">
        <button class="c-btn" onClick={() => setOpen(false)}>{t('Cancel')}</button>
        <button class="c-btn primary" disabled={busy || !name.trim()} onClick={() => make()}>{busy ? t('Making…') : t('Make the Remnant circle')}</button>
      </div>
      {msg && <p class="note small">{msg}</p>}
    </div>
  )
}

/** In a Remnant: the prayer requests that came in through its Open door. */
function NewcomerRequests({ circle, remnant }: { circle: string; remnant: Remnant }) {
  const [list, setList] = useState<DoorRequest[]>()
  const [door, setDoor] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const load = async () => {
    try { const r = await remnantRequests(circle, remnant); setDoor(r.door); setList(r.list); setMsg('') } catch (e) { setMsg(message(e)) }
  }
  useEffect(() => { load() }, [circle, remnant.priv])
  const prayed = async (id: string) => {
    setBusy(true); setMsg('')
    try { await remnantPrayed(circle, id); await load() } catch (e) { setMsg(message(e)) } finally { setBusy(false) }
  }
  const from = door || t('Open door')
  return (
    <div class="c-requests">
      <p class="muted small">{t('Prayer requests from {circle}. The people who ask see how many prayed, never who.', { circle: from })}</p>
      {list && !list.length && <p class="muted c-empty">{t('No prayer requests yet. When someone in {circle} asks for prayer, it shows here.', { circle: from })}</p>}
      {!list && !msg && <p class="muted">{t('Opening…')}</p>}
      <ol class="c-feed">
        {list?.map(r => (
          <li class={'c-item c-request' + (r.mine || r.own ? '' : ' c-waiting-one') + (r.help && !r.mine && !r.own ? ' c-help-item' : '')}>
            {r.help && !r.mine && !r.own && <p class="c-help-banner"><AskIcon size={24} /> {r.name ? t('{name} needs your prayer', { name: r.name }) : t('Pray for me')}</p>}
            <p class="c-item-by"><strong>{r.own ? t('You') : r.name || t('Someone new')}</strong> <span class="muted small">· {when(r.at, true)}</span></p>
            <p class="c-note c-note-main">{r.text}</p>
            <div class="c-sure-row c-remnant-row">
              <span class="muted small">{(r.n ?? 0) > 0 ? '🙏 ' + tn(r.n!, '{n} person prayed', '{n} people prayed') : ''}</span>
              {r.own ? null : r.mine
                ? <span class="c-prayed">✓ {t('You prayed')}</span>
                : <button class="c-btn primary c-keep" disabled={busy} onClick={() => prayed(r.id)}>🙏 {t('I prayed')}</button>}
            </div>
          </li>
        ))}
      </ol>
      {msg && <p class="note small">{msg}</p>}
    </div>
  )
}

/** The gentle nudge, kept quiet: the circles that matter most are small. */
function StartOwn() {
  const nav = useNav()
  return <button class="link small c-start-own" onClick={() => { startMaking = true; nav.open() }}>{t('Start a circle')}</button>
}
