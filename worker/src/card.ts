// Verse pictures for shared links' cards. On a Mac or computer, the app draws
// the verse as a wide picture and sends it here once; the share page
// (share.ts) names it as the link's picture, so Facebook, X and WhatsApp show
// the verse itself. Nothing is drawn here: the free plan's few milliseconds
// per request are far too few to draw a picture, but plenty to keep one.
//
// A picture is named by its own fingerprint, so a link always shows the very
// picture its sharer sent: nobody can put another picture in its place.

export const CARD_W = 1200
export const CARD_H = 630
export const CARD_MAX = 600_000
export const CARD_ID = /^[a-f0-9]{32}$/

const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** A valid PNG of exactly the card's size, ending cleanly at IEND with no trailing data. */
export function isCard(b: Uint8Array) {
  if (b.length < 33 || b.length > CARD_MAX) return false
  if (!SIG.every((x, i) => b[i] === x)) return false
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  // First chunk must be 13-byte IHDR with exact card dimensions.
  if (v.getUint32(8) !== 13 || String.fromCharCode(b[12], b[13], b[14], b[15]) !== 'IHDR') return false
  if (v.getUint32(16) !== CARD_W || v.getUint32(20) !== CARD_H) return false
  // Walk chunks to confirm a clean IEND at EOF (rejects trailing polyglot payloads).
  let off = 8
  while (off + 12 <= b.length) {
    const len = v.getUint32(off)
    const type = String.fromCharCode(b[off + 4], b[off + 5], b[off + 6], b[off + 7])
    const next = off + 12 + len
    if (next > b.length) return false
    if (type === 'IEND') return len === 0 && next === b.length
    off = next
  }
  return false
}

/** The picture's name: the start of its SHA-256, in hex. */
export async function cardId(b: Uint8Array) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', b))
  return [...h.slice(0, 16)].map(x => x.toString(16).padStart(2, '0')).join('')
}
