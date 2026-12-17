// New versions of the app. The service worker downloads a new version in the
// background and keeps it waiting, so the page you're on never runs half old
// and half new. The update button shows for a minute: tap it to switch right
// away. If you don't, the app switches by itself after that minute, at the
// first quiet moment (never while you pray, write, listen or scroll), and
// comes back on the same verse. Leaving the app switches it too, unless
// something is still going on (a reading or prayer playing, a prayer being
// recorded, words typed and not sent): then as soon as it ends. And a new
// version found while the app is only just opening is switched to at once,
// before there's anything to interrupt.
import { useEffect, useState } from 'preact/hooks'
import { withoutVerse } from './place'
import { inMacApp } from './install'
import { noteRestart } from './restarts'

/** idle: nothing to say. checking: asked the site for a new version.
 *  ready: a new version is in, tap to use it. current: already the latest.
 *  offline: couldn't ask. */
export type UpdateState = 'idle' | 'checking' | 'ready' | 'current' | 'offline'

let state: UpdateState = 'idle'
let reg: ServiceWorkerRegistration | undefined
const subs = new Set<(s: UpdateState) => void>()
let settle = 0

function set(s: UpdateState) {
  state = s
  clearTimeout(settle)
  // "Up to date" and "offline" are only shown for a moment.
  if (s === 'current' || s === 'offline') settle = window.setTimeout(() => set('idle'), 2500)
  subs.forEach(f => f(s))
}

export function useUpdate() {
  const [s, setS] = useState(state)
  useEffect(() => { subs.add(setS); setS(state); return () => { subs.delete(setS) } }, [])
  return s
}

// ---- what happened, for telling why a device stays behind --------------------
// A short trail of what the updater did and heard, kept in memory only. It
// shows at the foot of Settings in the Mac app (settings.tsx), where an
// update that doesn't arrive can't be looked into any other way.
const trail: string[] = []
const began = Date.now()
function note(what: string) {
  const s = Math.round((Date.now() - began) / 1000)
  trail.push(`${s >= 3600 ? Math.floor(s / 3600) + 'h' : ''}${Math.floor(s % 3600 / 60)}m${s % 60}s ${what}`)
  if (trail.length > 14) trail.shift()
  subs.forEach(f => f(state))
}
/** The updater's own account of itself: what it runs on, and its last steps. */
export function updateTrail(): string[] {
  const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined
  const ago = (t: number) => t ? Math.round((Date.now() - t) / 1000) + 's ago' : 'never'
  return [
    `worker ${!sw ? 'none' : !reg ? 'not registered' : sw.controller ? 'in charge' : 'not in charge'}`
      + (reg?.waiting ? ', one waiting' : '') + (reg?.installing ? ', one coming in' : ''),
    `page ${document.visibilityState}, ${navigator.onLine ? 'online' : 'OFFLINE'}, ${state}`,
    `asked ${ago(asked)}, used ${ago(lastUse)}, open ${Math.round((Date.now() - began) / 60000)} min`,
    ...trail,
  ]
}

const controlled = () => !!navigator.serviceWorker?.controller
// The version this page was started by. Right after an update the page can
// be told, a moment late, that this very version has finished starting up
// (Safari does that), which reads like news of another new version: the app
// would switch a second time, to the version it already runs.
const startedBy = typeof navigator !== 'undefined' ? navigator.serviceWorker?.controller ?? null : null
/** Whether a version that just started up is newer than this page: one is
 *  waiting, or it took over from the one that started this page. */
const newerThanPage = () => !reg || !!reg.waiting || !startedBy || navigator.serviceWorker?.controller !== startedBy

/** Called once the service worker is registered: notice a new version
 *  waiting now or arriving later. (On the very first visit there is nothing
 *  to switch from, so nothing to say.) */
export function registered(r: ServiceWorkerRegistration | undefined) {
  reg = r
  if (!r) return
  // Another tab (or window) of the app switched to the new version: this
  // one still runs the old one, whose files the site may no longer have.
  // It comes along at a quiet moment too, the same way.
  const had = controlled()
  navigator.serviceWorker?.addEventListener('controllerchange', () => { if (had && !applying) newVersionReady() })
  const follow = (w: ServiceWorker | null) => w?.addEventListener('statechange', () => { note('incoming worker: ' + w.state); if (w.state === 'installed' && controlled()) newVersionReady() })
  if (r.waiting && controlled()) newVersionReady()
  // Opening the app asks the site by itself, and a new version found that
  // way may already be on its way down before the page is listening: the
  // app opened on the old one and never heard of the new one until the next
  // opening (or left open, never).
  else follow(r.installing)
  r.addEventListener('updatefound', () => { note('worker found a new version'); follow(r.installing) })
  note('worker registered' + (had ? '' : ', not in charge yet'))
  watch(r)
}

// How often an app left open on screen asks for a new version. The browser
// only asks by itself when a page loads, so without this a phone sitting on
// one chapter would never hear about an update.
const EVERY = 20 * 60 * 1000
// Never ask more than once a minute, however often you switch back and forth.
const GAP = 60 * 1000
let asked = 0
// While you use the app, it asks again every few minutes at most.
const IN_USE = 5 * 60 * 1000
// How long a click or key still proves the window is on screen.
const SEEN = 90 * 1000
let lastUse = 0

/** Whether the app is on screen. The page's own word for it, except in the
 *  Mac app: in full screen, macOS doesn't always tell it it's back from
 *  another desktop (Space), and the page stays "hidden" for hours while
 *  you read in it, so it never asked for, and never switched to, a new
 *  version. There a click, a key or a scroll a moment ago says it too. */
export function onScreen(vis = document.visibilityState, mac = inMacApp(), used = lastUse, now = Date.now()) {
  return vis === 'visible' || (mac && now - used < SEEN)
}

/** Quietly ask for a new version: when the app comes back on screen, when
 *  the connection comes back, and every so often while it stays open. Each
 *  ask is one small request for sw.js; nothing is downloaded unless a new
 *  version is really there. */
function watch(r: ServiceWorkerRegistration) {
  // A tab left behind another one (on a computer, for days) asks too, every
  // so often: found while it's out of sight, the new version is switched to
  // there and then, so it's ready when you come back to it. (A phone stops
  // an app it can't see; it asks again as soon as it's back.)
  const ask = (e?: unknown) => {
    if ((e !== 'timer' && !onScreen()) || !navigator.onLine) return
    if (state === 'ready' || state === 'checking' || Date.now() - asked < GAP) return
    asked = Date.now()
    const why = typeof e === 'string' ? e : (e as Event | undefined)?.type ?? 'use'
    r.update().then(() => note(`asked (${why}): worker answered` + (r.installing || r.waiting ? ', new version' : ', nothing new')),
      x => note(`asked (${why}): worker FAILED ${String((x as Error)?.message ?? x).slice(0, 60)}`))
    secondOpinion(r)
  }
  asked = Date.now() // registering just asked
  document.addEventListener('visibilitychange', ask)
  // Safari can bring a tab back from its page cache without a visibility change.
  addEventListener('pageshow', e => { if ((e as PageTransitionEvent).persisted) ask() })
  addEventListener('online', ask)
  addEventListener('focus', ask)
  // Using the app asks too, now and then: the only sign some windows give
  // that they're back (the Mac app in full screen).
  onUse(() => { if (Date.now() - asked > IN_USE) ask() })
  // Timers stop while the phone sleeps; the visibility check covers waking up.
  setInterval(() => ask('timer'), EVERY)
}

// The worker is one way to hear of a new version; the site's own word
// (version.json) is another. Where the worker's asking comes to nothing (it
// answers "nothing new" for days, or never answers, while the site has moved
// on), the app would stay behind for good with nothing to show for it. So
// each ask also reads the site's version. If it isn't this page's and the
// worker still has nothing after a while, the app switches the other way:
// the old worker is let go and the page is loaded afresh from the site.
// (A long while: for some minutes after a new version goes up, the site can
// still hand the worker its old file while version.json already names the
// new one, and the worker catches up by itself.)
const PATIENCE = 10 * 60 * 1000
const FORCED = 'plain-bible:update-forced'
async function secondOpinion(r: ServiceWorkerRegistration) {
  const b = await siteBuild()
  note('site has ' + (b === null ? 'no answer' : b === __BUILD__ ? 'this version' : 'a NEWER version (' + b + ')'))
  if (!b || b === __BUILD__) return
  await new Promise(done => setTimeout(done, PATIENCE))
  if (state === 'ready' || applying || r.waiting || r.installing) return
  // Not over and over: if loading afresh didn't bring it, leave it an hour.
  try { if (Date.now() - Number(localStorage.getItem(FORCED) || 0) < 60 * 60 * 1000) return note('worker has nothing; already tried afresh this hour') } catch { return }
  note('worker has nothing: switching by loading afresh')
  fresh = b
  ready()
}

// ---- without a service worker -------------------------------------------------
// Some places that open the app have no service worker: Fedi's mini apps on
// iPhone, for one. There the page comes from the web view's own cache, which
// may keep an old copy for a long time. So the app asks the site which
// version it has (version.json, never from a cache), and switches by loading
// the address once with the new version in it, which no cache holds yet.

/** The newer version on the site, once found. */
let fresh: string | null = null
const V = 'v'

async function siteBuild(): Promise<string | null> {
  try {
    const r = await fetch(new URL('version.json?t=' + Date.now(), document.baseURI).href, { cache: 'no-store' })
    if (!r.ok) return null
    const b = (await r.json())?.build
    return typeof b === 'string' && b ? b : null
  } catch { return null }
}

/** After switching (or a repair, index.html), take the marker back out of the address. */
export function dropVersionMark() {
  try {
    const u = new URL(location.href)
    if (u.searchParams.has(V)) { u.searchParams.delete(V); history.replaceState(history.state, '', u.pathname + u.search + u.hash) }
  } catch { /* leave it */ }
}

/** For a copy with no service worker: notice a new version on the site. */
let watching = false
export function watchWithoutWorker() {
  if (reg || watching) return
  watching = true
  const ask = async () => {
    if (reg || !onScreen() || !navigator.onLine) return
    if (state === 'ready' || Date.now() - asked < GAP) return
    asked = Date.now()
    const b = await siteBuild()
    note('no worker; site has ' + (b === null ? 'no answer' : b === __BUILD__ ? 'this version' : 'a NEWER version (' + b + ')'))
    if (b && b !== __BUILD__ && !reg) { fresh = b; newVersionReady() }
  }
  document.addEventListener('visibilitychange', ask)
  addEventListener('pageshow', e => { if ((e as PageTransitionEvent).persisted) ask() })
  addEventListener('online', ask)
  addEventListener('focus', ask)
  onUse(() => { if (Date.now() - asked > IN_USE) ask() })
  setInterval(ask, EVERY)
  setTimeout(ask, 3000)
}

/** How long the update button shows before the app updates by itself. */
export const COUNTDOWN = 60 * 1000
// How long you must have left the screen alone: no tap, scroll or key.
const STILL = 5 * 1000
let readyAt = 0
let lastTouch = 0

/** Things that keep the app from switching by itself while they last
 *  (a prayer being recorded, verses being picked, a sync on its way). */
const holds = new Set<string>()
export function holdUpdate(why: string, on: boolean) {
  if (on) holds.add(why)
  else if (holds.delete(why)) setTimeout(whileAway, 0)
}

// Whether you've touched the app since it opened (a scroll alone may be the
// reader placing its verse), and whether it was opened to somewhere a reload
// would forget: to pray (the 🙏 on the widget, Pray on the app icon, Pray for
// me), or to one verse (the verse of the day widget, a shared verse). The
// switch drops the jump-to verse from the address, so the verse of the day
// opened on the chapter's top (or the last place read) instead, and only a
// second tap on the widget found it.
let tapped = false
/** Whether this address opens on something a switch right away would lose:
 *  anything but the plain reader. (A circle's notification opens the app on
 *  #/circles/…: the app opened on the circle, switched, and came back on
 *  the reader. On iPhone that was "it refreshes after I open it".) */
export const opensToSomething = (hash: string) => !/^#?\/?(?:read(?:\/[^?]*)?)?$/.test(hash)
const openedTo = typeof location !== 'undefined' && opensToSomething(location.hash)
const users = new Set<() => void>()
const onUse = (f: () => void) => users.add(f)
if (typeof addEventListener === 'function') {
  const touched = (e: Event) => {
    lastTouch = Date.now()
    if (e.type === 'scroll') return
    tapped = true
    lastUse = lastTouch
    users.forEach(f => f())
  }
  for (const e of ['pointerdown', 'keydown', 'wheel', 'scroll', 'touchmove']) addEventListener(e, touched, { capture: true, passive: true })
}

/** Out of sight, only what's still going on holds the switch: a reading or
 *  a prayer playing (in a car, on the lock screen), a prayer being recorded,
 *  a sync on its way, words typed and not yet sent. A page left open on a
 *  list or with a menu open comes back fine on the new version. */
export function heldAway(d: Pick<Document, 'activeElement'> = document) {
  if (holds.size) return true
  const a = d.activeElement as (HTMLElement & { value?: string; type?: string }) | null
  if (!a) return false
  if (a.isContentEditable) return !!a.textContent?.trim()
  if (a.matches?.('textarea')) return !!a.value?.trim()
  if (a.matches?.('input') && !/^(checkbox|radio|range|button|submit|color|file)$/.test(a.type ?? '')) return !!a.value?.trim()
  return false
}

/** Whether something is open over the word, or the page isn't the reader:
 *  Circles, the prayer screen, Settings, search, a list. Leaving the app for
 *  a moment with one of those open (to look at a notification, to allow
 *  something in the phone's settings, to copy a code) and coming back to the
 *  app started over on the reader was the app "refreshing at random". The
 *  reader comes back on its verse; nothing else comes back where it was. So
 *  those wait until you're back on the word. */
export function openOver(d: Pick<Document, 'querySelector'> = document) {
  return !!d.querySelector(OVER) || !d.querySelector(READING)
}
/** Anything open over the page. */
const OVER = 'dialog[open], [role="dialog"], [aria-modal="true"], .sb-open'

/** Switching while you're away is unseen on a phone or a tab behind another.
 *  A Mac's window is only on another desktop (Space) and back in a swipe:
 *  there you'd come back to the page loading again, so it waits for a quiet
 *  moment instead. */
function whileAway() {
  if (state !== 'ready' || applying || document.visibilityState !== 'hidden' || heldAway() || openOver()) return
  // The Mac app: once it's been left alone a couple of minutes (another
  // desktop, another app, or just not touched), it switches too, and comes
  // back on the same page and verse.
  if (inMacApp() && Date.now() - Math.max(lastTouch, readyAt) < AWAY_MAC) return
  applyUpdate(0, 'update, while out of sight')
}
const AWAY_MAC = 2 * 60 * 1000

// Just opened (or the Home Screen app started again): a new version that
// comes in within these first seconds, before any tap, is switched to
// straight away, while the page is still settling. Once per few minutes at
// most, so a version that won't take over can't keep reloading the page.
const OPENING = 10 * 1000
const TRIED = 'plain-bible:opened-update'
function justOpened() {
  if (holds.size || tapped || openedTo || typeof performance === 'undefined' || performance.now() > OPENING) return false
  if (document.visibilityState !== 'visible') return false
  // Something opened by itself in those seconds (the prayer screen or a
  // circle, from a notification, the widget or a link the app was sent
  // after it started): the switch would close it again.
  if (opensToSomething(location.hash) || document.querySelector(OVER)) return false
  try {
    const t = Number(sessionStorage.getItem(TRIED) || 0)
    if (Date.now() - t < 5 * 60 * 1000) return false
    sessionStorage.setItem(TRIED, String(Date.now()))
  } catch { return false }
  return true
}

/** Whether switching now could lose or interrupt something: anything open
 *  over the word (a note, the prayer screen, Settings, search), typing,
 *  verses selected, reading aloud, a tap or scroll a moment ago, or being
 *  on any page other than the reader. */
export function busy(now = Date.now(), d: Pick<Document, 'querySelector' | 'activeElement'> = document) {
  if (holds.size || now - lastTouch < STILL) return true
  const a = d.activeElement as HTMLElement | null
  if (a && (a.matches?.('input, textarea, select') || a.isContentEditable)) return true
  if (d.querySelector('dialog[open], [role="dialog"], [aria-modal="true"], .sb-open, .selbar, .listen, .picked')) return true
  // Only while reading: the reader comes back on the very verse, but a list
  // (search results, Saved, a circle, a Settings page) would come back at
  // its top. Those wait until you're back on the word, or leave the app.
  // (On a big screen the chapter sits in the open book, one level deeper:
  // looking only right under the reader, a Mac or a laptop showing the open
  // book never found it, so never switched while open.)
  return !d.querySelector(READING)
}
/** The chapter you're reading: right under the reader, or in the open book. */
export const READING = '.reader > article.chapter, .reader > .spread-box > article.chapter'

/** A new version is in. Switching right away could pull the page out from
 *  under you mid-sentence (search open, a note half typed), so the button
 *  shows for a minute first, and then it waits for a quiet moment. */
let confirming = false
export function newVersionReady() {
  if (state === 'ready' || applying || confirming) return
  if (!fresh && !newerThanPage()) return
  // A version waiting (or found on the site) is news for sure. Without one,
  // the news is only that a version started up and took over, and right
  // after an update Safari (and the Mac and iPhone apps) can say that about
  // the very version this page already runs, a few seconds late: it showed
  // Update again, and the app switched a second time by itself a minute
  // later. So ask the site which version it has, and switch only if it isn't
  // this page's. (Offline, the news is believed, as before.)
  if (fresh || reg?.waiting) return ready()
  confirming = true
  siteBuild().then(b => {
    confirming = false
    if (isNews(b)) ready()
  })
}

/** Whether the site's version (null: couldn't ask) is news to this page. */
export const isNews = (site: string | null, mine: string = __BUILD__) => site === null || site !== mine

/** Whether this page came back on the version it was switching away from:
 *  the switch was let go before the new version had taken over (a slow
 *  phone). `left`: the version the switch left, noted as it began. */
export const cameBack = (left: string | null, mine: string = __BUILD__) => !!left && left === mine

const LEFT = 'plain-bible:left-version'
// Read once: the version the last switch left, if this page is its arrival.
const leftVersion = (() => {
  try { const v = sessionStorage.getItem(LEFT); sessionStorage.removeItem(LEFT); return v } catch { return null }
})()

function ready() {
  if (state === 'ready' || applying) return
  // You just asked for it: switch now.
  if (state === 'checking') { set('ready'); return applyUpdate(0, 'update, you asked in Settings') }
  readyAt = Date.now()
  note('new version ready')
  // The switch you made a moment ago came back on the old version: finish
  // it now, under the plain sheet, not with another Update and a second
  // switch by itself a minute later. Once only (leftVersion isn't noted
  // again unless a switch begins).
  if (cameBack(leftVersion) && performance.now() < OPENING) return applyUpdate(0, 'update, finishing a switch that came back old')
  // Just opened: the app switches straight away, under the plain sheet.
  // The Update button isn't shown for it: it only flashed up as the sheet
  // came down, a button that vanished before it could be tapped.
  if (justOpened()) return applyUpdate(0, 'update, app just opened')
  set('ready')
  document.addEventListener('visibilitychange', whileAway)
  // Timers stop while the phone sleeps; checking every couple of seconds
  // picks up again as soon as it wakes. Out of sight (a tab behind another,
  // a reading that just ended in the car), it switches once nothing holds it.
  const tick = setInterval(() => {
    if (applying) return clearInterval(tick)
    if (!onScreen()) return whileAway()
    if (Date.now() - readyAt < COUNTDOWN || busy()) return
    clearInterval(tick)
    applyUpdate(0, 'update, quiet moment on the reader')
  }, 2000)
  whileAway()
}

/** When the update button showed, for its countdown ring. */
export const readySince = () => readyAt

let applying = false
/** Switch to the new version now (you come back on the same verse). The
 *  page goes under a plain sheet and comes back on the new version
 *  (index.html and the reader), so it doesn't blink. `after`: wait this
 *  long before the sheet comes down (the Update button filling up), while
 *  the new version already takes over. */
export function applyUpdate(after = 0, why = 'update, cloud tapped') {
  if (applying) return
  applying = true
  // The last switch came back on the old version (the waiting one never
  // took over: seen on iPhone, which then stayed behind and switched again
  // and again). Second try: the other way, loading afresh from the site.
  const again = cameBack(leftVersion) && !!reg && navigator.onLine
  noteRestart(why + (again ? ' (second try, loaded afresh)' : fresh && !reg?.waiting ? ' (loaded afresh)' : ''))
  // The address leads to the verse on top of the screen (the reader keeps
  // it saved), not to a verse you jumped to earlier.
  const hash = withoutVerse(location.hash)
  if (hash !== location.hash) history.replaceState(history.state, '', hash)
  // A plain sheet in the page's own color comes down over everything first
  // (styles.css), and the new version starts under it (index.html): no
  // half-drawn page, no bars left showing, no blink.
  const cover = () => document.documentElement.classList.add('updating')
  if (after > 0) setTimeout(cover, after)
  else cover()
  try {
    sessionStorage.setItem('plain-bible:arriving', '1')
    // The page that comes back is just opened too: it mustn't switch again.
    sessionStorage.setItem(TRIED, String(Date.now()))
    // Which version this was, so the page that comes back knows whether it
    // really is the new one (cameBack). Not noted when finishing a switch
    // that came back, so that can't go round and round.
    if (!cameBack(leftVersion)) sessionStorage.setItem(LEFT, __BUILD__)
  } catch { /* it only comes down */ }
  const covered = Date.now() + after + (matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 320)
  // Never pull the page away before the sheet is all the way down.
  const leave = (go: () => void) => setTimeout(go, Math.max(0, covered - Date.now()))
  const waiting = reg?.waiting
  const afresh = (mark: string) => {
    const u = new URL(location.href)
    u.searchParams.set(V, mark.replace(/\W+/g, ''))
    const go = () => leave(() => location.replace(u.href))
    if (reg) {
      try { localStorage.setItem(FORCED, String(Date.now())) } catch { /* it tries again later */ }
      reg.unregister().catch(() => {}).then(go)
    } else go()
  }
  if (again) afresh(fresh ?? String(Date.now()))
  else if (waiting && navigator.serviceWorker) {
    // The waiting version takes over, then the page reloads onto it.
    // Only one reload: once the new version has taken over, the page waits
    // for it to finish starting up (that can take a few seconds on a phone),
    // and reloading again then would start the whole wait over.
    let tookOver = false
    navigator.serviceWorker.addEventListener('controllerchange', () => { tookOver = true; leave(() => location.reload()) }, { once: true })
    waiting.postMessage({ type: 'SKIP_WAITING' })
    setTimeout(() => { if (!tookOver) location.reload() }, 3000 + after)
  } else if (fresh) {
    // No service worker: an address no cache has seen brings the new page.
    // With a worker that never brought the new version (secondOpinion), it
    // is let go first, or it would hand the old page back.
    afresh(fresh)
  } else leave(() => location.reload())
}

/** Ask the site for a new version. If there is one, it is downloaded and the
 *  app switches to it; if not, say so for a moment. */
export async function checkForUpdate() {
  if (state === 'ready') return applyUpdate(0, 'update, you asked in Settings')
  if (state === 'checking') return
  if (!navigator.onLine) return set('offline')
  if (!reg) {
    set('checking')
    asked = Date.now()
    const b = await siteBuild()
    if (b && b !== __BUILD__) { fresh = b; set('ready'); return applyUpdate(0, 'update, you asked in Settings') }
    return set(b ? 'current' : 'idle')
  }
  set('checking')
  asked = Date.now()
  try {
    await reg.update()
    const incoming = reg.installing || reg.waiting
    note('you asked: worker says ' + (incoming ? 'new version' : 'nothing new'))
    if (!incoming) {
      // The worker's word against the site's own: if the site has moved on,
      // switch by loading afresh (see secondOpinion).
      const b = await siteBuild()
      note('site has ' + (b === null ? 'no answer' : b === __BUILD__ ? 'this version' : 'a NEWER version (' + b + ')'))
      if (b && b !== __BUILD__) { fresh = b; set('ready'); return applyUpdate(0, 'update, you asked in Settings') }
      return set('current')
    }
    // It downloads, then reports in through newVersionReady. Give up
    // waiting after a while (a weak connection).
    await new Promise<void>(done => {
      const t = setTimeout(done, 30000)
      const watch = () => { if (incoming.state !== 'installing') { clearTimeout(t); done() } }
      incoming.addEventListener('statechange', watch)
      watch()
    })
    if ((state as UpdateState) === 'checking') { if (reg.waiting) newVersionReady(); else set('idle') }
  } catch (x) {
    note('you asked: worker FAILED ' + String((x as Error)?.message ?? x).slice(0, 60))
    set(navigator.onLine ? 'idle' : 'offline')
  }
}
