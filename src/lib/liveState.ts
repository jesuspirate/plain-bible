// Live sermons: what this device keeps (the sermon it preaches or follows)
// and the events that say so. Small on purpose: the app loads it at start;
// everything else about live sermons (lib/live, live.tsx) only when needed.

/** A passage, in KJV numbering, as rooms send them. */
export interface LivePassage { b: string; c: number; f?: number; t?: number }

export interface Hosting { code: string; key: string; ends: number; list: LivePassage[]; at: number; page?: string }
export interface Following { code: string; since: number }

const HOST = 'plain-bible:live-host', FOLLOW = 'plain-bible:live-follow'
/** Said when hosting or following starts or stops. */
export const LIVE_EVENT = 'plain-bible:live'
/** Study mode's "Preach this page": { list, page }. */
export const LIVE_START = 'plain-bible:live-start'
/** A passage tapped in Study mode while preaching: send it. */
export const LIVE_SEND = 'plain-bible:live-send'
/** A passage just sent: the preacher's own Bible goes there. */
export const LIVE_SHOWN = 'plain-bible:live-shown'
const told = () => { try { dispatchEvent(new Event(LIVE_EVENT)) } catch { /* no window in tests */ } }

const read = <T,>(k: string): T | null => { try { return JSON.parse(localStorage.getItem(k) || 'null') } catch { return null } }
const write = (k: string, v: unknown) => { try { v ? localStorage.setItem(k, JSON.stringify(v)) : localStorage.removeItem(k) } catch { /* blocked */ } }

/** The sermon this device is preaching, unless it has ended by itself. */
export function hosting(now = Date.now()): Hosting | null {
  const h = read<Hosting>(HOST)
  return h && h.ends > now ? h : null
}
export function saveHosting(h: Hosting | null) { write(HOST, h); told() }

/** A sermon this device follows. Forgotten after 8 hours, the longest a room lives. */
export function following(now = Date.now()): Following | null {
  const f = read<Following>(FOLLOW)
  return f && now - f.since < 8 * 3600_000 ? f : null
}
export function follow(code: string) { write(FOLLOW, { code, since: Date.now() }); told() }
export function unfollow() { write(FOLLOW, null); told() }

export const isCode = (s: string) => /^[1-9]\d{3}$/.test(s)

/** A preacher's lasting square, scanned before the sermon started: this
 *  device waits for it (3 hours at most) and joins when it begins. */
export interface Waiting { handle: string; since: number }
const WAIT = 'plain-bible:live-wait'
export function waiting(now = Date.now()): Waiting | null {
  const w = read<Waiting>(WAIT)
  return w && now - w.since < 3 * 3600_000 ? w : null
}
export function waitFor(handle: string | null) { write(WAIT, handle ? { handle, since: Date.now() } : null); told() }
export const isLinkHandle = (s: string) => /^[A-Za-z0-9_-]{22}$/.test(s)
/** Study mode's "Square for your slides". */
export const LIVE_SLIDES = 'plain-bible:live-slides'

