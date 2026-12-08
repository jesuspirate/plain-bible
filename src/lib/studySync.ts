// Study pages sync between your devices, sealed with the account's prayer
// key before they leave this one: the server holds only bytes it can't read,
// each page's id, and when it last changed. It runs only on a device that
// already holds the key (prayer sync, circles, or a passkey sign-in brought
// it); elsewhere pages simply stay on the device. Loaded with study mode.
import { meta } from './prayers'
import { open, prayerKey, seal } from './prayerCrypto'
import { api, loadAccount, SYNC_URL } from './sync'
import { bothChanged, fromSealed, StudyPage, studyPages, toSealed } from './study'

const enc = new TextEncoder(), dec = new TextDecoder()

interface Remote { id: string; t: number; gone: boolean }

/** The account's key, if this device holds it. */
async function accountKey(token: string) {
  const remote = await api<{ keyId: string | null }>('/prayers', { token })
  if (!remote.keyId) return
  for (const name of ['key', 'acct']) {
    const raw = await meta.get<Uint8Array>(name).catch(() => undefined)
    if (raw) { const pk = await prayerKey(raw); if (pk.id === remote.keyId) return pk }
  }
}

const aad = (id: string) => `study/${id}`

let running: Promise<boolean> | null = null
/** Send what changed here, fetch what changed elsewhere. True if pages here
 *  changed. Never throws: a page that can't sync now syncs next time. */
export function syncStudy(): Promise<boolean> {
  return running ??= run().catch(() => false).finally(() => { running = null })
}

async function run(): Promise<boolean> {
  const acct = loadAccount()
  if (!SYNC_URL || !acct || navigator.onLine === false) return false
  const token = acct.token
  const pk = await accountKey(token)
  if (!pk) return false
  const auth = { Authorization: `Bearer ${token}` }

  const fetchPage = async (id: string): Promise<StudyPage | undefined> => {
    const res = await fetch(`${SYNC_URL}/study/${id}`, { headers: auth })
    if (!res.ok) return
    const plain = await open(pk.key, new Uint8Array(await res.arrayBuffer()), aad(id)).catch(() => undefined)
    if (!plain) return
    try { return fromSealed(id, JSON.parse(dec.decode(plain))) } catch { return }
  }
  /** Sends a page (or its deletion). The account's time when it holds a
   *  newer one, so that one is fetched and the two put together. */
  const send = async (p: StudyPage): Promise<'ok' | number> => {
    const at = `${SYNC_URL}/study/${p.id}?t=${p.t}`
    const res = p.gone
      ? await fetch(at, { method: 'DELETE', headers: auth })
      : await fetch(at, { method: 'PUT', headers: { ...auth, 'Content-Type': 'application/octet-stream' },
        body: await seal(pk.key, enc.encode(JSON.stringify(toSealed(p))), aad(p.id)) as BodyInit })
    if (res.status === 409) return Number((await res.json().catch(() => ({})))?.t) || p.t + 1
    if (!res.ok) throw new Error(String(res.status))
    return 'ok'
  }

  const remote = new Map((await api<{ pages: Remote[] }>('/study', { token })).pages.map(r => [r.id, r]))
  let changed = false

  for (const here of await studyPages.all()) {
    const r = remote.get(here.id)
    remote.delete(here.id)
    const dirty = here.t !== here.st
    // Changed elsewhere since this device last synced it.
    const elsewhere = r && r.t !== here.st
    if (!dirty && !elsewhere) {
      if (here.gone) await studyPages.forget(here.id)
      continue
    }
    if (!dirty && r) {
      if (r.gone) { await studyPages.forget(here.id); changed = true; continue }
      const theirs = await fetchPage(here.id)
      if (theirs) { await studyPages.put({ ...theirs, st: r.t }, true); changed = true }
      continue
    }
    // Changed here, and maybe elsewhere too.
    let page = here
    if (elsewhere && r && !r.gone && !here.gone) {
      const theirs = await fetchPage(here.id)
      if (theirs) { page = bothChanged(here, theirs); changed = true }
    }
    let sent = await send(page)
    if (sent !== 'ok' && !page.gone) {
      // Someone saved it again meanwhile: keep both, send once more.
      const theirs = await fetchPage(page.id)
      if (theirs) { page = bothChanged(page, { ...theirs, t: Math.max(theirs.t, sent) }); changed = true }
      // Deleted elsewhere while words were still waiting here to be sent:
      // the writing wins, as it does the other way round.
      else if (r?.gone) { page = { ...page, t: Math.max(Date.now(), sent + 1) }; await studyPages.put(page, true) }
      sent = await send(page)
    }
    if (sent !== 'ok') {
      // Deleted here, but written on elsewhere after that: the writing wins.
      const theirs = page.gone ? await fetchPage(page.id) : undefined
      if (theirs) { await studyPages.put({ ...theirs, st: sent as number }, true); changed = true }
      continue
    }
    // Typed on while it was being sent: send the rest next time.
    const now = await studyPages.get(page.id)
    if (page.gone) { if (now?.gone) await studyPages.forget(page.id) }
    else if (!now || now.t === here.t || now.t === page.t) await studyPages.put({ ...page, st: page.t }, page === here)
    // Typed on while it was being sent: the account has what was sent, and
    // the next sync puts that together with what was typed since.
  }

  // Pages written on other devices.
  for (const r of remote.values()) {
    if (r.gone) continue
    const theirs = await fetchPage(r.id)
    if (theirs && !(await studyPages.get(r.id))) { await studyPages.put({ ...theirs, st: r.t }, true); changed = true }
  }
  if (changed) dispatchEvent(new Event('plain-bible:study-pages'))
  return changed
}
