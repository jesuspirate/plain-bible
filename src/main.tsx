import { Component, render } from 'preact'
import { App } from './app'
import './fonts'
import './styles.css'
import { warmSearch } from './searchClient'
import { dropVersionMark, newVersionReady, registered, watchWithoutWorker } from './lib/update'
import { Arriving } from './move'
import { parseMoveLink } from './lib/move'
import { savedLang, setLang, t } from './i18n'
import { noteError, watchErrors } from './lib/errors'
import { logStart, noteRestart } from './lib/restarts'
import { watchScreenWidth } from './lib/screenWidth'
import { watchMouse } from './lib/mouse'
import { canSuggest, SuggestPage } from './suggest'

// The reader puts you back on your verse itself; the browser's own scroll
// restoration would fight it.
// The code loaded, so the blank-page guard in index.html can stand down.
const w = window as { plainBibleStarted?: boolean; plainBibleRepair?: () => void; plainBibleWelcome?: boolean }
w.plainBibleStarted = true
document.getElementById('boot-stuck')?.remove()

watchErrors()
watchScreenWidth()
watchMouse()

if ('scrollRestoration' in history) history.scrollRestoration = 'manual'

// Safari on iPhone only shows a button as pressed (:active) when the page
// listens for touches; without this, taps there give no feedback at all.
document.addEventListener('touchstart', () => {}, { passive: true })

// Without this, an error while drawing the page leaves it blank. Show what
// went wrong instead, so it can be reported, and a way back.
class Crash extends Component<{}, { error?: Error; report?: boolean }> {
  componentDidCatch(error: Error) { noteError(error); this.setState({ error }) }
  render() {
    const { error, report } = this.state
    if (!error) return this.props.children
    if (report) return <div class="settings"><SuggestPage crashed onDone={() => this.setState({ report: false })} /></div>
    return (
      <div class="center">
        <p class="error">{t('Something went wrong: {error}', { error: String(error.message || error) })}</p>
        <p>{t('Your highlights and settings are safe on this device.')}</p>
        <p><button onClick={() => location.reload()}>{t('Reload')}</button></p>
        {/* Clears the saved app files (not your data) and loads a fresh copy. */}
        {w.plainBibleRepair && <p><button onClick={w.plainBibleRepair}>{t('Repair and reload')}</button></p>}
        {canSuggest() && <p><button onClick={() => this.setState({ report: true })}>{t('Report a problem')}</button></p>}
      </div>
    )
  }
}

// A move link from the old address: bring everything over first, then start.
const moving = location.hash.startsWith('#/move/') ? parseMoveLink(location.hash) : undefined
if (location.hash.startsWith('#/move/') && !moving) history.replaceState(null, '', location.pathname + '#/read')
// A first visit is on its way to the welcome page (index.html): nothing to start.
// In French or Spanish, their words come in first (a small file, saved
// offline with the app); English needs nothing.
logStart()
const start = () => render(<Crash>{moving ? <Arriving link={moving} /> : <App />}</Crash>, document.getElementById('app')!)
const lang = savedLang()
// A device link opened while the app is already running (macOS sends an
// AirDropped link to the open Dock app): take it in right away, before the
// reader's own listener turns it into a passage.
addEventListener('hashchange', e => {
  const link = location.hash.startsWith('#/move/') ? parseMoveLink(location.hash) : undefined
  if (!link) return
  e.stopImmediatePropagation()
  render(<Crash><Arriving link={link} /></Crash>, document.getElementById('app')!)
})
if (!w.plainBibleWelcome) { if (lang === 'en') start(); else setLang(lang).catch(() => {}).then(start) }

// After an update the site keeps only the new version's files, so a page
// opened before it can't fetch a part it hasn't used yet (Prayer, Circles,
// Settings pages). Instead of a button that does nothing, reload once into
// the new version, on the same page.
addEventListener('vite:preloadError', e => {
  try {
    const at = +(sessionStorage.getItem('plain-bible:reloaded') || 0)
    if (Date.now() - at < 30_000) return
    sessionStorage.setItem('plain-bible:reloaded', String(Date.now()))
  } catch { return }
  e.preventDefault()
  noteRestart('a part of the app could not be fetched')
  location.reload()
})

dropVersionMark()
if (import.meta.env.PROD && !w.plainBibleWelcome && !('serviceWorker' in navigator)) watchWithoutWorker()
if (import.meta.env.PROD && 'serviceWorker' in navigator && !w.plainBibleWelcome) {
  import('virtual:pwa-register').then(({ registerSW }) => {
    registerSW({
      immediate: true,
      onNeedReload: newVersionReady,
      onRegisteredSW(_url, reg) {
        registered(reg)
        if (!reg) watchWithoutWorker()
      },
      // A web view that has the API but won't run a worker (Fedi on iPhone).
      onRegisterError: watchWithoutWorker,
    })
  }).catch(watchWithoutWorker)
  // Start the search worker once the page is up. Its file belongs to this
  // version, and after an update (until the reload) the site only has the
  // new one, so it has to be fetched while it is still there.
  setTimeout(warmSearch, 2000)
}
