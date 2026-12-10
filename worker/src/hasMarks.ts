// Used by the email sign-in (see strayEmailAccount in index.ts).
/** Whether a saved document holds any highlight, bookmark or note. Unreadable
 *  counts as yes: when in doubt, the address stays where it is. */
export function hasMarks(body: string | undefined) {
  if (!body) return false
  try {
    const marks = (JSON.parse(body) as { marks?: Record<string, { c?: string; b?: number; n?: string; ns?: Record<string, unknown> }> }).marks
    return Object.values(marks ?? {}).some(m => !!(m && (m.c || m.b || m.n || (m.ns && Object.keys(m.ns).length))))
  } catch { return true }
}
