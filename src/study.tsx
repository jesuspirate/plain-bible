// Study mode: the Bible on one side and a page of your own on the other, for
// a sermon or a morning of study. Every letter is kept the moment it's
// typed (see lib/study). Tap a verse to bring it into the page; references
// written in the page open on the Bible side. Loaded only when opened.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { forwardRef } from 'preact/compat'
import { go as goTo, openQuickNote, readPath, useApp, useRoute } from './state'
import { t, tn, locale } from './i18n'
import { Bible } from './lib/data'
import { BOOKS, bookAbbr, bookName } from './lib/books'
import { formatRef, parseRef, refChoices, Ref, spoken } from './lib/refs'
import { loadRecent, rememberSearch } from './lib/recentSearch'
import { RecentRow, sameLanguage } from './searchbar'
import { DefineLine, DefineSheet, dictLangFor } from './define'
import { cleanWord, isWord } from './lib/dict'
import { plain } from './lib/text'
import { findMentions, findMentionsAt, Mention, MentionAt } from './lib/notelinks'
import {
  deleted, dropDraft, insertAt, isEmpty, keepDraft, linesOf, ListKind, matches, newPage, nextMark, quote, recoverDraft, STUDY_EVENT, StudyPage, studyPages,
  toggleList, pageName, pageTime, passageKey, pageFor, carryNotes, runsOf, passageTitle,
  addVerses, favsFirst, starred, folders, folderOf, folderMark, recent, inGroup, joinable, joinPages, mergeNotes, missingFrom, relatedPages,
} from './lib/study'
import { syncStudy } from './lib/studySync'
import { hlVars, markKey, notesCovering, tidy } from './lib/marks'
import { tally } from './lib/tally'
import { BookmarkIcon, CheckIcon, CloseIcon, EditIcon, HistoryIcon, NoteIcon, SearchIcon, TrashIcon } from './icons'
import { loadTrail, previous, STUDY_TRAIL, touch, Trail, visit, Visit } from './lib/history'
import { recentVersions, rememberVersion, VerseText, VersionPicker } from './ui'
import { call, searchText } from './searchClient'
import type { PageResponse, PageVerse, SearchResponse } from './search.worker'
import './study.css'
import { holdUpdate } from './lib/update'
import { holdForTapTop, scrollShownToTop } from './lib/tapTop'
import { isIOS } from './lib/native'
import { hosting, Hosting, LIVE_EVENT, LIVE_SEND, LIVE_SHOWN, LIVE_SLIDES, LIVE_START, LivePassage, passageOf, samePassage, saveHosting, sermonList } from './lib/live'
import { fromStandard, toStandard } from './lib/versification'

type Place = { book: string; chapter: number }
/** On a phone: one side at a time, the whole screen, swiped between. */
type Mode = 'bible' | 'notes'
/** Verses brought from the Bible, with their words and their quick notes'. */
type Bring = { start: Place; verses: number[]; text: string[]; notes: string[] }

const SPLIT = 'plain-bible:study-split', MODE = 'plain-bible:study-side'
const readNum = (k: string, d: number) => { try { const v = Number(localStorage.getItem(k)); return v > 0 && v < 1 ? v : d } catch { return d } }
const keep = (k: string, v: string | number) => { try { localStorage.setItem(k, String(v)) } catch { /* ignore */ } }
/** Wide enough for the Bible and the page side by side. */
const WIDE = '(min-width: 860px)'
/** A page changed this recently is picked up again instead of starting a new one. */
const RECENT_MS = 3 * 3_600_000

const day = (ms: number) => new Date(ms).toLocaleDateString(locale(), { weekday: 'long', month: 'long', day: 'numeric' })
const placeKey = (p: Place) => `${p.book}.${p.chapter}`
const parsePlace = (s?: string): Place | undefined => {
  const m = s?.match(/^(\w+)\.(\d+)$/)
  return m ? { book: m[1], chapter: +m[2] } : undefined
}

/** Whether the screen is wide enough for side by side, following the window. */
function useWide() {
  const [wide, setWide] = useState(() => matchMedia(WIDE).matches)
  useEffect(() => {
    const m = matchMedia(WIDE), on = () => setWide(m.matches)
    m.addEventListener?.('change', on)
    return () => m.removeEventListener?.('change', on)
  }, [])
  return wide
}

const runRef = (p: Place, r: number[]) => formatRef({ book: p.book, chapter: p.chapter, verse: r[0], ...(r.length > 1 ? { verseEnd: r[r.length - 1] } : {}) })
/** Verses as they go into a page: each run of neighbours one quote, with where it's from. */
const quotesOf = (p: Place, vs: number[], verses: string[], lang?: string) =>
  runsOf(vs).map(r => quote(r.map(v => plain(verses[v - 1] ?? '')).join(' '), runRef(p, r), lang)).join('\n')

/** Set in this window while Study mode is open. */
export const STUDY_OPEN = 'plain-bible:study-open'

export function Study({ start, pageId, bring: brought, onClose }: {
  start?: Place; pageId?: string
  /** Verses picked in the Bible (held Note, or Open in Study mode), with the
   *  words of their quick notes: they reopen the page they started before,
   *  or start a new one. */
  bring?: { verses: number[]; notes?: string[] }
  onClose: () => void
}) {
  // A switch to a new version would put you back on the Bible, out of your
  // study page: it waits until you leave Study mode, on screen or away.
  // Open is noted for this window: if the page starts over anyway (an update
  // tapped, the Mac app's web page restarted) during a live sermon, Study mode
  // opens again by itself (app.tsx). Closing it clears the note.
  useEffect(() => {
    holdUpdate('study', true); try { sessionStorage.setItem(STUDY_OPEN, '1') } catch { /* private mode */ }
    return () => { holdUpdate('study', false); try { sessionStorage.removeItem(STUDY_OPEN) } catch { /* private mode */ } }
  }, [])
  const { settings, data, byId, marks, setMarks } = useApp()
  const version = settings.version
  const info = byId.get(version)
  const wide = useWide()
  const [mode, setModeState] = useState<Mode>(() => { try { return localStorage.getItem(MODE) === 'notes' ? 'notes' : 'bible' } catch { return 'bible' } })
  const setMode = (m: Mode) => { setModeState(m); keep(MODE, m) }
  const [split, setSplit] = useState(() => readNum(SPLIT, 0.5))

  // ---- the page ---------------------------------------------------------------
  const [page, setPage] = useState<StudyPage>()
  const cur = useRef<StudyPage>()
  const [listing, setListing] = useState(false)
  const [saved, setSaved] = useState(true)
  const timer = useRef<number>(), syncTimer = useRef<number>()
  const area = useRef<HTMLTextAreaElement>(null)
  const caret = useRef<number>()
  /** Writing in the page: a tapped verse leaves the cursor where it is. */
  const typing = useRef(false)

  /** Write the page to the device now. Keeps what sync added meanwhile
   *  (the time the account holds, another version). */
  const flush = async () => {
    clearTimeout(timer.current)
    const p = cur.current
    if (!p) return
    const kept = await studyPages.get(p.id).catch(() => undefined)
    if (isEmpty(p) && !kept) { setSaved(true); return }
    // Deleted meanwhile: never write it back (that brought it back to life).
    if (deleted(p, kept)) { dropDraft(p.id); setSaved(true); return }
    if (!kept || kept.t !== p.t || kept.title !== p.title || kept.text !== p.text || kept.at !== p.at) {
      await studyPages.put({ ...kept, ...p, st: kept?.st, earlier: kept?.earlier ?? p.earlier }, true)
    }
    dropDraft(p.id)
    setSaved(true)
  }
  const soonSync = () => { clearTimeout(syncTimer.current); syncTimer.current = window.setTimeout(() => { flush().then(syncStudy) }, 4000) }

  // Undo: the page's earlier words, one step per pause in typing, per verse
  // brought in, per list made. Kept while the page is open.
  const hist = useRef<{ id: string; past: string[]; at: number }>({ id: '', past: [], at: 0 })
  const [canUndo, setCanUndo] = useState(false)
  const remember = (p: StudyPage, step: boolean) => {
    const h = hist.current, now = Date.now()
    if (h.id !== p.id) { h.id = p.id; h.past = []; h.at = 0 }
    if (step || now - h.at > 1000) { h.past.push(p.text); if (h.past.length > 300) h.past.shift() }
    h.at = step ? 0 : now
    setCanUndo(true)
  }
  const undo = () => {
    const p = cur.current, h = hist.current
    if (!p || h.id !== p.id || !h.past.length) return
    const was = p.text, back = h.past.pop()!
    h.at = 0
    setCanUndo(h.past.length > 0)
    change({ text: back }, 'none')
    // The cursor goes where the words changed.
    let end = 0
    while (end < back.length && end < was.length && back[back.length - 1 - end] === was[was.length - 1 - end]) end++
    const at = back.length - end
    caret.current = at
    const a = area.current
    if (a && document.activeElement === a) requestAnimationFrame(() => { a.setSelectionRange(at, at); showCaret(a, at) })
  }

  /** `how`: 'type' groups letters typed together into one undo step, 'step'
   *  makes this change a step of its own, 'none' isn't remembered (undo). */
  const change = (patch: Partial<StudyPage>, how: 'type' | 'step' | 'none' = 'type') => {
    const p = cur.current
    if (!p) return
    if (how !== 'none' && patch.text !== undefined && patch.text !== p.text) remember(p, how === 'step')
    const next = { ...p, ...patch, t: Math.max(Date.now(), p.t + 1) }
    cur.current = next
    setPage(next)
    // At once, synchronously: the copy that survives the page closing mid-word.
    keepDraft(next)
    setSaved(false)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(flush, 300)
    soonSync()
  }

  const openPage = async (p: StudyPage) => {
    await within(flush()).catch(() => {})
    await within(leaveIfEmpty()).catch(() => {})
    cur.current = p
    setPage(p)
    setCanUndo(false)
    setListing(false)
    const at = parsePlace(p.at)
    if (at) setPlace(at)
    if (!wide) setMode('notes')
  }
  const startNew = () => openPage(newPage(placeKey(place)))

  /** A page left with nothing written in it isn't kept. */
  const leaveIfEmpty = async () => {
    const p = cur.current
    if (p && isEmpty(p) && await studyPages.get(p.id)) await studyPages.remove(p.id)
  }

  // Every page, for names ("Monday · 9:05 AM" when a day has two).
  const [all, setAll] = useState<StudyPage[]>([])
  const loadAll = () => { studyPages.list().then(setAll).catch(() => {}) }
  useEffect(() => { addEventListener(STUDY_EVENT, loadAll); return () => removeEventListener(STUDY_EVENT, loadAll) }, [])

  /** A new page's words: the verses, then the quick notes, then room to write. */
  const fresh = (at: Place, sorted: number[], vs: string[], notes: string[]) =>
    quotesOf(at, sorted, vs, info?.lang) + '\n' + (notes.length ? '\n' + notes.join('\n\n') + '\n' : '')
  /** Verses sent again reopened their page: it says so, with a way to start
   *  a new page instead, until you write in it. */
  const [again, setAgain] = useState<{ before: StudyPage }>()
  const bringing = useRef<Bring>()
  /** Verses that have pages on their chapter, but none of their own: a card
   *  asks which page they go to (or a new one). */
  const [choose, setChoose] = useState<{ b: Bring; related: { page: StudyPage; near: boolean }[]; any?: boolean }>()
  /** They were added to a page: it says so, with Undo, until you write in it. */
  const [added, setAdded] = useState<{ before: StudyPage }>()
  /** Open the page the verses went to, kept at once, ready to write at its end. */
  const land = async (p: StudyPage, b: Bring) => {
    cur.current = p
    setPage(p)
    setListing(false)
    caret.current = p.text.length
    hist.current = { id: p.id, past: [], at: 0 }
    setCanUndo(false)
    keepDraft(p)
    await within(studyPages.put(p, true)).then(() => dropDraft(p.id)).catch(() => {})
    setSaved(true)
    soonSync()
    loadAll()
    bringing.current = b
    if (!wide) setMode('notes')
  }
  const addTo = async (old: StudyPage) => {
    const b = choose?.b
    if (!b) return
    setChoose(undefined)
    // As the device holds it now; never a page deleted meanwhile.
    const kept = await within(studyPages.get(old.id)).catch(() => old) ?? old
    if (kept.gone) return
    const miss = missingFrom(kept, b.start.book, b.start.chapter, b.verses)
    setAgain(undefined)
    setAdded({ before: kept })
    await land(addVerses(kept, b.start.book, b.start.chapter, b.verses, miss.length ? quotesOf(b.start, miss, b.text, info?.lang) : '', b.notes), b)
  }
  const addNew = async () => {
    const b = choose?.b
    if (!b) return
    setChoose(undefined)
    setAdded(undefined)
    await land({ ...newPage(placeKey(b.start)), title: passageTitle(b.start.book, b.start.chapter, b.verses), v: passageKey(b.start.book, b.start.chapter, b.verses), text: fresh(b.start, b.verses, b.text, b.notes), ...(b.notes.length ? { nn: b.notes } : {}) }, b)
  }
  /** Undo: the page goes back to how it was, and the card asks again. */
  const undoAdd = async () => {
    const a = added, b = bringing.current, now = cur.current
    setAdded(undefined)
    if (!a || !b) return
    clearTimeout(timer.current)
    const kept = await within(studyPages.get(a.before.id)).catch(() => undefined)
    if (!kept?.gone) await within(studyPages.put({ ...a.before, st: kept?.st ?? a.before.st, t: Math.max(Date.now(), (now?.t ?? 0) + 1, (kept?.t ?? 0) + 1) }, true)).catch(() => {})
    dropDraft(a.before.id)
    const blank = newPage(placeKey(b.start))
    cur.current = blank
    setPage(blank)
    setSaved(true)
    soonSync()
    const list = await studyPages.list().catch(() => [] as StudyPage[])
    setAll(list)
    setChoose({ b, related: relatedPages(list, b.start.book, b.start.chapter, b.verses) })
    if (!wide) setMode('bible')
  }
  const startOver = async () => {
    const b = bringing.current, a = again
    setAgain(undefined)
    if (!b || !a) return
    // The old page goes back to how it was before the notes were added.
    const now = cur.current
    if (now && now.id === a.before.id && now.text !== a.before.text) {
      await within(studyPages.put({ ...a.before, t: Math.max(Date.now(), now.t + 1) }, true)).catch(() => {})
      dropDraft(now.id)
    }
    const title = passageTitle(b.start.book, b.start.chapter, b.verses)
    const p: StudyPage = { ...newPage(placeKey(b.start)), title, v: passageKey(b.start.book, b.start.chapter, b.verses), text: fresh(b.start, b.verses, b.text, b.notes), ...(b.notes.length ? { nn: b.notes } : {}) }
    // Sending these verses again opens the newest of their pages: this one.
    cur.current = p
    setPage(p)
    caret.current = p.text.length
    hist.current = { id: p.id, past: [], at: 0 }
    setCanUndo(false)
    keepDraft(p)
    await within(studyPages.put(p, true)).then(() => dropDraft(p.id)).catch(() => {})
    setSaved(true)
    soonSync()
    loadAll()
  }

  // Open: put back anything only the safety copy had, then your pages first
  // (a page opened from Saved opens straight away; with no pages yet, a new one).
  useEffect(() => {
    let live = true
    ;(async () => {
      await recoverDraft().catch(() => {})
      const list = await studyPages.list().catch(() => [] as StudyPage[])
      if (!live) return
      setAll(list)
      const chosen = pageId ? list.find(p => p.id === pageId) : undefined
      // Verses brought from the Bible: the page they started before, the
      // new words of their quick notes added at its end; or a new page with
      // the verses and notes in it, named after them. Kept at once, the
      // cursor at the end, ready to write.
      const from = brought?.verses.length && start ? await data.bible(version).catch(() => undefined) : undefined
      const vs = from && start ? from.books[start.book]?.[start.chapter - 1] : undefined
      if (!live) return
      if (vs && start && brought) {
        const sorted = [...brought.verses].sort((a, b) => a - b)
        const notes = (brought.notes ?? []).map(n => n.trim()).filter(Boolean)
        const key = passageKey(start.book, start.chapter, sorted)
        const title = passageTitle(start.book, start.chapter, sorted)
        const old = pageFor(list, key, title, placeKey(start))
        let p: StudyPage
        if (old) {
          const text = carryNotes(old, notes)
          const changed = text !== old.text || !old.v || (notes.length > 0 && mergeNotes(old.nn, notes).join('\n') !== (old.nn ?? []).join('\n'))
          p = changed ? { ...old, text, v: old.v ?? key, ...(notes.length ? { nn: mergeNotes(old.nn, notes) } : {}), t: Math.max(Date.now(), old.t + 1) } : old
          setAgain({ before: old })
        } else if (relatedPages(list, start.book, start.chapter, sorted).length) {
          // Pages on this chapter, none with these verses: the card asks
          // where they go, over the Bible with the verses lit.
          const blank = newPage(placeKey(start))
          cur.current = blank
          setPage(blank)
          bringing.current = { start, verses: sorted, text: vs, notes }
          setChoose({ b: bringing.current, related: relatedPages(list, start.book, start.chapter, sorted) })
          scrollTo.current = sorted[0]
          setMoved(m => m + 1)
          setLit(sorted)
          if (!wide) setMode('bible')
          return
        } else {
          p = { ...newPage(placeKey(start)), title, v: key, text: fresh(start, sorted, vs, notes), ...(notes.length ? { nn: notes } : {}) }
          setAgain(undefined)
        }
        cur.current = p
        setPage(p)
        setAll([...list.filter(x => x.id !== p.id), p])
        caret.current = p.text.length
        hist.current = { id: p.id, past: [], at: 0 }
        setCanUndo(false)
        if (p !== old) {
          keepDraft(p)
          await within(studyPages.put(p, true)).then(() => dropDraft(p.id)).catch(() => {})
          if (!live) return
          soonSync()
        }
        setSaved(true)
        bringing.current = { start, verses: sorted, text: vs, notes }
        scrollTo.current = sorted[0]
        setMoved(m => m + 1)
        setLit(sorted)
        setFlash(sorted[0])
        if (!wide) setMode('notes')
        return
      }
      const p = chosen ?? newPage(placeKey(place))
      cur.current = p
      setPage(p)
      if (chosen) {
        const at = parsePlace(chosen.at)
        if (at) setPlace(at)
        if (!wide) setMode('notes')
      } else {
        // The Bible first; a swipe over shows your pages (with none yet, a new one).
        if (list.length) setListing(true)
        if (!wide) setMode('bible')
      }
      if (!(await syncStudy()) || !live) return
      loadAll()
      reload()
    })()
    return () => { live = false }
  }, [])

  /** After sync: show the page as the account had it, unless you're typing. */
  const reload = async () => {
    const p = cur.current
    if (!p) return
    const kept = await studyPages.get(p.id)
    if (!kept) return
    if (kept.gone) { const n = newPage(placeKey(place)); cur.current = n; setPage(n); return }
    if (saved && kept.t >= p.t && (kept.text !== p.text || kept.title !== p.title || kept.earlier !== p.earlier)) { cur.current = kept; setPage(kept) }
    else if (kept.earlier && !p.earlier) { cur.current = { ...p, earlier: kept.earlier }; setPage(cur.current) }
  }
  useEffect(() => {
    const on = () => { reload() }
    addEventListener(STUDY_EVENT, on)
    return () => removeEventListener(STUDY_EVENT, on)
  })

  // Leaving the app, or the page going away: write it down first.
  useEffect(() => {
    const away = () => { if (document.visibilityState === 'hidden') flush().then(syncStudy) }
    const hide = () => { flush() }
    const online = () => { syncStudy().then(c => { if (c) reload() }) }
    document.addEventListener('visibilitychange', away)
    addEventListener('pagehide', hide)
    addEventListener('online', online)
    document.documentElement.classList.add('studying')
    return () => {
      document.removeEventListener('visibilitychange', away)
      removeEventListener('pagehide', hide)
      removeEventListener('online', online)
      document.documentElement.classList.remove('studying')
    }
  }, [])

  const close = async () => {
    // Every letter is already in the safety copy: a slow save never holds you here.
    await within(flush()).catch(() => {})
    await within(leaveIfEmpty()).catch(() => {})
    clearTimeout(syncTimer.current)
    syncStudy()
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {})
    onClose()
  }

  // ---- the Bible side ---------------------------------------------------------
  const [place, setPlaceState] = useState<Place>(() => start ?? { book: 'John', chapter: 1 })
  const [bible, setBible] = useState<Bible>()
  const [lit, setLit] = useState<number[]>([])
  /** Verses tapped to bring into the page together. */
  const [picked, setPicked] = useState<number[]>([])
  const versesBox = useRef<HTMLDivElement>(null)
  const scrollTo = useRef<number>()
  const [moved, setMoved] = useState(0)
  useEffect(() => { data.bible(version).then(setBible).catch(() => {}) }, [version])
  /** Study mode's own reading history: where you are and the places you jumped from. */
  const [trail, setTrail] = useState<Trail>(() => visit({ ...place, verse: 1 }, loadTrail(STUDY_TRAIL), Date.now(), STUDY_TRAIL))
  /** The first verse still showing at the top of the Bible side. */
  const topVerse = () => {
    const box = versesBox.current
    if (!box) return
    // The first verse that starts on screen; a verse whose end peeks in at
    // the top doesn't count, unless the next one starts too far down.
    const r = box.getBoundingClientRect()
    let seen: number | undefined
    for (const el of box.querySelectorAll<HTMLElement>('[data-v]')) {
      const e = el.getBoundingClientRect()
      if (e.bottom <= r.top + 4) continue
      if (e.top >= r.top - 10) return e.top > r.top + r.height / 2 && seen ? seen : +el.dataset.v!
      seen = +el.dataset.v!
    }
    return seen
  }
  /** `glow` false: just go there (back through the history), nothing lit. */
  const setPlace = (p: Place, verse?: number, upTo?: number, glow = true) => {
    if (p.book !== place.book || p.chapter !== place.chapter) {
      let tr = loadTrail(STUDY_TRAIL)
      const v = topVerse()
      if (v) tr = touch({ ...place, verse: v }, tr, STUDY_TRAIL)
      setTrail(visit({ ...p, verse: verse ?? 1 }, tr, Date.now(), STUDY_TRAIL))
    }
    scrollTo.current = verse
    setMoved(m => m + 1)
    setLit(verse && glow ? Array.from({ length: Math.max(1, (upTo ?? verse) - verse + 1) }, (_, i) => verse + i) : [])
    setPicked([])
    setPlaceState(p)
    if (cur.current && cur.current.at !== placeKey(p) && !isEmpty(cur.current)) change({ at: placeKey(p) })
  }
  const books = useMemo(() => bible ? BOOKS.map(b => b.id).filter(id => bible.books[id]?.length) : [], [bible])
  const verses = bible?.books[place.book]?.[place.chapter - 1]
  // A place this Bible doesn't have: its first chapter.
  useEffect(() => { if (bible && !verses && books.length) setPlaceState({ book: books.includes(place.book) ? place.book : books[0], chapter: 1 }) }, [bible, verses])
  useEffect(() => {
    const box = versesBox.current
    // Still loading: the verse to show waits for the chapter.
    if (!box || !verses) return
    const v = scrollTo.current
    const el = v ? box.querySelector<HTMLElement>(`[data-v="${v}"]`) : null
    if (el) box.scrollTop = Math.max(0, el.offsetTop - box.offsetTop - 16)
    else box.scrollTop = 0
    scrollTo.current = undefined
  }, [moved, place.book, place.chapter, !!verses])


  const [going, setGoing] = useState(false)
  /** The books and chapters, under the search box. */
  const [browse, setBrowse] = useState(false)
  const openBrowse = () => { setBrowse(true); if (!wide) setMode('bible') }
  const [goText, setGoText] = useState('')
  const [goBad, setGoBad] = useState(false)
  /** Is that chapter in this Bible? A short name that fits several books
   *  ("Phi 4:7") means the one that has it, as in the reader's search. */
  const has = (b: string, ch: number) => !!bible?.books[b]?.[ch - 1]
  const typed = goText.trim()
  const typedRef = useMemo(() => /\d/.test(spoken(typed)) ? parseRef(typed, bible ? has : undefined) : undefined, [typed, bible])
  const choices = useMemo(() => !typedRef && /\d/.test(spoken(typed)) ? refChoices(typed, bible ? has : undefined).slice(0, 6) : [], [typed, !!typedRef, bible])
  /** Book names that start with what you typed ("phi": Philippians, Philemon). */
  const bookHits = useMemo(() => {
    if (!typed || /\d/.test(typed) || !bible) return []
    const k = typed.toLowerCase()
    return BOOKS.filter(b => bible.books[b.id]?.length && (b.name.toLowerCase().startsWith(k) || b.abbr.toLowerCase() === k
      || bookName(b.id).toLowerCase().startsWith(k) || bookAbbr(b.id).toLowerCase() === k)).slice(0, 6).map(b => b.id)
  }, [typed, bible])
  const [recent, setRecent] = useState<string[]>(loadRecent)
  /** A word whose meaning is showing (the Define line atop the results). */
  const [defining, setDefining] = useState<string>()
  const keepSearch = (q: string) => { rememberSearch(q); setRecent(loadRecent()) }
  const goRef = (r: Ref, said = typed) => {
    if (said) keepSearch(said)
    setBrowse(false); if (!wide) setMode('bible')
    searchSeq.current++
    setPlace({ book: r.book, chapter: r.chapter }, r.verse, r.verseEnd)
    setGoing(false); setGoText(''); setGoBad(false); setFound(undefined)
  }
  /** The box at the top: a passage goes there, words are searched for. */
  const go = (text = goText) => {
    const q = text.trim()
    if (!q) return
    setBrowse(false)
    const r = /\d/.test(spoken(q)) ? parseRef(q, bible ? has : undefined) : undefined
    if (!wide) setMode('bible')
    if (r && bible?.books[r.book]?.[r.chapter - 1]) return goRef(r, q)
    // Already found while typing: just put the keyboard away.
    if (found?.q === q && !found.busy) { if (found.hits?.length) keepSearch(q); setGoing(false); return }
    search(q, true)
  }
  // Results while typing, as in the reader's search.
  useEffect(() => {
    if (!going) return
    if (typed.length < 2 || typedRef || choices.length > 1) { if (found && !found.done) { searchSeq.current++; setFound(undefined) } return }
    if (found?.q === typed) return
    const timer = setTimeout(() => search(typed), 250)
    return () => clearTimeout(timer)
  }, [typed, !!typedRef, choices.length > 1, going])

  // ---- searching this Bible ----------------------------------------------------
  // `also`: not worded so in this Bible, found in these others of its language.
  // `done`: searched with Enter (or the words you picked), not just typed.
  const [found, setFound] = useState<{ q: string; hits?: number[]; shown: PageVerse[]; busy?: string; error?: string; also?: string[]; done?: boolean }>()
  const searchSeq = useRef(0)
  const PAGE = 40
  const search = (q: string, done = false) => {
    const n = ++searchSeq.current
    if (done) setGoing(false)
    setGoBad(false)
    setFound(f => ({ q, shown: f?.q === q ? f.shown : [], hits: f?.q === q ? f.hits : undefined, busy: t('Searching…'), done }))
    const base = data.url(''), opts = settings.searchOptions, lang = info?.lang ?? ''
    call<SearchResponse>({ type: 'search', base, query: q, versions: [version], langs: [lang], options: opts }, m => { if (n === searchSeq.current) setFound(f => f && { ...f, busy: searchText(m) }) })
      .then(async res => {
        if (n !== searchSeq.current) return
        let hits = res.hits, also: string[] | undefined
        // Nothing in this Bible: look in the others of its language (wordings differ).
        if (!hits.length && info) {
          const others = await sameLanguage([...byId.values()], (path: string) => data.url(path), info, version, settings.version).catch(() => [] as string[])
          if (n !== searchSeq.current) return
          if (others.length) {
            const r2 = await call<SearchResponse>({ type: 'search', base, query: q, versions: others, langs: others.map(() => lang), options: opts }).catch(() => undefined)
            if (n !== searchSeq.current) return
            if (r2?.hits.length) { hits = r2.hits; also = others }
          }
        }
        if (done && hits.length) keepSearch(q)
        setFound({ q, hits, shown: [], also, done, ...(hits.length ? {} : { error: t('Nothing found.') }) })
        more(q, hits, 0, n, also)
      })
      .catch(e => { if (n === searchSeq.current) setFound({ q, shown: [], error: searchText(e.message), done }) })
  }
  /** The next verses of what was found, with their words. */
  const more = (q: string, hits: number[], from: number, n = searchSeq.current, also = found?.also) => {
    const total = hits.length / 4, to = Math.min(total, from + PAGE)
    if (from >= to) return
    const refs: [string, number, number, number][] = []
    for (let i = from; i < to; i++) refs.push([BOOKS[hits[i * 4]].id, hits[i * 4 + 1], hits[i * 4 + 2], hits[i * 4 + 3]])
    const vs = also ?? [version]
    call<PageResponse>({ type: 'page', base: data.url(''), query: q, versions: vs, langs: vs.map(() => info?.lang ?? ''), options: settings.searchOptions, refs })
      .then(res => { if (n === searchSeq.current) setFound(f => f && { ...f, shown: [...f.shown, ...res.verses] }) })
      .catch(() => {})
  }
  // A search closed by mistake is one tap away: "Back to the results" over the books.
  const lastFound = useRef<typeof found>()
  const leaveSearch = () => { searchSeq.current++; if (found?.hits?.length) lastFound.current = found; setFound(undefined); setGoText('') }
  /** Out of the search box: nothing typed is kept, the Bible shows again. */
  const cancelGo = () => {
    // Results only typed, never searched with Enter, go with the words.
    if (found && !found.done) { searchSeq.current++; setFound(undefined) }
    setGoing(false); setGoBad(false); setBrowse(false); setGoText('')
  }

  /** A verse tapped: picked, or not any more. */
  const pickNow = (v: number) => setPicked(p => p.includes(v) ? p.filter(x => x !== v) : [...p, v].sort((a, b) => a - b))
  // As in the reader: the verse NUMBER held still for half a second
  // bookmarks the verse (or takes its bookmark off); a tap still picks it.
  const hold = useRef<{ timer: number; x: number; y: number }>(), held = useRef(false)
  const holdStart = (e: PointerEvent, v: number) => {
    held.current = false
    if (e.button > 0 || !(e.target as Element).closest?.('.vn')) return
    clearTimeout(hold.current?.timer)
    hold.current = { x: e.clientX, y: e.clientY, timer: window.setTimeout(() => {
      hold.current = undefined
      held.current = true
      navigator.vibrate?.(15)
      const key = markKey(place.book, place.chapter, v), had = marks[key]?.b
      setMarks(all => {
        const next = { ...all[key], t: Date.now() } as Record<string, unknown>
        if (had) delete next.b; else next.b = 1
        return { ...all, [key]: tidy(next as never) }
      })
      if (!had) tally('bm')
    }, 500) }
  }
  const holdMove = (e: PointerEvent) => {
    const h = hold.current
    if (h && Math.hypot(e.clientX - h.x, e.clientY - h.y) > 10) { clearTimeout(h.timer); hold.current = undefined }
  }
  const holdEnd = () => { if (hold.current) { clearTimeout(hold.current.timer); hold.current = undefined } }
  useEffect(() => () => clearTimeout(hold.current?.timer), [])
  const pick = (v: number) => { if (held.current) { held.current = false; return } pickNow(v) }
  const holdOn = (v: number) => ({ onPointerDown: (e: PointerEvent) => holdStart(e, v), onPointerMove: holdMove, onPointerUp: holdEnd, onPointerCancel: holdEnd })
  /** The picked verses as runs of neighbours: [[3,4,5],[8]]. */
  const runs = useMemo(() => runsOf(picked), [picked])
  const pickedRef = runs.map(r => runRef(place, r)).join(', ')
  /** The picked verses into the page, where the cursor was: each run of
   *  neighbours as one quote with where it's from. */
  const bring = async () => {
    if (!verses || !cur.current || !runs.length) return
    // From the list of pages (no page open): the verses start a new page.
    if (listing) {
      await within(flush()).catch(() => {})
      await within(leaveIfEmpty()).catch(() => {})
      const fresh = newPage(placeKey(place))
      cur.current = fresh; setPage(fresh); setCanUndo(false); caret.current = 0
    }
    if (!cur.current) return
    const piece = quotesOf(place, picked, verses, info?.lang)
    const text = cur.current.text
    const at = caret.current ?? text.length
    const out = insertAt(text, at, piece)
    change({ text: out.text, at: placeKey(place) }, 'step')
    caret.current = out.caret
    setLit(picked)
    setFlash(picked[0])
    setPicked([])
    if (listing) setListing(false)
    if (!wide) setMode('notes')
    requestAnimationFrame(() => {
      const a = area.current
      if (!a) return
      if (document.activeElement !== a) (document.activeElement as HTMLElement | null)?.blur?.()
      a.setSelectionRange(out.caret, out.caret)
      // Keep the new lines in view without taking the keyboard out on a phone.
      showCaret(a, out.caret)
    })
  }
  /** Scroll the page so the line at `at` is in view. */
  const showCaret = (a: HTMLTextAreaElement, at: number) => keepCaretInView(a, at, true)
  /** Ready to write: the cursor after the last thing written. Called inside
   *  the tap or swipe itself, so a phone brings its keyboard up. */
  const side = useRef<HTMLElement>(null)
  const writeAtEnd = () => {
    const a = area.current
    if (!a) return
    if (side.current) side.current.inert = false
    a.focus({ preventScroll: true })
    const n = a.value.length
    a.setSelectionRange(n, n)
    caret.current = n
    // The end of what you wrote, in sight: now, and again once the keyboard is up.
    const show = () => { if (document.activeElement === a || !typing.current) keepCaretInView(a, a.selectionEnd) }
    requestAnimationFrame(show); setTimeout(show, 350); setTimeout(show, 700)
  }
  const toNotes = () => { setMode('notes'); writeAtEnd() }
  // On a computer, the page is ready to write in as soon as it opens.
  useEffect(() => { if (wide && page && !listing) requestAnimationFrame(writeAtEnd) }, [page?.id, listing])
  const [flash, setFlash] = useState<number>()
  useEffect(() => { if (flash) { const x = setTimeout(() => setFlash(undefined), 900); return () => clearTimeout(x) } }, [flash])

  // ---- references in the page -------------------------------------------------
  const mentions = useMemo(() => {
    const seen = new Set<string>(), out: Mention[] = []
    for (const m of findMentions(page?.text ?? '')) {
      const k = `${m.book}.${m.chapter}.${m.from ?? ''}.${m.to ?? ''}`
      if (!seen.has(k)) { seen.add(k); out.push(m) }
    }
    return out.slice(0, 40)
  }, [page?.text])
  const openMention = (m: Mention) => {
    setPlace({ book: m.book, chapter: m.chapter }, m.from, m.to)
    if (!wide) setMode('bible')
  }

  // ---- preaching this page live (lib/live, live.tsx) ---------------------------
  const [host, setHost] = useState<Hosting | null>(() => hosting())
  useEffect(() => {
    const on = () => setHost(hosting())
    addEventListener(LIVE_EVENT, on)
    return () => removeEventListener(LIVE_EVENT, on)
  }, [])
  const preachingHere = !!host && !!page && host.page === page.id
  const nowLive = host && host.at >= 0 ? host.list[host.at] : undefined
  // The page's passages are the sermon: written later, they join it.
  useEffect(() => {
    const h = hosting()
    if (!h || !page || h.page !== page.id) return
    const list = sermonList(mentions), was = h.list[h.at]
    if (JSON.stringify(list) === JSON.stringify(h.list)) return
    // Passages shown that aren't written on the page stay where they were.
    const merged = was && !list.some(x => samePassage(x, was)) ? [...list.slice(0, h.at), was, ...list.slice(h.at)] : list
    saveHosting({ ...h, list: merged, at: was ? merged.findIndex(x => samePassage(x, was)) : -1 })
  }, [mentions, page?.id])
  // What everyone sees, the Bible side shows too.
  useEffect(() => {
    const on = (e: Event) => {
      const p = (e as CustomEvent<LivePassage>).detail
      const at = fromStandard(bible, { book: p.b, chapter: p.c, verses: [p.f ?? 1] })
      const end = p.t && p.f && p.t > p.f ? fromStandard(bible, { book: p.b, chapter: p.c, verses: [p.t] }).verses[0] : undefined
      setPlace({ book: at.book, chapter: at.chapter }, p.f ? at.verses[0] : undefined, end)
    }
    addEventListener(LIVE_SHOWN, on)
    return () => removeEventListener(LIVE_SHOWN, on)
  })
  const preach = () => dispatchEvent(new CustomEvent(LIVE_START, { detail: { list: sermonList(mentions), page: page?.id } }))
  /** "Show this": the verses picked or lit on the Bible side, or its chapter. */
  const showHere = () => {
    const vs = picked.length ? [...picked].sort((a, b) => a - b) : lit
    const first = toStandard(bible, { book: place.book, chapter: place.chapter, verses: [vs[0] ?? 1] })
    const last = vs.length > 1 ? toStandard(bible, { book: place.book, chapter: place.chapter, verses: [vs[vs.length - 1]] }).verses[0] : undefined
    const p: LivePassage = { b: first.book, c: first.chapter, ...(vs.length ? { f: first.verses[0], t: last ?? first.verses[0] } : {}) }
    dispatchEvent(new CustomEvent(LIVE_SEND, { detail: p }))
  }

  // ---- dragging the line between the two sides --------------------------------
  const body = useRef<HTMLDivElement>(null)
  const drag = (e: PointerEvent) => {
    const el = body.current
    if (!el) return
    e.preventDefault()
    const handle = e.currentTarget as HTMLElement
    handle.setPointerCapture?.(e.pointerId)
    const r = el.getBoundingClientRect()
    const rtl = document.documentElement.dir === 'rtl'
    const move = (ev: PointerEvent) => {
      let f = (ev.clientX - r.left) / r.width
      if (rtl) f = 1 - f
      setSplit(Math.min(0.72, Math.max(0.28, f)))
    }
    const up = () => {
      handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up)
      setSplit(s => { keep(SPLIT, s); return s })
    }
    handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', up)
  }
  /** The keyboard can move the line too. */
  const nudge = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowLeft' ? -0.04 : e.key === 'ArrowRight' ? 0.04 : 0
    if (!by) return
    e.preventDefault()
    setSplit(s => { const n = Math.min(0.72, Math.max(0.28, s + (document.documentElement.dir === 'rtl' ? -by : by))); keep(SPLIT, n); return n })
  }

  // ---- simple editing: a few tools while words are selected ----------------------
  const [sel, setSel] = useState(false)
  const lastSel = useRef({ start: 0, end: 0 })
  const hideSel = useRef<number>()
  // Where the cursor is while writing (-1 when not writing): a reference it
  // sits on gets a "Go to" button.
  // Not while typing: the button would cover the next line as you write.
  const [cursorAt, setCursorAt] = useState(-1)
  const typedAt = useRef(0)
  const onSel = (start: number, end: number, focused: boolean) => {
    setCursorAt(focused && start === end && Date.now() - typedAt.current > 400 ? start : -1)
    clearTimeout(hideSel.current)
    if (focused) { lastSel.current = { start, end }; setSel(end > start) }
    // Tapping a tool can take the cursor out for a moment: wait a little.
    else hideSel.current = window.setTimeout(() => setSel(false), 400)
  }
  const list = (kind: ListKind) => {
    const a = area.current
    if (!a) return
    const { start, end } = lastSel.current
    const { from, to } = linesOf(a.value, start, end)
    const block = toggleList(a.value.slice(from, to), kind)
    hist.current.at = 0
    replaceRange(a, from, to, block)
    hist.current.at = 0
    a.setSelectionRange(from, from + block.length)
    lastSel.current = { start: from, end: from + block.length }
  }
  const searchSelected = () => {
    const a = area.current
    if (!a) return
    const { start, end } = lastSel.current
    const q = a.value.slice(start, end).replace(/\s+/g, ' ').trim().slice(0, 120)
    if (!q) return
    a.blur()
    setSel(false)
    setGoText(q)
    go(q)
    if (!wide) setMode('bible')
  }

  // ---- on a phone: swiping between the Bible and your page ----------------------
  // The whole screen follows the finger sideways; a short swipe or a quick
  // flick is enough. Up and down still scrolls as usual.
  const track = useRef<HTMLDivElement>(null)
  const modeNow = useRef(mode)
  modeNow.current = mode
  useEffect(() => {
    const el = body.current, tr = track.current
    if (wide || !el || !tr) return
    let x0 = 0, y0 = 0, t0 = 0, dx = 0, state: 'idle' | 'maybe' | 'side' | 'no' = 'idle'
    const base = () => modeNow.current === 'notes' ? -el.clientWidth : 0
    const start = (e: TouchEvent) => {
      state = 'no'
      if (e.touches.length !== 1) return
      const a = document.activeElement as HTMLInputElement | null
      // Leave selecting words alone.
      if (a && (a.tagName === 'TEXTAREA' || a.tagName === 'INPUT') && a.selectionStart !== a.selectionEnd && a.contains(e.target as Node)) return
      x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now(); dx = 0; state = 'maybe'
    }
    const move = (e: TouchEvent) => {
      if (state === 'no' || state === 'idle') return
      const x = e.touches[0].clientX - x0, y = e.touches[0].clientY - y0
      if (state === 'maybe') {
        if (Math.abs(x) < 12 && Math.abs(y) < 12) return
        if (Math.abs(x) < Math.abs(y) * 1.5) { state = 'no'; return }
        state = 'side'
        tr.style.transition = 'none'
      }
      e.preventDefault()
      dx = x
      const w = el.clientWidth
      // Past either end it only gives a little.
      let to = base() + dx
      if (to > 0) to = to / 4
      if (to < -w) to = -w + (to + w) / 4
      tr.style.transform = `translateX(${to}px)`
    }
    const end = () => {
      const was = state
      state = 'idle'
      if (was !== 'side') return
      tr.style.transition = ''
      tr.style.transform = ''
      const w = el.clientWidth, fast = Math.abs(dx) / Math.max(1, Date.now() - t0) > 0.4
      if (dx < 0 && (dx < -w * 0.25 || fast) && modeNow.current === 'bible') toNotes()
      else if (dx > 0 && (dx > w * 0.25 || fast) && modeNow.current === 'notes') setMode('bible')
    }
    el.addEventListener('touchstart', start, { passive: true })
    el.addEventListener('touchmove', move, { passive: false })
    el.addEventListener('touchend', end)
    el.addEventListener('touchcancel', end)
    return () => {
      el.removeEventListener('touchstart', start); el.removeEventListener('touchmove', move)
      el.removeEventListener('touchend', end); el.removeEventListener('touchcancel', end)
    }
  }, [wide])
  // The keyboard belongs to the page: put it away when the Bible slides in.
  useEffect(() => {
    if (!wide && mode === 'bible' && document.activeElement && track.current?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur()
  }, [mode, wide])

  // On a phone the keyboard takes the bottom of the screen: study mode keeps
  // to the part that's left, so the line being typed stays in view.
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const vv = window.visualViewport, el = root.current
    if (!vv || !el) return
    // `top`, not a transform: a moved layer can draw its words soft while they scroll.
    const typingIn = () => { const a = document.activeElement; return !!a && el.contains(a) && (a.tagName === 'TEXTAREA' || a.tagName === 'INPUT') }
    const fit = () => {
      // No keyboard wanted: the whole screen at once, without waiting for the
      // phone to finish putting the keyboard away (the Bible showed cut short).
      if (!typingIn()) { el.style.height = ''; el.style.top = ''; delete el.dataset.under; return }
      // Below the screen, under the see-through keyboard: the colour of what you're typing on.
      if (document.activeElement?.closest('.st-paper')) el.dataset.under = 'paper'; else delete el.dataset.under
      el.style.height = `${Math.round(vv.height)}px`; el.style.top = `${Math.round(vv.offsetTop)}px`
      // The keyboard came up or moved: the line you're on stays above it.
      const a = document.activeElement
      if (a instanceof HTMLTextAreaElement) keepCaretInView(a)
    }
    const later = () => setTimeout(fit, 0)
    fit()
    vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit)
    el.addEventListener('focusin', fit); el.addEventListener('focusout', later)
    return () => {
      vv.removeEventListener('resize', fit); vv.removeEventListener('scroll', fit)
      el.removeEventListener('focusin', fit); el.removeEventListener('focusout', later)
    }
  }, [])

  // On a phone, writing: the two top rows (search, Bible | Notes) slide away
  // once you've written a little or scroll down your page, so the page gets
  // the room. They come back when you scroll up, pull down at the top, or put
  // the keyboard away.
  const head = useRef<HTMLDivElement>(null)
  const [tucked, setTucked] = useState(false)
  const [headH, setHeadH] = useState(0)
  const tuck = tucked && !wide && mode === 'notes' && !listing && !going && !browse
  useEffect(() => { setTucked(false) }, [mode, wide, listing])
  useEffect(() => {
    const el = root.current
    if (!el || wide || mode !== 'notes') return
    let last = 0, run = 0, still = 0, y0: number | undefined
    const set = (on: boolean) => {
      if (on) setHeadH(head.current?.offsetHeight ?? 0)
      setTucked(was => { if (was !== on) { still = Date.now() + 450; run = 0 } return on })
    }
    const paperOf = (e: Event) => (e.target as Element | null)?.closest?.('.st-paper') as HTMLElement | null
    const onScroll = (e: Event) => {
      const p = e.target as HTMLElement
      if (!p.classList?.contains('st-paper')) return
      const y = p.scrollTop, dy = y - last
      last = y
      // The rows coming or going resize the page: that scrolling isn't yours.
      if (Date.now() < still) { run = 0; return }
      if (y <= 0) { set(false); return }
      run = Math.sign(dy) === Math.sign(run) ? run + dy : dy
      if (run > 36 && y > 48) set(true)
      else if (run < -36) set(false)
    }
    const onInput = (e: Event) => {
      const a = e.target as HTMLTextAreaElement
      if (a.tagName === 'TEXTAREA' && paperOf(e) && a.value.trim().length > 30) set(true)
    }
    // A page too short to scroll: pulling it down brings the rows back.
    const start = (e: TouchEvent) => { const p = paperOf(e); y0 = p && p.scrollTop <= 0 && e.touches.length === 1 ? e.touches[0].clientY : undefined }
    const move = (e: TouchEvent) => { if (y0 !== undefined && e.touches[0].clientY - y0 > 40) { y0 = undefined; set(false) } }
    const out = (e: FocusEvent) => { if ((e.target as Element).tagName === 'TEXTAREA') setTimeout(() => { if (!el.querySelector('.st-paper textarea:focus, .st-paper input:focus')) set(false) }, 0) }
    el.addEventListener('scroll', onScroll, { capture: true, passive: true })
    el.addEventListener('input', onInput)
    el.addEventListener('touchstart', start, { passive: true })
    el.addEventListener('touchmove', move, { passive: true })
    el.addEventListener('focusout', out)
    return () => {
      el.removeEventListener('scroll', onScroll, { capture: true })
      el.removeEventListener('input', onInput)
      el.removeEventListener('touchstart', start)
      el.removeEventListener('touchmove', move)
      el.removeEventListener('focusout', out)
    }
  }, [wide, mode])

  // iPhone/iPad: a tap on the clock at the top goes up, as it does in the reader.
  useEffect(() => {
    if (!isIOS) return
    return holdForTapTop(() => {
      const el = root.current
      if (el && !document.querySelector('dialog[open]')) scrollShownToTop(el, '.st-verses, .st-paper, .st-list, .st-books')
    })
  }, [])

  // Escape leaves the list of pages, or the box for a passage.
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      // "/" (or Cmd/Ctrl+K) opens this search box, as it does the reader's.
      const typingNow = (e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable]')
      if ((e.key === '/' && !typingNow) || (e.key === 'k' && (e.metaKey || e.ctrlKey))) {
        e.preventDefault(); if (!found) { setGoText(''); openBrowse() } setGoing(true); return
      }
      if (e.key !== 'Escape') return
      if (going || browse) { setGoing(false); setGoBad(false); setBrowse(false) }
      else if (found) leaveSearch()
      else if (picked.length) setPicked([])
      else if (listing) setListing(false)
    }
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  })

  const [full, setFull] = useState(() => !!document.fullscreenElement)
  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', on)
    return () => document.removeEventListener('fullscreenchange', on)
  }, [])
  const canFull = !!document.fullscreenEnabled && !!document.documentElement.requestFullscreen
  const toggleFull = () => {
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {})
    else document.documentElement.requestFullscreen?.().catch(() => {})
  }

  const dir = info?.rtl ? 'rtl' : 'ltr'
  /** The track is laid out left to right; each side keeps the app's own direction. */
  const uiDir = document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr'

  /** The search box at the top: study mode's own, on every screen. */
  const searchBox = (
    <div class="st-search">
      {going
        ? <form key="go" class="st-go" role="search" onSubmit={e => { e.preventDefault(); go() }}>
            <SearchIcon size={20} />
            <input autoFocus type="search" enterKeyHint="search" class={goBad ? 'bad' : ''} value={goText} placeholder={t('Search')}
              aria-label={t('Search')} onInput={e => { setGoText((e.target as HTMLInputElement).value); setGoBad(false) }}
              onBlur={() => { if (!goText.trim()) setGoing(false) }} />
          </form>
        : <button key="place" class="st-place" onClick={() => { if (!found) { setGoText(''); openBrowse() } setGoing(true) }} aria-label={t('Search')}>
            <SearchIcon size={20} />
            <span class="st-place-t">{found ? found.q : formatRef(place)}</span>
          </button>}
      {going
        ? <button key="cancel" class="st-clear" onMouseDown={e => e.preventDefault()} onClick={cancelGo} aria-label={t('Cancel')}><CloseIcon size={20} /></button>
        : found || browse
        ? <button key="close" class="st-clear" onClick={() => browse ? setBrowse(false) : leaveSearch()} aria-label={t('Close')}><CloseIcon size={20} /></button>
        : <Switch key="switch" version={version} place={place} />}
    </div>
  )
  /** Back to where you were before the last jump; hold for the last 3 places. */
  const historyBtn = (
    <StudyHistory places={previous(trail).filter(p => p.book !== place.book || p.chapter !== place.chapter)} bible={bible}
      onGo={p => {
        if (found) leaveSearch()
        setBrowse(false); setGoing(false); setPicked([])
        if (!wide) setMode('bible')
        setPlace({ book: p.book, chapter: p.chapter }, p.verse, undefined, false)
      }} />
  )
  const undoBtn = (
    <button class="st-round soft" disabled={!canUndo || listing} onMouseDown={e => e.preventDefault()} onClick={undo} aria-label={t('Undo')} title={t('Undo')}><UndoIcon /></button>
  )

  /** Lists and search for the words picked: up top beside Undo, where the
   *  phone's own Cut/Copy/Paste menu can't cover them. */
  const editTools = <>
    <button class="st-round soft" disabled={listing} onMouseDown={e => e.preventDefault()} onClick={() => list('bullet')} aria-label={t('Bulleted list')} title={t('Bulleted list')}><ListIcon /></button>
    <button class="st-round soft" disabled={listing} onMouseDown={e => e.preventDefault()} onClick={() => list('number')} aria-label={t('Numbered list')} title={t('Numbered list')}><ListIcon numbers /></button>
    <button class="st-round soft" disabled={listing || !sel} onMouseDown={e => e.preventDefault()} onClick={searchSelected} aria-label={t('Search the Bible for these words')} title={t('Search the Bible for these words')}><SearchIcon size={22} /></button>
  </>

  const showBooks = browse && !goText.trim()
  /** Typing a passage or a book's name: where it goes shows under the box. */
  const typingAt = going && !!typed && (!!typedRef || choices.length > 1 || bookHits.length > 0)
  /** The first verses of a passage typed, to see it's the right one. */
  const previewOf = (r: Ref): [number, string][] => {
    const ch = bible?.books[r.book]?.[r.chapter - 1]
    if (!ch) return []
    const from = r.verse ?? 1, to = Math.min(r.verseEnd ?? r.verse ?? 3, from + 5, ch.length)
    const out: [number, string][] = []
    for (let v = from; v <= to; v++) if (ch[v - 1]) out.push([v, plain(ch[v - 1])])
    return out
  }
  const biblePane = (
    <section class="st-bible" style={wide ? { flexBasis: `${split * 100}%` } : undefined} dir={wide ? undefined : uiDir} aria-label={t('Bible')} aria-hidden={!wide && mode !== 'bible'} inert={!wide && mode !== 'bible'}>
      {wide && !found && <div class="st-nav">
        <button class="st-chap" onClick={() => browse ? setBrowse(false) : openBrowse()} aria-expanded={browse}>{formatRef(place)}</button>
        {host && !picked.length && !(nowLive && nowLive.b === place.book && nowLive.c === place.chapter && !lit.length) && !(nowLive && nowLive.b === place.book && nowLive.c === place.chapter && nowLive.f === lit[0]) && <button class="st-show" onClick={showHere}>{t('Show this')}</button>}
      </div>}
      {showBooks && lastFound.current && !found && <button class="st-backres" onClick={() => { setFound(lastFound.current); lastFound.current = undefined; setBrowse(false); setGoing(false) }}>
        <SearchIcon size={20} /><span>{t('Back to the results')}</span><small>“{lastFound.current.q}”</small></button>}
      {showBooks && recent.length > 0 && <RecentRow list={recent} onPick={q => { setGoText(q); setGoing(true) }} />}
      {showBooks && bible && <BookPicker bible={bible} place={place} onPick={p => { setPlace(p); setBrowse(false); setGoing(false); setGoText('') }} />}
      {(found || typingAt) && !showBooks && <div class="st-verses st-found" dir={dir} lang={info?.lang}>
        {/* A passage typed: the verse itself, one tap (or Enter) away. */}
        {typingAt && typedRef && bible?.books[typedRef.book]?.[typedRef.chapter - 1] && (
          <button class="st-hit st-goto" onClick={() => goRef(typedRef)}>
            <small class="st-kicker">{t('Go to')} · {version}</small>
            <strong>{formatRef(typedRef)}</strong>
            <span>{previewOf(typedRef).map(([n, x]) => <><sup>{n}</sup>{x} </>)}</span>
          </button>
        )}
        {typingAt && (choices.length > 1 || bookHits.length > 0) && <div class="st-chips">
          {choices.length > 1 && choices.map(r => <button class="sb-chip" onClick={() => goRef(r, formatRef(r))}>{formatRef(r)}</button>)}
          {bookHits.map(id => <button class="sb-chip" onClick={() => goRef({ book: id, chapter: 1 }, '')}>{bookName(id)}</button>)}
        </div>}
        {found && isWord(found.q) && <DefineLine word={found.q} onDefine={() => setDefining(cleanWord(found.q))} />}
        {found && <>
          {found.busy && !found.shown.length && <p class="muted center">{found.busy}</p>}
          {found.error && !(typingAt && (typedRef || bookHits.length)) && <p class="muted center">{found.error}</p>}
          {found.hits && found.hits.length > 0 && <p class="st-count">{found.also
            ? t('Not worded so in {version}. Found in {others}:', { version, others: found.also.join(', ') })
            : <><strong>{(found.hits.length / 4).toLocaleString(locale())}</strong> {tn(found.hits.length / 4, 'verse', 'verses')}</>}</p>}
          {found.shown.map(v => {
            const x = v.texts.find(y => y.matched) ?? v.texts[0]
            return (
              <button class="st-hit" onClick={() => { keepSearch(found.q); setPlace({ book: v.book, chapter: v.chapter }, v.verse); setGoing(false); setGoText(''); leaveSearch() }}>
                <strong>{formatRef(v)}{found.also && x && <span class="sb-vtag">{x.version}</span>}</strong>
                <span><VerseText raw={x?.text ?? ''} ranges={x?.ranges} /></span>
              </button>
            )
          })}
          {found.hits && found.shown.length > 0 && found.shown.length < found.hits.length / 4 &&
            <button class="more" onClick={() => more(found.q, found.hits!, found.shown.length)}>{t('Show more ({n} left)', { n: found.hits.length / 4 - found.shown.length })}</button>}
        </>}
      </div>}
      <div class={'st-verses' + (wide ? '' : ' flow')} ref={versesBox} dir={dir} lang={info?.lang} hidden={!!found || showBooks || typingAt}>
        {!verses ? <p class="muted center">{t('Loading…')}</p> : wide
          // A big screen: one verse a line.
          ? verses.map((v, i) => v && (
              <p key={i} data-v={i + 1} class={verseClass(i + 1)} style={hlOf(i + 1)}>
                <button class="st-vbtn" aria-pressed={picked.includes(i + 1)} onMouseDown={e => { if (typing.current) e.preventDefault() }} onClick={() => pick(i + 1)} {...holdOn(i + 1)}>
                  <span class="vn">{i + 1}</span>{ribbon(i + 1)}{words(i + 1, v)}
                </button>
              </p>))
          // A phone: the chapter flows as in the reader.
          : <p class="st-para">{verses.map((v, i) => v && (
              <span key={i} data-v={i + 1} class={verseClass(i + 1)} style={hlOf(i + 1)} role="button" tabIndex={0} aria-pressed={picked.includes(i + 1)}
                onClick={() => pick(i + 1)} {...holdOn(i + 1)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickNow(i + 1) } }}>
                <span class="vn">{i + 1}</span>{ribbon(i + 1)}{words(i + 1, v)}{' '}
              </span>))}</p>}
      </div>
      {picked.length > 0 && !found && !showBooks && <div class="st-pickbar">
        <button class="primary st-bring" onMouseDown={e => e.preventDefault()} onClick={bring}>
          <span>{listing ? t('Add to a new page') : t('Add to notes')}</span>
          <small>{listing || !page ? pickedRef : `${pickedRef} · ${page.title.trim() || pageName(page, all.some(p => p.id === page.id) ? all : [...all, page], locale())}`}</small></button>
        {host && <button class="st-show" onMouseDown={e => e.preventDefault()} onClick={() => { showHere(); setPicked([]) }}>{t('Show this')}</button>}
        <button class="st-round soft" onClick={() => setPicked([])} aria-label={t('Clear selection')} title={t('Clear selection')}><CloseIcon size={22} /></button>
      </div>}
    </section>
  )

  const handle = wide && (
    <div class="st-handle" role="separator" tabIndex={0} aria-orientation="vertical"
      aria-label={t('Drag to make either side wider')} onPointerDown={drag as never} onKeyDown={nudge as never}><i /></div>
  )

  // The bridge back: a page started from verses opens their quick note
  // (or starts one), in the reader, where quick notes live.
  const from = page?.v?.match(/^(\w+)\.(\d+):([\d,]+)$/)
  const fromAt = from ? { book: from[1], chapter: +from[2], verses: from[3].split(',').map(Number) } : undefined
  const hasNote = !!fromAt && notesCovering(marks, fromAt.book, fromAt.chapter, fromAt.verses[0])
    .some(x => [...x.verses].sort((a, b) => a - b).join() === fromAt.verses.join() && x.n?.trim())
  const toQuickNote = async () => { if (!fromAt) return; await close(); openQuickNote({ ...fromAt, version }) }
  const name = page ? pageName(page, all.some(p => p.id === page.id) ? all : [...all, page], locale()) : ''
  const pagePane = (
    <section class="st-side" ref={side} dir={wide ? undefined : uiDir} aria-label={t('Notes')} aria-hidden={!wide && mode !== 'notes'} inert={!wide && mode !== 'notes'}>
      {listing ? <PageList current={page?.id} onOpen={openPage} onNew={startNew} onMoved={p => { const c = cur.current; if (c && c.id === p.id) { const { g: _g, f: _f, ...rest } = c; cur.current = { ...rest, ...(p.g ? { g: p.g } : {}), ...(p.f ? { f: p.f } : {}), t: Math.max(c.t, p.t) }; setPage(cur.current) } }} />
        : page && <div class="st-paper">
          {page.earlier && <Earlier page={page} onSwap={() => {
            const e = page.earlier!
            change({ title: e.title, text: e.text, earlier: { title: page.title, text: page.text, t: page.t } })
          }} onDrop={() => change({ earlier: undefined })} />}
          {again && again.before.id === page.id && <div class="st-again" role="status">
            <span>{t('Your page from {day}', { day: day(page.c) })}</span>
            <button class="link" onClick={startOver}>{t('Start a new page instead')}</button>
          </div>}
          {added && added.before.id === page.id && <div class="st-again" role="status">
            <span>{t('Added to your page')}</span>
            <button class="link" onClick={undoAdd}>{t('Undo')}</button>
          </div>}
          {fromAt && <button class="link st-quick" onClick={toQuickNote}><NoteIcon size={20} /><span>{hasNote ? t('Open the quick note') : t('Write a quick note')}</span></button>}
          <div class="st-titlerow">
            <input class="st-title" value={page.title} placeholder={name} enterKeyHint="next"
              onInput={e => change({ title: (e.target as HTMLInputElement).value })}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); area.current?.focus() } }} />
            <StarButton on={!!page.f} onClick={() => change({ f: page.f ? undefined : true }, 'none')} />
          </div>
          <p class="st-meta">{page.title ? `${day(page.c)} · ${pageTime(page.c, locale())}` : ' '}</p>
          <div class="st-write">
            <PageMarks text={page.text} cur={cursorAt} onGo={m => { area.current?.blur(); openMention(m) }} />
            <AutoArea ref={area} value={page.text} placeholder={t('Write here. Tap a verse to bring it in.')}
              onInput={v => { typedAt.current = Date.now(); setAgain(undefined); setAdded(undefined); change({ text: v }) }} onCaret={c => { caret.current = c }} onFocus={on => { typing.current = on }} onSel={onSel} />
          </div>
          {mentions.length > 0 && <div class="st-links">
            <p class="st-kicker">{t('Passages in this page')}</p>
            <div class="st-chips">
              {mentions.map(m => {
                const on = preachingHere && samePassage(nowLive, passageOf(m))
                return <button class={'st-chip' + (on ? ' live-now' : '')} aria-current={on || undefined}
                  onClick={() => { if (host) dispatchEvent(new CustomEvent(LIVE_SEND, { detail: passageOf(m) })); openMention(m) }}>{formatRef({ book: m.book, chapter: m.chapter, verse: m.from, verseEnd: m.to })}</button>
              })}
            </div>
            {!host && <div class="st-preach-row">
              <button class="st-preach" onClick={preach}><span class="st-preach-dot" aria-hidden="true" />{t('Preach this page')}</button>
              {/* The same QR code every week, for the countdown slide or the bulletin. */}
              <button class="st-slides" onClick={() => dispatchEvent(new Event(LIVE_SLIDES))}>{t('QR code for your slides')}</button>
            </div>}
          </div>}
        </div>}
    </section>
  )

  return (
    <div class="study" ref={root} role="dialog" aria-modal="true" aria-label={t('Study mode')}>
      <div class={'st-head' + (tuck ? ' tucked' : '')} ref={head} style={tuck ? { marginTop: `-${headH}px` } : undefined} inert={tuck} aria-hidden={tuck}>
      <div class="st-top">
        {/* One job: your pages. Leave the list by opening a page, New page, or the Bible. */}
        <button class="st-round soft" onClick={() => { setListing(true); if (!wide) setMode('notes'); within(flush()).catch(() => {}).then(loadAll) }}
          aria-label={t('Your pages')} title={t('Your pages')}><PagesIcon /></button>
        {wide && <div class="st-edit" role="toolbar" aria-label={t('Notes')}>{undoBtn}{editTools}</div>}
        {searchBox}
        {wide && historyBtn}
        {wide && <span class="st-saved" aria-live="polite">{saved ? <><CheckIcon size={18} /> {t('Saved')}</> : ' '}</span>}
        {canFull && wide && <button class="st-round soft" onClick={toggleFull} aria-label={full ? t('Leave full screen') : t('Full screen')} title={full ? t('Leave full screen') : t('Full screen')}>
          <FullIcon out={full} /></button>}
        <button class="close-btn" onClick={close} aria-label={t('Close')}><CloseIcon size={24} /></button>
      </div>
      {!wide && <div class="st-sub">
        <span class="st-gap" />
        <div class="st-seg" role="tablist">
          {([['bible', t('Bible')], ['notes', t('Notes')]] as [Mode, string][]).map(([m, label]) =>
            <button role="tab" aria-selected={mode === m} class={mode === m ? 'on' : ''} onClick={() => m === 'notes' ? toNotes() : setMode(m)}>{label}</button>)}
        </div>
        {/* On a phone the top bar is full: the history button sits across from Bible | Notes. */}
        {historyBtn}
      </div>}
      </div>
      {!wide && mode === 'notes' && !listing && <div class="st-edit row" role="toolbar" aria-label={t('Notes')}>{undoBtn}{editTools}</div>}
      {wide
        ? <div class="st-body wide" ref={body}>{biblePane}{handle}{pagePane}</div>
        : <div class="st-body one" ref={body}>
            <div class={'st-track' + (mode === 'notes' ? ' at-notes' : '')} ref={track}>{biblePane}{pagePane}</div>
          </div>}
      {choose && <div class="st-choose" role="dialog" aria-modal="true" aria-label={t('Add {ref} to…', { ref: passageTitle(choose.b.start.book, choose.b.start.chapter, choose.b.verses) })}>
        <div class="st-choose-card">
          <div class="st-choose-top">
            <h2>{t('Add {ref} to…', { ref: passageTitle(choose.b.start.book, choose.b.start.chapter, choose.b.verses) })}</h2>
            <button class="close-btn" onClick={() => setChoose(undefined)} aria-label={t('Close')}><CloseIcon size={24} /></button>
          </div>
          <div class="st-choose-list">
            {(choose.any ? [...choose.related, ...all.filter(p => !p.gone && !isEmpty(p) && !choose.related.some(r => r.page.id === p.id)).sort((a, b) => b.t - a.t).map(page => ({ page, near: false }))] : choose.related.slice(0, 3)).map((r, i) =>
              <button class={'st-pick' + (i === 0 ? ' best' : '')} onClick={() => addTo(r.page)}>
                <span class="st-pick-words"><strong>{r.page.title || day(r.page.c)}</strong><span>{day(r.page.c)}</span></span>
                {i === 0 && r.near && <span class="st-pick-tag">{t('Next to it')}</span>}
              </button>)}
          </div>
          <button class="st-new st-pick-new" onClick={addNew}><PlusIcon /> {t('New page')}</button>
          {!choose.any && all.filter(p => !p.gone && !isEmpty(p)).length > Math.min(3, choose.related.length)
            && <button class="link st-pick-more" onClick={() => setChoose({ ...choose, any: true })}>{t('Another page…')}</button>}
        </div>
      </div>}
      {defining && <DefineSheet word={defining} lang={dictLangFor(info?.lang)} version={version} inSearch onClose={() => setDefining(undefined)} />}
    </div>
  )

  function verseClass(v: number) {
    const m = mark(v)
    return 'st-v' + (picked.includes(v) ? ' picked' : lit.includes(v) ? ' lit' : '') + (flash === v ? ' flash' : '')
      + (m?.c ? (m.r?.length && m.v === version ? ' hlp' : ' hl') : '')
  }
  /** The reader's highlight on this verse, in the same colour and style. */
  function mark(v: number) { return marks[markKey(place.book, place.chapter, v)] }
  /** The reader's ribbon after the number of a bookmarked verse. */
  function ribbon(v: number) { return mark(v)?.b ? <BookmarkIcon class="bm-mark" /> : null }
  function hlOf(v: number) { const c = mark(v)?.c; return c ? hlVars(c) : undefined }
  function words(v: number, raw: string) {
    const m = mark(v)
    return <span class="vt"><VerseText raw={raw} ranges={m?.c && m.r?.length && m.v === version ? m.r : undefined} markClass="hl-part" /></span>
  }
}

/** The Bible you read, beside the place in the search box. A tap goes to the
 *  one you read before (and back again); press and hold, or right-click, for
 *  your Bibles and the full list. Your pick becomes your Bible, as anywhere. */
function Switch({ version, place }: { version: string; place: Place }) {
  const { settings, update, byId } = useApp()
  const route = useRoute()
  const [open, setOpen] = useState(false)
  const [all, setAllOpen] = useState(false)
  const hold = useRef<{ timer: number; fired: boolean }>()
  const box = useRef<HTMLDivElement>(null)
  const before = recentVersions().find(id => id !== version && byId.has(id))
  const yours = [...new Set([version, ...recentVersions(), ...settings.myVersions])].filter(id => byId.has(id)).slice(0, 5)
  const choose = (v: string) => {
    setOpen(false)
    if (v === version) return
    rememberVersion(version); rememberVersion(v)
    update({ version: v, parallel: settings.parallel.filter(id => id !== v) })
    // The reader behind follows, so closing study mode shows the same Bible.
    if (route.path[0] === 'read') goTo(readPath(v, place.book, place.chapter), true)
  }
  useEffect(() => {
    if (!open) return
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    addEventListener('pointerdown', away)
    return () => removeEventListener('pointerdown', away)
  }, [open])
  return (
    <div class="st-switch" ref={box}>
      <button type="button" class={'st-ver' + (open ? ' on' : '')} aria-expanded={open}
        aria-label={before ? t('Switch to {version}. Hold for your Bibles', { version: before }) : t('Bible versions')}
        title={before ? t('Switch to {version} · hold for more', { version: before }) : t('Bible versions')}
        onPointerDown={() => { hold.current = { fired: false, timer: window.setTimeout(() => { hold.current!.fired = true; setOpen(true) }, 450) } }}
        onPointerUp={() => clearTimeout(hold.current?.timer)} onPointerLeave={() => clearTimeout(hold.current?.timer)}
        onContextMenu={e => { e.preventDefault(); clearTimeout(hold.current?.timer); setOpen(true) }}
        onClick={() => { const held = hold.current?.fired; hold.current = undefined; if (held) return; if (before && !open) choose(before); else setOpen(o => !o) }}>
        {version}
      </button>
      {open && <div class="st-peek" role="menu">
        {yours.map(id => <button role="menuitemradio" aria-checked={id === version} class={id === version ? 'on' : ''} onClick={() => choose(id)}>
          <strong>{id}</strong><span>{byId.get(id)?.name}</span></button>)}
        <button role="menuitem" class="st-all" onClick={() => { setOpen(false); setAllOpen(true) }}>{t('All {n} versions, by language', { n: byId.size })}</button>
      </div>}
      {all && <VersionPicker title={t('Bible versions')} selected={[version]} startAll onClose={() => setAllOpen(false)}
        onChange={ids => { if (ids[0]) choose(ids[0]); setAllOpen(false) }} />}
    </div>
  )
}

const placeName = (p: Visit) => formatRef({ book: p.book, chapter: p.chapter, verse: p.verse > 1 ? p.verse : undefined })

/** Study mode's history button, the same as the reader's: one tap goes back
 *  to the place before the last jump (a second tap comes back again), a hold
 *  or right-click shows the last 3 places with a line of each. */
function StudyHistory({ places, bible, onGo }: { places: Visit[]; bible?: Bible; onGo: (p: Visit) => void }) {
  const [peek, setPeek] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const hold = useRef<{ timer: number; fired: boolean }>()
  const first = places[0]
  const line = (p: Visit) => { const raw = bible?.books[p.book]?.[p.chapter - 1]?.[p.verse - 1]; return raw ? plain(raw) : '' }
  const goTo = (p: Visit) => { setPeek(false); onGo(p) }
  useEffect(() => {
    if (!peek) return
    const away = (e: Event) => {
      if (box.current?.contains(e.target as Node)) return
      setPeek(false)
      const stop = (c: Event) => { c.stopPropagation(); c.preventDefault() }
      addEventListener('click', stop, { capture: true, once: true })
      setTimeout(() => removeEventListener('click', stop, { capture: true }), 600)
    }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setPeek(false) } }
    const timer = setTimeout(() => setPeek(false), 8000)
    addEventListener('pointerdown', away); addEventListener('keydown', esc, true)
    return () => { clearTimeout(timer); removeEventListener('pointerdown', away); removeEventListener('keydown', esc, true) }
  }, [peek])
  return (
    <div class="history st-history" ref={box}>
      <button class={'st-round soft' + (peek ? ' on' : '') + (first ? '' : ' idle')} aria-expanded={peek}
        aria-label={first ? t('Back to {place}. Hold for recent places', { place: placeName(first) }) : t('Reading history')}
        title={first ? t('Back to {place} · hold for more', { place: placeName(first) }) : t('Reading history')}
        onPointerDown={() => { hold.current = { fired: false, timer: window.setTimeout(() => { hold.current!.fired = true; setPeek(true) }, 450) } }}
        onPointerUp={() => clearTimeout(hold.current?.timer)} onPointerLeave={() => clearTimeout(hold.current?.timer)} onPointerCancel={() => clearTimeout(hold.current?.timer)}
        onContextMenu={e => { e.preventDefault(); clearTimeout(hold.current?.timer); setPeek(true) }}
        onClick={() => { const held = hold.current?.fired; hold.current = undefined; if (held) return; if (first && !peek) goTo(first); else setPeek(p => !p) }}>
        <HistoryIcon size={24} />
      </button>
      {peek && <div class="peek" role="dialog" aria-label={t('Go back')}>
        {!first ? <p class="peek-empty">{t('When you jump to another passage, the place you left shows here so you can come back with one tap.')}</p> : <>
          <button class="peek-main" onClick={() => goTo(first)}>
            <span class="peek-kicker">{t('Back to')}</span>
            <strong>{placeName(first)}</strong>
            {line(first) && <span class="peek-line">{line(first)}</span>}
          </button>
          {places.slice(1, 3).map(p => (
            <button class="peek-row" onClick={() => goTo(p)}>
              <strong>{placeName(p)}</strong>{line(p) && <span class="peek-line one">{line(p)}</span>}
            </button>
          ))}
        </>}
      </div>}
    </div>
  )
}

/** A box that grows with what's written in it, and reports where the cursor is. */
/** Put `text` in place of from..to the way typing would, so Undo still works. */
function replaceRange(a: HTMLTextAreaElement, from: number, to: number, text: string) {
  a.focus({ preventScroll: true })
  a.setSelectionRange(from, to)
  let done = false
  try { done = document.execCommand('insertText', false, text) } catch { /* not there */ }
  if (!done) { a.setRangeText(text, from, to, 'end'); a.dispatchEvent(new Event('input', { bubbles: true })) }
}

/** A box that grows with what's written in it, and reports where the cursor
 *  is and what's selected. Enter at the end of a list line starts the next one. */
/** How far down the textarea the cursor's line starts, wrapped lines
 *  counted: a hidden copy of the text, cut at the cursor, is measured. */
function caretTop(a: HTMLTextAreaElement, at: number): { top: number; line: number } {
  const cs = getComputedStyle(a)
  const m = document.createElement('div')
  for (const k of ['font', 'letterSpacing', 'wordSpacing', 'textIndent', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderLeftWidth', 'borderRightWidth', 'boxSizing', 'direction', 'tabSize'] as const)
    (m.style as unknown as Record<string, string>)[k] = (cs as unknown as Record<string, string>)[k]
  Object.assign(m.style, { position: 'absolute', visibility: 'hidden', top: '0', left: '-9999px', width: `${a.clientWidth}px`, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', wordBreak: cs.wordBreak, lineHeight: cs.lineHeight })
  m.textContent = a.value.slice(0, at)
  const mark = document.createElement('span')
  mark.textContent = '\u200b'
  m.appendChild(mark)
  document.body.appendChild(m)
  const top = mark.offsetTop, line = mark.offsetHeight || parseFloat(cs.lineHeight) || 30
  m.remove()
  return { top, line }
}

/** Keep the line being written in sight above the keyboard: scrolls only
 *  when the cursor has gone out of view (or to the middle, when `center`). */
function keepCaretInView(a: HTMLTextAreaElement, at = a.selectionEnd, center = false) {
  const paper = a.closest('.st-paper') as HTMLElement | null
  if (!paper) return
  const { top, line } = caretTop(a, at)
  const y = a.getBoundingClientRect().top - paper.getBoundingClientRect().top + paper.scrollTop + top
  const room = paper.clientHeight, pad = line * 1.5
  if (center) { paper.scrollTop = Math.max(0, y - room / 2); return }
  if (y + line + pad > paper.scrollTop + room) paper.scrollTop = y + line + pad - room
  else if (y - pad < paper.scrollTop) paper.scrollTop = Math.max(0, y - pad)
}

/** A save that takes longer than a moment is left to finish on its own. */
const within = <T,>(p: Promise<T>, ms = 1200) => Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new Error('slow')), ms))])

const AutoArea = forwardRef<HTMLTextAreaElement, {
  value: string; placeholder: string; onInput: (v: string) => void; onCaret: (c: number) => void; onFocus: (on: boolean) => void
  onSel: (start: number, end: number, focused: boolean) => void
}>(
  ({ value, placeholder, onInput, onCaret, onFocus, onSel }, ref) => {
    const own = useRef<HTMLTextAreaElement | null>(null)
    // Measuring shrinks the box for a moment; the page keeps its place meanwhile.
    const grow = () => {
      const a = own.current
      if (!a) return
      const paper = a.closest('.st-paper') as HTMLElement | null, y = paper?.scrollTop ?? 0
      a.style.height = 'auto'; a.style.height = `${a.scrollHeight + 4}px`
      if (paper) paper.scrollTop = y
    }
    useEffect(grow, [value])
    useEffect(() => { addEventListener('resize', grow); return () => removeEventListener('resize', grow) }, [])
    const where = () => { const a = own.current; if (a) { onCaret(a.selectionEnd); onSel(a.selectionStart, a.selectionEnd, document.activeElement === a) } }
    useEffect(() => {
      const a = own.current
      if (!a) return
      // Phones move the selection with handles, which only this hears.
      const moved = () => { if (document.activeElement === a) where() }
      const enter = (e: InputEvent) => {
        if (e.inputType !== 'insertLineBreak' && e.inputType !== 'insertParagraph') return
        if (a.selectionStart !== a.selectionEnd) return
        const at = a.selectionStart, from = a.value.lastIndexOf('\n', at - 1) + 1
        const end = a.value.indexOf('\n', at)
        if (at !== (end < 0 ? a.value.length : end)) return
        const next = nextMark(a.value.slice(from, at))
        if (!next) return
        e.preventDefault()
        if ('end' in next) replaceRange(a, from, at, '')
        else replaceRange(a, at, at, '\n' + next.mark)
      }
      document.addEventListener('selectionchange', moved)
      a.addEventListener('beforeinput', enter as EventListener)
      return () => { document.removeEventListener('selectionchange', moved); a.removeEventListener('beforeinput', enter as EventListener) }
    }, [])
    return <textarea class="st-text" dir="auto" value={value} placeholder={placeholder} spellcheck
      ref={el => { own.current = el; if (typeof ref === 'function') ref(el); else if (ref) ref.current = el }}
      onInput={e => { const a = e.target as HTMLTextAreaElement; onInput(a.value); where(); requestAnimationFrame(() => { grow(); keepCaretInView(a) }) }} onKeyUp={where} onClick={where} onSelect={where}
      onFocus={() => { onFocus(true); where() }} onBlur={() => { where(); onFocus(false) }} />
  })

/** A quote brought in from the Bible: a whole line “…” (Romans 8:28). */
const QUOTE_LINE = /^\s*[“«„「”].*\)\s*$/

/** Drawn behind the page's words, never over them: references underlined,
 *  quoted verses with a bar beside them. The page itself stays plain text,
 *  so nothing about how it's saved or synced changes. When the cursor sits
 *  on a reference, a "Go to" button under it opens the passage. */
function PageMarks({ text, cur, onGo }: { text: string; cur: number; onGo: (m: Mention) => void }) {
  const marks = useMemo(() => findMentionsAt(text), [text])
  const lines: preact.JSX.Element[] = []
  let at = 0, k = 0
  for (const line of text.split('\n')) {
    const start = at, end = at + line.length
    const parts: (string | preact.JSX.Element)[] = []
    let i = start
    for (; k < marks.length && marks[k].start < end; k++) {
      const m = marks[k]
      if (m.start > i) parts.push(text.slice(i, m.start))
      const here = cur >= m.start && cur <= m.end
      parts.push(<span class="st-ref">{text.slice(m.start, m.end)}{here && <GoButton m={m} onGo={onGo} />}</span>)
      i = m.end
    }
    if (i < end) parts.push(text.slice(i, end))
    lines.push(<div class={QUOTE_LINE.test(line) ? 'st-q' : undefined}>{parts.length ? parts : '\u200b'}</div>)
    at = end + 1
  }
  return <div class="st-marks" dir="auto" aria-hidden="true">{lines}</div>
}

function GoButton({ m, onGo }: { m: MentionAt; onGo: (m: Mention) => void }) {
  return <button type="button" class="st-jump" tabIndex={-1}
    // Keeps the cursor in the page until the tap is done.
    onPointerDown={e => e.preventDefault()} onMouseDown={e => e.preventDefault()}
    onClick={() => onGo(m)}>{t('Go to {ref}', { ref: formatRef({ book: m.book, chapter: m.chapter, verse: m.from, ...(m.to && m.to !== m.from ? { verseEnd: m.to } : {}) }) })}</button>
}

/** The other version of a page changed on two devices at once. */
function Earlier({ page, onSwap, onDrop }: { page: StudyPage; onSwap: () => void; onDrop: () => void }) {
  const [open, setOpen] = useState(false)
  const [asking, setAsking] = useState(false)
  const e = page.earlier!
  return (
    <div class="st-earlier">
      <p>{t('This page was changed on two devices at once. The other version is kept here.')}</p>
      {!open ? <button onClick={() => setOpen(true)}>{t('Show the other version')}</button> : <>
        <div class="st-other" dir="auto">{e.title && <strong>{e.title}{'\n'}</strong>}{e.text}</div>
        {asking ? <div class="confirm-card danger" role="alertdialog">
          <p class="confirm-title"><strong>{t('Remove the other version?')}</strong></p>
          <p>{t('It can’t be brought back.')}</p>
          <div class="st-two">
            <button class="st-del" onClick={onDrop}>{t('Remove')}</button>
            <button class="primary" onClick={() => setAsking(false)}>{t('Keep')}</button>
          </div>
        </div> : <div class="st-row">
          <button class="primary" onClick={() => { onSwap(); setOpen(false) }}>{t('Use this version')}</button>
          <button onClick={() => setOpen(false)}>{t('Show less')}</button>
          <button class="st-quiet-del" onClick={() => setAsking(true)}>{t('Remove')}</button>
        </div>}
      </>}
    </div>
  )
}

/** Your study pages: a new one, a find box, and the list, newest first. */
/** Books, then a book's chapters: the reader's own picker, kept in study mode. */
function BookPicker({ bible, place, onPick }: { bible: Bible; place: Place; onPick: (p: Place) => void }) {
  const [book, setBook] = useState(place.book)
  const groups = ([[t('Old Testament'), 0, 39], [t('New Testament'), 39, 66], [t('Deuterocanon'), 66, Infinity]] as const)
    .map(([label, from, to]) => ({ label, list: BOOKS.filter((b, i) => i >= from && i < to && bible.books[b.id]?.length) }))
    .filter(g => g.list.length > 0)
  const [tab, setTab] = useState(() => Math.max(0, groups.findIndex(g => g.list.some(b => b.id === place.book))))
  const shown = groups[Math.min(tab, groups.length - 1)]
  const here = useRef<HTMLDivElement>(null)
  useEffect(() => { here.current?.scrollIntoView({ block: 'nearest' }) }, [book])
  if (!shown) return null
  const count = (id: string) => bible.books[id]?.length ?? 0
  return (
    <div class="st-books">
      {groups.length > 1 && <div class="sb-tabs" role="tablist">
        {groups.map((g, i) => <button type="button" role="tab" aria-selected={g === shown} class={'sb-tab' + (g === shown ? ' on' : '')} onClick={() => setTab(i)}>{g.label}</button>)}
      </div>}
      <div class="sb-bookgrid" role={groups.length > 1 ? 'tabpanel' : undefined} aria-label={shown.label}>
        {shown.list.map(b => (
          <>
            <button class={'sb-book' + (b.id === book ? ' on' : '')} title={bookName(b.id)} aria-expanded={count(b.id) > 1 ? b.id === book : undefined}
              onClick={() => count(b.id) === 1 ? onPick({ book: b.id, chapter: 1 }) : setBook(b.id === book ? '' : b.id)}>{bookAbbr(b.id)}</button>
            {b.id === book && count(b.id) > 1 && (
              <div class="sb-chs" role="group" aria-label={bookName(b.id)} ref={here}>
                <div class="sb-kicker">{bookName(b.id)}</div>
                <div class="sb-chgrid">
                  {Array.from({ length: count(b.id) }, (_, i) => (
                    <button class={'sb-ch' + (place.book === b.id && i + 1 === place.chapter ? ' on' : '')}
                      onClick={() => onPick({ book: b.id, chapter: i + 1 })}>{i + 1}</button>
                  ))}
                </div>
              </div>
            )}
          </>
        ))}
      </div>
    </div>
  )
}

function PageList({ current, onOpen, onNew, onMoved }: { current?: string; onOpen: (p: StudyPage) => void; onNew: () => void; onMoved: (p: StudyPage) => void }) {
  const [pages, setPages] = useState<StudyPage[]>()
  // Folders you made: kept even with no pages in them yet.
  const [made, setMade] = useState<StudyPage[]>([])
  const [find, setFind] = useState('')
  // Deleting asks twice: "Delete this page?", then "Are you sure?".
  const [asking, setAsking] = useState<string>()
  const [sure, setSure] = useState(false)
  const load = () => {
    studyPages.list().then(setPages).catch(() => setPages([]))
    studyPages.folders().then(setMade).catch(() => setMade([]))
  }
  useEffect(() => { load(); addEventListener(STUDY_EVENT, load); return () => removeEventListener(STUDY_EVENT, load) }, [])
  const all = recent(pages ?? [])
  const finding = !!find.trim()
  const shown = all.filter(p => !finding || matches(p, find))
  // Newest on top. Your favorites first, then your folders, then the rest.
  const favs = shown.filter(p => p.f)
  const boxes = folders(all, made)
  const loose = all.filter(p => !p.f && !folderOf(p))
  // One card open at a time: moving a page, naming a folder, making one.
  const [moving, setMoving] = useState<string>()
  const [naming, setNaming] = useState<string>()
  const [making, setMaking] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const [name, setName] = useState('')
  // The folders you opened, to see their pages.
  const [open, setOpen] = useState<string[]>([])
  const shut = () => { setMoving(undefined); setNaming(undefined); setMaking(false); setPicked([]); setName(''); setAsking(undefined); setSure(false) }
  const put = async (list: StudyPage[], to: string, from?: string) => {
    shut()
    // Renaming or removing a folder you made: its mark follows.
    if (from) for (const m of await studyPages.folders().catch(() => [] as StudyPage[])) {
      if (folderOf(m) !== from) continue
      if (to.trim()) await studyPages.put(inGroup(m, to), true); else await studyPages.remove(m.id)
    }
    for (const p of list) {
      // As the device holds it now: nothing deleted meanwhile comes back.
      const kept = await studyPages.get(p.id).catch(() => undefined)
      if (!kept || kept.gone || folderOf(kept) === to.trim()) continue
      const next = inGroup(kept, to)
      await studyPages.put(next, true)
      onMoved(next)
    }
    if (to.trim()) setOpen(o => o.includes(to.trim()) ? o : [...o, to.trim()])
    load()
    syncStudy()
  }
  // A star keeps a page among your favorites, at the top of the list.
  const star = async (p: StudyPage) => {
    const kept = await studyPages.get(p.id).catch(() => undefined)
    if (!kept || kept.gone) return load()
    const next = starred(kept, !kept.f)
    await studyPages.put(next, true)
    onMoved(next)
    load()
    syncStudy()
  }
  const held = useRef<{ timer?: number; x: number; y: number; fired?: boolean }>({ x: 0, y: 0 })
  const moveIt = (p: StudyPage) => { shut(); setMoving(p.id) }
  const hold = (p: StudyPage) => ({
    onPointerDown: (e: PointerEvent) => {
      clearTimeout(held.current.timer)
      held.current = { x: e.clientX, y: e.clientY, timer: window.setTimeout(() => { held.current.fired = true; moveIt(p) }, 500) }
    },
    onPointerMove: (e: PointerEvent) => { if (Math.hypot(e.clientX - held.current.x, e.clientY - held.current.y) > 10) clearTimeout(held.current.timer) },
    onPointerUp: () => clearTimeout(held.current.timer),
    onPointerCancel: () => clearTimeout(held.current.timer),
    onContextMenu: (e: Event) => { e.preventDefault(); clearTimeout(held.current.timer); moveIt(p) },
    onClick: () => { if (held.current.fired) { held.current.fired = false; return } onOpen(p) },
  })
  // Pages started from verses of one chapter can be joined into one.
  const joins = finding ? [] : joinable(pages ?? [])
  const [joining, setJoining] = useState<string>()
  const join = async (g: { pages: StudyPage[] }) => {
    setJoining(undefined)
    // As the device holds them now: nothing deleted meanwhile comes back.
    const now = (await Promise.all(g.pages.map(p => studyPages.get(p.id).catch(() => undefined)))).filter((p): p is StudyPage => !!p && !p.gone)
    if (now.length < 2) return load()
    const one = joinPages(now)
    await studyPages.put(one, true)
    for (const p of now) if (p.id !== one.id) await studyPages.remove(p.id)
    syncStudy()
    if (now.some(p => p.id === current)) onOpen(one); else load()
  }
  const nameBox = (focus = true) => <input class="st-find" value={name} placeholder={t('Folder name')} aria-label={t('Folder name')} maxLength={80} enterKeyHint="done"
    ref={el => { if (focus && el && !el.dataset.on) { el.dataset.on = '1'; el.focus() } }}
    onInput={e => setName((e.target as HTMLInputElement).value)} />
  const card = (p: StudyPage) => moving === p.id
    ? <div class="confirm-card st-move" role="dialog" aria-label={t('Move to…')}>
        <p class="confirm-title"><strong>{p.title || day(p.c)}</strong></p>
        <p class="muted">{t('Move to…')}</p>
        {(boxes.some(b => b.name !== folderOf(p)) || folderOf(p)) && <div class="st-chips">
          {boxes.filter(b => b.name !== folderOf(p)).map(b => <button class="st-chip" onClick={() => put([p], b.name)}><FolderIcon size={20} /> {b.name}</button>)}
          {folderOf(p) && <button class="st-chip" onClick={() => put([p], '')}>{t('No folder')}</button>}
        </div>}
        <p class="muted">{t('Or a new folder:')}</p>
        {nameBox(false)}
        <div class="st-two">
          <button onClick={shut}>{t('Cancel')}</button>
          <button class="primary" disabled={!name.trim()} onClick={() => put([p], name)}>{t('Save')}</button>
        </div>
      </div>
    : asking === p.id
    ? <div class="confirm-card danger" role="alertdialog">
        <p class="confirm-title"><strong>{sure ? t('Are you sure?') : t('Delete this page?')}</strong></p>
        <p>{sure ? t('It can’t be brought back.') : <strong>{p.title || day(p.c)}</strong>}</p>
        <div class="st-two">
          {sure
            ? <button class="st-del" onClick={() => { setAsking(undefined); setSure(false); studyPages.remove(p.id).then(() => { syncStudy(); if (p.id === current) onNew() }) }}>{t('Delete for good')}</button>
            : <button class="st-del" onClick={() => setSure(true)}>{t('Delete')}</button>}
          <button class="primary" onClick={() => { setAsking(undefined); setSure(false) }}>{t('Keep')}</button>
        </div>
      </div>
    : <div class={'st-card' + (p.id === current ? ' here' : '')}>
        <button class="st-open" {...hold(p)}>
          <strong>{p.title || day(p.c)}</strong>
          <span class="st-when">{p.title ? day(p.c) : new Date(p.t).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' })}</span>
          {p.text.trim() && <span class="st-first" dir="auto">{p.text.trim().split('\n')[0].slice(0, 140)}</span>}
        </button>
        <StarButton on={!!p.f} onClick={() => star(p)} />
        <button class="st-round" onClick={() => { shut(); setAsking(p.id) }} aria-label={t('Delete this page?')}><TrashIcon size={22} /></button>
      </div>
  // A new folder: its name, and the pages to put in it, if any. A folder
  // you make is kept even with no pages in it.
  const makeFolder = async () => {
    const n = name.trim().slice(0, 80), chosen = all.filter(p => picked.includes(p.id))
    if (!n) return
    if (!boxes.some(b => b.name === n)) await studyPages.put(folderMark(n), true)
    setOpen(o => o.includes(n) ? o : [...o, n])
    await put(chosen, n)
  }
  const maker = making && <div class="confirm-card st-move" role="dialog" aria-label={t('New folder')}>
    <p class="confirm-title"><strong>{t('New folder')}</strong></p>
    {nameBox()}
    {all.length > 0 && <p class="muted">{t('Pick the pages to put in it.')}</p>}
    {all.length > 0 && <div class="st-picks">
      {all.map(p => {
        const on = picked.includes(p.id)
        return <button class={'st-pick' + (on ? ' on' : '')} role="checkbox" aria-checked={on} onClick={() => setPicked(l => on ? l.filter(x => x !== p.id) : [...l, p.id])}>
          <span class="st-box" aria-hidden="true">{on && <CheckIcon size={18} />}</span>
          <span class="st-pick-name"><strong>{p.title || day(p.c)}</strong>{folderOf(p) && <span class="muted"> · {folderOf(p)}</span>}</span>
        </button>
      })}
    </div>}
    <div class="st-two">
      <button onClick={shut}>{t('Cancel')}</button>
      <button class="primary" disabled={!name.trim()} onClick={makeFolder}>{t('Save')}</button>
    </div>
  </div>
  const folder = (b: { name: string; pages: StudyPage[] }) => {
    const isOpen = open.includes(b.name)
    return <div class={'st-folder' + (isOpen ? ' open' : '')}>
      {naming === b.name
        ? <div class="confirm-card st-move" role="dialog" aria-label={t('Rename')}>
            {nameBox()}
            <div class="st-two">
              <button onClick={shut}>{t('Cancel')}</button>
              <button class="primary" disabled={!name.trim() || name.trim() === b.name} onClick={() => put(b.pages, name, b.name)}>{t('Save')}</button>
            </div>
            <button class="link st-unfold" onClick={() => put(b.pages, '', b.name)}>{t('Remove the folder (the pages stay)')}</button>
          </div>
        : <div class="st-frow">
            <button class="st-fopen" aria-expanded={isOpen} onClick={() => setOpen(o => isOpen ? o.filter(x => x !== b.name) : [...o, b.name])}>
              <FolderIcon open={isOpen} solid size={30} />
              <strong>{b.name}</strong>
              {b.pages.length > 0 && <span class="st-count">{b.pages.length}</span>}
              <ChevronIcon down={isOpen} />
            </button>
            <button class="st-round" onClick={() => { shut(); setName(b.name); setNaming(b.name) }} aria-label={`${t('Rename')}: ${b.name}`}><EditIcon size={20} /></button>
          </div>}
      {isOpen && <div class="st-inside">{b.pages.length ? b.pages.map(card) : <p class="st-empty muted">{t('Hold a page to move it to a folder.')}</p>}</div>}
    </div>
  }
  return (
    <div class="st-list">
      <div class="st-list-top">
        <button class="st-new primary" onClick={onNew}><PlusIcon /> {t('New page')}</button>
        <button class="st-newfolder" onClick={() => { const was = making; shut(); setMaking(!was) }} aria-expanded={making}><FolderIcon plus /> {t('New folder')}</button>
      </div>
      {maker}
      {all.length > 1 && <input class="st-find" type="search" value={find} placeholder={t('Find in your pages')} aria-label={t('Find in your pages')}
        onInput={e => setFind((e.target as HTMLInputElement).value)} />}
      {pages && !shown.length && !(boxes.length && !finding) && <p class="muted center">{finding ? t('Nothing found.') : t('No pages yet.')}</p>}
      {finding ? shown.map(card) : <>
        {favs.length > 0 && <>
          <h3 class="st-group st-favs"><span><StarIcon on /> {t('Favorites')}</span></h3>
          {favs.map(card)}
        </>}
        {boxes.length > 0 && <>
          <h3 class="st-group">{t('Folders')}</h3>
          {boxes.map(folder)}
        </>}
        {(favs.length > 0 || boxes.length > 0) && loose.length > 0 && <h3 class="st-group st-pages-h">{t('Pages')}</h3>}
        {joins.filter(j => j.pages.some(p => loose.includes(p))).map(j => {
          const id = `${j.book}.${j.chapter}`, ref = formatRef({ book: j.book, chapter: j.chapter })
          return joining === id
            ? <div class="confirm-card" role="alertdialog">
                <p class="confirm-title"><strong>{t('Join these pages into one?')}</strong></p>
                <p>{j.pages.map(p => p.title || day(p.c)).join(' · ')}</p>
                <div class="st-two">
                  <button onClick={() => setJoining(undefined)}>{t('Not now')}</button>
                  <button class="primary" onClick={() => join(j)}>{t('Join them')}</button>
                </div>
              </div>
            : <button class="st-join" onClick={() => setJoining(id)}><JoinIcon /> <span>{t('Join the pages on {ref}', { ref })}</span></button>
        })}
        {loose.map(card)}
      </>}
      {all.length > 1 && !finding && <p class="st-hint muted center">{t('Hold a page to move it to a folder.')}</p>}
    </div>
  )
}

/** A folder, open or shut, or with a plus to make one. */
const FolderIcon = ({ open, plus, solid, size = 24 }: { open?: boolean; plus?: boolean; solid?: boolean; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill={solid ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    {open
      ? <path d="M3 18V6.5A1.5 1.5 0 0 1 4.5 5h4l2 2.2h7A1.5 1.5 0 0 1 19 8.7V10M3 18l2.6-7.2A1.5 1.5 0 0 1 7 9.8h13.4a1 1 0 0 1 .95 1.3L19 18z" />
      : <path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4l2 2.2h9A1.5 1.5 0 0 1 21 8.7v8.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" />}
    {plus && <path d="M12 10.5v5.5M9.25 13.25h5.5" />}
  </svg>
)
const ChevronIcon = ({ down }: { down?: boolean }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" class="st-chev"><path d={down ? 'M6 9l6 6 6-6' : 'M9 6l6 6-6 6'} fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
)

/** A star: filled when the page is among your favorites. */
const StarIcon = ({ on, size = 26 }: { on?: boolean; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true"><path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" fill={on ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" /></svg>
)
const StarButton = ({ on, onClick }: { on: boolean; onClick: () => void }) => (
  <button class={'st-round st-star' + (on ? ' fav' : '')} aria-pressed={on} onClick={onClick}
    aria-label={on ? t('Remove from favorites') : t('Add to favorites')} title={on ? t('Remove from favorites') : t('Add to favorites')}><StarIcon on={on} /></button>
)

/** Two pages coming together into one. */
const JoinIcon = () => (
  <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M4 5h5a3 3 0 0 1 3 3v4M20 5h-5a3 3 0 0 0-3 3M12 12v7M8.5 15.5L12 19l3.5-3.5" /></svg>
)

/** A curved arrow going back. */
const UndoIcon = () => (
  <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
    <path d="M9 5L4.5 9.5 9 14M5 9.5h9.5a5 5 0 0 1 0 10H11" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
)

/** Lines with dots, or with numbers, in front. */
const ListIcon = ({ numbers }: { numbers?: boolean }) => (
  <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
    <path d="M10 6h10M10 12h10M10 18h10" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
    {numbers
      ? <path d="M4 4.5l1.5-.8V8M3.6 11.2c.4-.6 1-.9 1.6-.7.7.2.9 1 .4 1.6L3.6 14.4h2.6M3.7 16.6h2.1l-1.1 1.3c.8 0 1.4.4 1.4 1.1s-.6 1.2-1.4 1.2c-.5 0-.9-.2-1.2-.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
      : <><circle cx="5" cy="6" r="1.7" fill="currentColor" /><circle cx="5" cy="12" r="1.7" fill="currentColor" /><circle cx="5" cy="18" r="1.7" fill="currentColor" /></>}
  </svg>
)

/** Your pages: a stack of little pages, each with its line of words. */
const PagesIcon = () => (
  <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <rect x="3" y="4" width="5" height="5" rx="1.2" /><path d="M11.5 6.5H21" />
    <rect x="3" y="15" width="5" height="5" rx="1.2" /><path d="M11.5 17.5H21" />
  </svg>
)

const PlusIcon = () => (
  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" /></svg>
)
/** Four corners: out to fill the screen, or in to leave it. */
const FullIcon = ({ out }: { out?: boolean }) => (
  <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
    <path d={out ? 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5' : 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'} fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
)
