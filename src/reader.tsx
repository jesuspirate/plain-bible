import { ComponentChildren } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { noteError } from './lib/errors'
import { BOOKS, BOOK_INDEX, bookName } from './lib/books'
import { Bible } from './lib/data'
import { formatRef, verseRanges } from './lib/refs'
import { loadPlace, savePlace, savePlaceHere, withoutVerse } from './lib/place'
import { afterUsing, colorsByUse, FoundNote, hlVars, Marks, lastColor, markKey, newNoteId, notesCovering, notesOf, setNote, tidy } from './lib/marks'
import { touch as touchTrail } from './lib/history'
import { chapterNotes, LinkedNote, linkNotes, NoteLinks, related } from './lib/notelinks'
import { plain } from './lib/text'
import { canShare, copyText, holdTap, share, shareLink } from './lib/native'
import { go, parseHash, prayHere, MARK_HERE, setPrayHere, canShareInCircles as inCircles, openPrayer, backToCircle, openSearch, SEARCH_CLEARED, PICK_EVENT, pickVerses, READ_HERE_EVENT, VERSE_BAR_EVENT, prayOver, versePick, readPath, Route, sharedPath, shareWithCircle, useApp, versesPicked, versesUnpicked, prayingOver, PRAYING_EVENT, openStudy, QUICK_NOTE_EVENT, takeQuickNote } from './state'
import { TURN_EVENT, watchReading } from './lib/streaks'
import { toggleVerse, verseLabel } from './lib/prayerVerses'
import { LexiconSheet, Sheet, VerseText } from './ui'
import { mouseNow } from './lib/mouse'
import { DefinePill, DefineSheet, dictLangFor, useClickedWord, useSelectedWord } from './define'
import { toStandard } from './lib/versification'
import { useRecording } from './lib/recordMode'
import { BookmarkIcon, CircleIcon, CloseIcon, CompareIcon, CopyIcon, FacebookIcon, LinkIcon, NoteIcon, ReadIcon, ShareIcon, SpeakerIcon, StudyIcon, TurnIcon, WhatsAppIcon, XIcon } from './icons'
import { canSharePicture, drawPicture, pictureName, sheetHasApps } from './lib/versePicture'
import { SYNC_URL } from './lib/sync'
import { cardLink, facebookUrl, SHARE_ORIGIN, whatsappUrl, xUrl } from './lib/shareTo'
import { canHear, followPage, goOnReading, holdReading, LISTEN_EVENT, listenNote, readFrom, readingAloud, readingAt, startListening, WORD_EVENT } from './listen'
import { locale, t, tn } from './i18n'
import { showTapHints } from './taphint'
import { overlayOpen } from './lib/overlay'
import { grow, keepCaretInView } from './lib/caret'
import { QUICK, draw, inkStrip, penAllowed, penDown, penHold, penOn, penUp, takeWaiting } from './lib/pen'
import { addSpan, caretAt, coversAll, offsetIn, rangeOf, textNodes, toWords } from './lib/stroke'
import { BOOK_FLIP, copyOf, firstVerseOn, Leaf, leaf, pageWidth, pullHalf, sheetOf, sheetsOf, useWide } from './lib/spread'
import { tally } from './lib/tally'
import { NoteShareCard, NoteToShare, startNoteShare } from './noteshare'
import { useLeave } from './motion'
import { MissingChapter, MissingVerse } from './missing'
import { ChaptersRead, useCountChapter } from './chaptersread'

// After Try it now (Audio in Settings), the next verse bar shows which two
// buttons are the audio ones: the fingertip taps each, with what it does.
let glowAudioUntil = 0

/** The verse you're about to read: the first one that starts on screen
 *  (on a two-page book, of the pages open now). A verse cut off at the top is
 *  passed over, so the eye never goes back above the page's top edge; at
 *  the top of a chapter that's verse 1. A prayer now is kept with it, and
 *  Read along starts from it, so both land in the same place. */
function verseHere(): number {
  const from = headerBottom() + 12, to = innerHeight - 90
  // In the open book the pages before and after the two open ones sit hidden
  // to its sides, still inside the window: only the book itself counts.
  const book = document.querySelector('.reader article.chapter.spread')?.getBoundingClientRect()
  const left = book ? book.left - 2 : 0, right = book ? book.right + 2 : innerWidth
  let cut = 0
  for (const el of document.querySelectorAll('.reader article.chapter :is(.verse, .pv)[id]')) {
    // Each line of the verse (in the open book a verse can run on from one
    // page to the next): it starts on screen if its first line does.
    const seen = (r: DOMRect) => r.height > 0 && r.right > left && r.left < right && r.bottom > from && r.top < to
    const lines = [...el.getClientRects()]
    if (!lines.some(seen)) continue
    if (seen(lines[0]) && lines[0].top >= from - 16) return +el.id.slice(1)
    cut ||= +el.id.slice(1)
  }
  // One long verse fills the screen: that one.
  return cut || 1
}

/** That verse gets a faint 🙏 at its end once the page rests
 *  (styles.css): where you stopped, so you know where to pick up (here, or
 *  on another device), and the verse a prayer would be kept with if you prayed now.
 *  Verses you selected, or the one being read aloud, take its place.
 *  Set on the page itself, as it moves often and redrawing a chapter isn't free. */
/** Whether the 🙏 has room after the verse's last word. When the last line
 *  runs to the edge it would be cut off, so it rests just above instead. */
function fits(el: HTMLElement | null) {
  const vt = el?.querySelector('.vt'), lines = vt?.getClientRects()
  if (!el || !lines?.length) return true
  const box = (el.querySelector('.cell') ?? el).getBoundingClientRect()
  return box.right - lines[lines.length - 1].right > parseFloat(getComputedStyle(el).fontSize) * 1.5
}

/** The one spot the faint 🙏 marks, a prayer keeps and Read along starts
 *  from: a verse you landed on (from search or a link) while it's still on
 *  screen, else the first verse that starts on screen. */
let landedOn = 0
function spotHere(): number {
  const r = landedOn ? document.getElementById('v' + landedOn)?.getBoundingClientRect() : undefined
  if (r && r.height > 0 && r.right > 0 && r.left < innerWidth && r.bottom > headerBottom() + 12 && r.top < innerHeight - 90) return landedOn
  // Scrolled off: from now on it's wherever you read.
  landedOn = 0
  return verseHere()
}

function markPray() {
  if (!document.querySelector('.reader article.chapter')) return
  // Scrolling while you pray is only to read: the 🙏 stays on the verse the
  // prayer is about.
  const r = parseHash().path
  // (Unless the prayer opened before this chapter had its mark, as from the
  // Home Screen widget: then it gets one, once.)
  const was = prayHere()
  if (document.documentElement.classList.contains('praying') && was && was.book === r[2] && was.chapter === +r[3]) return
  const v = spotHere()
  setPrayHere(r[0] === 'read' ? { book: r[2], chapter: +r[3], verse: v } : undefined)
  // It's also where you stopped: what your other devices offer to continue from.
  if (r[0] === 'read') savePlaceHere(r[2], +r[3], v)
  // The mark takes no room, but should a verse ever reflow as it moves,
  // keep the verse you're on exactly where it was.
  const el = document.getElementById('v' + v)
  if (el?.hasAttribute('data-pray')) return void el.setAttribute('data-pray', fits(el) ? '' : 'tight')
  const before = el?.getBoundingClientRect().top
  document.querySelectorAll('[data-pray]').forEach(x => x.removeAttribute('data-pray'))
  el?.setAttribute('data-pray', fits(el) ? '' : 'tight')
  const after = el?.getBoundingClientRect().top
  if (before !== undefined && after !== undefined && Math.abs(after - before) > .5 && !document.querySelector('.reader article.chapter.spread')) window.scrollBy(0, after - before)
}

export function Reader({ route }: { route: Route }) {
  const { settings, update, byId, data, marks, setMarks } = useApp()
  const [, , bookParam, chParam] = route.path
  const version = byId.has(route.path[1]) ? route.path[1] : settings.version
  const book = bookParam && BOOK_INDEX[bookParam] !== undefined ? bookParam : 'Gen'
  const chapter = Math.max(1, +chParam || 1)
  const target = +(route.params.get('v') || 0)
  const pickLeave = useLeave(), tiedLeave = useLeave()
  // The last verse when you went to several (John 3:16-18).
  const targetEnd = Math.max(target, +(route.params.get('e') || 0) || 0)
  // Back to a place in your history: that verse at the top, not marked.
  const resumeAt = +(route.params.get('at') || 0)
  // Bumped each time you go somewhere, even to the verse you're already on.
  const goneN = route.n ?? 0
  const parallel = (route.params.get('p')?.split(',') ?? settings.parallel).filter(id => byId.has(id) && id !== version)
  // Recording mode (this device only): the version picked for it large, and
  // your Bible small under each verse to follow along. It never changes
  // your Bible or the versions you compare.
  const recording = useRecording()
  const big = recording.on && byId.has(recording.version) ? recording.version : ''
  const versions = big ? [...new Set([big, version])] : [version, ...parallel]
  // On an iPad on its side, a computer or an unfolded phone, the chapter is an open book of two
  // pages that you turn, unless you chose one page (Settings, Reading). Side
  // by side versions keep their columns, which scroll. Teaching mode is one
  // column too (your Bible small under each verse), so it keeps the book and
  // the page of paper you chose: it only adds its own changes.
  const wide = useWide(settings.spreadUpright)
  const cols = big ? 1 : versions.length
  const spread = wide && settings.spread !== 'single' && cols === 1
  useEffect(() => {
    document.documentElement.classList.toggle('spread-on', spread)
    return () => document.documentElement.classList.remove('spread-on')
  }, [spread])

  const [fetched, setBibles] = useState<Record<string, Bible>>({})
  // A Bible already loaded this session (the one you switch back to with a
  // tap) shows in the same frame: no blank page, no jump to the top.
  const tagsFor = (v: string) => settings.strongs && !!byId.get(v)?.strongsFile
  const now = versions.every(v => fetched[v]) ? undefined : versions.map(v => data.bibleNow(v, tagsFor(v)))
  const bibles = now?.every(Boolean) ? Object.fromEntries(now.map(b => [b!.id, b!])) as Record<string, Bible> : fetched
  const [error, setError] = useState('')
  const [lex, setLex] = useState<string>()
  const [selected, setSelected] = useState<number[]>([])
  // The verses whose notes are open.
  const [noteFor, setNoteFor] = useState<NotesTarget>()
  const [chapterSheet, setChapterSheet] = useState(false)
  // Which of your notes mention which passages, and their #tags. Read once
  // the page is on screen, so opening the app is never slower for it.
  const [links, setLinks] = useState<NoteLinks>()
  useEffect(() => {
    if (!settings.noteReminders) return setLinks(undefined)
    const idle = window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 300))
    const cancel = window.cancelIdleCallback ?? clearTimeout
    const id = idle(() => setLinks(linkNotes(marks)))
    return () => cancel(id)
  }, [marks, settings.noteReminders])

  // Reading counts toward your streak: about a minute with the page moving
  // (scrolling, tapping, turning chapters). It stops listening once today counts.
  useEffect(() => watchReading(), [])
  const turned = useRef(false)
  useEffect(() => { if (turned.current) dispatchEvent(new Event(TURN_EVENT)); turned.current = true }, [book, chapter])
  // A chapter counts as read once it has stayed open half a minute (tally.ts).
  useEffect(() => { const t = setTimeout(() => tally('ch'), 30_000); return () => clearTimeout(t) }, [book, chapter])

  // A version that isn't on the device can't open offline; it tries again
  // by itself once the connection is back.
  // Your Bible changes only when you pick one (Settings, Versions). A
  // search result, a lexicon search or a link that opens another version
  // is a visit: it never becomes yours, here or on your other devices.
  const [retry, setRetry] = useState(0)
  // A weak connection often drops one download and lets the next through.
  // So a failed load first tries again quietly (after 1, 2, 4 and 8 s) with
  // "Loading…" still showing, instead of flashing a message that vanishes a
  // moment later. Only a load that keeps failing says so, calmly.
  const quiet = useRef({ key: '', tries: 0 })
  useEffect(() => {
    if (parallel.join() !== settings.parallel.join()) update({ parallel })
    const key = versions.join() + (settings.strongs ? '#s' : '')
    // Another Bible: start fresh. The same one trying again keeps any
    // message on screen until the text arrives, so nothing blinks.
    if (quiet.current.key !== key) { quiet.current = { key, tries: 0 }; setError('') }
    let live = true, again: ReturnType<typeof setTimeout> | undefined
    Promise.all(versions.map(v => data.bible(v, tagsFor(v))))
      .then(bs => { if (live) { quiet.current.tries = 0; setError(''); setBibles(Object.fromEntries(bs.map(b => [b.id, b]))) } })
      .catch(e => {
        // A newer load (another Bible picked meanwhile) has taken over.
        if (!live) return
        noteError(e)
        const net = navigator.onLine === false || e instanceof TypeError
        const q = quiet.current
        // Plainly offline: say so sooner (about 3 s) than for a flaky line.
        if (q.tries < (navigator.onLine === false ? 2 : 4)) {
          again = setTimeout(() => setRetry(n => n + 1), 1000 * 2 ** q.tries++)
          return
        }
        setError(net
          ? t('{version} isn’t saved on this device yet. Connect to the internet once and it stays available offline.', { version: versions.filter(v => !bibles[v]).join(', ') || version })
          : String(e.message || e))
      })
    return () => { live = false; clearTimeout(again) }
  }, [versions.join(), retry, settings.strongs])
  // Once the message shows, it keeps trying by itself: when the connection
  // comes back, when the app is opened again, and every 15 s.
  useEffect(() => {
    if (!error) return
    const again = () => setRetry(n => n + 1)
    const back = () => { if (document.visibilityState === 'visible') again() }
    const every = setInterval(() => { if (document.visibilityState === 'visible') again() }, 15_000)
    addEventListener('online', again)
    document.addEventListener('visibilitychange', back)
    return () => { removeEventListener('online', again); document.removeEventListener('visibilitychange', back); clearInterval(every) }
  }, [error])

  const loaded = versions.every(v => bibles[v])

  // The verse at the top of the screen is saved as you read, so the app
  // reopens on it, and stays put when you switch versions or text size.
  const topVerse = useRef(0)
  const startVerse = useRef(0), startOff = useRef(0)
  const stay = () => startVerse.current || topVerse.current
  /** The page laid out again (another Bible, the phone turned): that first
   *  verse back exactly where it was on screen, so nothing seems to move. */
  const stayPut = () => {
    const el = !spreadOn.current && startVerse.current && document.getElementById('v' + startVerse.current)
    if (!el) return seek.current(stay())
    window.scrollTo(0, el.getBoundingClientRect().top + scrollY - headerBottom() - startOff.current)
  }
  const here = useRef({ book, chapter })
  here.current = { book, chapter }
  // While a version loads the page is briefly empty and jumps to the top;
  // that's not you scrolling, so it isn't counted until your verse is back.
  const settling = useRef(true)
  if (!loaded) settling.current = true
  useEffect(() => {
    let frame = 0, timer = 0
    const save = () => {
      clearTimeout(timer)
      if (!topVerse.current) return
      savePlace({ ...here.current, verse: topVerse.current })
      touchTrail({ ...here.current, verse: topVerse.current })
      // From here on the address leads to where you are, not to a verse you
      // jumped to, so a reload or a restored tab lands on the right verse.
      if (/[?&](v|at)=/.test(location.hash)) history.replaceState(history.state, '', withoutVerse(location.hash))
    }
    const measure = () => {
      frame = 0
      if (settling.current) return
      const top = headerBottom()
      // Ignore the moment between chapters or versions when no verses show.
      const els = [...document.querySelectorAll<HTMLElement>('.chapter [id^="v"]')]
      // The verses run down the page in order, so halve the list to find the
      // first one still on screen rather than measuring every verse above it
      // (Psalm 119 has 176) on every frame of a scroll.
      const above = (el: HTMLElement) => { const r = el.getClientRects(); return !r.length || r[r.length - 1].bottom <= top + 12 }
      let lo = 0, hi = els.length
      while (lo < hi) { const mid = (lo + hi) >> 1; if (above(els[mid])) lo = mid + 1; else hi = mid }
      for (let i = lo; i < els.length; i++) {
        const lines = els[i].getClientRects()
        if (!lines.length || lines[lines.length - 1].bottom <= top + 12) continue
        let n = +els[i].id.slice(1)
        // In paragraph layout, when only a verse's last words share the top
        // line with the next verse, the next verse is the one you're on.
        const first = lines[0], last = lines[lines.length - 1], next = els[i + 1]?.getClientRects()[0]
        if (first.bottom <= top + 12 && last.top <= top + 12 && next && Math.abs(next.top - last.top) < 2) n = +els[i + 1].id.slice(1)
        // The first verse that starts on screen (the one the 🙏 marks): a cut-off
        // verse at the top isn't the one you're on when the page is laid out again.
        const own = n === +els[i].id.slice(1) ? i : i + 1
        const start = els[own].getClientRects()[0]?.top < top - 2 && els[own + 1] ? own + 1 : own
        startVerse.current = +els[start].id.slice(1)
        startOff.current = els[start].getBoundingClientRect().top - top
        if (n !== topVerse.current) { topVerse.current = n; clearTimeout(timer); timer = window.setTimeout(save, 300) }
        return
      }
    }
    // Once the page rests, the faint 🙏 moves to the verse a prayer would keep.
    let rest = 0
    const onScroll = () => { frame ||= requestAnimationFrame(measure); clearTimeout(rest); rest = window.setTimeout(markPray, 300) }
    // Turning the phone (or resizing the window) re-flows the text; stay on
    // the verse you were reading rather than wherever that pixel lands.
    let width = innerWidth
    const onResize = () => {
      if (innerWidth === width) return // the keyboard, or the browser bar
      width = innerWidth
      // A page part way through a turn no longer fits; let it go.
      if (peekDir.current) swipe.current.drop()
      else if (topVerse.current) stayPut()
    }
    const onHide = (e: Event) => { if (e.type === 'pagehide' || document.visibilityState !== 'visible') save() }
    // Lines wrap again once a reading font arrives: the 🙏 may need to move.
    const fonts = () => { clearTimeout(rest); rest = window.setTimeout(markPray, 100) }
    document.fonts?.addEventListener('loadingdone', fonts)
    const markNow = () => { clearTimeout(rest); markPray() }
    addEventListener(MARK_HERE, markNow)
    addEventListener('scroll', onScroll, { passive: true })
    addEventListener('resize', onResize)
    document.addEventListener('visibilitychange', onHide)
    addEventListener('pagehide', onHide)
    return () => {
      save(); cancelAnimationFrame(frame); clearTimeout(rest)
      document.fonts?.removeEventListener('loadingdone', fonts)
      removeEventListener(MARK_HERE, markNow)
      removeEventListener('scroll', onScroll)
      removeEventListener('resize', onResize)
      document.removeEventListener('visibilitychange', onHide)
      removeEventListener('pagehide', onHide)
    }
  }, [])

  // While a Bible you haven't opened yet this session loads, the page keeps
  // its height: the screen doesn't fall to the chapter's top in between.
  const tall = useRef(0)
  useLayoutEffect(() => { if (loaded && readerEl.current) tall.current = readerEl.current.offsetHeight }, [loaded, book, chapter, versions.join(), settings.layout, settings.fontSize, settings.font, spread])
  const shown = useRef<{ book: string; chapter: number; target: number; at: number; version: string; n: number }>()
  // A layout effect: when you only switch Bibles (or the text size), your
  // verse is put back before the screen is drawn, so the chapter's top
  // never flashes by.
  useLayoutEffect(() => {
    document.title = `${formatRef({ book, chapter })} (${version}) · My Quiet Bible`
    if (!loaded) return
    const prev = shown.current
    shown.current = { book, chapter, target, at: resumeAt, version, n: goneN }
    const same = prev && prev.book === book && prev.chapter === chapter
    // You searched (or tapped a link to) the verse you're already on: land on
    // it again, as if new, even if you've read on since.
    const again = !!same && !!target && prev.version === version && prev.target === target && prev.n !== goneN
    if (!same || again) topVerse.current = startVerse.current = 0
    // Same chapter in another Bible (the switcher): stay on the verse you're
    // reading, even when you came here from a search result or your
    // history and have read on since (the switcher doesn't carry those).
    const switched = same && prev.version !== version && (!target || target === prev.target) && (!resumeAt || resumeAt === prev.at)
    const keep = !again && same && topVerse.current > 0 && (switched || (prev.target === target && prev.at === resumeAt))
    // Only a real landing marks a verse you came to; a switch keeps the 🙏 where it was.
    if (!keep) landedOn = target
    if (keep) stayPut()
    requestAnimationFrame(() => {
      // Turned to here from the chapter before (or after) in the open book:
      // its first two pages (or its last two).
      const into = arriving.current
      arriving.current = 0
      // Same chapter, different version, columns, layout or text size: keep your verse.
      if (keep) { if (!spreadOn.current) stayPut() }
      else if (!again && same && prev.target === target && prev.at === resumeAt) seek.current(topVerse.current)
      else if (target) {
        const show = () => document.getElementById('v' + target)?.scrollIntoView({ block: 'center' })
        if (spreadOn.current) seek.current(target)
        else {
          show()
          // The keyboard going away (or search putting the page back where it
          // was) can move the page again a moment later, and leave the verse
          // out of sight: bring it back, unless you've started scrolling.
          let hands = false
          const touched = () => { hands = true }
          addEventListener('touchstart', touched, { passive: true, once: true })
          addEventListener('wheel', touched, { passive: true, once: true })
          for (const ms of [350, 900]) setTimeout(() => {
            const now = shown.current, r = document.getElementById('v' + target)?.getBoundingClientRect()
            if (hands || spreadOn.current || !r || !now || now.n !== goneN || now.target !== target || now.book !== book || now.chapter !== chapter) return
            if (r.bottom < headerBottom() + 12 || r.top > innerHeight - 90) show()
          }, ms)
          setTimeout(() => { removeEventListener('touchstart', touched); removeEventListener('wheel', touched) }, 1000)
        }
      }
      else if (resumeAt) seek.current(resumeAt)
      // Opening the app, or coming back from Settings: the verse you were on.
      else if (!prev) { const p = loadPlace(); seek.current(p && p.book === book && p.chapter === chapter ? p.verse : 1) }
      else if (spreadOn.current && into === -1) toSheet(Infinity)
      else if (spreadOn.current) toSheet(0)
      else window.scrollTo(0, 0)
      settling.current = false
      setTimeout(markPray, 400)
      if (peekDir.current) { close(); settle() }
      const l = landing.current
      landing.current = undefined
      if (l && !same) {
        const a = article.current
        if (a && spreadOn.current) l.fill(copyOf(a), into === -1 ? 2 * sheet.current + 1 : 0)
        l.turn().then(() => leafDown(l))
      }
    })
  }, [book, chapter, version, target, resumeAt, goneN, loaded, versions.join(), settings.layout, settings.fontSize, settings.font, spread])

  // Back from an update: the plain sheet that came down before the reload
  // lifts once the chapter is in its place (index.html put it up).
  useEffect(() => {
    if (loaded) requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.classList.remove('arriving')))
  }, [loaded])

  useEffect(() => setSelected([]), [book, chapter, version])
  // Try it now, from Audio in Settings: a finger softly taps the first verse
  // wholly in view (clear of the bars). Nothing is picked for you; when you
  // tap a verse, the fingertip goes on to its Listen, then Read along.
  useEffect(() => {
    const on = () => {
      const from = (document.querySelector('header.top')?.getBoundingClientRect().bottom ?? 0) + 8, to = innerHeight - 170
      let first: Element | undefined
      for (const el of document.querySelectorAll('.reader article.chapter :is(.verse, .pv)[id]')) {
        const r = el.getBoundingClientRect()
        // On a two-page book, only the pages open now (not the ones beside them).
        if (!r.height || r.right <= 0 || r.left >= innerWidth) continue
        first ??= el
        if (r.top >= from && r.bottom <= to) { first = el; break }
      }
      if (!first) return
      // A verse, then Listen on its bar.
      showTapHints([{ el: first, label: t('Tap a verse'), times: 3 }])
      glowAudioUntil = Date.now() + 60_000
    }
    addEventListener(VERSE_BAR_EVENT, on)
    return () => removeEventListener(VERSE_BAR_EVENT, on)
  }, [])
  // Read along in the search bar (a tick under Extras): from the verse you picked, else the verse
  // a search or link landed on while it's still in view, else the verse the
  // faint 🙏 is on (see verseHere).
  const latest = useRef({ selected, target, version, book, chapter, bibles })
  latest.current = { selected, target, version, book, chapter, bibles }
  useEffect(() => {
    const on = () => {
      const { selected, target, version, book, chapter, bibles } = latest.current
      const bible = bibles[version]
      if (!bible) return
      const v = selected.length ? Math.min(...selected) : spotHere()
      setSelected([])
      startListening({ version, lang: byId.get(version)?.lang ?? 'en', book, chapter, verse: v }, bible)
    }
    addEventListener(READ_HERE_EVENT, on)
    return () => removeEventListener(READ_HERE_EVENT, on)
  }, [])
  // The verse the mouse last came to rest on (computers only): it keeps the ribbon.
  const [reading, setReading] = useState<number>()
  useEffect(() => setReading(undefined), [book, chapter, version])

  // The verse (or verses) a passage, search, link or reminder lands on stays
  // lit, steady, so you needn't find it again with your eyes ("let's turn to
  // John 3:16"): until you tap the page, turn it, or select or highlight the
  // verse. Scrolling to read around it keeps it.
  const [glow, setGlow] = useState(0)
  const [leaving, setLeaving] = useState(false)
  const landed = useRef(''), landedN = useRef(-1), landedV = useRef('')
  useEffect(() => {
    // Once per landing (a version that loads later doesn't light it up again),
    // but going to the same verse once more (search John 3:16 again after
    // tapping another verse let it go) is a new landing: it lights up again.
    const at = `${book}/${chapter}/${target}`
    if (landedN.current !== goneN && landedV.current === version) landed.current = ''
    landedN.current = goneN; landedV.current = version
    if (!target) { landed.current = ''; return setGlow(0) }
    // Already landed here: a Bible switch (or one that loads later) leaves
    // the verse as it is, lit if you haven't tapped it away, dark if you have.
    if (landed.current === at) return
    if (!loaded) return
    landed.current = at
    setGlow(target); setLeaving(false)
  }, [book, chapter, target, goneN, version, loaded])
  useEffect(() => {
    if (!glow) return
    let gone = 0
    // A tap anywhere on the page lets it go (a drag to scroll isn't a click).
    const letGo = (e: Event) => {
      if (gone || !(e.target as Element).closest?.('.reader')) return
      setLeaving(true)
      gone = window.setTimeout(() => { gone = 0; setGlow(0) }, 600)
    }
    // Not the tap that brought you here.
    const arm = setTimeout(() => addEventListener('click', letGo), 400)
    return () => { clearTimeout(arm); removeEventListener('click', letGo); if (gone) { clearTimeout(gone); setGlow(0) } }
  }, [glow, goneN])
  useEffect(() => { if (glow && selected.includes(glow)) setGlow(0) }, [selected])
  // Clearing the search lets go of everything it marked, the numbers too
  // (a tap on the page leaves those), until the next landing.
  const litAt = `${book}/${chapter}/${target}/${goneN}`
  const [unmarked, setUnmarked] = useState('')
  useEffect(() => {
    const on = () => {
      setUnmarked(litAt); setGlow(0)
      // A reload doesn't bring them back either.
      if (/[?&]v=/.test(location.hash)) history.replaceState(history.state, '', withoutVerse(location.hash))
    }
    addEventListener(SEARCH_CLEARED, on)
    return () => removeEventListener(SEARCH_CLEARED, on)
  }, [litAt])
  useEffect(() => { if (glow && marks[markKey(book, chapter, glow)]?.c) setGlow(0) }, [marks])
  // Verses you select are offered if you go to pray soon after.
  // A new highlight sweeps in quickly, or slowly like a marker in your hand
  // (a setting). The mark is already saved; this is only how it appears.
  const pen = penAllowed()
  const pens = useRef<{ keys: string[]; stop: () => void }[]>([])
  useLayoutEffect(() => {
    const keys = takeWaiting()
    // A highlight taken off or given another color while it's still being
    // drawn: that pen stops (and a new color starts again from the beginning).
    for (const p of [...pens.current]) if (p.keys.some(k => !marks[k]?.c || keys.includes(k))) p.stop()
    penHold(keys)
    if (!keys.length) return
    const here = keys.filter(k => k.startsWith(`${book}.${chapter}.`))
    penUp(keys.filter(k => !here.includes(k)))
    const els = here.map(k => document.getElementById('v' + k.slice(k.lastIndexOf('.') + 1))).filter((x): x is HTMLElement => !!x && !!marks[`${book}.${chapter}.${x.id.slice(1)}`]?.c)
    if (!pen || !els.length || !article.current) { penUp(here); for (const x of els) x.classList.remove('hl-draw'); return }
    for (const x of els) x.classList.add('hl-draw')
    els.sort((a, z) => a.compareDocumentPosition(z) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
    const p = { keys: here, stop: () => {} }
    pens.current.push(p)
    p.stop = draw(els, settings.highlight, article.current, () => { penUp(here); pens.current = pens.current.filter(x => x !== p) }, settings.penSlow && !readingAloud() ? undefined : QUICK)
  }, [marks])
  // Turning the page puts the pen down at once.
  useEffect(() => () => { for (const p of [...pens.current]) p.stop() }, [book, chapter])
  useEffect(() => { if (selected.length) versesPicked({ book, chapter, verses: selected }); else versesUnpicked() }, [selected])
  // "Add a verse" for a prayer: verses you tap are added to it, or taken off.
  const [picking, setPicking] = useState(versePick)
  const [tied, setTied] = useState('')
  // While you pray, the verses you picked for the prayer stay lit.
  const [over, setOver] = useState(prayingOver)
  useEffect(() => {
    const on = () => setOver(prayingOver())
    addEventListener(PRAYING_EVENT, on)
    return () => removeEventListener(PRAYING_EVENT, on)
  }, [])
  const overHere = over.find(x => x.book === book && x.chapter === chapter)?.verses ?? []
  useEffect(() => {
    const on = () => setPicking(versePick())
    addEventListener(PICK_EVENT, on)
    return () => removeEventListener(PICK_EVENT, on)
  }, [])
  useEffect(() => { if (tied) { const timer = setTimeout(() => setTied(''), 3000); return () => clearTimeout(timer) } }, [tied])
  const pickedHere = picking?.verses.find(x => x.book === book && x.chapter === chapter)?.verses ?? []
  const pickDone = async () => {
    const p = picking
    pickVerses(undefined)
    if (!p) return
    // Shared in a circle: changed there, for everyone, then back to it.
    if (p.circle) {
      const c = p.circle
      // From its open edit: back to it, to be saved there.
      if (c.edit !== undefined) return backToCircle(c, { item: c.item, edit: { note: c.edit, verses: p.verses } })
      const m = await import('./lib/circles')
      const body = m.cleanShared(c.body)
      if (body) await m.editShared(c.id, c.item, m.withVerses(body, p.verses)).catch(e => setTied((e as Error).message))
      return backToCircle(c, { item: c.item })
    }
    // The prayer about to be prayed opens again, with them.
    if (!p.prayer) return prayOver(...p.verses)
    const { prayers } = await import('./lib/prayers')
    const prayer = p.prayer
    // Prayers load only once you've prayed, so reading never waits on them.
    prayers.tie(prayer, p.verses).then(() => {
      // From the share card: back to it, now with these verses (it shows them itself).
      if (p.share) shareWithCircle({ prayer })
      // From Your prayers: back to them, as they were, on this prayer.
      else if (p.back) openPrayer({ list: p.back })
      else setTied(p.verses.length ? t('Your prayer is tied to {verse}.', { verse: p.verses.map(verseLabel).join(', ') }) : t('Your prayer has no verses now.'))
      import('./lib/prayerSync').then(m => m.syncPrayers()).catch(() => {})
      // Already shared in circles: copies that still had the verses of
      // before get the new ones; one changed in its circle stays. (The
      // circles code loads only when there is one to change.)
      Promise.all([prayers.get(prayer), import('./lib/prayerShared').then(m => m.loadShared())]).then(([kept, { shared }]) => {
        const there = kept ? [...shared].filter(([, have]) => have.has(kept.at)).map(([id]) => id) : []
        if (there.length) return import('./lib/circles').then(m => m.followVerses(prayer, there, p.from, v => toStandard(primary, v)))
      }).catch(() => {})
    }, () => setTied(t('That prayer is no longer on this device.')))
  }
  // Cancel leaves the prayer as it was; one about to be prayed opens again.
  const pickCancel = () => {
    const p = picking
    pickVerses(undefined)
    if (p?.circle) backToCircle(p.circle, { item: p.circle.item, edit: p.circle.edit !== undefined ? { note: p.circle.edit, verses: p.from } : undefined })
    else if (p?.share && p.prayer) shareWithCircle({ prayer: p.prayer })
    else if (p?.back) openPrayer({ list: p.back })
    else if (p && !p.prayer) prayOver(...p.from)
  }

  const nav = (b: string, c: number, v?: number) => go(readPath(version, b, c, v, parallel))
  const primary = bibles[version]
  const chapterCount = (b: string) => primary?.books[b]?.length ?? 0
  // The chapter before or after this one, if there is one.
  const dest = (dir: 1 | -1): [string, number] | undefined => {
    if (!primary) return
    if (dir === 1 && chapter < chapterCount(book)) return [book, chapter + 1]
    if (dir === -1 && chapter > 1) return [book, chapter - 1]
    const order = BOOKS.filter(b => primary.books[b.id])
    const i = order.findIndex(b => b.id === book) + dir
    if (i >= 0 && i < order.length) return [order[i].id, dir === 1 ? 1 : chapterCount(order[i].id)]
  }
  const step = (dir: 1 | -1) => { const d = dest(dir); if (d) nav(...d) }

  // ---- the open book (see lib/spread) ----
  const spreadOn = useRef(spread)
  spreadOn.current = spread
  const flowEl = useRef<HTMLDivElement>(null), leafBox = useRef<HTMLDivElement>(null)
  // Which spread (two pages) of the chapter is open, from 0.
  const sheet = useRef(0)
  // The page turning over, and one waiting for the next chapter to be drawn.
  const flipping = useRef<Leaf>(), landing = useRef<Leaf>()
  // A turn asked for while a page is still in the air: that page lands
  // quickly and this one follows, so flipping through never skips a swipe.
  const waiting = useRef<0 | 1 | -1>(0)
  /** When a page turn was last asked for (flip). */
  const asked = useRef(-1e9)
  const flipRef = useRef<(dir: 1 | -1, byReading?: boolean, swiped?: boolean) => void>(() => {})
  const leafDown = (l: Leaf) => {
    if (flipping.current !== l) return
    flipping.current = undefined
    const next = waiting.current
    waiting.current = 0
    if (next) flipRef.current(next)
  }
  // Arriving from the chapter after (-1, open at its end) or before (1).
  const arriving = useRef<0 | 1 | -1>(0)
  /** Opens spread k (Infinity: the last), and remembers its first verse as where you are. */
  const toSheet = (k: number) => {
    const f = flowEl.current, a = article.current
    if (!f || !a) return
    const pw = pageWidth(a)
    k = Math.max(0, Math.min(k, sheetsOf(f, pw) - 1))
    sheet.current = k
    // Always a transform, even on the first pages: the pages stay one layer
    // that simply slides. Taking it away on the first pages made Safari
    // draw them all again from nothing, so turning back to the start of a
    // chapter showed a blank page under the turning one, its heading last.
    f.style.transform = `translateX(${-k * 2 * pw}px)`
    setTimeout(markPray, 400)
    // The verse bar finds its place again once the page has turned.
    setTimeout(() => dispatchEvent(new Event('quietbible:page')), 450)
    const v = firstVerseOn(f, k, pw)
    startVerse.current = 0
    if (!v) return
    topVerse.current = v
    savePlace({ ...here.current, verse: v })
    touchTrail({ ...here.current, verse: v })
  }
  /** Brings verse v into view: the spread it's on in the book, else scrolled to just under the top bar. */
  const seek = useRef((v: number) => toVerse(v))
  seek.current = (v: number) => {
    if (!spreadOn.current) return toVerse(v)
    const f = flowEl.current, a = article.current, el = v > 1 && document.getElementById('v' + v)
    window.scrollTo(0, 0)
    if (!f || !a || !el) return toSheet(0)
    toSheet(sheetOf(f, el, pageWidth(a)))
    // Still this verse you're on, not the first one on its pages (in another
    // Bible that one sits a spread back, and each switch would slip back).
    topVerse.current = v
    // The reading font may still be loading; once it has, find it again.
    const at = sheet.current
    document.fonts?.ready.then(() => { if (sheet.current === at && spreadOn.current && el.isConnected) { toSheet(sheetOf(f, el, pageWidth(a))); topVerse.current = v } })
  }
  /** Before a page goes over by hand: what follows where you are comes along (to: the pages you turn to, in this chapter). */
  const turnsBy = (f: HTMLElement, to: number, pw: number) => {
    // Turned by hand while reading aloud: go on from the top of the new pages.
    if (to >= 0 && readingAloud() && bibles[version]) {
      const v = firstVerseOn(f, to, pw)
      if (v) followPage({ version, lang: byId.get(version)?.lang ?? 'en', book, chapter, verse: v }, bibles[version])
    }
    // From here the address leads to where you are, not to a verse you jumped to.
    if (/[?&](v|at)=/.test(location.hash)) history.replaceState(history.state, '', withoutVerse(location.hash))
  }
  // Turn the page: the next two pages, or the next chapter after the last.
  // A swipe turns it quicker than a button, a key or reading aloud does.
  const flip = (dir: 1 | -1, byReading = false, swiped = false) => {
    const f = flowEl.current, a = article.current, box = leafBox.current
    if (!f || !a || !box) return
    // Turned by you: the bars may step aside (Settings, "Hide the bars while reading").
    if (!byReading) dispatchEvent(new Event(BOOK_FLIP))
    // Two paces, and nothing between: a page turned while reading takes
    // its time; pages flipped one after another (the last one asked for
    // less than a second ago) all turn at the same quicker pace, whether
    // each waited for the one before or not. (They used to alternate: a
    // turn that had waited ran quicker than one that had not.)
    const now = performance.now()
    const run = !byReading && now - asked.current < 1000
    if (!byReading) asked.current = now
    if (flipping.current) {
      if (!byReading && animate) { waiting.current = dir; flipping.current.hurry() }
      return
    }
    const pw = pageWidth(a), k = sheet.current
    const inside = dir === 1 ? k < sheetsOf(f, pw) - 1 : k > 0
    if (!inside && !dest(dir)) return
    turnsBy(f, inside && !byReading ? k + dir : -1, pw)
    if (!animate) {
      if (inside) return toSheet(k + dir)
      arriving.current = dir
      return step(dir)
    }
    const l = leaf(box, copyOf(a), k, dir, pw, swiped || run ? 460 : 640)
    flipping.current = l
    if (inside) {
      toSheet(k + dir)
      l.fill(copyOf(a), dir === 1 ? 2 * sheet.current : 2 * sheet.current + 1)
      l.turn().then(() => leafDown(l))
      return
    }
    // The page lifts once the next chapter is drawn beneath it (above).
    // Should that never come, it goes away by itself.
    arriving.current = dir
    landing.current = l
    setTimeout(() => { if (landing.current === l) { landing.current = undefined; l.drop(); waiting.current = 0; if (flipping.current === l) flipping.current = undefined } }, 2000)
    step(dir)
  }
  flipRef.current = flip
  // Under a finger, the page of the open book follows it, as paper would:
  // it lifts as the finger pulls, stands where the finger stops, falls on
  // over when let go (or once pulled far enough to stand on its edge), and
  // lies back down if the finger takes it back. The pages beneath are
  // already the next ones, since the lifting page uncovers them; where you
  // are is only saved once the page goes over.
  const pulled = useRef<{ l: Leaf; dir: 1 | -1; k: number; pw: number }>()
  /** Lifts the page for a finger to pull. Nothing when this turn can't be held: a page still in the air, or the chapter's last page (the next chapter isn't drawn yet). */
  const grab = (dir: 1 | -1) => {
    const f = flowEl.current, a = article.current, box = leafBox.current
    if (!f || !a || !box || !animate || flipping.current) return
    const pw = pageWidth(a), k = sheet.current
    if (dir === 1 ? k >= sheetsOf(f, pw) - 1 : k <= 0) return
    const l = leaf(box, copyOf(a), k, dir, pw, 460)
    flipping.current = l
    f.style.transform = `translateX(${-(k + dir) * 2 * pw}px)`
    l.fill(copyOf(a), dir === 1 ? 2 * (k + dir) : 2 * (k + dir) + 1)
    l.hold(0)
    return pulled.current = { l, dir, k, pw }
  }
  /** The pages beneath a pulled page that did not go over: the ones you were on again. */
  const putBack = (p: { k: number; pw: number }) => { const f = flowEl.current; if (f && sheet.current === p.k) f.style.transform = `translateX(${-p.k * 2 * p.pw}px)` }
  /** The finger lets the pulled page go: on over, which counts as a turn, or back down where it was. */
  const letGo = (on: boolean) => {
    const p = pulled.current, f = flowEl.current
    if (!p) return
    pulled.current = undefined
    if (on && f && flipping.current === p.l) {
      asked.current = performance.now()
      turnsBy(f, p.k + p.dir, p.pw)
      toSheet(p.k + p.dir)
      p.l.letGo(true).then(() => leafDown(p.l))
      return
    }
    p.l.letGo(false).then(() => {
      putBack(p)
      if (flipping.current === p.l) { flipping.current = undefined; waiting.current = 0 }
    })
  }
  // With a mouse wheel (or two fingers up and down on a trackpad) the book
  // turns a page each time you scroll; one long scroll turns just one.
  const wy = useRef({ acc: 0, done: false, timer: 0 })
  const scrollTurn = (e: WheelEvent) => {
    if ((e.target as HTMLElement).closest?.('.sb, dialog, .selbar, .settings-sheet, .peek')) return
    e.preventDefault()
    const w = wy.current
    clearTimeout(w.timer)
    w.timer = window.setTimeout(() => { w.acc = 0; w.done = false }, 220)
    if (w.done) return
    w.acc += e.deltaY
    if (Math.abs(w.acc) > 40) { w.done = true; flip(w.acc > 0 ? 1 : -1) }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, dialog') || overlayOpen()) return
      if (e.key === 'ArrowRight') turn(1)
      if (e.key === 'ArrowLeft') turn(-1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const mark = (v: number) => marks[markKey(book, chapter, v)]
  // After the verse number: a ribbon if it's bookmarked, and a note icon
  // (tap it to read or edit the note). The note icon stays put while the
  // note is open, even before anything is typed.
  const editing = noteFor?.verses[0]
  const marksAfter = (v: number) => {
    const ns = notesOf(mark(v))
    return <>
      {mark(v)?.b && <BookmarkIcon class="bm-mark" />}
      {(ns.length > 0 || editing === v) && (
        <button class="note-mark" aria-label={ns.length > 1 ? t('{n} notes on verse {v}', { n: ns.length, v }) : t('Note on verse {v}', { v })} title={ns[0]?.n} onClick={e => { e.stopPropagation(); openNote([v], true) }}>
          <NoteIcon />
        </button>
      )}
    </>
  }
  // Notes on one verse or on several: the list of them, or a new note when
  // there are none yet. From a verse's note icon, notes that all cover the
  // same passage open as that passage, so "Add note" adds to it too.
  const openNote = (vs: number[], fromIcon = false) => {
    const all = notesCovering(marks, book, chapter, vs[0])
    const mine = vs.length === 1 ? all : all.filter(x => x.verses.join() === vs.join())
    const same = fromIcon && all.length > 0 && all.every(x => x.verses.join() === all[0].verses.join())
    setNoteFor({ verses: same ? all[0].verses : vs, start: mine.length ? undefined : 'new' })
  }
  // From a study page: its quick note, straight in when there's just one.
  useEffect(() => {
    const check = () => {
      const vs = takeQuickNote(book, chapter)
      if (!vs?.length) return
      const want = [...vs].sort((a, b) => a - b).join()
      const mine = notesCovering(marks, book, chapter, Math.min(...vs)).filter(x => [...x.verses].sort((a, b) => a - b).join() === want)
      setNoteFor({ verses: vs, start: mine.length === 1 ? { key: mine[0].key, id: mine[0].id } : mine.length ? undefined : 'new' })
    }
    check()
    addEventListener(QUICK_NOTE_EVENT, check)
    return () => removeEventListener(QUICK_NOTE_EVENT, check)
  }, [book, chapter, marks])
  // One tap selects a verse; a quick second tap on it instead highlights it
  // in the color you used last, or takes its highlight off.
  const clicked = useClickedWord(`${version} ${book} ${chapter}`)
  const lastTap = useRef<{ v: number; t: number; before: number[]; word?: boolean }>()
  // Reading aloud: a tap waiting to see if a second one follows, and a hold that just bookmarked.
  const TAP2 = 320
  const aloudTap = useRef<{ v: number; t: number; timer: number }>()
  const held = useRef(false), hold = useRef<{ timer: number; x: number; y: number }>()
  /** The verse highlighted in the last color used, drawn in by hand; or its highlight taken off. Returns whether it's now highlighted. */
  const toggleHighlight = (v: number) => {
    const key = markKey(book, chapter, v), had = marks[key]?.c, now = Date.now()
    setMarks(all => {
      const next = { ...all[key], t: now } as Record<string, unknown>
      delete next.r
      if (had) delete next.c; else { next.c = lastColor(settings.recentColors); next.v = version; penDown([key]) }
      return { ...all, [key]: tidy(next as never) }
    })
    if (!had) tally('hl')
    return !had
  }
  const toggleBookmark = (v: number) => {
    const key = markKey(book, chapter, v), had = marks[key]?.b, now = Date.now()
    setMarks(all => {
      const next = { ...all[key], t: now } as Record<string, unknown>
      if (had) delete next.b; else next.b = 1
      return { ...all, [key]: tidy(next as never) }
    })
    if (!had) tally('bm')
    return !had
  }
  // Held still for half a second: bookmark (or unbookmark) the verse. While
  // reading aloud anywhere on the verse; otherwise on its number only, so
  // holding the words still selects them.
  const holdStart = (e: PointerEvent, v: number) => {
    held.current = false
    if (e.button > 0 || !(readingAloud() || (e.target as Element).closest?.('.vn'))) return
    clearTimeout(hold.current?.timer)
    hold.current = { x: e.clientX, y: e.clientY, timer: window.setTimeout(() => {
      hold.current = undefined
      held.current = true
      if (aloudTap.current) { clearTimeout(aloudTap.current.timer); aloudTap.current = undefined }
      navigator.vibrate?.(15)
      const on = toggleBookmark(v)
      if (readingAloud()) listenNote(on ? t('Bookmarked') : t('Bookmark removed'))
    }, 500) }
  }
  const holdMove = (e: PointerEvent) => {
    const h = hold.current
    if (h && Math.hypot(e.clientX - h.x, e.clientY - h.y) > 10) { clearTimeout(h.timer); hold.current = undefined }
  }
  const holdEnd = () => { if (hold.current) { clearTimeout(hold.current.timer); hold.current = undefined } }
  // Whether words were already selected when the finger went down.
  const selectedBefore = useRef(false)
  useEffect(() => {
    const down = () => { selectedBefore.current = !!String(getSelection() ?? '').trim() }
    document.addEventListener('pointerdown', down, true)
    return () => document.removeEventListener('pointerdown', down, true)
  }, [])
  // Reading aloud paused because the bar of the verse being read opened:
  // once that bar closes (a color picked, ✕, a tap), reading goes on. Not
  // after Note or Pray, which have their own pages.
  const barHeld = useRef(false)
  useEffect(() => {
    if (selected.length || !barHeld.current) return
    barHeld.current = false
    goOnReading()
  }, [selected.length])
  const tapVerse = (e: MouseEvent, v: number) => {
    if (picking) { pickVerses({ ...picking, verses: toggleVerse(picking.verses, book, chapter, v) }); return }
    // Reading aloud: a tap on another verse is where reading goes on from; a
    // tap on the verse being read opens its bar; a quick second tap
    // highlights the verse instead (so the reading doesn't jump there); a
    // press held a moment bookmarks it (above).
    if (readingAloud() && bibles[version]) {
      if (held.current) { held.current = false; return }
      const at = Date.now(), prev = aloudTap.current
      if (prev && prev.v === v && at - prev.t < TAP2) {
        clearTimeout(prev.timer); aloudTap.current = undefined
        const on = toggleHighlight(v)
        listenNote(on ? t('Highlighted') : t('Highlight removed'))
        return
      }
      if (prev) clearTimeout(prev.timer)
      const spot = { version, lang: byId.get(version)?.lang ?? 'en', book, chapter, verse: v }, bible = bibles[version]
      // Which verse was being read as the finger came down, not once the
      // wait for a second tap is over: the voice may have moved on by then.
      const r = readingAt(), reading = !!r && r.book === book && r.chapter === chapter && r.verse === v
      const open = selected.includes(v)
      aloudTap.current = { v, t: at, timer: window.setTimeout(() => {
        aloudTap.current = undefined
        // Stopped in the meantime (X): the tap doesn't start it again.
        if (!readingAloud()) return
        // Its bar already open: the tap closes it. The verse being read
        // (playing or paused): its bar opens, for colors, sharing, copy...,
        // and reading waits until it closes. Any other verse: read from there.
        if (open) setSelected([])
        else if (reading) { barHeld.current = holdReading() || barHeld.current; setSelected([v]) }
        else { barHeld.current = false; setSelected([]); readFrom(spot, bible) }
      }, TAP2) }
      return
    }
    if (held.current) { held.current = false; return }
    if ((e.target as HTMLElement).closest('.w') && settings.strongs) return
    // With a mouse, a double click on the words picks a word (for its
    // meaning, below), so a triple click is the quick highlight there: the
    // verse in the color you used last, or its highlight taken off, as a
    // double tap does on a phone. The word the clicks picked is let go.
    if (fine && e.detail === 3) {
      getSelection()?.removeAllRanges()
      // On the number (no words to pick) the double click already did it.
      const prev = lastTap.current
      lastTap.current = undefined
      if (prev?.v !== v) return
      clicked.drop()
      setSelected(prev.before)
      toggleHighlight(v)
      return
    }
    // Selecting words isn't a tap, and neither is a tap on the selected
    // words (that's for the copy menu). A tap elsewhere while words are still
    // selected clears them and counts, so it isn't lost.
    const sel = getSelection()
    if (String(sel ?? '').trim()) {
      if (!selectedBefore.current || sel!.containsNode(e.target as Node, true)) return
      sel!.removeAllRanges()
    }
    const now = Date.now(), prev = lastTap.current
    if (prev && prev.v === v && (now - prev.t < 350 || (e.detail === 2 && mouseNow()))) {
      // The double click with a mouse: its word, with the bar the first
      // click opened put away again.
      if (mouseNow() && !prev.word && clicked.pick(e)) {
        lastTap.current = { v, t: now, before: prev.before, word: true }
        setSelected(prev.before)
        return
      }
      lastTap.current = undefined
      clicked.drop()
      setSelected(prev.before)
      toggleHighlight(v)
      return
    }
    lastTap.current = { v, t: now, before: selected }
    setSelected(s => s.includes(v) ? s.filter(x => x !== v) : [...s, v].sort((a, b) => a - b))
  }
  // Swipe left/right to change chapter. Two ways to turn (a setting):
  // 'stack', as in Apple Books: going forward your page slides away over the
  // next chapter, which waits underneath; going back, the previous chapter
  // slides in over yours. 'slide', as in Kindle: the two chapters sit side by
  // side and move across together. Off in Settings, or with reduced motion,
  // the chapter just changes.
  const article = useRef<HTMLElement>(null)
  // With a pen, the color follows the pen across the words, as slowly as you
  // draw, and stays on just the words you crossed (src/lib/stroke.ts).
  // A tap with the pen still selects the verse, like a finger.
  const recentColors = useRef(settings.recentColors)
  recentColors.current = settings.recentColors
  useEffect(() => {
    const el = article.current
    if (!el || picking) return
    const single = versions.length === 1
    type At = { vt: HTMLElement; off: number }
    let start: At | undefined, last: At | undefined, x0 = 0, y0 = 0, moved = false, frame = 0
    let strips: HTMLElement[] = [], color = '', swallow = false
    const vts = () => [...el.querySelectorAll<HTMLElement>(single ? '[id^="v"] .vt' : '[id^="v"] > .cell:first-child .vt')]
    const at = (x: number, y: number): At | undefined => {
      const c = caretAt(x, y)
      const node = c?.node.nodeType === Node.TEXT_NODE ? c.node.parentElement : c?.node as HTMLElement | undefined
      const vt = node?.closest<HTMLElement>('.vt')
      if (!c || !vt || !el.contains(vt) || !vts().includes(vt)) return undefined
      return { vt, off: offsetIn(vt, c.node, c.offset) }
    }
    const len = (vt: HTMLElement) => textNodes(vt).reduce((n, t) => n + t.length, 0)
    // The verses between where the pen went down and where it is now.
    const pieces = () => {
      if (!start || !last) return []
      const all = vts()
      let [a, b] = [start, last]
      const ia = all.indexOf(a.vt), ib = all.indexOf(b.vt)
      if (ia > ib || (ia === ib && a.off > b.off)) [a, b] = [b, a]
      return all.slice(Math.min(ia, ib), Math.max(ia, ib) + 1).map(vt => ({ vt, a: vt === a.vt ? a.off : 0, b: vt === b.vt ? b.off : len(vt) }))
    }
    const clear = () => { for (const x of strips) x.remove(); strips = []; if (!start) el.classList.remove('penning') }
    const paint = () => {
      frame = 0
      clear()
      const box = el.getBoundingClientRect(), fs = parseFloat(getComputedStyle(el).fontSize) || 18
      for (const p of pieces()) {
        if (p.b <= p.a) continue
        for (const r of rangeOf(p.vt, p.a, p.b).getClientRects()) {
          if (r.width < 1) continue
          const s = inkStrip(r, el, box, color, settings.highlight, fs)
          el.appendChild(s); strips.push(s)
        }
      }
    }
    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'pen' || e.button !== 0) return
      const s = at(e.clientX, e.clientY)
      if (!s) return
      start = last = s; x0 = e.clientX; y0 = e.clientY; moved = false; color = lastColor(recentColors.current)
      el.classList.add('penning')
      el.setPointerCapture(e.pointerId)
      e.preventDefault()
    }
    const move = (e: PointerEvent) => {
      if (!start || e.pointerType !== 'pen') return
      if (!moved && Math.hypot(e.clientX - x0, e.clientY - y0) < 6) return
      moved = true
      last = at(e.clientX, e.clientY) ?? last
      if (!frame) frame = requestAnimationFrame(paint)
    }
    const up = (e: PointerEvent) => {
      if (!start || e.pointerType !== 'pen') return
      const done = moved ? pieces() : []
      start = last = undefined
      if (frame) { cancelAnimationFrame(frame); frame = 0 }
      if (!done.length) { clear(); return }
      swallow = true
      const now = Date.now()
      setMarks(all => {
        const out = { ...all }
        for (const p of done) {
          const v = Number(p.vt.closest('[id^="v"]')!.id.slice(1))
          const text = textNodes(p.vt).map(t => t.data).join('')
          const span = toWords(text, p.a, p.b)
          if (span[1] <= span[0]) continue
          const key = markKey(book, chapter, v), m = all[key]
          if (m?.c && !m.r?.length && m.c === color) continue // already all highlighted
          const spans = m?.c === color && m.r?.length && m.v === version ? addSpan(m.r, span, text) : [span]
          const next = { ...m, c: color, v: version, t: now } as Record<string, unknown>
          if (coversAll(spans, text)) delete next.r; else next.r = spans
          out[key] = tidy(next as never)
        }
        return out
      })
      // The ink stays until the page shows the highlight itself.
      requestAnimationFrame(() => requestAnimationFrame(clear))
    }
    const cancel = () => { start = last = undefined; clear() }
    // The tap a drawn stroke ends with isn't a tap on the verse.
    const click = (e: MouseEvent) => { if (swallow) { swallow = false; e.stopPropagation(); e.preventDefault() } }
    // A pen on a touch screen would scroll the page; here it draws instead.
    const touch = (e: TouchEvent) => {
      if (start || [...e.touches].some(t => (t as Touch & { touchType?: string }).touchType === 'stylus')) e.preventDefault()
    }
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', cancel)
    el.addEventListener('click', click, true)
    el.addEventListener('touchstart', touch, { passive: false })
    el.addEventListener('touchmove', touch, { passive: false })
    return () => {
      cancel()
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', cancel)
      el.removeEventListener('click', click, true)
      el.removeEventListener('touchstart', touch)
      el.removeEventListener('touchmove', touch)
    }
  }, [book, chapter, loaded, version, versions.join(), settings.highlight, !!picking])
  const touch = useRef<{ x: number; y: number; t: number; axis?: 'x' | 'y'; dx: number; x0: number; tx: number; late: boolean; turned?: boolean; plain?: boolean; pull?: { l: Leaf; dir: 1 | -1; pw: number; from: number; far: number } }>()
  const mode = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'off' : settings.turn
  const animate = mode !== 'off'
  const [peek, setPeek] = useState<{ dir: 1 | -1; from: string; b: string; c: number; top: number; left: number; width: number }>()
  const peekDir = useRef<1 | -1>()
  const peekEl = useRef<HTMLElement>(null), dimEl = useRef<HTMLDivElement>(null)
  const x = useRef(0), busy = useRef(false)
  // Turns asked for while a page is still turning (a quick run of swipes, or
  // arrow keys held down), counted forward (+) and back (-); each one turns
  // as soon as the page before it has landed, and quicker.
  const queued = useRef(0), lastTurn = useRef(0), runs = useRef<Animation[]>([]), stuck = useRef(0)
  const quick = () => queued.current !== 0 || Date.now() - lastTurn.current < 700
  // How far a page goes to be off screen; a stacked page has a shadow to hide too.
  const away = () => innerWidth + (mode === 'stack' ? 48 : 0)
  // Where the page, the chapter beside it and the shade over the page
  // underneath are, dx pixels into a turn.
  const looks = (dx: number) => {
    const dir = peekDir.current ?? 1, k = Math.min(1, Math.abs(dx) / innerWidth)
    return {
      page: (mode === 'slide' || dir === 1) && dx ? `translateX(${dx}px)` : 'none',
      peek: mode === 'slide' ? `translateX(${dx + dir * innerWidth}px)` : dir === -1 ? `translateX(${dx - away()}px)` : 'none',
      // The page underneath is in shadow while it's covered.
      dim: mode === 'stack' ? .3 * (dir === -1 ? k : 1 - k) : 0,
    }
  }
  const setX = (dx: number) => {
    x.current = dx
    const l = looks(dx)
    if (article.current) article.current.style.transform = l.page
    if (peekEl.current) peekEl.current.style.transform = l.peek
    if (dimEl.current) dimEl.current.style.opacity = String(l.dim)
  }
  const open = (dir: 1 | -1) => {
    const d = dest(dir), a = article.current
    if (!d || !a || peekDir.current === dir) return
    a.style.transform = ''
    const r = a.getBoundingClientRect()
    // Read to the end of a chapter, the page stops part way down the screen;
    // the page you turn reaches to the bottom, not just a strip of its last verses.
    a.style.setProperty('--below', Math.max(0, innerHeight - r.bottom) + 'px')
    peekDir.current = dir
    document.documentElement.classList.add('page-turning')
    setPeek({ dir, from: `${book}.${chapter}`, b: d[0], c: d[1], top: r.top + scrollY, left: r.left, width: r.width })
  }
  const close = () => {
    peekDir.current = undefined
    document.documentElement.classList.remove('page-turning')
    x.current = 0
    if (article.current) { article.current.style.transform = ''; article.current.style.removeProperty('--below') }
    setPeek(undefined)
  }
  useEffect(() => () => { document.documentElement.classList.remove('page-turning'); clearTimeout(stuck.current) }, [])
  // Glide to dx, quick at first and settling at the end. Run as browser
  // animations of transform and opacity, which stay smooth off the main thread.
  const glide = (to: number, then: () => void) => {
    const from = looks(x.current), end = looks(to)
    const opts = { duration: (quick() ? 170 : 340) * Math.max(.45, Math.min(1, Math.abs(to - x.current) / innerWidth)), easing: 'cubic-bezier(.2, .7, .25, 1)' }
    const these = runs.current = [
      article.current?.animate([{ transform: from.page }, { transform: end.page }], opts),
      peekEl.current?.animate([{ transform: from.peek }, { transform: end.peek }], opts),
      dimEl.current?.animate([{ opacity: from.dim }, { opacity: end.dim }], opts),
    ].filter(a => a) as Animation[]
    setX(to)
    busy.current = true
    // iPhone can leave an animation frozen part way (the app put away, Low
    // Power Mode), and its end never comes: the page stayed half turned over
    // the next chapter, and every swipe after it waited for it. A little after
    // it should have ended, it ends anyway, right where it was going.
    let done = false
    const land = () => {
      if (done) return
      done = true
      clearTimeout(late)
      if (landNow.current === land) landNow.current = undefined
      these.forEach(a => a.cancel())
      then()
    }
    const late = window.setTimeout(land, opts.duration + 400)
    landNow.current = land
    Promise.all(these.map(a => a.finished)).then(land, land)
  }
  const landNow = useRef<() => void>()
  // Another swipe while a page is still on its way: let it land sooner.
  const hurry = () => runs.current.forEach(a => { if (a.playState === 'running') a.updatePlaybackRate ? a.updatePlaybackRate(3) : a.playbackRate = 3 })
  const queue = (dir: 1 | -1) => { queued.current = Math.max(-30, Math.min(30, queued.current + dir)); hurry() }
  // A page has landed (or gone back): ready for the next turn, which may
  // already be waiting.
  const settle = () => {
    clearTimeout(stuck.current)
    landNow.current = undefined
    busy.current = false
    runs.current = []
    const q = queued.current
    if (!q) return
    const dir = q > 0 ? 1 : -1
    queued.current -= dir
    if (dest(dir)) turn(dir)
    else queued.current = 0
  }
  // The next chapter is shown once it has been drawn (see above), which
  // settles the turn; in case that never comes, swiping still works after a bit.
  const finish = (dir: 1 | -1) => glide(-dir * away(), () => {
    lastTurn.current = Date.now()
    stuck.current = window.setTimeout(() => { if (peekDir.current) close(); settle() }, 1500)
    step(dir)
  })
  const turn = (dir: 1 | -1) => {
    if (spread) return flip(dir)
    if (!animate) return step(dir)
    if (busy.current) return queue(dir)
    if (!dest(dir)) return
    busy.current = true
    open(dir)
    // Let the chapter beside it be drawn first.
    requestAnimationFrame(() => requestAnimationFrame(() => finish(dir)))
  }
  // The page follows a sideways drag of dx pixels; at the start or end of the
  // Bible it only gives a little.
  const follow = (dx: number) => {
    if (spread || !animate || busy.current || !dx) return
    const dir = dx < 0 ? 1 : -1
    if (!dest(dir)) { if (article.current) article.current.style.transform = `translateX(${dx * .2}px)`; return }
    open(dir)
    setX(dx)
  }
  // Let go: turn to the next (1) or previous (-1) chapter, or put the page back (0).
  // A swipe while a page is still turning is kept for when it lands.
  const release = (dir: 1 | -1 | 0) => {
    if (spread) { if (dir) flip(dir, false, true); return }
    if (!animate) { if (dir) step(dir); return }
    if (busy.current) { if (dir) queue(dir); return }
    if (dir && dest(dir)) {
      if (peekDir.current === dir) return finish(dir)
      if (!peekDir.current) return turn(dir)
    }
    if (!peekDir.current) { if (article.current) article.current.style.transform = ''; return }
    glide(0, () => { close(); settle() })
  }
  // A second finger (a pinch) ends the swipe and puts the page back, rather
  // than leaving it stuck half way.
  const abandon = () => { const s = touch.current; touch.current = undefined; letGo(false); if (s?.axis === 'x') release(0) }
  // Put away mid-turn (or turned on its side): finish at once, or put a half
  // swiped page back, so nothing is left part way when you come back.
  const drop = () => {
    touch.current = undefined
    const p = pulled.current
    pulled.current = undefined
    flipping.current?.drop(); flipping.current = undefined; landing.current = undefined; waiting.current = 0
    if (p) putBack(p)
    if (landNow.current) landNow.current()
    else if (peekDir.current && !busy.current) { close(); settle() }
  }
  useEffect(() => {
    const onHide = () => { if (document.visibilityState !== 'visible') drop() }
    document.addEventListener('visibilitychange', onHide)
    addEventListener('pagehide', onHide)
    return () => { document.removeEventListener('visibilitychange', onHide); removeEventListener('pagehide', onHide) }
  }, [])
  // A swipe can start while the page before is still sliding away, when the
  // finger isn't on the page at all, so touches are heard on the whole window
  // and then followed on what the finger first touched (which hears them to
  // the end, even once the chapter it was in has gone).
  const onTouchStart = (e: TouchEvent) => {
    if (e.touches.length > 1) return abandon()
    // A page left part way with no finger on it: its swipe ended without
    // word (iPhone took the touch for itself), so it stayed over the next
    // chapter. Any touch, even a tap on a button, puts it back first.
    if (!busy.current && peekDir.current && !trackpad()) { touch.current = undefined; release(0) }
    if (overlayOpen()) return
    const el = e.target as HTMLElement
    if (el.closest?.('.sb, dialog, .selbar, .pager, header') || !(el.closest?.('.reader') || busy.current || peekDir.current)) return
    if (busy.current) hurry()
    const p = e.touches[0]
    touch.current = { x: p.clientX, y: p.clientY, t: Date.now(), dx: 0, x0: p.clientX, tx: 0, late: busy.current }
    const move = (e: TouchEvent) => swipe.current.move(e)
    const off = () => { el.removeEventListener('touchmove', move); el.removeEventListener('touchend', end); el.removeEventListener('touchcancel', cancel) }
    const end = () => { off(); swipe.current.end() }
    // Taken away (a call, a system swipe): not a turn, the page goes back.
    const cancel = () => { off(); if (touch.current?.axis === 'x') touch.current.dx = touch.current.tx = 0; swipe.current.end() }
    // Not passive: once a swipe is sideways, the page can't scroll up or down too (see below).
    el.addEventListener('touchmove', move, { passive: false })
    el.addEventListener('touchend', end)
    el.addEventListener('touchcancel', cancel)
  }
  const onTouchMove = (e: TouchEvent) => {
    const s = touch.current, p = e.touches[0]
    if (!s) return
    if (e.touches.length > 1) return abandon()
    const tx = p.clientX - s.x0, dy = p.clientY - s.y
    if (!s.axis && Math.hypot(tx, dy) > 10) s.axis = Math.abs(tx) > Math.abs(dy) * 1.2 ? 'x' : 'y'
    if (s.axis !== 'x') return
    // A sideways swipe stays sideways: the finger drifting up or down mustn't
    // scroll the page too. iPhone scrolled it under the half turned page (and
    // bounced it at the top or end), and the top bar went along with the page
    // instead of staying put over both.
    if (e.cancelable) e.preventDefault()
    s.tx = tx
    if (spread) {
      if (s.turned) return
      // The page lifts under the finger from the moment the swipe is plain.
      if (!s.plain) { s.plain = true; const g = grab(tx < 0 ? 1 : -1); if (g) s.pull = { ...g, from: tx, far: 0 } }
      const g = s.pull
      // A page that can't be held (see grab) turns as soon as the swipe
      // has gone a little way, without waiting for the finger to lift.
      if (!g) { if (Math.abs(tx) > 36) { s.turned = true; release(tx < 0 ? 1 : -1) } return }
      // The page's edge keeps ahead of the finger, as it does when you
      // pull a page over by its middle: `half` is how far the finger
      // goes for the page to stand on its edge, and from there it falls
      // on over by itself.
      const d = (g.from - tx) * g.dir, half = pullHalf(g.pw)
      g.far = Math.max(g.far, d)
      if (d >= half) { s.turned = true; letGo(true) }
      else g.l.hold(Math.acos(1 - Math.max(0, d) / half) / Math.PI)
      return
    }
    // Started while the page before was landing: the new page follows from
    // where the finger is once it's there, without a jump.
    if (busy.current) { s.late = true; return }
    if (s.late) { s.late = false; s.x = p.clientX - s.dx }
    s.dx = p.clientX - s.x
    follow(s.dx)
  }
  const onTouchEnd = () => {
    const s = touch.current
    touch.current = undefined
    if (!s || s.axis !== 'x' || s.turned) return
    // A pulled page goes over if the finger took it a little way (as far
    // as a swipe that turns a page) and didn't bring it back.
    if (s.pull) { const d = (s.pull.from - s.tx) * s.pull.dir; return letGo(d >= 26 && d >= s.pull.far - 14) }
    const fast = Date.now() - s.t < 300 && Math.abs(s.tx) > 40
    const d = Math.abs(s.dx) > innerWidth * .25 ? s.dx : fast || Math.abs(s.tx) > innerWidth * .25 ? s.tx : 0
    release(d ? d < 0 ? 1 : -1 : 0)
  }
  const swipe = useRef({ start: onTouchStart, move: onTouchMove, end: onTouchEnd, drop })
  swipe.current = { start: onTouchStart, move: onTouchMove, end: onTouchEnd, drop }
  useEffect(() => {
    const start = (e: TouchEvent) => swipe.current.start(e)
    window.addEventListener('touchstart', start, { passive: true })
    return () => window.removeEventListener('touchstart', start)
  }, [])

  const readerEl = useRef<HTMLDivElement>(null)

  // Two-finger swipe on a trackpad (or a swipe on a Magic Mouse) does the
  // same as a touch swipe.
  const wheel = useRef({ dx: 0, done: false, timer: 0, at: 0, low: 0, peak: 0, axis: '' as '' | 'x' | 'y', sx: 0, sy: 0, px: 0, last: 0 })
  const trackpad = () => wheel.current.dx !== 0 && !wheel.current.done
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      const w = wheel.current, ax = Math.abs(e.deltaX), ay = Math.abs(e.deltaY), now = Date.now()
      // With a sheet or Circles up, the swipe isn't for the page behind.
      // A swipe already turning the page lets go of it.
      if (overlayOpen()) { if (w.dx && !w.done) release(0); w.dx = 0; w.done = false; w.peak = 0; w.axis = ''; return }
      // A gesture is a scroll or a swipe, decided once from its first few
      // pixels: scrolling up and down always drifts a little sideways, and
      // that drift used to slide the page and sometimes turn it.
      if (now - w.last > 200) { w.axis = ''; w.sx = w.sy = w.px = 0 }
      w.last = now
      // After a turn the Mac keeps sending the swipe's glide, fading away, for
      // a second or more; a new swipe would only count once that stopped, so
      // swipes came through every other time. A new swipe shows itself
      // early: it goes the other way, it's up or down, or it's suddenly
      // stronger than the fading glide.
      if (w.done && now - w.at > 250) {
        const back = ax > 2 && Math.sign(e.deltaX) === Math.sign(w.dx)
        const stronger = w.low <= w.peak / 2 && ax > Math.max(w.low * 2, w.low + 6)
        if (back || ay > ax || stronger) {
          w.dx = 0; w.done = false; w.peak = 0
          w.axis = ay > ax ? '' : 'x'; w.sx = w.sy = w.px = 0
        }
        else w.low = Math.min(w.low, ax)
      }
      if (!w.axis) {
        w.sx += ax; w.sy += ay; w.px += e.deltaX
        if (w.sx + w.sy < 12) return
        w.axis = w.sx > w.sy * 2 ? 'x' : 'y'
        if (w.axis === 'x') w.dx = -(w.px - e.deltaX)
      }
      if (w.axis === 'y') return spread ? scrollTurn(e) : undefined
      if ((e.target as HTMLElement).closest?.('.sb, dialog, .selbar')) return
      e.preventDefault()
      clearTimeout(w.timer)
      // A gesture ends when the events (including the trackpad's glide) stop.
      w.timer = window.setTimeout(() => { if (!w.done) release(0); w.dx = 0; w.done = false; w.peak = 0; w.axis = '' }, 160)
      if (w.done) return
      w.dx -= e.deltaX; w.peak = Math.max(w.peak, ax)
      follow(w.dx)
      if (Math.abs(w.dx) > (spread ? 50 : Math.min(innerWidth * .25, 160))) {
        w.done = true; w.at = Date.now(); w.low = w.peak
        release(w.dx < 0 ? 1 : -1)
      }
    }
    window.addEventListener('wheel', onWheel, { passive: false })
    return () => window.removeEventListener('wheel', onWheel)
  })

  // The verse you went to, past the end of this chapter in your Bible.
  const lastVerse = primary?.books[book]?.[chapter - 1]?.length ?? 0
  const [missClosed, setMissClosed] = useState('')
  // A chapter read to its end counts toward "9 of 21 chapters of John read".
  useCountChapter(book, chapter, loaded ? lastVerse : 0)
  const rows = loaded ? Math.max(...versions.map(v => bibles[v].books[book]?.[chapter - 1]?.length ?? 0)) : 0
  const showStrongs = settings.strongs
  // Hold a word (or double click it) and "Define" offers its meaning.
  const heldWord = useSelectedWord(() => article.current)
  const picked = clicked.word ?? heldWord
  const [defining, setDefining] = useState<{ word: string; lang: string | undefined }>()
  const info = byId.get(version)

  // Your notes on this chapter: a quiet line under the title, there only
  // when you have some. Tap it for the list.
  const inChapter = loaded && settings.noteReminders ? chapterNotes(marks, book, chapter, rows) : []
  const elsewhere = links && loaded ? related(links, book, chapter, inChapter) : []
  const reminder = (inChapter.length > 0 || elsewhere.length > 0) && (
    <button class="chapter-notes" onClick={() => setChapterSheet(true)}>
      <NoteIcon size={18} />
      <span>{[inChapter.length && tn(inChapter.length, '{n} note here', '{n} notes here'),
        elsewhere.length && t('{n} elsewhere', { n: elsewhere.length })].filter(Boolean).join(' · ')}</span>
    </button>
  )
  const goNote = (x: LinkedNote) => go(readPath(version, x.book, x.chapter, x.verse, parallel))

  // A chapter's verses. The live page is the one you read; the other is the
  // chapter beside it while you turn, which can't be tapped and has no ids.
  const page = (b: string, c: number, live: boolean) => {
    const mark = (v: number) => marks[markKey(b, c, v)]
    const rowsOf = Math.max(...versions.map(v => bibles[v].books[b]?.[c - 1]?.length ?? 0))
    // Only some words highlighted (with a pen): shown in the version they were
    // drawn in; in other versions the whole verse is highlighted.
    const partial = (v: number) => { const m = mark(v); return !!(m?.c && m.r?.length && versions.includes(m.v!)) }
    const part = (v: number, ver: string) => { const m = mark(v); return partial(v) && m!.v === ver ? m!.r : undefined }
    const cls = (base: string, v: number) => base + (live && pen && mark(v)?.c && penOn(markKey(b, c, v)) ? ' hl-draw' : '') + (live && glow && v >= glow && v <= targetEnd && (targetEnd > glow || !mark(v)?.c) && !selected.includes(v) ? (leaving ? ' target leaving' : ' target') : '') + (live && target && unmarked !== litAt && v >= target && v <= targetEnd ? ' vmark' : '') + (mark(v)?.c ? (partial(v) ? ' hlp' : ' hl') : '') + (mark(v)?.b ? ' bm' : '') + (live && (selected.includes(v) || pickedHere.includes(v) || overHere.includes(v)) ? ' picked' : '') + (live && overHere.includes(v) ? ' praying-over' : '')
    const verse = (v: number) => live
      ? { id: 'v' + v, onClick: (e: MouseEvent) => tapVerse(e, v), onMouseDown: fine ? (e: MouseEvent) => { if (e.detail === 3) e.preventDefault() } : undefined }
      : { id: undefined, onClick: undefined, onMouseDown: undefined }
    const hl = (v: number) => mark(v)?.c ? hlVars(mark(v)!.c!) : undefined
    const after = (v: number) => {
      if (live) return marksAfter(v)
      return <>
        {mark(v)?.b && <BookmarkIcon class="bm-mark" />}
        {notesOf(mark(v)).length > 0 && <span class="note-mark"><NoteIcon /></span>}
      </>
    }
    const lex = live ? setLex : undefined
    // With a mouse, a quiet ribbon sits at the end of the verse you're on,
    // just where you finish reading it: a sign that a verse has things you
    // can do. It stays there until the mouse comes to another verse, and it
    // opens the same bar as clicking the verse. A double click on it instead
    // highlights the verse in the color you used last (or takes it off), as
    // a double tap does on a phone: on a computer a double click on the words
    // selects one, so there it's the ribbon, or a triple click on the words.
    // In a paragraph each verse keeps a little room for it, so it never sits
    // on the next verse's number and nothing moves as it goes from verse to verse.
    const tab = (v: number) => live && (fine || undefined) && <span class="tab-end">{!picking && reading === v && (
      <button class="verse-tab" tabIndex={-1} title={t('Verse {v} options', { v })} aria-hidden="true"
        onMouseDown={e => { if (e.detail > 1) e.preventDefault() }}
        onClick={e => {
          e.stopPropagation()
          // The bar opens at the first click and may come up under the mouse:
          // a second click at the same spot counts wherever it lands.
          const x = e.clientX, y = e.clientY, before = selected
          const again = (e2: MouseEvent) => {
            if (Math.hypot(e2.clientX - x, e2.clientY - y) > 12) return
            e2.stopPropagation(); e2.preventDefault()
            setSelected(before); toggleHighlight(v)
          }
          document.addEventListener('click', again, { capture: true, once: true })
          setTimeout(() => document.removeEventListener('click', again, true), 350)
          setSelected(s => s.includes(v) ? s : [...s, v].sort((a, b) => a - b))
        }}>
        <BookmarkIcon size={20} filled={false} />
      </button>)}</span>
    const rest = (v: number) => live ? {
      onPointerEnter: (e: PointerEvent) => { if (e.pointerType === 'mouse' && fine) setReading(v) },
      onPointerDown: (e: PointerEvent) => holdStart(e, v), onPointerMove: holdMove, onPointerUp: holdEnd, onPointerCancel: holdEnd,
    } : {}
    return <>
      <h1 class="chapter-title" onClick={live ? openSearch : undefined}><span class="ct-book">{bookName(b)}</span> <span class="ct-num">{c}</span></h1>
      {live && reminder}
      {big && <p class="rec-version">{byId.get(big)?.name ?? big}</p>}
      {versions.length > 1 && !big && (
        <div class="vrow-head">{versions.map(v => <div class="colhead" title={byId.get(v)?.name}>{v}</div>)}</div>
      )}
      {versions.length === 1 && settings.layout === 'paragraph' ? (
        <p class="para" dir={info?.rtl ? 'rtl' : 'ltr'} lang={info?.lang}>
          {primary.books[b][c - 1].map((raw, i) => raw && (
            <span id={verse(i + 1).id} class={cls('pv', i + 1)} style={hl(i + 1)} onClick={verse(i + 1).onClick} onMouseDown={verse(i + 1).onMouseDown} {...rest(i + 1)}>
              <sup class="vn">{i + 1}</sup>{after(i + 1)}
              <span class="vt"><VerseText raw={raw} strongs={showStrongs} numbers={settings.strongsNumbers} onStrongs={lex} ranges={part(i + 1, version)} markClass="hl-part" /></span>{tab(i + 1)}{' '}
            </span>
          ))}
        </p>
      ) : Array.from({ length: rowsOf }, (_, i) => (
        <div id={verse(i + 1).id} class={cls('verse', i + 1)} style={hl(i + 1)} onClick={verse(i + 1).onClick} onMouseDown={verse(i + 1).onMouseDown} {...rest(i + 1)}>
          {versions.map(v => {
            const raw = bibles[v].books[b]?.[c - 1]?.[i]
            const tv = byId.get(v)
            return (
              <div class="cell" dir={tv?.rtl ? 'rtl' : 'ltr'} lang={tv?.lang}>
                <button class="vn" aria-label={t('Verse {v} options', { v: i + 1 })} tabIndex={live ? undefined : -1}>{i + 1}</button>{v === version && after(i + 1)}
                {raw ? <span class="vt"><VerseText raw={raw} strongs={showStrongs} numbers={settings.strongsNumbers} onStrongs={lex} ranges={part(i + 1, v)} markClass="hl-part" /></span> : <span class="muted">—</span>}
                {v === version && tab(i + 1)}
              </div>
            )
          })}
        </div>
      ))}
    </>
  }

  // Reading aloud: the chapter shown (or the verse you went to) is where
  // reading goes on from; and the open book turns its page as the reading
  // runs onto the next one.
  useEffect(() => {
    if (loaded && bibles[version]) followPage({ version, lang: byId.get(version)?.lang ?? 'en', book, chapter, verse: target }, bibles[version])
  }, [loaded, version, book, chapter, target])
  const aloudAt = useRef('')
  useEffect(() => {
    const follow = (at: Element | Range | null | undefined) => {
      const f = flowEl.current, a = article.current
      if (!spreadOn.current || !f || !a || !at || flipping.current) return
      const pw = pageWidth(a), k = sheetOf(f, at as HTMLElement, pw)
      if (k === sheet.current + 1) flip(1, true)
      else if (k !== sheet.current) toSheet(k)
    }
    const onVerse = () => {
      const at = readingAt(), key = at ? `${at.book}.${at.chapter}.${at.verse}` : ''
      if (key === aloudAt.current) return
      aloudAt.current = key
      if (at && at.book === book && at.chapter === chapter) setTimeout(() => follow(document.getElementById('v' + at.verse)), 150)
    }
    const onWord = (e: Event) => follow((e as CustomEvent<Range>).detail)
    addEventListener(LISTEN_EVENT, onVerse)
    addEventListener(WORD_EVENT, onWord)
    return () => { removeEventListener(LISTEN_EVENT, onVerse); removeEventListener(WORD_EVENT, onWord) }
  })

  return (
    <div class={'reader' + (picking ? ' picking' : '')} ref={readerEl} style={!loaded && !error && tall.current ? { minHeight: tall.current + 'px' } : undefined}>
      {error && <div class="center"><p class="muted">{error}</p><p><button onClick={() => setRetry(n => n + 1)}>{t('Try again')}</button></p></div>}
      {!loaded && !error && <p class="muted center wait" style={tall.current ? { position: 'fixed', top: '45%', left: 0, right: 0 } : undefined}>{t('Loading…')}</p>}
      {loaded && rows === 0 && <MissingChapter version={version} bible={primary} book={book} chapter={chapter} verse={target || undefined} parallel={parallel} />}
      {loaded && rows > 0 && target > lastVerse && missClosed !== `${version}/${book}/${chapter}/${target}` && (
        <MissingVerse version={version} book={book} chapter={chapter} verse={target} last={lastVerse} parallel={parallel}
          onClose={() => setMissClosed(`${version}/${book}/${chapter}/${target}`)} />
      )}

      {loaded && rows > 0 && !spread && (
        <article key={`${book}.${chapter}`} ref={article}
          class={`chapter ${settings.layout} cols-${cols}${big ? ' rec' : ''}${mode === 'stack' && peek?.dir === 1 && peek.from === `${book}.${chapter}` ? ' turning' : ''}`} style={{ '--cols': cols }}>
          {page(book, chapter, true)}
        </article>
      )}
      {loaded && rows > 0 && spread && (
        <div class="spread-box">
          <article key={`${book}.${chapter}`} ref={article} class={`chapter ${settings.layout} cols-1 spread${big ? ' rec' : ''}`}>
            <div class="spread-flow" ref={flowEl}>{page(book, chapter, true)}</div>
          </article>
          <div class="leaf-box" ref={leafBox} />
          <div class="spread-fold" aria-hidden="true" />
          <button class="spread-turn back" aria-label={t('Previous')} onClick={() => flip(-1)}><TurnIcon back /></button>
          <button class="spread-turn on" aria-label={t('Next')} onClick={() => flip(1)}><TurnIcon /></button>
        </div>
      )}

      {peek && (
        <div class={'turn-peek' + (mode === 'stack' && peek.dir === 1 ? ' under' : '')} aria-hidden="true">
          <div class="turn-dim" ref={dimEl} style={{ opacity: mode === 'stack' && peek.dir === 1 ? .3 : 0 }} />
          <article ref={peekEl} class={`chapter ${settings.layout} cols-${cols}${big ? ' rec' : ''}${mode === 'stack' && peek.dir === -1 ? ' turning' : ''}`}
            style={{ '--cols': cols, top: peek.top + 'px', left: peek.left + 'px', width: peek.width + 'px', transform: looks(x.current).peek }}>
            {page(peek.b, peek.c, false)}
          </article>
        </div>
      )}

      {/* Only once the chapter is in: on its own, right under the top bar, the
          row of buttons flashed up as a stray bar while the app was starting. */}
      {(loaded || error) && <>
        <nav class="pager">
          <button onClick={() => turn(-1)}><span aria-hidden="true">‹</span> {t('Previous')}</button>
          <button onClick={() => turn(1)}>{t('Next')} <span aria-hidden="true">›</span></button>
        </nav>
        {loaded && rows > 0 && settings.chaptersRead && <ChaptersRead book={book} total={primary?.books[book]?.length ?? 0} />}
        {info && <p class="credit muted small">{info.name}. {info.license}.</p>}
      </>}

      {picked && !defining && !selected.length && !picking && <DefinePill word={picked.word} onDefine={() => {
        setDefining({ word: picked.word, lang: picked.lang ?? byId.get(version)?.lang })
        clicked.drop(); getSelection()?.removeAllRanges()
      }} />}
      {defining && <DefineSheet word={defining.word} lang={dictLangFor(defining.lang)}
        version={versions.find(v => byId.get(v)?.lang === defining.lang) ?? version} onClose={() => setDefining(undefined)} />}
      {lex && <LexiconSheet num={lex} onClose={() => setLex(undefined)} onSearch={n => { setLex(undefined); go(`search?q=${n}&v=${versions.filter(v => byId.get(v)?.strongs).join(',') || 'KJV'}`) }} />}
      {selected.length > 0 && <SelectionBar book={book} chapter={chapter} verses={selected} versions={versions} bibles={bibles} onClose={() => setSelected([])}
        onNote={vs => { barHeld.current = false; setSelected([]); openNote(vs) }}
        onStudy={vs => { barHeld.current = false; setSelected([]); openStudy({ book, chapter, verses: vs, notes: exactNotes(marks, book, chapter, vs) }) }} onPray={vs => { barHeld.current = false; setSelected([]); prayOver({ book, chapter, verses: vs }) }} />}
      {picking && (
        <div class="pick-verse" ref={pickLeave} role="region" aria-label={t('Verses for your prayer')}>
          <p class="pick-head"><span aria-hidden="true">{'🙏' + settings.prayTone} </span>{(picking.circle?.body as { k?: string } | undefined)?.k === 'ask' ? t('Tap verses for your prayer request') : t('Tap verses for your prayer')}</p>
          {picking.verses.length > 0 && <ul class="pick-list">
            {picking.verses.map(x => <li>
              <span>{verseLabel(x)}</span>
              <button class="pick-x" aria-label={t('Take {verse} off', { verse: verseLabel(x) })}
                onClick={() => pickVerses({ ...picking, verses: picking.verses.filter(y => y !== x) })}><CloseIcon size={18} /></button>
            </li>)}
          </ul>}
          <p class="pick-hint muted">{t('Turn the page, or search, to add verses from other chapters and books.')}</p>
          <div class="pick-btns">
            <button class="pick-btn" onClick={pickCancel}>{t('Cancel')}</button>
            <button class="pick-btn primary" onClick={pickDone}>{t('Done')}</button>
          </div>
        </div>
      )}
      {tied && <div class="pick-verse done" ref={tiedLeave} role="status">{tied}</div>}
      {noteFor && <NotesSheet book={book} chapter={chapter} version={version} bible={primary} {...noteFor} dir={info?.rtl ? 'rtl' : 'ltr'} links={links} onGo={x => { setNoteFor(undefined); goNote(x) }}
        text={v => plain(primary?.books[book]?.[chapter - 1]?.[v - 1] ?? '')} onClose={() => setNoteFor(undefined)} />}
      {chapterSheet && (
        <Sheet title={`${t('Your notes')} · ${bookName(book)} ${chapter}`} onClose={() => setChapterSheet(false)}>
          {inChapter.length > 0 && <>
            <h3 class="notes-head">{t('In this chapter')}</h3>
            <NoteCards notes={inChapter} book={book} chapter={chapter} onPick={x => { setChapterSheet(false); toVerse(x.verse); setNoteFor({ verses: x.verses, start: { key: x.key, id: x.id } }) }} />
          </>}
          {elsewhere.length > 0 && <>
            <h3 class="notes-head">{t('From your other notes')}</h3>
            <NoteCards notes={elsewhere} onPick={x => { setChapterSheet(false); goNote(x as LinkedNote) }} />
          </>}
        </Sheet>
      )}
    </div>
  )
}

function headerBottom() {
  return document.querySelector('header.top')?.getBoundingClientRect().bottom ?? 0
}

/** Scrolls so verse `v` sits just under the top bar (verse 1: the top of the page). */
function toVerse(v: number) {
  const el = v > 1 && document.getElementById('v' + v)
  if (!el) return window.scrollTo(0, 0)
  const place = () => window.scrollTo(0, el.getBoundingClientRect().top + scrollY - headerBottom() - 4)
  place()
  // The reading font may still be loading; once it has, line up again
  // (unless you've already scrolled on).
  const y = scrollY
  document.fonts?.ready.then(() => { if (Math.abs(scrollY - y) < 2) place() })
}

export { verseRanges }

// A mouse or trackpad, not a finger.
const fine = typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches

/** What you can do with some verses: marks, the quote and link, copying. */
function useVerseActions(book: string, chapter: number, verses: number[], versions: string[], bibles: Record<string, Bible>) {
  const { marks, setMarks } = useApp()
  const [note, setNote] = useState('')
  const version = versions[0]
  const keys = verses.map(v => markKey(book, chapter, v))
  const ref = `${bookName(book)} ${chapter}:${verseRanges(verses)}`
  const colors = new Set(keys.map(k => marks[k]?.c).filter(Boolean))
  const current = colors.size === 1 && keys.every(k => marks[k]?.c) ? [...colors][0] : undefined
  const allBookmarked = keys.every(k => marks[k]?.b)
  const hasNote = notesCovering(marks, book, chapter, verses[0]).length > 0
  const apply = (patch: { c?: string | null; b?: 1 | null }) => { if (patch.c) { penDown(keys); tally('hl') } if (patch.b === 1) tally('bm'); setMarks(all => {
    const out = { ...all }, t = Date.now()
    for (const key of keys) {
      const next = { ...all[key], t } as Record<string, unknown>
      for (const [k, v] of Object.entries(patch)) { if (v === null) delete next[k]; else next[k] = v }
      if ('c' in patch) delete next.r
      if (patch.c) next.v = version
      out[key] = tidy(next as never)
    }
    return out
  }) }
  const textOf = (b: Bible | undefined) => verses.length === 1
    ? plain(b?.books[book]?.[chapter - 1]?.[verses[0] - 1] ?? '')
    : verses.map(v => { const raw = b?.books[book]?.[chapter - 1]?.[v - 1]; return raw ? `${v} ${plain(raw)}` : '' }).filter(Boolean).join(' ')
  const quote = `${textOf(bibles[version])}\n${ref} (${version})`
  // For someone else: numbered as everyone numbers it, to open in their Bible.
  const std = toStandard(bibles[version], { book, chapter, verses })
  const link = shareLink(`#/${sharedPath(version, std.book, std.chapter, Math.min(...std.verses), Math.max(...std.verses))}`)
  const copy = async (s: string) => {
    try { await copyText(s); setNote(t('Copied')) } catch { setNote(t('Copy failed')) }
  }
  const card = cardLink(SHARE_ORIGIN, version, std.book, std.chapter, Math.min(...std.verses), Math.max(...std.verses))
  return { version, keys, ref, colors, current, allBookmarked, hasNote, apply, textOf, quote, link, card, copy, note, setNote }
}

/** Tells the iPhone, iPad and Mac app which verses are picked, so its own
 *  Copy (Cmd+C) copies them. Does nothing in a browser. */
function toApp(text: string) {
  (window as unknown as { webkit?: { messageHandlers?: { picked?: { postMessage(s: string): void } } } })
    .webkit?.messageHandlers?.picked?.postMessage(text)
}

// Shown while verses are selected: tap more verses to add them, then
// highlight, bookmark, copy, share or compare them together.
function SelectionBar({ book, chapter, verses, versions, bibles, onClose, onNote, onStudy, onPray }: {
  book: string; chapter: number; verses: number[]; versions: string[]; bibles: Record<string, Bible>; onClose: () => void; onNote: (vs: number[]) => void
  /** Note held: the verses go into Study mode, on a new page. */
  onStudy: (vs: number[]) => void
  onPray: (vs: number[]) => void
}) {
  // Hold Note: straight into Study mode with these verses (a tap is the note).
  const noteHold = useRef<{ timer: number; x: number; y: number; done: boolean }>()
  const noteDown = (e: PointerEvent) => {
    if (e.button) return
    clearTimeout(noteHold.current?.timer)
    const h = { timer: 0, x: e.clientX, y: e.clientY, done: false }
    h.timer = window.setTimeout(() => { h.done = true; holdTap(); onStudy(verses) }, 500)
    noteHold.current = h
  }
  const noteMove = (e: PointerEvent) => {
    const h = noteHold.current
    if (h && !h.done && Math.hypot(e.clientX - h.x, e.clientY - h.y) > 10) clearTimeout(h.timer)
  }
  const noteUp = () => { const h = noteHold.current; if (h && !h.done) clearTimeout(h.timer) }
  useEffect(() => () => clearTimeout(noteHold.current?.timer), [])
  const { settings, update, byId, data } = useApp()
  // Just after Try it now: the fingertip taps Listen.
  const listenBtn = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (Date.now() >= glowAudioUntil) return
    glowAudioUntil = 0
    // Once the bar has risen (and lifted the verse into view).
    const id = setTimeout(() => showTapHints([
      ...(listenBtn.current ? [{ el: listenBtn.current, label: t('Only the verses you picked') }] : []),
    ]), 700)
    return () => clearTimeout(id)
  }, [])
  const [compare, setCompare] = useState<Bible[]>()
  const [askUnmark, setAskUnmark] = useState(false)
  // Share: outside the app (the phone's share sheet), or with a circle.
  const [askShare, setAskShare] = useState(false)
  const { version, ref, current, colors, allBookmarked, hasNote, apply, textOf, quote, link, card, copy, note, setNote } = useVerseActions(book, chapter, verses, versions, bibles)
  const spot = { version, lang: byId.get(version)?.lang ?? 'en', book, chapter, verse: Math.min(...verses) }
  // Opened on the verse being read: it is already being read, so no Listen.
  const aloud = readingAloud()
  // One plain text with the link at its end, no separate title or url: the
  // Mac share sheet's Copy pasted the text and the link as two pieces, and
  // showed only the reference and the site, as if one verse went out.
  // With the verse picture sent (below), the share link, whose card shows it.
  // On a phone, Other apps sends the verse as a picture (Instagram,
  // Messages, Save Image…), through the phone's share sheet: the picture
  // ALONE. With the link added, Messages sent two bubbles, the link's card
  // and the picture, the same verse twice (12-07); the picture already says
  // myquietbible.com. Facebook, X and WhatsApp still get the link with its
  // verse-picture card (above them in the Share card).
  const shareOut = () => {
    const to = cardPicture ? cardTo : link
    tally('sh')
    if (picture) return navigator.share({ files: [picture.file] }).catch(() => {})
    return canShare ? share({ text: `${quote}\n${to}` }) : copy(to)
  }

  // The verse as a picture, drawn as the Share card opens so it's ready for
  // the tap (a share sheet opens only straight from a tap), for Other apps on
  // a phone. Facebook, X and WhatsApp open directly, in one tap, with the
  // link whose card shows the verse picture (below): the share sheet lists
  // only installed apps, and no app takes a picture from a web link.
  const [picture, setPicture] = useState<{ file: File; url: string }>()
  const pictureOf = () => ({
    // Just the words, no verse numbers, for a picture.
    words: verses.map(v => plain(bibles[version]?.books[book]?.[chapter - 1]?.[v - 1] ?? '')).filter(Boolean).join(' '),
    reference: ref, bible: byId.get(version)?.name ?? version, rtl: byId.get(version)?.rtl,
  })
  // The link's card shows the verse too (on a phone, a computer or a Mac): a wide
  // picture, sent once to the sync service as the card opens (card.ts), and
  // named on the link (&p=…). Not ready, offline, or refused: the lamp card.
  const [sent, setSent] = useState<{ key: string; id: string }>()
  // Drawn a moment after the verse bar opens (when the phone is idle), so
  // the Share card shows it at once: drawing waits for the fonts and makes a
  // PNG, which was a visible lag on a phone. Only sent once Share is tapped.
  const pictureKey = `${version} ${book} ${chapter} ${verses.join(',')}`
  const [wide, setWide] = useState<{ key: string; blob: Blob; url: string }>()
  useEffect(() => {
    if (!SYNC_URL || (wide && wide.key === pictureKey)) return
    let live = true
    const idle = window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 300))
    const id = setTimeout(() => idle(() => {
      if (!live) return
      drawPicture({ ...pictureOf(), wide: true })
        .then(blob => { if (live) setWide({ key: pictureKey, blob, url: URL.createObjectURL(blob) }) })
        .catch(() => {})
    }), askShare ? 0 : 400)
    return () => { live = false; clearTimeout(id) }
  }, [pictureKey, askShare, !!bibles[version]])
  useEffect(() => () => { if (wide) URL.revokeObjectURL(wide.url) }, [wide])
  const wideNow = wide?.key === pictureKey ? wide : undefined
  // Sent when the Share card opens (not before: each send counts toward a
  // limit), using the picture already drawn.
  const [sendFailed, setSendFailed] = useState(false)
  useEffect(() => {
    if (!askShare || sent?.key === pictureKey || !wideNow || !SYNC_URL || navigator.onLine === false) return
    let live = true
    // Tried again once after a second if the first send doesn't make it.
    const send = (again: boolean): Promise<void> => fetch(`${SYNC_URL}/card`, { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: wideNow.blob })
      .then(r => r.ok ? r.json() as Promise<{ id?: string }> : undefined)
      .catch(() => undefined)
      .then(j => {
        if (!live) return
        if (j?.id && /^[a-f0-9]{32}$/.test(j.id)) setSent({ key: wideNow.key, id: j.id })
        else if (again) return new Promise<void>(ok => setTimeout(ok, 1000)).then(() => live ? send(false) : undefined)
        else setSendFailed(true)
      })
    send(true)
    return () => { live = false }
  }, [askShare, wideNow])
  // Shown small above the apps: what their card will show. Its room is kept
  // from the start so nothing jumps; hidden when it can't go out.
  const cardPicture = sent?.key === pictureKey ? sent.id : undefined
  const showPreview = !!SYNC_URL && navigator.onLine !== false && !sendFailed
  const cardTo = cardPicture ? `${card}&p=${cardPicture}` : card
  // Facebook, X and WhatsApp wait (dimmed, a bar filling under the picture)
  // until the picture is sent: tapped sooner, the link went out without it
  // and the post showed the lamp card. If it can't go in 12 s (very poor
  // signal), they go with the lamp card rather than never.
  const [gaveUp, setGaveUp] = useState(false)
  useEffect(() => {
    if (!askShare) return
    const id = setTimeout(() => setGaveUp(true), 12000)
    return () => clearTimeout(id)
  }, [askShare])
  const waiting = askShare && showPreview && !cardPicture && !gaveUp
  useEffect(() => {
    if (!askShare || picture || !sheetHasApps()) return
    let live = true
    drawPicture(pictureOf()).then(b => {
      const file = new File([b], pictureName(`${ref} (${version})`), { type: 'image/png' })
      if (live && canSharePicture(file)) setPicture({ file, url: URL.createObjectURL(file) })
    }).catch(() => {})
    return () => { live = false }
  }, [askShare])
  useEffect(() => () => { if (picture) URL.revokeObjectURL(picture.url) }, [picture])
  // Cmd+C / Ctrl+C copies the picked verses, like the Copy button, unless
  // you're typing somewhere or have dragged over some words to copy them.
  const copyNow = useRef(() => {}); copyNow.current = () => copy(quote)
  const quoteNow = useRef(quote); quoteNow.current = quote
  useEffect(() => toApp(quote), [quote])
  const copied = () => setNote(t('Copied'))
  // Not while typing in a field or note, or with some words dragged over.
  const ours = (target: EventTarget | null) => {
    const el = target instanceof Element ? target : null
    if (el?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return false
    return !getSelection()?.toString().trim()
  }
  useEffect(() => {
    document.body.classList.add('selecting')
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'c') {
        if (!ours(e.target)) return
        e.preventDefault(); copyNow.current()
      }
    }
    // The Mac and iPad apps (and Safari's Edit menu) send Cmd+C to the menu's
    // Copy, not to the page, and grey it out when no words are selected.
    // Cancelling "beforecopy" turns that Copy on; "copy" then fills the
    // clipboard with the picked verses.
    const onBefore = (e: Event) => { if (ours(e.target)) e.preventDefault() }
    const onCopy = (e: ClipboardEvent) => {
      if (!ours(e.target) || !e.clipboardData) return
      e.clipboardData.setData('text/plain', quoteNow.current); e.preventDefault(); copied()
    }
    // In the iPhone, iPad and Mac app, the app's own Copy does it (Cmd+C).
    const onNative = () => copied()
    addEventListener('quietbible:copied', onNative)
    addEventListener('keydown', onKey)
    document.addEventListener('beforecopy', onBefore)
    document.addEventListener('copy', onCopy)
    return () => {
      document.body.classList.remove('selecting'); removeEventListener('keydown', onKey)
      document.removeEventListener('beforecopy', onBefore); document.removeEventListener('copy', onCopy)
      removeEventListener('quietbible:copied', onNative); toApp('')
    }
  }, [])

  // This bar never covers the verses it is for. A verse tapped low on the
  // screen is lifted clear of it, never so far that its top goes under the
  // top bar (as always). Where that can't be done (the open book doesn't
  // scroll; a short screen on its side has no room to lift), the bar moves
  // instead: to the top of the screen, or over the other page of the book.
  const bar = useRef<HTMLDivElement>(null)
  const barLeave = useLeave(bar)
  const had = useRef<number[]>([])
  useLayoutEffect(() => {
    const place = (again = false) => {
      const el = bar.current
      if (!el) return
      // The picked verses as they show now (in the open book, the pages out of sight don't count).
      // On a page that scrolls, only the verses just tapped: adding one to
      // those picked doesn't move the page for the others.
      const book = document.querySelector('.reader article.chapter.spread')
      const fresh = verses.filter(v => !had.current.includes(v))
      had.current = verses
      // Already moved to the top of a page that scrolls: it stays there while verses are added.
      if (!book && !again && fresh.length < verses.length && el.classList.contains('top')) return
      el.classList.remove('top')
      el.style.cssText = ''
      const rects: DOMRect[] = []
      for (const v of book || again ? verses : fresh) for (const r of document.getElementById('v' + v)?.getClientRects() ?? []) {
        if (r.width && r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight) rects.push(r)
      }
      if (!rects.length) return
      const top = Math.min(...rects.map(r => r.top)), bottom = Math.max(...rects.map(r => r.bottom))
      const b = el.getBoundingClientRect(), gap = 8
      if (bottom + gap <= b.top) return
      const head = Math.max(document.querySelector('header.top')?.getBoundingClientRect().bottom ?? 0, 0)
      const up = head + gap
      const toTop = () => { el.classList.add('top'); el.style.setProperty('--selbar-top', up + 'px') }
      if (book) {
        // The open book doesn't scroll, so the bar goes where it covers
        // nothing picked: the top of the screen, or over the page the verse
        // isn't on (bottom, then top). With verses picked all over both
        // pages, where it covers the least.
        const mid = innerWidth / 2, w = Math.min(mid - 18, b.width)
        const sides = w >= 300 ? [(mid - w) / 2, mid + (mid - w) / 2] : []
        const spots = [{ x: b.left, w: b.width, y: up }, ...sides.flatMap(x => [{ x, w, y: b.top }, { x, w, y: up }])]
        // How much of the picked lines a bar there would cover.
        const covered = (s: { x: number; w: number; y: number }) => rects.reduce((n, r) =>
          n + Math.max(0, Math.min(r.right, s.x + s.w) - Math.max(r.left, s.x)) * Math.max(0, Math.min(r.bottom + gap, s.y + b.height) - Math.max(r.top - gap, s.y)), 0)
        let best = { x: b.left, w: b.width, y: b.top }, least = covered(best)
        for (const s of spots) { const n = covered(s); if (n < least) { best = s; least = n } if (!n) break }
        if (best.y !== b.top) toTop()
        if (best.x !== b.left) { el.style.width = best.w + 'px'; el.style.left = best.x + 'px'; el.style.transform = 'none' }
        return
      }
      const above = top >= up + b.height + gap
      // A page that scrolls: the verse is lifted clear, as before; on a short
      // screen as far as just under the top bar when that's what it takes.
      const over = bottom + 16 - b.top, room = top - up
      const lift = over <= top - 90 ? over : bottom + gap - b.top <= room ? Math.min(over, room) : 0
      const below = document.documentElement.scrollHeight - innerHeight - scrollY
      if (lift && lift <= below + 1) { window.scrollBy({ top: lift, behavior: 'smooth' }); return }
      // No room to lift it (the end of the page): the bar goes above it instead.
      if (above) return toTop()
      // A verse taller than the room there is: its beginning shows.
      window.scrollBy({ top: Math.min(over, room), behavior: 'smooth' })
    }
    place()
    const again = () => place(true)
    addEventListener('resize', again)
    addEventListener('quietbible:page', again)
    return () => { removeEventListener('resize', again); removeEventListener('quietbible:page', again) }
  }, [verses.join()])

  const showCompare = () => {
    const ids = settings.myVersions.filter(id => byId.get(id)?.books.includes(book))
    Promise.all(ids.map(id => data.bible(id, settings.strongs && !!byId.get(id)?.strongsFile))).then(setCompare)
  }

  return (
    <>
      <div class="selbar" ref={barLeave} role="toolbar" aria-label={t('{ref} selected', { ref })}>
        <div class="selbar-head">
          <strong>{ref}</strong>
          {/* While reading aloud a tap on another verse reads from there, so the hint would mislead. */}
          <span class="muted small">{verses.length > 1 ? tn(verses.length, '{n} verse', '{n} verses') : aloud ? '' : t('Tap more verses to add them')}</span>
          <span class="spacer" />
          <button class="close-btn" aria-label={t('Clear selection')} onClick={onClose}><CloseIcon size={22} /></button>
        </div>
        <div class="swatches" role="radiogroup" aria-label={t('Highlight color')}>
          {colorsByUse(settings.recentColors, undefined, current).map(p => (
            <button role="radio" aria-checked={current === p.color} aria-label={t(p.name)} class={'swatch' + (current === p.color ? ' on' : '')}
              style={{ background: p.color }} onClick={() => { if (current !== p.color) update({ recentColors: afterUsing(settings.recentColors, p.color) }); apply({ c: current === p.color ? null : p.color }); onClose() }}>
              {current === p.color && <CheckMark />}
            </button>
          ))}
          {colors.size > 0 && <button class="swatch none" aria-label={t('Remove highlight')} onClick={() => { apply({ c: null }); onClose() }}>✕</button>}
        </div>
        {askUnmark ? <div class="confirm-card selbar-ask" role="alertdialog" aria-labelledby="unmark-title">
          <p id="unmark-title" class="confirm-title"><strong>{t('Remove this bookmark?')}</strong></p>
          {/* The way out on the left, outlined; Keep bold on the right: as for anything deleted. */}
          <div class="confirm-buttons sure">
            <button class="sure-del" onClick={() => { apply({ b: null }); onClose() }}>{t('Remove bookmark')}</button>
            <button class="sure-keep" onClick={() => setAskUnmark(false)}>{t('Keep')}</button>
          </div>
        </div> : askShare ? <div class="confirm-card selbar-ask" role="alertdialog" aria-labelledby="share-title">
          <p id="share-title" class="confirm-title"><strong>{t('Share {ref}', { ref })}</strong></p>
          {/* What the apps get: the verse as a picture. */}
          {showPreview && <div class="share-picture">{wideNow && <img src={wideNow.url} alt="" />}
            <span class={`share-bar${waiting ? '' : ' done'}`} aria-hidden="true"><span /></span></div>}
          {/* One tap to the apps people share verses to, then the phone's own
              Share (smaller) for every other app. Plain links: the phone opens
              the app if it's there, the website if not. */}
          <div class={`share-apps${waiting ? ' share-wait' : ''}`} aria-busy={waiting}>
            {/* Facebook takes only the link, so the words go to the clipboard
                too, to paste into the post. */}
            <a href={facebookUrl(cardTo)} target="_blank" rel="noopener" onClick={() => { tally('sh'); copyText(quote).catch(() => {}); onClose() }}>
              <FacebookIcon size={40} /><span>Facebook</span></a>
            <a href={xUrl(textOf(bibles[version]), `${ref} (${version})`, cardPicture ? cardTo : link)} target="_blank" rel="noopener" onClick={() => { tally('sh'); onClose() }}>
              <XIcon size={40} /><span>X</span></a>
            <a href={whatsappUrl(textOf(bibles[version]), `${ref} (${version})`, cardPicture ? cardTo : link)} target="_blank" rel="noopener" onClick={() => { tally('sh'); onClose() }}>
              <WhatsAppIcon size={40} /><span>WhatsApp</span></a>
          </div>
          <div class="confirm-buttons selbar-share">
            {inCircles() && <button onClick={() => { shareWithCircle({ verse: { book, chapter, verses }, version, text: textOf(bibles[version]) }); onClose() }}>
              <CircleIcon size={22} /><span>{t('With a circle')}</span></button>}
            <div class="share-small">
              <button onClick={() => { setAskShare(false); shareOut() }}>
                {canShare ? <ShareIcon size={20} /> : <LinkIcon size={20} />}<span>{canShare ? t('Other apps') : t('Copy a link')}</span></button>
              <button class="selbar-cancel" onClick={() => setAskShare(false)}>{t('Cancel')}</button>
            </div>
          </div>
          <p class="muted small share-paste">{t('Facebook takes only the link, so the verse is copied too: paste it into your post.')}</p>
        </div> : <>
          <div class="actions">
            <button class={allBookmarked ? 'on' : ''} aria-pressed={allBookmarked} onClick={() => { if (allBookmarked) setAskUnmark(true); else { apply({ b: 1 }); onClose() } }}>
              <BookmarkIcon size={22} class="bm-icon" filled={allBookmarked} /><span>{allBookmarked ? t('Saved') : t('Bookmark')}</span>
            </button>
            <button class={'note-btn' + (hasNote ? ' on' : '')} onPointerDown={noteDown as never} onPointerMove={noteMove as never} onPointerUp={noteUp} onPointerCancel={noteUp} onPointerLeave={noteUp}
              onContextMenu={e => e.preventDefault()} onClick={() => { if (!noteHold.current?.done) onNote(verses) }}><NoteIcon size={22} /><span>{t('Note')}</span></button>
            {/* Listen: from the first verse picked, it reads on (chapter after
                chapter) until you stop it, the words lighting up (11-28: Read
                along moved here from the search bar). With no voice for this
                Bible, or "No voice" ticked, it's Read along: the highlight
                moves through the words by itself. */}
            {!aloud && <button ref={listenBtn} onClick={() => { startListening({ ...spot, verse: Math.min(...verses) }, bibles[version]); onClose() }}>
              {canHear(version, spot.lang) && !settings.readSilent
                ? <><SpeakerIcon size={22} /><span>{t('Listen')}</span></>
                : <><ReadIcon size={22} /><span>{t('Read along')}</span></>}</button>}
            <button onClick={() => copy(quote)}><CopyIcon size={22} /><span>{t('Copy')}</span></button>
            <button onClick={showCompare}><CompareIcon size={22} /><span>{t('Compare')}</span></button>
            {/* Share last: it closes the row like a button of its own. */}
            <button onClick={() => setAskShare(true)}><ShareIcon size={22} /><span>{t('Share')}</span></button>
          </div>
          {/* Pray from this verse. (Read along lives in the search bar: while it
              reads, tapping a verse reads on from there.) */}
          <div class="selbar-big">
            <button class="selbar-pray-btn" onClick={() => onPray(verses)}><span class="selbar-pray" aria-hidden="true">{'🙏' + settings.prayTone}</span><span>{t('Pray')}</span></button>
          </div>
        </>}
        {note && <p class="muted small selbar-note">{note}</p>}
      </div>
      {compare && (
        <Sheet title={ref} onClose={() => setCompare(undefined)}>
          <dl class="compare">
            {compare.map(b => (
              <>
                <dt>{b.id} <span class="muted small">{byId.get(b.id)?.name}</span></dt>
                <dd dir={byId.get(b.id)?.rtl ? 'rtl' : 'ltr'}>{textOf(b) || <span class="muted">—</span>}</dd>
              </>
            ))}
          </dl>
        </Sheet>
      )}
    </>
  )
}

/** The words of the notes written on exactly these verses, oldest first:
 *  what goes with them into Study mode. */
function exactNotes(marks: Marks, book: string, chapter: number, vs: number[]): string[] {
  const want = [...vs].sort((a, b) => a - b).join()
  return vs.length ? notesCovering(marks, book, chapter, Math.min(...vs)).filter(x => [...x.verses].sort((a, b) => a - b).join() === want).map(x => x.n).filter(n => n?.trim()) : []
}

/** Whether a study page was started from these verses ("Continue in Study
 *  mode"). Study pages load only to answer it, after the sheet is up. */
function useStudyPageFor(book: string, chapter: number, vs: number[]) {
  const [has, setHas] = useState(false)
  const key = vs.join()
  useEffect(() => {
    let live = true
    import('./lib/study').then(async m => {
      const sorted = [...vs].sort((a, b) => a - b)
      const list = await m.studyPages.list()
      if (live) setHas(!!m.pageFor(list, m.passageKey(book, chapter, sorted), m.passageTitle(book, chapter, sorted), `${book}.${chapter}`))
    }).catch(() => {})
    return () => { live = false }
  }, [book, chapter, key])
  return has
}

export interface NotesTarget {
  /** the verses the sheet is about; a new note covers these */
  verses: number[]
  /** open straight to a new note, or to one note by id (on `key`) */
  start?: 'new' | { key: string; id: string }
}

/** Notes on a verse or a passage: a list of them with "Add note", and the
 *  editor for one note. The verses are shown above as a reminder. Notes are
 *  saved as you type. A sheet opened straight to one note closes when you're
 *  done with it; opened on the list, it goes back to the list. */
export function NotesSheet({ book, chapter, version, bible, verses, start, text, dir, links, onGo, onClose }: NotesTarget & {
  book: string; chapter: number; version?: string; bible?: Bible; text: (v: number) => string; dir?: 'rtl' | 'ltr'; links?: NoteLinks; onGo?: (x: LinkedNote) => void; onClose: () => void
}) {
  const { marks, settings } = useApp()
  // A note goes out as it is, with the verses it's on: to other apps, or
  // to your circle.
  const share = (vs: number[]): NoteToShare => ({ book, chapter, verses: vs, version: version ?? settings.version, bible })
  const list = verses.length === 1
    ? notesCovering(marks, book, chapter, verses[0])
    : notesCovering(marks, book, chapter, verses[0]).filter(x => x.verses.join() === verses.join())
  const fresh = () => ({ key: markKey(book, chapter, verses[0]), id: newNoteId(), verses })
  const [editing, setEditing] = useState<{ key: string; id: string; verses: number[] } | undefined>(() => {
    if (start === 'new' || !list.length) return fresh()
    if (start) return { ...start, verses: list.find(x => x.id === start.id)?.verses ?? verses }
  })
  const fromList = useRef(!editing)
  const ref = (vs: number[]) => `${bookName(book)} ${chapter}:${verseRanges(vs)}`
  // Under the verses: take them, with the note's words, into Study mode:
  // on the page they started before, or a new page of their own.
  const shownVerses = editing?.verses ?? verses
  const hasPage = useStudyPageFor(book, chapter, shownVerses)
  const passage = (vs: number[]) => (draft?: string) => <>
    <Passage verses={vs} text={text} dir={dir} />
    <button class="link note-study" onClick={() => {
      const notes = draft !== undefined ? [draft] : exactNotes(marks, book, chapter, vs)
      onClose(); openStudy({ book, chapter, verses: vs, notes })
    }}><StudyIcon size={20} /><span>{hasPage ? t('Continue in Study mode') : t('Open in Study mode')}</span></button>
  </>
  const done = () => fromList.current ? setEditing(undefined) : onClose()
  return (
    <Sheet title={editing ? `${t('Note')} · ${ref(editing.verses)}` : `${list.length > 1 ? t('Notes') : t('Note')} · ${ref(verses)}`} onClose={onClose}>
      {editing ? <NoteEditor key={editing.id} at={editing.key} id={editing.id} verses={editing.verses} passage={passage(editing.verses)} onDone={done} share={share(editing.verses)} /> : <>
      {passage(verses)()}
      <ul class="note-list">
        {list.map(x => (
          <li><button class="note-card" onClick={() => setEditing(x)}>
            <span class="nc-meta muted small">
              {x.verses.join() !== verses.join() && <strong>{ref(x.verses)} · </strong>}
              {new Date(x.c).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: new Date(x.c).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })}
            </span>
            <span class="nc-text">{x.n}</span>
          </button></li>
        ))}
      </ul>
      <div class="row">
        <button class="primary" onClick={() => setEditing(fresh())}>+ {t('Add note')}</button>
      </div>
      {links && onGo && (() => {
        const more = related(links, book, chapter, list, verses)
        return more.length > 0 && <>
          <h3 class="notes-head">{t('Also in your notes')}</h3>
          <NoteCards notes={more} onPick={x => onGo(x as LinkedNote)} />
        </>
      })()}
      </>}
    </Sheet>
  )
}

/** Notes as cards: where each one is (when not obvious) and its text. */
function NoteCards({ notes, book, chapter, onPick }: {
  notes: (FoundNote & { book?: string; chapter?: number; why?: string })[]; book?: string; chapter?: number; onPick: (x: FoundNote) => void
}) {
  return (
    <ul class="note-list">
      {notes.map(x => (
        <li><button class="note-card" onClick={() => onPick(x)}>
          <span class="nc-meta muted small">
            <strong>{x.book && (x.book !== book || x.chapter !== chapter)
              ? `${bookName(x.book)} ${x.chapter}:${verseRanges(x.verses)}`
              : `${x.verses.length > 1 ? t('Verses') : t('Verse')} ${verseRanges(x.verses)}`}</strong>
            {x.why && ` · ${x.why}`}
          </span>
          <span class="nc-text">{x.n}</span>
        </button></li>
      ))}
    </ul>
  )
}

/** The verses a note is about, as a quiet quote. A long passage is folded
 *  to its first lines; tap to see it all. */
function Passage({ verses, text, dir }: { verses: number[]; text: (v: number) => string; dir?: 'rtl' | 'ltr' }) {
  const [full, setFull] = useState(false)
  const shown = verses.map(v => [v, text(v)] as const).filter(([, s]) => s)
  if (!shown.length) return null
  const long = shown.length > 3 || shown.reduce((n, [, s]) => n + s.length, 0) > 420
  return (
    <figure class={'note-passage' + (long && !full ? ' folded' : '')} dir={dir}>
      <blockquote>
        {shown.map(([v, s]) => <span class="np-verse">{verses.length > 1 && <sup>{v}</sup>}{s} </span>)}
      </blockquote>
      {long && <button class="link np-more" onClick={() => setFull(f => !f)} aria-expanded={full}>
        {full ? t('Show less') : shown.length > 1 ? t('Show all {n} verses', { n: shown.length }) : t('Show all of the verse')}</button>}
    </figure>
  )
}

/** Write, edit or delete one note (on the mark `at`). */
function NoteEditor({ at: markK, id, verses, passage, onDone, share }: {
  at: string; id: string; verses: number[]
  /** The verses, and the way into Study mode taking the words being written. */
  passage: (draft: string) => ComponentChildren
  onDone: () => void; share: NoteToShare
}) {
  const { marks, setMarks } = useApp()
  const initial = marks[markK]?.ns?.[id]?.n ?? ''
  const [draft, setDraft] = useState(initial)
  const area = useRef<HTMLTextAreaElement>(null)
  const saved = useRef(initial)
  // Emptying the box never deletes a note by itself (a slip of select-all,
  // say): only "Delete note", confirmed, does.
  const save = (s: string, remove = false) => {
    if (s.trim() === saved.current.trim()) return
    if (!s.trim() && !remove) return
    if (!saved.current.trim()) tally('nt')
    saved.current = s
    setMarks(m => setNote(m, markK, id, s, undefined, verses))
  }
  useEffect(() => { if (!draft) area.current?.focus() }, [])
  // The box grows with the note and the line being typed stays in view
  // above the keyboard, also once the keyboard has finished coming up.
  useLayoutEffect(() => { const a = area.current; if (a) { grow(a); keepCaretInView(a) } }, [draft])
  useEffect(() => {
    const vv = window.visualViewport
    let raf = 0
    const fit = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { const a = area.current; if (a) { grow(a); keepCaretInView(a) } }) }
    // Once the sheet is on screen, size the box to the note already written.
    fit()
    vv?.addEventListener('resize', fit)
    return () => { cancelAnimationFrame(raf); vv?.removeEventListener('resize', fit) }
  }, [])
  useEffect(() => { const timer = setTimeout(() => save(draft), 600); return () => clearTimeout(timer) }, [draft])
  // Switching away (or an app update reloading the page) mustn't lose the
  // last words typed.
  const [asking, setAsking] = useState(false)
  // Share: where to (in a circle), and what happened (copied, with no share sheet).
  const [sharing, setSharing] = useState(false)
  const [shareMsg, setShareMsg] = useState('')
  const latest = useRef(draft)
  latest.current = draft
  useEffect(() => {
    const flush = (e: Event) => { if (e.type === 'pagehide' || document.visibilityState !== 'visible') save(latest.current) }
    document.addEventListener('visibilitychange', flush)
    addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', flush); removeEventListener('pagehide', flush)
      // Closing the sheet, or going back to the list, keeps what was typed.
      save(latest.current)
    }
  }, [])
  return (
    <>
      {passage(draft)}
      <textarea ref={area} class="note-text" rows={6} placeholder={verses.length > 1 ? t('Write a note on these verses…') : t('Write a note on this verse…')} value={draft}
        onInput={e => setDraft((e.target as HTMLTextAreaElement).value)} />
      <div class="note-actions">
        {asking ? <div class="confirm-card danger" role="alertdialog" aria-labelledby="del-note">
          <p id="del-note" class="confirm-title"><strong>{t('Delete this note?')}</strong></p>
          <p>{t('It can’t be brought back.')}</p>
          <div class="confirm-buttons sure">
            <button class="sure-del" onClick={() => { latest.current = ''; save('', true); onDone() }}>{t('Delete note')}</button>
            <button class="sure-keep" onClick={() => setAsking(false)}>{t('Keep')}</button>
          </div>
        </div> : sharing ? <NoteShareCard note={draft} what={share} onClose={() => setSharing(false)} /> : <div class="row">
          <button class="primary" onClick={onDone}>{t('Done')}</button>
          {draft.trim() && <button onClick={() => { save(draft); setShareMsg(''); startNoteShare(draft, share, () => setSharing(true), setShareMsg) }}><ShareIcon size={18} /> {t('Share')}</button>}
          {saved.current && <button onClick={() => setAsking(true)}>{t('Delete note')}</button>}
        </div>}
        {shareMsg && !sharing && <p class="muted small" role="status">{shareMsg}</p>}
      </div>
    </>
  )
}

/** The tick on the color a verse already has: big and dark, easy to spot. */
export const CheckMark = () => <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M4.5 12.5l5 5L19.5 7" fill="none" stroke="#1a1a1a" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
