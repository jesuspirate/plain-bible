import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { BOOKS, SCOPES, bookAbbr, bookName } from './lib/books'
import { parseQuery, queryStrongs, SearchOptions } from './lib/query'
import { tally } from './lib/tally'
import { formatRef, parseRef } from './lib/refs'
import { plain } from './lib/text'
import { copyText } from './lib/native'
import { go, readPath, Route, useApp } from './state'
import { LexiconSheet, VerseText, VersionPicker } from './ui'
import type { PageResponse, PageVerse, SearchResponse } from './search.worker'
import { call, searchText } from './searchClient'
import { rememberSearch } from './lib/recentSearch'
import { locale, t, tn } from './i18n'

const PAGE = 40

const SCOPE_KEYS = ['ot', 'nt', 'law', 'history', 'wisdom', 'prophets', 'gospels', 'acts', 'pauline', 'general', 'deutero', 'ethiopic']

/** With `onGo`, search runs inside Settings: the query lives there instead
 *  of in the address, and only opening a verse leaves. */
export function Search({ route, onGo }: { route: Route; onGo?: (path: string, replace?: boolean) => void }) {
  const { settings, update, byId, data } = useApp()
  const q = route.params.get('q') ?? ''
  const versions = (route.params.get('v')?.split(',') ?? settings.searchVersions).filter(id => byId.has(id))
  const scope = route.params.get('s') ?? ''
  const bookFilter = route.params.get('b') ?? ''
  const opts = settings.searchOptions
  const langs = versions.map(id => byId.get(id)?.lang ?? '')

  const [input, setInput] = useState(q)
  const [result, setResult] = useState<SearchResponse>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [shown, setShown] = useState<PageVerse[]>([])
  const [limit, setLimit] = useState(PAGE)
  const [picker, setPicker] = useState(false)
  const [copied, setCopied] = useState(false)
  const [lex, setLex] = useState<string>()
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => setInput(q), [q])
  useEffect(() => { if (!q) inputRef.current?.focus() }, [])

  const scopeBooks = (): string[] | undefined => {
    if (scope === 'acts') return ['Acts']
    if (scope.startsWith('range:')) {
      const [a, b] = scope.slice(6).split('-')
      const i = BOOKS.findIndex(x => x.id === a), j = BOOKS.findIndex(x => x.id === b)
      if (i >= 0 && j >= 0) {
        const [from, to] = i <= j ? [i, j] : [j, i]
        return BOOKS.slice(from, to + 1).map(x => x.id)
      }
    }
    return SCOPES[scope]?.books
  }

  const setParams = (patch: Record<string, string | undefined>, replace = false) => {
    const p = new URLSearchParams({ q, v: versions.join(','), s: scope, b: bookFilter })
    for (const [k, v] of Object.entries(patch)) v ? p.set(k, v) : p.delete(k)
    for (const k of [...p.keys()]) if (!p.get(k)) p.delete(k)
    const to = onGo ?? go
    to('search?' + p.toString(), replace)
  }

  // A version that keeps its Strong's numbers in a file of their own is read
  // with them when they are shown, or when the search asks for a number.
  const tagged = settings.strongs || queryStrongs(parseQuery(q).node).length
    ? versions.filter(v => byId.get(v)?.strongsFile) : []

  // Run the search when the query, versions, scope, or options change.
  // A search is counted once (see lib/tally.ts), not again for each option.
  const counted = useRef('')
  useEffect(() => {
    setResult(undefined); setShown([]); setLimit(PAGE); setError('')
    if (!q.trim() || !versions.length) return
    document.title = `${q} · ${t('Search')} · My Quiet Bible`
    if (versions.join() !== settings.searchVersions.join()) update({ searchVersions: versions })
    if (counted.current !== q.trim()) { counted.current = q.trim(); tally('se') }
    let books = scopeBooks()
    if (bookFilter) books = [bookFilter]
    setBusy(t('Searching…'))
    let stale = false
    call<SearchResponse>({ type: 'search', base: data.url(''), query: q, versions, langs, options: opts, books, strongs: tagged }, m => !stale && setBusy(searchText(m)))
      .then(r => { if (!stale) { setResult(r); setBusy(''); if (r.hits.length) rememberSearch(q) } })
      .catch(e => { if (!stale) { setError(searchText(e.message)); setBusy('') } })
    return () => { stale = true }
  }, [q, versions.join(), scope, bookFilter, JSON.stringify(opts), tagged.join()])

  const total = result ? result.hits.length / 4 : 0

  // Load verse texts for the visible page.
  useEffect(() => {
    if (!result || !total) return
    const from = shown.length, to = Math.min(limit, total)
    if (from >= to) return
    const refs: [string, number, number, number][] = []
    for (let i = from; i < to; i++) refs.push([BOOKS[result.hits[i * 4]].id, result.hits[i * 4 + 1], result.hits[i * 4 + 2], result.hits[i * 4 + 3]])
    let stale = false
    call<PageResponse>({ type: 'page', base: data.url(''), query: q, versions, langs, options: opts, refs, strongs: tagged })
      .then(r => { if (!stale) setShown(s => [...s, ...r.verses]) })
      .catch(e => { if (!stale) { setError(searchText(e.message)); setLimit(from) } })
    return () => { stale = true }
  }, [result, limit])

  const ref = useMemo(() => parseRef(q), [q])
  const parsed = useMemo(() => parseQuery(q), [q])
  const mark = queryStrongs(parsed.node)
  const maxCount = result ? Math.max(1, ...Object.values(result.perBook)) : 1

  const submit = (e: Event) => {
    e.preventDefault()
    const r = /\d/.test(input) ? parseRef(input) : undefined
    if (r) return go(readPath(versions[0] ?? settings.version, r.book, r.chapter, r.verse, [], r.verseEnd))
    setParams({ q: input.trim(), b: undefined })
  }

  const copyAll = async () => {
    const lines = shown.map(v => `${formatRef(v)} ${v.texts.map(x => `(${x.version}) ${plain(x.text)}`).join(' ')}`)
    try {
      await copyText(lines.join('\n'))
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch { /* ignore */ }
  }

  return (
    <div class="search">
      <form class="searchbar" onSubmit={submit}>
        <input ref={inputRef} type="search" enterKeyHint="search" value={input} placeholder={t('Words, “a phrase”, John 3:16, H430…')}
          aria-label={t('Search')} onInput={e => setInput((e.target as HTMLInputElement).value)} />
        <button class="primary" type="submit">{t('Search')}</button>
      </form>

      <div class="filters">
        <button class="pick" onClick={() => setPicker(true)} title={t('Versions to search')}>{t('In: {versions}', { versions: versions.join(', ') || t('choose versions') })} ▾</button>
        <select value={scope.startsWith('range:') ? 'range' : scope} aria-label={t('Books to search')}
          onChange={e => {
            const v = (e.target as HTMLSelectElement).value
            setParams({ s: v === 'range' ? 'range:Gen-Rev' : v, b: undefined })
          }}>
          <option value="">{t('Whole Bible')}</option>
          {SCOPE_KEYS.map(k => <option value={k}>{k === 'acts' ? bookName('Acts') : t(SCOPES[k].label)}</option>)}
          <option value="range">{t('Book range…')}</option>
        </select>
        {scope.startsWith('range:') && <RangePicker value={scope.slice(6)} onChange={r => setParams({ s: 'range:' + r, b: undefined })} />}
      </div>

      {ref && (
        <button class="goto" onClick={() => go(readPath(versions[0] ?? settings.version, ref.book, ref.chapter, ref.verse, [], ref.verseEnd))}>
          {t('Go to {ref}', { ref: formatRef(ref) })} →
        </button>
      )}

      {parsed.errors.length > 0 && q && <p class="warn">{parsed.errors.map(searchText).join('. ')}</p>}
      {error && <p class="error" role="alert">{error}</p>}
      {busy && <p class="muted">{busy}</p>}

      {result && !(ref && total === 0) && (
        <>
          <div class="summary">
            <strong>{total.toLocaleString(locale())}</strong> {tn(total, 'verse', 'verses')}
            {versions.length > 1 && <span class="muted"> ({versions.map((v, i) => `${v}: ${result.perVersion[i].toLocaleString(locale())}`).join(' · ')})</span>}
            <span class="muted small"> · {result.ms} ms</span>
            {result.loose && total > 0 && <span class="muted small"> · {q.trim().split(/\s+/).length > 1 ? t('best matches first, close wording included') : t('all forms of the word')}</span>}
            {bookFilter && <button class="chip" onClick={() => setParams({ b: undefined })}>{bookName(bookFilter)} ✕</button>}
            {total > 0 && <button class="link small" onClick={copyAll} title={t('Copy the results shown below')}>{copied ? t('Copied') : t('Copy shown')}</button>}
          </div>

          {total > 0 && !bookFilter && Object.keys(result.perBook).length > 1 && (
            <div class="dist" role="group" aria-label={t('Results by book')}>
              {BOOKS.filter(b => result.perBook[b.id]).map(b => (
                <button class="bar" title={`${bookName(b.id)}: ${result.perBook[b.id]}`} onClick={() => setParams({ b: b.id })}>
                  <span class="bar-label">{bookAbbr(b.id)}</span>
                  <span class="bar-fill" style={{ width: `${(result.perBook[b.id] / maxCount) * 100}%` }} />
                  <span class="bar-n">{result.perBook[b.id]}</span>
                </button>
              ))}
            </div>
          )}

          <ol class="results">
            {shown.map(v => {
              const target = v.texts.find(x => x.matched)?.version ?? versions[0]
              return (
              <li>
                <a class="ref" href={'#/' + readPath(target, v.book, v.chapter, v.verse)}>{formatRef(v)}</a>
                {v.texts.map(x => {
                  const tv = byId.get(x.version)
                  return (
                    <p class={'hit' + (x.matched ? '' : ' nomatch')} dir={tv?.rtl ? 'rtl' : 'ltr'} lang={tv?.lang}>
                      {versions.length > 1 && <span class="vtag">{x.version}</span>}
                      <VerseText raw={x.text} ranges={x.ranges} strongs={!!tv?.strongs && (settings.strongs || mark.length > 0)} mark={mark} onStrongs={setLex} />
                    </p>
                  )
                })}
              </li>
              )
            })}
          </ol>
          {shown.length < total && shown.length >= limit - 0 && (
            <button class="more" onClick={() => setLimit(l => l + PAGE)}>{t('Show more ({n} left)', { n: total - shown.length })}</button>
          )}
        </>
      )}

      {!q && <SearchHelp onPick={onGo && (x => setParams({ q: x, b: undefined }))} />}

      {picker && <VersionPicker title={t('Search in')} multi selected={versions} onClose={() => setPicker(false)}
        onChange={ids => ids.length && setParams({ v: ids.join(',') })} />}
      {lex && <LexiconSheet num={lex} onClose={() => setLex(undefined)} onSearch={n => { setLex(undefined); setParams({ q: n, b: undefined }) }} />}
    </div>
  )
}

function RangePicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [a, b] = value.split('-')
  const pick = (from: string, to: string) => {
    const i = BOOKS.findIndex(x => x.id === from), j = BOOKS.findIndex(x => x.id === to)
    onChange(i >= 0 && j >= 0 && i > j ? `${to}-${from}` : `${from}-${to}`)
  }
  return (
    <span class="range">
      <select value={a} aria-label={t('From book')} onChange={e => pick((e.target as HTMLSelectElement).value, b)}>
        {BOOKS.map(x => <option value={x.id}>{bookName(x.id)}</option>)}
      </select>
      –
      <select value={b} aria-label={t('To book')} onChange={e => pick(a, (e.target as HTMLSelectElement).value)}>
        {BOOKS.map(x => <option value={x.id}>{bookName(x.id)}</option>)}
      </select>
    </span>
  )
}

function SearchHelp({ onPick }: { onPick?: (q: string) => void }) {
  const ex = (q: string, what: string) => (
    <tr><td>{onPick
      ? <button class="link" onClick={() => onPick(q)}><code>{q}</code></button>
      : <a href={`#/search?q=${encodeURIComponent(q)}`}><code>{q}</code></a>}</td><td>{what}</td></tr>
  )
  return (
    <div class="help">
      <table>
        <tbody>
          {ex(t('faith'), t('the whole word, any case or accent'))}
          {ex(t('no weapons formed against me'), t('type a verse as you remember it: any form of a word, any accents, small slips, best matches first'))}
          {ex(t('l’Éternel est mon berger'), t('in any language you read'))}
          {ex(t('John 3:16'), t('a reference jumps straight to the passage'))}
        </tbody>
      </table>
      <p class="muted small">{t('Pick several versions to search them all at once. Tap a bar in the results chart to narrow to one book. For an exact phrase, put it in “quotes”.')}</p>
    </div>
  )
}
