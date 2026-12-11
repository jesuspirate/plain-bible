// share.myquietbible.com (worker/src/share.ts). Bundled by wrangler on deploy.
import { answer } from '../../worker/src/share.ts'
import cards from './cards.js'

// Bible files change rarely: keep 2xx a day at Cloudflare's edge, without caching errors.
const get = url => fetch(url, { cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': 86400, '404': 60, '500-599': 0 } } })

export default { fetch: req => answer(req, get, cards) }
