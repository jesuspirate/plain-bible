// The welcome page: what My Quiet Bible is, in the app's own colors and fonts,
// and the way in. Plain HTML; this script only does the theme and language
// buttons, the verse in other languages, the Home Screen steps, and the way in.
import '@fontsource-variable/literata'
import '@fontsource-variable/inter'
import './welcome.css'
import { appleHelp, google } from '../src/lib/helpLinks'
import { dissolve, known, langPicker, loadWords, type Lang } from './pageLang'

const THEME_KEY = 'plain-bible:welcome-theme'
const WELCOMED_KEY = 'plain-bible:welcomed'
const COLORS = { light: '#faf8f3', sepia: '#f4ecd8', dark: '#16161a' } as const
type Theme = keyof typeof COLORS

const get = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const set = (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* private mode */ } }
const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)
const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => Array.from(root.querySelectorAll<T>(sel))

// ---- theme: the one the page started in (set before the first paint, see index.html) ----
function applyTheme(t: Theme, remember: boolean) {
  document.documentElement.dataset.theme = t
  $<HTMLMetaElement>('meta[name="theme-color"]')!.content = COLORS[t]
  // Installing from here takes the window color of the theme in use, as the app does.
  let link = $<HTMLLinkElement>('link[rel="manifest"]')
  if (!link) { link = document.createElement('link'); link.rel = 'manifest'; document.head.appendChild(link) }
  link.href = `../manifest-${t}.webmanifest`
  for (const b of $$<HTMLButtonElement>('.themes button[data-theme]')) b.setAttribute('aria-pressed', String(b.dataset.theme === t))
  const pick = $<HTMLSelectElement>('.theme-pick')
  if (pick) pick.value = t
  // The Bible opens in this theme too, the first time (src/state.ts).
  if (remember) set(THEME_KEY, t)
}
applyTheme((document.documentElement.dataset.theme as Theme) || 'sepia', false)

// In the Google Play app (android/), whose rules allow gifts only through Play,
// the page doesn't point to the support page (src/lib/install.ts keeps the note).
try {
  if (sessionStorage.getItem('plain-bible:play-app') === '1') for (const a of $$<HTMLAnchorElement>('a[href="../support/"]')) (a.closest('p') ?? a).remove()
} catch { /* private mode */ }
for (const b of $$<HTMLButtonElement>('.themes button[data-theme]')) b.addEventListener('click', () => dissolve(() => applyTheme(b.dataset.theme as Theme, true)))
// On a phone the three are one small list, so the way in fits on the first screen.
$<HTMLSelectElement>('.theme-pick')?.addEventListener('change', e => { const t = (e.target as HTMLSelectElement).value as Theme; dissolve(() => applyTheme(t, true)) })

// ---- the way in ----
// The old address still serves this page while devices move. Someone new
// there goes to the new address; someone with the Bible already on this
// device stays, and its Move button brings everything over.
const newcomerOnOldAddress = location.hostname === 'bible.chama.community' && !get('plain-bible:settings')
const home = newcomerOnOldAddress ? 'https://myquietbible.com/#/read' : '../#/read'
// Called again when the words change: the steps' links are new then.
function wireLinks() {
  for (const a of $$<HTMLAnchorElement>('a[data-open]')) {
    if (a.dataset.wired) continue
    a.dataset.wired = '1'
    a.href = home
    // Once you've gone in, the bare address opens the Bible, not this page (index.html).
    a.addEventListener('click', () => set(WELCOMED_KEY, '1'))
  }
  // The Open door goes in too, past this page, next time.
  for (const a of $$<HTMLAnchorElement>('#door a:not([data-wired])')) { a.dataset.wired = '1'; a.addEventListener('click', () => set(WELCOMED_KEY, '1')) }
}
wireLinks()

// On phones, the way in floats at the bottom, as the search bar does in the
// app: once the first button has scrolled away, and until the last one shows.
const float = $('.float')!, floatLink = float.querySelector('a')!
if ('IntersectionObserver' in window) {
  let pastFirst = false, atLast = false
  const update = () => {
    const show = pastFirst && !atLast
    float.classList.toggle('show', show)
    float.setAttribute('aria-hidden', String(!show))
    floatLink.tabIndex = show ? 0 : -1
  }
  new IntersectionObserver(([e]) => { pastFirst = !e.isIntersecting && e.boundingClientRect.top < 0; update() }).observe($('.hero .btn.primary')!)
  new IntersectionObserver(([e]) => { atLast = e.isIntersecting; update() }).observe($('.closing .btn.primary')!)
}

// ---- gentle motion ----
// Each part fades in once as it arrives and then never moves again; the verse
// in the drawn phone lights up as if just tapped. Without this script, or when
// the reader asked for less motion, the page is simply all there.
if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  // The verse's own line is watched, because its words are rewritten per language.
  const lit = document.querySelector('.m-chapter mark')?.parentElement
  const parts = [...document.querySelectorAll('main > section:not(.hero):not(.spots), .spot'), ...(lit ? [lit] : [])]
  const seen = new IntersectionObserver((es) => {
    for (const e of es) if (e.isIntersecting) { e.target.classList.add('in'); seen.unobserve(e.target) }
  }, { rootMargin: '0px 0px -10% 0px' })
  // What is already on screen stays as it is; only what is still below waits.
  parts.forEach((p) => { if (p !== lit && p.getBoundingClientRect().top < innerHeight) p.classList.add('in', 'was') })
  document.documentElement.classList.add('rv')
  parts.forEach((p) => seen.observe(p))
}

// ---- the lamp verse, in a few of the languages ----
// Each is the verse as that version has it in the app; the Hebrew without
// its cantillation marks, which are hard to read at this size.
const VERSES: Record<string, { lang: string; text: string; version: string; psalm118?: true }> = {
  en: { lang: 'en', text: 'Thy word is a lamp unto my feet, and a light unto my path.', version: 'King James Version' },
  fr: { lang: 'fr', text: 'Ta parole est une lampe à mes pieds, Et une lumière sur mon sentier.', version: 'Louis Segond 1910' },
  de: { lang: 'de', text: 'Dein Wort ist meines Fußes Leuchte und ein Licht auf meinem Wege.', version: 'Luther 1545' },
  es: { lang: 'es', text: 'Lámpara es á mis pies tu palabra, y lumbrera á mi camino.', version: 'Reina-Valera 1909' },
  la: { lang: 'la', text: 'Lucerna pedibus meis verbum tuum, et lumen semitis meis.', version: 'Clementine Vulgate', psalm118: true },
  ru: { lang: 'ru', text: 'Слово Твое — светильник ноге моей и свет стезе моей.', version: 'Russian Synodal Bible', psalm118: true },
  zh: { lang: 'zh-Hant', text: '你的話是我腳前的燈，是我路上的光。', version: 'Chinese Union Version' },
  he: { lang: 'he', text: 'נֵר־לְרַגְלִי דְבָרֶךָ וְאוֹר לִנְתִיבָתִי׃', version: 'Westminster Leningrad Codex' },
}
const verse = $<HTMLQuoteElement>('#verse')!, ref = $('#verse-ref')!
let chip = 'en'
function showVerse(id: string) {
  const v = VERSES[id]
  chip = id
  verse.lang = v.lang
  verse.dir = v.lang === 'he' ? 'rtl' : 'ltr'
  verse.innerHTML = '<span class="vn" aria-hidden="true">105</span>'
  verse.appendChild(document.createTextNode(v.text))
  // The Vulgate and the Russian Bible count the Psalms one behind here.
  ref.textContent = word('verseRef').replace('{version}', v.version) + (v.psalm118 ? word('psalm118') : '')
  for (const o of $$<HTMLButtonElement>('.chips button')) o.setAttribute('aria-pressed', String(o.dataset.verse === id))
}
for (const b of $$<HTMLButtonElement>('.chips button')) b.addEventListener('click', () => showVerse(b.dataset.verse!))

// ---- the page's words: English as written in index.html, every other
// language a small file of its own, loaded only when read (pageLang.ts) ----
interface Words {
  title: string; description: string; homeScreen: string; computerInstall: string; installIphone: string; installAndroid: string
  installSub: string; installSubComputer: string; verseRef: string; psalm118: string; mbar: string; mock: string[]; closing: string
  language: string
}
const LANG_KEY = 'plain-bible:welcome-lang'
const root = document.documentElement
const description = $<HTMLMetaElement>('meta[name="description"]')!
const mock = $$<HTMLParagraphElement>('.m-chapter p')
const closing = $('#closing-verse')!
// A verse reads in its own direction: an English Bible inside an Arabic page
// still runs left to right, with its full stop at the right end.
for (const el of [...mock, closing]) el.dir = 'auto'
const EN: Words = {
  title: document.title,
  description: description.content,
  homeScreen: 'Put it on your Home Screen',
  computerInstall: 'Install it on your computer',
  installIphone: 'Put it on your iPhone',
  installAndroid: 'Put it on your Android phone',
  installSub: 'Then it opens full screen like any other app, keeps your place, and works with no connection.',
  installSubComputer: 'Then it opens in its own window like any other app, keeps your place, and works with no connection.',
  verseRef: 'Psalm 119:105 · {version}',
  psalm118: ', where it is Psalm 118',
  mbar: 'Ps 119 · KJV',
  mock: mock.map(p => p.textContent!.replace(/^\d+/, '')),
  closing: closing.textContent!,
  language: 'Language',
} as Words
// Someone who has read here before (the app keeps the place on this device)
// finds the way back as one tap: Continue reading, right where they stopped.
if (get('plain-bible:last')) {
  for (const a of $$<HTMLAnchorElement>('.hero .btn.primary[data-open], .closing .btn.primary[data-open]')) { a.dataset.t = 'continue'; a.textContent = 'Continue reading' }
  const f = $<HTMLAnchorElement>('.float a')
  if (f) { f.dataset.t = 'floatContinue'; f.innerHTML = f.innerHTML.replace('Open the Bible', 'Continue reading') }
}
const html = new Map($$('[data-t]').map(el => [el, el.innerHTML]))
const labels = new Map($$('[data-t-label]').map(el => [el, el.getAttribute('aria-label')!]))
let words: Partial<Words> = {}
const word = <K extends keyof Words>(k: K): Words[K] => words[k] ?? EN[k]
// {svg} puts back the English's drawn icons, in order; the counts are the build's.
const fill = (s: string, svgs: string[] = []) => {
  let i = 0
  return s.replace(/\{svg\}/g, () => svgs[i++] ?? '')
    .replace(/\{(versions|languages)\}/g, (_, k: 'versions' | 'languages') => root.dataset[k] ?? '')
}

// The top bar on a phone: the globe beside the language's letters is drawn only
// where the name still fits next to it. With a long word for the theme the name
// matters more; where the name has no room either way, the globe may as well stay.
const bar = $('header.top'), brand = $('.brand'), brandName = $('.brand span')
function fitTop() {
  if (!bar || !brand || !brandName) return
  // The name that doesn't fit wraps under the bar's one line, out of sight (welcome.css).
  const out = () => brandName.getBoundingClientRect().top - brand.getBoundingClientRect().top > 20
  bar.classList.add('roomy')
  if (out()) { bar.classList.remove('roomy'); if (out()) bar.classList.add('roomy') }
}
addEventListener('resize', fitTop)
document.fonts?.ready.then(fitTop)

const shown = langPicker(l => applyLang(l, true))
async function applyLang(l: Lang, remember: boolean) {
  try { words = await loadWords<Words>('welcome', l) } catch { words = {}; l = 'en' }
  for (const [el, en] of html) {
    const w = words[el.dataset.t as keyof Words]
    el.innerHTML = typeof w === 'string' ? fill(w, en.match(/<svg[\s\S]*?<\/svg>/g) ?? []) : en
  }
  for (const [el, en] of labels) el.setAttribute('aria-label', (words[el.dataset.tLabel as keyof Words] as string) ?? en)
  document.title = word('title')
  description.content = fill(word('description'))
  for (const el of $$('[data-device-label]')) el.textContent = word(computer ? 'computerInstall' : 'homeScreen')
  installHead()
  // The reader in the picture shows the Bible this language opens in.
  mock.forEach((p, i) => {
    const n = String(103 + i), text = word('mock')[i]
    p.innerHTML = `<sup>${n}</sup>`
    if (n === '105') p.appendChild(document.createElement('mark')).textContent = text
    else p.appendChild(document.createTextNode(text))
  })
  // The search bar names the place; the Bible's short name sits on the
  // versions button at the top, as in the app.
  const [place, version] = word('mbar').split(' · ')
  $('[data-mplace]')!.textContent = place
  $('[data-mver]')!.textContent = version ?? 'KJV'
  closing.textContent = word('closing')
  // The lamp verse in the page's language, when it's one of the few shown.
  showVerse(l in VERSES ? l : l === 'zh-hant' ? 'zh' : chip === 'fr' || chip === 'es' ? 'en' : chip)
  shown(l, word('language'))
  // Apple's and Google's own pages, in the same language.
  badges(l)
  for (const el of $$<HTMLAnchorElement>('[data-help]')) el.href = el.dataset.help === 'apple' ? appleHelp(l) : google(el.dataset.help === 'android' ? 'Android' : 'Desktop', l)
  wireLinks()
  root.classList.remove('i18n-wait')
  fitTop()
  // The Bible starts in this language too, the first time (src/state.ts).
  if (remember) set(LANG_KEY, l)
}

// ---- the stores' own badges (public/badges/<store>/<lang>), as each store
// asks: their artwork untouched, in the reader's language where the store
// makes one, else in English. Zapstore's comes in
// English only, and Huawei's is the English one made in AppGallery Connect. ----
const BADGES: Record<string, { ext: string; langs: string }> = {
  apple: { ext: 'svg', langs: 'bn cs da de el es fi fr gu he hr hu id it ja kn ko lv ml mr nb nl nn or pa pl pt ru sl sv ta te tl uk vi zh-hans zh-hant' },
  google: { ext: 'png', langs: 'ar bn cs da de el es fa fi fr gu he hi hr hu hy id it ja kn ko lv ml mr my nb ne nl nn pa pl pt ru sl sq sr sv sw ta te tl uk vi zh-hans zh-hant' },
  ms: { ext: 'svg', langs: 'ar as bn cs da de el es fa fi fr gu he hi hr hu hy id it ja kn ko lv ml mr ne nl or pa pl pt ru sl sq sr sv ta te tl ug uk vi zh-hans zh-hant' },
  amazon: { ext: 'png', langs: 'de es fr it ja pt' },
  zapstore: { ext: 'svg', langs: '' },
  huawei: { ext: 'png', langs: '' },
}
const BADGE_ALT = new Map($$<HTMLImageElement>('[data-badge] img').map(img => [img, img.alt]))
function badges(l: Lang) {
  // The words a reader of the page hears for the badge: the page's own,
  // without the drawing ("Get it on Zapstore" names Google Play too).
  const said = (k: string) => {
    const w = (words as Record<string, unknown>)[k === 'googlePlay' ? 'zapStore' : k]
    if (typeof w !== 'string') return undefined
    const text = w.replace(/\{svg\}/g, '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()
    return k === 'googlePlay' ? text.replace('Zapstore', 'Google Play') : text
  }
  for (const [img, en] of BADGE_ALT) {
    const a = img.parentElement as HTMLAnchorElement, b = BADGES[a.dataset.badge!]
    const lang = b.langs.split(' ').includes(l) ? l : 'en'
    img.src = new URL(`../badges/${a.dataset.badge}/${lang}.${b.ext}`, location.href).href
    img.alt = (l !== 'en' && said(a.dataset.alt!)) || en
  }
}

// ---- Home Screen: the steps for the device in hand first ----
const ua = navigator.userAgent
const iOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const android = /Android/i.test(ua)
// On a Mac, the App Store is the way: the browser steps are for Windows and Linux.
const mac = !iOS && /Mac/.test(navigator.platform || ua)
if (mac) for (const el of $$('.not-mac')) el.hidden = true
// The section's heading and the line under it follow the device picked.
let panel = 'iphone'
function installHead() {
  $('#install-h')!.textContent = word(panel === 'iphone' ? 'installIphone' : panel === 'android' ? 'installAndroid' : 'computerInstall')
  $('#install-sub')!.textContent = word(panel === 'computer' ? 'installSubComputer' : 'installSub')
}
function showPanel(id: string) {
  panel = id
  installHead()
  for (const t of $$<HTMLButtonElement>('.seg button')) {
    const on = t.id === `tab-${id}`
    t.setAttribute('aria-pressed', String(on))
    $(`#${t.getAttribute('aria-controls')}`)!.hidden = !on
  }
}
for (const t of $$<HTMLButtonElement>('.seg button')) t.addEventListener('click', () => showPanel(t.id.slice(4)))
showPanel(iOS ? 'iphone' : android ? 'android' : 'computer')
// A computer has no Home Screen.
const computer = !iOS && !android
applyLang(known(root.lang) ? root.lang : 'en', false)

// Where the browser offers to install (Chrome on Android and computers), one button does it.
interface BeforeInstallPromptEvent extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
let install: BeforeInstallPromptEvent | undefined
addEventListener('beforeinstallprompt', e => {
  e.preventDefault()
  install = e as BeforeInstallPromptEvent
  for (const el of $$('.install-now')) el.hidden = false
})
for (const b of $$<HTMLButtonElement>('[data-install]')) b.addEventListener('click', async () => {
  if (!install) return
  b.disabled = true
  try {
    await install.prompt()
    const { outcome } = await install.userChoice
    if (outcome === 'accepted') installed()
  } catch { /* the browser said no; the steps are still there */ }
  b.disabled = false
})
function installed() {
  install = undefined
  for (const el of $$('.install-now')) el.hidden = true
  for (const el of $$('.installed')) el.hidden = false
  set(WELCOMED_KEY, '1')
}
addEventListener('appinstalled', installed)

// The demo film. Before it has played, one drawn button starts it: the
// browser's own bar would sit over the words in the first picture. Once it
// plays, the controls step away so the whole video shows with nothing over it
// (some browsers keep them up until the mouse leaves). A click or tap pauses
// it and brings them back; Space/Enter too. Full screen keeps them, so there
// is always a way out. Without this script the browser's controls are simply there.
const film = $<HTMLVideoElement>('video.film'), start = $<HTMLButtonElement>('.film-play')
if (film) {
  let started = !start
  const quiet = () => { film.controls = started && (film.paused || film.ended || document.fullscreenElement === film) }
  const go = () => {
    started = true
    if (start) start.hidden = true
    film.tabIndex = 0
    // A film that can't start (no connection) shows the browser's controls, which say so.
    film.play().then(() => film.focus({ preventScroll: true }), () => { film.controls = true })
  }
  if (start) {
    film.controls = false
    film.tabIndex = -1
    start.hidden = false
    start.addEventListener('click', go)
  }
  for (const ev of ['play', 'playing', 'pause', 'ended']) film.addEventListener(ev, () => {
    if (!started && ev !== 'pause') { started = true; if (start) start.hidden = true; film.tabIndex = 0 }
    quiet()
  })
  document.addEventListener('fullscreenchange', quiet)
  film.addEventListener('click', e => {
    if (film.controls) return
    e.preventDefault()
    if (started) film.pause(); else go()
  })
  film.addEventListener('keydown', e => {
    if (film.controls || (e.key !== ' ' && e.key !== 'Enter')) return
    e.preventDefault()
    if (started) film.pause(); else go()
  })
}

// Fetch the Bible itself in the background, so it opens at once and works
// offline from the first tap. The same worker the app registers; a page
// already open is never taken over (vite.config.ts: clientsClaim off). Not
// when the phone is saving data.
const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
if (import.meta.env.PROD && 'serviceWorker' in navigator && navigator.onLine && !saveData) {
  addEventListener('load', () => setTimeout(() => { navigator.serviceWorker.register('../sw.js').catch(() => {}) }, 2500))
}
