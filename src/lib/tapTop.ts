/**
 * iPhone and iPad: a tap on the clock at the top of the screen goes back to
 * the top, for a layer that scrolls inside itself (study mode).
 *
 * iOS only does this for the page itself: it scrolls the page to its top and
 * tells nobody. So while the layer is open the page is kept one pixel from its
 * top. When it lands on 0 with no finger, wheel or key behind it, that was the
 * clock: `onTop` runs and the page goes back to its pixel.
 *
 * The reader under the layer must not move: the body is held where it was
 * (fixed, `top` set to how far down it was) and put back on `release`.
 */
export function holdForTapTop(onTop: () => void): () => void {
  const html = document.documentElement, body = document.body
  const y = scrollY
  body.style.top = `${-y}px`
  html.classList.add('tap-top')
  const toPixel = () => { if (scrollY !== 1) scrollTo(0, 1) }
  toPixel()

  // Anything you do yourself: a finger, the wheel, a key, the keyboard coming
  // or going. The clock tap does none of these.
  let fingers = 0, quiet = 0, timer = 0
  const busy = () => { quiet = Date.now() + 700 }
  const down = (e: TouchEvent) => { fingers = e.touches.length; busy() }
  const up = (e: TouchEvent) => { fingers = e.touches.length; busy(); later() }
  const later = () => { clearTimeout(timer); timer = window.setTimeout(() => { if (!fingers) toPixel() }, 750) }
  const onScroll = () => {
    if (scrollY >= 1) return
    if (!fingers && Date.now() > quiet) { onTop(); toPixel() }
    else later()
  }
  const opts = { passive: true, capture: true }
  addEventListener('touchstart', down, opts)
  addEventListener('touchend', up, opts)
  addEventListener('touchcancel', up, opts)
  for (const n of ['touchmove', 'wheel', 'keydown', 'focusin', 'focusout']) addEventListener(n, busy, opts)
  visualViewport?.addEventListener('resize', busy)
  addEventListener('scroll', onScroll, { passive: true })

  return () => {
    clearTimeout(timer)
    removeEventListener('touchstart', down, opts)
    removeEventListener('touchend', up, opts)
    removeEventListener('touchcancel', up, opts)
    for (const n of ['touchmove', 'wheel', 'keydown', 'focusin', 'focusout']) removeEventListener(n, busy, opts)
    visualViewport?.removeEventListener('resize', busy)
    removeEventListener('scroll', onScroll)
    html.classList.remove('tap-top')
    body.style.top = ''
    scrollTo(0, y)
  }
}

/** The scrollers (`which`, a selector) in `layer` that show on screen and
 *  aren't at their top go up. */
export function scrollShownToTop(layer: HTMLElement, which: string) {
  for (const el of layer.querySelectorAll<HTMLElement>(which)) {
    if (el.scrollTop <= 0) continue
    const r = el.getBoundingClientRect()
    // A phone shows one side at a time; the other waits off screen.
    if (r.right <= 1 || r.left >= innerWidth - 1 || !r.height) continue
    el.scrollTo({ top: 0, behavior: 'smooth' })
  }
}
