// The chapters you've read, book by book: so the end of a chapter can say,
// quietly, "9 of 21 chapters of John read". Not a plan, not a badge, not a
// streak: nothing is asked of you, and nothing reminds you. Kept on this
// device and, signed in, synced with your others (merged by keeping every
// chapter read anywhere).
//
// A chapter counts once you've reached its end (or heard it read to the
// end), and it has been open a few seconds. Chapters read before this came
// (December 2026) weren't recorded anywhere, so they can't be counted.

export type ReadChapters = Record<string, number[]>

const KEY = 'plain-bible:read-chapters'
export const READ_EVENT = 'plain-bible:read-chapters'

/** Only books with whole chapter numbers, each once, in order. */
export function cleanRead(v: unknown): ReadChapters {
  const out: ReadChapters = {}
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out
  for (const [book, cs] of Object.entries(v as Record<string, unknown>)) {
    if (!Array.isArray(cs) || !book || book.length > 12) continue
    const ok = [...new Set(cs.filter(c => Number.isInteger(c) && c > 0 && c < 200) as number[])].sort((a, b) => a - b)
    if (ok.length) out[book] = ok
  }
  return out
}

export function loadRead(): ReadChapters {
  try { return cleanRead(JSON.parse(localStorage.getItem(KEY) || '{}')) } catch { return {} }
}
function saveRead(r: ReadChapters) {
  try { localStorage.setItem(KEY, JSON.stringify(r)) } catch { /* private mode */ }
  try { dispatchEvent(new Event(READ_EVENT)) } catch { /* no window */ }
}

/** Both sets together: a chapter read anywhere is read. */
export function mergeRead(a: ReadChapters | undefined, b: ReadChapters | undefined): ReadChapters {
  const x = cleanRead(a), y = cleanRead(b), out: ReadChapters = {}
  for (const book of new Set([...Object.keys(x), ...Object.keys(y)])) {
    out[book] = [...new Set([...(x[book] ?? []), ...(y[book] ?? [])])].sort((m, n) => m - n)
  }
  return out
}

/** Chapters read on another device (or brought over), added to these. */
export function addRead(more: ReadChapters | undefined) {
  const here = loadRead(), next = mergeRead(here, more)
  if (JSON.stringify(next) !== JSON.stringify(here)) saveRead(next)
}

/** One chapter read. */
export function markChapterRead(book: string, chapter: number) {
  const here = loadRead()
  if (here[book]?.includes(chapter)) return
  saveRead(mergeRead(here, { [book]: [chapter] }))
}

/** How many of a book's `total` chapters you've read. */
export function readIn(r: ReadChapters, book: string, total: number) {
  return (r[book] ?? []).filter(c => c <= total).length
}

/** Stable text, for telling whether two sets differ. */
export const readKey = (r: ReadChapters | undefined) => {
  const c = cleanRead(r)
  return Object.keys(c).sort().map(b => b + ':' + c[b].join(',')).join(';')
}
