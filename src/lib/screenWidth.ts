// The screen's width, measured by the page and kept in --sw for the bars
// fixed at the bottom (the search bar, the reading bar, the verse picker).
//
// They are centred with sums on the screen's width. With vw in those sums,
// an iPad turned on its side and back could keep a width from part way
// through the turn: the search bar ended up narrow, at the bottom left.
// A number the page sets itself is laid out afresh every time it changes,
// and it is measured again a little after each turn, once iOS has settled.

let timers: number[] = []

function measure() {
  // With a mouse, the window's own width, as vw is (scroll bar and all), so
  // nothing moves on a computer. On touch screens the page's width, which a
  // pinch to zoom doesn't change.
  const w = matchMedia('(hover: none)').matches ? document.documentElement.clientWidth : innerWidth
  if (w > 0) document.documentElement.style.setProperty('--sw', w + 'px')
}

function soon() {
  measure()
  timers.forEach(clearTimeout)
  timers = [120, 400, 1000, 2000].map(ms => window.setTimeout(measure, ms))
}

/** Keeps --sw at the screen's width from now on. */
export function watchScreenWidth() {
  soon()
  addEventListener('resize', soon)
  addEventListener('orientationchange', soon)
  addEventListener('pageshow', soon)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') soon() })
  window.visualViewport?.addEventListener('resize', soon)
}
