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

export const startRoom = (token: string) => api<{ code: string; key: string; ends: number }>('/live', { method: 'POST', token, body: {} })
export const showInRoom = (h: Hosting, p: LivePassage) => api<{ n: number; ends: number }>(`/live/${h.code}/show`, { method: 'POST', body: { key: h.key, now: p } })
export const endRoom = (h: Hosting) => api(`/live/${h.code}/end`, { method: 'POST', body: { key: h.key } })
export const roomNow = (code: string) => api<{ live: boolean; now: LivePassage | null; shown: LivePassage[] }>(`/live/${code}`)

export interface RoomNews { now?: LivePassage | null; shown?: LivePassage[]; n?: number; end?: true; gone?: true }

/** Stays connected to a room until `stop()`: tries again when the connection
 *  drops (a phone waking up, a church's Wi-Fi), each time a little later. */
export function openRoom(code: string, onNews: (m: RoomNews) => void, hostKey?: string): { stop: () => void } {
  let ws: WebSocket | undefined, stopped = false, wait = 1000, timer = 0, ping = 0
  const url = SYNC_URL.replace(/^http/, 'ws') + `/live/${code}/ws`
  const connect = () => {
    if (stopped) return
    try { ws = new WebSocket(url) } catch { return later() }
    ws.onopen = () => {
      wait = 1000
      if (hostKey) ws!.send(JSON.stringify({ key: hostKey }))
      // Some networks drop a quiet connection after a minute.
      clearInterval(ping); ping = window.setInterval(() => { try { ws?.send('{"key":"ping"}') } catch { /* closed */ } }, 45_000)
    }
    ws.onmessage = e => { try { onNews(JSON.parse(String(e.data))) } catch { /* not ours */ } }
    ws.onclose = () => {
      clearInterval(ping)
      if (stopped) return
      // Not there any more (ended, or never was): asked once over plain HTTP.
      roomNow(code).then(() => later(), (e: { status?: number }) => { if (e?.status === 404) onNews({ gone: true }); else later() })
    }
  }
  const later = () => { clearTimeout(timer); timer = window.setTimeout(connect, wait); wait = Math.min(wait * 2, 30_000) }
  // Back from another app: at once, not when the next try comes up.
  const back = () => { if (document.visibilityState === 'visible' && (!ws || ws.readyState > 1)) { wait = 1000; clearTimeout(timer); connect() } }
  document.addEventListener('visibilitychange', back)
  connect()
  return { stop: () => { stopped = true; clearTimeout(timer); clearInterval(ping); document.removeEventListener('visibilitychange', back); try { ws?.close() } catch { /* closed */ } } }
}
