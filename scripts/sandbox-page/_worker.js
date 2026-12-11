// sandbox.myquietbible.com: a pull request's test site, shown under a
// myquietbible.com address so it signs in to the REAL account with the real
// passkeys (they belong to myquietbible.com, and an address under it may use
// them). For the owner's own tries before merging; never given to members.
//
//   sandbox.myquietbible.com/pr/551   picks pull request 551 (kept in a
//                                      cookie), then opens the app
//   sandbox.myquietbible.com/...      that pull request's files, fetched from
//                                      its test site (pr-551.<test project>)
//
// The build is the test site's own: on this address it talks to the real sync
// service (src/lib/syncUrl.ts). Sync service changes in a pull request are
// NOT here (the real service runs main's code); try those on the test site.
// Hidden from search engines. Put up by scripts/deploy_sandbox.sh.

// The test sites' Pages address, like myquietbible-test.pages.dev. Filled in
// by scripts/deploy_sandbox.sh.
const TEST = '__TEST_DOMAIN__'
const COOKIE = 'sandbox_pr'

// Picking a pull request: kept in the cookie, then the old app and its saved
// files are let go (only the app's own files, not downloaded Bibles), so the
// new pull request's build loads fresh. Also put into every page of the app,
// because an installed app answers /pr/N from its own saved copy.
const SWITCH = `(function(){var m=/^\\/pr\\/(\\d{1,6})\\/?$/.exec(location.pathname);if(!m)return;
document.documentElement.style.opacity='0';
fetch('/__sandbox/use?pr='+m[1],{method:'POST',credentials:'same-origin',cache:'no-store'})
.then(function(){return navigator.serviceWorker?navigator.serviceWorker.getRegistrations().then(function(r){return Promise.all(r.map(function(x){return x.unregister()}))}):0})
.then(function(){return self.caches?caches.keys().then(function(k){return Promise.all(k.filter(function(n){return /workbox-precache/.test(n)}).map(function(n){return caches.delete(n)}))}):0})
.catch(function(){}).then(function(){location.replace('/')})})();`

const page = (body, status = 200) => new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="robots" content="noindex"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sandbox · My Quiet Bible</title><script>${SWITCH}</script>
<style>body{font:22px/1.4 system-ui,sans-serif;margin:0;padding:32px 24px;background:#f6f0e4;color:#2b2418}
h1{font-size:28px;margin:0 0 12px}p{margin:0 0 18px;max-width:34em}
form{display:flex;gap:12px;flex-wrap:wrap}input{font:inherit;width:7em;height:46px;padding:0 12px;border:2px solid #8a7a5c;border-radius:12px;background:#fff}
button{font:inherit;font-weight:600;height:46px;padding:0 22px;border:0;border-radius:23px;background:#5b4630;color:#fff}</style></head>
<body>${body}</body></html>`, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } })

const PICK = `<h1>Sandbox</h1>
<p>Try a pull request with your real account before merging it. Changes you make here are real.</p>
<form onsubmit="var n=this.pr.value.replace(/\\D/g,'');if(n)location.href='/pr/'+n;return false">
<input name="pr" inputmode="numeric" placeholder="551" aria-label="Pull request number"><button>Open</button></form>`

function chosen(req) {
  const m = /(?:^|;\s*)sandbox_pr=(\d{1,6})(?:;|$)/.exec(req.headers.get('Cookie') || '')
  return m ? m[1] : ''
}

// A small mark on every page, so a sandbox is never taken for the real app.
class Mark {
  constructor(pr) { this.pr = pr }
  element(el) {
    el.append(`<div aria-hidden="true" style="position:fixed;z-index:2147483647;top:env(safe-area-inset-top,0);left:50%;transform:translateX(-50%);pointer-events:none;font:600 11px/16px system-ui,sans-serif;color:#fff;background:rgba(170,40,40,.85);padding:0 8px;border-radius:0 0 8px 8px">Sandbox · PR ${this.pr}</div>`, { html: true })
  }
}
class Head { element(el) { el.prepend(`<script>${SWITCH}</script><meta name="robots" content="noindex">`, { html: true }) } }

export default {
  async fetch(req) {
    const url = new URL(req.url)
    if (url.pathname === '/__sandbox/use' && req.method === 'POST') {
      const pr = (url.searchParams.get('pr') || '').replace(/\D/g, '').slice(0, 6)
      if (!pr) return new Response('No pull request', { status: 400 })
      return new Response('ok', { headers: {
        'Set-Cookie': `${COOKIE}=${pr}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=31536000`,
        'Cache-Control': 'no-store',
      } })
    }
    if (/^\/pr\/\d{1,6}\/?$/.test(url.pathname)) return page('<p>Opening…</p>')
    if (url.pathname === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n', { headers: { 'Content-Type': 'text/plain' } })
    const pr = chosen(req)
    if (!pr) return page(PICK)
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Not here', { status: 405 })

    const headers = new Headers(req.headers)
    headers.delete('Cookie')
    const host = `pr-${pr}.${TEST}`
    const res = await fetch(`https://${host}${url.pathname}${url.search}`, { method: req.method, headers, redirect: 'manual' })
    if (res.status === 404 && url.pathname === '/') {
      return page(`<h1>No test site for PR ${pr}</h1><p>It may still be building, or the pull request is closed. Try again in a few minutes, or pick another.</p>${PICK.replace('<h1>Sandbox</h1>', '')}`, 404)
    }
    const out = new Response(res.body, res)
    out.headers.set('X-Robots-Tag', 'noindex')
    const loc = out.headers.get('Location')
    if (loc) out.headers.set('Location', loc.replace(`https://${host}`, ''))
    const type = out.headers.get('Content-Type') || ''
    // The app's own front files change with every pull request: never kept.
    if (type.includes('text/html') || /\/(sw\.js|manifest\.webmanifest|registerSW\.js)$/.test(url.pathname)) out.headers.set('Cache-Control', 'no-store')
    if (!type.includes('text/html')) return out
    return new HTMLRewriter().on('head', new Head()).on('body', new Mark(pr)).transform(out)
  },
}
