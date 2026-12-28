// With a mouse, the small lists that a press-and-hold opens (the history
// clock, the Bible switcher, Settings) also open when the pointer rests on
// their button, and close once it has left both the button and the list.
// A click still does what it always did. Fingers and pens never see this.
import { useEffect, useRef } from 'preact/hooks'

const OPEN_AFTER = 350 // resting, not just passing on the way to another button
export const CLOSE_AFTER = 400 // time to cross the gap from the button to the list
export const CLOSE_AFTER_STEPS = 700 // with more lists open beside it there is more to slip off of

const canHover = () => typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches

export function useHoverPeek(open: boolean, show: () => void, hide: () => void, closeAfter: () => number = () => CLOSE_AFTER) {
  const timer = useRef<number>()
  const byHover = useRef(false)
  // Closed some other way (a pick, Esc, a click outside): it's no longer ours.
  useEffect(() => { if (!open) { byHover.current = false; clearTimeout(timer.current) } }, [open])
  useEffect(() => () => clearTimeout(timer.current), [])
  const onPointerEnter = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || !canHover()) return
    clearTimeout(timer.current)
    if (open) return
    timer.current = window.setTimeout(() => { byHover.current = true; show() }, OPEN_AFTER)
  }
  const onPointerLeave = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return
    clearTimeout(timer.current)
    if (byHover.current) timer.current = window.setTimeout(() => { byHover.current = false; hide() }, closeAfter())
  }
  // A click on the button itself: whatever it does, the pending open is off.
  // A click in the list: the pointer is there, so a pending close is off too.
  const cancel = () => clearTimeout(timer.current)
  return { onPointerEnter, onPointerLeave, cancel, byHover }
}
