import { useEffect, useState } from 'preact/hooks'
import { cleanWord, define, Definition, DICT_LANGS, DictLang, haveDict, isWord, loadDict, Sense } from './lib/dict'
import { Sheet } from './ui'
import { go } from './state'
import { currentLang, t } from './i18n'
import { useLeave } from './motion'
import { rangeOf, textNodes } from './lib/stroke'

/** The dictionary in the Bible's own language when there is one, else in
 *  the app's language. */
export const dictLangFor = (bibleLang: string | undefined): DictLang =>
  DICT_LANGS.includes(bibleLang as DictLang) ? bibleLang as DictLang : DICT_LANGS.includes(currentLang() as DictLang) ? currentLang() as DictLang : 'en'

/** The word selected in the Bible's text, if just one word is, and the
 *  language of the version it's in when the page says (side by side
 *  versions). This is a finger's way, holding a word; for a double click
 *  with a mouse see useClickedWord. */
export function useSelectedWord(within: () => HTMLElement | null | undefined): { word: string; lang?: string } | undefined {
  const [word, setWord] = useState<{ word: string; lang?: string }>()
  useEffect(() => {
    let timer = 0
    const check = () => {
      const sel = getSelection(), text = String(sel ?? '').trim()
      const root = within(), node = sel?.anchorNode
      const el = node?.parentElement
      const inside = !!root && !!el && root.contains(el) && !!el.closest('.vt')
      const tagged = el?.closest<HTMLElement>('[lang]')
      const w = inside && isWord(text) ? cleanWord(text) : undefined
      setWord(old => w === old?.word ? old : w ? { word: w, lang: tagged && root!.contains(tagged) ? tagged.lang : undefined } : undefined)
    }
    // While a finger drags the selection's handles it changes many times a second.
    const later = () => { clearTimeout(timer); timer = window.setTimeout(check, 150) }
    document.addEventListener('selectionchange', later)
    // Letting words go, one or many: Esc does it, and so does a click
    // anywhere else. A browser drops a selection only on a click over words
    // that can be selected: the margins of the open book, the bars and the
    // space around them can't be, so there Safari (and Chrome) kept the
    // words, with no way out but a click on other words. And Esc never
    // clears a selection by itself.
    const ours = () => {
      const sel = getSelection(), root = within(), node = sel?.anchorNode
      return !!sel && !sel.isCollapsed && !!root && !!node && root.contains(node)
    }
    const typing = () => !!document.activeElement?.closest('input, textarea, [contenteditable]')
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !ours() || typing() || document.querySelector('dialog[open]')) return
      e.stopPropagation(); getSelection()?.removeAllRanges()
    }
    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 0 || !ours()) return
      const el = e.target as Element | null
      if (!el?.closest || el.closest('.define-pill')) return
      // Over words that can be selected (the chosen words too) the browser
      // decides by itself.
      const cs = getComputedStyle(el) as CSSStyleDeclaration & { webkitUserSelect?: string }
      if ((cs.webkitUserSelect || cs.userSelect) !== 'none') return
      getSelection()?.removeAllRanges()
    }
    document.addEventListener('keydown', key, true)
    document.addEventListener('pointerdown', down, true)
    return () => {
      clearTimeout(timer); document.removeEventListener('selectionchange', later)
      document.removeEventListener('keydown', key, true); document.removeEventListener('pointerdown', down, true)
    }
  }, [])
  return word
}

/** The word of a verse under a point on the screen, and where it stands. */
export function wordAt(vt: Element, x: number, y: number): { word: string; range: Range } | undefined {
  const text = textNodes(vt).map(n => n.data).join('')
  for (const m of text.matchAll(/\p{L}[\p{L}\p{M}]*(?:['’ʼ‑-]\p{L}[\p{L}\p{M}]*)*/gu)) {
    const range = rangeOf(vt, m.index, m.index + m[0].length)
    const on = [...range.getClientRects()].some(r => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)
    if (on) return isWord(m[0]) ? { word: cleanWord(m[0]), range } : undefined
  }
  return undefined
}

type Highlights = { set(name: string, h: unknown): void; delete(name: string): void }

/** The word double clicked with a mouse. With a mouse no words can be
 *  selected (lib/mouse.ts), so it's found by where the click was and tinted
 *  here. Esc, a click anywhere else or another chapter (`page`) lets it go. */
export function useClickedWord(page: string) {
  const [word, setWord] = useState<{ word: string; lang?: string }>()
  const tint = (range?: Range) => {
    const all = (CSS as unknown as { highlights?: Highlights }).highlights
    const Make = (window as unknown as { Highlight?: new (r: Range) => unknown }).Highlight
    if (!all || !Make) return
    if (range) all.set('picked-word', new Make(range)); else all.delete('picked-word')
  }
  const drop = () => { tint(); setWord(undefined) }
  /** Whether there was a word under the click. */
  const pick = (e: MouseEvent) => {
    const vt = (e.target as Element | null)?.closest?.('.vt')
    const at = vt && wordAt(vt, e.clientX, e.clientY)
    if (!at) return false
    tint(at.range)
    setWord({ word: at.word, lang: vt.closest<HTMLElement>('.chapter [lang]')?.lang })
    return true
  }
  useEffect(() => drop, [page])
  useEffect(() => {
    if (!word) return
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('dialog[open]') || document.activeElement?.closest('input, textarea, [contenteditable]')) return
      e.stopPropagation(); drop()
    }
    const down = (e: PointerEvent) => { if (!(e.target as Element | null)?.closest?.('.define-pill')) drop() }
    document.addEventListener('keydown', key, true)
    document.addEventListener('pointerdown', down, true)
    return () => { document.removeEventListener('keydown', key, true); document.removeEventListener('pointerdown', down, true) }
  }, [word])
  return { word, pick, drop }
}

/** The big glass button offered over the page while one word is selected. */
export function DefinePill({ word, onDefine }: { word: string; onDefine: () => void }) {
  const leave = useLeave()
  return (
    <button ref={leave} class="define-pill" onClick={onDefine}
      // Keep the word selected while the button is pressed.
      onPointerDown={e => e.preventDefault()} onMouseDown={e => e.preventDefault()}>
      <BookIcon />
      <span>{t('Define “{word}”', { word })}</span>
    </button>
  )
}

export function BookIcon() {
  return <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z" /><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5" /><path d="M9 8h7M9 11.5h5" />
  </svg>
}

type State =
  | { at: 'loading'; first: boolean }
  | { at: 'offline' }
  | { at: 'done'; def?: Definition }

/** The meaning of one word, from the dictionary in `lang`. The dictionary
 *  downloads the first time it's needed and is kept for offline use. */
/** A quiet line atop search results when one word is typed: its meaning, one tap away. */
export function DefineLine({ word, onDefine }: { word: string; onDefine: () => void }) {
  return (
    <button type="button" class="define-line" onClick={onDefine}>
      <BookIcon />
      <span>{t('Define “{word}”', { word: cleanWord(word) })}</span>
    </button>
  )
}

/** `inSearch`: opened from search, where the word's verses already show. */
export function DefineSheet({ word, lang, version, onClose, inSearch }: { word: string; lang: DictLang; version?: string; onClose: () => void; inSearch?: boolean }) {
  const [state, setState] = useState<State>({ at: 'loading', first: false })
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let live = true
    haveDict(lang).then(have => {
      if (!live) return
      setState({ at: 'loading', first: !have })
      return loadDict(lang).then(d => { if (live) setState({ at: 'done', def: define(d, word) }) })
    }).catch(() => { if (live) setState({ at: 'offline' }) })
    return () => { live = false }
  }, [word, lang, retry])

  const search = () => { onClose(); go(`search?q=${encodeURIComponent(word)}${version ? '&v=' + version : ''}`) }

  return (
    <Sheet title={state.at === 'done' && state.def ? state.def.word : word} onClose={onClose}>
      <div class="define" lang={lang}>
        {state.at === 'loading' && <p class="muted">{state.first
          ? t('Getting the dictionary, just this once. After that it works offline.')
          : t('Loading…')}</p>}
        {state.at === 'offline' && <>
          <p>{t('The dictionary downloads the first time you use it. Connect to the internet, then try again.')}</p>
          <button class="define-big" onClick={() => setRetry(n => n + 1)}>{t('Try again')}</button>
        </>}
        {state.at === 'done' && (state.def ? <Meaning def={state.def} /> : <p>{t('No definition found for “{word}”.', { word })}</p>)}
        {state.at !== 'offline' && !inSearch && <button class="define-big" onClick={search}>{t('Find “{word}” in the Bible', { word })}</button>}
        <p class="muted small define-credit">{t('Definitions from Wiktionary (CC BY-SA).')}</p>
      </div>
    </Sheet>
  )
}

/** A form of a word ("begat") leads with its base word ("beget"), as that's
 *  usually what's meant; then the word's own meanings, if it has any. */
function Meaning({ def }: { def: Definition }) {
  return <>
    {def.bases.slice(0, 2).map(b => (
      <section class="define-base">
        <p class="define-how">{b.how || t('A form of “{word}”', { word: b.word })}</p>
        <h3 class="define-word">{b.word}</h3>
        <Senses senses={b.senses} />
      </section>
    ))}
    {def.senses.length > 0 && <section>
      {def.bases.length > 0 && <h3 class="define-word">{def.word}</h3>}
      <Senses senses={def.senses} />
    </section>}
  </>
}

function Senses({ senses }: { senses: Sense[] }) {
  return <>{senses.map(([kind, ...defs]) => <>
    <p class="define-kind">{kind}</p>
    <ol class="define-list">{defs.map(d => <li>{d}</li>)}</ol>
  </>)}</>
}
