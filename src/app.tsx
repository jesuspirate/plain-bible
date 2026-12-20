import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Catalog, DataSource, refreshSaved } from './lib/data'
import { Reader } from './reader'
import { Search } from './search'
import { follow, following, hosting, isCode, isLinkHandle, LIVE_EVENT, LIVE_SLIDES, LIVE_START, LivePassage, waitFor, waiting } from './lib/liveState'
import { AppContext, defaultSettings, FONTS, go, loadSettings, prayNow, PRAY_EVENT, readPath, resumePath, Route, saveSettings, Settings, SETTINGS_EVENT, PrayAt, openSettings, openCircles, SHARE_EVENT, ShareRequest, inCircles, useApp, useRoute, welcomeTheme, TOUR_EVENT, SHOW_VERSE_BAR, VERSE_BAR_EVENT, SHOW_SEARCH_WAYS, tourDue, parseHash, STUDY_EVENT, openStudy, PICK_EVENT, versePick, StudyBring } from './state'
import { Versions } from './versions'
import { SearchBar } from './searchbar'
import { followSettings, ListenPlayer } from './listen'
import { Saved } from './saved'
import { BookmarkIcon, GlobeIcon, HistoryIcon, LayoutIcon, SpeakerIcon, StudyIcon } from './icons'
import { useHoverPeek } from './hoverpeek'
import { applyUpdate, COUNTDOWN, holdUpdate, readySince, useUpdate } from './lib/update'
import { loadTrail, onTrail, previous, Trail, visit, Visit } from './lib/history'
import { formatRef } from './lib/refs'
import { plain } from './lib/text'
import { loadMarks, Marks, saveMarks } from './lib/marks'
import { LeftNote, touchSettings, useSync } from './account'
import { loadAccount, pendingEmail, setPendingEmail } from './lib/sync'
import { closeSettingsPage, noteSettingsFrom, SettingsSheet, SettingsView } from './settings'
import { START_STEPS, StepsPill } from './suggest'
import { resumeSteps, startSteps } from './lib/steps'
import { loadPlace, savePlace, withoutVerse } from './lib/place'
import { MoveWelcome } from './move'
import { ContinueOffer } from './continue'
import { DAYS_EVENT } from './lib/streaks'
import { checkCircleNews } from './lib/circleNews'
import { ApproveCard } from './approve'
import { PendingDeviceCode } from './devicecode'
import { readerVersions } from './lib/passage'
import { fromStandard } from './lib/versification'
import { currentLang, pickLang, setLang, t } from './i18n'
import { showTapHints } from './taphint'
import { fine } from './gesture'
import { overlayOpen } from './lib/overlay'
import { enterPutsKeyboardAway } from './lib/enter'
import { fediWelcomeDue } from './lib/nostr'
import { HOME_SCREEN_EVENT, homeScreenDue, inStoreApp, markHomeScreenShown } from './lib/install'
import { canHideClock, nativeNotify, tellNative } from './lib/nativeNotify'
import { hello } from './lib/hello'
import { AWAY, useSideways } from './sideways'
import { useBookAway, useBookAwayTick } from './bookAway'
import { useRecording } from './lib/recordMode'
import { useLeave } from './motion'
import { noteRestart } from './lib/restarts'

// The status bar color the page loaded with (set in index.html before first paint).
const LOAD_TINT = document.querySelector('meta[name="theme-color"]')?.getAttribute('content')
const IOS_HOME_SCREEN = (navigator as { standalone?: boolean }).standalone === true

/** Match the phone's status bar (and the browser bar) to the theme. iPhone
 *  home-screen apps only read this color when the page loads, and reloading
 *  on the tap made every theme change pause. So the theme switches at once,
 *  and the page reloads quietly the next time the app goes to the
 *  background (it comes back on the same verse, with the bar matching). */
function setTint(bg: string) {
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg)
  // Installing on Android takes the window color from this theme's manifest
  // (vite.config.ts), so the keyboard doesn't slide in over a light window.
  const theme = ({ '#faf8f3': 'light', '#f4ecd8': 'sepia', '#16161a': 'dark' } as Record<string, string>)[bg]
  if (theme) document.querySelector('link[rel="manifest"]')?.setAttribute('href', `./manifest-${theme}.webmanifest`)
}
// In the iPhone app, prayers recorded on an Apple Watch wait to be taken in:
// when the app opens, when it comes back, and when one arrives while it's open.
if (inStoreApp()) {
  const take = () => { import('./lib/watch').then(m => m.fromWatch()).catch(() => {}) }
  setTimeout(take, 3000)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') take() })
  addEventListener('quietbible:watch', take)
}
if (IOS_HOME_SCREEN && !inStoreApp()) {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') return
    if (document.querySelector('meta[name="theme-color"]')?.getAttribute('content') === LOAD_TINT) return
    // The reader saves the verse on top as the page goes; drop any
    // jump-to verse so it comes back on that one.
    history.replaceState(history.state, '', withoutVerse(location.hash))
    noteRestart('theme changed: status bar color')
    location.reload()
  })
}

// Nothing saved yet: this is the app's very first start on this address.
const FIRST_START = (() => { try { return !localStorage.getItem('plain-bible:settings') } catch { return false } })()

const data = new DataSource(new URL('data/', document.baseURI).href)

export function App() {
  // Enter on a phone keyboard puts it away and does the box's main action (lib/enter.ts).
  useEffect(() => enterPutsKeyboardAway(), [])
  const [catalog, setCatalog] = useState<Catalog>()
  const [error, setError] = useState('')
  const [settings, setSettings] = useState<Settings>()
  const [marks, setMarksState] = useState<Marks>(loadMarks)
  const route = useRoute()
  const setMarks = (fn: (m: Marks) => Marks) => setMarksState(m => { const n = fn(m); saveMarks(n); return n })

  useEffect(() => {
    const start = (c: Catalog) => {
      const ids = new Set(c.translations.map(t => t.id))
      const s = { ...defaultSettings(c), ...loadSettings() } as Settings & { favorite?: string }
      // The first start opens in the theme chosen on the welcome page, if one was.
      if (FIRST_START) s.theme = welcomeTheme() ?? s.theme
      s.myVersions = s.myVersions.filter(id => ids.has(id))
      // "Open … every time" was a second, hidden choice of Bible beside the
      // one you read, and the app opened in it. It is now your Bible, sent
      // to your other devices as your latest choice.
      if (s.favorite !== undefined) {
        if (ids.has(s.favorite) && s.favorite !== s.version) { s.version = s.favorite; touchSettings(['version']) }
        delete s.favorite
      }
      if (!ids.has(s.version)) s.version = c.translations[0].id
      setCatalog(c); setSettings(s)
    }
    // Open straight away with the list of versions kept from last time, and
    // swap in the fresh one when it arrives. Waiting for the network first
    // would hold the app on "Loading…" for seconds on a weak connection.
    const kept = data.keptCatalog()
    if (kept) start(kept)
    data.catalog().then(c => {
      if (!kept) start(c)
      else if (JSON.stringify(c) !== JSON.stringify(kept)) setCatalog(c)
    }).catch(e => { if (!kept) setError(String(e.message || e)) })
  }, [])

  useEffect(() => { if (settings) saveSettings(settings) }, [settings])
  // The Apple Watch app shows the same 🙏 as here.
  const tone = settings?.prayTone
  useEffect(() => {
    if (tone !== undefined && inStoreApp()) import('./lib/watch').then(m => m.tellWatchTone(tone)).catch(() => {})
  }, [tone])
  // Your 🙏, in your skin tone, for styles.css: the faint mark by the verse a
  // prayer would keep, and on a computer the mouse over something that ties
  // verses to a prayer.
  useEffect(() => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><text x="16" y="25" font-size="24" text-anchor="middle">🙏${tone ?? ''}</text></svg>`
    document.documentElement.style.setProperty('--pray-cursor', `url("data:image/svg+xml,${encodeURIComponent(svg)}") 16 16, pointer`)
    document.documentElement.style.setProperty('--pray-mark', JSON.stringify('🙏' + (tone ?? '')))
  }, [tone])
  if (settings) followSettings(settings)

  // A new language in Settings (or from another device): its words load,
  // then everything is drawn again in it.
  const [words, setWords] = useState(0)
  const language = settings && pickLang(settings.language)
  useEffect(() => {
    if (language && language !== currentLang()) setLang(language).then(() => setWords(n => n + 1)).catch(() => {})
  }, [language])

  // Holding the app icon on iPhone, iPad and Mac shows "Pray", which opens
  // the prayer screen already listening (#/pray, as the widget's 🙏). The app
  // names it in its own three languages; this hands it the word in yours.
  useEffect(() => {
    if (inStoreApp()) tellNative({ op: 'shortcut', pray: t('Pray') })
    // The gentle prayer reminder, if turned on: its words in your language.
    if (inStoreApp()) import('./lib/nudge').then(m => { if (m.nudgeOn()) m.tellNudge() }).catch(() => {})
  }, [language, words])

  // Settings > Extras > Hide the clock when upright: the App Store app on an
  // iPad does it (BibleViewController.swift) and keeps it for the next start.
  const hideClock = !!settings?.hideClock
  useEffect(() => {
    if (settings && inStoreApp() && canHideClock()) tellNative({ op: 'clock', hide: hideClock })
  }, [hideClock, !!settings])

  // The iPhone widget's verse of the day: read in your Bible, named in the
  // app's language, from a month of days and your saved verses. Handed over
  // a while after the page is up, and again when any of those change or the
  // app comes back on a new day. Only in an App Store app that has the widget.
  const ownBible = settings?.version
  useEffect(() => {
    if (!ownBible || !inStoreApp() || !nativeNotify()) return
    const send = () => { import('./lib/dailyVerse').then(m => m.sendDaily(data.bible(ownBible), ownBible, marks)).catch(() => {}) }
    const timer = setTimeout(send, 4000)
    const back = () => { if (document.visibilityState === 'visible') send() }
    document.addEventListener('visibilitychange', back)
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', back) }
  }, [ownBible, marks, language, words])

  // Before the paint, so a theme tap shows in the very next frame.
  useLayoutEffect(() => {
    if (!settings) return
    const root = document.documentElement
    root.dataset.theme = settings.theme
    root.dataset.hl = settings.highlight
    root.dataset.over = settings.overHl ?? 'deeper'
    root.dataset.vn = settings.verseNumbers
    root.style.setProperty('--font-size', settings.fontSize + 'px')
    root.style.setProperty('--reading', FONTS.find(f => f.id === settings.font)!.family)
    const tint = () => setTint(getComputedStyle(root).getPropertyValue('--bg').trim())
    tint()
    const dark = matchMedia('(prefers-color-scheme: dark)')
    dark.addEventListener('change', tint)
    return () => dark.removeEventListener('change', tint)
  }, [settings])

  // Keep your Bible saved for offline use, and ask the browser not to clear saved Bibles.
  // With Strong's numbers on, the Hebrew and Greek lexicons are kept too, and
  // your Bible's numbers when they come in a file of their own.
  const offlineId = settings?.version
  const strongs = !!settings?.strongs
  const offlineTags = !!catalog?.translations.find(v => v.id === offlineId)?.strongsFile
  useEffect(() => {
    if (!offlineId) return
    if (!('caches' in window)) return
    navigator.storage?.persist?.().catch(() => {})
    const paths = [`bibles/${offlineId}.json`, ...(strongs ? ['strongs-hebrew.json', 'strongs-greek.json'] : []),
      ...(strongs && offlineTags ? [`bibles/${offlineId}.strongs.json`] : [])]
    caches.open('bible-data').then(c => Promise.all(paths.map(async p => {
      const url = data.url(p)
      if (!(await c.match(url))) await c.add(url)
    }))).catch(() => {})
  }, [offlineId, strongs, offlineTags])

  // A fixed text reaches Bibles already saved on this device (src/lib/data.ts),
  // and the day's anonymous hello is counted (src/lib/hello.ts).
  useEffect(() => {
    const t = setTimeout(() => { refreshSaved(data.url('')).catch(() => {}); hello() }, 5000)
    return () => clearTimeout(t)
  }, [])

  // The reader manages its own scroll position; other pages start at the top.
  const page = route.path[0] || 'read'
  useEffect(() => { if (page !== 'read') window.scrollTo(0, 0) }, [page])

  // The prayer overlay loads only when first opened, so it costs nothing at startup.
  const [Prayer, setPrayer] = useState<typeof import('./prayer').Prayer>()
  const [praying, setPraying] = useState(false)
  const [prayAt, setPrayAt] = useState<PrayAt>()
  useEffect(() => {
    const on = (e: Event) => {
      const at = (e as CustomEvent<PrayAt | undefined>).detail
      // Circles open whole: their code and the list kept on this phone are
      // ready before the card shows, so it never grows into place in front of you.
      import('./prayer')
        .then(m => at?.circles ? Promise.race([m.warmCircles(at.circle?.id).catch(() => {}), new Promise(r => setTimeout(r, 400))]).then(() => m) : m)
        .then(m => { setPrayAt(at); setPraying(true); setPrayer(() => m.Prayer) }, () => {})
    }
    addEventListener(PRAY_EVENT, on)
    return () => removeEventListener(PRAY_EVENT, on)
  }, [])
  // For people in a circle, Circles gets ready a few seconds after the app
  // opens, while nothing else is happening: its code (already on the phone)
  // and the list kept on this phone. Otherwise the first tap after the app
  // opened (an iPhone Home Screen app opens afresh each time) waited for all
  // that, and for the phone's storage to wake up, before the card showed.
  useEffect(() => {
    if (!inCircles()) return
    const t = setTimeout(() => { import('./prayer').then(m => m.warmCircles()).catch(() => {}) }, 4000)
    return () => clearTimeout(t)
  }, [])
  // #/pray (the 🙏 on the iPhone Home Screen widget): back to the page you
  // were reading, with the prayer screen open over it, already listening.
  // (#/circles, the widget's other button, already opens Circles: circles.tsx.)
  useEffect(() => {
    if (page !== 'pray') return
    if (parseHash().path[0] === 'pray') go('read', true)
    prayNow()
  }, [page])
  // #/carry: Circles, with Carry me open (ready for a widget button later).
  useEffect(() => {
    if (page !== 'carry') return
    go('read', true)
    if (inCircles()) import('./circles').then(m => { m.carryOnOpen(); openCircles() }).catch(() => {})
  }, [page])

  // Settings rise as a sheet from the button in the top right corner.
  const [settingsOpen, setSettingsOpen] = useState(false)
  useEffect(() => {
    const on = () => setSettingsOpen(true)
    addEventListener(SETTINGS_EVENT, on)
    return () => removeEventListener(SETTINGS_EVENT, on)
  }, [])
  useEffect(() => { setSettingsOpen(false) }, [route.path.join('/')])
  // An email code on its way when the page reloaded (on iPhone, going to
  // Mail for it can do that): back to the code box, where it was.
  useEffect(() => {
    const p = pendingEmail(), add = pendingEmail(true)
    if (p && loadAccount()) setPendingEmail(null)
    const at = (p && !loadAccount() ? p : add && loadAccount() ? add : null)?.place
    if (!at || at === 'page') return
    const id = setTimeout(() => at === 'settings' ? openSettings('sync') : openCircles(), 300)
    return () => clearTimeout(id)
  }, [])

  // Study mode loads only when opened (Settings, or n on a keyboard), over
  // the chapter you were reading.
  const [Study, setStudy] = useState<typeof import('./study').Study>()
  const [studyAt, setStudyAt] = useState<{ book: string; chapter: number }>()
  const [studyPage, setStudyPage] = useState<string>()
  const [studyBring, setStudyBring] = useState<StudyBring>()
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent).detail as string | StudyBring | undefined
      setStudyPage(typeof d === 'string' ? d : undefined)
      setStudyBring(d && typeof d === 'object' ? d : undefined)
      setSettingsOpen(false)
      const r = parseHash().path
      const here = d && typeof d === 'object' ? d : r[0] === 'read' && r.length >= 4 ? { book: r[2], chapter: +r[3] || 1 } : loadPlace()
      setStudyAt(here ? { book: here.book, chapter: here.chapter } : undefined)
      import('./study').then(m => setStudy(() => m.Study)).catch(() => {})
    }
    addEventListener(STUDY_EVENT, on)
    return () => removeEventListener(STUDY_EVENT, on)
  }, [])
  // While a live sermon is on, preaching or following, the app never switches
  // to a new version by itself: that reload would take people out of it
  // mid-sermon. It switches once the sermon ends (or the update is tapped).
  useEffect(() => {
    const check = () => holdUpdate('live', !!(hosting() || following()))
    check()
    addEventListener(LIVE_EVENT, check)
    const t = setInterval(check, 60_000) // a sermon that ends by itself
    return () => { removeEventListener(LIVE_EVENT, check); clearInterval(t); holdUpdate('live', false) }
  }, [])
  // Preaching from Study mode and the page started over (an update, the Mac
  // app's web page restarted): back in Study mode on the preached page, not
  // on the reader with only the live bar left. (Study mode notes itself open
  // in this window; study.tsx.)
  useEffect(() => {
    let open = false
    try { open = sessionStorage.getItem('plain-bible:study-open') === '1' } catch { /* private mode */ }
    const h = hosting()
    if (open && h) openStudy(h.page)
  }, [])
  // "n" on a keyboard opens study mode from the Bible, the way "/" opens search.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.key !== 'n' && e.key !== 'N') || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return
      if ((e.target as HTMLElement).closest?.('input, textarea, select, dialog, [contenteditable]')) return
      if (document.querySelector('.study, dialog[open]') || (parseHash().path[0] || 'read') !== 'read') return
      e.preventDefault(); openStudy()
    }
    addEventListener('keydown', on)
    return () => removeEventListener('keydown', on)
  }, [])

  // Report a problem → Show what happens: Settings steps aside and the
  // person uses the app as usual until they tap Stop, then Settings opens
  // again on the report. A recording carries on if the app reloads.
  const [recordingSteps, setRecordingSteps] = useState(resumeSteps)
  useEffect(() => {
    const on = () => {
      setSettingsOpen(false)
      if (parseHash().path[0] === 'settings') go('read')
      setTimeout(() => { startSteps(); setRecordingSteps(true) }, 250)
    }
    addEventListener(START_STEPS, on)
    return () => removeEventListener(START_STEPS, on)
  }, [])

  // Show me, under Audio in Settings: back to the reader, then a verse's bar.
  useEffect(() => {
    const on = () => {
      setSettingsOpen(false)
      if ((parseHash().path[0] || 'read') !== 'read') go('read')
      setTimeout(() => dispatchEvent(new Event(VERSE_BAR_EVENT)), 450)
    }
    addEventListener(SHOW_VERSE_BAR, on)
    return () => removeEventListener(SHOW_VERSE_BAR, on)
  }, [])
  // Try it now under Search bar: back to the top of the chapter, where the
  // fingertip taps its title, then (on a touch screen) pulls down.
  useEffect(() => {
    const on = () => {
      setSettingsOpen(false)
      if ((parseHash().path[0] || 'read') !== 'read') go('read')
      setTimeout(() => {
        window.scrollTo(0, 0)
        const title = [...document.querySelectorAll('.reader article.chapter .chapter-title')].find(el => {
          const r = el.getBoundingClientRect()
          return r.width > 0 && r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight
        })
        if (!title) return
        showTapHints([{ el: title, label: fine ? t('Click the chapter title, or press /') : t('Tap the chapter title') }])
      }, 450)
    }
    addEventListener(SHOW_SEARCH_WAYS, on)
    return () => removeEventListener(SHOW_SEARCH_WAYS, on)
  }, [])

  // The guided tour loads only when it opens: once for everyone, as soon as
  // the reader is up with nothing else over it, or from Settings any time.
  const [Tour, setTour] = useState<typeof import('./tour').Tour>()
  const showTour = () => import('./tour').then(m => setTour(() => m.Tour)).catch(() => {})
  useEffect(() => {
    const on = () => {
      setSettingsOpen(false)
      if ((parseHash().path[0] || 'read') !== 'read') go('read')
      setTimeout(showTour, 450)
    }
    addEventListener(TOUR_EVENT, on)
    return () => removeEventListener(TOUR_EVENT, on)
  }, [])
  // Inside Fedi, before the tour: "Welcome in!", one tap to sign in with
  // the Nostr key (see fediwelcome). Never shown anywhere else.
  const [FediWelcome, setFediWelcome] = useState<typeof import('./fediwelcome').FediWelcome>()
  useEffect(() => {
    if (page !== 'read' || !fediWelcomeDue()) return
    let timer = 0
    const tryNow = () => {
      if (!fediWelcomeDue()) return
      if (overlayOpen() || !document.querySelector('.reader article.chapter')) timer = window.setTimeout(tryNow, 1000)
      else import('./fediwelcome').then(m => setFediWelcome(() => m.FediWelcome)).catch(() => {})
    }
    timer = window.setTimeout(tryNow, 600)
    return () => clearTimeout(timer)
  }, [page])
  useEffect(() => {
    if (page !== 'read' || !tourDue()) return
    let timer = 0
    const tryNow = () => {
      if (!tourDue()) return
      // Not in the middle of a sermon: the tour waits until it's over.
      if (fediWelcomeDue() || following() || hosting() || overlayOpen() || !document.querySelector('.reader article.chapter')) timer = window.setTimeout(tryNow, 2000)
      else showTour()
    }
    timer = window.setTimeout(tryNow, 1500)
    return () => clearTimeout(timer)
  }, [page])

  // In a phone's browser, once the tour is done: how to put the Bible on the
  // Home Screen (a few times at most, days apart), or from Settings any time.
  const [HomeScreen, setHomeScreen] = useState<typeof import('./install').HomeScreen>()
  const showHomeScreen = () => import('./install').then(m => setHomeScreen(() => m.HomeScreen)).catch(() => {})
  useEffect(() => {
    const on = () => { setSettingsOpen(false); setTimeout(showHomeScreen, 300) }
    addEventListener(HOME_SCREEN_EVENT, on)
    return () => removeEventListener(HOME_SCREEN_EVENT, on)
  }, [])
  useEffect(() => {
    if (page !== 'read' || !homeScreenDue()) return
    let timer = 0
    const tryNow = () => {
      if (!homeScreenDue()) return
      if (tourDue() || following() || hosting() || overlayOpen() || !document.querySelector('.reader article.chapter')) timer = window.setTimeout(tryNow, 2000)
      else { markHomeScreenShown(); showHomeScreen() }
    }
    timer = window.setTimeout(tryNow, 4000)
    return () => clearTimeout(timer)
  }, [page])

  // Live sermons load only when one is followed or preached (lib/live).
  const [live, setLive] = useState<typeof import('./live')>()
  const [liveStart, setLiveStart] = useState<{ list: LivePassage[]; page?: string }>()
  const [liveSlides, setLiveSlides] = useState(false)
  const loadLive = () => import('./live').then(m => setLive(() => m)).catch(() => {})
  useEffect(() => {
    if (hosting() || following() || waiting()) loadLive()
    const on = () => { if (hosting() || following() || waiting()) loadLive() }
    const start = (e: Event) => { setLiveStart((e as CustomEvent<{ list: LivePassage[]; page?: string }>).detail); loadLive() }
    const slides = () => { setLiveSlides(true); loadLive() }
    addEventListener(LIVE_EVENT, on); addEventListener(LIVE_START, start); addEventListener(LIVE_SLIDES, slides)
    return () => { removeEventListener(LIVE_EVENT, on); removeEventListener(LIVE_START, start); removeEventListener(LIVE_SLIDES, slides) }
  }, [])
  // A church TV or projector: #/tv shows the passage being preached, nothing else.
  const [Tv, setTv] = useState<typeof import('./tv').Tv>()
  useEffect(() => { if (page === 'tv' && !Tv) import('./tv').then(m => setTv(() => m.Tv)).catch(() => {}) }, [page])
  // A sermon's square or link: #/live/4827. The reader takes over the address.
  // A preacher's lasting square (#/live/c/…): joins their sermon, or waits for it.
  useEffect(() => {
    if (page !== 'live') return
    if (isCode(route.path[1] ?? '')) follow(route.path[1])
    else if (route.path[1] === 'c' && isLinkHandle(route.path[2] ?? '')) waitFor(route.path[2])
  }, [page, route.path[1], route.path[2]])

  // Circles load only when opened, or when something is shared with one.
  const [circles, setCircles] = useState<typeof import('./circles')>()
  const [sharing, setSharing] = useState<ShareRequest>()
  const loadCircles = () => import('./circles').then(m => setCircles(() => m)).catch(() => {})
  useEffect(() => {
    const on = (e: Event) => { setSharing((e as CustomEvent<ShareRequest>).detail); loadCircles() }
    addEventListener(SHARE_EVENT, on)
    return () => removeEventListener(SHARE_EVENT, on)
  }, [])
  useEffect(() => { if (page === 'circles' || page === 'join' || page === 'door') loadCircles() }, [page])
  // Picking verses on the page (from the share card, say) needs the page:
  // the prayer screen steps aside.
  useEffect(() => {
    const on = () => { if (versePick()) { setPraying(false); setPrayAt(undefined) } }
    addEventListener(PICK_EVENT, on)
    return () => removeEventListener(PICK_EVENT, on)
  }, [])

  const byId = useMemo(() => new Map(catalog?.translations.map(t => [t.id, t]) ?? []), [catalog])
  // Remember whether Settings was opened over the reader, so closing it can
  // step back in history instead of piling up another reader page.
  const lastPage = useRef(page)
  if (lastPage.current !== page) { if (page === 'settings') noteSettingsFrom(lastPage.current); lastPage.current = page }
  const sync = useSync(marks, setMarksState, settings, setSettings, id => byId.has(id))

  // Circles you show your streaks to hear about each new day read or prayed
  // (and once a day). Nothing loads unless you've turned that on.
  const sharedWith = settings?.shareStreaks.join() ?? ''
  useEffect(() => {
    const ids = sharedWith ? sharedWith.split(',') : []
    if (!ids.length || !sync.account) return
    let timer = 0
    const push = () => {
      clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (navigator.onLine === false || document.visibilityState !== 'visible') return
        import('./lib/circles').then(m => m.pushStreaks(ids)).catch(() => {})
      }, 3000)
    }
    push()
    const back = () => { if (document.visibilityState === 'visible') push() }
    addEventListener(DAYS_EVENT, push)
    addEventListener('online', push)
    document.addEventListener('visibilitychange', back)
    return () => { clearTimeout(timer); removeEventListener(DAYS_EVENT, push); removeEventListener('online', push); document.removeEventListener('visibilitychange', back) }
  }, [sharedWith, sync.account?.token])

  // Something new in your circles? One small request when the app opens or
  // comes back (at most once a minute), only for people in a circle.
  useEffect(() => {
    if (!sync.account || !inCircles()) return
    const timer = window.setTimeout(() => checkCircleNews(), 2500)
    const back = () => { if (document.visibilityState === 'visible') checkCircleNews() }
    document.addEventListener('visibilitychange', back)
    addEventListener('online', back)
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', back); removeEventListener('online', back) }
  }, [sync.account?.token])

  // A circle's notification (public/push-sw.js): tapped, it opens that
  // circle; arriving while the app is open, it lights the dot. And if this
  // phone has notifications on, it keeps its push address current.
  useEffect(() => {
    const sw = navigator.serviceWorker
    if (!sw) return
    const on = (e: MessageEvent) => {
      const m = e.data as { t?: string; c?: string } | null
      if (m?.t === 'open-circle') go(m.c ? `circles/${m.c}` : 'circles')
      else if (m?.t === 'circle-news') checkCircleNews(true)
    }
    sw.addEventListener('message', on)
    // The same from the iPhone app (ios/QuietBible/Notify.swift).
    const native = () => checkCircleNews(true)
    addEventListener('quietbible:circle-news', native)
    return () => { sw.removeEventListener('message', on); removeEventListener('quietbible:circle-news', native) }
  }, [])
  useEffect(() => {
    let on = false
    try { on = !!localStorage.getItem('plain-bible:push-circles') } catch { /* ignore */ }
    if (!sync.account || !on) return
    const go = () => import('./lib/push').then(m => m.refreshPush()).catch(() => {})
    const t = window.setTimeout(go, 5000)
    // Back to the app after a while (an iPhone keeps it open for days).
    const back = () => { if (document.visibilityState === 'visible') go() }
    document.addEventListener('visibilitychange', back)
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', back) }
  }, [sync.account?.token])

  // The phone on its side: all the bars slide away as you read on, no
  // questions asked. Upright they stay, so newcomers learn their buttons,
  // unless "Hide bars while scrolling" is ticked in Settings (or in
  // recording mode, so the video shows the word). Scrolling back up a
  // little brings them back.
  const recording = useRecording().on
  const always = recording || !!settings?.hideBars
  useLayoutEffect(() => { document.documentElement.classList.toggle('recording', recording) }, [recording])
  useLayoutEffect(() => { document.documentElement.classList.toggle('away-always', always) }, [always])
  // "Fade the bars while scrolling" (Extras): the search bar, its buttons and
  // the top bar go see-through while the page moves, so the words show
  // through. Only the opacity changes, at the start and the end, never on
  // every frame.
  // With a finger (Jet's rule): finger on the screen = they stay see-through,
  // even if it rests a moment; finger off = they come back at once, also
  // while the page still glides on. Scroll the finger didn't make (the glide,
  // a jump to a verse) never fades them. A mouse wheel, trackpad or keys
  // have no finger to follow: there they come back a moment after it stops.
  const fading = page === 'read' && !!settings?.fadeBars
  useEffect(() => {
    const root = document.documentElement
    root.classList.toggle('fade-bars', fading)
    if (!fading) { root.classList.remove('scrolling'); return }
    // `wheeled`: when a wheel, key or mouse last moved the page. A scroll
    // with no finger, wheel, key or mouse just before it is the app's own
    // (above all the jump back to your verse as the app opens or comes back
    // from an update, before any touch: on Android that faded the top bar
    // and a line of the chapter showed through it, by the title).
    let t = 0, fingers = 0, touch = false, wheeled = 0
    const calm = () => { clearTimeout(t); root.classList.remove('scrolling') }
    const moved = () => {
      if (fingers) { clearTimeout(t); root.classList.add('scrolling'); return }
      if (touch || Date.now() - wheeled > 1000) return
      root.classList.add('scrolling'); clearTimeout(t); t = window.setTimeout(calm, 160)
    }
    const down = (e: TouchEvent) => { touch = true; fingers = e.touches.length }
    const up = (e: TouchEvent) => { fingers = e.touches.length; if (!fingers) calm() }
    const other = (e: Event) => { if (!(e instanceof PointerEvent) || e.pointerType === 'mouse') { touch = false; wheeled = Date.now() } }
    const opts = { passive: true, capture: true }
    addEventListener('scroll', moved, { passive: true })
    addEventListener('touchstart', down, opts); addEventListener('touchend', up, opts); addEventListener('touchcancel', up, opts)
    addEventListener('wheel', other, opts); addEventListener('keydown', other, opts); addEventListener('pointerdown', other, opts)
    return () => {
      removeEventListener('scroll', moved)
      removeEventListener('touchstart', down, opts); removeEventListener('touchend', up, opts); removeEventListener('touchcancel', up, opts)
      removeEventListener('wheel', other, opts); removeEventListener('keydown', other, opts); removeEventListener('pointerdown', other, opts)
      clearTimeout(t); root.classList.remove('scrolling', 'fade-bars')
    }
  }, [fading])
  const sidewaysEdge = useSideways(page === 'read' && !!settings, AWAY, always)
  const bookAwayTick = useBookAwayTick()
  const bookEdges = useBookAway(page === 'read' && !!settings && bookAwayTick)

  if (error) return (
    <div class="center">
      <p class="error">{t('Could not load the list of versions: {error}', { error })}</p>
      <p><button onClick={() => location.reload()}>{t('Try again')}</button></p>
    </div>
  )
  if (!catalog || !settings) return <p class="muted center wait">{t('Loading…')}</p>

  const update = (patch: Partial<Settings>) => {
    setSettings(s => {
      const next = { ...s!, ...patch }
      touchSettings(Object.keys(patch).filter(k => JSON.stringify((next as any)[k]) !== JSON.stringify((s as any)[k])))
      return next
    })
  }
  const view = route.path[0] || 'read'
  if (view === 'tv') return (
    <AppContext.Provider value={{ data, catalog, byId, settings, update, marks, setMarks, sync }}>
      {Tv ? <Tv /> : <p class="muted center wait">{t('Loading…')}</p>}
    </AppContext.Provider>
  )
  const continueOffer = view === 'read' && sync.account && !praying && !settingsOpen && <ContinueOffer mini={!settings.searchBar} />

  return (
    <AppContext.Provider value={{ data, catalog, byId, settings, update, marks, setMarks, sync }}>
      <header class="top">
        <a class="brand" href="#/read" title={t('Back to where you were reading')}>My Quiet Bible</a>
        <nav>
          {/* Left of the others, so nothing moves aside when it comes and goes. */}
          <UpdateButton />
          <HistoryButton route={route} />
          {/* #/settings opened as a page has its own Done, and so do the pages
              Settings opens (Circles, Saved) and the full search page that
              "Find every H1234" opens: Done takes you back to the word. */}
          {view === 'settings' ? <button class="done-btn" onClick={closeSettingsPage}>{t('Done')}</button>
            : view === 'circles' || view === 'join' || view === 'door' || view === 'saved' || view === 'search' ? <button class="done-btn" onClick={() => go('read')}>{t('Done')}</button>
            : <ProfileButton onOpen={() => setSettingsOpen(true)} />}
        </nav>
      </header>
      <main class={view === 'search' ? '' : settings.searchBar ? 'with-bar' : 'with-mini'}>
        {view === 'search' ? <Search route={route} />
          : view === 'versions' ? <Versions />
          : view === 'saved' ? <Saved />
          : view === 'settings' ? <SettingsView />
          : view === 'circles' || view === 'join' || view === 'door' ? circles ? <circles.CirclesPage route={route} /> : null
          : <ReaderRoute route={route} />}
      </main>
      {/* With the full bar hidden, a small round search button takes its place,
          and opens the same panel. */}
      {/* "Continue on Romans 12" sits on the full bar itself, so it always
          clears it, wherever the bar is lifted to (above a Mac's strip too). */}
      {view !== 'search' && <SearchBar mini={!settings.searchBar} above={settings.searchBar && continueOffer} here={view === 'read' && route.path.length >= 4
        ? { version: byId.has(route.path[1]) ? route.path[1] : settings.version, book: route.path[2], chapter: +route.path[3] } : undefined} />}
      {!settings.searchBar && continueOffer}
      {sidewaysEdge}
      {bookEdges}
      {view === 'search' && <ListenPlayer floating />}
      {settingsOpen && <SettingsSheet onClose={() => setSettingsOpen(false)} />}
      {recordingSteps && <StepsPill onStop={() => { setRecordingSteps(false); setSettingsOpen(true) }} />}
      {praying && Prayer && <Prayer at={prayAt} onClose={() => { setPraying(false); setPrayAt(undefined) }} />}
      {sharing && circles && <circles.ShareSheet request={sharing} onClose={() => setSharing(undefined)} />}
      {FediWelcome && <FediWelcome onClose={() => setFediWelcome(undefined)} />}
      {Study && <Study start={studyAt} pageId={studyPage} bring={studyBring} onClose={() => setStudy(undefined)} />}
      {Tour && <Tour onClose={() => setTour(undefined)} />}
      {HomeScreen && <HomeScreen onClose={() => setHomeScreen(undefined)} />}
      {live && <live.LiveLayer start={liveStart} onStarted={() => setLiveStart(undefined)} slides={liveSlides} onSlidesClosed={() => setLiveSlides(false)} />}
      <MoveWelcome />
      <ApproveCard />
      <PendingDeviceCode />
      <LeftNote />
    </AppContext.Provider>
  )
}

function ReaderRoute({ route }: { route: Route }) {
  const { settings, byId, data } = useApp()
  // A link someone sent opens in the Bible YOU read, not theirs; theirs
  // only if none of yours has that book. Swapped before the reader opens,
  // so their version never shows and never becomes yours. The link is in
  // standard numbering, turned into your Bible's (see versification).
  const shared = route.path.length >= 4 && route.params.has('shared')
  // "#/read" with no reference resumes the last place read.
  useEffect(() => {
    if (shared) {
      const book = route.path[2], chapter = +route.path[3] || 1, verse = +(route.params.get('v') || 0)
      const end = +(route.params.get('e') || 0)
      const own = readerVersions(settings, id => byId.get(id)?.lang).find(id => byId.get(id)?.books.includes(book)) ?? route.path[1]
      data.bible(own).catch(() => undefined).then(b => {
        const at = fromStandard(b, { book, chapter, verses: [verse || 1] })
        // Several verses sent: mark them all, if they stay in one chapter here.
        const last = end > verse ? fromStandard(b, { book, chapter, verses: [end] }) : undefined
        const upTo = last && last.book === at.book && last.chapter === at.chapter ? last.verses[0] : undefined
        go(readPath(own, at.book, at.chapter, verse ? at.verses[0] : undefined, [], upTo), true)
      })
    } else if (route.path.length < 4) {
      const last = loadPlace()
      go(readPath(route.path[1] || settings.version, last?.book ?? 'Gen', last?.chapter ?? 1), true)
    } else {
      // A new chapter starts at its top (or the verse you jumped to); the
      // reader keeps the verse up to date as you scroll.
      const last = loadPlace(), book = route.path[2], chapter = +route.path[3]
      const verse = +(route.params.get('v') || route.params.get('at') || 0) || 1
      // The version read goes along for "Continue" on another device;
      // here, opening always uses your Bible.
      const version = byId.has(route.path[1]) ? route.path[1] : undefined
      if (last?.book !== book || last.chapter !== chapter || (version && last.version !== version)) {
        savePlace(last?.book === book && last.chapter === chapter ? { ...last, version } : { book, chapter, verse, version })
      }
      visit({ book, chapter, verse })
    }
  }, [route.path.join('/'), shared])
  return route.path.length >= 4 && !shared ? <Reader route={route} /> : null
}

// The one button in the top right corner: everything else lives behind it.
// With a mouse resting on it, the main Settings pages show in a small list
// below it, one click from each (the button itself still opens Settings).
function ProfileButton({ onOpen }: { onOpen: () => void }) {
  const { sync } = useApp()
  const route = useRoute()
  const on = !!sync.account
  const [peek, setPeek] = useState(false)
  const hover = useHoverPeek(peek, () => setPeek(true), () => setPeek(false))
  const leave = useLeave()
  useEffect(() => { setPeek(false) }, [route.path.join('/')])
  useEffect(() => {
    if (!peek) return
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setPeek(false) }
    const away = () => setPeek(false)
    addEventListener('keydown', esc); addEventListener('scroll', away, { passive: true })
    return () => { removeEventListener('keydown', esc); removeEventListener('scroll', away) }
  }, [peek])
  const to = (page?: string) => () => { setPeek(false); openSettings(page) }
  const person = (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <circle cx="12" cy="8.6" r="3.9" fill="currentColor" />
      <path d="M4.6 19.4c1.2-3.6 4-5.4 7.4-5.4s6.2 1.8 7.4 5.4" fill="currentColor" />
    </svg>
  )
  return (
    <div class="profile" onPointerEnter={hover.onPointerEnter} onPointerLeave={hover.onPointerLeave}>
      <button class={'profile-btn' + (on ? ' synced' : '')} onClick={() => { hover.cancel(); setPeek(false); onOpen() }}
        aria-label={on ? t('Settings and account. Sync is on') : t('Settings and account')}>
        <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
          <circle cx="12" cy="8.6" r="3.9" fill="currentColor" />
          <path d="M4.6 19.4c1.2-3.6 4-5.4 7.4-5.4s6.2 1.8 7.4 5.4" fill="currentColor" />
        </svg>
      </button>
      {peek && (
        <div ref={leave} class="peek ppeek" role="menu" aria-label={t('Settings')}>
          <button role="menuitem" class="ppeek-row" onClick={to('saved')}><BookmarkIcon size={22} />{t('Saved')}</button>
          <button role="menuitem" class="ppeek-row" onClick={() => { setPeek(false); openStudy() }}><StudyIcon size={22} />{t('Study mode')}</button>
          {sync.enabled && <button role="menuitem" class="ppeek-row" onClick={to('sync')}>{person}{on ? t('Account') : t('Sign in or sign up')}</button>}
          <button role="menuitem" class="ppeek-row" onClick={to('audio')}><SpeakerIcon size={22} />{t('Audio')}</button>
          <button role="menuitem" class="ppeek-row" onClick={to('reading')}><LayoutIcon size={22} />{t('Font and layout')}</button>
          <button role="menuitem" class="ppeek-row" onClick={to('language')}><GlobeIcon size={22} />{t('Language')}</button>
          <button role="menuitem" class="vpeek-all" onClick={to()}>{t('Settings')} <span aria-hidden="true">›</span></button>
        </div>
      )}
    </div>
  )
}

/** The reading history as it changes. */
function useTrail() {
  const [trail, setTrail] = useState<Trail>(loadTrail)
  useEffect(() => onTrail(setTrail), [])
  return trail
}

const placeName = (p: Visit) => formatRef({ book: p.book, chapter: p.chapter, verse: p.verse > 1 ? p.verse : undefined })

// The history button. One tap takes you back to the previous chapter and
// verse; going back is a jump like any other, so a second tap brings you
// back again: handy for following a preacher between passages. Press and
// hold (or right-click) to see your last 3 places.
function HistoryButton({ route }: { route: Route }) {
  const leave = useLeave()
  const { settings, byId, data } = useApp()
  const trail = useTrail()
  const [peek, setPeek] = useState(false)
  const [lines, setLines] = useState<string[]>([])
  const box = useRef<HTMLDivElement>(null)
  const hold = useRef<{ timer: number; fired: boolean }>()
  const down = () => { hold.current = { fired: false, timer: window.setTimeout(() => { hold.current!.fired = true; setPeek(true) }, 450) } }
  const up = () => clearTimeout(hold.current?.timer)
  const reading = route.path[0] === 'read' && route.path.length >= 4
  // Away from the reader (Settings, Saved) the first place is the one you're reading.
  const places = reading ? previous(trail) : trail.items.slice().reverse()
  const version = reading && byId.has(route.path[1]) ? route.path[1] : settings.version
  const parallel = (reading && route.params.get('p')?.split(',')) || []
  const goTo = (p: Visit) => { setPeek(false); go(resumePath(version, p.book, p.chapter, p.verse, parallel)) }
  const hover = useHoverPeek(peek, () => setPeek(true), () => setPeek(false))

  useEffect(() => { setPeek(false) }, [route.path.join('/')])
  useEffect(() => {
    if (!peek) return
    // A line of each place's verse, from the Bible already on the device.
    data.bible(version).then(b => setLines(places.map(p => {
      const raw = b.books[p.book]?.[p.chapter - 1]?.[p.verse - 1]
      return raw ? plain(raw) : ''
    }))).catch(() => {})
    // A tap outside just closes the list; it doesn't also select the verse
    // or press the button underneath.
    const away = (e: Event) => {
      if (box.current?.contains(e.target as Node)) return
      setPeek(false)
      if (e.type !== 'pointerdown') return
      const stop = (c: Event) => { c.stopPropagation(); c.preventDefault() }
      addEventListener('click', stop, { capture: true, once: true })
      setTimeout(() => removeEventListener('click', stop, { capture: true }), 600)
    }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setPeek(false) }
    // Opened by a resting mouse, it closes as the mouse leaves instead.
    const timer = hover.byHover.current ? 0 : setTimeout(() => setPeek(false), 8000)
    addEventListener('pointerdown', away); addEventListener('keydown', esc); addEventListener('scroll', away as never, { passive: true })
    return () => { clearTimeout(timer); removeEventListener('pointerdown', away); removeEventListener('keydown', esc); removeEventListener('scroll', away as never) }
  }, [peek])

  const first = places[0]
  return (
    <div class="history" ref={box} onPointerEnter={hover.onPointerEnter} onPointerLeave={hover.onPointerLeave}>
      <button class={'history-btn' + (peek ? ' on' : '') + (first ? '' : ' idle')} aria-expanded={peek}
        aria-label={first ? t('Back to {place}. Hold for recent places', { place: placeName(first) }) : t('Reading history')}
        onPointerDown={down} onPointerUp={up} onPointerLeave={up} onPointerCancel={up}
        onContextMenu={e => { e.preventDefault(); up(); setPeek(true) }}
        onClick={() => { hover.cancel(); if (hold.current?.fired) return; if (first) goTo(first); else setPeek(p => !p) }}>
        <HistoryIcon size={26} />
      </button>
      {peek && (
        <div ref={leave} class="peek" role="dialog" aria-label={t('Go back')}>
          {!first ? <p class="peek-empty">{t('When you jump to another passage, the place you left shows here so you can come back with one tap.')}</p> : <>
            <button class="peek-main" onClick={() => goTo(first)}>
              <span class="peek-kicker">{t('Back to')}</span>
              <strong>{placeName(first)}</strong>
              {lines[0] && <span class="peek-line">{lines[0]}</span>}
            </button>
            {places.slice(1, 3).map((p, i) => (
              <button class="peek-row" onClick={() => goTo(p)}>
                <strong>{placeName(p)}</strong>{lines[i + 1] && <span class="peek-line one">{lines[i + 1]}</span>}
              </button>
            ))}
          </>}
        </div>
      )}
    </div>
  )
}

// Shows only when a new version of the app is in: a small cloud in the top
// bar. It fills up over a minute; then the app updates by itself at the
// first quiet moment (src/lib/update.ts), and until then the full cloud
// breathes softly. Nothing to do; a tap on it switches right away (it
// fills the rest of the way first), back on the same verse.
const CLOUD = 'M7 18.5a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 10.5a4 4 0 0 1-.5 8z'
function UpdateButton() {
  const state = useUpdate()
  const [busy, setBusy] = useState(false)
  const [full, setFull] = useState(false)
  const fill = useRef<SVGSVGElement>(null)
  const shown = useRef(0)
  // The cloud's body runs from y 4.5 to 18.5 of its 24: the fill rises through that.
  const paint = (v: number) => fill.current?.style.setProperty('clip-path', `inset(${((4.5 + (1 - v) * 14) / 24 * 100).toFixed(2)}% 0 0 0)`)
  // Drawn from the clock on every screen frame (a CSS animation ran slower
  // than the clock on iPhone, and every redraw of the button snapped it).
  useEffect(() => {
    if (state !== 'ready' || busy) return
    let frame = 0
    const draw = () => {
      shown.current = Math.min(1, (Date.now() - readySince()) / COUNTDOWN)
      paint(shown.current)
      if (shown.current < 1) frame = requestAnimationFrame(draw)
      else setFull(true)
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [state, busy])
  if (state !== 'ready') return null
  const tap = () => {
    if (busy) return
    setBusy(true)
    const from = shown.current
    const quick = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (quick || from >= 1) return applyUpdate()
    // The rest of the way in under half a second, easing out, while the
    // new version already takes over behind it.
    const start = performance.now(), length = 420
    applyUpdate(length)
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / length)
      paint(from + (1 - from) * (1 - Math.pow(1 - p, 3)))
      if (p < 1) requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }
  return (
    <button class={'update-btn' + (busy ? ' busy' : full ? ' full' : '')} aria-label={t('New version ready. Tap to update now, or it updates by itself in a minute')} title={t('New version ready: tap to update now, or it updates by itself in a minute')}
      onClick={tap}>
      <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d={CLOUD} fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" /></svg>
      <svg ref={fill} class="update-fill" viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d={CLOUD} fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round" /></svg>
    </button>
  )
}
