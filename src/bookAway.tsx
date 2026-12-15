// "Hide the bars while reading" (Settings, under Big screen): in the open book
// (iPad, computer, monitor, unfolded phone), the book takes the whole height of the
// screen, and the top bar, the search bar and the turning buttons lie over
// its edges. They step aside when you turn a page, so the words have the
// room, and come back with a tap on the top or bottom edge, or the mouse
// brought near one. The book never changes size as they come and go, so the
// words on the page never move.
// It lives on this device only, not in your synced settings: each screen is
// its own (a wide monitor you love as it is, a smaller one you want roomier).
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { t } from './i18n'
import { BOOK_FLIP } from './lib/spread'

const KEY = 'plain-bible:book-away'
const EVENT = 'plain-bible:book-away'

/** Whether "Hide the bars while reading" is ticked on this device. */
export function loadBookAway() { try { return localStorage.getItem(KEY) === '1' } catch { return false } }

export function saveBookAway(on: boolean) {
  try { on ? localStorage.setItem(KEY, '1') : localStorage.removeItem(KEY) } catch { /* private mode */ }
  dispatchEvent(new Event(EVENT))
}

/** The tick on this device, kept up to date as it changes. */
export function useBookAwayTick() {
  const [on, setOn] = useState(loadBookAway)
  useEffect(() => {
    const changed = () => setOn(loadBookAway())
    addEventListener(EVENT, changed)
    return () => removeEventListener(EVENT, changed)
  }, [])
  return on
}

/** How near the top or bottom of the window (px) the mouse brings the bars back. */
const NEAR = 70

export function useBookAway(on: boolean) {
  const [hidden, setHidden] = useState(false)
  const now = useRef(false)
  const set = (h: boolean) => { if (h !== now.current) { now.current = h; setHidden(h) } }
  useEffect(() => {
    if (!on) { set(false); return }
    // Ticked, the book opens with the room already given to the words (the
    // bars would cover the chapter's heading); the faint edges show where they are.
    set(true)
    const flip = () => set(true)
    const near = (e: PointerEvent) => {
      if (!now.current || e.pointerType !== 'mouse') return
      if (e.clientY < NEAR || e.clientY > innerHeight - NEAR) set(false)
    }
    // Search opened from the keyboard ("/") or a link: everything comes back.
    const key = (e: KeyboardEvent) => { if (e.key === '/' || e.key === 'Escape') set(false) }
    addEventListener(BOOK_FLIP, flip)
    addEventListener('pointermove', near, { passive: true })
    addEventListener('keydown', key)
    return () => { removeEventListener(BOOK_FLIP, flip); removeEventListener('pointermove', near); removeEventListener('keydown', key); set(false) }
  }, [on])
  // Before the paint, so the bars move in the same frame as the decision.
  useLayoutEffect(() => {
    const root = document.documentElement
    root.classList.toggle('book-away', on)
    root.classList.toggle('book-hidden', on && hidden)
  }, [on, hidden])
  useLayoutEffect(() => () => { document.documentElement.classList.remove('book-away', 'book-hidden') }, [])
  if (!on || !hidden) return null
  // The top and bottom edges, where the bars were: a faint line shows where to tap.
  return <>
    <button type="button" class="book-edge top" aria-label={t('Show the bars')} onClick={() => set(false)}><span aria-hidden="true" /></button>
    <button type="button" class="book-edge bottom" aria-label={t('Show the bars')} onClick={() => set(false)}><span aria-hidden="true" /></button>
  </>
}
