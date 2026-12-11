// What signing out (or another account signing in) clears from this device.
// Everything tied to the account goes: the sign-in, the account and prayer
// keys, circles and their keys, a request to be let in, push. Otherwise the
// next account signed in here would quietly pick them up: open the old
// account's circles, offer its key, take its highlights into its own sync.
// Loaded only when needed.
import { meta, prayers } from './prayers'

const P = 'plain-bible:'
/** Tied to the account: the sign-in itself, its keys and its circles. */
const ACCOUNT = ['account', 'owner', 'prayer-sync', 'prayer-sync-off', 'no-passkey', 'signed-in-by-email', 'email-pending', 'nostr', 'devicecode', 'key-saved', 'streak-sent', 'push-circles', 'push-checked', 'place-from', 'place-seen', 'lead-news'].map(k => P + k)
const accountBound = (k: string) => ACCOUNT.includes(k) || k.startsWith(P + 'circle') || k.startsWith(P + 'share-circle')
/** Yours, and synced with the account: highlights, notes and bookmarks,
 *  reading days, when each setting changed (the settings themselves stay,
 *  like the theme, but no longer win over the next account's), and where
 *  you've been and what you searched, the chapters you've read. (Where
 *  you are reading stays: the page doesn't jump.) */
const PERSONAL = ['marks', 'days', 'read-chapters', 'reading', 'settings-t', 'history', 'recent', 'search-trail', 'study-history'].map(k => P + k)
const META_BOUND = (k: string) => ['key', 'acct', 'approve', 'deleted', 'circle-keys', 'circles'].includes(k) || k.startsWith('circle:') || k.startsWith('circle-audio:')

/** `personal`: also what syncs (see PERSONAL), safe in the account.
 *  `prayers`: also the prayers here, only when they're all in the account. */
export async function forgetAccount({ personal = false, prayers: dropPrayers = false } = {}) {
  try {
    for (const k of Object.keys(localStorage)) {
      if (accountBound(k) || (personal && PERSONAL.includes(k))) localStorage.removeItem(k)
    }
  } catch { /* ignore */ }
  if (typeof indexedDB !== 'undefined') {
    for (const k of await meta.keys().catch(() => [])) if (typeof k === 'string' && META_BOUND(k)) await meta.set(k, undefined)
    if (dropPrayers) for (const p of await prayers.list().catch(() => [])) await prayers.delete(p.id)
    // Study pages already safe in the account go too, as notes do. A page
    // with writing the account doesn't have yet stays: nothing written is lost.
    if (personal) await forgetSyncedStudy()
  }
  // The circles' names, kept for notifications.
  if (typeof caches !== 'undefined') await caches.delete('quiet-bible-push').catch(() => {})
  // And the iPhone app's copy of them, which its widget shows.
  ;(await import('./nativeNotify')).tellNative({ op: 'forget' })
}


async function forgetSyncedStudy() {
  try {
    const { studyPages } = await import('./study')
    for (const p of await studyPages.all()) if (p.st !== undefined && p.t === p.st) await studyPages.forget(p.id)
  } catch { /* ignore */ }
}
