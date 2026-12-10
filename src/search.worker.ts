/// <reference lib="webworker" />
// Runs searches off the main thread. Keeps loaded Bibles and per-verse search
// text in memory so repeated searches are fast.
import { BOOKS, BOOK_INDEX } from './lib/books'
import { Bible, DataSource } from './lib/data'
import { compile, highlight, parseQuery, Range, SearchOptions, VerseCtx } from './lib/query'
import { normalize, plain, segments } from './lib/text'
import { FAMOUS } from './lib/famous'
import { buildIndex, fixTypos, lang, looseQuery, looseRanges, looseSearch, looseWords, LooseIndex } from './lib/loose'

export interface SearchRequest {
  type: 'search'; seq: number; base: string; query: string; versions: string[]; options: SearchOptions; books?: string[]
  /** Language of each version, for forgiving search of plain words. */
  langs?: string[]
  /** Versions to read with their Strong's numbers, for those that keep them
   *  in a file of their own (Translation.strongsFile). */
  strongs?: string[]
}
export interface PageRequest {
  type: 'page'; seq: number; base: string; query: string; versions: string[]; options: SearchOptions; langs?: string[]
  refs: [string, number, number, number][]
  strongs?: string[]
}
export interface SearchResponse {
  type: 'search'; seq: number; errors: string[]
  /** flattened [bookIndex, chapter, verse, versionMask] */
  hits: number[]
  perBook: Record<string, number>
  perVersion: number[]
  ms: number
  /** Plain words were matched forgivingly, and hits are best first. */
  loose?: boolean
}
export interface PageVerse { book: string; chapter: number; verse: number; texts: { version: string; text: string; ranges: Range[]; matched: boolean }[] }
export interface PageResponse { type: 'page'; seq: number; verses: PageVerse[] }
export interface ProgressResponse { type: 'progress'; seq: number; message: string }
export interface ErrorResponse { type: 'error'; seq: number; message: string }

const WORD_RE = /[\p{L}\p{M}\p{N}]+/gu
let data: DataSource | undefined
const ctxCache = new Map<string, VerseCtx[][][]>()

class Ctx implements VerseCtx {
  private _plain?: string; private _full?: string; private _strongs?: string[]
  constructor(private raw: string, public normText: string, private o: SearchOptions) {}
  get plain() { return this._plain ??= plain(this.raw) }
  get normFull() { return this._full ??= normalize(this.plain, this.o) }
  get strongs() { return this._strongs ??= this.raw.indexOf('{') < 0 ? [] : segments(this.raw).flatMap(s => s.strongs ?? []) }
}

export function contexts(bible: Bible, o: SearchOptions, withStrongs = false): VerseCtx[][][] {
  const key = `${bible.id}|${+withStrongs}|${+o.caseSensitive}${+o.accentSensitive}`
  let c = ctxCache.get(key)
  if (c) return c
  c = []
  for (const b of BOOKS) {
    const chapters = bible.books[b.id]
    c[BOOK_INDEX[b.id]] = chapters ? chapters.map(vs => vs.map(v => {
      const words = normalize(plain(v), o).match(WORD_RE)
      return new Ctx(v, words ? ' ' + words.join(' ') + ' ' : ' ', o)
    })) : []
  }
  // Keep memory bounded: at most 12 indexed editions.
  if (ctxCache.size >= 12) ctxCache.delete(ctxCache.keys().next().value!)
  ctxCache.set(key, c)
  return c
}

// Search always forgives case and accents (Eternel finds Éternel), and plain
// words are matched forgivingly. The old exactness options are ignored.
const FORGIVE: SearchOptions = { caseSensitive: false, accentSensitive: false, partialWords: false }
const forgiving = (q: string) => looseWords(q)

const looseCache = new Map<string, LooseIndex>()
// For searches across more than 30 versions (which don't fit in a 32-bit mask),
// remember which higher-index versions matched each verse for the follow-up page().
let extraMatches = new Map<number, Set<number>>()

// Well-loved verses get a lift, so the verse you half remember beats a
// stray verse sharing more of its words.
const famous = new Set([...FAMOUS].map(k => {
  const [book, cv] = k.split(' '), [c, v] = cv.split(':')
  return (BOOK_INDEX[book] << 20) | (+c << 10) | +v
}))
const lift = (ref: number) => famous.has(ref) ? 2.5 : 0

function looseIndex(bible: Bible, code: string | undefined, withStrongs = false): LooseIndex {
  const key = `${bible.id}|${code ?? ''}`
  let idx = looseCache.get(key)
  if (idx) return idx
  const ctx = contexts(bible, { caseSensitive: false, accentSensitive: false, partialWords: false }, withStrongs)
  idx = buildIndex((function* () {
    for (let bi = 0; bi < ctx.length; bi++)
      for (let ci = 0; ci < ctx[bi].length; ci++)
        for (let v = 0; v < ctx[bi][ci].length; v++) yield [(bi << 20) | ((ci + 1) << 10) | (v + 1), ctx[bi][ci][v].normText] as [number, string]
  })(), lang(code))
  if (looseCache.size >= 6) looseCache.delete(looseCache.keys().next().value!)
  looseCache.set(key, idx)
  return idx
}

async function search(req: SearchRequest): Promise<SearchResponse> {
  const t0 = performance.now()
  const parsed = parseQuery(req.query)
  const empty: SearchResponse = { type: 'search', seq: req.seq, errors: parsed.errors, hits: [], perBook: {}, perVersion: req.versions.map(() => 0), ms: 0 }
  if (!parsed.node || parsed.errors.some(e => e.startsWith('Add at least') || e.startsWith('Invalid'))) return empty
  req.options = FORGIVE
  const loose = forgiving(req.query)
  const match = loose ? undefined : compile(parsed.node, req.options)
  let allowed: Set<string> | undefined = parsed.books
  if (req.books) {
    const ui = new Set(req.books)
    allowed = allowed ? new Set([...allowed].filter(b => ui.has(b))) : ui
  }
  data ??= new DataSource(req.base, 12)
  const masks = new Map<number, number>() // key = book<<20 | ch<<10 | v
  const extra = new Map<number, Set<number>>()
  const markHit = (key: number, vi: number) => {
    if (vi < 30) {
      masks.set(key, (masks.get(key) ?? 0) | (1 << vi))
    } else {
      masks.set(key, (masks.get(key) ?? 0) | (1 << 30))
      let s = extra.get(key)
      if (!s) { s = new Set(); extra.set(key, s) }
      s.add(vi)
    }
  }
  const scores = new Map<number, number>()
  const perVersion = req.versions.map(() => 0)
  for (let vi = 0; vi < req.versions.length; vi++) {
    post({ type: 'progress', seq: req.seq, message: `Searching ${req.versions[vi]}…` })
    const withStrongs = !!req.strongs?.includes(req.versions[vi])
    const bible = await data.bible(req.versions[vi], withStrongs)
    if (loose) {
      const idx = looseIndex(bible, req.langs?.[vi], withStrongs)
      const allow = allowed && ((ref: number) => allowed!.has(BOOKS[ref >> 20].id))
      for (const h of looseSearch(idx, looseQuery(loose, idx.lang), allow, lift)) {
        markHit(h.ref, vi)
        scores.set(h.ref, Math.max(scores.get(h.ref) ?? -Infinity, h.score))
        perVersion[vi]++
      }
      continue
    }
    const ctx = contexts(bible, req.options, withStrongs)
    for (let bi = 0; bi < ctx.length; bi++) {
      if (allowed && !allowed.has(BOOKS[bi].id)) continue
      const chapters = ctx[bi]
      for (let ci = 0; ci < chapters.length; ci++) {
        const verses = chapters[ci]
        for (let v = 0; v < verses.length; v++) {
          if (verses[v].normText.length > 1 && match!(verses[v])) {
            const key = (bi << 20) | ((ci + 1) << 10) | (v + 1)
            markHit(key, vi)
            perVersion[vi]++
          }
        }
      }
    }
  }
  extraMatches = extra
  // One word keeps Bible order; more words put the best matches first.
  const ranked = !!loose && loose.length > 1
  const keys = [...masks.keys()].sort(ranked ? (a, b) => scores.get(b)! - scores.get(a)! || a - b : (a, b) => a - b)
  const hits: number[] = []
  const perBook: Record<string, number> = {}
  for (const k of keys) {
    const bi = k >> 20
    hits.push(bi, (k >> 10) & 1023, k & 1023, masks.get(k)!)
    perBook[BOOKS[bi].id] = (perBook[BOOKS[bi].id] ?? 0) + 1
  }
  return { type: 'search', seq: req.seq, errors: parsed.errors, hits, perBook, perVersion, ms: Math.round(performance.now() - t0), loose: !!loose }
}

async function page(req: PageRequest): Promise<PageResponse> {
  const parsed = parseQuery(req.query)
  req.options = FORGIVE
  const loose = forgiving(req.query)
  data ??= new DataSource(req.base, 12)
  const bibles = await Promise.all(req.versions.map(v => data!.bible(v, !!req.strongs?.includes(v))))
  const verses: PageVerse[] = req.refs.map(([book, chapter, verse, mask]) => {
    const key = ((BOOK_INDEX[book] ?? 0) << 20) | (chapter << 10) | verse
    return {
      book, chapter, verse,
      texts: bibles.flatMap((b, vi) => {
        const raw = b.books[book]?.[chapter - 1]?.[verse - 1]
        if (!raw) return []
        const text = plain(raw)
        const matched = vi < 30 ? !!(mask & (1 << vi)) : !!extraMatches.get(key)?.has(vi)
        const ranges = !matched ? []
          : loose ? looseText(b, req.langs?.[vi], text, loose)
          : parsed.node ? highlight(parsed.node, raw, text, req.options) : []
        return [{ version: b.id, text: raw, matched, ranges }]
      }),
    }
  })
  return { type: 'page', seq: req.seq, verses }
}

function looseText(b: Bible, code: string | undefined, text: string, words: string[]) {
  const idx = looseIndex(b, code)
  return looseRanges(text, fixTypos(idx, looseQuery(words, idx.lang)), idx.lang)
}

function post(msg: SearchResponse | PageResponse | ProgressResponse | ErrorResponse) { (self as unknown as Worker).postMessage(msg) }

if (typeof self !== 'undefined') self.onmessage = async (e: MessageEvent<SearchRequest | PageRequest>) => {
  const req = e.data
  try {
    post(req.type === 'search' ? await search(req) : await page(req))
  } catch (err) {
    post({ type: 'error', seq: req.seq, message: String((err as Error).message ?? err) })
  }
}
