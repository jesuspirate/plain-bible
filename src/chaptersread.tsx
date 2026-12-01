// "9 of 21 chapters of John read": one quiet line at the end of a chapter,
// only inside that book. It counts what you've read (lib/readChapters.ts);
// it never asks for more, and there's nothing to keep up.
import { useEffect, useState } from 'preact/hooks'
import { loadRead, markChapterRead, READ_EVENT, readIn } from './lib/readChapters'
import { LISTEN_EVENT, readingAt } from './listen'
import { bookName } from './lib/books'
import { t } from './i18n'

/** A chapter that fits on one screen shows its end at once: it counts only
 *  after a few seconds open, so flipping past it isn't reading it. */
const OPEN_MS = 5_000

/** Counts the chapter open as read once you reach its last verse (or hear it
 *  read aloud), the moment you get there: reading to the bottom is what
 *  people expect to count. (It once also asked for half a minute open, so
 *  reaching the end sooner left the line behind.) */
export function useCountChapter(book: string, chapter: number, lastVerse: number) {
  useEffect(() => {
    if (!lastVerse) return
    let long = false, end = false, done = false
    const check = () => { if (long && end && !done) { done = true; markChapterRead(book, chapter) } }
    const timer = setTimeout(() => { long = true; check() }, OPEN_MS)
    // The last verse on screen (the page may still be laying out: look again).
    let io: IntersectionObserver | undefined, tries = 0, retry = 0
    const watch = () => {
      const el = document.getElementById('v' + lastVerse)
      if (!el || !('IntersectionObserver' in window)) { if (tries++ < 20) retry = window.setTimeout(watch, 500); return }
      io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { end = true; io?.disconnect(); check() } })
      io.observe(el)
    }
    watch()
    // Or heard to the end.
    const heard = () => {
      const at = readingAt()
      if (at && at.book === book && at.chapter === chapter && at.verse >= lastVerse) { end = true; check() }
    }
    addEventListener(LISTEN_EVENT, heard)
    return () => { clearTimeout(timer); clearTimeout(retry); io?.disconnect(); removeEventListener(LISTEN_EVENT, heard) }
  }, [book, chapter, lastVerse])
}

/** The line itself: only once a chapter of a book of several is read. */
export function ChaptersRead({ book, total }: { book: string; total: number }) {
  const [read, setRead] = useState(loadRead)
  useEffect(() => {
    const on = () => setRead(loadRead())
    addEventListener(READ_EVENT, on)
    return () => removeEventListener(READ_EVENT, on)
  }, [])
  const n = readIn(read, book, total)
  if (total < 2 || n < 1) return null
  return <p class="chapters-read muted">{t('{n} of {total} chapters of {book} read', { n, total, book: bookName(book) })}</p>
}
