// Live sermons, the phone's side (the room itself is worker/src/live.ts).
// A preacher's device keeps the room's code and key; a phone following keeps
// only the code. Both are kept in localStorage, so the Home Screen app,
// which reloads whenever you leave it, picks up where it was.
import { api } from './sync'
import { SYNC_URL } from './syncUrl'
import type { Mention } from './notelinks'

export * from './liveState'
import type { Hosting, LivePassage } from './liveState'

export const passageOf = (m: Mention): LivePassage => ({ b: m.book, c: m.chapter, ...(m.from ? { f: m.from, t: m.to ?? m.from } : {}) })
export const samePassage = (a: LivePassage | null | undefined, b: LivePassage | null | undefined) =>
  !!a && !!b && a.b === b.b && a.c === b.c && (a.f ?? 0) === (b.f ?? 0) && (a.t ?? a.f ?? 0) === (b.t ?? b.f ?? 0)
export const asRef = (p: LivePassage) => ({ book: p.b, chapter: p.c, ...(p.f ? { verse: p.f, ...(p.t && p.t > p.f ? { verseEnd: p.t } : {}) } : {}) })

/** The passages of a sermon page, in the order they're written, each once. */
export function sermonList(mentions: Mention[]): LivePassage[] {
  const out: LivePassage[] = []
  for (const m of mentions) { const p = passageOf(m); if (!out.some(x => samePassage(x, p))) out.push(p) }
  return out
}

/** What a sermon page keeps of what was shown: one reference a line. */
export const keptText = (shown: LivePassage[], fmt: (p: LivePassage) => string) => {
  const out: string[] = []
  for (const p of shown) { const s = fmt(p); if (!out.includes(s)) out.push(s) }
  return out.join('\n')
}

// ---- talking to the room ---------------------------------------------------------

export const startRoom = (token: string) => api<{ code: string; key: string; ends: number; handle?: string }>('/live', { method: 'POST', token, body: {} })
export const showInRoom = (h: Hosting, p: LivePassage) => api<{ n: number; ends: number }>(`/live/${h.code}/show`, { method: 'POST', body: { key: h.key, now: p } })
export const endRoom = (h: Hosting) => api(`/live/${h.code}/end`, { method: 'POST', body: { key: h.key } })
export const roomNow = (code: string) => api<{ live: boolean; now: LivePassage | null; shown: LivePassage[] }>(`/live/${code}`)

// ---- church screens ------------------------------------------------------------

/** A screen this device has put sermons on, and the Bibles it shows. */
export interface ScreenLink { handle: string; skey: string; v: string[]; at?: number }
/** A screen not used for this long is left alone (another church's TV, once). */
export const SCREEN_FORGET_MS = 45 * 24 * 3600_000
const SCREENS = 'plain-bible:live-screens'
export function screens(): ScreenLink[] { try { const l = JSON.parse(localStorage.getItem(SCREENS) || '[]'); return Array.isArray(l) ? l : [] } catch { return [] } }
export function saveScreens(l: ScreenLink[]) { try { l.length ? localStorage.setItem(SCREENS, JSON.stringify(l)) : localStorage.removeItem(SCREENS) } catch { /* blocked */ } }

/** The first time, by the 4 digits the screen shows. Remembered for next time. */
export async function addScreen(h: Hosting, pair: string, v: string[]): Promise<ScreenLink> {
  const r = await api<{ handle: string; skey: string }>(`/live/${h.code}/screen`, { method: 'POST', body: { key: h.key, pair, v } })
  const link = { handle: r.handle, skey: r.skey, v, at: Date.now() }
  saveScreens([link, ...screens().filter(s => s.handle !== link.handle)].slice(0, 6))
  return link
}
/** A new sermon goes up on every screen this device added before. */
export function toScreens(h: Hosting) {
  const now = Date.now(), recent = screens().filter(s => now - (s.at ?? 0) < SCREEN_FORGET_MS)
  saveScreens(recent.map(s => ({ ...s, at: now })))
  return Promise.all(recent.map(s => api(`/live/${h.code}/screen`, { method: 'POST', body: { key: h.key, handle: s.handle, skey: s.skey, v: s.v } })
    .catch((e: { status?: number }) => { if (e?.status === 404) saveScreens(screens().filter(x => x.handle !== s.handle)) })))
}

/** What a screen keeps about itself: which screen it is, and its key. */
export interface ScreenSelf { handle: string; key: string }
const SELF = 'plain-bible:live-screen-self'
export const screenSelf = (): ScreenSelf | null => { try { return JSON.parse(localStorage.getItem(SELF) || 'null') } catch { return null } }
/** Fresh digits for this screen (they last half an hour); made the first time. */
export async function screenDigits(): Promise<{ pair: string; until: number }> {
  const was = screenSelf()
  const r = await api<{ pair: string; handle: string; key: string; until: number }>('/live/screen', { method: 'POST', body: was ?? {} })
  try { localStorage.setItem(SELF, JSON.stringify({ handle: r.handle, key: r.key })) } catch { /* blocked */ }
  return r
}

export interface RoomNews { now?: LivePassage | null; shown?: LivePassage[]; n?: number; end?: true; gone?: true }

/** Stays connected to a room until `stop()`: tries again when the connection
 *  drops (a phone waking up, a church's Wi-Fi), each time a little later. */
export function openRoom(code: string, onNews: (m: RoomNews) => void, hostKey?: string, asScreen?: boolean): { stop: () => void } {
  return connectTo(`/live/${code}/ws`, onNews, hostKey ? { key: hostKey } : asScreen ? { screen: true } : undefined, () => roomNow(code).then(() => false, (e: { status?: number }) => e?.status === 404))
}
/** The preacher's lasting square: the same address every week. */
export const myLink = (token: string) => api<{ handle: string }>('/live/link', { token })
export const linkUrl = (handle: string) => `${location.origin}/#/live/c/${handle}`
/** A phone that scanned it early waits here: { room } once a sermon starts. */
export function openLink(handle: string, onRoom: (room: string | null) => void) {
  return connectTo(`/live/link/${handle}/ws`, (m: { room?: string | null }) => { if (m && 'room' in m) onRoom(m.room ?? null) }, undefined, async () => false)
}

/** A screen waits here for the next sermon: { room, v }. */
export function openScreen(handle: string, onNews: (m: { room: string | null; v: string[] | null }) => void) {
  return connectTo(`/live/screen/${handle}/ws`, onNews as (m: unknown) => void, undefined, async () => false)
}

function connectTo(path: string, onNews: (m: any) => void, hello: object | undefined, gone: () => Promise<boolean>): { stop: () => void } {
  let ws: WebSocket | undefined, stopped = false, wait = 1000, timer = 0, ping = 0
  const url = SYNC_URL.replace(/^http/, 'ws') + path
  const connect = () => {
    if (stopped) return
    try { ws = new WebSocket(url) } catch { return later() }
    ws.onopen = () => {
      wait = 1000
      // The preacher says who they are (the key never sits in the address); a church screen says it's one.
      if (hello) ws!.send(JSON.stringify(hello))
      // Some networks drop a quiet connection after a minute.
      clearInterval(ping); ping = window.setInterval(() => { try { ws?.send('{"key":"ping"}') } catch { /* closed */ } }, 45_000)
    }
    ws.onmessage = e => { try { onNews(JSON.parse(String(e.data))) } catch { /* not ours */ } }
    ws.onclose = () => {
      clearInterval(ping)
      if (stopped) return
      // Not there any more (ended, or never was): asked once over plain HTTP.
      gone().then(g => { if (g) onNews({ gone: true }); else later() }, later)
    }
  }
  const later = () => { clearTimeout(timer); timer = window.setTimeout(connect, wait); wait = Math.min(wait * 2, 30_000) }
  // Back from another app: at once, not when the next try comes up.
  const back = () => { if (document.visibilityState === 'visible' && (!ws || ws.readyState > 1)) { wait = 1000; clearTimeout(timer); connect() } }
  document.addEventListener('visibilitychange', back)
  connect()
  return { stop: () => { stopped = true; clearTimeout(timer); clearInterval(ping); document.removeEventListener('visibilitychange', back); try { ws?.close() } catch { /* closed */ } } }
}
