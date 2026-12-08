// Study pages (study mode): whole pages of notes, written beside the Bible
// during a sermon or a study session. They live in their own IndexedDB
// database, apart from highlights and settings, and sync on their own,
// sealed with the account's prayer key (see studySync). Loaded only when
// study mode opens, so reading never pays for it.
import { formatRef } from './refs'

/** One study page. `t` is when it last changed here; `st` is the `t` the
 *  account holds, so a page whose `t` differs still has to be sent. A
 *  deleted page keeps its id and times (`gone`) so the deletion syncs. */
export interface StudyPage {
  id: string
  title: string
  text: string
  /** created */
  c: number
  /** last changed */
  t: number
  /** the passage the Bible side showed last: "John.3" */
  at?: string
  /** the time the account holds for this page */
  st?: number
  gone?: true
  /** the other version, when the page was changed on two devices at once */
  earlier?: { title: string; text: string; t: number }
  /** The verses the page was started from (Note or picked verses in the
   *  reader): "Gen.37:3,4". Sending the same verses again reopens it. */
  v?: string
  /** The quick notes' words already carried into the page, so sending the
   *  verses again only adds what's new in them. */
  nn?: string[]
}

/** What travels, sealed: the page without its sync state. */
export type SealedPage = Pick<StudyPage, 'title' | 'text' | 'c' | 't' | 'at' | 'v' | 'nn'> & { earlier?: StudyPage['earlier'] }

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8)

export function newPage(at?: string, now = Date.now()): StudyPage {
  return { id: newId(), title: '', text: '', c: now, t: now, ...(at ? { at } : {}) }
}

/** A page that has nothing in it, which isn't kept. */
export const isEmpty = (p: Pick<StudyPage, 'title' | 'text'>) => !p.title.trim() && !p.text.trim()

/** The open page was deleted (here, or on another device by sync) and must
 *  not be written back: the device keeps its deletion mark, or the mark was
 *  already sent and dropped (the page had synced, `st`, and is no longer
 *  kept). Writing it again would bring the page back from the dead. */
export const deleted = (p: Pick<StudyPage, 'st'>, kept: Pick<StudyPage, 'gone'> | undefined) =>
  !!kept?.gone || (!kept && p.st !== undefined)

/** The page as it is sent. */
export const toSealed = (p: StudyPage): SealedPage =>
  ({ title: p.title, text: p.text, c: p.c, t: p.t, ...(p.at ? { at: p.at } : {}), ...(p.v ? { v: p.v } : {}), ...(p.nn?.length ? { nn: p.nn } : {}), ...(p.earlier ? { earlier: p.earlier } : {}) })

/** A sealed page as it came back, checked: anything odd in it is dropped. */
export function fromSealed(id: string, v: unknown): StudyPage | undefined {
  if (!v || typeof v !== 'object') return
  const o = v as Record<string, unknown>
  const str = (x: unknown, max: number) => typeof x === 'string' ? x.slice(0, max) : ''
  const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0
  const t = num(o.t)
  if (!t) return
  const page: StudyPage = { id, title: str(o.title, 300), text: str(o.text, 500_000), c: num(o.c) || t, t }
  if (typeof o.at === 'string' && /^[\w]+\.\d{1,3}$/.test(o.at)) page.at = o.at
  if (typeof o.v === 'string' && /^\w+\.\d{1,3}:\d{1,3}(,\d{1,3}){0,199}$/.test(o.v)) page.v = o.v
  if (Array.isArray(o.nn)) { const nn = o.nn.filter((x): x is string => typeof x === 'string').slice(0, 50).map(x => x.slice(0, 50_000)); if (nn.length) page.nn = nn }
  const e = o.earlier as Record<string, unknown> | undefined
  if (e && typeof e === 'object' && num(e.t)) page.earlier = { title: str(e.title, 300), text: str(e.text, 500_000), t: num(e.t) }
  return page
}

/** The name a page started from verses is given: "Genesis 37:3–4, 6". */
export const passageTitle = (book: string, chapter: number, verses: number[]) =>
  runsOf(verses).map(r => formatRef({ book, chapter, verse: r[0], ...(r.length > 1 ? { verseEnd: r[r.length - 1] } : {}) })).join(', ')

/** Verses as runs of neighbours: [[3,4,5],[8]]. */
export const runsOf = (vs: number[]) => [...vs].sort((a, b) => a - b).reduce<number[][]>((out, v) => {
  const last = out[out.length - 1]
  if (last && v === last[last.length - 1] + 1) last.push(v); else if (!last || v !== last[last.length - 1]) out.push([v])
  return out
}, [])

/** Verses as a page remembers where it came from: "Gen.37:3,4". */
export const passageKey = (book: string, chapter: number, verses: number[]) =>
  `${book}.${chapter}:${[...new Set(verses)].sort((a, b) => a - b).join(',')}`

/** The page already started from these verses, if any: the one changed last.
 *  Pages from before pages remembered their verses are known by their name
 *  (the reference, as it was given them) and the chapter they were on. */
export function pageFor(pages: StudyPage[], key: string, title: string, at: string): StudyPage | undefined {
  const live = pages.filter(p => !p.gone)
  const found = live.filter(p => p.v === key)
  const old = found.length ? found : live.filter(p => !p.v && p.at === at && p.title.trim() === title)
  return old.sort((a, b) => b.t - a.t)[0]
}

/** What a quick note adds to a page it was carried into before: nothing when
 *  its words are already there; only the new end when words were added to
 *  the note since; else the whole note. */
export function newWords(note: string, page: Pick<StudyPage, 'text' | 'nn'>): string {
  const n = note.trim()
  if (!n || page.text.includes(n)) return ''
  for (const was of page.nn ?? []) {
    const w = was.trim()
    if (w && n === w) return ''
    if (w && n.startsWith(w) && page.text.includes(w)) return n.slice(w.length).trim()
  }
  return n
}

/** A page carried into before, with the quick notes' new words at its end.
 *  A note that only grew, and still ends the page, just goes on there, so a
 *  sentence finished in the note is finished in the page too. */
export function carryNotes(page: Pick<StudyPage, 'text' | 'nn'>, notes: string[]): string {
  let text = page.text
  for (const note of notes) {
    const n = note.trim(), body = text.replace(/\s*$/, '')
    const grew = (page.nn ?? []).map(w => w.trim()).find(w => w && n !== w && n.startsWith(w) && body.endsWith(w))
    if (grew) { text = body + n.slice(grew.length).replace(/\s*$/, '') + '\n'; continue }
    const add = newWords(n, { text, nn: page.nn })
    if (add) text = body + '\n\n' + add + '\n'
  }
  return text
}

/** The same page met on two devices: `mine` changed here and `theirs` was
 *  changed elsewhere since this device last synced it. Nothing is lost:
 *  the newer one stays, and the other is kept as `earlier`. */
export function bothChanged(mine: StudyPage, theirs: StudyPage, now = Date.now()): StudyPage {
  const [front, back] = theirs.t > mine.t ? [theirs, mine] : [mine, theirs]
  const same = front.title === back.title && front.text === back.text
  return {
    ...front, id: mine.id, st: mine.st, c: Math.min(mine.c, theirs.c),
    t: Math.max(now, mine.t, theirs.t + 1),
    ...(same ? {} : { earlier: { title: back.title, text: back.text, t: back.t } }),
  }
}

/** Words found in a page, for the find box: every word typed must be in it. */
export function matches(p: Pick<StudyPage, 'title' | 'text'>, query: string): boolean {
  const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase()
  const hay = fold(p.title + '\n' + p.text)
  return fold(query).split(/\s+/).filter(Boolean).every(w => hay.includes(w))
}

/** A verse brought into a page: its words, then where it's from. */
export const quote = (words: string, ref: string, lang = 'en') => {
  const [open, close] = quoteMarks(lang)
  return `${open}${words.trim()}${close} (${ref})`
}
/** Quotation marks as the Bible's own language writes them, so words
 *  brought in read apart from your own. */
export function quoteMarks(lang: string): [string, string] {
  const l = lang.toLowerCase().split('-')[0]
  if (l === 'fr') return ['«\u00a0', '\u00a0»']
  if (['de', 'cs', 'sk', 'sl', 'hr', 'sr', 'bg', 'lt', 'et', 'is'].includes(l)) return ['„', '“']
  if (['ja', 'zh'].includes(l)) return ['「', '」']
  if (['ru', 'uk', 'be', 'es', 'pt', 'it', 'ca', 'el', 'no', 'nb', 'nn', 'pl', 'hu', 'ro', 'fa', 'ar', 'ug', 'ckb', 'hy'].includes(l)) return ['«', '»']
  if (['sv', 'fi'].includes(l)) return ['”', '”']
  return ['“', '”']
}

/** Put `piece` into `text` where the cursor is, on lines of its own. Gives
 *  the new text and where the cursor goes, just after the piece. */
export function insertAt(text: string, at: number, piece: string): { text: string; caret: number } {
  at = Math.max(0, Math.min(at, text.length))
  const before = text.slice(0, at), after = text.slice(at)
  const lead = !before || before.endsWith('\n') ? '' : '\n'
  const tail = after.startsWith('\n') ? '' : '\n'
  const out = before + lead + piece + tail + after
  return { text: out, caret: (before + lead + piece + tail).length }
}

// ---- the store -----------------------------------------------------------------

const DB = 'plain-bible-study', STORE = 'pages'
let db: Promise<IDBDatabase> | undefined
function openDb(): Promise<IDBDatabase> {
  return db ??= new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' })
    r.onsuccess = () => {
      const d = r.result
      // Safari can drop the connection while the app is in the background:
      // the next call opens a fresh one instead of waiting on a dead one.
      d.onclose = () => { db = undefined }
      d.onversionchange = () => { d.close(); db = undefined }
      resolve(d)
    }
    r.onerror = () => { db = undefined; reject(r.error) }
    r.onblocked = () => { db = undefined; reject(new Error('blocked')) }
  })
}
/** One request. A connection that has gone bad is opened again once; a
 *  request that never answers gives up after a few seconds, so nothing
 *  waiting on it (closing study mode, the list of pages) is ever stuck. */
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>, again = true): Promise<T> {
  let s: IDBObjectStore
  try { s = (await openDb()).transaction(STORE, mode).objectStore(STORE) }
  catch (e) { db = undefined; if (again) return tx(mode, fn, false); throw e }
  return new Promise((resolve, reject) => {
    const late = setTimeout(() => { db = undefined; reject(new Error('timeout')) }, 4000)
    const r = fn(s)
    r.onsuccess = () => { clearTimeout(late); resolve(r.result) }
    r.onerror = () => { clearTimeout(late); reject(r.error) }
  })
}

/** Told when pages change (here, or by sync), so open lists redraw. */
export const STUDY_EVENT = 'plain-bible:study-pages'
const changed = () => { try { dispatchEvent(new Event(STUDY_EVENT)) } catch { /* no window in tests */ } }

// Where the database can't be used (a private browser such as Firefox Focus,
// a Safari that lost its connection), pages are kept in localStorage
// instead, and moved into the database once it works again. Nothing written
// is ever only in the box on the screen.
const SPARE = 'plain-bible:study-spare'
type Spare = Record<string, StudyPage>
const readSpare = (): Spare => { try { const o = JSON.parse(localStorage.getItem(SPARE) || '{}'); return o && typeof o === 'object' ? o : {} } catch { return {} } }
const writeSpare = (o: Spare) => { try { if (Object.keys(o).length) localStorage.setItem(SPARE, JSON.stringify(o)); else localStorage.removeItem(SPARE) } catch { /* full or blocked */ } }
const newer = (a: StudyPage | undefined, b: StudyPage | undefined) => !a ? b : !b ? a : b.t > a.t ? b : a
let moving: Promise<void> | undefined
/** The spare pages go into the database, now that it answers. */
function moveSpare(): Promise<void> {
  return moving ??= (async () => {
    const spare = readSpare()
    for (const id of Object.keys(spare)) {
      const kept = await tx<StudyPage | undefined>('readonly', s => s.get(id))
      const best = newer(kept, spare[id])!
      if (best !== kept) await tx('readwrite', s => s.put(best))
      const now = readSpare(); if (now[id]?.t === spare[id].t) { delete now[id]; writeSpare(now) }
    }
  })().catch(() => {}).finally(() => { moving = undefined })
}

export const studyPages = {
  /** Every page, deleted ones too. */
  all: async (): Promise<StudyPage[]> => {
    let list: StudyPage[] = []
    try { list = await tx<StudyPage[]>('readonly', s => s.getAll()); moveSpare() } catch { /* the spare copies below */ }
    const spare = readSpare()
    const out = new Map(list.map(p => [p.id, p]))
    for (const id of Object.keys(spare)) out.set(id, newer(out.get(id), spare[id])!)
    return [...out.values()]
  },
  /** The pages you have, newest change first. */
  list: async () => (await studyPages.all()).filter(p => !p.gone).sort((a, b) => b.t - a.t),
  get: async (id: string) => {
    let kept: StudyPage | undefined
    try { kept = await tx<StudyPage | undefined>('readonly', s => s.get(id)) } catch { /* the spare copy */ }
    return newer(kept, readSpare()[id])
  },
  put: async (p: StudyPage, quiet = false) => {
    try {
      await tx('readwrite', s => s.put(p))
      const spare = readSpare(); if (spare[p.id] && spare[p.id].t <= p.t) { delete spare[p.id]; writeSpare(spare) }
    } catch { const spare = readSpare(); spare[p.id] = p; writeSpare(spare) }
    if (!quiet) changed()
  },
  /** Deleted here: kept as a mark, so the deletion reaches your other devices. */
  remove: async (id: string, now = Date.now()) => {
    const p = await studyPages.get(id)
    dropDraft(id)
    if (!p) return
    await studyPages.put({ id, title: '', text: '', c: p.c, t: Math.max(now, p.t + 1), gone: true, ...(p.st ? { st: p.st } : {}) })
  },
  /** Gone for good, once the account knows. */
  forget: async (id: string) => {
    const spare = readSpare(); if (spare[id]) { delete spare[id]; writeSpare(spare) }
    await tx('readwrite', s => s.delete(id)).catch(() => {})
  },
}

// ---- the copy that can't be lost ------------------------------------------------
// Each letter typed is also written at once, synchronously, to a small copy
// in localStorage. Should the page close before the database has it (the
// battery dies mid-word), the copy is put back the next time.

const DRAFT = 'plain-bible:study-draft'
export function keepDraft(p: StudyPage) {
  try { localStorage.setItem(DRAFT, JSON.stringify({ id: p.id, title: p.title, text: p.text, c: p.c, t: p.t, at: p.at })) } catch { /* full or blocked */ }
}
export function dropDraft(id: string) {
  try { if (JSON.parse(localStorage.getItem(DRAFT) || 'null')?.id === id) localStorage.removeItem(DRAFT) } catch { /* ignore */ }
}
/** Put back a page whose last letters only the copy has. */
export async function recoverDraft() {
  let d: unknown
  try { d = JSON.parse(localStorage.getItem(DRAFT) || 'null') } catch { return }
  const id = (d as { id?: unknown } | null)?.id
  if (typeof id !== 'string') return
  const page = fromSealed(id, d)
  if (!page) return
  const kept = await studyPages.get(id)
  if (kept?.gone) return dropDraft(id)
  if (!kept || kept.t < page.t) await studyPages.put({ ...kept, ...page, ...(kept?.st ? { st: kept.st } : {}) })
}

// ---- simple editing -------------------------------------------------------------
// Plain text stays plain text: lists are just their marks at the start of
// lines, the same everywhere the page is read, copied or synced.

export type ListKind = 'bullet' | 'number'
const MARK = /^(\s*)(?:•\s|-\s|\*\s|\d{1,3}[.)]\s)/

/** The whole lines a selection touches: where they start and end. */
export function linesOf(text: string, start: number, end: number): { from: number; to: number } {
  const from = text.lastIndexOf('\n', Math.max(0, start - 1)) + 1
  const back = end > start && text[end - 1] === '\n' ? end - 1 : end
  const nl = text.indexOf('\n', back)
  return { from: start === 0 ? 0 : from, to: nl < 0 ? text.length : nl }
}

/** Make the chosen lines a list, or plain lines again if they already are
 *  that kind of list. Empty lines are left as they are. */
export function toggleList(block: string, kind: ListKind): string {
  const lines = block.split('\n')
  const filled = lines.filter(l => l.trim())
  const isKind = (l: string) => kind === 'bullet' ? /^\s*(?:•|-|\*)\s/.test(l) : /^\s*\d{1,3}[.)]\s/.test(l)
  if (filled.length && filled.every(isKind)) return lines.map(l => l.replace(MARK, '$1')).join('\n')
  let n = 0
  return lines.map(l => {
    if (!l.trim()) return l
    const [, pad, rest] = l.replace(MARK, '$1').match(/^(\s*)([\s\S]*)$/)!
    return pad + (kind === 'bullet' ? '• ' : `${++n}. `) + rest
  }).join('\n')
}

/** Enter at the end of a list line: what goes on the next line. A list line
 *  with nothing after its mark ends the list instead (`end`). */
export function nextMark(line: string): { mark: string } | { end: true } | undefined {
  const m = line.match(/^(\s*)(•|-|\*|(\d{1,3})([.)]))\s(.*)$/)
  if (!m) return
  if (!m[5].trim()) return { end: true }
  return { mark: m[1] + (m[3] ? `${+m[3] + 1}${m[4]} ` : `${m[2]} `) }
}

// ---- names ----------------------------------------------------------------------

export const pageDay = (ms: number, loc?: string) => new Date(ms).toLocaleDateString(loc, { weekday: 'long', month: 'long', day: 'numeric' })
export const pageTime = (ms: number, loc?: string) => new Date(ms).toLocaleTimeString(loc, { hour: 'numeric', minute: '2-digit' })
const sameDate = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString()

/** What a page is called: its title, or the day it was started, with the
 *  time too when another page was started that same day. */
export function pageName(p: Pick<StudyPage, 'id' | 'title' | 'c'>, all: Pick<StudyPage, 'id' | 'c' | 'gone'>[], loc?: string): string {
  if (p.title.trim()) return p.title.trim()
  const twin = all.some(o => o.id !== p.id && !o.gone && sameDate(o.c, p.c))
  return twin ? `${pageDay(p.c, loc)} · ${pageTime(p.c, loc)}` : pageDay(p.c, loc)
}
