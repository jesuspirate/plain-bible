// The only names the daily hello is counted under (helloRoute in index.ts).
// Anyone can call /hello, so a name that isn't one of the app's own is left
// out: otherwise made-up ones could fill the counters without end.
import bibles from './bibles.json'
import { APP_VERSION } from './versions'

// Every Bible the app has, with its language. The deploy script adds any new
// one from the catalog the app is built with (scripts/deploy_sync.sh), and
// never takes one out: a device can still open in a Bible that was dropped.
const BIBLES: Record<string, string> = bibles
const BIBLE_LANGS = new Set(Object.values(BIBLES))
export const isBible = (id: string | null | undefined): id is string => !!id && Object.hasOwn(BIBLES, id)
export const isBibleLang = (l: string) => BIBLE_LANGS.has(l)

// The app's own languages (src/i18n.ts LANGS; src/lib/helloAgain.test.ts keeps them the same).
export const APP_LANGS = (
  'en fr es ar as bn ceb chr ckb cs da de ee el eo fa fi gu ' +
  'gv ha haw he hi hr ht hu hy id ig ilo it ja ki kn ko lg ' +
  'ln luo lv mg ml mr my nb nd ne nl nn nso ny om or pa pl ' +
  'pon pt ru sl sn sq sr sv sw ta te tl to tw ug uk vi yo ' +
  'zh-hans zh-hant'
).split(' ')
export const isAppLang = (l: string | null | undefined): l is string => !!l && APP_LANGS.includes(l)

/** A version the app could have: a real time, and not one still to come (ten
 *  minutes' grace for clocks), which would pass for the newest. */
export function isAppVersion(v: string | null | undefined, now: number): v is string {
  if (!v || !APP_VERSION.test(v)) return false
  const at = Date.parse(`${v.slice(0, 16)}:00Z`)
  return at <= now + 600_000
}
// There's no list of every version ever built, so a day counts at most this
// many different ones. Real days have far fewer.
export const VERSIONS_A_DAY = 60
