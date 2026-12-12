// Ask, the maker's own AI helper (an experiment; see worker/src/ask.ts).
// The sync service says whether it's on for the signed-in account: only the
// maker's account ever hears yes. Everyone else sees nothing, and nothing of
// it loads (src/ask.tsx is fetched only once it's on).
import { useEffect, useState } from 'preact/hooks'
import { api, loadAccount } from './sync'
import { SYNC_URL } from './syncUrl'

const KEY = 'plain-bible:ask'
const EVENT = 'plain-bible:ask-on'

export type AskKind = 'find' | 'explain' | 'word'
export interface AskVerse { book: string; chapter: number; verse: number; to: number; why: string }
export interface AskAnswer { answer: string; verses: AskVerse[] }
export interface AskBody { kind: AskKind; q?: string; ref?: string; text?: string; version?: string; lang?: string }

const stored = () => { try { return localStorage.getItem(KEY) === '1' } catch { return false } }
export const askOn = () => stored() && !!loadAccount() && !!SYNC_URL

function setOn(on: boolean) {
  if (on === stored()) return
  try { on ? localStorage.setItem(KEY, '1') : localStorage.removeItem(KEY) } catch { /* ignore */ }
  window.dispatchEvent(new Event(EVENT))
}

/** Once per signed-in start: is Ask on for this account? */
let checked = ''
export async function checkAsk(token: string) {
  if (!SYNC_URL || checked === token) return
  checked = token
  const r = await api<{ on?: boolean }>('/ask', { token }).catch(() => null)
  if (r) setOn(!!r.on)
}
export const forgetAsk = () => { checked = ''; setOn(false) }

export function useAskOn() {
  const [on, set] = useState(askOn)
  useEffect(() => {
    const f = () => set(askOn())
    window.addEventListener(EVENT, f)
    return () => window.removeEventListener(EVENT, f)
  }, [])
  return on
}

export async function ask(body: AskBody): Promise<AskAnswer> {
  const a = loadAccount()
  if (!a) throw new Error('Sign in first.')
  return api<AskAnswer>('/ask', { method: 'POST', token: a.token, body, timeout: 45_000 })
}
