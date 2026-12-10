import { describe, expect, it } from 'vitest'
import { contexts } from './search.worker'
import { BOOK_INDEX } from './lib/books'
import { compile, parseQuery, type SearchOptions } from './lib/query'
import type { Bible } from './lib/data'

const O: SearchOptions = { caseSensitive: false, accentSensitive: false, partialWords: false }

describe('search worker context cache', () => {
  it('separates untagged and Strongs-tagged copies of strongsFile editions like LSG', () => {
    const plainBible: Bible = { id: 'LSG', books: { John: [[], [], Array.from({ length: 16 }, () => 'Car Dieu a tant aimé le monde.')] } }
    const taggedBible: Bible = { id: 'LSG', books: { John: [[], [], Array.from({ length: 16 }, () => 'Car Dieu a tant {aimé|G25} le monde.')] } }

    // First search (plain words) caches untagged LSG contexts.
    const plainCtx = contexts(plainBible, O, false)
    const matchG25 = compile(parseQuery('G25').node!, O)
    expect(matchG25(plainCtx[BOOK_INDEX.John][2][15])).toBe(false)

    // Follow-up Strong's search loads LSG.strongs.json and must not hit the stale untagged cache.
    const taggedCtx = contexts(taggedBible, O, true)
    expect(matchG25(taggedCtx[BOOK_INDEX.John][2][15])).toBe(true)
  })
})
