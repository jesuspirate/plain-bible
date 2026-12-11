// A quiet moment to pray out loud. One glowing microphone over the page you
// were reading, dimmed just enough that the words are still there. What you
// say is recorded and kept on this device only; nothing is sent anywhere.
import { nowPlaying } from './lib/nowplaying'
import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { useLeave } from './motion'
import { holdUpdate } from './lib/update'
import { openInChrome } from './lib/install'
import { AskApproval } from './approve'
import { canRecord, duration, partsOf, prayers, PrayerInfo, recordingType } from './lib/prayers'
import { plain } from './lib/text'
import { lengthMs, playable } from './lib/mp4'
import { audioUrl, dropAudioUrl } from './lib/audioUrl'
import { Circle, circlesWithAll, loadShared, SHARED_EVENT, SharedIn } from './lib/prayerShared'
import { go, canShareInCircles as inCircles, openCircles, openSettings, parseHash, pickVerses, PrayAt, type PrayersSpot, PRAY_EVENT, readPath, prayHere, MARK_HERE, shareWithCircle, takePrayNow, useApp, verseToPrayOver, takePrayFor, type PrayFor, ASK_PRAYED, setPrayedNow, setPrayingOver } from './state'
import { pauseListening, readingAt } from './listen'
import { BackIcon, CircleIcon, CloseIcon, PauseIcon } from './icons'
import { allSpots, keepSpot, playParts, spotOf, tapPlayer, type PartsPlayer } from './lib/parts'
import { SeekBar } from './seekbar'
import type { Journal } from './lib/prayerJournal'
import { byMonth, finds, longDuration, setAsideAfter, TOPICS, topicsOf, topicsOfPrayer } from './lib/prayerJournal'
import { MAX_TIED, PrayerVerse, verseLabel, versesOf, withVerse } from './lib/prayerVerses'
import type { Bible } from './lib/data'
import { deletedHere, prayerKeyCode, prayerSyncOn, syncPrayers, turnOffPrayerSync, turnOnPrayerSync } from './lib/prayerSync'
import { loadAccount, SYNC_URL } from './lib/sync'
import { slideAway, usePullDown } from './settings'
import { DeviceLink } from './move'
import { addDays, CARRY_SENT, dayBefore, dayOf, loadDays, markDay, PRAY, prayingAgain, streak } from './lib/streaks'
import './prayer.css'
import { locale, N_, t, tj, tn } from './i18n'
import { tally } from './lib/tally'

/** Prayed again within three days of sending Pray for me: counted once for
 *  that request (lib/tally.ts), nothing else kept. */
function countPrayedAgain() {
  try {
    const sent = localStorage.getItem(CARRY_SENT), at = Number(sent) || 0
    if (!at || Date.now() - at > 3 * 864e5 || localStorage.getItem('plain-bible:carry-again') === sent) return
    localStorage.setItem('plain-bible:carry-again', sent!)
    tally('ga')
  } catch { /* private mode */ }
}
import { loadWorld, savedWorld } from './lib/world'

// paused: the phone locked, or the microphone stopped, mid-prayer. What was said is kept, and the next
// tap carries on in the same prayer.
type Phase = 'idle' | 'asking' | 'recording' | 'paused' | 'heard'
type Cut = 'lock' | 'mic'

/** The words of `v` in `b`, or undefined if that Bible lacks any of them. */
function wordsOf(b: Bible | undefined, v: PrayerVerse) {
  const raw = v.verses.map(n => b?.books[v.book]?.[v.chapter - 1]?.[n - 1])
  return raw.every(Boolean) ? raw.map(r => plain(r!)).join(' ') : undefined
}

export function Prayer({ at, onClose }: { at?: PrayAt; onClose: () => void }) {
  const { data, settings } = useApp()
  const version = settings.version
  const [phase, setPhase] = useState<Phase>('idle')
  const phaseRef = useRef<Phase>(phase)
  phaseRef.current = phase
  // Why the last pause happened.
  const [pausedBy, setPausedBy] = useState<Cut>('lock')
  // Praying, Your prayers, or Circles (opened from its own button beside 🙏).
  const [view, setView] = useState<'pray' | 'list' | 'circles' | 'world'>(at?.list ? 'list' : at ? 'circles' : 'pray')
  // Prayers around the world (src/world.tsx): the lit countries, kept on this
  // device, and the map's code, loaded only when there's a country to show.
  const [lit, setLit] = useState(() => savedWorld()?.c ?? [])
  const [world, setWorld] = useState<typeof import('./world')>()
  useEffect(() => {
    loadWorld().then(w => {
      if (!w?.c.length || !alive.current) return
      setLit(w.c)
      import('./world').then(m => alive.current && setWorld(() => m), () => {})
    })
  }, [])
  useEffect(() => { if (at) setView(at.list ? 'list' : 'circles') }, [at])
  const [note, setNote] = useState('')
  // The microphone was refused: in some phones' own browsers it never can be.
  const [chrome, setChrome] = useState<string>()
  // Praying for someone's request in a circle (see prayFor), and whether it
  // was marked prayed once this prayer was kept.
  const [forAsk, setForAsk] = useState<PrayFor>()
  const forRef = useRef<PrayFor>()
  const drag = useRef<{ y: number; t: number; v: number; spin: number }>()
  const [askDone, setAskDone] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [list, setList] = useState<PrayerInfo[]>()
  const [bible, setBible] = useState<Bible>()
  // After Amen the card shows the prayer's own verses, never one we chose,
  // and no verse at all when it has none.
  // The verse you were on when you tapped 🙏: the one the page marks with a
  // faint 🙏 (reader.tsx). Nothing when not reading a chapter.
  const hereNow = (): PrayerVerse | undefined => {
    const r = parseHash().path, p = prayHere()
    return r[0] === 'read' && p && p.book === r[2] && p.chapter === +r[3] ? { book: p.book, chapter: p.chapter, verses: [p.verse] } : undefined
  }
  // Marked now, so a tap right after scrolling keeps the verse on screen.
  const [here] = useState<PrayerVerse | undefined>(() => { dispatchEvent(new Event(MARK_HERE)); return hereNow() })
  // The verse a prayer with none of its own is given when it is first kept,
  // so it has one even if it ends without Amen (paused by a call or the phone
  // locking, then closed, or the app reloaded): a verse you had selected,
  // else the verse you were reading (the faint 🙏 on the page marks it).
  const given = useRef<{ id: string; c: PrayerVerse }>()
  const withGiven = (id: string | undefined, list: PrayerVerse[]) => {
    const c = id && given.current?.id === id ? given.current.c : undefined
    return c ? withVerse(list, { book: c.book, chapter: c.chapter, verses: c.verses }) : list
  }
  // The verses this prayer is prayed using, from anywhere in the Bible.
  // Verses you just selected are offered; Pray on the selection bar (or
  // Done after Add a verse) ties them straight away.
  // The verses this prayer is about: those chosen for it; else, while reading
  // aloud, the verse being read, picked at once; else a verse just selected on
  // the chapter still open is offered.
  const [offer] = useState(() => {
    const o = verseToPrayOver()
    if (o?.sure) return o
    const at = readingAt()
    if (at) return { verses: [{ book: at.book, chapter: at.chapter, verses: [at.verse] }], sure: true }
    const r = parseHash().path
    if (o && r[0] === 'read' && !o.verses.some(v => v.book === r[2] && v.chapter === +r[3])) return undefined
    return o
  })
  // Reading aloud waits, paused on its verse, while you pray.
  useEffect(() => { if (readingAt()) pauseListening() }, [])
  const [tied, setTiedNow] = useState<PrayerVerse[]>(offer?.sure ? offer.verses : [])
  // The page lights up the verses this prayer is about while it's open.
  useEffect(() => { setPrayingOver(tied.length ? tied : offer?.verses ?? []) }, [tied])
  useEffect(() => () => setPrayingOver([]), [])
  const tiedRef = useRef(tied)
  const setTied = (v: PrayerVerse[]) => { tiedRef.current = v; setTiedNow(v) }
  // The prayer just kept, and the verses it's tied to.
  const [kept, setKept] = useState<{ id: string; verses: PrayerVerse[] }>()
  const rec = useRef<{ recorder: MediaRecorder; stream: MediaStream; started: number; timer: number; lock?: WakeLockSentinel; interrupted?: Cut }>()
  // The prayer a paused recording carries on, and how long it already is.
  const resume = useRef<{ id: string; ms: number }>()
  const alive = useRef(true)
  // The dim starts under the top bar: the clock strip above it keeps the
  // color the app opened with (an installed iPhone app can't repaint it),
  // so dimming the bar too left a bright strip over a gray one.
  const [cut] = useState(() => Math.max(0, Math.round(document.querySelector('header.top')?.getBoundingClientRect().bottom ?? 0)))
  // With the keyboard up (naming a new circle, say), iPhone slides the whole
  // page up under it, but this screen stays put: the dim stopped halfway down
  // and the Bible showed, undimmed, between it and the keyboard. So while the
  // keyboard is up the screen covers just what's left of the view, and the
  // card sits right above the keyboard.
  const root = useRef<HTMLDivElement>(null)
  const rootLeave = useLeave(root, 'fade')
  useEffect(() => {
    const vv = window.visualViewport, el = root.current
    if (!vv || !el) return
    const fit = () => {
      const up = vv.height < innerHeight - 100
      el.style.top = up ? vv.offsetTop + 'px' : ''
      el.style.height = up ? vv.height + 'px' : ''
      el.style.bottom = up ? 'auto' : ''
      // The top bar slid up with the page.
      el.style.setProperty('--cut', Math.max(0, cut - (up ? vv.offsetTop : 0)) + 'px')
    }
    const resized = () => {
      fit()
      // Keep the field you're typing in in sight once the card has shrunk.
      // (The card, not the page: that would move the Bible underneath.)
      const f = document.activeElement, box = f instanceof HTMLElement && el.contains(f) ? f.closest('.pray-list') : null
      if (!f || !box) return
      const r = f.getBoundingClientRect(), b = box.getBoundingClientRect()
      if (r.bottom > b.bottom - 12) box.scrollTop += r.bottom - b.bottom + 12
      else if (r.top < b.top + 12) box.scrollTop -= b.top + 12 - r.top
    }
    vv.addEventListener('resize', resized)
    vv.addEventListener('scroll', fit)
    return () => { vv.removeEventListener('resize', resized); vv.removeEventListener('scroll', fit) }
  }, [])

  // Every prayer kept (here, or synced from another device) is a day prayed.
  // Back after a day or more without prayer: one quiet "Welcome back", no
  // count of the days, decided as the screen opens (prayers kept on this
  // device are counted in once, the first time the list comes).
  const [welcome, setWelcome] = useState(() => prayingAgain(loadDays()))
  // Welcome back shown: counted once each time prayer opens with it.
  const welcomed = useRef(false)
  useEffect(() => { if (welcome && !forAsk && !welcomed.current) { welcomed.current = true; tally('wb') } }, [welcome, forAsk])
  const weighed = useRef(false)
  const refresh = () => prayers.list().then(l => {
    addDays(Object.fromEntries(l.map(p => [dayOf(p.at), PRAY])))
    if (!weighed.current) { weighed.current = true; if (alive.current) setWelcome(prayingAgain(loadDays())) }
    if (alive.current) setList(l)
  }, () => setList([]))
  // With sync on, bring in what was prayed on other devices, and send what's new here.
  const sync = () => syncPrayers().then(changed => { if (changed) refresh() }, () => {})
  useEffect(() => {
    refresh(); sync()
    data.bible(version).then(b => { if (alive.current) setBible(b) }).catch(() => {})
    document.documentElement.classList.add('praying')
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (document.querySelector('dialog[open]')) return
      if (phaseRef.current === 'recording') return
      onClose()
    }
    // Phones cut the microphone off when the app goes to the background or
    // the screen locks: keep what was said so far, and offer to carry on.
    const hidden = () => { if (document.visibilityState === 'hidden') stop('lock') }
    addEventListener('keydown', esc)
    document.addEventListener('visibilitychange', hidden)
    // A prayer from the Apple Watch was just kept (lib/watch.ts).
    addEventListener('quietbible:watch:kept', refresh)
    return () => {
      alive.current = false
      removeEventListener('quietbible:watch:kept', refresh)
      stop()
      document.documentElement.classList.remove('praying')
      // Scrolled while praying: the 🙏 finds where you are now.
      if (drag.current) cancelAnimationFrame(drag.current.spin)
      clearTimeout(calm.current)
      dispatchEvent(new Event('scroll'))
      removeEventListener('keydown', esc)
      document.removeEventListener('visibilitychange', hidden)
    }
  }, [])

  const start = async () => {
    if (!canRecord()) { setNote(t('This browser can’t record audio. Try Safari or Chrome.')); return }
    setNote(''); setChrome(undefined); setPhase('asking')
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
    } catch (e) {
      setPhase('idle')
      if ((e as DOMException)?.name === 'NotAllowedError') setChrome(openInChrome())
      setNote((e as DOMException)?.name === 'NotAllowedError'
        ? t('The microphone is blocked. Allow it for this app in your browser or phone settings, then tap again.')
        : t('No microphone could be found.'))
      return
    }
    if (!alive.current) { stream.getTracks().forEach(track => track.stop()); return }
    const type = recordingType()
    let recorder: MediaRecorder
    // A voice needs far less than music: smaller files to keep, and to sync.
    try { recorder = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 64_000 }) } catch {
      stream.getTracks().forEach(track => track.stop())
      setPhase('idle'); setNote(t('This browser can’t record audio.'))
      return
    }
    const chunks: Blob[] = []
    const started = Date.now()
    const before = resume.current
    recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data) }
    recorder.onstop = async () => {
      stream.getTracks().forEach(track => track.stop())
      const wall = Date.now() - started
      const blob = new Blob(chunks, { type: recorder.mimeType || type || 'audio/mp4' })
      let interrupted = this_.interrupted
      if (!blob.size || wall < 800) { if (alive.current) setPhase(before ? (interrupted ? 'paused' : 'heard') : 'idle'); return }
      try {
        const audio = await blob.arrayBuffer()
        // A microphone that went quiet without a word (Bluetooth in a car,
        // say) leaves less sound than time went by. Count only what was
        // heard, and pause so the prayer can carry on.
        const heard = lengthMs(audio, blob.type)
        // A little slack, as recorders round their lengths a little.
        const short = heard !== undefined && heard < wall - Math.max(2000, wall * 0.03)
        const ms = short ? heard : wall
        if (short) interrupted = 'mic'
        if (ms < 800) {
          if (alive.current) { setPausedBy('mic'); setElapsed(before?.ms ?? 0); setPhase(before ? 'paused' : 'idle'); if (!before) setNote(t('The microphone stopped, so nothing was recorded. This can happen with Bluetooth, like in a car. Tap to try again.')) }
          return
        }
        const part = { ms, type: blob.type, audio }
        let id = before?.id
        let tie = tiedRef.current
        if (id) await prayers.append(id, part).catch(() => { id = undefined })
        if (id) await prayers.tie(id, withGiven(id, tie)).catch(() => {})
        if (!id) {
          tally('pr')
          // Grace, counted (lib/tally.ts): prayed on a Welcome back, prayed for
          // someone's Pray for me, prayed again within three days of asking.
          if (welcome && !forRef.current) tally('wa')
          if (forRef.current?.help) tally('fp')
          countPrayedAgain()
          id = started.toString(36) + Math.random().toString(36).slice(2, 6)
          // Verses picked before praying are the prayer's verses, nothing
          // added. A prayer for someone's request gets none by itself.
          // Opened before the page had its verse (the Home Screen widget):
          // the one marked since.
          const c = offer?.verses[0] ?? here ?? hereNow()
          if (!tie.length && !forRef.current && c) given.current = { id, c }
          tie = withGiven(id, tie)
          await prayers.put({ id, at: started, ...part, verse: tie[0], verses: tie, vrev: 1, vdirty: true })
        }
        markDay(PRAY, dayOf(started))
        // The gentle reminder (if on) moves to two days from this prayer.
        import('./lib/nudge').then(m => { if (m.nudgeOn()) m.tellNudge() }).catch(() => {})
        navigator.storage?.persist?.().catch(() => {})
        resume.current = interrupted ? { id, ms: (before?.ms ?? 0) + ms } : undefined
        if (alive.current) {
          if (interrupted) { setPausedBy(interrupted); setElapsed((before?.ms ?? 0) + ms); setPhase('paused') }
          else await heardNow(id)
          refresh()
        }
        sync()
      } catch {
        if (alive.current) { setPhase('idle'); setNote(t('Your prayer couldn’t be kept: this device may be out of space.')) }
      }
    }
    // Hand over the audio every second, so an interruption loses little.
    recorder.start(1000)
    const this_: NonNullable<typeof rec.current> = { recorder, stream, started, timer: window.setInterval(() => setElapsed((before?.ms ?? 0) + Date.now() - started), 250) }
    rec.current = this_
    // The microphone going silent under us (a call, or the phone switching
    // to a car's Bluetooth) would leave the timer running over silence.
    const track = stream.getAudioTracks()[0]
    if (track) {
      let quiet = 0
      track.onended = () => { if (rec.current === this_) stop('mic') }
      track.onmute = () => { clearTimeout(quiet); quiet = window.setTimeout(() => { if (rec.current === this_) stop('mic') }, 1500) }
      track.onunmute = () => clearTimeout(quiet)
    }
    // Keep the screen awake while praying, so the phone doesn't lock itself
    // and cut the microphone off.
    navigator.wakeLock?.request('screen').then(l => { if (rec.current === this_) this_.lock = l; else l.release() }).catch(() => {})
    setElapsed(before?.ms ?? 0); setPhase('recording')
  }

  function stop(interrupted?: Cut) {
    const r = rec.current
    if (!r) return
    r.interrupted = interrupted
    rec.current = undefined
    clearInterval(r.timer)
    r.lock?.release().catch(() => {})
    if (r.recorder.state !== 'inactive') r.recorder.stop()
    else r.stream.getTracks().forEach(track => track.stop())
  }

  // Amen: the prayer's own verses said back (the first in full), read in
  // your Bible. Tapping them picks verses for it again.
  function heardNow(id?: string) {
    // Prayed for a request in a circle: it's marked prayed there, by itself.
    // Once only: a later prayer on this same screen is a prayer of its own.
    // Your own request isn't marked: 🙏 there is for the others.
    // Your own request: your 🙏 shows on it from now, as the proof you prayed.
    // Then straight back to the circle: the prayer stays in Your prayers, with
    // no verse added to it by itself (it's a prayer for someone's request).
    const ask = forRef.current
    const forSomeone = !!(id && ask)
    if (id && ask) {
      forRef.current = undefined
      setAskDone(true)
      const own = ask.own
      setPrayedNow(ask.item, id)
      import('./lib/circles').then(m => own
        ? m.react(ask.circle, ask.item, own.me, own.e as never, false, { a: own.a, p: Date.now() })
        : m.amen(ask.circle, ask.item, true))
        .then(() => dispatchEvent(new Event(ASK_PRAYED)), () => {})
      setForAsk(undefined)
      openCircles({ id: ask.circle, name: ask.circleName })
    }
    setTied([])
    // With a prayer, the card waits for its verses, so a stand-in verse
    // never flashes up first.
    if (!id) { setPhase('heard'); return Promise.resolve() }
    return prayers.get(id).then(p => {
      if (alive.current && p) setKept({ id, verses: forSomeone ? [] : versesOf(p) })
    }, () => {}).then(() => { if (alive.current) setPhase('heard') })
  }
  // Amen while paused: verses changed meanwhile are kept with the prayer.
  const amen = () => {
    const id = resume.current?.id
    resume.current = undefined
    if (!id) return heardNow()
    prayers.tie(id, withGiven(id, tiedRef.current)).catch(() => {}).then(() => heardNow(id)).then(() => { refresh(); sync() })
  }
  const read = (v: PrayerVerse) => { onClose(); go(readPath(version, v.book, v.chapter, v.verses[0])) }
  // Add a verse: the prayer steps aside, and the verses you tap on the page,
  // in any chapter or book, are added to it, until Done.
  const pickFor = (verses: PrayerVerse[], prayer?: string, back?: PrayersSpot) => { pickVerses({ prayer, verses, from: verses, back }); onClose() }
  const busy = phase === 'recording' || phase === 'paused' || phase === 'asking'
  // Never update the app by itself in the middle of a prayer.
  useEffect(() => { holdUpdate('prayer', busy); return () => holdUpdate('prayer', false) }, [busy])
  const toggle = () => phase === 'recording' ? stop() : phase !== 'asking' && start()
  // Opened from the Home Screen widget's 🙏: start listening at once, no
  // second tap (also when this screen was already open).
  const latest = useRef({ start, phase }); latest.current = { start, phase }
  useEffect(() => {
    const now = () => {
      const { start, phase } = latest.current
      const still = phase === 'recording' || phase === 'asking' || phase === 'paused'
      // The 🙏 button itself: a prayer of your own, for no one's request.
      if (!takePrayNow()) { if (!still) { forRef.current = undefined; setForAsk(undefined) } return }
      const ask = takePrayFor()
      if (phase !== 'recording' && phase !== 'asking' && phase !== 'paused') { forRef.current = ask; setForAsk(ask); setAskDone(false) }
      setView('pray')
      if (phase !== 'recording' && phase !== 'asking') start()
    }
    now()
    addEventListener(PRAY_EVENT, now)
    return () => removeEventListener(PRAY_EVENT, now)
  }, [])
  const count = list?.length ?? 0
  // After Amen: the prayer's first verse in full, its others named below.
  const own = kept?.verses ?? []
  const shown = own[0] as PrayerVerse | undefined
  const shownWords = shown && wordsOf(bible, shown)
  const others = own.slice(1)
  const keptLine = (refs: ComponentChildren) => !others.length ? t('Kept with this prayer')
    : tj('Kept with this prayer, along with {verses}', { verses: refs })

  // While you pray, the page behind still scrolls up and down, so the verse
  // the prayer is about (its faint 🙏) or the verses you picked can be read
  // the whole time. Taps never reach the page, and the kept verse stays put.
  const ownScroll = (e: Event) => {
    for (let el = e.target as HTMLElement | null; el && !el.classList.contains('pray'); el = el.parentElement)
      if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return true
    return view !== 'pray'
  }
  // While the page moves, the light and the dimming step back so the verses
  // read clearly, and come back once it rests.
  const calm = useRef(0)
  const reading = (e: Event, held = false) => {
    const el = e.currentTarget as HTMLElement
    el.classList.add('scrolling'); clearTimeout(calm.current)
    if (!held) calm.current = window.setTimeout(() => el.classList.remove('scrolling'), 900)
  }
  const pageScroll = {
    onWheel: (e: WheelEvent) => { if (!ownScroll(e)) { window.scrollBy(0, e.deltaY); reading(e) } },
    onTouchStart: (e: TouchEvent) => {
      if (drag.current) cancelAnimationFrame(drag.current.spin)
      drag.current = ownScroll(e) ? undefined : { y: e.touches[0].clientY, t: e.timeStamp, v: 0, spin: 0 }
    },
    onTouchMove: (e: TouchEvent) => {
      const d = drag.current
      if (!d) return
      const y = e.touches[0].clientY, dt = Math.max(1, e.timeStamp - d.t)
      window.scrollBy(0, d.y - y); reading(e, true)
      d.v = .8 * ((d.y - y) / dt) + .2 * d.v; d.y = y; d.t = e.timeStamp
      e.preventDefault()
    },
    // A touch the phone takes away (a call, a system gesture): the light comes back.
    onTouchCancel: (e: TouchEvent) => { drag.current = undefined; reading(e) },
    // Let go: it glides on a little, as the page itself would.
    onTouchEnd: (e: TouchEvent) => {
      const d = drag.current
      if (d && (e.currentTarget as HTMLElement).classList.contains('scrolling')) reading(e)
      if (!d || Math.abs(d.v) < .05) return
      let v = d.v * 16, last = performance.now()
      const step = (now: number) => {
        const k = (now - last) / 16; last = now
        window.scrollBy(0, v * k); v *= Math.pow(.95, k)
        if (Math.abs(v) > .5) d.spin = requestAnimationFrame(step)
      }
      d.spin = requestAnimationFrame(step)
    },
  }

  return (
    <div class="pray" role="dialog" aria-modal="true" ref={rootLeave} aria-label={t('Prayer')} style={{ '--cut': `${cut}px` }} {...pageScroll}>
      {/* The list has its own Done, so only one close is ever on screen. */}
      {view === 'pray' && <button class="pray-close" aria-label={t('Close')} onClick={onClose}><CloseIcon size={26} /></button>}
      {view === 'pray' && forAsk && phase !== 'heard' && (
        <div class="pray-for">
          <p class="pray-over-head">{forAsk.by ? t('Praying for {name}', { name: forAsk.by }) : t('A prayer request')}</p>
          <p class="pray-for-said">{forAsk.note}</p>
        </div>
      )}
      {view === 'pray' && !forAsk && phase !== 'heard' && (tied.length
        ? <div class="pray-over">
            <p class="pray-over-head">{t('Praying using')}</p>
            <ul>
              {tied.map(v => <li>
                <strong>{verseLabel(v)}</strong>
                <button class="pray-over-x" aria-label={t('Don’t tie this prayer to {verse}', { verse: verseLabel(v) })} onClick={() => setTied(tied.filter(x => x !== v))}>✕</button>
              </li>)}
            </ul>
            {!busy && tied.length < MAX_TIED && <button class="pray-over-add" onClick={() => pickFor(tied)}>+ {t('Add a verse')}</button>}
          </div>
        : !busy && (offer
          ? <button class="pray-over offer" onClick={() => setTied(offer.verses)}>
              <span>+ {tj('Pray using {verse}', { verse: <strong>{offer.verses.map(verseLabel).join(', ')}</strong> })}</span>
            </button>
          : <button class="pray-over offer" onClick={() => pickFor([])}><span>+ {t('Add a verse')}</span></button>))}
      {view === 'pray' ? (
        <div class="pray-center">
          <button class={'pray-mic' + (phase === 'recording' ? ' on' : '')} onClick={toggle}
            aria-label={phase === 'recording' ? t('Amen: stop and keep this prayer') : phase === 'paused' ? t('Keep praying') : t('Start praying out loud')}>
            {/* candlelight: a warm glow that flickers, softly, while you pray */}
            <span class="pray-candle" aria-hidden="true" />
            <svg viewBox="0 0 24 24" width="52" height="52" aria-hidden="true"><rect x="8.5" y="2.5" width="7" height="12.5" rx="3.5" fill="currentColor" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3.5" stroke="currentColor" stroke-width="1.9" fill="none" stroke-linecap="round" /></svg>
          </button>
          <div class="pray-words">
            {note ? <div role="status"><p>{note}</p>
                {chrome && <><p>{t('If it stays blocked, open My Quiet Bible in Chrome.')}</p>
                  <a class="pray-pill" href={chrome}>{t('Open in Chrome')}</a></>}</div>
              : phase === 'recording' ? <>{welcome && !forAsk && <p class="pray-welcome">{t('Welcome back.')}</p>}<p class="pray-time" aria-hidden="true">{duration(elapsed)}</p><p>{t('Tap when you’re done.')}</p></>
              : phase === 'asking' ? <p aria-live="polite">…</p>
              : phase === 'paused' ? <div role="status">
                  <p class="pray-time">{duration(elapsed)}</p>
                  <p>{pausedBy === 'mic'
                    ? t('The microphone stopped, so your prayer paused. This can happen with Bluetooth, like in a car. What it heard is kept.')
                    : t('The phone locked, so your prayer paused. Everything you said is kept.')}</p>
                  <p>{t('Tap the light to keep praying, or')}</p>
                  <button class="pray-pill pray-amen-btn" onClick={amen}>{t('Amen')}</button>
                </div>
              : phase === 'heard' ? <>
                  <p class="pray-amen" role="status">{t('Amen. He heard you.')}</p>
                  {settings.streaks && <PrayStreak />}
                  {/* The verse is the button: the prayer's verses can be added
                      to or taken off, on the page, with Add a verse's picker. */}
                  {kept && shown && <button class="pray-verse picks" onClick={() => pickFor(own, kept.id)}>
                    {shownWords && <>“{shownWords}” </>}<span class="pray-ref">{verseLabel(shown)}</span>
                  </button>}
                  {/* One line says where the verses went: the verse above is
                      kept with the prayer, and so are the others named here. */}
                  {own.length > 0 && (others.length === 1
                    ? <button class="pray-kept" onClick={() => read(others[0])}>✓ {keptLine(<strong>{verseLabel(others[0])}</strong>)} ›</button>
                    : <p class="pray-kept">✓ {keptLine(others.map((v, i) => <>{i ? ', ' : ''}<button class="pray-kept-ref" onClick={() => read(v)}>{verseLabel(v)}</button></>))}</p>)}
                  {world && lit.length > 0 && !forAsk && <world.WorldLine lit={lit} onOpen={() => setView('world')} />}
                  {forAsk && <>
                    {askDone && <p class="pray-kept">✓ {t('You prayed')}</p>}
                    <button class="pray-pill pray-share-now" onClick={() => openCircles({ id: forAsk.circle, name: forAsk.circleName })}>
                      <CircleIcon size={22} /> <span>{t('Back to {circle}', { circle: forAsk.circleName })}</span>
                    </button>
                  </>}
                  {/* Prayed for a friend: send it to them now, one tap, never by itself. */}
                  {kept && inCircles() && !forAsk && <button class="pray-pill pray-share-now" onClick={() => shareWithCircle({ prayer: kept.id })}>
                    <CircleIcon size={22} /> <span>{t('Share with your circle')}</span>
                  </button>}
                </>
              : <>{welcome && !forAsk && <p class="pray-welcome">{t('Welcome back.')}</p>}<p>{t('Tap and speak to God. Only you will hear this again.')}</p></>}
          </div>
        </div>
      ) : view === 'world' && world ? <world.WorldCard lit={lit} onBack={() => setView('pray')} />
        : view === 'list' ? <PrayerList list={list} onChange={refresh} onClose={onClose} onRead={read} onPick={pickFor} back={at?.list} />
        : <CirclesCard at={at} onClose={onClose} />}
      <div class="pray-foot">
        {view === 'list'
          ? <button class="pray-pill" onClick={() => setView('pray')}>{t('Pray')}</button>
          : view === 'pray' && phase !== 'recording' && phase !== 'paused' &&
            <button class="pray-pill" onClick={() => setView('list')}>{t('Your prayers')}{count ? ` · ${count}` : ''}</button>}
        {(view === 'pray' || view === 'list') && <p class="pray-private">{prayerSyncOn() ? t('Encrypted on this device, then synced.') : t('Kept on this device only.')}</p>}
      </div>
    </div>
  )
}

/** The dimmed screen a card sits on: it fades as the card slides away. */
const dimOf = (box: HTMLElement | null) => box?.closest<HTMLElement>('.pray') ?? null

// Circles' code and the list kept on this phone, loaded before the card first
// shows (see app.tsx), so it opens filled in instead of growing up the screen.
let circlesMod: typeof import('./circles') | undefined
export const warmCircles = (circle?: string) => import('./circles').then(m => { circlesMod = m; return Promise.all([m.warmList(), circle && m.warmFeed(circle)]) })

/** Circles, opened from its own button: the same card as Your prayers. Done (or a pull down)
 *  closes it from anywhere, back to the word; inside one circle, ‹ back goes to the list. */
function CirclesCard({ at, onClose }: { at?: PrayAt; onClose: () => void }) {
  const [mod, setMod] = useState(() => circlesMod)
  useEffect(() => { if (!mod) warmCircles().then(() => setMod(() => circlesMod), () => {}) }, [])
  const [circle, setShown] = useState(at?.circle)
  const [arranging, setArranging] = useState(false)
  const circleSeq = useRef(0)
  // A circle opens once what it holds is ready (it's kept on this phone, so
  // that's a moment), not as a bare title that then fills in.
  const setCircle = (c?: { id: string; name: string }) => {
    const seq = ++circleSeq.current
    if (!c || !circlesMod) return setShown(c)
    Promise.race([circlesMod.warmFeed(c.id).catch(() => {}), new Promise(r => setTimeout(r, 300))]).then(() => { if (seq === circleSeq.current) setShown(c) })
  }
  useEffect(() => setCircle(at?.circle), [at])
  const box = useRef<HTMLDivElement>(null)
  const shade = () => dimOf(box.current)
  usePullDown(box, () => box.current?.scrollTop ?? 0, onClose, shade)
  useEffect(() => { box.current?.scrollTo(0, 0) }, [circle?.id])
  const done = () => slideAway(box.current, onClose, undefined, shade())
  return (
    // A link inside (a verse, mostly) goes to the word, so prayer steps aside.
    <div class="pray-list pray-circles" ref={box} onClick={e => { if ((e.target as Element).closest?.('a[href^="#"]')) onClose() }}>
      <div class="pray-head">
        <button type="button" class="settings-grabber" aria-label={t('Close')} onClick={done} />
        <div class="pray-title">
          {circle
            ? <button class="settings-back" onClick={() => setCircle(undefined)}><BackIcon class="back-ico" /> <span class="back-name">{circle.name}</span></button>
            : arranging
              // Change the order: only ‹ back (leaves it as it was) and Save below.
              ? <button class="settings-back" onClick={() => setArranging(false)}><BackIcon class="back-ico" /> <span class="back-name">{t('Change the order')}</span></button>
              : <h2 class="title-with-icon"><CircleIcon size="1.3em" /> {t('Circles')}</h2>}
          {!(arranging && !circle) && <button class="done-btn" onClick={done}>{t('Done')}</button>}
        </div>
      </div>
      {mod ? <mod.CirclesPanel circle={circle?.id} onOpen={setCircle} onAway={onClose} arranging={arranging} setArranging={setArranging} /> : <p class="muted">{t('Opening…')}</p>}
    </div>
  )
}

function PrayerList({ list, onChange, onClose, onRead, onPick, back }: {
  list?: PrayerInfo[]; onChange: () => void; onClose: () => void; onRead: (v: PrayerVerse) => void; onPick: (verses: PrayerVerse[], prayer: string, back: PrayersSpot) => void
  /** Back from picking a prayer's verses on the page: as they were, on that prayer. */
  back?: PrayersSpot
}) {
  const [playing, setPlaying] = useState<string>()
  // Play all: the prayers shown, one after the other.
  const [inTurn, setInTurn] = useState(false)
  const [pos, setPos] = useState(0)
  const [confirm, setConfirm] = useState<string>()
  const [paused, setPaused] = useState(false)
  const audio = useRef<{ el: HTMLAudioElement; urls: string[]; ctl?: PartsPlayer }>()
  // Counts every start and stop, so a recording still being read when
  // something else was tapped doesn't start after all.
  const turn = useRef(0)
  const release = () => {
    turn.current++
    const a = audio.current
    if (a) { a.ctl ? a.ctl.stop() : a.el.pause(); a.urls.forEach(dropAudioUrl); audio.current = undefined }
    setPlaying(undefined); setPos(0); setPaused(false); setInTurn(false)
  }
  useEffect(() => release, [])
  // Where each prayer was shared already: a circle that has it isn't offered
  // again, and once every circle has it, the circle button goes.
  const [where, setWhere] = useState<{ circles: Circle[]; shared: SharedIn }>()
  useEffect(() => {
    if (!inCircles()) return
    const load = () => { loadShared().then(setWhere).catch(() => {}) }
    load()
    addEventListener(SHARED_EVENT, load)
    return () => removeEventListener(SHARED_EVENT, load)
  }, [])
  const sharedWith = (ps: PrayerInfo[]) => where ? where.circles.filter(c => circlesWithAll(where.shared, ps.map(p => p.at)).has(c.id)) : []
  const leftToShare = (ps: PrayerInfo[]) => inCircles() && (!where?.circles.length || sharedWith(ps).length < where.circles.length)

  // Plays `id`, then `rest` in turn, on the one player (an iPhone only lets
  // the player a tap started carry on by itself).
  const start = async (id: string, rest: string[], el: HTMLAudioElement) => {
    const mine = turn.current
    const full = await prayers.get(id)
    if (mine !== turn.current) return
    const next = () => {
      audio.current?.urls.forEach(dropAudioUrl)
      if (rest.length) start(rest[0], rest.slice(1), el); else release()
    }
    if (!full) { next(); return }
    // A prayer picked up again after the phone locked plays its parts in turn.
    const parts = partsOf(full)
    const urls = parts.map(x => audioUrl(playable(x.audio, x.type), x.type))
    audio.current = { el, urls }
    setPlaying(id); setPos(0); setPaused(false)
    nowPlaying(t('Prayer'))
    if (rest.length || inTurnRef.current) document.getElementById(`pray-${id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    // Alone, it carries on from where it was left; in turn, each from its start.
    audio.current.ctl = playParts(el, urls, parts.map(x => x.ms), { time: setPos, playing: on => setPaused(!on), end: next, fail: release },
      { spot: `p:${id}`, from: rest.length || inTurnRef.current ? undefined : spotOf(`p:${id}`) })
  }
  const inTurnRef = useRef(false)
  inTurnRef.current = inTurn
  // The prayer playing: a tap pauses it, and the next tap carries on from there.
  const play = (p: PrayerInfo) => {
    const ctl = playing === p.id && audio.current?.ctl
    if (ctl) { paused ? ctl.resume() : ctl.pause(); return }
    release()
    start(p.id, [], tapPlayer())
  }
  const playAll = (ps: PrayerInfo[]) => {
    const was = inTurn
    release()
    if (was || !ps.length) return
    setInTurn(true)
    start(ps[0].id, ps.slice(1).map(p => p.id), tapPlayer())
  }
  // Send it to someone, or keep your own copy: the share sheet on phones
  // (Messages, Files, Voice Memos…), a download elsewhere. Each part is its own file.
  const ready = useRef<{ id: string; files: File[] }>()
  const [again, setAgain] = useState<string>()
  const save = async (p: PrayerInfo) => {
    let files = ready.current?.id === p.id ? ready.current.files : undefined
    if (!files) {
      const full = await prayers.get(p.id)
      if (!full) return
      const parts = partsOf(full), name = fileName(full.at)
      files = parts.map((x, i) => new File([playable(x.audio, x.type)], `${name}${parts.length > 1 ? ` (${t('{i} of {n}', { i: i + 1, n: parts.length })})` : ''}.${extension(x.type)}`, { type: x.type }))
    }
    if (navigator.canShare?.({ files })) {
      try { await navigator.share({ files }); ready.current = undefined; setAgain(undefined) } catch (e) {
        // Safari wants the share right after the tap; if reading the
        // recording took too long, the next tap shares at once.
        if ((e as Error).name === 'NotAllowedError') { ready.current = { id: p.id, files }; setAgain(p.id) }
      }
      return
    }
    for (const f of files) {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(f); a.download = f.name; a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
    }
  }
  const remove = async (p: PrayerInfo) => {
    if (playing === p.id) release()
    keepSpot(`p:${p.id}`)
    setConfirm(undefined)
    await prayers.delete(p.id).catch(() => {})
    await deletedHere(p.id).catch(() => {})
    onChange()
    syncPrayers().catch(() => {})
    // Shared with a circle (from this device or another)? It comes out of
    // there too, for everyone; if offline, as soon as each circle loads again.
    if (inCircles()) import('./lib/circles').then(m => m.unsharePrayer(p.at)).then(() => dispatchEvent(new Event(SHARED_EVENT))).catch(() => {})
  }

  // One way out: Done, or pull the card down, like Settings.
  const box = useRef<HTMLDivElement>(null)
  const shade = () => dimOf(box.current)
  usePullDown(box, () => box.current?.scrollTop ?? 0, onClose, shade)
  const done = () => slideAway(box.current, onClose, undefined, shade())
  const when = (at: number) => new Date(at).toLocaleString(locale(), { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  const time = (at: number) => new Date(at).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' })
  const date = (at: number) => new Date(at).toLocaleDateString(locale(), { weekday: 'short', month: 'short', day: 'numeric', ...(new Date(at).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) })

  // Stars show at once; the list itself catches up when it's read again.
  const [starred, setStarred] = useState<Record<string, boolean>>({})
  const isFav = (p: PrayerInfo) => starred[p.id] ?? !!p.fav
  const star = async (p: PrayerInfo) => {
    const fav = !isFav(p)
    setStarred(s => ({ ...s, [p.id]: fav }))
    await prayers.note(p.id, { fav }).catch(() => {})
    onChange()
    syncPrayers().catch(() => {})
  }
  // Recent: this month by day, earlier months folded. Favorites, or anything
  // typed in the find box: one plain list, each prayer with its date.
  // Topics: each topic in use as one row, and the answered prayers; a tap opens it.
  const [view, setView] = useState<'all' | 'fav' | 'topics'>(back?.view ?? 'all')
  const [topic, setTopic] = useState<string | undefined>(back?.topic)
  const [find, setFind] = useState(back?.find ?? '')
  const [open, setOpen] = useState<string | undefined>(back?.prayer)
  const [unfolded, setUnfolded] = useState<string[]>(back?.unfolded ?? [])
  // Days opened or folded by hand; the rest follow the rule (the latest open).
  const [dayOpen, setDayOpen] = useState<Record<string, boolean>>(back?.dayOpen ?? {})
  // Back from picking its verses: that prayer comes into view, lit a moment.
  const [lit, setLit] = useState(back?.prayer)
  useEffect(() => {
    if (!lit || !list) return
    // The card scrolls, never the page behind it.
    const row = document.getElementById(`pray-${lit}`), el = box.current
    if (row && el) {
      // Below the card's own title bar, which stays on top.
      const r = row.getBoundingClientRect(), b = el.getBoundingClientRect(), head = el.querySelector('.pray-head')?.getBoundingClientRect().height ?? 0
      el.scrollTop += r.top - b.top - head - Math.max(16, (b.height - head - r.height) / 2)
    }
    const timer = setTimeout(() => setLit(undefined), 2400)
    return () => clearTimeout(timer)
  }, [!!list])
  // Naming a prayer, or choosing its topic, inside its open row.
  // `topics`: the prayer's topics as tapped, shown at once while they're saved.
  const [edit, setEdit] = useState<{ id: string; what: 'name' | 'topic'; text: string; topics?: string[] }>()
  const all = list ?? [], favs = all.filter(isFav)
  const ANSWERED = '\u2713'
  const inTopic = (name: string) => all.filter(p => name === ANSWERED ? p.answered : topicsOfPrayer(p).includes(name))
  const { settings: { topicsSetAside }, update } = useApp()
  const setAside = Array.isArray(topicsSetAside) ? topicsSetAside : []
  const shelves = [ANSWERED, ...topicsOf(all, setAside)].filter(name => inTopic(name).length)
  const topicName = (name: string) => name === ANSWERED ? `✓ ${t('Answered')}` : TOPICS.includes(name) ? t(name) : name
  const topicLabel = (names: string[]) => {
    const topic = names.map(topicName).join(', ')
    return !names.length ? t('Topic') : names.length > 1 ? t('Topics: {topic}', { topic }) : t('Topic: {topic}', { topic })
  }
  // A topic emptied while it was open (its last prayer moved or deleted) closes.
  // A topic just renamed stays open while the list catches up with its new name.
  const [fresh, setFresh] = useState<string>()
  useEffect(() => setFresh(undefined), [list])
  const within = view === 'topics' && topic && (inTopic(topic).length || topic === fresh) ? topic : undefined
  const typed = find.trim()
  const flat = view !== 'all' || !!typed
  const shown = (view === 'fav' ? favs : within ? inTopic(within) : all).filter(p => !typed || finds(typed, [
    ...versesOf(p).map(verseLabel), p.name ?? '', ...topicsOfPrayer(p).map(topicName),
    new Date(p.at).toLocaleDateString(locale(), { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }),
  ]))
  const note = async (p: PrayerInfo, change: Journal, stay = false) => {
    if (!stay) setEdit(undefined)
    await prayers.note(p.id, change).catch(() => {})
    onChange()
    syncPrayers().catch(() => {})
  }
  // Renaming a topic: the words being typed, while the box is open.
  const [renaming, setRenaming] = useState<string>()
  const renameTopic = async (from: string, typed: string) => {
    setRenaming(undefined)
    const words = typed.trim().slice(0, 40)
    // Typed the name of an offered topic as it shows here? Keep it as that one.
    const to = TOPICS.find(k => k === words || t(k) === words) ?? words
    if (!to || to === from) return
    for (const p of inTopic(from)) {
      const topics = [...new Set(topicsOfPrayer(p).map(x => x === from ? to : x))]
      await prayers.note(p.id, { topics }).catch(() => {})
    }
    // An offered topic renamed isn't offered again (on every device).
    const aside = setAsideAfter(setAside, from, to)
    if (aside.join() !== setAside.join()) update({ topicsSetAside: aside })
    setFresh(to)
    setTopic(to)
    onChange()
    syncPrayers().catch(() => {})
  }
  const go = (v: 'all' | 'fav' | 'topics') => { setRenaming(undefined); setView(v); setTopic(undefined); setOpen(undefined); setEdit(undefined) }
  const { days, months } = flat ? { days: [], months: [] } : byMonth(shown)
  // What matters most when looking back: answered prayers, then favorites. Big and in color on the folded row.
  const marks = (some: typeof shown) => {
    const answered = some.filter(p => p.answered).length, stars = some.filter(isFav).length
    if (!answered && !stars) return null
    return <span class="pray-marks">
      {answered > 0 && <span class="pray-mark answered">✓ {t('Answered')}{answered > 1 ? ` · ${answered}` : ''}</span>}
      {stars > 0 && <span class="pray-mark fav">★ {stars}</span>}
    </span>
  }
  // Prayers paused partway (here, or before the app was closed) show where.
  const [, bump] = useState(0)
  const spots = allSpots()
  // Where the sound is right now, for a bar that glides (kept the same between renders).
  const glide = useRef(() => audio.current?.ctl?.at() ?? 0).current
  const total = (ps: PrayerInfo[]) => longDuration(ps.reduce((n, p) => n + p.ms, 0))
  const row = (p: PrayerInfo, dated = flat) => (
    <li id={`pray-${p.id}`} class={'pray-row' + (playing === p.id ? ' on' : '') + (open === p.id ? ' open' : '') + (lit === p.id ? ' back-lit' : '')}>
      <button class="pray-play" aria-label={playing === p.id && !paused ? t('Pause') : t('Play prayer from {when}', { when: when(p.at) })} onClick={() => play(p)}>
        {playing === p.id && !paused ? <PauseIcon size={24} /> : <PlayIcon />}
      </button>
      <span class="pray-when">{p.name && <strong class="pray-name">{p.name}</strong>}
        {dated ? date(p.at) : time(p.at)}<span class="muted"> · {duration(p.ms)}</span>
        {versesOf(p).map(v => <button class="link pray-list-verse" onClick={() => onRead(v)}>{verseLabel(v)}</button>)}
        {(topicsOfPrayer(p).length > 0 || p.answered) && <span class="pray-tags">
          {topicsOfPrayer(p).map(name => <span class="pray-tag">{topicName(name)}</span>)}
          {p.answered && <span class="pray-tag answered">✓ {t('Answered')}</span>}
        </span>}
        {sharedWith([p]).length > 0 && <span class="pray-shared muted">✓ {t('Shared with {circle}', { circle: sharedWith([p]).map(c => c.name).join(', ') })}</span>}</span>
      <button class={'pray-icon pray-star' + (isFav(p) ? ' on' : '')} aria-pressed={isFav(p)} aria-label={isFav(p) ? t('Remove from favorites') : t('Add to favorites')} onClick={() => star(p)}>
        <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" fill={isFav(p) ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" /></svg>
      </button>
      {/* Everything else you can do with a prayer, one tap away, each with its name. */}
      {open === p.id
        ? <button class="close-btn pray-shut" aria-expanded="true" aria-label={t('Close')} onClick={() => { setConfirm(undefined); setEdit(undefined); setOpen(undefined) }}><CloseIcon size={22} /></button>
        : <button class="pray-icon pray-more" aria-expanded="false" aria-label={t('More')} onClick={() => { setConfirm(undefined); setEdit(undefined); setOpen(p.id) }}>
          <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><circle cx="5" cy="12" r="2" fill="currentColor" /><circle cx="12" cy="12" r="2" fill="currentColor" /><circle cx="19" cy="12" r="2" fill="currentColor" /></svg>
        </button>}
      {playing === p.id
        ? <SeekBar pos={pos} total={p.ms} onSeek={ms => audio.current?.ctl?.seek(ms)} live={paused ? undefined : glide} />
        : spots[`p:${p.id}`] !== undefined && <SeekBar pos={spots[`p:${p.id}`]} total={p.ms} onSeek={ms => { keepSpot(`p:${p.id}`, ms); bump(n => n + 1) }} />}
      {open === p.id && edit?.id === p.id && edit.what === 'name' && <form class="pray-edit" onSubmit={e => { e.preventDefault(); note(p, { name: edit.text }) }}>
        <input class="saved-find" value={edit.text} maxLength={80} placeholder={t('Name of this prayer')} aria-label={t('Name of this prayer')} enterkeyhint="done"
          ref={el => { if (el && !el.dataset.on) { el.dataset.on = '1'; el.focus() } }} onInput={e => setEdit({ ...edit, text: (e.target as HTMLInputElement).value })} />
        <div class="pray-confirm">
          <button type="button" class="pray-btn" onClick={() => setEdit(undefined)}>{t('Cancel')}</button>
          <button class="pray-btn primary">{t('Save')}</button>
        </div>
      </form>}
      {/* Several topics a prayer: tap one to put it on, tap it again to take it off,
          or type your own. Each tap is saved at once, so there is no Done:
          the round close button on the prayer closes the choices with the row. */}
      {open === p.id && edit?.id === p.id && edit.what === 'topic' && <form class="pray-edit" onSubmit={e => {
        e.preventDefault()
        const raw = edit.text.trim(), mine = edit.topics ?? topicsOfPrayer(p)
        if (!raw) return
        const typed = TOPICS.find(k => k === raw || t(k) === raw) ?? raw
        const topics = mine.includes(typed) ? mine : [...mine, typed]
        setEdit({ ...edit, text: '', topics })
        note(p, { topics }, true)
      }}>
        <div class="pray-topics">
          {[...new Set([...topicsOf(all, setAside), ...(edit.topics ?? [])])].map(name => {
            const mine = edit.topics ?? topicsOfPrayer(p), on = mine.includes(name)
            return <button type="button" class={'pray-topic' + (on ? ' on' : '')} aria-pressed={on} onClick={() => {
              const topics = on ? mine.filter(x => x !== name) : [...mine, name]
              setEdit({ ...edit, topics })
              note(p, { topics }, true)
            }}>{on ? '✓ ' : ''}{topicName(name)}</button>
          })}
        </div>
        <div class="pray-new-topic">
          <input class="saved-find" value={edit.text} maxLength={40} placeholder={t('New topic')} aria-label={t('New topic')} enterkeyhint="done" onInput={e => setEdit({ ...edit, text: (e.target as HTMLInputElement).value })} />
          <button class="pray-btn primary" disabled={!edit.text.trim()}>{t('Add')}</button>
        </div>
      </form>}
      {open === p.id && confirm !== p.id && edit?.id !== p.id && <div class="pray-acts">
        <button class="pray-act" onClick={() => setEdit({ id: p.id, what: 'name', text: p.name ?? '' })}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 3L8 18.5zM14.5 6l3 3" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" /></svg>
          <span>{p.name ? t('Rename') : t('Name it')}</span>
        </button>
        <button class="pray-act" onClick={() => setEdit({ id: p.id, what: 'topic', text: '' })}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M4 6.5A1.5 1.5 0 0 1 5.5 5h4l2 2.5h7A1.5 1.5 0 0 1 20 9v8.5A1.5 1.5 0 0 1 18.5 19h-13A1.5 1.5 0 0 1 4 17.5z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" /></svg>
          <span>{topicLabel(topicsOfPrayer(p))}</span>
        </button>
        <button class={'pray-act' + (p.answered ? ' answered' : '')} aria-pressed={!!p.answered} onClick={() => note(p, { answered: p.answered ? 0 : Date.now() })}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
          <span>{p.answered ? t('Answered') : t('Mark answered')}</span>
        </button>
        {/* Thought of a verse later, or tapped the wrong one? Tap verses on the page to add or take them off. */}
        <button class="pray-act" onClick={() => { release(); onPick(versesOf(p), p.id, { prayer: p.id, view, topic, find, dayOpen, unfolded }) }}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" /></svg>
          <span>{versesOf(p).length ? t('Change verses') : t('Add a verse')}</span>
        </button>
        <button class="pray-act" aria-label={t('Share or save this prayer')} onClick={() => save(p)}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 3v12M7.5 7.5 12 3l4.5 4.5M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" /></svg>
          <span>{again === p.id ? t('Share') : t('Share or save')}</span>
        </button>
        {leftToShare([p]) && <button class="pray-act" aria-label={t('Share this prayer with your circle')} onClick={() => shareWithCircle({ prayer: p.id })}>
          <CircleIcon size={22} /> <span>{t('Share with your circle')}</span>
        </button>}
        {/* A bin, not a cross: a cross reads as close. */}
        <button class="pray-act pray-bin" aria-label={t('Delete this prayer')} onClick={() => setConfirm(p.id)}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" /></svg>
          <span>{t('Delete')}</span>
        </button>
      </div>}
      {/* Say plainly that it leaves the circles too. */}
      {confirm === p.id && sharedWith([p]).length > 0 && <p class="pray-confirm-note">{t('It will also be taken out of {circle}, for everyone.', { circle: sharedWith([p]).map(c => c.name).join(', ') })}</p>}
      {confirm === p.id && <div class="pray-confirm">
        {/* Delete on the far side from the Delete just tapped, and Keep the bold one: a prayer is hard to lose by accident. */}
        <button class="pray-btn danger-quiet" onClick={() => remove(p)}>{prayerSyncOn() || sharedWith([p]).length > 0 ? t('Delete everywhere') : t('Delete')}</button>
        <button class="pray-btn primary" onClick={() => setConfirm(undefined)}>{t('Keep')}</button>
      </div>}
    </li>
  )
  return (
    <div class="pray-list pray-journal" ref={box}>
      <div class="pray-head">
        <button type="button" class="settings-grabber" aria-label={t('Close')} onClick={done} />
        <div class="pray-title">
          <h2>{t('Your prayers')}</h2>
          <button class="done-btn" onClick={done}>{t('Done')}</button>
        </div>
      </div>
      {/* Once there are a few: your favorites by themselves, and a box to find one. */}
      {(all.length >= 4 || favs.length > 0 || shelves.length > 0) && <div class="pray-tools">
        {within ? <div class="pray-topic-head">
          <button class="pray-back" onClick={() => { setTopic(undefined); setOpen(undefined); setEdit(undefined); setRenaming(undefined); setFind('') }} aria-label={t('Back')}>
            <BackIcon size={22} /> <strong class={within === ANSWERED ? 'answered' : ''}>{topicName(within)}</strong><span class="muted"> · {tn(inTopic(within).length, '{n} prayer', '{n} prayers')}</span>
          </button>
          {/* Your own word for it, on every prayer that has it. Answered is not a topic. */}
          {within !== ANSWERED && renaming === undefined && <button class="pray-icon pray-rename" aria-label={t('Rename topic')} onClick={() => { setOpen(undefined); setEdit(undefined); setRenaming(topicName(within)) }}>
            <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 3L8 18.5zM14.5 6l3 3" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" /></svg>
          </button>}
        </div> : <div class="seg" role="radiogroup" aria-label={t('Your prayers')}>
          <button role="radio" aria-checked={view === 'all'} class={view === 'all' ? 'on' : ''} onClick={() => go('all')}>{t('Recent')}</button>
          <button role="radio" aria-checked={view === 'fav'} class={view === 'fav' ? 'on' : ''} onClick={() => go('fav')}>★ {t('Favorites')}</button>
          <button role="radio" aria-checked={view === 'topics'} class={view === 'topics' ? 'on' : ''} onClick={() => go('topics')}>{t('Topics')}</button>
        </div>}
        {within && renaming !== undefined && <form class="pray-edit" onSubmit={e => { e.preventDefault(); renameTopic(within, renaming) }}>
          <input class="saved-find" value={renaming} maxLength={40} placeholder={t('Rename topic')} aria-label={t('Rename topic')} enterkeyhint="done"
            ref={el => { if (el && !el.dataset.on) { el.dataset.on = '1'; el.focus(); el.select() } }} onInput={e => setRenaming((e.target as HTMLInputElement).value)} />
          <div class="pray-confirm">
            <button type="button" class="pray-btn" onClick={() => setRenaming(undefined)}>{t('Cancel')}</button>
            <button class="pray-btn primary" disabled={!renaming.trim()}>{t('Save')}</button>
          </div>
        </form>}
        {all.length >= 4 && (view !== 'topics' || within) && renaming === undefined && <form class="filter-form" onSubmit={e => { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur?.() }}><input enterKeyHint="done" type="search" class="saved-find" placeholder={t('Find by name, verse or date')} value={find} onInput={e => { setFind((e.target as HTMLInputElement).value); setOpen(undefined); setEdit(undefined) }} /></form>}
      </div>}
      {view === 'topics' && !within ? (shelves.length ? <ol>
        {shelves.map(name => <li class="pray-month"><button onClick={() => { setTopic(name); setFind('') }}>
          <strong class={name === ANSWERED ? 'answered' : ''}>{topicName(name)}</strong>
          <span class="muted">{tn(inTopic(name).length, '{n} prayer', '{n} prayers')} · {total(inTopic(name))}</span>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button></li>)}
      </ol> : <p class="muted">{t('No topics yet. Tap the three dots on a prayer, then Topic, to sort it.')}</p>) : null}
      {view === 'topics' && !within ? null : !all.length ? <p class="muted">{t('No prayers yet.')}</p>
        : !shown.length ? <p class="muted">{typed ? t('No prayer has “{words}” in it.', { words: typed }) : t('No favorites yet. Tap the star on a prayer to keep it here.')}</p> : (
        <ol>
          {/* Stay in them: the whole list, one prayer after the other. */}
          {flat && shown.length > 1 && <li class="pray-all"><button class="pray-btn primary" onClick={() => playAll(shown)}>
            {inTurn ? <StopIcon /> : <PlayIcon />} <span>{inTurn ? t('Stop') : `${t('Play all {n}', { n: shown.length })} · ${total(shown)}`}</span>
          </button></li>}
          {flat && shown.map(p => row(p))}
          {/* Each day is one row too; the latest one starts open, and a tap opens or folds any of them. */}
          {days.map(({ day, list: some }, i) => {
            const isOpen = dayOpen[day] ?? i === 0
            return <>
              <li class={'pray-month pray-fold-day' + (some.some(p => p.answered) ? ' has-answered' : '')}><button aria-expanded={isOpen} onClick={() => { setDayOpen({ ...dayOpen, [day]: !isOpen }); setOpen(undefined); setEdit(undefined) }}>
                <strong>{dayName(day)}</strong>
                <span class="muted">{tn(some.length, '{n} prayer', '{n} prayers')} · {total(some)}</span>
                {marks(some)}
                <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" class={isOpen ? 'open' : ''}><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" /></svg>
              </button></li>
              {/* The whole day at once, oldest first: optional, like every share. */}
              {isOpen && some.length > 1 && leftToShare(some) && <li class="pray-day"><button class="pray-day-share" onClick={() => shareWithCircle({ prayers: some.map(p => p.id).reverse() })}>
                <CircleIcon size={22} /> <span>{t('Share all {n}', { n: some.length })}</span>
              </button></li>}
              {isOpen && some.map(p => row(p))}
            </>
          })}
          {/* Earlier months: one row each, opened with a tap. */}
          {months.map(({ month, list: some }) => {
            const isOpen = unfolded.includes(month)
            return <>
              <li class={'pray-month' + (some.some(p => p.answered) ? ' has-answered' : '')}><button aria-expanded={isOpen} onClick={() => setUnfolded(isOpen ? unfolded.filter(m => m !== month) : [...unfolded, month])}>
                <strong>{monthName(month)}</strong>
                <span class="muted">{tn(some.length, '{n} prayer', '{n} prayers')} · {total(some)}</span>
                {marks(some)}
                <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" class={isOpen ? 'open' : ''}><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" /></svg>
              </button></li>
              {isOpen && some.map(p => row(p, true))}
            </>
          })}
        </ol>
      )}
      <PrayerSync onChange={onChange} onClose={onClose} />
    </div>
  )
}

const PlayIcon = () => <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor" /></svg>
const StopIcon = () => <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" /></svg>

/** "October 2026", from 2026-10. */
function monthName(month: string) {
  const [y, m] = month.split('-').map(Number)
  const s = new Date(y, m - 1, 1, 12).toLocaleDateString(locale(), { month: 'long', year: 'numeric' })
  return s[0].toUpperCase() + s.slice(1)
}

/** "Today", "Yesterday", or the day itself (2026-10-24 on this device's clock). */
function dayName(day: string) {
  if (day === dayOf()) return t('Today')
  if (day === dayBefore(dayOf())) return t('Yesterday')
  const [y, m, d] = day.split('-').map(Number), date = new Date(y, m - 1, d, 12)
  const s = date.toLocaleDateString(locale(), { weekday: 'long', month: 'long', day: 'numeric', ...(y === new Date().getFullYear() ? {} : { year: 'numeric' }) })
  return s[0].toUpperCase() + s.slice(1)
}

const pad = (n: number) => String(n).padStart(2, '0')
function fileName(at: number) {
  const d = new Date(at)
  return `${t('Prayer')} ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}`
}
const extension = (type: string) => type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm'

// Sync with your other devices: off until you turn it on, here.
// Removing a home-screen web app on iPhone deletes its storage, prayers included.
const LOCAL_ONLY = N_('Until then, your prayers live only in this copy of the app. Removing it from your Home Screen, or clearing website data, deletes them.')

function PrayerSync({ onChange, onClose }: { onChange: () => void; onClose: () => void }) {
  const [on, setOn] = useState(prayerSyncOn)
  const [busy, setBusy] = useState(false)
  // Turned on by itself while this was open (a key already on this device).
  const syncsHere = on || (!busy && prayerSyncOn())
  const [msg, setMsg] = useState('')
  const [needCode, setNeedCode] = useState(false)
  // The key is here (another device allowed this one, or this device or
  // the passkey already held it): no passkey is asked any more, and what
  // takes time is fetching the prayers.
  const [syncing, setSyncing] = useState(false)
  const [code, setCode] = useState('')
  const [shown, setShown] = useState('')
  if (!SYNC_URL) return null
  const signedIn = !!loadAccount()

  const act = (fn: () => Promise<void>) => async () => {
    setBusy(true); setMsg('')
    try { await fn() } catch (e) {
      const m = (e as Error).message
      setMsg(m === 'Cancelled' ? t('The passkey request was canceled. Tap to try again.') : m)
    } finally { setBusy(false); setSyncing(false); setOn(prayerSyncOn()); onChange() }
  }
  const start = act(async () => {
    const r = await turnOnPrayerSync(needCode ? code : undefined, () => setSyncing(true))
    setNeedCode(r === 'needCode')
    if (r === 'on') { setCode(''); setMsg(t('Your prayers now sync with your other devices.')) }
  })
  const stop = act(async () => { await turnOffPrayerSync(); setShown(''); setMsg(t('Prayers stay on this device and stop syncing here.')) })

  return (
    <div class="pray-sync">
      {syncsHere ? <>
        <p><strong>✓ {t('Synced with your devices.')}</strong> <span class="muted">{t('Encrypted, so only you can hear them.')}</span></p>
        <DeviceLink class="pray-link" />
        <details class="account-more">
          <summary>{t('More')}</summary>
          {shown && <p class="pray-key"><code>{shown.replace(/-/g, '-\u200B')}</code></p>}
          {/* Prayers sync by themselves each time this opens, so there's no Sync now. */}
          {shown
            ? <>
              <button class="pray-btn" onClick={() => navigator.clipboard?.writeText(shown).then(() => setMsg(t('Copied.')), () => {})}>{t('Copy prayer key')}</button>
              {/* From your own mail app, so the key never passes through the sync server. */}
              <a class="pray-btn" href={`mailto:?subject=${encodeURIComponent(t('My Quiet Bible prayer key'))}&body=${encodeURIComponent(
                t('My Quiet Bible prayer key:') + `\n\n${shown}\n\n` + t('It unlocks my synced prayers on a new device (Your prayers → Sync my prayers). Keep it private.'))}`}>{t('Email it to myself')}</a>
            </>
            : <button class="pray-btn" onClick={() => prayerKeyCode().then(setShown)}>{t('Show prayer key')}</button>}
          {shown && <p class="muted small">{t('Only needed on a device that can’t unlock your prayers by itself: one where you sign in by email, or whose passkey can’t. Easier: Link another device. Keep the key private: it opens your prayers. Emailed to yourself, it’s there if you ever lose this phone.')}</p>}
          <button class="pray-btn quiet" disabled={busy} onClick={stop}>{busy ? t('Stopping…') : t('Stop syncing on this device')}</button>
        </details>
      </> : !signedIn ? <>
        <p class="muted">{t('To keep your prayers on all your devices, sign in first. They’re encrypted on this device before they leave it.')}</p>
        <p class="muted small">{t(LOCAL_ONLY)}</p>
        <button class="pray-btn" onClick={() => { onClose(); openSettings('sync') }}>{t('Go to Settings → Account')}</button>
      </> : needCode ? <>
        <p class="muted">{t('This device can’t unlock your prayers by itself yet. Let one where they already sync allow it:')}</p>
        <AskApproval btn="pray-btn" onDone={() => { setNeedCode(false); setSyncing(true); act(async () => { if (await turnOnPrayerSync() === 'on') setMsg(t('Your prayers now sync with your other devices.')) })() }} />
        <p class="muted small">{t('Or paste the prayer key from there (Your prayers → More → Show prayer key):')}</p>
        <input class="pray-code" value={code} onInput={e => setCode((e.target as HTMLInputElement).value)} placeholder={t('Prayer key')}
          autoComplete="off" autoCorrect="off" autoCapitalize="characters" spellcheck={false} />
        <button class="pray-btn primary" disabled={busy || !code.trim()} onClick={start}>{busy ? t('Unlocking…') : t('Unlock')}</button>
        <button class="pray-btn" onClick={() => { setNeedCode(false); setMsg('') }}>{t('Cancel')}</button>
      </> : <>
        <p class="muted">{t('Keep your prayers on all your devices. Each one is encrypted on this device before it leaves it, so no one else, not even the server, can hear it.')}</p>
        <button class="pray-btn primary" disabled={busy} onClick={start}>{busy ? (syncing ? t('Syncing…') : t('Waiting for passkey…')) : t('Sync my prayers')}</button>
        <p class="muted small">{t(LOCAL_ONLY)}</p>
      </>}
      {msg && <p class="note small">{msg}</p>}
    </div>
  )
}

/** A quiet word after Amen, from the second day in a row. */
function PrayStreak() {
  const n = streak(loadDays(), PRAY)
  return n > 1 ? <p class="pray-streak">{tn(n, '{n} day of prayer in a row', '{n} days of prayer in a row')}</p> : null
}
