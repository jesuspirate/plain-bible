// Why the app started over. A page that loads again by itself looks the
// same whatever did it: an update switching, the phone ending the web page
// to free memory, a part of the app that couldn't be fetched. So each place
// in the app that reloads says why just before it does, and each start
// writes one line: when, what the page was showing, and the reason given.
// A reload with no reason given was not the app's doing (the phone or the
// App Store shell started the page again). Kept on this device only, a
// few lines, and shown at the foot of Settings.

export type Restart = { t: number; why: string; at?: string; seen?: number; vis?: string; v?: string }
/** What a page leaves behind as it goes: when it was last on screen, what it showed, and since when it was out of sight (0: it wasn't). */
export type Alive = { t: number; at: string; hid: number }

const LOG = 'plain-bible:restarts'
const WHY = 'plain-bible:restart-why'
const ALIVE = 'plain-bible:alive'
const KEEP = 20

const read = <T>(k: string): T | null => { try { return JSON.parse(localStorage.getItem(k) || 'null') as T | null } catch { return null } }
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* no room: no log */ } }

/** What the page is showing, in a few words: the address, and anything open over it. */
function showing(): string {
  try {
    const over = [...document.querySelectorAll('[role="dialog"], dialog[open], .sb-open')].pop() as HTMLElement | undefined
    const what = over ? over.getAttribute('aria-label') || String(over.className).split(' ')[0] || 'a sheet' : ''
    const page = (location.hash.replace(/^#\/?/, '').split('?')[0] || 'read').split('/').slice(0, 4).join('/')
    return what ? `${what} over ${page}` : page
  } catch { return '' }
}

/** Say why the page is about to reload. Call just before reloading. */
export function noteRestart(why: string) {
  write(WHY, { t: Date.now(), why, at: showing(), vis: typeof document !== 'undefined' ? document.visibilityState : '' })
}

/** One line for this start, from what the last page left behind. */
export function entryFor(now: number, nav: string, said: Restart | null, alive: Alive | null): Restart {
  // A reason only counts for the reload it was given for.
  if (said && now - said.t < 60_000) return { t: now, why: said.why, at: said.at, vis: said.vis }
  // A page going away says "hidden" on its way out too: only a page out of
  // sight for a while before that was really away.
  const away = !!alive?.hid && now - alive.hid > 5000
  const last = alive ? { at: alive.at, seen: away ? alive.hid : alive.t, vis: away ? 'hidden' : 'visible' } : {}
  if (nav === 'reload') return { t: now, why: 'reloaded, not by the app', ...last }
  return { t: now, why: nav === 'back_forward' ? 'came back to the page' : 'opened', ...last }
}

let begun = false
/** Called once as the app starts. */
export function logStart() {
  if (begun || typeof localStorage === 'undefined') return
  begun = true
  let nav = 'navigate'
  try { nav = (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type ?? nav } catch { /* as opened */ }
  const now = Date.now()
  const entry = entryFor(now, nav, read<Restart>(WHY), read<Alive>(ALIVE))
  try { localStorage.removeItem(WHY) } catch { /* ignore */ }
  const log = read<Restart[]>(LOG) ?? []
  // The version it came back on: an update that comes back on the same one didn't take.
  try { entry.v = __BUILD__.split(' · ').slice(1).join(' ') || __BUILD__ } catch { /* no version */ }
  log.push(entry)
  write(LOG, log.slice(-KEEP))
  // What the page shows and whether it's on screen, kept current: the next
  // start reads it to tell a page that ended in front of you from one
  // that ended while the phone was in your pocket.
  let hid = document.visibilityState === 'visible' ? 0 : now, seen = now
  const beat = () => {
    if (document.visibilityState === 'visible') { hid = 0; seen = Date.now() } else if (!hid) hid = Date.now()
    write(ALIVE, { t: seen, at: showing(), hid })
  }
  beat()
  document.addEventListener('visibilitychange', beat)
  setInterval(() => { if (document.visibilityState === 'visible') beat() }, 15_000)
}

const two = (n: number) => String(n).padStart(2, '0')
const span = (ms: number) => ms < 90_000 ? Math.round(ms / 1000) + ' s' : ms < 5_400_000 ? Math.round(ms / 60_000) + ' min' : Math.round(ms / 3_600_000) + ' h'

/** The log as lines, newest first. Plain openings are left out unless `all`. */
export function restartLines(log: Restart[] = read<Restart[]>(LOG) ?? [], all = false): string[] {
  return log.filter(e => all || e.why !== 'opened').reverse().map(e => {
    const d = new Date(e.t)
    const when = `${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
    const before = e.seen ? (e.vis === 'visible' ? `, on screen ${span(e.t - e.seen)} before` : `, out of sight for ${span(e.t - e.seen)}`) : e.vis ? `, ${e.vis === 'visible' ? 'on screen' : 'out of sight'}` : ''
    return `${when}  ${e.v ? `[${e.v}] ` : ''}${e.why}${e.at ? ` (${e.at})` : ''}${before}`
  })
}
