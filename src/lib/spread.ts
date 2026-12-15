// An open book on a wide screen: the chapter flows down two pages side by
// side, and you turn the page instead of scrolling. The pages are the CSS
// columns of one block (`.spread-flow`); the page window shows two of them
// at a time and slides along to show the next two. Nothing here loads or
// stores anything, so the book opens as quickly as the phone page does.

import { useEffect, useState } from 'preact/hooks'

/** A phone that unfolds, lying open (and a small tablet on its side): a touch
 *  screen too wide for a phone, about as wide as it is tall or wider. The
 *  fold runs down the middle of it, which is where the book's spine is. An
 *  iPad held upright is much taller than wide, and stays one page. */
export const UNFOLDED = '(hover: none) and (min-width: 600px) and (max-width: 999.98px) and (min-aspect-ratio: 4/5) and (min-height: 520px)'

/** Where the open book is used: an iPad on its side, computers and unfolded phones, not phones or an iPad held upright. */
export const WIDE = `(min-width: 1000px) and (min-aspect-ratio: 5/4) and (min-height: 600px), ${UNFOLDED}`

/** A tablet held upright: a touch screen wide enough for two narrow pages,
 *  taller than wide. The open book is only used here when asked for
 *  (Settings, Big screen, "Two pages when held upright too"). */
export const UPRIGHT = '(hover: none) and (min-width: 700px) and (min-height: 900px) and (max-aspect-ratio: 5/4)'

/** Whether the screen is one the open book is used on now; follows the iPad turning and the window being resized. `upright`: also on a tablet held upright. */
export function useWide(upright = false) {
  const q = upright ? `${WIDE}, ${UPRIGHT}` : WIDE
  const [wide, setWide] = useState(() => matchMedia(q).matches)
  useEffect(() => {
    const m = matchMedia(q), on = () => setWide(m.matches)
    on()
    m.addEventListener?.('change', on)
    return () => m.removeEventListener?.('change', on)
  }, [q])
  return wide
}

/**
 * How wide (in the book's own letters, em) a page may grow before its lines
 * get too long to follow from one end to the other: past this, on a wide
 * monitor, each page is set in two columns, as a big printed Bible is, and
 * the book fills the screen instead of leaving wide empty sides.
 */
export const TWO_COLUMNS_EM = 50

/** Whether the open book in `box` sets each page in two columns (the room a page has, beside the 30px kept free at each side, is over TWO_COLUMNS_EM). */
export function twoColumns(box: HTMLElement) {
  const em = parseFloat(getComputedStyle(box).fontSize) || 16
  return innerWidth / 2 - 30 >= TWO_COLUMNS_EM * em
}

/** The width of one page in pixels. */
export const pageWidth = (win: HTMLElement) => win.clientWidth / 2

/** Which page (column, from 0) a box starting at `left` is on. */
const pageAt = (flow: HTMLElement, left: number, pw: number) =>
  Math.max(0, Math.floor((left - flow.getBoundingClientRect().left + 1) / pw))

/** How many spreads (pairs of pages) the chapter fills. */
export function sheetsOf(flow: HTMLElement, pw: number) {
  let last = 0
  for (const el of flow.querySelectorAll<HTMLElement>(':scope > *, :scope > .para > .pv')) {
    const r = el.getClientRects()
    if (r.length) last = Math.max(last, pageAt(flow, r[r.length - 1].left, pw))
  }
  return Math.floor(last / 2) + 1
}

/** The spread a verse starts on. */
export function sheetOf(flow: HTMLElement, el: HTMLElement, pw: number) {
  const r = el.getClientRects()
  return r.length ? Math.floor(pageAt(flow, r[0].left, pw) / 2) : 0
}

/** The first verse that starts on spread `k`, or the one carried over onto it. */
export function firstVerseOn(flow: HTMLElement, k: number, pw: number) {
  let n = 0
  for (const el of flow.querySelectorAll<HTMLElement>('[id^="v"]')) {
    const r = el.getClientRects()
    if (!r.length) continue
    // Starting on an earlier spread (carried over onto this one): not this
    // one, so that the spread it's saved on is the one it opens on again.
    if (Math.floor(pageAt(flow, r[0].left, pw) / 2) < k) continue
    n = +el.id.slice(1)
    break
  }
  return n
}

/** A still copy of the book (the page window and its pages), with nothing in it that can be tapped or found by id. */
export function copyOf(win: HTMLElement) {
  const c = win.cloneNode(true) as HTMLElement
  c.style.transform = ''
  const flow = c.querySelector<HTMLElement>('.spread-flow')
  if (flow) flow.style.transform = ''
  for (const el of c.querySelectorAll('[id]')) el.removeAttribute('id')
  for (const el of c.querySelectorAll('button')) el.tabIndex = -1
  return c
}

/** One page of a copy, `page` pages along, in a pane the size of a page.
 *  The copy is copied again unless it is `mine` to keep (nobody else uses it). */
function pane(copy: HTMLElement, page: number, pw: number, side: 'left' | 'right', face = '', mine = false) {
  const p = document.createElement('div')
  p.className = `leaf-pane ${side} ${face}`.trim()
  const c = mine ? copy : copy.cloneNode(true) as HTMLElement
  const flow = c.querySelector<HTMLElement>('.spread-flow') ?? c
  // Moved along by its place, not by a transform: a transform makes the
  // whole chapter, every page of it, a layer of its own that Safari has to
  // draw before the page can turn. That took long enough for the first part
  // of a turn to be lost (the page jumped in already half turned, words
  // jumping with it), and such a layer was drawn through the page's back.
  if (page) { flow.style.transform = ''; flow.style.left = `${-page * pw}px` }
  p.append(c)
  // Light and shadow over the page, all unseen until the page turns: its
  // own shade as it tilts away from the light (leaf-shade), the light it
  // catches as it bends (leaf-shine), and the fold deepening as the book
  // bends at the spine (leaf-deep).
  for (const name of ['leaf-shade', 'leaf-shine', 'leaf-deep']) {
    const d = document.createElement('div')
    d.className = name
    p.append(d)
  }
  return p
}

// How a page turns: it moves from the first moment, as a page let go of
// does, and settles gently.
const EASE = 'cubic-bezier(.3, .2, .2, 1)'
/** When in the turn (0 to 1 of its time) the page is p of the way over: EASE, read backward. */
function timeAt(p: number) {
  const curve = (a: number, b: number, s: number) => 3 * (1 - s) * (1 - s) * s * a + 3 * (1 - s) * s * s * b + s * s * s
  let lo = 0, hi = 1
  for (let i = 0; i < 24; i++) { const s = (lo + hi) / 2; if (curve(.2, 1, s) < p) lo = s; else hi = s }
  return curve(.3, .2, (lo + hi) / 2)
}

/**
 * How far a finger pulls a page (of width pw) for it to stand on its edge:
 * well under the page's own width, so the thumb of the hand holding an
 * unfolded phone can take a page over.
 */
export const pullHalf = (pw: number) => Math.max(90, Math.min(220, pw * .42))

export interface Leaf {
  /** Put the page that will show when it lands in place (the next chapter, once drawn). */
  fill(copy: HTMLElement, page: number): void
  /** Turn it over; resolves once it has landed and is gone. */
  turn(): Promise<void>
  /** Land quickly from wherever it is: another turn is waiting behind it. */
  hurry(): void
  /**
   * Under a finger: the page stands where the finger has it, from lying
   * where it was (0) to nearly on its edge (just under a half), and waits.
   */
  hold(p: number): void
  /**
   * The finger lets go: the page falls on over (true) or goes back down
   * where it was (false). Resolves once it has landed and is gone.
   */
  letGo(on: boolean): Promise<void>
  /** Take it away at once, wherever it is. */
  drop(): void
}

/**
 * Lays a page over the book that turns over the spine like paper: going on,
 * the right page lifts and comes down on the left; going back, the left page
 * comes over to the right. Under it, the page that stays where it is. Until
 * `fill` is called, the leaf's other side is blank, which nobody sees: it
 * faces down.
 */
export function leaf(box: HTMLElement, from: HTMLElement, k: number, dir: 1 | -1, pw: number, ms: number): Leaf {
  const layer = document.createElement('div')
  layer.className = 'leaf-layer'
  layer.setAttribute('aria-hidden', 'true')
  // You look down on the book from about seven pages' width away: the page
  // in the air comes toward you, so its free edge grows a little and its top
  // and bottom slant, as paper's do. (Set here, on the turning page's own
  // parent: one level further up it does nothing.)
  const PERSPECTIVE = Math.max(1600, pw * 7)
  layer.style.perspective = `${PERSPECTIVE}px`
  // The page that stays still: the left one going on, the right one going back.
  const still = pane(from, dir === 1 ? 2 * k : 2 * k + 1, pw, dir === 1 ? 'left' : 'right')
  layer.append(still)
  // The shadows lying on the book itself, cut off at its edges: the dusk in
  // the valley between the lifted page and the one it uncovers (under), the
  // shadow the page throws away from the light (cast), and the dark line
  // where its edge is close to the page below (near).
  const ground = document.createElement('div')
  ground.className = 'leaf-ground'
  const under = document.createElement('div')
  under.className = `leaf-under ${dir === 1 ? 'right' : 'left'}`
  const cast = document.createElement('div')
  cast.className = 'leaf-cast'
  const near = document.createElement('div')
  near.className = 'leaf-near'
  ground.append(under, cast, near)
  layer.append(ground)
  const sheet = document.createElement('div')
  sheet.className = 'leaf'
  // Going on, the side you see first is today's right page; going back,
  // the leaf starts over on the left showing today's left page.
  const shown = pane(from, dir === 1 ? 2 * k + 1 : 2 * k, pw, 'right', dir === 1 ? 'front' : 'back', true)
  let hidden = document.createElement('div')
  hidden.className = `leaf-pane right ${dir === 1 ? 'back' : 'front'}`
  // The side facing down is not there at all until the page stands on its
  // edge (turn fades it in). Safari can draw a side that faces away straight
  // through the page: going back, the page waits on the left, turned over,
  // and its other side (the page before) showed through it, mirrored.
  hidden.style.opacity = '0'
  sheet.append(shown, hidden)
  if (dir === -1) sheet.style.transform = 'rotateY(-180deg)'
  layer.append(sheet)
  box.append(layer)
  let runs: Animation[] = []
  let gone = false
  let made: Promise<void> | undefined
  // Held under a finger, and how far over the finger has it.
  let held = false, want = 0
  const drop = () => {
    if (gone) return
    gone = true
    runs.forEach(a => a.cancel())
    layer.remove()
  }
  return {
    fill(copy, page) {
      const p = pane(copy, page, pw, 'right', dir === 1 ? 'back' : 'front', true)
      p.style.opacity = '0'
      hidden.replaceWith(p)
      hidden = p
    },
    turn: async () => { await build(); return landed() },
    hold(p) {
      want = Math.max(0, Math.min(.49, p))
      if (held) return seek()
      held = true
      build().then(() => { if (!held || gone) return; runs.forEach(r => r.pause()); seek() })
    },
    async letGo(on) {
      await build()
      if (gone) return
      held = false
      // On over, it picks up the turn from where it stands, at the turn's
      // own pace; back, it runs the same way down again.
      for (const r of runs) on ? r.play() : r.reverse()
      return landed()
    },
    hurry() {
      const sheetRun = runs[0]
      if (gone || !sheetRun) return
      const left = ms - Number(sheetRun.currentTime ?? 0)
      // Quicker, never a snap: at most three times its pace, so a page caught
      // early still turns over where you can see it.
      const rate = Math.min(3, Math.max(1, left / 130))
      for (const r of runs) { try { r.updatePlaybackRate(rate) } catch { r.playbackRate = rate } }
    },
    drop,
  }
  /** Sets the page going (once: asked again, the same start). */
  function build() { return made ??= make() }
  async function make() {
    if (gone) return
    // Let the copy be drawn once, lying still, before it moves: started
    // in the same moment it is made, the turn's first frames are lost
    // while the browser is still drawing it, and it seems to jump in.
    await new Promise<void>(go => { requestAnimationFrame(() => requestAnimationFrame(() => go())); setTimeout(go, 150) })
    if (gone) return
    const [a, b] = dir === 1 ? ['rotateY(0deg)', 'rotateY(-180deg)'] : ['rotateY(-180deg)', 'rotateY(0deg)']
    const opts = { duration: ms, easing: EASE, fill: 'both' as FillMode }
    // Every shadow follows the page's own movement (the same easing), so
    // nothing appears or goes at once: the page in the air darkens until
    // it stands on its edge, and its other side comes out of the shadow
    // from there; the page it comes down on darkens under it, and the one
    // it uncovers comes into the light; the fold deepens as the page
    // lifts and eases back as it lands. All of them start and end at
    // nothing, so the book looks the same just before the turn, and just
    // after, as it does lying still.
    const part = (pane: Element, name: string) => pane.querySelector<HTMLElement>('.' + name)
    const fade = (el: HTMLElement | null, frames: Keyframe[]) => el ? [el.animate(frames, opts)] : []
    // The light comes from the upper left, as a lamp beside the book
    // would, and every shadow is worked out from where the page is: t is
    // how far the turn has come (0 lying where it was, .5 standing on its
    // edge, 1 landed), in steps close enough to follow the curve.
    const STEPS = 24
    const steps = (at: (t: number) => Keyframe) => Array.from({ length: STEPS + 1 }, (_, i) => ({ ...at(i / STEPS), offset: i / STEPS }))
    const smooth = (lo: number, hi: number, x: number) => { const v = Math.min(1, Math.max(0, (x - lo) / (hi - lo))); return v * v * (3 - 2 * v) }
    // Every shadow is at nothing while the page in the air is level, or
    // nearly, with the pages lying flat (the first and last of the way).
    // Lying level, a browser may draw either one on top, frame by frame,
    // so whatever differs between them flickers.
    const air = (t: number) => smooth(.04, .14, t) * (1 - smooth(.86, .96, t))
    /** How far the page leans from lying flat: 0 flat, 1 on its edge. */
    const up = (t: number) => Math.sin(Math.PI * t)
    const lean = (t: number) => 1 - Math.abs(Math.cos(Math.PI * t))
    // The page's two sides. Its front leans toward the lamp as it stands
    // up, so it stays light and catches a soft shine where it bends; its
    // back leans away, so it is in its own shade, deepest on its edge.
    const side = (pane: Element, first: boolean) => {
      const lit = !pane.classList.contains('back')
      const mine = (t: number) => first ? t <= .5 : t >= .5
      return [
        ...fade(part(pane, 'leaf-shade'), steps(t => ({ opacity: !mine(t) ? 0 : air(t) * (lit ? .42 * lean(t) : Math.min(1, 1.05 * lean(t) + .3 * up(t))) }))),
        ...fade(part(pane, 'leaf-shine'), steps(t => ({ opacity: !mine(t) || !lit ? 0 : air(t) * Math.sin(Math.PI * Math.min(1, 2.2 * lean(t))) }))),
      ]
    }
    // Where the page's free edge is seen from above the spine, in pixels
    // (left of it below zero), and how high it stands off the book. The
    // edge comes toward you as it lifts, so it looks a little bigger and
    // reaches a little further out than a flat drawing would have it.
    const high = (t: number) => pw * up(t)
    const edge = (t: number) => dir * pw * Math.cos(Math.PI * t) * PERSPECTIVE / (PERSPECTIVE - high(t))
    const band = (from: number, wide: number) => `translateX(${from.toFixed(1)}px) scaleX(${(wide / pw).toFixed(4)})`
    runs = [
      sheet.animate([{ transform: a }, { transform: b }], opts),
      // A shadow on a side of the page that is turned away is at nothing.
      // Safari, and so the iPhone, iPad and Mac apps, can draw a layer on
      // the hidden side straight through the page: the shade left on the
      // side that went down showed over the page as it landed, in flashes.
      ...side(shown, true),
      ...side(hidden, false),
      ...fade(part(shown, 'leaf-deep'), [{ opacity: 0 }, { opacity: 0, offset: .05 }, { opacity: 1, offset: .3 }, { opacity: 1, offset: .47 }, { opacity: 0, offset: .5 }, { opacity: 0 }]),
      ...fade(part(hidden, 'leaf-deep'), [{ opacity: 0 }, { opacity: 0, offset: .5 }, { opacity: 1, offset: .53 }, { opacity: 1, offset: .7 }, { opacity: 0, offset: .92 }, { opacity: 0 }]),
      // The page being landed on: the valley closing over it darkens by the spine.
      ...fade(part(still, 'leaf-shade'), steps(t => ({ opacity: air(t) * smooth(.5, .72, t) * .9 }))),
      ...fade(part(still, 'leaf-deep'), [{ opacity: 0 }, { opacity: 0, offset: .05 }, { opacity: 1, offset: .3 }, { opacity: 1, offset: .7 }, { opacity: 0, offset: .92 }, { opacity: 0 }]),
      // The page being uncovered: dusk by the spine while the page stands
      // over it, clearing as the page goes over to the other side.
      ...fade(under, steps(t => ({ opacity: air(t) * (t <= .5 ? up(t) : 1 - smooth(.5, .8, t)) }))),
      // The shadow the page throws: it starts under the free edge and
      // falls to the right, away from the lamp, longer and softer the
      // higher the edge stands, short and dark as it nears the book. Going
      // on it trails the lifting page; going back it runs ahead of the
      // landing one.
      // It begins just under the page, never outside it: the few pixels
      // that showed beyond the page's edge, once it was over on the left,
      // were a dark line down the left page. Over there the page still
      // keeps the lamp off the right page for a moment, so the shadow
      // begins at the spine, and draws back to it as the page comes down.
      ...fade(cast, steps(t => { const from = Math.max(0, edge(t) - 3), wide = Math.max(0, edge(t) + high(t) * .4 + 10 - from); return { transform: band(from, wide), opacity: wide < 1 ? 0 : air(t) * smooth(0, .22, up(t)) * (1 - .5 * up(t)) } })),
      // And on the lamp's side of the edge, only the dusk under a page
      // that keeps the room's light off the one below: close and dark
      // when the edge is low, wide and faint when it stands high.
      ...fade(near, steps(t => ({ transform: band(edge(t) + 3, -(high(t) * .2 + 10)), opacity: edge(t) > -1 ? 0 : air(t) * smooth(0, .18, up(t)) * (1 - .72 * up(t)) * .8 }))),
    ]
    // The copy of the page being landed on goes away just before the
    // turning page lies on it (by then all but its outer margin is
    // covered, and under it is the real page, the same). Two layers
    // lying level are drawn either one on top, frame by frame, in
    // Safari's engine, which flickered through the turn's last moments.
    runs.push(still.animate([{ opacity: 1 }, { opacity: 1, offset: .9 }, { opacity: 0, offset: .92 }, { opacity: 0 }], opts))
    // Each side of the turning page is there only while it faces you. The
    // switch happens halfway, when the page stands on its edge and neither
    // side can be seen. Telling a side it has a back (backface-visibility)
    // is not enough in Safari, and so in the iPhone, iPad and Mac apps: a
    // page moved along its chapter is a layer of its own, and that layer
    // was drawn through the page, back to front, over the page it landed
    // on (its words, mirrored and pale, over the top of the left page).
    runs.push(
      shown.animate([{ opacity: 1 }, { opacity: 1, offset: .5 }, { opacity: 0, offset: .5 }, { opacity: 0 }], opts),
      hidden.animate([{ opacity: 0 }, { opacity: 0, offset: .5 }, { opacity: 1, offset: .5 }, { opacity: 1 }], opts),
    )
    // The words on the page in the air fade as it stands up, and come back
    // as it lies down: seen at a steep angle they were squeezed into tall,
    // thin letters that seemed to jump about over the middle of the book.
    // The paper still turns; only its words rest while it is on its edge.
    const words = (pane: Element) => pane.querySelector<HTMLElement>('article')
    const sw = words(shown), hw = words(hidden)
    // A page in the hand keeps its words until it is nearly on its edge:
    // it can be held half lifted for as long as you like, and it moves
    // only as fast as the finger does.
    const out = held ? [.3, .46] : [.12, .36]
    if (sw) runs.push(sw.animate([{ opacity: 1 }, { opacity: 1, offset: out[0] }, { opacity: 0, offset: out[1] }, { opacity: 0 }], opts))
    if (hw) runs.push(hw.animate([{ opacity: 0 }, { opacity: 0, offset: .64 }, { opacity: 1, offset: .88 }, { opacity: 1 }], opts))
  }
  /** Resolves once the page has landed (either way) and is gone. */
  function landed() {
    return new Promise<void>(done => {
      if (gone) return done()
      // iPhone and iPad can leave an animation frozen (Low Power Mode, the
      // app put away); it lands anyway a little after it should have.
      const late = window.setTimeout(end, ms + 400)
      function end() { clearTimeout(late); drop(); done() }
      Promise.all(runs.map(r => r.finished)).then(end, end)
    })
  }
  /** Stands every part of the turn where the finger has the page. */
  function seek() {
    if (gone || !runs.length) return
    const at = ms * timeAt(want)
    for (const r of runs) r.currentTime = at
  }
}
