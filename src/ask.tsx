// Ask, the maker's own AI helper (an experiment): the sheet with the answer.
// Loaded only when Ask is on for the signed-in account (askentry.tsx), so
// nobody else downloads it. Its words are English only on purpose: it's for
// one person while we see whether it's worth keeping (the answers come in the
// app's language).
import { useEffect, useState } from 'preact/hooks'
import { Sheet } from './ui'
import { go, readPath, useApp } from './state'
import { currentLang } from './i18n'
import { formatRef } from './lib/refs'
import { plain } from './lib/text'
import { fromStandard } from './lib/versification'
import { ask, AskAnswer, AskBody, AskVerse } from './lib/ask'
import type { Bible } from './lib/data'
import { SparkIcon } from './askentry'

type State = { at: 'asking' } | { at: 'error'; msg: string } | { at: 'done'; a: AskAnswer }

export function AskSheet({ body, title, onClose, onOpen }: {
  body: Omit<AskBody, 'lang' | 'version'>; title: string; onClose: () => void
  /** Where a verse goes when tapped (search closes itself first). */
  onOpen?: (path: string) => void
}) {
  const { settings, data } = useApp()
  const version = settings.version
  const [state, setState] = useState<State>({ at: 'asking' })
  const [bible, setBible] = useState<Bible>()
  const [retry, setRetry] = useState(0)

  useEffect(() => { data.bible(version).then(setBible).catch(() => {}) }, [version])
  useEffect(() => {
    let live = true
    setState({ at: 'asking' })
    if (navigator.onLine === false) { setState({ at: 'error', msg: 'Ask needs the internet. Your Bible and search still work offline.' }); return }
    ask({ ...body, version, lang: currentLang() })
      .then(a => { if (live) setState({ at: 'done', a }) })
      .catch(e => { if (live) setState({ at: 'error', msg: (e as Error).message || 'Something went wrong.' }) })
    return () => { live = false }
  }, [retry])

  /** The verse in the reader's own Bible and its numbering. */
  const local = (v: AskVerse) => {
    const nums = v.to ? Array.from({ length: v.to - v.verse + 1 }, (_, i) => v.verse + i) : [v.verse]
    const at = fromStandard(bible, { book: v.book, chapter: v.chapter, verses: nums })
    const ch = bible?.books[at.book]?.[at.chapter - 1]
    const words = ch ? at.verses.map(n => ch[n - 1]).filter(Boolean).map(s => plain(s!)).join(' ') : ''
    return { ...at, words }
  }
  const open = (v: ReturnType<typeof local>) => {
    const path = readPath(version, v.book, v.chapter, v.verses[0], [], v.verses[v.verses.length - 1])
    onClose()
    ;(onOpen ?? go)(path)
  }

  return (
    <Sheet title={title} onClose={onClose}>
      <div class="ask">
        {state.at === 'asking' && <p class="ask-wait"><SparkIcon /><span>Asking…</span></p>}
        {state.at === 'error' && <>
          <p>{state.msg}</p>
          <button class="define-big" onClick={() => setRetry(n => n + 1)}>Try again</button>
        </>}
        {state.at === 'done' && <>
          {state.a.answer && <p class="ask-answer">{state.a.answer}</p>}
          {state.a.verses.length > 0 && <ul class="ask-verses">
            {state.a.verses.map(v => {
              const l = local(v)
              return <li><button class="ask-verse" onClick={() => open(l)}>
                <strong>{formatRef({ book: l.book, chapter: l.chapter, verse: l.verses[0], verseEnd: l.verses[l.verses.length - 1] })}</strong>
                {l.words && <span class="ask-words">{l.words}</span>}
                {v.why && <span class="ask-why">{v.why}</span>}
              </button></li>
            })}
          </ul>}
          {!state.a.answer && !state.a.verses.length && <p>No answer for that one.</p>}
        </>}
        <p class="muted small ask-note">AI (Claude Haiku), only for you. It can be wrong: the verses are what count.</p>
      </div>
    </Sheet>
  )
}
