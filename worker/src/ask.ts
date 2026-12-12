// Ask: an AI helper for the maker's own account only (an experiment, 12-12).
// It finds half-remembered verses, explains a passage, and tells about a
// word, always answering with verses the app then shows in his own Bible.
// Nothing is kept: no questions, no answers, no history.
//
// On only when both are set:
//  - ANTHROPIC_API_KEY (Worker secret, from the repository secret of that name)
//  - STATS_EMAIL (the email the maker signs in with): only the account that
//    signs in with it gets an answer; every other account is told it's off.
//
// To take it away: delete this file, its two lines in index.ts, src/ask.tsx,
// src/lib/ask.ts and the few lines that show its buttons.
// Raw HTTP, not the Anthropic SDK: the SDK more than doubled the size of this
// Worker, which every sign-in, sync and prayer goes through, for one call
// that only the maker uses.
import { BOOKS } from '../../src/lib/bookList'

export const ASK_MODEL = 'claude-haiku-5-5'
const MAX_Q = 400
const MAX_TEXT = 6000

export type AskKind = 'find' | 'explain' | 'word'
export interface AskBody { kind: AskKind; q?: string; ref?: string; text?: string; version?: string; lang?: string }
export interface AskVerse { book: string; chapter: number; verse: number; to: number; why: string }
export interface AskAnswer { answer: string; verses: AskVerse[] }

const LANGS: Record<string, string> = { en: 'English', fr: 'French', es: 'Spanish', pt: 'Portuguese', de: 'German' }

const SYSTEM = `You help one reader of My Quiet Bible, a plain, offline Bible app, get to Scripture fast.
Be brief and plain, like a well-read friend, not a preacher. No headings, no lists, no emoji.
Every answer points to verses. Give a verse only when you are sure it says what you claim; never invent one. If you are not sure, say so in the answer and give fewer verses.
Book ids must be one of the listed ids (Gen, Exod, Ps, Matt, John, 1Cor, Rev…). "to" is the last verse of a range, or 0 for one verse.
"why" is a few words on why that verse fits.`

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['answer', 'verses'],
  properties: {
    answer: { type: 'string' },
    verses: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['book', 'chapter', 'verse', 'to', 'why'],
        properties: {
          book: { type: 'string', enum: BOOKS.map(b => b.id) },
          chapter: { type: 'integer' },
          verse: { type: 'integer' },
          to: { type: 'integer' },
          why: { type: 'string' },
        },
      },
    },
  },
} as const

const clip = (s: unknown, n: number) => typeof s === 'string' ? s.trim().slice(0, n) : ''

/** What to ask the model, from what the app sent. */
export function prompt(b: AskBody): string | null {
  const lang = LANGS[clip(b.lang, 5)] ?? 'English'
  const version = clip(b.version, 20)
  const q = clip(b.q, MAX_Q), ref = clip(b.ref, 80), text = clip(b.text, MAX_TEXT)
  const tail = `\nWrite the answer and every "why" in ${lang}.`
  switch (b.kind) {
    case 'find':
      if (!q) return null
      return `The reader typed this in the Bible's search box: «${q}»
It may be a half-remembered verse, a story, a topic or a question. Give the verses they most likely mean, best first, up to 6.
"answer": one short sentence, or empty when the verses say it all.${tail}`
    case 'explain':
      if (!ref) return null
      return `Explain ${ref}${version ? ` (the reader's Bible: ${version})` : ''} in under 150 words: who is speaking, to whom and when, what it means in its context, and anything easy to miss.
${text ? `The words, as the reader sees them:\n«${text}»\n` : ''}In "verses", give 2 to 5 cross references that throw light on it (not the passage itself).${tail}`
    case 'word':
      if (!q) return null
      return `The reader picked the word «${q}»${ref ? ` in ${ref}` : ''}${version ? ` (${version})` : ''}.
In under 120 words: the Hebrew or Greek word behind it there (written in Latin letters, with its Strong's number when you are sure), what it meant then, and how it is used across the Bible.
In "verses", give 2 to 5 places where it matters most.${tail}`
    default:
      return null
  }
}

/** Keeps only verses that name a real book and sensible numbers. */
export function cleanAnswer(raw: unknown): AskAnswer {
  const r = (raw ?? {}) as Partial<AskAnswer>
  const ids = new Set(BOOKS.map(b => b.id))
  const verses = (Array.isArray(r.verses) ? r.verses : []).filter(v =>
    v && ids.has(v.book) && Number.isInteger(v.chapter) && v.chapter > 0 && v.chapter < 200 &&
    Number.isInteger(v.verse) && v.verse > 0 && v.verse < 200).slice(0, 8)
    .map(v => ({ book: v.book, chapter: v.chapter, verse: v.verse, to: Number.isInteger(v.to) && v.to > v.verse && v.to - v.verse < 40 ? v.to : 0, why: clip(v.why, 300) }))
  return { answer: clip(r.answer, 2000), verses }
}

export async function askModel(key: string, b: AskBody): Promise<AskAnswer> {
  const content = prompt(b)
  if (!content) throw Object.assign(new Error('Nothing to ask'), { status: 400 })
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21' },
    signal: AbortSignal.timeout(40_000),
    body: JSON.stringify({
      model: ASK_MODEL,
      max_tokens: 4000,
      // Speed over depth: these are short lookups.
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      system: SYSTEM,
      messages: [{ role: 'user', content }],
    }),
  }).catch(() => { throw Object.assign(new Error('The AI didn’t answer in time.'), { status: 504 }) })
  if (!r.ok) {
    const detail = await r.text().catch(() => '')
    throw Object.assign(new Error(detail.slice(0, 300) || `HTTP ${r.status}`), { status: r.status })
  }
  const res = await r.json() as { stop_reason?: string; content?: { type: string; text?: string }[] }
  if (res.stop_reason === 'refusal') return { answer: 'No answer for that one.', verses: [] }
  const text = (res.content ?? []).map(c => c.type === 'text' ? c.text ?? '' : '').join('')
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw Object.assign(new Error('The answer came back cut off. Try again.'), { status: 502 }) }
  return cleanAnswer(parsed)
}
