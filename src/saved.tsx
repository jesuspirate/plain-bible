// Your highlights, notes and bookmarks, each on its own tab, shown in the
// version you read, the most recent first (Bible order one tap away).
import { ComponentChildren } from 'preact'
import { tally } from './lib/tally'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Bible } from './lib/data'
import { afterUsing, colorsByUse, compareKeys, hasContent, Mark, Marks, notesOf, PALETTE, parseKey, tidy } from './lib/marks'
import { CheckMark, NotesSheet, NotesTarget, verseRanges } from './reader'
import { BookmarkIcon, EditIcon, HighlightIcon, NoteIcon, ShareIcon, StudyIcon, TrashIcon } from './icons'
import { afterOut, NoteShareCard, sendTextOut, startNoteShare } from './noteshare'
import { bookName } from './lib/books'
import { plain } from './lib/text'
import { inMacApp } from './lib/install'
import { openStudy, readPath, useApp } from './state'
import type { StudyPage } from './lib/study'
import { locale, N_, t } from './i18n'

const PAGE = 60
/** How many cards the lists beside yours show, ready to slide in. */
const PEEK = 12
const TAB = 'plain-bible:saved-tab'
type Tab = 'highlights' | 'notes' | 'study' | 'bookmarks'
const ALL: readonly Tab[] = ['highlights', 'notes', 'study', 'bookmarks']

/** Verses next to each other in one color read as one highlight. */
interface Run { keys: string[]; book: string; chapter: number; verses: number[]; color: string; t: number }
function runsOf(keys: string[], marks: Marks): Run[] {
  const out: Run[] = []
  for (const k of keys) {
    const c = marks[k].c
    if (!c) continue
    const r = parseKey(k), last = out[out.length - 1]
    if (last && last.book === r.book && last.chapter === r.chapter && last.color === c && last.verses[last.verses.length - 1] === r.verse - 1) {
      last.keys.push(k); last.verses.push(r.verse); last.t = Math.max(last.t, marks[k].t)
    } else out.push({ keys: [k], book: r.book, chapter: r.chapter, verses: [r.verse], color: c, t: marks[k].t })
  }
  return out
}

/** Bookmarks on verses next to each other read as one passage (Romans
 *  8:24–26), whenever each was made. Its time is its newest verse's. */
interface BmRun { keys: string[]; book: string; chapter: number; verses: number[]; t: number }
export function bookmarkRuns(keys: string[], marks: Marks): BmRun[] {
  const out: BmRun[] = []
  for (const k of keys) {
    if (!marks[k].b) continue
    const r = parseKey(k), last = out[out.length - 1]
    if (last && last.book === r.book && last.chapter === r.chapter && last.verses[last.verses.length - 1] === r.verse - 1) {
      last.keys.push(k); last.verses.push(r.verse); last.t = Math.max(last.t, marks[k].t)
    } else out.push({ keys: [k], book: r.book, chapter: r.chapter, verses: [r.verse], t: marks[k].t })
  }
  return out
}

/** Lower case and without accents, so "priere" finds "Prière". */
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')

/** With `onImport`, it's a page of Settings: no title of its own, and the
 *  import link opens Your data there. */
export function Saved({ onImport }: { onImport?: () => void } = {}) {
  const { marks, setMarks, settings, update, data, byId } = useApp()
  const [bible, setBible] = useState<Bible>()
  // The version isn't on the device and there's no connection to fetch it.
  const [missing, setMissing] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  const [editing, setEditing] = useState<NotesTarget & { key: string }>()
  // The highlight whose colors are open.
  const [recolor, setRecolor] = useState<string>()
  const [color, setColor] = useState('all')
  const [find, setFind] = useState('')
  const [recent, setRecent] = useState(true)
  // What was just removed, to put back.
  const [undo, setUndo] = useState<{ what: string; before: Marks }>()
  const [askBm, setAskBm] = useState<string>()
  // The note being shared: asking where to (in a circle), or what happened.
  const [shared, setShared] = useState<{ at: string; msg?: string }>()
  const version = settings.version
  const rtl = byId.get(version)?.rtl ? 'rtl' as const : 'ltr' as const
  useEffect(() => { document.title = t('Saved') + ' · My Quiet Bible'; setMissing(false); data.bible(version).then(setBible, () => setMissing(true)) }, [version])

  const keys = useMemo(() => Object.keys(marks).filter(k => hasContent(marks[k])).sort(compareKeys), [marks])
  const runs = useMemo(() => runsOf(keys, marks), [keys])
  const notes = useMemo(() => keys.flatMap(key => {
    const r = parseKey(key)
    return notesOf(marks[key]).map(x => ({ ...x, key, book: r.book, chapter: r.chapter, verses: x.v ?? [r.verse] }))
  }), [keys])
  const bookmarks = useMemo(() => bookmarkRuns(keys, marks), [keys])
  // Study pages are notes too: listed first under Notes, each opening in
  // study mode. Their code loads only once Saved is open.
  const [studies, setStudies] = useState<StudyPage[]>([])
  const studyLib = useRef<typeof import('./lib/study')>()
  useEffect(() => {
    let live = true
    const load = () => studyLib.current?.studyPages.list().then(l => { if (live) setStudies(l) }).catch(() => {})
    import('./lib/study').then(m => { studyLib.current = m; load(); addEventListener(m.STUDY_EVENT, load) }).catch(() => {})
    return () => { live = false; if (studyLib.current) removeEventListener(studyLib.current.STUDY_EVENT, load) }
  }, [])
  const counts: Record<Tab, number> = { highlights: runs.length, notes: notes.length, study: studies.length, bookmarks: bookmarks.length }
  // Study pages get their own tab once there is one; until then, the usual three.
  const tabList = useRef<readonly Tab[]>(ALL)
  tabList.current = studies.length ? ALL : ALL.filter(x => x !== 'study')
  const TABS = tabList.current

  const [tab, setTabState] = useState<Tab>(() => {
    let last: string | null = null
    try { last = localStorage.getItem(TAB) } catch { /* private mode */ }
    // Open on the tab you used last, if it still has something in it.
    if (ALL.includes(last as Tab) && counts[last as Tab]) return last as Tab
    return ALL.find(x => counts[x]) ?? 'highlights'
  })
  // Study pages load a moment after Saved opens: come back to their tab if you left Saved on it.
  const studyBack = useRef(false)
  useEffect(() => {
    if (studyBack.current || !studies.length) return
    studyBack.current = true
    try { if (localStorage.getItem(TAB) === 'study') setTabState('study') } catch { /* private mode */ }
  }, [studies.length])
  const shownTab = tab === 'study' && !studies.length ? 'notes' : tab
  const setTab = (to: Tab) => {
    setTabState(to); setLimit(PAGE); setRecolor(undefined); setUndo(undefined); setFind('')
    try { localStorage.setItem(TAB, to) } catch { /* private mode */ }
  }

  // The three lists lie side by side in a row that scrolls sideways, and
  // snaps to one list at a time. The phone itself moves the row with the
  // finger, carries a flick on and settles it, the same way it scrolls
  // anything, so a slow drag can never stall half way. The tab lights up as
  // a list passes half way, and becomes yours once the row comes to rest.
  // Trackpad swipes and tab taps scroll the same row. Up and down stays the
  // page's scroll.
  const root = useRef<HTMLDivElement>(null), row = useRef<HTMLDivElement>(null), tabBar = useRef<HTMLDivElement>(null)
  // How far down the list beside was drawn, to keep it in place once it's yours.
  const landed = useRef<number>()
  const nowTab = useRef(tab)
  nowTab.current = tab
  /** What scrolls the lists up and down: the Settings sheet, or the page. */
  const scroller = (): HTMLElement => {
    for (let x = root.current?.parentElement; x; x = x.parentElement) {
      const o = getComputedStyle(x).overflowY
      if ((o === 'auto' || o === 'scroll') && x.scrollHeight > x.clientHeight) return x
    }
    return document.scrollingElement as HTMLElement
  }
  /** Before the row moves: the lists beside are drawn level with the top
   *  of what you see (far down a long list the next one still comes in from
   *  its top), and tall enough to fill the screen. */
  const ready = () => {
    const r = row.current
    if (!r || r.classList.contains('moving')) return
    const sc = scroller(), page = sc === document.scrollingElement
    // Below the bar that stays at the top: the app's, or the sheet's own.
    const bar = page ? document.querySelector('header.top') : sc.querySelector('.settings-head')
    const top = Math.max(0, page ? 0 : sc.getBoundingClientRect().top, bar?.getBoundingClientRect().bottom ?? 0)
    const y = Math.max(0, Math.round(top - r.getBoundingClientRect().top))
    r.style.setProperty('--peek-y', y + 'px')
    r.style.setProperty('--room', y + innerHeight + 'px')
    r.classList.add('moving')
  }
  const rest = () => {
    const r = row.current
    if (!r) return
    r.classList.remove('moving'); r.style.removeProperty('--peek-y'); r.style.removeProperty('--room')
  }
  /** No sideways swipe with a mouse or trackpad (a computer, the Mac app):
   *  there the row of lists is a plain box, not a scroller, so nothing can
   *  swallow the first click; the tabs alone change the list. */
  const [still] = useState(() => inMacApp() || matchMedia('(hover: hover) and (pointer: fine)').matches)
  const pick = (to: Tab) => {
    const r = row.current, el = r?.children[TABS.indexOf(to)] as HTMLElement | undefined
    if (!r || !el || to === tab) return
    if (still) return setTab(to)
    ready()
    r.scrollTo({ left: el.offsetLeft - (r.firstElementChild as HTMLElement).offsetLeft, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }
  // The row shows your list: at first, and after a tab changes.
  useLayoutEffect(() => {
    const r = row.current, y = landed.current
    landed.current = undefined
    if (!r) return
    rest()
    const at = (r.children[TABS.indexOf(tab)] as HTMLElement | undefined)?.offsetLeft ?? 0
    const first = (r.firstElementChild as HTMLElement | null)?.offsetLeft ?? 0
    r.scrollLeft = at - first
    // The list that slid in was drawn level with the top of the view: keep it
    // just where it is now that it's the list on the page.
    if (y) scroller().scrollTop -= y
  }, [tab, !keys.length, !studies.length])
  useEffect(() => {
    const r = row.current
    if (!r || still) return
    let touching = 0, timer = 0
    const step = () => { const a = r.children[0] as HTMLElement, b = r.children[1] as HTMLElement | undefined; return b ? b.offsetLeft - a.offsetLeft : r.clientWidth }
    const index = () => Math.max(0, Math.min(tabList.current.length - 1, Math.round(r.scrollLeft / step())))
    const light = (i: number) => tabBar.current?.querySelectorAll('[role="tab"]').forEach((b, j) => b.classList.toggle('on', j === i))
    /** The row has come to rest on a list: it becomes yours. */
    const settle = () => {
      clearTimeout(timer)
      if (touching) return
      const i = index()
      // Still gliding to its place.
      if (Math.abs(r.scrollLeft - i * step()) > 2) { timer = window.setTimeout(settle, 120); return }
      const to = tabList.current[i]
      if (to === nowTab.current) { rest(); light(i); return }
      landed.current = parseFloat(r.style.getPropertyValue('--peek-y')) || 0
      setTab(to)
    }
    const onScroll = () => {
      ready()
      light(index())
      clearTimeout(timer)
      timer = window.setTimeout(settle, 140)
    }
    // Not ready() here: changing the lists' size under a finger that only
    // taps makes iPhone drop the tap, so a verse needed two taps to open.
    // The row's first move (onScroll) gets them ready instead.
    const down = (e: TouchEvent) => { touching = e.touches.length }
    const up = (e: TouchEvent) => { touching = e.touches.length; clearTimeout(timer); timer = window.setTimeout(settle, 140) }
    const wheel = (e: WheelEvent) => { if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) ready() }
    r.addEventListener('scroll', onScroll, { passive: true })
    r.addEventListener('scrollend', settle)
    r.addEventListener('touchstart', down, { passive: true })
    r.addEventListener('touchend', up, { passive: true })
    r.addEventListener('touchcancel', up, { passive: true })
    r.addEventListener('wheel', wheel, { passive: true })
    return () => {
      clearTimeout(timer)
      r.removeEventListener('scroll', onScroll); r.removeEventListener('scrollend', settle)
      r.removeEventListener('touchstart', down); r.removeEventListener('touchend', up); r.removeEventListener('touchcancel', up)
      r.removeEventListener('wheel', wheel)
    }
  }, [!keys.length, !studies.length])
  useEffect(() => setLimit(PAGE), [color, find, recent])
  // A card dims when you press it, not when your finger lands on it to
  // scroll: iPhone kept :active on every card the finger dragged over, so the
  // list went pale in patches as it moved. A short wait before dimming lets a
  // scroll start first, and the scroll (pointercancel) or any real move lifts it.
  useEffect(() => {
    let card: Element | null = null, timer = 0, x = 0, y = 0
    const lift = () => { clearTimeout(timer); card?.classList.remove('pressed'); card = null }
    const down = (e: PointerEvent) => {
      lift()
      const li = (e.target as Element).closest?.('.saved-list li.go')
      if (!li || (e.target as Element).closest('button, a, .saved-palette, .confirm-card')) return
      card = li; x = e.clientX; y = e.clientY
      if (e.pointerType === 'mouse') li.classList.add('pressed')
      else timer = window.setTimeout(() => card?.classList.add('pressed'), 90)
    }
    const move = (e: PointerEvent) => { if (card && Math.hypot(e.clientX - x, e.clientY - y) > 8) lift() }
    document.addEventListener('pointerdown', down, { passive: true })
    document.addEventListener('pointermove', move, { passive: true })
    for (const n of ['pointerup', 'pointercancel', 'scroll'] as const) document.addEventListener(n, lift, { passive: true, capture: true })
    return () => {
      lift()
      document.removeEventListener('pointerdown', down); document.removeEventListener('pointermove', move)
      for (const n of ['pointerup', 'pointercancel', 'scroll'] as const) document.removeEventListener(n, lift, { capture: true })
    }
  }, [])

  const verseText = (book: string, chapter: number, vs: number[]) => vs.map(v => {
    const raw = bible?.books[book]?.[chapter - 1]?.[v - 1]
    return raw ? plain(raw) : ''
  }).filter(Boolean).join(' ')
  const refOf = (book: string, chapter: number, vs: number[]) => `${bookName(book)} ${chapter}:${verseRanges(vs)}`
  const Ref = ({ book, chapter, verses }: { book: string; chapter: number; verses: number[] }) =>
    <a class="ref" href={'#/' + readPath(version, book, chapter, verses[0], [], verses.every((v, i) => !i || v === verses[i - 1] + 1) ? verses[verses.length - 1] : undefined)}>{refOf(book, chapter, verses)}</a>
  /** The verses as the reader shows them: each on its own line, with its
   *  number in the same thick style, so a passage reads like the Bible. */
  const Text = ({ book, chapter, verses }: { book: string; chapter: number; verses: number[] }) => {
    const lines = verses.map(v => [v, bible?.books[book]?.[chapter - 1]?.[v - 1]] as const).filter(([, raw]) => raw)
    if (!lines.length) return <p class="saved-text" dir={rtl}>{bible && <span class="muted">{t('Not in {version}', { version })}</span>}</p>
    return (
      <div class="saved-text" dir={rtl}>
        {lines.map(([v, raw]) => <p class="sv"><span class="vn" aria-hidden="true">{v}</span>{plain(raw!)}</p>)}
      </div>
    )
  }

  /** A tap anywhere on a card opens its verse in the reader, except on its
   *  buttons (and the colors or "remove?" card they open). It goes through
   *  the card's own reference link, so Settings closes behind it too. */
  const openCard = (e: MouseEvent) => {
    const el = e.target as Element, card = e.currentTarget as HTMLElement
    if (el.closest('button, a, input, textarea, .saved-palette, .confirm-card')) return
    if (String(getSelection() ?? '').trim()) return // picking words to copy
    card.querySelector<HTMLAnchorElement>('.saved-head a.ref')?.click()
  }

  /** Change some verses' marks, keeping what they were so it can be undone. */
  const change = (ks: string[], patch: Partial<Mark>, what?: string) => {
    const before: Marks = {}
    for (const k of ks) before[k] = marks[k]
    setMarks(m => {
      const out = { ...m }, now = Date.now()
      for (const k of ks) {
        const next = { ...m[k], ...patch, t: now } as Record<string, unknown>
        for (const [f, v] of Object.entries(patch)) if (v === undefined) delete next[f]
        out[k] = tidy(next as unknown as Mark)
      }
      return out
    })
    setUndo(what ? { what, before } : undefined)
  }
  const putBack = () => {
    if (!undo) return
    const now = Date.now()
    // Only the highlight and bookmark come back; notes were never touched.
    setMarks(m => {
      const out = { ...m }
      for (const [k, was] of Object.entries(undo.before)) out[k] = tidy({ ...m[k], c: was.c, b: was.b, t: now } as Mark)
      return out
    })
    setUndo(undefined)
  }

  if (!keys.length && !studies.length) {
    return (
      <div class="saved">
        {!onImport && <h1>{t('Saved')}</h1>}
        <p class="muted">{t('Nothing saved yet. Tap any verse while reading to highlight, bookmark or add a note to it.')}{' '}
          {t('Coming from another app?')} {onImport ? <><button class="link" onClick={onImport}>{t('Import your highlights')}</button> {t('under Your data.')}</> : <><a href="#/settings">{t('Import your highlights')}</a> {t('in Settings.')}</>}</p>
      </div>
    )
  }

  const tabs: [Tab, string, ComponentChildren][] = [
    ['highlights', t('Highlights'), <HighlightIcon size={24} />],
    ['notes', t('Notes'), <NoteIcon size={24} />],
    ...(studies.length ? [['study', t('Study'), <StudyIcon size={24} />] as [Tab, string, ComponentChildren]] : []),
    ['bookmarks', t('Bookmarks'), <BookmarkIcon size={24} filled={false} />],
  ]
  const more = (n: number, lim: number) => n > lim && <button class="more" onClick={() => setLimit(l => l + PAGE)}>{t('Show more ({n} left)', { n: n - lim })}</button>
  const emptyOf = (which: Tab) => t({
    highlights: N_('No highlights yet. Tap a verse while reading and pick a color, or tap a verse twice quickly.'),
    notes: N_('No notes yet. Tap a verse while reading, then the note button, to write one.'),
    study: '',
    bookmarks: N_('No bookmarks yet. Tap a verse while reading, then Bookmark.'),
  }[which])

  /** Find box and order, on the notes and bookmarks tabs. */
  const tools = (placeholder: string, active: boolean, order = true) => (
    <div class="saved-tools">
      <form class="filter-form" onSubmit={e => { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur?.() }}><input enterKeyHint="done" type="search" class="saved-find" placeholder={placeholder} value={active ? find : ''} onInput={e => setFind((e.target as HTMLInputElement).value)} /></form>
      {order && <div class="seg" role="radiogroup" aria-label={t('Order')}>
        <button role="radio" aria-checked={recent} class={recent ? 'on' : ''} onClick={() => setRecent(true)}>{t('Recent')}</button>
        <button role="radio" aria-checked={!recent} class={!recent ? 'on' : ''} onClick={() => { if (recent) tally('bo'); setRecent(false) }}>{t('Bible order')}</button>
      </div>}
    </div>
  )
  /** One tab's list. The lists beside the one you're on are drawn too, a
   *  little shorter, so a swipe shows them coming in under the finger. */
  const bodyOf = (which: Tab, active: boolean) => {
  if (!counts[which]) return <p class="muted">{emptyOf(which)}</p>
  const f = active ? find : '', lim = active ? limit : PEEK
  let body
  if (which === 'highlights') {
    const used = colorsByUse(settings.recentColors).map(p => p.color).filter(c => runs.some(r => r.color === c))
    const colors = [...used, ...[...new Set(runs.map(r => r.color))].filter(c => !used.includes(c))]
    const q = fold(f.trim())
    const shown = (recent ? [...runs].sort((a, b) => b.t - a.t) : runs).filter(r => (color === 'all' || r.color === color) && (!q || fold(refOf(r.book, r.chapter, r.verses)).includes(q) || fold(verseText(r.book, r.chapter, r.verses)).includes(q)))
    body = <>
      {/* Newest first, like notes and bookmarks; Bible order one tap away. */}
      {runs.length > 1 && tools(t('Find in your highlights'), active)}
      {colors.length > 1 && (
        <div class="chips saved-colors">
          <button class={'chip' + (color === 'all' ? ' on' : '')} onClick={() => setColor('all')}>{t('All')}</button>
          {colors.map(c => (
            <button class={'chip swatch-chip' + (color === c ? ' on' : '')} onClick={() => setColor(c)} aria-label={t('{color} highlights', { color: t(PALETTE.find(p => p.color === c)?.name ?? c) })}>
              <span class="dot" style={{ background: c }} />{runs.filter(r => r.color === c).length}
            </button>
          ))}
        </div>
      )}
      {!shown.length && q && <p class="muted">{t('No highlight has “{words}” in it.', { words: f.trim() })}</p>}
      <ol class="saved-list">
        {shown.slice(0, lim).map(r => {
          const id = r.keys[0], ref = refOf(r.book, r.chapter, r.verses)
          return (
            <li class="hl go" style={{ '--hl': r.color }} onClick={openCard}>
              <div class="saved-head">
                <Ref {...r} />
                <span class="spacer" />
                <button class={'saved-act' + (active && recolor === id ? ' on' : '')} aria-expanded={active && recolor === id} onClick={() => setRecolor(active && recolor === id ? undefined : id)}>
                  <span class="dot big" style={{ background: r.color }} />{t('Color')}
                </button>
              </div>
              <Text {...r} />
              {active && recolor === id && (
                <div class="saved-palette">
                  <div class="swatches">
                    {colorsByUse(settings.recentColors, undefined, r.color).map(p => (
                      <button class={'swatch' + (p.color === r.color ? ' on' : '')} style={{ background: p.color }} aria-label={t(p.name)} aria-pressed={p.color === r.color}
                        onClick={() => { if (p.color !== r.color) update({ recentColors: afterUsing(settings.recentColors, p.color) }); change(r.keys, { c: p.color }); setRecolor(undefined) }}>
                        {p.color === r.color && <CheckMark />}
                      </button>
                    ))}
                  </div>
                  <button class="saved-remove" onClick={() => { change(r.keys, { c: undefined }, t('Highlight on {ref} removed.', { ref })); setRecolor(undefined) }}>
                    <TrashIcon size={20} /> {t('Remove highlight')}
                  </button>
                </div>
              )}
            </li>
          )
        })}
      </ol>
      {more(shown.length, lim)}
    </>
  } else if (which === 'notes') {
    const q = fold(f.trim())
    const list = notes.filter(x => !q || fold(x.n).includes(q) || fold(refOf(x.book, x.chapter, x.verses)).includes(q))
    if (recent) list.sort((a, b) => b.t - a.t)
    body = <>
      {notes.length > 3 && tools(t('Find in your notes'), active)}
      {!list.length && f.trim() && <p class="muted">{t('No note has “{words}” in it.', { words: f.trim() })}</p>}
      <ol class="saved-list">
        {list.slice(0, lim).map(x => {
          const open = () => setEditing({ key: x.key, verses: x.verses, start: { key: x.key, id: x.id } })
          const what = { book: x.book, chapter: x.chapter, verses: x.verses, version, bible }
          const at = x.key + ' ' + x.id
          return (
            <li class="go" onClick={openCard}>
              <div class="saved-head">
                <Ref {...x} />
                <span class="spacer" />
                <button class="saved-act" onClick={() => { setShared(undefined); startNoteShare(x.n, what, () => setShared({ at }), msg => setShared({ at, msg })) }}><ShareIcon size={20} />{t('Share')}</button>
                <button class="saved-act" onClick={open}><EditIcon size={20} />{t('Edit')}</button>
              </div>
              {active && shared?.at === at && (shared.msg
                ? <p class="muted small" role="status">{shared.msg}</p>
                : <NoteShareCard note={x.n} what={what} onClose={() => setShared(undefined)} />)}
              <Text {...x} />
              <p class="saved-note">{x.n}</p>
            </li>
          )
        })}
      </ol>
      {more(list.length, lim)}
    </>
  } else if (which === 'study') {
    const q = fold(f.trim())
    const lib = studyLib.current
    const pages = (lib ? lib.favsFirst(studies) : studies).filter(p => !q || fold(p.title + '\n' + p.text).includes(q))
    body = <>
      {studies.length > 1 && tools(t('Find in your pages'), active, false)}
      {!pages.length && f.trim() && <p class="muted">{t('No note has “{words}” in it.', { words: f.trim() })}</p>}
      {lib && <ol class="saved-list">
          {pages.slice(0, lim).map(p => (
            <li class="go study-card" onClick={() => openStudy(p.id)}>
              <div class="saved-head">
                <strong class="study-name">{p.f && <svg class="study-fav" viewBox="0 0 24 24" width="20" height="20" role="img" aria-label={t('Favorites')}><path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" fill="currentColor" /></svg>}{lib.pageName(p, studies, locale())}</strong>
                <span class="spacer" />
                <button class="saved-act" onClick={e => {
                  e.stopPropagation(); setShared(undefined)
                  // The page as it is: its name, then what's written (the verses quoted in it too).
                  const at = 'st ' + p.id
                  sendTextOut(`${p.title.trim() || lib.pageName(p, studies, locale())}\n\n${p.text.trim()}`.trim())
                    .then(r => { const msg = afterOut(r); if (msg) setShared({ at, msg }) })
                }}><ShareIcon size={20} />{t('Share')}</button>
                <button class="saved-act" onClick={e => { e.stopPropagation(); openStudy(p.id) }}><EditIcon size={20} />{t('Edit')}</button>
              </div>
              {active && shared?.at === 'st ' + p.id && shared.msg && <p class="muted small" role="status">{shared.msg}</p>}
              {p.title.trim() && <p class="muted study-when">{lib.pageDay(p.c, locale())} · {lib.pageTime(p.c, locale())}</p>}
              {p.text.trim() && <p class="saved-note study-first">{p.text.trim().split('\n').slice(0, 3).join('\n').slice(0, 280)}</p>}
            </li>
          ))}
        </ol>}
      {more(pages.length, lim)}
    </>
  } else {
    const q = fold(f.trim())
    const list = bookmarks.filter(b => !q || fold(refOf(b.book, b.chapter, b.verses)).includes(q) || fold(verseText(b.book, b.chapter, b.verses)).includes(q))
    // A bookmark has no time of its own; its verses' last change stands in.
    if (recent) list.sort((a, b) => b.t - a.t)
    body = <>
      {bookmarks.length > 3 && tools(t('Find in your bookmarks'), active)}
      {!list.length && <p class="muted">{t('No bookmark has “{words}” in it.', { words: f.trim() })}</p>}
      <ol class="saved-list">
        {list.slice(0, lim).map(b => {
          const id = b.keys[0]
          const what = { book: b.book, chapter: b.chapter, verses: b.verses, version, bible }
          const at = 'bm ' + id
          return (
            <li class="go" onClick={openCard}>
              <div class="saved-head">
                <span class="bm-mark" aria-hidden="true"><BookmarkIcon /></span>
                <Ref {...b} />
                <span class="spacer" />
                <button class="saved-act" onClick={() => { setAskBm(undefined); setShared(undefined); startNoteShare('', what, () => setShared({ at }), msg => setShared({ at, msg })) }}><ShareIcon size={20} />{t('Share')}</button>
                <button class="saved-act" onClick={() => { setShared(undefined); setAskBm(id) }}>
                  <TrashIcon size={20} />{t('Remove')}
                </button>
              </div>
              {active && askBm === id && <div class="confirm-card danger" role="alertdialog" aria-labelledby={'bm-' + id}>
                <p id={'bm-' + id} class="confirm-title"><strong>{t('Remove this bookmark?')}</strong></p>
                <div class="confirm-buttons sure">
                  <button class="sure-del" onClick={() => { setAskBm(undefined); change(b.keys, { b: undefined }, t('Bookmark on {ref} removed.', { ref: refOf(b.book, b.chapter, b.verses) })) }}>{t('Remove bookmark')}</button>
                  <button class="sure-keep" onClick={() => setAskBm(undefined)}>{t('Keep')}</button>
                </div>
              </div>}
              {active && shared?.at === at && (shared.msg
                ? <p class="muted small" role="status">{shared.msg}</p>
                : <NoteShareCard note="" what={what} onClose={() => setShared(undefined)} />)}
              <Text {...b} />
            </li>
          )
        })}
      </ol>
      {more(list.length, lim)}
    </>
  }
  return body
  }

  return (
    <div class="saved" ref={root}>
      {!onImport && <h1>{t('Saved')}</h1>}
      <div class="saved-tabs" role="tablist" ref={tabBar}>
        {tabs.map(([id, label, icon]) => (
          <button role="tab" aria-selected={shownTab === id} class={shownTab === id ? 'on' : ''} onClick={() => pick(id)}>
            {icon}<span class="st-label">{label}</span><span class="st-count">{counts[id]}</span>
          </button>
        ))}
      </div>
      {missing && <p class="note">{t('{version} isn’t saved on this device yet, so the verses can’t be shown. Connect to the internet once and they will be.', { version })}</p>}
      {undo && <div class="saved-undo" role="status"><span>{undo.what}</span><button onClick={putBack}>{t('Undo')}</button></div>}
      <div class={'saved-pages' + (still ? ' still' : '')} ref={row} dir="ltr">
        {TABS.map(id => id === shownTab
          ? <div key={id} class="saved-page" dir="auto">{bodyOf(id, true)}</div>
          : <div key={id} class="saved-page beside" dir="auto" inert aria-hidden="true">{bodyOf(id, false)}</div>)}
      </div>
      {editing && (() => {
        const r = parseKey(editing.key)
        return <NotesSheet book={r.book} chapter={r.chapter} version={version} bible={bible} verses={editing.verses} start={editing.start} dir={rtl}
          text={v => plain(bible?.books[r.book]?.[r.chapter - 1]?.[v - 1] ?? '')} onClose={() => setEditing(undefined)} />
      })()}
    </div>
  )
}
