import { holdUpdate } from './update'
/** One prayer, played on one player: its parts in turn (a prayer picked up again
 *  after the phone locked is several recordings), with pause and a place to jump
 *  to anywhere in the whole prayer. The player is the one a tap made, since an
 *  iPhone only lets that one carry on by itself.
 *
 *  With a `spot` name, where you are is kept on this device: leave the app (or
 *  it reloads) and the prayer carries on from there next time. Played to the
 *  end, the spot is forgotten. */
export interface PartsPlayer { pause(): void; resume(): void; seek(ms: number): void; stop(): void
  /** Where it is right now, in ms of the whole prayer (for a bar that glides). */
  at(): number }

const SPOTS = 'plain-bible:prayer-spots'
const KEEP = 40
type Spots = Record<string, [number, number]>
const readSpots = (): Spots => { try { return JSON.parse(localStorage.getItem(SPOTS) || '{}') } catch { return {} } }
const writeSpots = (s: Spots) => { try { localStorage.setItem(SPOTS, JSON.stringify(s)) } catch { /* private window: not kept */ } }
/** Every prayer left partway, by name: where, in ms. */
export const allSpots = (): Record<string, number> => Object.fromEntries(Object.entries(readSpots()).map(([k, v]) => [k, v[0]]))
/** Where a prayer was left, in ms, if it was. */
export const spotOf = (name: string): number | undefined => readSpots()[name]?.[0]
/** Keep (or with no `ms`, forget) where a prayer was left. Only the latest few are kept. */
export function keepSpot(name: string, ms?: number) {
  const s = readSpots()
  if (ms === undefined || ms < 1000) { if (!(name in s)) return; delete s[name] } else {
    s[name] = [Math.round(ms), Date.now()]
    const names = Object.keys(s)
    if (names.length > KEEP) names.sort((a, b) => s[a][1] - s[b][1]).slice(0, names.length - KEEP).forEach(n => delete s[n])
  }
  writeSpots(s)
}

// A moment of silence (a tiny WAV), played on the tap itself.
let hush: string | undefined
const silence = () => {
  if (hush) return hush
  const n = 80, b = new Uint8Array(44 + n), v = new DataView(b.buffer)
  const text = (o: number, x: string) => { for (let k = 0; k < x.length; k++) b[o + k] = x.charCodeAt(k) }
  text(0, 'RIFF'); v.setUint32(4, 36 + n, true); text(8, 'WAVEfmt '); v.setUint32(16, 16, true)
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 8000, true)
  v.setUint16(32, 1, true); v.setUint16(34, 8, true); text(36, 'data'); v.setUint32(40, n, true)
  b.fill(128, 44)
  return hush = URL.createObjectURL(new Blob([b], { type: 'audio/wav' }))
}
/** The player for a tap that plays a prayer, made and started on the tap
 *  itself. Safari (a Mac above all) only lets a player sound when a tap
 *  started it, and a prayer heard here for the first time is fetched first:
 *  started after that wait, Play did nothing, and only a second tap (the
 *  prayer kept by then) played it. A player a tap started may play anything
 *  later. */
export function tapPlayer(): HTMLAudioElement {
  const el = new Audio()
  try { el.src = silence(); el.play().catch(() => {}) } catch { /* plays when it can */ }
  return el
}

export function playParts(el: HTMLAudioElement, urls: string[], ms: number[], on: {
  time: (ms: number) => void
  playing: (on: boolean) => void
  end: () => void
  fail: () => void
}, opts: { spot?: string; from?: number } = {}): PartsPlayer {
  // Where each part starts in the whole prayer.
  const starts = ms.map((_, i) => ms.slice(0, i).reduce((a, b) => a + (b || 0), 0))
  const total = starts.length ? starts[starts.length - 1] + (ms[ms.length - 1] || 0) : 0
  let i = 0, now = 0, keptAt = 0
  // A jump into a part not loaded yet waits for it to open.
  let want: number | undefined
  const keep = () => { if (opts.spot) { keptAt = Date.now(); keepSpot(opts.spot, now) } }
  // A prayer playing (on the lock screen too) keeps the app from switching
  // to a new version under it (src/lib/update.ts).
  const sounding = (x: boolean) => holdUpdate('prayer-playing', x)
  // Not allowed to sound yet (no tap started it): it waits, paused, and the
  // next tap carries on. Cut off by the next part or a jump: nothing wrong.
  const play = () => { el.play().catch((e: unknown) => {
    const name = (e as DOMException)?.name
    if (name !== 'AbortError') sounding(false)
    if (name === 'NotAllowedError') on.playing(false); else if (name !== 'AbortError') on.fail()
  }) }
  const tell = (to: number) => {
    now = to; on.time(to)
    // Every few seconds while it plays, in case the app is closed mid-prayer.
    if (Date.now() - keptAt > 4000) keep()
  }
  // Where the sound is in this part, in seconds. An iPhone woken from the
  // lock screen (after a drive, say) can go on playing while the player's own
  // clock stands still until the part ends: the bar stood still with it. So
  // while it plays and its clock stands, the time that went by is counted on.
  let mark = { t: -1, at: 0 }
  const here = () => {
    const t = el.currentTime, at = Date.now()
    if (el.paused || el.ended || el.seeking || t !== mark.t) { mark = { t, at }; return t }
    const most = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : (ms[i] || 0) / 1000
    return Math.max(t, Math.min(most, t + (at - mark.at) / 1000))
  }
  // The bar follows the sound by itself too, every half second while it
  // plays, without waiting on the player to say where it is.
  let ticker: ReturnType<typeof setInterval> | undefined
  const ticking = (x: boolean) => {
    if (x && ticker === undefined) ticker = setInterval(() => { if (!el.paused && want === undefined) tell(starts[i] + here() * 1000) }, 500)
    if (!x && ticker !== undefined) { clearInterval(ticker); ticker = undefined }
  }
  // Back on screen: the page and the player agree again on playing or
  // paused, and on where it is.
  const back = () => {
    if (typeof document === 'undefined' || document.visibilityState !== 'visible') return
    if (el.ended) return
    const going = !el.paused
    sounding(going); ticking(going); on.playing(going)
    if (want === undefined) tell(starts[i] + here() * 1000)
  }
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', back)
  if (typeof window !== 'undefined') window.addEventListener('pageshow', back)
  const unwatch = () => {
    ticking(false)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', back)
    if (typeof window !== 'undefined') window.removeEventListener('pageshow', back)
  }
  el.ontimeupdate = () => { if (want === undefined) tell(starts[i] + here() * 1000) }
  el.onplay = () => { sounding(true); ticking(true); on.playing(true) }
  // The end of a part isn't a pause: the next part follows.
  el.onpause = () => { if (!el.ended) { sounding(false); ticking(false); keep(); on.playing(false) } }
  el.onloadedmetadata = () => {
    if (want === undefined) return
    const at = want
    want = undefined
    if (Math.abs(el.currentTime - at) > .25) el.currentTime = at
  }
  el.onended = () => {
    mark = { t: -1, at: 0 }
    if (++i >= urls.length) { unwatch(); sounding(false); if (opts.spot) keepSpot(opts.spot); opts.spot = undefined; on.end(); return }
    el.src = urls[i]; play()
  }
  const seek = (to: number, start = false) => {
    to = Math.max(0, Math.min(total, to))
    let j = 0
    while (j + 1 < starts.length && starts[j + 1] <= to) j++
    let at = (to - starts[j]) / 1000
    if (Number.isFinite(el.duration) && j === i) at = Math.min(at, Math.max(0, el.duration - .05))
    now = to; on.time(to)
    mark = { t: -1, at: 0 }
    if (j !== i || start) {
      const going = !el.paused || start
      i = j; want = at; el.src = urls[j]
      try { el.currentTime = at } catch { /* applied once it opens */ }
      if (going) play()
    } else {
      if (el.readyState < 1) want = at
      el.currentTime = at
    }
    if (el.paused && !start) keep()
  }
  if (opts.from && opts.from < total - 500) seek(opts.from, true)
  else { el.src = urls[0]; play() }
  return {
    pause: () => el.pause(),
    at: () => want !== undefined ? now : starts[i] + here() * 1000,
    resume: play,
    seek: to => seek(to),
    // Done with: nothing it says afterwards (a late pause) reaches the page.
    stop() {
      el.ontimeupdate = el.onplay = el.onpause = el.onloadedmetadata = el.onended = null
      unwatch()
      sounding(false)
      if (!el.ended) keep()
      el.pause()
    },
  }
}
