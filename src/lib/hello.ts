// Counting how many use the app, without knowing who. Once a day the app
// says "hello" to the sync service, with no account, no id and no cookie,
// only a few yes/no answers (is this the device's first hello, its first
// this week or this month, and is it on a Home Screen), the app's language,
// which Bible it opens in, what kind of device it is (iPhone app, Mac app,
// Android app, Fedi, a browser), the hour and weekday of this first opening,
// whether it is still opening a week, a month or three months after its first
// hello, and how many prayers, chapters, shares and bookmarks happened on it
// since the last hello (see tally.ts), which day those happened on, how pages
// turn and whether a wide screen shows one or two pages, and whether anything was listened to,
// with what kind of voice, in which Bible and language (see heard.ts), and
// which version of the app it runs (when it was built), and which Bibles
// we can't have (NIV, ESV…) were looked for by name in a Bible list (looked.ts). The service adds
// one to a few counters and keeps nothing else, not even the address it
// came from (on the prayer map, below, only its country). That's enough to tell how many devices open the app each
// day, week and month, and how many are new.
//
// The prayer map (src/world.tsx): when this device prayed since the last
// hello, and "Count my prayers on the map" is ticked, the hello also says
// "pw=1", at most once in any 7 days. The service then adds one to that
// day's count for the country the request comes from (Cloudflare's guess
// from the address, which isn't kept). Summed over 7 days, that counts each
// praying device once per country.
import { savedLang } from '../i18n'
import { fromMicrosoftStore, fromPlayStore, inMacApp, inStoreApp, installed, isAndroid, isIPhone } from './install'
import { inFedi } from './nostr'
import { tallies, untally, type Tally } from './tally'
import { HEARD_KINDS, heardSince, unheard, type Heard } from './heard'
import { lookedSince, unlooked } from './looked'
import { UPRIGHT, WIDE } from './spread'

const KEY = 'plain-bible:hello'
import { SANDBOX, SYNC_URL as SERVICE } from './syncUrl'
// Not from the sandbox: trying a pull request isn't a real day of use.
const SYNC_URL = SANDBOX ? '' : SERVICE

/** The ISO week a day falls in, like "2026-W45" (weeks start on Monday). */
export function isoWeek(d: Date) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7))
  const y = t.getUTCFullYear()
  const week = Math.ceil(((t.getTime() - Date.UTC(y, 0, 1)) / 86_400_000 + 1) / 7)
  return `${y}-W${String(week).padStart(2, '0')}`
}

export interface Seen { day: string; week: string; month: string }
/** What this device keeps: the last hello, the day of its first hello under
 *  this count (devices from before it start the day they get it), and which
 *  "still opening after N days" it already told. */
export interface Kept extends Seen { first?: string; kept?: number[]; heardWeek?: string; heardMonth?: string; mapDay?: string; didWeek?: [string, string[]]; didMonth?: [string, string[]] }
export const periods = (d: Date): Seen => {
  const day = d.toISOString().slice(0, 10)
  return { day, week: isoWeek(d), month: day.slice(0, 7) }
}
export const KEEPS = [7, 30, 90]

/** The kind of device, in a word. */
export function platform(): string {
  if (inMacApp()) return 'mac'
  if (inStoreApp()) return 'ios'
  if (fromPlayStore()) return 'android'
  if (fromMicrosoftStore()) return 'windows'
  if (inFedi()) return 'fedi'
  return isIPhone() || isAndroid() ? 'phone' : 'computer'
}

export interface Extra { app?: string; version?: string; platform?: string; hour?: number; weekday?: number; tally?: Tally; heard?: Heard; map?: boolean; turn?: string; pages?: 1 | 2; choices?: string[]; looked?: string[] }

/** What to tell the service today, or nothing if this device already said
 *  hello today. Also what to keep once it has been told. */
export function helloQuery(last: Kept | null, now: Seen, home: boolean, lang = 'en', extra: Extra = {}): { q: string; keep: Kept } | null {
  if (last?.day === now.day) return null
  const q = new URLSearchParams()
  if (!last) q.set('new', '1')
  if (last?.week !== now.week) q.set('week', '1')
  if (last?.month !== now.month) q.set('month', '1')
  if (home) q.set('home', '1')
  q.set('lang', lang)
  const first = last?.first ?? now.day
  if (!last?.first) q.set('start', '1')
  const age = Math.round((Date.parse(now.day) - Date.parse(first)) / 86_400_000)
  const kept = [...(last?.kept ?? [])]
  const due = KEEPS.filter(n => age >= n && !kept.includes(n))
  if (due.length) { q.set('kept', due.join(',')); kept.push(...due) }
  if (extra.version) q.set('bible', extra.version)
  // Bibles we don't have that were looked for by name (looked.ts).
  if (extra.looked?.length) q.set('lk', extra.looked.join(','))
  if (extra.app) q.set('av', extra.app)
  if (extra.platform) q.set('on', extra.platform)
  if (extra.hour !== undefined) q.set('h', String(extra.hour))
  if (extra.weekday !== undefined) q.set('wd', String(extra.weekday))
  // How pages turn (Stack, Side by side, None), and on a screen wide enough
  // for the open book, whether it shows two pages or one. The open book
  // turns its own pages, so the chapter turn is told only for one page.
  if (extra.turn && extra.pages !== 2) q.set('tn', extra.turn)
  if (extra.pages) q.set('pg', String(extra.pages))
  // Choices kept on purpose, picked on this device (see CHOICES): only
  // their short names, so it can be seen how many people want each.
  const ch = (extra.choices ?? []).filter(c => (CHOICES as readonly string[]).includes(c))
  if (ch.length) q.set('op', ch.join(','))
  // What happened since the last hello happened on the day of that hello
  // (it's said when the app first opens each day), so it's told with that
  // day ("td"), and counted for that day, not today.
  const done = Object.entries(extra.tally ?? {}).filter(([, n]) => n > 0)
  const did = last && (done.length || extra.heard?.m?.length) ? periods(new Date(`${last.day}T12:00:00Z`)) : now
  if (did !== now) q.set('td', did.day)
  for (const [k, n] of done) q.set(k, String(n))
  // Which of those this device did for the first time that week and that
  // month, so devices can be counted, not only days.
  const firsts = (was: [string, string[]] | undefined, period: string): [string[], [string, string[]] | undefined] => {
    if (!done.length) return [[], was]
    const before = was?.[0] === period ? was[1] : []
    const fresh = done.map(([k]) => k).filter(k => !before.includes(k))
    return [fresh, [period, [...before, ...fresh]]]
  }
  const [dw, didWeek] = firsts(last?.didWeek, did.week), [dm, didMonth] = firsts(last?.didMonth, did.month)
  if (dw.length) q.set('dw', dw.join(','))
  if (dm.length) q.set('dm', dm.join(','))
  // Listened since the last hello: what, and whether it's the first time
  // this week and this month, so listeners can be counted, not only days.
  let { heardWeek, heardMonth } = last ?? {}
  if (extra.heard?.m?.length) {
    for (const k of HEARD_KINDS) if (extra.heard[k]?.length) q.set(`a${k}`, extra.heard[k]!.join(','))
    if (heardWeek !== did.week) { q.set('aw', '1'); heardWeek = did.week }
    if (heardMonth !== did.month) { q.set('amo', '1'); heardMonth = did.month }
  }
  // Prayed, and counting on the prayer map: once in any 7 days.
  let mapDay = last?.mapDay
  if (extra.map && (extra.tally?.pr ?? 0) > 0 && (!mapDay || Date.parse(now.day) - Date.parse(mapDay) >= 7 * 86_400_000)) { q.set('pw', '1'); mapDay = now.day }
  return { q: q.toString(), keep: { ...now, first, ...(kept.length ? { kept } : {}), ...(heardWeek ? { heardWeek } : {}), ...(heardMonth ? { heardMonth } : {}), ...(mapDay ? { mapDay } : {}), ...(didWeek ? { didWeek } : {}), ...(didMonth ? { didMonth } : {}) } }
}

/** The choices kept on purpose (a look, a button, a way of reading) that
 *  aren't the default: which of them this device has picked. */
export const CHOICES = ['vp', 'ap', 'db', 'dh', 'ff', 'hc', 'os', 'ou', 'ps', 'xs', 'xt', 'xa', 'tm', 'hb', 'hs', 'su'] as const
export function pickedChoices(s: Record<string, unknown>, teaching = false, bookAway = false): string[] {
  const on: [string, boolean][] = [
    ['vp', s.versionPill === true], ['ap', s.alongPill === true],
    ['db', s.discs === 'brown'], ['dh', s.discs === 'honey'],
    ['ff', s.fadeBars === false], ['hc', s.hideClock === true],
    ['os', s.overHl === 'soft'], ['ou', s.overHl === 'underline'],
    ['ps', s.penSlow === true],
    ['xs', s.extraButton === 'saved'], ['xt', s.extraButton === 'study'], ['xa', s.extraButton === 'along'],
    ['tm', teaching], ['hb', bookAway], ['hs', s.hideBars === true], ['su', s.spreadUpright === true],
  ]
  return on.filter(([, x]) => x).map(([c]) => c)
}
const deviceFlag = (key: string, test: (v: string) => boolean) => { try { const v = localStorage.getItem(key); return v !== null && test(v) } catch { return false } }
const choicesHere = () => pickedChoices(saved(),
  deviceFlag('plain-bible:recording', v => { try { return !!JSON.parse(v)?.on } catch { return false } }),
  deviceFlag('plain-bible:book-away', v => v === '1'))

const saved = () => { try { return JSON.parse(localStorage.getItem('plain-bible:settings') || '{}') } catch { return {} } }
const savedVersion = () => { const v = saved().version; return typeof v === 'string' ? v : undefined }
/** "Count my prayers on the map": on unless unticked. */
const mapOn = () => saved().worldMap !== false
const savedTurn = () => { const v = saved().turn; return v === 'slide' || v === 'off' ? v : 'stack' }
/** On a screen the open book can use: two pages, or one if asked for. */
const savedPages = (): 1 | 2 | undefined => {
  const s = saved()
  if (typeof matchMedia === 'undefined' || !matchMedia(s.spreadUpright ? `${WIDE}, ${UPRIGHT}` : WIDE).matches) return undefined
  return s.spread === 'single' ? 1 : 2
}

/** Say hello, at most once a day, and only once the app has settled, so it
 *  never slows the start. Offline, it waits for another day it's online. */
export function hello(tries = 0) {
  if (!SYNC_URL || typeof navigator === 'undefined' || !navigator.onLine) return
  let last: Kept | null = null
  try { last = JSON.parse(localStorage.getItem(KEY) || 'null') } catch { return }
  const at = new Date(), now = periods(at), tally = tallies(), heard = heardSince(), looked = lookedSince()
  const said = helloQuery(last, now, installed(), savedLang(), { app: __APP_VERSION__, version: savedVersion(), platform: platform(), hour: at.getHours(), weekday: at.getDay(), tally, heard, map: mapOn(), turn: savedTurn(), pages: savedPages(), choices: choicesHere(), looked })
  if (said === null) return
  fetch(`${SYNC_URL}/hello?${said.q}`, { cache: 'no-store', credentials: 'omit', keepalive: true })
    .then(res => {
      // Many devices behind one connection at once (a church's Wi-Fi): wait a
      // few minutes, each its own while, and say it again.
      if (res.status === 429 && tries < 3) setTimeout(() => hello(tries + 1), 60_000 + Math.random() * 180_000)
      if (!res.ok) return
      try { localStorage.setItem(KEY, JSON.stringify(said.keep)) } catch { /* private mode */ }
      untally(tally)
      unheard(heard)
      unlooked(looked)
    })
    .catch(() => {})
}
