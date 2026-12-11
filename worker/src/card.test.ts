import { describe, expect, it } from 'vitest'
import { CARD_ID, cardId, isCard } from './card'

function png(w: number, h: number, extra = 100) {
  const b = new Uint8Array(33 + 12 + extra + 12)
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82])
  const v = new DataView(b.buffer); v.setUint32(16, w); v.setUint32(20, h)
  // IDAT chunk with `extra` bytes, followed by IEND
  v.setUint32(33, extra); b.set([73, 68, 65, 84], 37)
  const end = 33 + 12 + extra
  b.set([0, 0, 0, 0, 73, 69, 78, 68, 0xae, 0x42, 0x60, 0x82], end)
  return b
}

describe('verse card pictures', () => {
  it('takes a PNG of the card size', () => expect(isCard(png(1200, 630))).toBe(true))
  it('refuses another size', () => expect(isCard(png(1080, 1350))).toBe(false))
  it('refuses what is not a PNG', () => {
    const b = png(1200, 630); b[1] = 0
    expect(isCard(b)).toBe(false)
  })
  it('refuses trailing bytes after IEND', () => {
    const base = png(1200, 630)
    const poly = new Uint8Array(base.length + 10)
    poly.set(base)
    poly.set([0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e], base.length)
    expect(isCard(poly)).toBe(false)
  })
  it('refuses truncated PNG without IEND', () => {
    const base = png(1200, 630)
    expect(isCard(base.subarray(0, base.length - 12))).toBe(false)
  })
  it('refuses a picture too big', () => expect(isCard(png(1200, 630, 700_000))).toBe(false))
  it('names a picture by its fingerprint', async () => {
    const a = await cardId(png(1200, 630)), b = await cardId(png(1200, 630, 101))
    expect(a).toMatch(CARD_ID)
    expect(a).not.toBe(b)
    expect(await cardId(png(1200, 630))).toBe(a)
  })
})
