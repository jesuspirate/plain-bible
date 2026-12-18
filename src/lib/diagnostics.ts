// The troubleshooting readout at the foot of Settings (what the updater did,
// each time the app started over and why) is hidden from everyone. Tapping
// the version line seven times in a row shows it on this device, and seven
// more taps hide it again, so anyone can be talked through it ("open
// Settings, scroll to the very bottom, tap the version seven times") without
// it being in the way of everyone else. Kept on this device only: it is not
// a setting, so it never syncs to the account's other devices.

const KEY = 'plain-bible:diagnostics'
/** Taps it takes, in a row. */
export const TAPS = 7
/** Longest pause between two taps that still counts as "in a row". */
export const GAP = 1500

export function diagnosticsOn(): boolean {
  try { return localStorage.getItem(KEY) === '1' } catch { return false }
}

export function setDiagnostics(on: boolean) {
  try { on ? localStorage.setItem(KEY, '1') : localStorage.removeItem(KEY) } catch { /* no storage: stays hidden */ }
}

/** Counts taps in a row; true on the tap that completes a run of `TAPS`. */
export function tapCounter(taps = TAPS, gap = GAP) {
  let n = 0, last = -Infinity
  return (now: number): boolean => {
    n = now - last <= gap ? n + 1 : 1
    last = now
    if (n < taps) return false
    n = 0
    return true
  }
}
