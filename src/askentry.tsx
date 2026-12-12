// Ask, the maker's own AI helper (an experiment): the small pieces that sit
// in search, the verse bar and Define. They show only when Ask is on for the
// signed-in account; the sheet (ask.tsx) loads on the first tap.
import { useEffect, useState } from 'preact/hooks'
import type { AskBody } from './lib/ask'

/** A drawn spark: the sign for "ask the AI". */
export function SparkIcon({ size = 20 }: { size?: number }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">
    <path d="M12 3c.6 4.4 2.6 6.4 7 7-4.4.6-6.4 2.6-7 7-.6-4.4-2.6-6.4-7-7 4.4-.6 6.4-2.6 7-7z" /><path d="M19 15.5c.25 1.6.9 2.25 2.5 2.5-1.6.25-2.25.9-2.5 2.5-.25-1.6-.9-2.25-2.5-2.5 1.6-.25 2.25-.9 2.5-2.5z" />
  </svg>
}

/** A quiet line atop search results, like Define's: ask the AI about what was typed. */
export function AskLine({ q, onAsk }: { q: string; onAsk: () => void }) {
  return (
    <button type="button" class="define-line ask-line" onClick={onAsk}>
      <SparkIcon />
      <span>Ask: “{q}”</span>
    </button>
  )
}

/** The answer sheet, fetched the first time it opens. */
export function LazyAskSheet(props: { body: Omit<AskBody, 'lang' | 'version'>; title: string; onClose: () => void; onOpen?: (path: string) => void }) {
  const [Sheet, setSheet] = useState<typeof import('./ask').AskSheet>()
  useEffect(() => { import('./ask').then(m => setSheet(() => m.AskSheet)).catch(() => props.onClose()) }, [])
  return Sheet ? <Sheet {...props} /> : null
}
