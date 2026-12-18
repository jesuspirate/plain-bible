// Live sermons on screen: the preacher's bar, the card with the code, the
// pill on phones following, and the card when the sermon ends. Loaded only
// once a sermon is started or followed (app.tsx), so reading carries none
// of it. The rules and the connection are in lib/live.ts.
import { useEffect, useRef, useState } from 'preact/hooks'
import qrcode from 'qrcode-generator'
import { t } from './i18n'
import { go, openSettings, openStudy, parseHash, sharedPath, useApp } from './state'
import { formatRef } from './lib/refs'
import { overlayOpen } from './lib/overlay'
import type { Translation } from './lib/data'
import { BackIcon, CloseIcon } from './icons'
import { newPage, studyPages } from './lib/study'
import {
  asRef, endRoom, following, Hosting, hosting, keptText, LIVE_EVENT, LIVE_SEND, LIVE_SHOWN, LivePassage, openRoom,
  RoomNews, samePassage, saveHosting, showInRoom, startRoom, unfollow, addScreen, screens, saveScreens, toScreens,
  follow, linkUrl, myLink, openLink, roomNow, waitFor, waiting,
} from './lib/live'
import './live.css'

const refOf = (p: LivePassage) => formatRef(asRef(p))
/** The address the square opens and people type: no account, no app needed first. */
export const followUrl = (code: string) => `${location.origin}/#/live/${code}`

function useLiveState() {
  const [, tick] = useState(0)
  useEffect(() => {
    const on = () => tick(n => n + 1)
    addEventListener(LIVE_EVENT, on); addEventListener('storage', on)
    return () => { removeEventListener(LIVE_EVENT, on); removeEventListener('storage', on) }
  }, [])
  return { host: hosting(), fol: following(), wait: waiting() }
}

export function LiveLayer({ start, onStarted, slides, onSlidesClosed }: {
  start?: { list: LivePassage[]; page?: string }; onStarted: () => void; slides?: boolean; onSlidesClosed?: () => void
}) {
  const { host, fol, wait } = useLiveState()
  const { sync } = useApp()
  const [asking, setAsking] = useState<{ list: LivePassage[]; page?: string; signIn?: boolean; busy?: boolean; failed?: boolean }>()
  const [codeCard, setCodeCard] = useState(false)
  const [ended, setEnded] = useState<{ shown: LivePassage[]; never?: boolean }>()

  // "Preach this page" in Study mode (app.tsx hands it over).
  const begin = (d: { list: LivePassage[]; page?: string }) => {
    if (hosting()) { setCodeCard(true); return }
    const token = sync.account?.token
    if (!token) { setAsking({ ...d, signIn: true }); return }
    setAsking({ ...d, busy: true })
    startRoom(token).then(r => {
      const h = { code: r.code, key: r.key, ends: r.ends, list: d.list, at: -1, page: d.page }
      saveHosting(h)
      // The church screens added before show this sermon by themselves.
      toScreens(h).catch(() => {})
      setAsking(undefined); setCodeCard(true)
    }, () => setAsking({ ...d, failed: true }))
  }
  useEffect(() => { if (start) { begin(start); onStarted() } }, [start])

  return <>
    {host && <HostBar host={host} onCode={() => setCodeCard(true)} />}
    {fol && !host && <FollowPill code={fol.code} onEnded={setEnded} />}
    {ended && <EndCard {...ended} onClose={() => setEnded(undefined)} />}
    {codeCard && host && <CodeCard host={host} onClose={() => setCodeCard(false)} />}
    {wait && !fol && !host && <WaitCard handle={wait.handle} />}
    {slides && <SlidesCard onClose={() => onSlidesClosed?.()} />}
    {asking && (asking.signIn || asking.failed) && <Card onClose={() => setAsking(undefined)}>
      <p class="lv-say">{asking.signIn ? t('Sign in to preach live. Following needs no account.') : t('Try again')}</p>
      {asking.signIn
        ? <button class="primary" onClick={() => { setAsking(undefined); openSettings('sync') }}>{t('Go to Settings → Account')}</button>
        : <button class="primary" onClick={() => { setAsking(undefined); begin({ list: asking.list, page: asking.page }) }}>{t('Try again')}</button>}
    </Card>}
  </>
}

function Card({ children, onClose, wide }: { children: preact.ComponentChildren; onClose: () => void; wide?: boolean }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    addEventListener('keydown', key, true)
    return () => removeEventListener('keydown', key, true)
  }, [])
  return (
    <div class="lv" role="dialog" aria-modal="true">
      <div class="lv-dim" onClick={onClose} />
      <div class={'lv-card' + (wide ? ' wide' : '')}>
        <button class="close-btn lv-x" aria-label={t('Close')} title={t('Close')} onClick={onClose}><CloseIcon size={22} /></button>
        {children}
      </div>
    </div>
  )
}

function Qr({ text, size = 200 }: { text: string; size?: number }) {
  const svg = (() => { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }) })()
  return <div class="lv-qr" style={{ width: `${size}px`, height: `${size}px` }} dangerouslySetInnerHTML={{ __html: svg }} />
}

// ---- the preacher ----------------------------------------------------------------

/** Sends a passage to everyone following, and moves your own Bible there. */
async function show(h: Hosting, p: LivePassage, at = h.list.findIndex(x => samePassage(x, p))) {
  const list = at >= 0 ? h.list : [...h.list.slice(0, h.at + 1), p, ...h.list.slice(h.at + 1)]
  const next = { ...h, list, at: at >= 0 ? at : h.at + 1 }
  saveHosting(next)
  dispatchEvent(new CustomEvent(LIVE_SHOWN, { detail: p }))
  try { const r = await showInRoom(next, p); saveHosting({ ...hosting() ?? next, ends: r.ends }) }
  catch (e) { if ((e as { status?: number }).status === 410) saveHosting(null); else throw e }
}

// While preaching, the screen stays on (as while praying): a preacher who
// steps away from the pulpit comes back to the notes as they were, no
// unlocking. The phone or tablet drops the lock when the app goes to the
// background, so it's asked for again on return. In the App Store app,
// navigator.wakeLock is answered natively (ios AwakeBridge, Mac too).
function useAwake() {
  useEffect(() => {
    let lock: WakeLockSentinel | undefined, asking = false, on = true
    const ask = () => {
      if (!on || document.visibilityState !== 'visible' || (lock && !lock.released) || asking || !navigator.wakeLock) return
      asking = true
      navigator.wakeLock.request('screen').then(l => { asking = false; if (on) lock = l; else l.release().catch(() => {}) }, () => { asking = false })
    }
    ask()
    document.addEventListener('visibilitychange', ask)
    return () => { on = false; document.removeEventListener('visibilitychange', ask); lock?.release().catch(() => {}) }
  }, [])
}

function HostBar({ host, onCode }: { host: Hosting; onCode: () => void }) {
  const { settings } = useApp()
  const [n, setN] = useState(0)
  const [ending, setEnding] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const room = openRoom(host.code, (m: RoomNews) => {
      if (typeof m.n === 'number') setN(m.n)
      if (m.end || m.gone) saveHosting(null)
    }, host.key)
    return room.stop
  }, [host.code])
  useEffect(() => { document.documentElement.classList.add('live-hosting'); return () => document.documentElement.classList.remove('live-hosting') }, [])
  useAwake()
  // The preacher's own Bible follows too, when Study mode isn't open to take it.
  useEffect(() => {
    const on = (e: Event) => {
      if (document.querySelector('.study')) return
      const p = (e as CustomEvent<LivePassage>).detail
      go(sharedPath(settings.version, p.b, p.c, p.f, p.t), true)
    }
    addEventListener(LIVE_SHOWN, on)
    return () => removeEventListener(LIVE_SHOWN, on)
  }, [settings.version])
  // Taps on a page's passages in Study mode.
  useEffect(() => {
    const on = (e: Event) => { const h = hosting(); if (h) send(h, (e as CustomEvent<LivePassage>).detail) }
    addEventListener(LIVE_SEND, on)
    return () => removeEventListener(LIVE_SEND, on)
  }, [])
  const send = (h: Hosting, p: LivePassage, at?: number) => { setFailed(false); show(h, p, at).catch(() => setFailed(true)) }

  const next = host.list[host.at + 1], back = host.at > 0 ? host.list[host.at - 1] : undefined
  const end = () => { const h = hosting(); saveHosting(null); setEnding(false); if (h) endRoom(h).catch(() => {}) }
  return <>
    <div class="lv-bar" role="toolbar" aria-label={t('Live · {code}', { code: host.code })}>
      <button class="lv-code" onClick={onCode}><span class="lv-dot" />{t('Live · {code}', { code: host.code })}
        <span class="lv-n" aria-label={String(n)}><PeopleGlyph />{n}</span></button>
      {failed && <button class="lv-retry" onClick={() => { const h = hosting(); const p = h?.list[h.at]; if (h && p) send(h, p, h.at) }}>{t('Try again')}</button>}
      <span class="lv-now">{host.at >= 0 && host.list[host.at] ? refOf(host.list[host.at]) : ''}</span>
      <button class="lv-round" aria-label={t('Back')} disabled={!back} onClick={() => back && send(host, back, host.at - 1)}><BackIcon size={22} /></button>
      {/* After the last passage there is nothing next: no pale "Next · …" that looks broken. */}
      {next && <button class="primary lv-next" onClick={() => send(host, next, host.at + 1)}>
        {host.at < 0 ? t('Start · {ref}', { ref: refOf(next) }) : t('Next · {ref}', { ref: refOf(next) })}
      </button>}
      <button class="lv-end" onClick={() => setEnding(true)}>{t('End the sermon')}</button>
    </div>
    {ending && <Card onClose={() => setEnding(false)}>
      <p class="lv-say"><strong>{t('End the sermon for everyone?')}</strong></p>
      <div class="lv-two">
        <button class="lv-stop" onClick={end}>{t('End the sermon')}</button>
        <button class="primary" onClick={() => setEnding(false)}>{t('Keep going')}</button>
      </div>
    </Card>}
  </>
}

function CodeCard({ host, onClose }: { host: Hosting; onClose: () => void }) {
  const first = host.list[0]
  const [adding, setAdding] = useState(false)
  const [slides, setSlides] = useState(false)
  if (adding) return <ScreenCard host={host} onClose={() => setAdding(false)} />
  if (slides) return <SlidesCard onClose={() => setSlides(false)} />
  return <Card onClose={onClose} wide>
    <h2 class="lv-title">{t('You’re live')}</h2>
    <p class="lv-why">{t('People follow with these 4 numbers or by scanning the square. Only the passages go out, never your notes.')}</p>
    <p class="lv-digits" aria-label={host.code.split('').join(' ')}>{host.code}</p>
    <Qr text={followUrl(host.code)} />
    <p class="lv-url">{location.host}/#/live/{host.code}</p>
    {host.at < 0 && first
      ? <button class="primary lv-big" onClick={() => { onClose(); show(host, first, 0).catch(() => {}) }}>{t('Start · {ref}', { ref: refOf(first) })}</button>
      : <button class="primary lv-big" onClick={onClose}>{t('Done')}</button>}
    <button class="lv-screen" onClick={() => setAdding(true)}><ScreenGlyph />{t('Add a screen')}</button>
    <button class="lv-screen" onClick={() => setSlides(true)}><QrGlyph />{t('QR code for your slides')}</button>
  </Card>
}

/** The preacher's lasting QR code: the same every week, for the countdown
 *  slide or the bulletin. It opens whichever sermon they're preaching;
 *  scanned early, the phone waits and joins when it starts. */
function SlidesCard({ onClose }: { onClose: () => void }) {
  const { sync } = useApp()
  const token = sync.account?.token
  const [handle, setHandle] = useState<string>()
  const [failed, setFailed] = useState(false)
  const [copied, setCopied] = useState(false)
  useEffect(() => { if (token) myLink(token).then(r => setHandle(r.handle), () => setFailed(true)) }, [token])
  if (!token) return <Card onClose={onClose}>
    <p class="lv-say">{t('Sign in to preach live. Following needs no account.')}</p>
    <button class="primary" onClick={() => { onClose(); openSettings('sync') }}>{t('Go to Settings → Account')}</button>
  </Card>
  const url = handle ? linkUrl(handle) : ''
  const save = () => {
    const a = document.createElement('a')
    a.href = qrPng(url); a.download = 'my-quiet-bible-qr.png'
    document.body.append(a); a.click(); a.remove()
  }
  const copy = () => navigator.clipboard?.writeText(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) }, () => {})
  return <Card onClose={onClose} wide>
    <h2 class="lv-title">{t('Your QR code for every week')}</h2>
    <p class="lv-why">{t('Put it on your countdown slide or in the bulletin. It always opens the sermon you’re preaching. People who scan it early join the moment you start.')}</p>
    {handle ? <>
      <Qr text={url} size={220} />
      <p class="lv-url lv-link">{url.replace(/^https?:\/\//, '')}</p>
      <div class="lv-two">
        <button onClick={copy}>{copied ? t('Copied') : t('Copy link')}</button>
        <button class="primary" onClick={save}>{t('Save picture')}</button>
      </div>
    </> : failed ? <button class="primary" onClick={() => { setFailed(false); myLink(token).then(r => setHandle(r.handle), () => setFailed(true)) }}>{t('Try again')}</button>
      : <p class="lv-why">{t('Loading…')}</p>}
  </Card>
}

/** A large PNG of the square, white around it, ready for a slide. */
function qrPng(text: string): string {
  const q = qrcode(0, 'M'); q.addData(text); q.make()
  const n = q.getModuleCount(), margin = 4, cell = Math.max(8, Math.floor(1200 / (n + margin * 2)))
  const size = (n + margin * 2) * cell
  const c = document.createElement('canvas'); c.width = c.height = size
  const g = c.getContext('2d')!
  g.fillStyle = '#fff'; g.fillRect(0, 0, size, size); g.fillStyle = '#000'
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) g.fillRect((k + margin) * cell, (r + margin) * cell, cell, cell)
  return c.toDataURL('image/png')
}

/** Scanned before the sermon began: a calm card that waits, then joins. */
function WaitCard({ handle }: { handle: string }) {
  useEffect(() => {
    let alive = true
    const link = openLink(handle, room => {
      if (!room) return
      // The last sermon there may have ended: join only a live one.
      roomNow(room).then(r => { if (alive && r.live) { waitFor(null); follow(room) } }, () => {})
    })
    return () => { alive = false; link.stop() }
  }, [handle])
  return <Card onClose={() => waitFor(null)}>
    <span class="lv-wait-dot" aria-hidden="true" />
    <h2 class="lv-title">{t('The sermon starts soon')}</h2>
    <p class="lv-why">{t('Stay here. You’ll join it the moment it begins.')}</p>
    <button class="lv-stop" onClick={() => waitFor(null)}>{t('Stop waiting')}</button>
  </Card>
}

function QrGlyph() {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><path d="M14 14h3v3M21 14v7h-7M17 21v-1" />
  </svg>
}

/** A church TV or projector open at /#/tv shows 4 numbers: typed here once,
 *  it shows this sermon now and every later one started on this device. */
function ScreenCard({ host, onClose }: { host: Hosting; onClose: () => void }) {
  const { settings, catalog } = useApp()
  const [pair, setPair] = useState('')
  const [main, setMain] = useState(settings.version)
  const [second, setSecond] = useState('')
  const [state, setState] = useState<'' | 'busy' | 'short' | 'wrong' | 'failed' | 'added'>('')
  const pairBox = useRef<HTMLInputElement>(null)
  const [known, setKnown] = useState(() => screens().length)
  const bibles = [...catalog.translations].sort((a, b) => a.langName.localeCompare(b.langName) || a.name.localeCompare(b.name))
  // Two Bibles can carry the same name (KJV and KJV with Apocrypha both say
  // "King James Version (1769)"): those show their short id too, as the Bible picker does.
  const label = (b: Translation) => bibles.some(x => x !== b && x.lang === b.lang && x.name === b.name) ? `${b.name} (${b.id})` : b.name
  const add = () => {
    if (state === 'busy') return
    // Not greyed out until the code is typed: a tap says what's missing.
    if (!/^\d{4}$/.test(pair)) { setState('short'); pairBox.current?.focus(); return }
    setState('busy')
    addScreen(host, pair, second && second !== main ? [main, second] : [main])
      .then(() => { setState('added'); setPair(''); setKnown(screens().length) },
        (e: { status?: number }) => setState(e?.status === 404 ? 'wrong' : 'failed'))
  }
  const pick = (value: string, set: (v: string) => void, none?: boolean) => (
    <select class="lv-select" value={value} onChange={e => set((e.target as HTMLSelectElement).value)}>
      {none && <option value="">{t('None')}</option>}
      {bibles.map(b => <option value={b.id}>{b.langNative} · {label(b)}</option>)}
    </select>
  )
  return <Card onClose={onClose} wide>
    <h2 class="lv-title">{t('Add a screen')}</h2>
    <p class="lv-why">{t('On the TV or projector, open {url}. Type the 4 numbers it shows.', { url: `${location.host}/tv` })}</p>
    <input ref={pairBox} class={'move-input lv-pair' + (state === 'short' ? ' lv-want' : '')} inputMode="numeric" autoComplete="off" maxLength={4} placeholder="• • • •" value={pair}
      aria-label={t('Add a screen')}
      onInput={e => { setPair((e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 4)); if (state !== 'busy') setState('') }}
      onKeyDown={e => { if (e.key === 'Enter') add() }} />
    <label class="lv-field"><span>{t('Bible on the screen')}</span>{pick(main, setMain)}</label>
    <label class="lv-field"><span>{t('A second Bible')}</span>{pick(second, setSecond, true)}</label>
    {state === 'wrong' && <p class="lv-why lv-warn">{t('That code isn’t on a screen right now.')}</p>}
    {state === 'failed' && <p class="lv-why lv-warn">{t('Something went wrong')}</p>}
    {state === 'added' && <p class="lv-why lv-ok">{t('Screen added. Your next sermons show there by themselves.')}</p>}
    {state === 'added' && !pair
      ? <button class="primary lv-big" onClick={onClose}>{t('Done')}</button>
      : <button class="primary lv-big" disabled={state === 'busy'} onClick={add}>{t('Add a screen')}</button>}
    {known > 0 && state !== 'busy' && <button class="lv-forget" onClick={() => { saveScreens([]); setKnown(0) }}>{t('Forget the screens')}</button>}
  </Card>
}

function ScreenGlyph() {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" />
  </svg>
}

// ---- a phone following -------------------------------------------------------------

function FollowPill({ code, onEnded }: { code: string; onEnded: (e: { shown: LivePassage[]; never?: boolean }) => void }) {
  const { settings } = useApp()
  const [waiting, setWaiting] = useState<LivePassage>()
  const landed = useRef<string>()
  const heard = useRef(false)
  const here = () => { const p = parseHash().path; return p[0] === 'read' || !p[0] ? `${p[2]}.${p[3]}` : '' }

  const jump = (p: LivePassage) => {
    setWaiting(undefined)
    go(sharedPath(settings.version, p.b, p.c, p.f, p.t), true)
    // Where the reader ends up in your Bible, for "still where it took you".
    setTimeout(() => { landed.current = here() }, 900)
  }
  useEffect(() => {
    const room = openRoom(code, m => {
      if (m.end || m.gone) { onEnded({ shown: m.shown ?? [], never: !heard.current && !m.shown?.length }); unfollow(); return }
      if (m.now === undefined) return
      heard.current = true
      const p = m.now
      if (!p) return
      // Jumps only while you're still where the last one took you; reading
      // ahead on your own, the next passage waits on a button instead.
      const stay = landed.current !== undefined && here() !== landed.current
      if (stay || overlayOpen() || document.querySelector('.study')) setWaiting(p)
      else jump(p)
    })
    return room.stop
  }, [code])

  return (
    <div class={'lv-pill' + (waiting ? ' waiting' : '')} role="status">
      <span class="lv-dot" />{!waiting && <span class="lv-label">{t('Following live')}</span>}
      {waiting && <button class="primary lv-go" onClick={() => jump(waiting)}>{t('Go to {ref}', { ref: refOf(waiting) })}</button>}
      <button class="close-btn lv-stop-follow" aria-label={t('Stop following')} title={t('Stop following')} onClick={unfollow}><CloseIcon size={18} /></button>
    </div>
  )
}

function EndCard({ shown, never, onClose }: { shown: LivePassage[]; never?: boolean; onClose: () => void }) {
  const keep = async (shown: LivePassage[]) => {
    const page = newPage()
    const day = new Date().toLocaleDateString(document.documentElement.lang || undefined, { month: 'long', day: 'numeric' })
    page.title = t('Sermon · {date}', { date: day })
    page.text = keptText(shown, refOf) + '\n\n'
    await studyPages.put(page)
    onClose()
    openStudy(page.id)
  }

  return <Card onClose={onClose}>
    {never ? <p class="lv-say">{t('No sermon with that code right now.')}</p> : <>
      <h2 class="lv-title">{t('The sermon ended')}</h2>
      {shown.length > 0 && <p class="lv-why">{keptText(shown, refOf).split('\n').join(' · ')}</p>}
      {shown.length > 0 && <button class="primary lv-big" onClick={() => keep(shown)}>{t('Keep as a Study page')}</button>}
    </>}
    <button class="lv-big" onClick={onClose}>{t('Close')}</button>
  </Card>
}

function PeopleGlyph() {
  return <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
    <circle cx="9" cy="8" r="3.4" /><path d="M2.8 19.5c.8-3.4 3.3-5.3 6.2-5.3s5.4 1.9 6.2 5.3" />
    <circle cx="17" cy="9" r="2.6" /><path d="M16.6 14.2c2.4.2 4 1.8 4.6 4.6" />
  </svg>
}

