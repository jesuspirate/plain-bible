// The gentle prayer reminder, in the App Store iPhone app only (the phone
// sets it: ios/QuietBible/Notify.swift, PrayerNudge). Off unless turned on,
// on this device. Once, two days after the last prayer, at that prayer's
// hour, and not again until the next prayer. The phone is told only when
// the last prayer was; nothing is sent to any server.
import { t } from '../i18n'
import { canShareInCircles } from '../state'
import { askNative } from './nativeNotify'
import { loadDays, PRAY } from './streaks'

const KEY = 'plain-bible:nudge'

/** The iPhone app, new enough to set it. */
export const canNudge = () => !!(globalThis as { __qbNudge?: number }).__qbNudge
export const nudgeOn = () => { try { return localStorage.getItem(KEY) === '1' } catch { return false } }

/** When the last prayer was: the newest kept here, or a later day prayed on
 *  another device (synced days have no hour: the hour of the one here, or 7 PM). */
export async function lastPrayer(): Promise<number> {
  const { prayers } = await import('./prayers')
  const here = (await prayers.list().catch(() => []))[0]?.at ?? 0
  const days = loadDays()
  const day = Object.keys(days).filter(d => days[d] & PRAY).sort().pop()
  if (!day) return here
  const [y, m, d] = day.split('-').map(Number)
  const h = here ? new Date(here) : undefined
  const there = new Date(y, m - 1, d, h?.getHours() ?? 19, h?.getMinutes() ?? 0).getTime()
  return Math.max(here, there)
}

/** Tell the phone (at start, after each prayer, and when turned on or off).
 *  'denied': notifications are off for the app in the iPhone's Settings. */
export async function tellNudge(on = nudgeOn(), ask = false): Promise<'on' | 'off' | 'denied' | undefined> {
  if (!canNudge()) return undefined
  const r = await askNative<'on' | 'off' | 'denied'>({
    op: 'nudge', on, ask, last: on ? await lastPrayer() : 0,
    title: t('A quiet moment to pray?'), text: t('Whenever you’re ready, He’s listening.'),
    ...(canShareInCircles() ? { carry: t('Pray for me') } : {}),
  })
  try { localStorage.setItem(KEY, on && r === 'on' ? '1' : '0') } catch { /* ignore */ }
  return r
}
