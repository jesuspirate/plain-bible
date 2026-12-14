// Putting the Bible on the Home Screen. Opened in a phone's browser, the app
// offers it now and then (install.tsx shows how); on the Home Screen,
// never. Small and loaded with the app, so Chrome's one-tap install offer,
// which comes only once, early, isn't missed.

type InstallPrompt = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }

const nav = (typeof navigator === 'undefined' ? {} : navigator) as Navigator & { standalone?: boolean }
const mode = (m: string) => typeof matchMedia !== 'undefined' && matchMedia(`(display-mode: ${m})`).matches

export const isIPhone = () => /iPhone|iPad|iPod/.test(nav.userAgent ?? '')
  // iPads ask for the desktop site and call themselves a Mac.
  || (/Macintosh/.test(nav.userAgent ?? '') && (nav.maxTouchPoints ?? 0) > 1)
export const isAndroid = () => /Android/.test(nav.userAgent ?? '')
/** Already on a Home Screen (or in its own window on a computer). */
/** The App Store app (ios/), which shows this site in its own window. */
export const inStoreApp = () => /QuietBibleApp\//.test(nav.userAgent ?? '')
/** That app running on a Mac, where its window never really goes away. */
export const inMacApp = () => /QuietBibleMac\//.test(nav.userAgent ?? '')
export const installed = () => nav.standalone === true || mode('standalone') || mode('fullscreen') || mode('minimal-ui')
/** Inside an app that shows the site in its own window, where "Add to Home
 *  Screen" isn't there or means nothing: the App Store, Google Play and
 *  Microsoft Store apps,
 *  and wallet apps with mini apps (Fedi), which bring Nostr or Lightning. */
export const inOtherApp = () => {
  const w = (typeof window === 'undefined' ? {} : window) as { nostr?: unknown; webln?: unknown; fedi?: unknown; fediInternal?: unknown }
  return inStoreApp() || inMacApp() || fromPlayStore() || fromMicrosoftStore() || !!(w.nostr || w.webln || w.fedi || w.fediInternal)
}
/** Putting it on the Home Screen helps: a phone's own browser, not yet there. */
export const homeScreenHelps = () => !installed() && !inOtherApp()

// Opened from the Google Play app (android/): its first page load comes with
// this referrer (com.myquietbible.android since December 2026; the first
// listing and the other stores' builds are com.myquietbible.app), and the tab keeps a note so a reload still knows. A session
// note, not a saved one, because the Play app and Chrome share the site's storage.
const PLAY_KEY = 'plain-bible:play-app'
const PLAY_REFERRER = /^android-app:\/\/com\.myquietbible\.(app|android)(\/|$)/
export const fromPlayStore = () => {
  try {
    if (typeof document !== 'undefined' && PLAY_REFERRER.test(document.referrer)) sessionStorage.setItem(PLAY_KEY, '1')
    // The Amazon and Huawei app (its own WebView, no Chrome) says so in its user agent.
    if (typeof navigator !== 'undefined' && /QuietBibleAndroid\//.test(navigator.userAgent)) return true
    return sessionStorage.getItem(PLAY_KEY) === '1'
  } catch { return false }
}

// Opened from the Microsoft Store app on Windows (a PWABuilder package that
// opens the site in Edge's own window): Windows sends this referrer on launch.
// A session note for reloads, as for Google Play.
const MS_KEY = 'plain-bible:ms-store-app'
export const fromMicrosoftStore = () => {
  try {
    if (typeof document !== 'undefined' && document.referrer.startsWith('app-info://platform/microsoft-store')) sessionStorage.setItem(MS_KEY, '1')
    return sessionStorage.getItem(MS_KEY) === '1'
  } catch { return false }
}

let offer: InstallPrompt | undefined
export const INSTALL_EVENT = 'plain-bible:install'
if (typeof window !== 'undefined') {
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); offer = e as InstallPrompt; dispatchEvent(new Event(INSTALL_EVENT)) })
  addEventListener('appinstalled', () => { offer = undefined; done(); dispatchEvent(new Event(INSTALL_EVENT)) })
}
/** The browser can install it in one tap (Chrome, Edge, Samsung Internet). */
export const canInstall = () => !!offer
export async function installNow(): Promise<boolean> {
  const o = offer
  if (!o) return false
  offer = undefined
  await o.prompt()
  const { outcome } = await o.userChoice
  if (outcome === 'accepted') done()
  dispatchEvent(new Event(INSTALL_EVENT))
  return outcome === 'accepted'
}

/** Opens the steps from Settings, any time. */
export const HOME_SCREEN_EVENT = 'plain-bible:home-screen'
export const openHomeScreen = () => dispatchEvent(new Event(HOME_SCREEN_EVENT))

// Shown by itself after the tour, then again now and then for whoever closed
// it, further apart each time (2, 4, 7, 14, then every 30 days), so someone who
// skipped it isn't left without it. Settings has it any time. Never once it's
// on the Home Screen.
const KEY = 'plain-bible:home-screen'
const DAY = 864e5
const GAPS = [0, 2, 4, 7, 14, 30]
export const homeScreenGap = (n: number) => GAPS[Math.min(n, GAPS.length - 1)] * DAY
type Seen = { n: number; at: number; done?: boolean }
const seen = (): Seen => { try { return { n: 0, at: 0, ...JSON.parse(localStorage.getItem(KEY) || '{}') } } catch { return { n: 0, at: 0, done: true } } }
const save = (s: Seen) => { try { localStorage.setItem(KEY, JSON.stringify(s)) } catch { /* ignore */ } }
function done() { save({ ...seen(), done: true }) }
export function homeScreenDue(now = Date.now()) {
  if (!homeScreenHelps() || !(isIPhone() || isAndroid())) return false
  const s = seen()
  return !s.done && now - s.at >= homeScreenGap(s.n)
}
export const markHomeScreenShown = (now = Date.now()) => { const s = seen(); save({ ...s, n: s.n + 1, at: now }) }

/** On Android, in a browser other than Chrome (a phone maker's own browser, or
 *  a page opened inside another app) where the microphone may never be
 *  allowed: a link that opens the same page in Chrome, if it's there. */
export function openInChrome(): string | undefined {
  const ua = nav.userAgent ?? ''
  if (!isAndroid() || installed() || inOtherApp()) return
  const chrome = /Chrome\/[\d.]+ Mobile Safari\/[\d.]+$/.test(ua) && !/; wv\)|Version\/|SamsungBrowser/.test(ua)
  if (chrome) return
  return `intent://${location.host}${location.pathname}${location.search}#Intent;scheme=https;package=com.android.chrome;end`
}
