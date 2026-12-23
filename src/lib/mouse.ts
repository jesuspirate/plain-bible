// With a mouse, the app's words are not text to drag over: the pointer never
// turns into the text cursor except in fields you type in (styles.css,
// html.mouse). The iPad app on a Mac decides its pointer by whether words can
// be picked, so there it takes more than a cursor style. A finger still holds
// a word to pick it, also on an iPad with a trackpad: the class follows what
// is being used.
import { inMacApp } from './install'

const root = () => document.documentElement
export const mouseNow = () => root().classList.contains('mouse')

export function watchMouse() {
  const mac = inMacApp()
  const set = (on: boolean) => { if (mouseNow() !== on) root().classList.toggle('mouse', on) }
  set(mac || matchMedia('(hover: hover) and (pointer: fine)').matches)
  // The Mac app may report its clicks as touches; there is only a mouse there.
  if (mac) return
  const seen = (e: PointerEvent) => set(e.pointerType === 'mouse')
  document.addEventListener('pointerdown', seen, { capture: true, passive: true })
  document.addEventListener('pointermove', seen, { capture: true, passive: true })
}
