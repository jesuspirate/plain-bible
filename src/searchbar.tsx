// Floating search bar at the bottom of the screen, in the style of the iOS
// search field. Tapping it opens a panel with instant results: a reference
// jump with the verse itself, matching books, the verses that best match the
// words typed (or spoken), and recent searches, and the chapters of the book
// you are reading. It is the whole search: no query language to learn, just
// words as you remember them. It stays pinned while you read, showing where
// you are.
import type { ComponentChildren } from 'preact'
import { tally } from './lib/tally'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { BOOKS, bookAbbr, bookName } from './lib/books'
import { parseRef, formatRef, Ref, refChoices, spoken } from './lib/refs'
import { clearRecent, loadRecent, rememberSearch } from './lib/recentSearch'
import { plain } from './lib/text'
import { call } from './searchClient'
import type { PageResponse, PageVerse, SearchResponse } from './search.worker'
import { go, inCircles, openCircles, openPrayer, openSettings, openStudy, readHere, readPath, SEARCH_EVENT, searchCleared, TONES, trips, useApp } from './state'
import { circlesWithNews, useCircleNews } from './lib/circleNews'
import { SYNC_URL } from './lib/sync'
import { BookmarkIcon, CircleIcon, CloseIcon, HistoryIcon, ReadIcon, StudyIcon } from './icons'
import { VerseText, VersionPicker } from './ui'
import type { Translation } from './lib/data'
import { useHoldPick } from './hold'
import { isIOS } from './lib/native'
import { ListenPlayer, useReadingAloud } from './listen'
import { locale, N_, t, tn } from './i18n'
import { SEARCH_TRAIL, SEARCH_TRAIL_EVENT } from './lib/place'
import { useRecording } from './lib/recordMode'
import { VersionSwitch } from './versionswitch'
import { DefineLine, DefineSheet, dictLangFor } from './define'
import { cleanWord, isWord } from './lib/dict'

const TONE_NAMES = [N_('Yellow'), N_('Light skin tone'), N_('Medium-light skin tone'), N_('Medium skin tone'), N_('Medium-dark skin tone'), N_('Dark skin tone')]

// 🙏 and Circles keep their glass look unless Settings → Extras → Prayer
// buttons picks a disc: Brown or Honey, the same for every skin tone.
const discClass = (discs: string) => discs === 'brown' ? ' disc disc-brown' : discs === 'honey' ? ' disc disc-honey' : ''

/** 🙏: tap to pray. Press and hold for the skin tones. */
function PrayButton() {
  const { settings, update } = useApp()
  const { button, picker } = useHoldPick({
    options: TONES.map((tone, i) => ({ value: tone, label: t(TONE_NAMES[i]), body: '🙏' + tone })),
    value: settings.prayTone, onPick: tone => update({ prayTone: tone }), onTap: () => openPrayer(),
    label: t('Prayer button skin tone'), cls: 'tone-pick', cell: 42,
  })
  return (
    <>
      <button {...button} type="button" class={'sb-pray holdable' + discClass(settings.discs)} aria-label={t('Pray')} title={t('Pray · hold for skin tones')}>
        <span class="sb-pray-emoji" aria-hidden="true">{'🙏' + settings.prayTone}</span>
      </button>
      {picker}
    </>
  )
}

/** Read along at the field's end, only if ticked under Extras (11-28: off by
 *  default; Listen on a verse reads on too). It reads on from the verse you
 *  picked, or else the verse at the top of the screen. */
function AlongButton() {
  return (
    <button type="button" class="sb-along" aria-label={t('Read along')} title={t('Read along')} onClick={() => { tally('ra'); readHere() }}>
      <ReadIcon size={24} />
    </button>
  )
}

/** Circles: the people you read and pray with, one tap away beside 🙏.
 *  A dot when someone shared, replied or prayed with you since you last looked. */
function CirclesButton() {
  useCircleNews()
  const { settings } = useApp()
  const news = inCircles() && circlesWithNews() > 0
  return (
    <button type="button" class={'sb-circles' + discClass(settings.discs)} onClick={() => openCircles()}
      aria-label={news ? t('Circles · something new') : t('Circles')} title={t('Circles')}>
      <CircleIcon size={30} />
      {news && <span class="sb-news-dot" aria-hidden="true" />}
    </button>
  )
}

/** One more round button just above 🙏, for what this person uses most
 *  (Settings → Font and layout → Extras): Saved, Study mode or Read along.
 *  None by default, so the bar stays as it always was. */
function ExtraButton() {
  const { settings } = useApp()
  const which = settings.extraButton
  if (!which || which === 'none') return null
  const [label, icon, act] = which === 'saved' ? [t('Saved'), <BookmarkIcon size={26} filled={false} />, () => openSettings('saved')]
    : which === 'study' ? [t('Study mode'), <StudyIcon size={26} />, () => openStudy()]
    : [t('Read along'), <ReadIcon size={26} />, readHere]
  return (
    <div class="sb-extra-row">
      <button type="button" class={'sb-circles sb-extra' + discClass(settings.discs)} onClick={act} aria-label={label} title={label}>{icon}</button>
    </div>
  )
}

// On a phone the bar shares its row with Read, Circles and 🙏, so book
// names are abbreviated (Gen, Éphé) to keep the version in view.
const shortName = (id: string) => innerWidth < 430 ? bookAbbr(id) : bookName(id)

// The place in the closed bar: the book's full name whenever it fits in the
// space the field really has, its short form only when it doesn't, so it is
// never cut ("Joh…"). Measured in the field's own font.
let ruler: CanvasRenderingContext2D | null | undefined
function fitPlace(el: HTMLInputElement | null, width: number, book: string, rest: string) {
  const full = bookName(book) + rest, short = bookAbbr(book) + rest
  if (!el || !width) return innerWidth < 430 ? short : full
  if (ruler === undefined) ruler = document.createElement('canvas').getContext('2d')
  if (!ruler) return short
  const cs = getComputedStyle(el)
  ruler.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
  return ruler.measureText(full).width <= width - 1 ? full : short
}

// This page came from a reload (an update, a sign-in), not from opening the app.
const reloaded = () => { try { return (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'reload' } catch { return false } }
// The search you're stepping through, kept so it is all still there when you
// come back from a verse you opened, even after the phone reloads the app:
// the words, the versions, which result you're on, and where the list was
// scrolled. Small, so nothing is slowed down.
// `ref` is the verse of the result you're on (book, chapter, verse): the
// strip names it and the page keeps it marked, so you know where you are
// when you come back to it.
type Trail = { q: string; base: string; picked?: string[]; at: number; scroll: number; scrollAt: number; shown: number; ref?: [string, number, number] }
const TRAIL = SEARCH_TRAIL
const loadTrail = (): Trail | undefined => {
  try { const x = JSON.parse(localStorage.getItem(TRAIL) || 'null'); return x && typeof x.q === 'string' && typeof x.at === 'number' ? x : undefined } catch { return undefined }
}
// The search you ended with the round X, kept a week so one tap brings back
// the same result: offered at the top of search while the field is empty or
// holds the same words. `ver` is the Bible that result was read in.
type Left = Trail & { ver: string; t: number }
const LEFT = 'plain-bible:search-left', LEFT_DAYS = 7
const loadLeft = (): Left | undefined => {
  try {
    const x = JSON.parse(localStorage.getItem(LEFT) || 'null')
    return x && typeof x.q === 'string' && typeof x.at === 'number' && Array.isArray(x.ref) && typeof x.ver === 'string' && Date.now() - x.t < LEFT_DAYS * 864e5 ? x : undefined
  } catch { return undefined }
}

// With `mini`, the closed bar shrinks to a small round button in the corner;
// tapping it opens the same panel.
export function SearchBar({ here, mini, above }: {
  here?: { version: string; book: string; chapter: number }; mini?: boolean
  /** Shown just above the bar and moved with it (the "Continue on" card). */
  above?: ComponentChildren
}) {
  const { settings, data, byId } = useApp()
  const aloud = useReadingAloud()
  // Chapter counts per book in the current version, for the book and chapter browser.
  const [lens, setLens] = useState<Record<string, number>>({})
  // The book whose chapters show under it ('' = none open), and the
  // testament tab picked (by default the one holding that book).
  const [browse, setBrowse] = useState<string>()
  const [tab, setTab] = useState<number>()
  // Results you are stepping through: the strip with ‹ › stands in the
  // bar's place while you read them, and its middle opens the list again
  // just as you left it.
  const [trail, setTrail] = useState<Trail | undefined>(loadTrail)
  const [q, setQ] = useState(() => trail?.q ?? '')
  const [left, setLeft] = useState<Left | undefined>(loadLeft)
  const [open, setOpen] = useState(false)
  const [recent, setRecent] = useState<string[]>(loadRecent)
  const [live, setLive] = useState<{ q: string; key: string; total: number; hits: number[]; verses: PageVerse[]; also?: string[] }>()
  // Versions to search: the one you're reading, unless you picked others.
  const [picked, setPicked] = useState<string[] | undefined>(() => trail?.picked)
  const [pickIn, setPickIn] = useState(false)
  const [preview, setPreview] = useState<{ ref: Ref; lines: [number, string][] }>()
  /** A word whose meaning is showing (the Define line atop the results). */
  const [defining, setDefining] = useState<string>()
  const input = useRef<HTMLInputElement>(null)
  // The field's width, followed so the place shown fits it (see fitPlace).
  const [fieldW, setFieldW] = useState(0)
  const watched = useRef<{ el: HTMLInputElement; ro: ResizeObserver }>()
  useLayoutEffect(() => {
    const el = input.current
    if (watched.current?.el === el || typeof ResizeObserver === 'undefined') return
    watched.current?.ro.disconnect()
    watched.current = undefined
    if (!el) return
    const ro = new ResizeObserver(() => setFieldW(el.clientWidth))
    ro.observe(el)
    watched.current = { el, ro }
    setFieldW(el.clientWidth)
  })
  // Measured again once the fonts arrive: the fallback font is narrower or wider.
  const [, setFontsIn] = useState(0)
  useEffect(() => {
    const fonts = (document as any).fonts as FontFaceSet | undefined
    const again = () => setFontsIn(n => n + 1)
    fonts?.ready.then(again, () => {})
    fonts?.addEventListener?.('loadingdone', again)
    return () => { fonts?.removeEventListener?.('loadingdone', again); watched.current?.ro.disconnect() }
  }, [])
  const version = here?.version ?? settings.version
  // In recording mode the bar names the version on screen, large.
  const recording = useRecording()
  // The Bible you read: quiet letters at the bar's right end, or the switcher
  // pill there when it is ticked in Settings (then the words name a Bible only
  // in Teaching mode, when the big one on screen differs).
  const shown = recording.on && byId.has(recording.version) ? recording.version : version
  const info = byId.get(version)
  // The Bible searched stays the one you searched in while you step through
  // its results, even when one of them opens in another version.
  const sv = trail?.base && byId.has(trail.base) ? trail.base : version
  const sInfo = byId.get(sv)
  const inV = picked?.some(id => byId.has(id)) ? picked.filter(id => byId.has(id)) : [sv]
  const langs = inV.map(id => byId.get(id)?.lang ?? '')

  // Set when the list is opened again from the strip, until it's scrolled back.
  const restoring = useRef(false)
  const panel = useRef<HTMLDivElement>(null), sheet = useRef<HTMLDivElement>(null)

  // While open, pin the bar and panel to the visible part of the screen,
  // above the keyboard. Opening is one step: the panel appears at once in
  // the place it will keep, and the keyboard rises into the space left for
  // it below. The phone's keyboard height is remembered from last time (a
  // close guess the very first time), so nothing has to move when it
  // arrives, and iOS sees the field already clear of it and doesn't shift
  // the screen. If the keyboard turns out a different size, the panel
  // follows it.
  useLayoutEffect(() => {
    if (!open) return
    const root = document.documentElement, vv = window.visualViewport
    const phone = !!vv && matchMedia('(pointer: coarse)').matches
    const key = `${innerWidth}x${innerHeight}`
    const set = (top: number, h: number) => {
      root.style.setProperty('--vv-top', top + 'px')
      root.style.setProperty('--vv-h', h + 'px')
      // Nothing below the bar (no keyboard): keep it clear of the home bar,
      // and of the strip a Mac draws there in full screen.
      root.classList.toggle('sb-floor', top + h >= innerHeight - 2)
    }
    const vk = overlayKeyboard(true)
    // The screen's full height, keyboard down; the keyboard counts as up once
    // it takes a good part of it.
    const full = innerHeight, kb = phone ? keyboardHeight(key) : 0
    if (vk && vk.boundingRect.height > 100) set(0, full - vk.boundingRect.height) // keyboard already up
    else if (vv && vv.height < full - 100) set(vv.offsetTop, vv.height)
    // Back to the results from the strip: no keyboard is coming, so the
    // list gets the whole screen, as it had once the keyboard was put away.
    else if (kb && !restoring.current) set(0, full - kb)
    else if (vv) set(vv.offsetTop, vv.height)
    let seen = false, last = 0
    const fit = () => {
      if (!vv) return
      // Over the page, the keyboard leaves the screen its full size and says
      // how tall it is instead.
      const h = vk ? full - vk.boundingRect.height : vv.height, up = h < full - 100
      // On a phone, ignore the in-between sizes while the keyboard is still
      // on its way; after that, follow it (the ✓ button can put it away).
      if (phone && !up && !seen) return
      if (up) seen = true
      if (phone && up && h !== last) { last = h; rememberKeyboard(key, full - h) }
      set(vv.offsetTop, h)
    }
    // The keyboard didn't come up after all (iPhone only raises it for some
    // touches, and can hand the field focus back without it): don't leave an
    // empty gap where it would be. The panel and bar go down to the bottom of
    // the screen; a tap on the field still brings the keyboard, and the panel
    // follows it up.
    const noKeyboard = phone ? setTimeout(() => {
      if (seen || (vk && vk.boundingRect.height > 100) || !vv || vv.height < full - 100) return
      set(vv.offsetTop, vv.height)
    }, 900) : undefined
    // iOS can scroll the page under the panel while the keyboard comes up;
    // closing puts you back where you were reading (unless you went
    // somewhere from the search, even to the verse you were already on).
    const y = scrollY, at = location.hash, trip = trips()
    root.classList.add('sb-lock')
    vv?.addEventListener('resize', fit); vv?.addEventListener('scroll', fit)
    vk?.addEventListener('geometrychange', fit)
    const thaw = holdBook()
    return () => {
      thaw()
      clearTimeout(noKeyboard)
      vk?.removeEventListener('geometrychange', fit); overlayKeyboard(false)
      if (location.hash === at && trips() === trip && Math.abs(scrollY - y) > 1) scrollTo(0, y)
      root.classList.remove('sb-lock', 'sb-floor')
      root.style.removeProperty('--vv-top'); root.style.removeProperty('--vv-h')
      vv?.removeEventListener('resize', fit); vv?.removeEventListener('scroll', fit)
    }
  }, [open])

  // Brings the open book's row up under the tabs, with its chapters in view
  // (and your chapter, in a long book like the Psalms). It's an instant jump:
  // iOS lets a flick's momentum override a smooth scroll, so the glide is
  // stopped first.
  const showBook = useRef(false)
  const [showRecent, setShowRecent] = useState(false)
  useLayoutEffect(() => {
    const el = panel.current
    if (!open || !el || !showBook.current) return
    showBook.current = false
    const book = el.querySelector<HTMLElement>('.sb-book.on'), chs = el.querySelector<HTMLElement>('.sb-chs')
    let to = 0
    if (book && chs) {
      const top = el.scrollTop, box = el.getBoundingClientRect()
      const at = (n: HTMLElement) => n.getBoundingClientRect().top - box.top + top
      const under = 6
      const fits = (y: number) => y >= top + under && y <= top + el.clientHeight
      const cur = chs.querySelector<HTMLElement>('.on')
      const last = cur ? at(cur) + cur.offsetHeight : at(chs) + chs.offsetHeight
      // Leave it be when the book and its chapters are already in sight.
      if (fits(at(book)) && fits(last + 6)) return
      // The book's row at the top, unless your chapter would then be out of sight.
      to = cur ? Math.max(at(book) - under, last + 12 - el.clientHeight) : at(book) - under
    }
    el.style.overflowY = 'hidden'
    el.scrollTop = to
    requestAnimationFrame(() => { el.scrollTop = to; el.style.overflowY = '' })
  })
  // Tapping a book opens its chapters right under it; tapping it again folds them.
  const pickBook = (id: string) => {
    setBrowse(id === browseBook ? '' : id)
    showBook.current = true
  }
  const pickTab = (i: number) => { setTab(i); showBook.current = true }

  // The chapter counts are ready before search opens (the Bible you're
  // reading is already loaded), so the books never pop in after the panel.
  const lensOf = useRef('')
  useEffect(() => {
    if ((!open && !here) || lensOf.current === version) return
    const v = lensOf.current = version
    data.bible(v).then(b => { if (lensOf.current === v) setLens(Object.fromEntries(Object.entries(b.books).map(([k, ch]) => [k, ch.length]))) },
      () => { if (lensOf.current === v) lensOf.current = '' })
  }, [open, version, !here])
  useEffect(() => { if (!open) { setBrowse(undefined); setTab(undefined) } else showBook.current = true }, [open])
  // No book is opened by itself: you know where you are, and search opens
  // to go somewhere else, so your recent searches come first. Your book is
  // only marked lightly in the grid (its testament's tab is the one shown);
  // tap it to open its chapters.
  const browseBook = browse ?? ''
  const homeBook = browse || here?.book || 'Gen'
  // Old Testament, New Testament, and the Deuterocanon (with the Ethiopian
  // books) when this Bible has them. Empty groups get no tab.
  const groups = ([[t('Old Testament'), 0, 39], [t('New Testament'), 39, 66], [t('Deuterocanon'), 66, Infinity]] as const)
    .map(([label, from, to]) => ({ label, list: BOOKS.filter((b, i) => i >= from && i < to && lens[b.id]) }))
    .filter(g => g.list.length > 0)
  const homeTab = Math.max(0, groups.findIndex(g => g.list.some(b => b.id === homeBook)))
  const shownTab = tab !== undefined && tab < groups.length ? tab : homeTab

  // "/" or Cmd/Ctrl+K focuses the bar.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest('input, textarea, select, dialog')
      if ((e.key === '/' && !typing) || (e.key === 'k' && (e.metaKey || e.ctrlKey))) {
        if (document.querySelector('.study')) return // study mode has its own search box
        e.preventDefault(); input.current?.focus()
      }
    }
    addEventListener('keydown', on)
    return () => removeEventListener('keydown', on)
  }, [])

  const trimmed = q.trim()
  // A short name that fits several books ("Phi 4:7") means the one this
  // Bible has that chapter in; still several ("Jo 3:16"): offer each.
  const has = (b: string, ch: number) => (lens[b] ?? 0) >= ch
  const lensKey = Object.keys(lens).length
  const ref = useMemo(() => /\d/.test(spoken(trimmed)) ? parseRef(trimmed, lensKey ? has : undefined) : undefined, [trimmed, lensKey, version])
  const choices = useMemo(() => !ref && /\d/.test(spoken(trimmed)) ? refChoices(trimmed, lensKey ? has : undefined).slice(0, 6) : [], [trimmed, !!ref, lensKey, version])
  const books = useMemo(() => {
    if (!trimmed || ref) return []
    const k = trimmed.toLowerCase()
    return BOOKS.filter(b => info?.books.includes(b.id) && (b.name.toLowerCase().startsWith(k) || b.abbr.toLowerCase() === k
      || bookName(b.id).toLowerCase().startsWith(k) || bookAbbr(b.id).toLowerCase() === k)).slice(0, 6)
  }, [trimmed, ref])

  // Reference preview: show the verse (or first verses of the chapter).
  useEffect(() => {
    setPreview(undefined)
    if (!ref) return
    let stale = false
    data.bible(version).then(b => {
      const ch = b.books[ref.book]?.[ref.chapter - 1]
      if (!ch || stale) return
      const from = ref.verse ?? 1, to = ref.verseEnd ?? (ref.verse ?? 3)
      const lines: [number, string][] = []
      for (let v = from; v <= Math.min(to, from + 5, ch.length); v++) lines.push([v, plain(ch[v - 1])])
      setPreview({ ref, lines })
    })
    return () => { stale = true }
  }, [ref?.book, ref?.chapter, ref?.verse, ref?.verseEnd, version])

  // Results while typing (or speaking), best matches first.
  const pageOf = (hits: number[], from: number, to: number): [string, number, number, number][] => {
    const refs: [string, number, number, number][] = []
    for (let i = from; i < Math.min(to, hits.length / 4); i++) refs.push([BOOKS[hits[i * 4]].id, hits[i * 4 + 1], hits[i * 4 + 2], hits[i * 4 + 3]])
    return refs
  }
  const key = inV.join()
  useEffect(() => {
    if (trimmed.length < 2 || ref) { setLive(undefined); return }
    let stale = false
    const timer = setTimeout(async () => {
      const base = data.url('')
      const options = settings.searchOptions
      try {
        let vs = inV, ls = langs, also: string[] | undefined
        let r = await call<SearchResponse>({ type: 'search', base, query: trimmed, versions: vs, langs: ls, options })
        if (stale) return
        // Nothing in your Bible: look in the other Bibles of its language
        // (wordings differ), the ones this phone already has or can fetch.
        if (!r.hits.length && !picked && sInfo) {
          const others = await sameLanguage([...byId.values()], (path: string) => data.url(path), sInfo, sv, settings.version)
          if (stale) return
          if (others.length) {
            const r2 = await call<SearchResponse>({ type: 'search', base, query: trimmed, versions: others, langs: others.map(() => sInfo.lang), options })
            if (stale) return
            if (r2.hits.length) { r = r2; vs = others; ls = others.map(() => sInfo.lang); also = others }
          }
        }
        const refs = pageOf(r.hits, 0, FIRST)
        const page = refs.length ? await call<PageResponse>({ type: 'page', base, query: trimmed, versions: vs, langs: ls, options, refs }) : { verses: [] }
        if (!stale) setLive({ q: trimmed, key, total: r.hits.length / 4, hits: r.hits, verses: page.verses, also })
      } catch { if (!stale) setLive(undefined) }
    }, 220)
    return () => { stale = true; clearTimeout(timer) }
  }, [trimmed, key])
  const [loadingMore, setLoadingMore] = useState(false)
  // Load the next results, or (coming back to the list) at least `upTo` of them.
  const more = async (upTo = 0) => {
    if (!live || loadingMore) return
    setLoadingMore(true)
    const refs = pageOf(live.hits, live.verses.length, Math.max(upTo, live.verses.length + MORE))
    try {
      const vs = live.also ?? inV
      const page = await call<PageResponse>({ type: 'page', base: data.url(''), query: live.q, versions: vs, langs: live.also ? vs.map(() => sInfo?.lang ?? '') : langs, options: settings.searchOptions, refs })
      setLive(l => l && l.q === live.q && l.key === live.key ? { ...l, verses: [...l.verses, ...page.verses] } : l)
    } finally { setLoadingMore(false) }
  }

  // Voice: say the words you remember. Uses the phone's own speech
  // recognition, so nothing is added to the app; the button only shows where
  // the browser has it.
  const [listening, setListening] = useState(false)
  const [voiceNote, setVoiceNote] = useState('')
  const rec = useRef<any>()
  const watchdog = useRef<ReturnType<typeof setTimeout>>()
  // Stopping always frees the screen at once, whether or not the browser
  // ever reports back.
  const stopListening = (note = '') => {
    clearTimeout(watchdog.current)
    const r = rec.current
    rec.current = undefined
    setListening(false)
    if (note) setVoiceNote(note)
    if (r) { r.onresult = r.onerror = r.onend = r.onstart = r.onaudiostart = null; try { r.abort() } catch { /* already stopped */ } }
  }
  const listen = () => {
    if (rec.current) return stopListening()
    // The iPhone home-screen app can't use the browser's speech recognition,
    // but the keyboard's own microphone works there and is just as good.
    if (IOS_APP) { setVoiceNote(t(KEYBOARD_MIC)); input.current?.focus(); return }
    const SR = speechRecognition()
    if (!SR) return
    const r = new SR()
    r.lang = speechLang(info?.lang)
    r.interimResults = true
    r.maxAlternatives = 1
    let started = false, heard = false
    r.onstart = r.onaudiostart = () => { started = true }
    r.onresult = (e: any) => {
      heard = true
      let text = ''
      for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript
      setQ(text.trim())
      // A pause after speaking ends it.
      clearTimeout(watchdog.current)
      watchdog.current = setTimeout(() => stopListening(), 2500)
    }
    r.onerror = (e: any) => stopListening(e.error === 'not-allowed' || e.error === 'service-not-allowed'
      ? t('Allow the microphone to search by voice.') : e.error === 'network' ? t('Voice search needs a connection on this phone.')
      : e.error === 'no-speech' ? t('Didn’t catch that. Tap the microphone and speak.') : e.error === 'aborted' ? '' : t(VOICE_BROKEN))
    r.onend = () => stopListening(heard ? '' : t('Didn’t catch that. Tap the microphone and speak.'))
    rec.current = r
    setVoiceNote(''); setQ(''); setListening(true)
    if (!open) setOpen(true)
    // Some phones (iPhone home-screen apps in particular) accept the
    // request and then never listen. Give up after a few seconds, and
    // after that only offer the keyboard's own dictation.
    watchdog.current = setTimeout(() => {
      if (started || heard) { watchdog.current = setTimeout(() => stopListening(heard ? '' : t('Didn’t catch that. Tap the microphone and speak.')), 8000); return }
      try { localStorage.setItem(VOICE_OFF, '1') } catch { /* private mode */ }
      stopListening(t(VOICE_BROKEN))
    }, 6000)
    try { r.start() } catch { stopListening(t(VOICE_BROKEN)) }
  }
  useEffect(() => { if (!open) { stopListening(); setVoiceNote('') } }, [open])

  // On iPhone, a tap on the closed bar would focus the field down at the
  // bottom of the screen, and iOS then slides the whole screen to keep it
  // above the keyboard: the panel jumped down and slid back up with the
  // keyboard. So the tap puts the bar in its open place first, where the
  // keyboard won't cover it, and only then focuses it, without scrolling.
  const sb = useRef<HTMLDivElement>(null)
  // Set when the page lost focus (the share sheet, another app, the phone
  // locked). Back in the app, iPhone raises the keyboard only for its own tap
  // on the field, not for one the page makes: the first tap after that is
  // left to iOS, so the keyboard always comes. The same goes for a page the
  // app reloaded by itself (an update, often while you were away): iPhone
  // hasn't had a tap on it yet, so it starts out as away too.
  const away = useRef(isIOS && (reloaded() || !document.hasFocus()))
  // When the screen turns (or you come back to the app turned), lay the bar
  // out afresh: iOS can leave it where it was on the old, wider screen.
  useEffect(() => {
    let w = innerWidth
    const fresh = () => requestAnimationFrame(() => {
      const el = sb.current
      if (!el || innerWidth === w) return
      w = innerWidth
      // Not while typing: hiding it would put the keyboard away.
      if (el.classList.contains('sb-open')) return
      el.style.display = 'none'; void el.offsetHeight; el.style.display = ''
    })
    const leave = () => {
      // Leaving the app: let go of the field, so iOS can't hand it focus
      // again on the way back, with search open and no keyboard. Search
      // with nothing typed closes; typed words and results stay.
      const field = input.current
      if (field && document.activeElement === field) field.blur()
      if (field && !field.value.trim()) setOpen(false)
    }
    const back = () => { if (document.visibilityState === 'visible') fresh(); else { away.current = true; leave() } }
    // The share sheet, another app, the lock screen: the page loses focus.
    const lost = () => { away.current = true }
    addEventListener('blur', lost)
    addEventListener('resize', fresh); addEventListener('orientationchange', fresh); addEventListener('pageshow', fresh)
    document.addEventListener('visibilitychange', back); addEventListener('pagehide', leave)
    return () => {
      removeEventListener('resize', fresh); removeEventListener('orientationchange', fresh); removeEventListener('pageshow', fresh)
      document.removeEventListener('visibilitychange', back); removeEventListener('pagehide', leave)
      removeEventListener('blur', lost)
    }
  }, [])
  // When the page last moved. A tap while it is still gliding from a swipe
  // only stops the glide on iPhone: it isn't a tap to iOS, so a field focused
  // then gets no keyboard, and search would open with an empty space below.
  const scrolledAt = useRef(0)
  useEffect(() => {
    const on = () => { scrolledAt.current = Date.now() }
    addEventListener('scroll', on, { passive: true })
    return () => removeEventListener('scroll', on)
  }, [])
  const tap = useRef<{ x: number; y: number; gliding: boolean }>()
  const onFieldTouchStart = (e: TouchEvent) => {
    const gliding = Date.now() - scrolledAt.current < 150
    if (!open && !gliding) overlayKeyboard(true) // before the keyboard is asked for
    tap.current = !open && isIOS ? { x: e.touches[0].clientX, y: e.touches[0].clientY, gliding } : undefined
  }
  const onFieldTouchEnd = (e: TouchEvent) => {
    const start = tap.current, end = e.changedTouches[0], el = sb.current
    tap.current = undefined
    // That tap just stopped the page, as everywhere on iPhone; the next one opens search.
    if (start?.gliding) { e.preventDefault(); return }
    // First tap since coming back: iOS focuses the field itself (and search
    // opens from that), with its keyboard.
    if (isIOS && away.current) {
      away.current = false
      if (input.current && document.activeElement === input.current) input.current.blur()
      return
    }
    // Search open but no keyboard. A tap on an already focused field doesn't
    // raise it on iPhone, so let go of the field and leave the tap to iOS,
    // which focuses it again with its keyboard.
    if (open && isIOS && !keyboardUp() && input.current) {
      if (document.activeElement === input.current) input.current.blur()
      return
    }
    if (!start || !el || open || Math.hypot(end.clientX - start.x, end.clientY - start.y) > 10) return
    e.preventDefault()
    openHere()
  }
  // Put the bar in its open place, then focus the field without scrolling.
  // Always inside a tap or touch, so iPhone brings the keyboard up.
  const openHere = () => {
    const el = sb.current
    if (!el || !input.current) return
    const kb = isIOS ? keyboardHeight(`${innerWidth}x${innerHeight}`) : 0
    if (kb) {
      const root = document.documentElement
      root.style.setProperty('--vv-top', '0px')
      root.style.setProperty('--vv-h', innerHeight - kb + 'px')
      el.classList.remove('sb-mini'); el.classList.add('sb-open')
      void el.offsetHeight
    }
    input.current.focus({ preventScroll: true })
    setOpen(true)
  }
  // A tap on the chapter's title opens search just as a tap on the bar (or the round button)
  // does. Not while reading aloud (its bar stands in the field's place) or
  // with verses picked (the bar for them is up instead).
  const opener = useRef(openHere)
  opener.current = () => {
    if (open || aloud || document.body.classList.contains('selecting')) return
    if (following) return backToList()
    if (!input.current) return
    overlayKeyboard(true)
    openHere()
  }
  useEffect(() => {
    const on = () => opener.current()
    addEventListener(SEARCH_EVENT, on)
    return () => removeEventListener(SEARCH_EVENT, on)
  }, [])

  // The dimmed backdrop clears in a short fade once search closes, so the page
  // (often a new verse) doesn't snap into view.
  const [leaving, setLeaving] = useState(false)
  const close = () => {
    // Leaving the list: remember where it was scrolled, to come back to.
    const el = panel.current, shown = live?.verses.length
    if (el) setTrail(f => f && f.q === trimmed ? { ...f, scroll: el.scrollTop, scrollAt: f.at, shown: shown ?? f.shown } : f)
    if (open && !matchMedia('(prefers-reduced-motion: reduce)').matches) setLeaving(true)
    setOpen(false); input.current?.blur()
  }
  useEffect(() => {
    if (!leaving) return
    const id = setTimeout(() => setLeaving(false), 400)
    return () => clearTimeout(id)
  }, [leaving])

  // The panel keeps its height from the first letter until the verses are
  // there. Without this it shrank to one small line ("Searching…") and grew
  // back a moment later. Held as a flex basis, so it still gives way to the
  // keyboard.
  const liveNow = !!live && live.q === trimmed && live.key === key
  const heldH = useRef(0), waiting = useRef(false)
  waiting.current = !!trimmed && !ref && !liveNow
  useLayoutEffect(() => {
    const el = panel.current, box = sheet.current
    if (!el || !box) { heldH.current = 0; return }
    if (!waiting.current) { el.style.flexBasis = ''; heldH.current = box.offsetHeight; return }
    // The whole sheet's height is held: the tabs above the list go away while typing.
    if (heldH.current) el.style.flexBasis = Math.max(0, heldH.current - (box.offsetHeight - el.offsetHeight)) + 'px'
    // One letter starts no search: let go if nothing more is typed.
    if (trimmed.length >= 2) return
    const id = setTimeout(() => { el.style.flexBasis = '' }, 900)
    return () => clearTimeout(id)
  }, [open, trimmed, ref, liveNow, live])
  // The sheet also changes height with no new render (the keyboard, the books
  // filling in), so its settled height is watched too.
  useEffect(() => {
    const box = sheet.current
    if (!open || !box || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => { if (!waiting.current) heldH.current = box.offsetHeight })
    ro.observe(box)
    return () => ro.disconnect()
  }, [open])

  // A tap only counts in the panel if the finger went down on that same
  // button and stayed put. The tap that opens search lands on the bar, but on
  // a phone its click can arrive after the panel has appeared and the
  // keyboard has moved things. And where nothing scrolls, Safari can treat
  // a swipe as a tap on whatever button it started on. Taps in the first
  // moment after opening are ignored too.
  const press = useRef<{ x: number; y: number; target: Element | null; moved: boolean }>()
  const openedAt = useRef(0)
  useEffect(() => { if (open) { press.current = undefined; openedAt.current = Date.now() } }, [open])
  const buttonOf = (t: EventTarget | null) => (t as Element | null)?.closest?.('button') ?? null
  const onPanelPointerDown = (e: PointerEvent) => { press.current = { x: e.clientX, y: e.clientY, target: buttonOf(e.target), moved: false } }
  const onPanelPointerMove = (e: PointerEvent) => {
    const p = press.current
    if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) p.moved = true
  }
  const onPanelPointerCancel = () => { if (press.current) press.current.moved = true }
  const guardClick = (e: MouseEvent) => {
    const button = buttonOf(e.target)
    // Keyboard or assistive tech: the button has focus, no finger involved.
    if (e.detail === 0 && button && button === document.activeElement) return
    const p = press.current
    const ok = p && !p.moved && p.target === button && Date.now() - openedAt.current >= 350
    press.current = undefined
    if (!ok) { e.stopPropagation(); e.preventDefault() }
  }

  // A click on a button in the panel (a tab, a book, a chapter) leaves the
  // field focused, as a tap does on a phone. Otherwise the field let go at
  // the press, a Mac put its keyboard strip away, the panel dropped under
  // the pointer before the button was released, and the click was lost:
  // the Old Testament tab took two clicks.
  const keepField = (e: MouseEvent) => {
    if (input.current && document.activeElement === input.current && buttonOf(e.target)) e.preventDefault()
  }

  // Escape closes search when the key comes back up, not as it goes down.
  // In the Mac app, a field let go of while the key was still down kept the
  // system's keyboard strip on screen until Escape was pressed a second
  // time; a click on Cancel never had that trouble. A moment's fallback in
  // case the key's release goes elsewhere.
  const escape = useRef(0)
  const onFieldKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return
    e.preventDefault()
    if (!escape.current) escape.current = window.setTimeout(() => { escape.current = 0; close() }, 400)
  }
  const onFieldKeyUp = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !escape.current) return
    clearTimeout(escape.current); escape.current = 0; close()
  }

  // Pull the panel down from its top to close it, like an iOS sheet.
  const pull = useRef<{ y: number; dy: number }>()
  const onPanelTouchStart = (e: TouchEvent) => {
    pull.current = panel.current && panel.current.scrollTop <= 0 ? { y: e.touches[0].clientY, dy: 0 } : undefined
  }
  const onPanelTouchMove = (e: TouchEvent) => {
    const p = pull.current, el = sheet.current
    if (!p || !el) return
    p.dy = Math.max(0, e.touches[0].clientY - p.y)
    if (p.dy > 10 && press.current) press.current.moved = true
    if (p.dy > 0 && (panel.current?.scrollTop ?? 0) <= 0) { el.style.transition = 'none'; el.style.transform = `translateY(${p.dy * .6}px)`; el.style.opacity = String(1 - Math.min(p.dy / 400, .5)) }
  }
  const onPanelTouchEnd = () => {
    const p = pull.current, el = sheet.current
    pull.current = undefined
    if (!p || !el) return
    el.style.transition = ''; el.style.transform = ''; el.style.opacity = ''
    if (p.dy > 90) close()
  }
  const finish = (path: string) => { close(); setQ(''); go(path) }
  // Search (the keyboard's button) puts the keyboard away to show the results.
  const submit = (e: Event) => {
    e.preventDefault()
    if (ref) { rememberSearch(trimmed); return finish(readPath(version, ref.book, ref.chapter, ref.verse, [], ref.verseEnd)) }
    if (!trimmed) return
    // Only searches that found something are kept.
    if (liveOk && live!.total) { rememberSearch(trimmed); setRecent(loadRecent()) }
    input.current?.blur()
  }
  const liveOk = !!live && live.q === trimmed && live.key === key
  const openHit = (v: PageVerse) => {
    if (trimmed) rememberSearch(trimmed)
    const shown = v.texts.find(x => x.matched) ?? v.texts[0]
    const id = v.texts.some(x => x.matched && x.version === sv) ? sv : shown?.version ?? sv
    // Keep the words, the results and the place in them: close, don't clear.
    if (live && liveOk) {
      const bi = BOOKS.findIndex(b => b.id === v.book)
      let at = 0
      for (let i = 0; i < live.total; i++) if (live.hits[i * 4] === bi && live.hits[i * 4 + 1] === v.chapter && live.hits[i * 4 + 2] === v.verse) { at = i; break }
      const scroll = panel.current?.scrollTop ?? 0
      setTrail({ q: trimmed, base: sv, picked, at, scroll, scrollAt: at, shown: live.verses.length, ref: [v.book, v.chapter, v.verse] })
      setOpen(false); input.current?.blur()
      go(readPath(id, v.book, v.chapter, v.verse))
      return
    }
    finish(readPath(id, v.book, v.chapter, v.verse))
  }

  // "Continue" from another device brings its search along (lib/place).
  useEffect(() => {
    const on = () => { const x = loadTrail(); if (!x) return; setOpen(false); setPicked(x.picked); setQ(x.q); setTrail(x) }
    addEventListener(SEARCH_TRAIL_EVENT, on)
    return () => removeEventListener(SEARCH_TRAIL_EVENT, on)
  }, [])
  // Typing other words (or clearing them) ends the trail.
  useEffect(() => { if (trail && trimmed !== trail.q) setTrail(undefined) }, [trimmed])
  useEffect(() => {
    try { if (trail) localStorage.setItem(TRAIL, JSON.stringify(trail)); else localStorage.removeItem(TRAIL) } catch { /* ignore */ }
  }, [trail])
  const following = !!trail && trail.q === trimmed && !open && !aloud
  // ‹ and ›: the result before or after, read in the Bible it was found in.
  const step = (d: number) => {
    if (!trail || !live || !liveOk) return
    const i = trail.at + d
    if (i < 0 || i >= live.total) return
    const vs = live.also ?? inV, mask = live.hits[i * 4 + 3]
    const mine = vs.indexOf(sv)
    const vi = mine >= 0 && mask & (1 << mine) ? mine : 31 - Math.clz32(mask & -mask)
    setTrail({ ...trail, at: i, ref: [BOOKS[live.hits[i * 4]].id, live.hits[i * 4 + 1], live.hits[i * 4 + 2]] })
    go(readPath(vs[vi] ?? sv, BOOKS[live.hits[i * 4]].id, live.hits[i * 4 + 1], live.hits[i * 4 + 2]))
  }
  // A search picked up from another device (or kept from before the verse was
  // remembered) learns its verse once the results are in.
  useEffect(() => {
    if (!trail || !live || !liveOk || trail.at >= live.total) return
    const i = trail.at * 4, b = BOOKS[live.hits[i]]?.id, r = trail.ref
    if (b && !(r && r[0] === b && r[1] === live.hits[i + 1] && r[2] === live.hits[i + 2])) setTrail({ ...trail, ref: [b, live.hits[i + 1], live.hits[i + 2]] })
  }, [trail, live, liveOk])
  // Where you are, said in the strip: the book and chapter on the page, with
  // the verse while the page is still the result's own chapter.
  const onHit = following && !!here && !!trail?.ref && trail.ref[0] === here.book && trail.ref[1] === here.chapter
  const whereNow = here ? `${shortName(here.book)} ${here.chapter}${onHit ? ':' + trail!.ref![2] : ''}` : ''
  // The middle of the strip: the list again, as you left it, keyboard down.
  const backToList = () => { restoring.current = true; setOpen(true) }
  const endTrail = () => {
    // Keep the place, so search can offer the way back to this same result.
    if (trail?.ref) {
      const x: Left = { ...trail, ver: onHit && here && byId.has(here.version) ? here.version : sv, t: Date.now() }
      setLeft(x)
      try { localStorage.setItem(LEFT, JSON.stringify(x)) } catch { /* ignore */ }
    }
    setTrail(undefined); setQ(''); searchCleared()
  }
  // Back on the result you left: its verse, the strip, the list as it was.
  const resume = () => {
    if (!left) return
    const { ver, t: _t, ...x } = left
    setOpen(false); input.current?.blur()
    setPicked(x.picked); setQ(x.q); setTrail(x)
    go(readPath(byId.has(ver) ? ver : version, x.ref![0], x.ref![1], x.ref![2]))
  }
  const offerBack = !!left && !trail && (!trimmed || trimmed === left.q)
  useLayoutEffect(() => {
    const el = panel.current
    if (!open || !restoring.current || !trail || !live || !liveOk || !el) return
    // Load as many results as were showing (and the one you're on) first.
    const need = Math.max(trail.shown, trail.at + 1)
    if (live.verses.length < Math.min(need, live.total)) { more(need); return }
    restoring.current = false
    if (trail.scrollAt === trail.at) el.scrollTop = trail.scroll
    else el.querySelector('.sb-here')?.scrollIntoView({ block: 'center' })
  }, [open, live, liveOk])

  return (
    <>
      {/* A swipe on the dimmed page doesn't turn its chapter behind search. */}
      {open && <div class="sb-scrim" onClick={close} onWheel={e => e.stopPropagation()} />}
      {!open && leaving && <div class="sb-scrim sb-scrim-out" onAnimationEnd={() => setLeaving(false)} />}
      <div ref={sb} class={'sb' + (open ? ' sb-open' : mini && !following ? ' sb-mini' : '') + ((aloud || following) && !open ? ' sb-reading' : '')}>
        {!open && above}
        {!open && <ExtraButton />}
        {open && (
          // The sheet is the glass, with its rim drawn all the way round; only
          // the list inside it scrolls, so nothing slides under the rim or
          // past the rounded corners.
          <div class="sb-sheet" ref={sheet}
            onTouchStart={onPanelTouchStart} onTouchMove={onPanelTouchMove} onTouchEnd={onPanelTouchEnd} onTouchCancel={onPanelTouchEnd}
            onPointerDownCapture={onPanelPointerDown} onPointerMoveCapture={onPanelPointerMove}
            onPointerCancelCapture={onPanelPointerCancel} onClickCapture={guardClick} onMouseDownCapture={keepField}>
            {/* A grabber to pull it closed. (Theme and the rest of Settings are
                in the top right corner.) */}
            <div class="sb-head">
              <span class="sb-head-side" />
              <button type="button" class="sb-grabber" aria-label={t('Close search')} onClick={close} />
              <span class="sb-head-side end" />
            </div>
            {/* The testament tabs stay put above the list while it scrolls. */}
            {!trimmed && groups.length > 1 && (
              <div class="sb-tabs" role="tablist">
                {groups.map((g, i) => (
                  <button type="button" role="tab" aria-selected={i === shownTab} class={'sb-tab' + (i === shownTab ? ' on' : '')}
                    onClick={() => pickTab(i)}>{g.label.replace(/^(deut[eé]ro)/i, '$1\u00AD')}</button>
                ))}
              </div>
            )}
          <div class="sb-panel" ref={panel} role="listbox" aria-label={t('Suggestions')}>
            {offerBack && left && (
              <button class="sb-item sb-ref sb-back" onClick={resume}>
                <span class="sb-title">{t('Back to result {n}', { n: (left.at + 1).toLocaleString(locale()) })}</span>
                <span class="muted sb-back-sub">{left.q}&nbsp;·&nbsp;{formatRef({ book: left.ref![0], chapter: left.ref![1], verse: left.ref![2] })}</span>
              </button>
            )}
            {preview && (
              <button class="sb-item sb-ref" onClick={() => { rememberSearch(trimmed); finish(readPath(version, preview.ref.book, preview.ref.chapter, preview.ref.verse, [], preview.ref.verseEnd)) }}>
                <span class="sb-kicker">{t('Go to')} · {version}</span>
                <span class="sb-title">{formatRef(preview.ref)}</span>
                <span class="sb-verse" dir={info?.rtl ? 'rtl' : 'ltr'}>
                  {preview.lines.map(([n, s]) => <><sup>{n}</sup>{s} </>)}
                </span>
              </button>
            )}
            {choices.length > 1 && (
              <div class="sb-books">
                {choices.map(r => <button class="sb-chip" onClick={() => { rememberSearch(formatRef(r)); finish(readPath(version, r.book, r.chapter, r.verse, [], r.verseEnd)) }}>{formatRef(r)}</button>)}
              </div>
            )}
            {books.length > 0 && (
              <div class="sb-books">
                {books.map(b => <button class="sb-chip" onClick={() => finish(readPath(version, b.id, 1))}>{bookName(b.id)}</button>)}
              </div>
            )}
            {/^[1-9]\d{3}$/.test(trimmed) && <button type="button" class="define-line live-line" onClick={() => finish('live/' + trimmed)}>
              <span class="lv-dot" aria-hidden="true" /><span>{t('Follow the live sermon {code}', { code: trimmed })}</span>
            </button>}
            {trimmed.length >= 2 && !ref && isWord(trimmed) && <DefineLine word={trimmed} onDefine={() => setDefining(cleanWord(trimmed))} />}
            {trimmed.length >= 2 && !ref && (
              <div class="sb-live">
                <div class="sb-kicker">
                  <span>{live && live.q === trimmed && live.key === key
                    ? live.also ? t('Not worded so in {version}. Found in {others}:', { version: sv, others: live.also.filter(id => live.verses.some(v => v.texts.some(x => x.matched && x.version === id))).join(', ') || live.also.join(', ') })
                    : live.total ? tn(live.total, '{n} verse', '{n} verses') + (live.total > 1 && trimmed.includes(' ') ? t(', best first') : '') : t('No verses found')
                    : listening ? t('Listening…') : t('Searching…')}</span>
                  <button type="button" class="sb-in" onClick={() => setPickIn(true)} aria-label={t('Search in {versions}. Change', { versions: inV.join(', ') })}>
                    {t('in {versions}', { versions: inV.length > 2 ? tn(inV.length, '{n} version', '{n} versions') : inV.join(', ') })} ▾
                  </button>
                </div>
                {live && liveOk && live.verses.map((v, i) => {
                  const shown = v.texts.find(x => x.matched) ?? v.texts[0]
                  const tv = byId.get(shown?.version ?? sv)
                  return (
                    <button class={'sb-item' + (trail?.q === trimmed && trail.at === i ? ' sb-here' : '')} onClick={() => openHit(v)}>
                      <span class="sb-title">{formatRef(v)}{(inV.length > 1 || live.also) && shown && <span class="sb-vtag">{shown.version}</span>}</span>
                      <span class="sb-verse" dir={tv?.rtl ? 'rtl' : 'ltr'} lang={tv?.lang}><VerseText raw={shown?.text ?? ''} ranges={shown?.ranges} /></span>
                    </button>
                  )
                })}
                {live && live.q === trimmed && live.key === key && live.total > live.verses.length && (
                  <button class="sb-more" onClick={() => more()}>{loadingMore ? t('Loading…') : t('Show more ({n} more)', { n: live.total - live.verses.length })}</button>
                )}
              </div>
            )}
            {!trimmed && (
              <>
                {/* Your last searches that found something, one tap away. */}
                {recent.length > 0 && <RecentRow list={recent} onPick={setQ} />}
                {groups.length > 0 && (
                  <div class="sb-allbooks">
                    {/* The chapters come right after their book; the grid's dense
                        flow lets the rest of that row fill in before them. */}
                    <div class="sb-bookgrid" role={groups.length > 1 ? 'tabpanel' : undefined} aria-label={groups[shownTab].label}>
                      {groups[shownTab].list.map(b => (
                        <>
                          <button class={'sb-book' + (b.id === browseBook ? ' on' : b.id === here?.book ? ' here' : '')} title={bookName(b.id)} aria-expanded={lens[b.id] > 1 ? b.id === browseBook : undefined}
                            onClick={() => lens[b.id] === 1 ? finish(readPath(version, b.id, 1)) : pickBook(b.id)}>{bookAbbr(b.id)}</button>
                          {b.id === browseBook && lens[b.id] > 1 && (
                            <div class="sb-chs" role="group" aria-label={bookName(b.id)}>
                              <div class="sb-kicker">{bookName(b.id)}</div>
                              <div class="sb-chgrid">
                                {Array.from({ length: lens[b.id] }, (_, i) => (
                                  <button class={'sb-ch' + (here?.book === b.id && i + 1 === here.chapter ? ' on' : '')}
                                    onClick={() => finish(readPath(version, b.id, i + 1))}>{i + 1}</button>
                                ))}
                              </div>
                            </div>
                          )}
                        </>
                      ))}
                    </div>
                  </div>
                )}
                {/* Recent searches stay folded away under the books. */}
                {recent.length > 0 && (
                  <div class="sb-recent">
                    <div class="sb-kicker">
                      <button type="button" class="sb-fold" aria-expanded={showRecent} onClick={() => setShowRecent(x => !x)}>
                        {t('Recent searches ({n})', { n: recent.length })} <span aria-hidden="true">{showRecent ? '▾' : '▸'}</span>
                      </button>
                      {showRecent && <button class="link small" onClick={() => { clearRecent(); setRecent([]) }}>{t('Clear')}</button>}
                    </div>
                    {showRecent && recent.map(r => <button class="sb-row" onClick={() => setQ(r)}><Glass small />{r}</button>)}
                  </div>
                )}
                <div class="sb-tips">
                  <div class="sb-kicker">{t('Try')}</div>
                  {(info?.lang === 'fr' ? FR_TRY : info?.lang === 'es' ? ES_TRY : EN_TRY).map(x => (
                    <button class="sb-chip" onClick={() => setQ(x)}>{x}</button>
                  ))}
                </div>
              </>
            )}
          </div>
          </div>
        )}
        <div class="sb-bar">
        {/* Reading aloud: its bar stands in the search field's place until X. */}
        {aloud && !open ? <ListenPlayer /> : following && trail ? (
          <div class="listen sb-follow" role="region" aria-label={t('Search results')}>
            <button class="sb-step" onClick={() => step(-1)} disabled={trail.at <= 0} aria-label={t('Previous result')}><Chevron back /></button>
            <button class="listen-what" onClick={backToList} aria-label={t('Back to the results')}>
              <strong>{whereNow || trail.q}</strong>
              <span class="muted sb-follow-sub">{whereNow && <><span class="sb-follow-q">{trail.q}</span><span>&nbsp;·&nbsp;</span></>}<span class="sb-follow-n">{liveOk && live ? t('{n} of {total}', { n: (trail.at + 1).toLocaleString(locale()), total: live.total.toLocaleString(locale()) }) : t('Searching…')} ▴</span></span>
            </button>
            <button class="sb-step" onClick={() => step(1)} disabled={!liveOk || !live || trail.at >= live.total - 1} aria-label={t('Next result')}><Chevron /></button>
            <button class="close-btn listen-stop" onClick={endTrail} aria-label={t('End this search')}><CloseIcon size={24} /></button>
          </div>
        ) : <form class="sb-field" onSubmit={submit} role="search">
          <Glass />
          <input ref={input} id="sb-input" type="search" enterKeyHint={ref ? 'go' : 'search'} value={q} aria-label={mini && !open ? t('Search') : t('Search {version} or go to a passage', { version })}
            placeholder={here && !open ? fitPlace(input.current, fieldW, here.book, ` ${here.chapter}${settings.versionPill && shown !== version ? ` · ${shown}` : ''}`) : t('Words or John 3:16')}
            onFocus={() => setOpen(true)} onTouchStart={onFieldTouchStart} onTouchEnd={onFieldTouchEnd} onInput={e => { const v = (e.target as HTMLInputElement).value; if (trimmed && !v.trim()) searchCleared(); setQ(v) }}
            onKeyDown={onFieldKeyDown} onKeyUp={onFieldKeyUp} autoComplete="off" autoCorrect="off" autoCapitalize="off" spellcheck={false} />
          {/* Without the switcher (the usual case), the Bible you're reading
              is named here in quiet letters, so it is always in view. A tap
              on it opens search like the rest of the field. */}
          {!open && !mini && here && !settings.versionPill && <label for="sb-input" class="sb-ver" dir="ltr">{shown}</label>}
          {!open && !mini && here && settings.versionPill && <VersionSwitch />}
          {!open && !mini && here && settings.alongPill && <AlongButton />}
          {q && !listening && <button type="button" class="sb-clear" aria-label={t('Clear')} onClick={() => { setQ(''); searchCleared(); input.current?.focus() }}>✕</button>}
          {(!q || listening) && open && (IOS_APP || speechRecognition()) && (
            <button type="button" class={'sb-mic' + (listening ? ' on' : '')} onClick={listen}
              aria-label={listening ? t('Stop listening') : t('Search by voice')} title={listening ? t('Stop listening') : t('Search by voice')}>
              <MicIcon />
            </button>
          )}
        </form>}
        {/* Circles, then prayer, always one tap away just right of search.
            🙏 opens the glowing microphone over the page. */}
        {!open && SYNC_URL && <CirclesButton />}
        {!open && <PrayButton />}
        {/* Pressing Cancel mustn't take the focus from the field first: on a
            Mac that hides the strip at the bottom, the bar drops under the
            pointer, and the click misses Cancel. */}
        {open && <button type="button" class="sb-cancel" onMouseDown={e => e.preventDefault()} onClick={close}>{t('Cancel')}</button>}
        </div>
        {open && voiceNote && <div class="sb-voice-note" role="status">{voiceNote}</div>}
      </div>
      {/* The result's verse stays lit on its page, steady, until you step to
          another result, turn the page or end the search (elsewhere the
          landing glow fades after a few seconds). Your own highlight keeps
          its colour; the verse number is marked either way. */}
      {onHit && <style>{`#v${trail!.ref![2]}:not(.hl):not(.hlp) { animation: none; border-radius: 4px; background: color-mix(in srgb, var(--mark) 55%, transparent); } #v${trail!.ref![2]} .vn { background: var(--accent); color: var(--surface); border-radius: .5em; padding: 0 .4em; }`}</style>}
      {pickIn && <VersionPicker title={t('Search in')} multi selected={inV} onClose={() => setPickIn(false)}
        onChange={ids => ids.length && setPicked(ids)} />}
      {defining && <DefineSheet word={defining} lang={dictLangFor(sInfo?.lang)} version={sv} inSearch onClose={() => setDefining(undefined)} />}
    </>
  )
}

// On Android the keyboard shrinks the app's window as it rises, and for a
// moment the gap shows the window behind the page, a light cream (the
// manifest's background), which flashed white under the keyboard in Dark.
// While search is open, Chrome is asked to lay the keyboard over the page
// instead (the VirtualKeyboard API; iPhone has none and is unaffected), so
// what is behind it is the dimmed page. Elsewhere, fields such as notes still
// get the usual resize; it is handed back only once the keyboard has
// finished sliding down, so it doesn't flash on the way down either.
type VK = EventTarget & { overlaysContent: boolean; boundingRect: DOMRect }
const vkApi = !isIOS && typeof navigator !== 'undefined' && matchMedia('(pointer: coarse)').matches
  ? (navigator as Navigator & { virtualKeyboard?: VK }).virtualKeyboard : undefined
let vkRelease = 0, vkDown: (() => void) | undefined
function overlayKeyboard(on: boolean): VK | undefined {
  const vk = vkApi
  if (!vk) return
  const settle = () => {
    clearTimeout(vkRelease)
    if (vkDown) vk.removeEventListener('geometrychange', vkDown)
    vkDown = undefined
  }
  settle()
  if (on) { vk.overlaysContent = true; return vk }
  const off = () => { settle(); vk.overlaysContent = false }
  // Chrome can report the keyboard gone as it starts to slide away.
  const soon = () => { clearTimeout(vkRelease); vkRelease = window.setTimeout(off, 700) }
  vkDown = () => { if (!vk.boundingRect.height) soon() }
  vk.addEventListener('geometrychange', vkDown)
  if (!vk.boundingRect.height) soon()
  else vkRelease = window.setTimeout(off, 2000)
}

// Whether the on-screen keyboard is up: it takes a good part of the screen.
function keyboardUp() {
  const vv = window.visualViewport
  return !!vv && vv.height < innerHeight - 100
}

// The keyboard's height on this phone, per screen size and orientation.
/** Keeps the open book (iPad on its side, a computer) exactly as tall as it
 *  is while search is open, and until the screen is back as it was after.
 *  On a Mac the system's keyboard strip below a field counts as safe area
 *  while you type, and the book is sized to the room above that: without
 *  this, the book's bottom rose under the search panel and fell back after
 *  it closed, and the words moved from page to page each time. Returns the
 *  release. */
function holdBook(): () => void {
  const box = document.querySelector<HTMLElement>('.spread-box')
  const book = box?.querySelector<HTMLElement>(':scope > article.chapter.spread')
  if (!box || !book) return () => {}
  box.style.setProperty('--book-h', book.getBoundingClientRect().height + 'px')
  // Measures the bottom safe area, which the page can't read directly.
  const probe = document.createElement('div')
  probe.style.cssText = 'position:fixed;left:0;bottom:0;width:0;height:env(safe-area-inset-bottom);visibility:hidden;pointer-events:none'
  document.body.appendChild(probe)
  const safe = probe.offsetHeight, tall = innerHeight
  return () => {
    let ro: ResizeObserver | undefined, cap = 0
    const free = () => {
      ro?.disconnect(); clearTimeout(cap); removeEventListener('resize', check)
      probe.remove(); box.style.removeProperty('--book-h')
    }
    // Let go once the strip has gone (it goes a moment after the field lets go).
    function check() { if (probe.offsetHeight === safe && innerHeight === tall) free() }
    check()
    if (!probe.isConnected) return
    ro = typeof ResizeObserver === 'function' ? new ResizeObserver(check) : undefined
    ro?.observe(probe); addEventListener('resize', check)
    cap = window.setTimeout(free, 1500)
  }
}

const KEYBOARD = 'plain-bible:keyboard'
function keyboardHeight(key: string): number {
  try {
    const kb = JSON.parse(localStorage.getItem(KEYBOARD) || '{}')[key]
    if (kb) return kb
  } catch { /* ignore */ }
  // First time on a phone held upright: about what an iPhone keyboard takes.
  return innerWidth < 600 && innerHeight > innerWidth ? Math.round(innerHeight * .41) : 0
}
function rememberKeyboard(key: string, kb: number) {
  try {
    const all = JSON.parse(localStorage.getItem(KEYBOARD) || '{}')
    all[key] = Math.round(kb)
    localStorage.setItem(KEYBOARD, JSON.stringify(all))
  } catch { /* ignore */ }
}

const FIRST = 12, MORE = 20
/** The other Bibles in the same language as yours that can be searched
 *  now: all of them online, only those already on the phone offline. */
export async function sameLanguage(all: Translation[], url: (path: string) => string, info: Translation, version: string, yours: string): Promise<string[]> {
  // Your own Bible first, then the best-known ones (the list's order); two
  // at most, so a miss never downloads a pile of Bibles.
  const ids = all.filter(x => x.lang === info.lang && x.id !== version).map(x => x.id).sort((a, b) => +(b === yours) - +(a === yours))
  if (typeof caches === 'undefined') return ids.slice(0, 2)
  const here = await Promise.all(ids.map(id => caches.match(url(`bibles/${id}.json`)).then(Boolean, () => false)))
  const kept = ids.filter((_, i) => here[i])
  return (navigator.onLine ? [...kept, ...ids.filter(id => !kept.includes(id))] : kept).slice(0, 2)
}

const EN_TRY = ['John 3:16', 'the Lord is my shepherd', 'no weapon formed against me', 'love your enemies']
const FR_TRY = ['Jean 3:16', 'l’Éternel est mon berger', 'aucune arme forgée contre toi', 'aimez vos ennemis']
const ES_TRY = ['Juan 3:16', 'Jehová es mi pastor', 'en el principio era el Verbo', 'amad a vuestros enemigos']

const IOS_APP = typeof navigator !== 'undefined' && (navigator as any).standalone === true
const KEYBOARD_MIC = N_('Tap the 🎤 on your keyboard, then speak.')
const VOICE_OFF = 'plain-bible:voice-off'
const VOICE_BROKEN = N_('Voice search doesn’t work in the app on this phone. Use the 🎤 on your keyboard instead.')
const voiceOff = () => { try { return localStorage.getItem(VOICE_OFF) === '1' } catch { return false } }
const speechRecognition = (): any => voiceOff() ? undefined : (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition

const speechLang = (code = '') => ({ en: 'en-US', fr: 'fr-FR', es: 'es-ES', de: 'de-DE', pt: 'pt-BR', it: 'it-IT', ru: 'ru-RU', he: 'he-IL', el: 'el-GR', zh: 'zh-CN', ar: 'ar-SA' } as Record<string, string>)[code] ?? (navigator.language || 'en-US')

/** One quiet line of your last searches (those that found something). */
export function RecentRow({ list, onPick }: { list: string[]; onPick: (q: string) => void }) {
  return (
    <div class="sb-lately" role="group" aria-label={t('Recent searches ({n})', { n: list.length })}>
      <HistoryIcon size={18} />
      {list.slice(0, 4).map(r => <button type="button" class="sb-late" onClick={() => onPick(r)}>{r}</button>)}
    </div>
  )
}

function Chevron({ back }: { back?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
      <path d={back ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'} fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  )
}

function MicIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <rect x="8.5" y="3" width="7" height="12" rx="3.5" fill="currentColor" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linecap="round" />
    </svg>
  )
}

function Glass({ small }: { small?: boolean }) {
  const s = small ? 14 : 19
  return (
    <svg class="sb-glass" viewBox="0 0 24 24" width={s} height={s} aria-hidden="true">
      <circle cx="10.5" cy="10.5" r="6.5" stroke="currentColor" stroke-width="2.2" fill="none" />
      <path d="M15.5 15.5 21 21" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
    </svg>
  )
}
