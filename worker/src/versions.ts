// Which version of the app devices open (the daily hello's "av"), for the
// stats page: so devices the update hasn't reached yet show.

// The app's version, as src/lib/hello.ts says it: 2026-12-02T18:04-abc1234.
// Sorted as text, newer is later.
export const APP_VERSION = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(-[0-9a-f]{7})?$/
/** "Dec 2, 18:04 · abc1234" for a version. */
export const versionName = (v: string) => {
  const at = new Date(`${v.slice(0, 16)}:00Z`), sha = v.slice(17)
  const when = at.toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' }) + ', ' + v.slice(11, 16)
  return sha ? `${when} · ${sha}` : when
}
/** Devices by the version of the app they opened, newest first: each of the
 *  newest few by name, the rest together as "Older". The newest is the
 *  latest version any device has said hello with. */
export function byVersion(counts: Map<string, number>, keep = 4): { newest?: string; rows: { label: string; n: number; newest?: boolean }[]; total: number } {
  const ids = [...counts.keys()].filter(v => (counts.get(v) ?? 0) > 0).sort().reverse()
  const total = ids.reduce((a, v) => a + counts.get(v)!, 0)
  const rows = ids.slice(0, keep).map((v, i) => ({ label: versionName(v) + (i ? '' : ' (newest)'), n: counts.get(v)!, ...(i ? {} : { newest: true }) }))
  const older = ids.slice(keep).reduce((a, v) => a + counts.get(v)!, 0)
  if (older) rows.push({ label: 'Older', n: older })
  return { newest: ids[0], rows, total }
}
