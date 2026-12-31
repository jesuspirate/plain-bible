// The page for churches: live sermon, the church screen, the weekly QR code,
// circles, and the church partner gift. The welcome page's look; this script
// only does the theme and language buttons, as on the support page.
import '@fontsource-variable/literata'
import '@fontsource-variable/inter'
import '../welcome/welcome.css'
import '../support/support.css'
import './churches.css'
import { dissolve, known, langPicker, loadWords, type Lang } from '../welcome/pageLang'

const COLORS = { light: '#faf8f3', sepia: '#f4ecd8', dark: '#16161a' } as const
type Theme = keyof typeof COLORS
type Words = Record<string, string>

const set = (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* private mode */ } }
const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)
const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => Array.from(root.querySelectorAll<T>(sel))
const root = document.documentElement

// ---- theme: shared with the welcome page, and the Bible's first start ----
function applyTheme(t: Theme, remember: boolean) {
  root.dataset.theme = t
  $<HTMLMetaElement>('meta[name="theme-color"]')!.content = COLORS[t]
  for (const b of $$<HTMLButtonElement>('.themes button[data-theme]')) b.setAttribute('aria-pressed', String(b.dataset.theme === t))
  const pick = $<HTMLSelectElement>('.theme-pick')
  if (pick) pick.value = t
  if (remember) set('plain-bible:welcome-theme', t)
}
applyTheme((root.dataset.theme as Theme) || 'sepia', false)
for (const b of $$<HTMLButtonElement>('.themes button[data-theme]')) b.addEventListener('click', () => dissolve(() => applyTheme(b.dataset.theme as Theme, true)))
// On a phone the three are one small list (welcome.css).
$<HTMLSelectElement>('.theme-pick')?.addEventListener('change', e => { const t = (e.target as HTMLSelectElement).value as Theme; dissolve(() => applyTheme(t, true)) })

// ---- words: English as written in index.html, the others loaded when read (welcome/pageLang.ts) ----
const description = $<HTMLMetaElement>('meta[name="description"]')!
const EN = { title: document.title, description: description.content } as Words
const html = new Map($$('[data-t]').map(el => [el, el.innerHTML]))
const labels = new Map($$('[data-t-label]').map(el => [el, el.getAttribute('aria-label')!]))
const alts = new Map($$<HTMLImageElement>('img[data-t-alt]').map(el => [el, el.alt]))
// The counts are the build's, as on the welcome page.
const fill = (s: string) => s.replace(/\{(versions|languages)\}/g, (_, k: 'versions' | 'languages') => root.dataset[k] ?? '')

const shown = langPicker(l => applyLang(l, true))
async function applyLang(l: Lang, remember: boolean) {
  let words: Partial<Words>
  try { words = await loadWords<Words>('churches', l) } catch { words = {}; l = 'en' }
  for (const [el, en] of html) {
    const w = words[el.dataset.t as keyof Words]
    // The back arrow is drawn, and stays.
    el.innerHTML = typeof w === 'string' ? (en.match(/^<svg[\s\S]*?<\/svg>/)?.[0] ?? '') + fill(w) : en
  }
  for (const [el, en] of labels) el.setAttribute('aria-label', (words[el.dataset.tLabel as keyof Words] as string) ?? en)
  for (const [el, en] of alts) el.alt = (words[el.dataset.tAlt as keyof Words] as string) ?? en
  document.title = words.title ?? EN.title
  description.content = words.description ?? EN.description
  shown(l, words.language ?? 'Language')
  root.classList.remove('i18n-wait')
  if (remember) set('plain-bible:welcome-lang', l)
}
applyLang(known(root.lang) ? root.lang : 'en', false)
