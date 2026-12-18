// The church screen: a TV, a projector's computer, any browser at /#/tv.
// While nothing is preached it shows 4 digits; the preacher types them once
// (Add a screen) and from then on each sermon from that device comes up here
// by itself: the passage large and clean, in one or two Bibles, with the code
// and square for phones in the corner. Loaded only at /#/tv.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import qrcode from 'qrcode-generator'
import { t } from './i18n'
import { useApp } from './state'
import { Bible } from './lib/data'
import { formatRef } from './lib/refs'
import { plain } from './lib/text'
import { fromStandard } from './lib/versification'
import { holdUpdate } from './lib/update'
import { asRef, LivePassage, openRoom, openScreen, screenDigits, screenSelf } from './lib/live'
import './tv.css'

const followUrl = (code: string) => `${location.origin}/#/live/${code}`

function Qr({ text }: { text: string }) {
  const q = qrcode(0, 'M'); q.addData(text); q.make()
  return <div class="tv-qr" dangerouslySetInnerHTML={{ __html: q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }) }} />
}

/** The screen never sleeps while it's showing. */
function useAwake() {
  useEffect(() => {
    let lock: { release: () => Promise<void> } | undefined
    const ask = () => { if (document.visibilityState === 'visible') (navigator as any).wakeLock?.request('screen').then((l: typeof lock) => { lock = l }).catch(() => {}) }
    ask(); document.addEventListener('visibilitychange', ask)
    return () => { document.removeEventListener('visibilitychange', ask); lock?.release().catch(() => {}) }
  }, [])
}

export function Tv() {
  useAwake()
  // Nothing of the page behind: no scroll bar, no gutter for one.
  useEffect(() => { document.documentElement.classList.add('tv-on'); return () => document.documentElement.classList.remove('tv-on') }, [])
  const [digits, setDigits] = useState<{ pair: string; until: number }>()
  const [failed, setFailed] = useState(false)
  const [room, setRoom] = useState<{ code: string; v: string[] }>()
  const [now, setNow] = useState<LivePassage | null>(null)
  const [n, setN] = useState(0)
  const [handle, setHandle] = useState(() => screenSelf()?.handle)

  // Digits while nothing is preached, new ones before they run out.
  useEffect(() => {
    if (room) return
    let timer = 0, live = true
    const get = () => screenDigits().then(d => {
      if (!live) return
      setDigits(d); setFailed(false); setHandle(screenSelf()?.handle)
      timer = window.setTimeout(get, Math.max(60_000, d.until - Date.now() - 60_000))
    }, () => { if (live) { setFailed(true); timer = window.setTimeout(get, 15_000) } })
    get()
    return () => { live = false; clearTimeout(timer) }
  }, [!!room])
  // Which sermon this screen shows, as the preacher's device says.
  useEffect(() => {
    if (!handle) return
    const s = openScreen(handle, m => { if (m.room && m.v) setRoom({ code: m.room, v: m.v }) })
    return s.stop
  }, [handle])
  // The sermon itself.
  useEffect(() => {
    if (!room) return
    setNow(null); setN(0)
    const r = openRoom(room.code, m => {
      if (m.end || m.gone) { setRoom(undefined); setNow(null); return }
      if (m.now !== undefined) setNow(m.now)
      if (typeof m.n === 'number') setN(m.n)
    }, undefined, true)
    // No update switch (a reload) on the church screen while a sermon is on.
    holdUpdate('live', true)
    return () => { r.stop(); holdUpdate('live', false) }
  }, [room?.code])

  const full = () => document.documentElement.requestFullscreen?.().catch(() => {})
  return (
    <div class="tv" role="main">
      {!room ? <div class="tv-wait">
        <p class="tv-brand">My Quiet Bible</p>
        {digits ? <p class="tv-digits" aria-label={digits.pair.split('').join(' ')}>{digits.pair}</p> : <p class="tv-digits muted">····</p>}
        <p class="tv-how">{failed ? t('Try again') : t('On the preacher’s device: {preach}, then {add}.', { preach: t('Preach this page'), add: t('Add a screen') })}</p>
        {document.fullscreenEnabled && !document.fullscreenElement && <button class="tv-full" onClick={full}>{t('Full screen')}</button>}
      </div> : now ? <Passage p={now} versions={room.v} code={room.code} />
        : <div class="tv-wait">
          <p class="tv-how">{t('Follow on your phone')}</p>
          <p class="tv-digits">{room.code}</p>
          <div class="tv-qr-big"><Qr text={followUrl(room.code)} /></div>
          <p class="tv-url">{location.host}/#/live/{room.code}</p>
          <p class="tv-count" aria-live="polite"><PeopleGlyph /><span>{n}</span></p>
        </div>}
    </div>
  )
}

function Passage({ p, versions, code }: { p: LivePassage; versions: string[]; code: string }) {
  const { data, byId } = useApp()
  const [bibles, setBibles] = useState<(Bible | undefined)[]>([])
  useEffect(() => { Promise.all(versions.map(v => data.bible(v).catch(() => undefined))).then(setBibles) }, [versions.join()])
  const texts = versions.map((v, i) => {
    const b = bibles[i]
    if (!b) return { v, lang: undefined, words: [] as { n: number; w: string }[] }
    const at = fromStandard(b, { book: p.b, chapter: p.c, verses: [p.f ?? 1] })
    const end = p.f && p.t && p.t > p.f ? fromStandard(b, { book: p.b, chapter: p.c, verses: [p.t] }).verses[0] : at.verses[0]
    const ch = b.books[at.book]?.[at.chapter - 1] ?? []
    const from = p.f ? at.verses[0] : 1, to = p.f ? end : Math.min(ch.length, 3)
    const words = ch.slice(from - 1, to).map((x, j) => ({ n: to > from ? from + j : 0, w: x ? plain(x) : '' })).filter(x => x.w)
    if (!p.f && words.length) words[words.length - 1].w += ' …'
    return { v, lang: byId.get(v)?.lang, words }
  })
  // As large as fits: the words shrink only when the passage is long.
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState(5.2)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    let s = 5.2
    el.style.setProperty('--tv-size', `${s}vmin`)
    while (s > 2 && el.scrollHeight > el.clientHeight) { s -= 0.2; el.style.setProperty('--tv-size', `${s}vmin`) }
    setSize(s)
  }, [texts.map(x => x.words.map(w => w.w).join(' ')).join('|')])
  return (
    <div class="tv-passage">
      <p class="tv-ref">{formatRef(asRef(p))}</p>
      <div class="tv-words" ref={box} style={{ '--tv-size': `${size}vmin` }}>
        {texts.map((x, i) => <p class={i ? 'tv-second' : ''} lang={x.lang} dir="auto">
          {x.words.map(w => <>{w.n ? <sup class="tv-vn">{w.n}</sup> : null}{w.w} </>)}
        </p>)}
      </div>
      <div class="tv-corner"><span>{t('Follow on your phone')} · <strong>{code}</strong></span><Qr text={followUrl(code)} /></div>
    </div>
  )
}

function PeopleGlyph() {
  return <svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="9" cy="8" r="3.2" /><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" /><circle cx="17" cy="9" r="2.4" /><path d="M16 14.2c2.8.3 5 2.6 5 5.8" />
  </svg>
}
