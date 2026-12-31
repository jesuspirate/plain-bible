// The thank-you page, where a giver lands once their gift is paid (BTCPay's
// "after payment" link, and the link in Ko-fi's thank-you message): a warm
// word, and a badge they can share. The badge is drawn here, on their device;
// their name, if they type one, never leaves it. Plain HTML otherwise, like
// the support page.
import '@fontsource-variable/literata'
import '@fontsource-variable/inter'
import '../welcome/welcome.css'
import '../support/support.css'
import './thanks.css'
import { dissolve, known, langPicker, loadWords, type Lang } from '../welcome/pageLang'
import { isRtl } from '../src/i18n'
import { drawBadge, type Badge } from './badge'

const COLORS = { light: '#faf8f3', sepia: '#f4ecd8', dark: '#16161a' } as const
type Theme = keyof typeof COLORS
type Words = Record<string, string>

const set = (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* private mode */ } }
const get = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)
const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => Array.from(root.querySelectorAll<T>(sel))
const root = document.documentElement

// The badge's own words, in English; the others come with the page's words.
const BADGE_EN = { badgeLine: 'I help keep the lamp lit.', badgeRole: 'Supporter', badgeFoot: 'A quiet Bible, free for everyone.',
  shareText: 'I help keep My Quiet Bible free for everyone.' }

// ---- theme: shared with the welcome and support pages ----
function applyTheme(t: Theme, remember: boolean) {
  root.dataset.theme = t
  $<HTMLMetaElement>('meta[name="theme-color"]')!.content = COLORS[t]
  for (const b of $$<HTMLButtonElement>('.themes button[data-theme]')) b.setAttribute('aria-pressed', String(b.dataset.theme === t))
  const pick = $<HTMLSelectElement>('.theme-pick')
  if (pick) pick.value = t
  if (remember) set('plain-bible:welcome-theme', t)
  redraw()
}

// ---- words: English as written in index.html, the others loaded when read ----
const description = $<HTMLMetaElement>('meta[name="description"]')!
const EN = { title: document.title, description: description.content } as Words
const html = new Map($$('[data-t]').map(el => [el, el.innerHTML]))
const labels = new Map($$('[data-t-label]').map(el => [el, el.getAttribute('aria-label')!]))
const placeholders = new Map($$<HTMLInputElement>('[data-t-ph]').map(el => [el, el.placeholder]))
let words: Partial<Words> = {}
const w = (k: keyof typeof BADGE_EN) => words[k] ?? BADGE_EN[k]

const shown = langPicker(l => applyLang(l, true))
async function applyLang(l: Lang, remember: boolean) {
  try { words = await loadWords<Words>('thanks', l) } catch { words = {}; l = 'en' }
  for (const [el, en] of html) {
    const t = words[el.dataset.t as keyof Words]
    // Drawn icons stay; only the words change.
    el.innerHTML = typeof t === 'string' ? (en.match(/^<svg[\s\S]*?<\/svg>/)?.[0] ?? '') + t : en
  }
  for (const [el, en] of labels) el.setAttribute('aria-label', (words[el.dataset.tLabel as keyof Words] as string) ?? en)
  for (const [el, en] of placeholders) el.placeholder = words[el.dataset.tPh as keyof Words] ?? en
  document.title = words.title ?? EN.title
  description.content = words.description ?? EN.description
  shown(l, words.language ?? 'Language')
  root.classList.remove('i18n-wait')
  if (remember) set('plain-bible:welcome-lang', l)
  redraw()
}

// ---- the badge ----
const img = $<HTMLImageElement>('.badge img')!
const name = $<HTMLInputElement>('.name input')!
const shareBtn = $<HTMLButtonElement>('.badge-btns .share')!
const save = $<HTMLAnchorElement>('.badge-btns .save')!
name.value = get('plain-bible:badge-name') ?? ''

let file: File | null = null, url = '', drawing = 0
async function redraw() {
  const n = ++drawing
  const look: Theme = root.dataset.theme === 'light' || root.dataset.theme === 'dark' ? root.dataset.theme : 'sepia'
  const badge: Badge = { line: w('badgeLine'), role: w('badgeRole'), foot: w('badgeFoot'), name: name.value.trim() || undefined,
    year: new Date().getFullYear(), look, rtl: isRtl(root.lang) }
  const canvas = await drawBadge(badge)
  const blob = await new Promise<Blob | null>(ok => canvas.toBlob(ok, 'image/png'))
  if (n !== drawing || !blob) return
  const old = url
  url = URL.createObjectURL(blob)
  file = new File([blob], 'My-Quiet-Bible-supporter.png', { type: 'image/png' })
  img.src = url
  img.alt = [badge.role, badge.line, badge.name].filter(Boolean).join(' · ')
  save.href = url
  if (old) URL.revokeObjectURL(old)
  let can = false
  try { can = !!navigator.canShare?.({ files: [file] }) } catch { /* no sharing here */ }
  shareBtn.hidden = !can
}

let typing = 0
name.addEventListener('input', () => {
  set('plain-bible:badge-name', name.value.trim())
  clearTimeout(typing)
  typing = window.setTimeout(redraw, 250)
})
// Enter (or the keyboard's Done) puts the keyboard away.
name.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); name.blur() } })

shareBtn.addEventListener('click', async () => {
  if (!file) return
  try {
    await navigator.share({ files: [file], text: w('shareText') + ' https://myquietbible.com' })
  } catch { /* closed, or not allowed: the picture is still on the page */ }
})

applyTheme((root.dataset.theme as Theme) || 'sepia', false)
for (const b of $$<HTMLButtonElement>('.themes button[data-theme]')) b.addEventListener('click', () => dissolve(() => applyTheme(b.dataset.theme as Theme, true)))
// On a phone the three are one small list (welcome.css).
$<HTMLSelectElement>('.theme-pick')?.addEventListener('change', e => { const t = (e.target as HTMLSelectElement).value as Theme; dissolve(() => applyTheme(t, true)) })
applyLang(known(root.lang) ? root.lang : 'en', false)
