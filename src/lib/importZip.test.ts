import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { expect, it } from 'vitest'

// Settings → Your data opens any .zip a person picks (src/import.tsx).

it('refuses a broken .zip that claims far more files than it holds', () => {
  // Only a zip64 ending, no files: it says a million (fflate 0.8.3 went
  // through them one by one; the most it can say, four billion, froze the page).
  const zip = new Uint8Array(98), v = new DataView(zip.buffer)
  v.setUint32(0, 0x06064b50, true); v.setUint32(32, 1_000_000, true); v.setUint32(48, 98, true)
  v.setUint32(56, 0x07064b50, true)
  v.setUint32(76, 0x06054b50, true); v.setUint16(84, 1, true)
  expect(() => unzipSync(zip)).toThrow('invalid zip data')
})

it('still opens a .zip made as Download everything makes it', () => {
  const audio = Uint8Array.from({ length: 5000 }, (_, i) => i * 7 % 256)
  const text = '{"n":"Déjà « vu » 🙏"}' + ' '.repeat(200_000)
  const back = unzipSync(zipSync({ 'prayers/a.m4a': [audio, { level: 0 }], 'b.json': strToU8(text), 'empty.txt': new Uint8Array(0) }, { level: 6 }))
  expect(Object.keys(back).sort()).toEqual(['b.json', 'empty.txt', 'prayers/a.m4a'])
  expect(back['prayers/a.m4a']).toEqual(audio)
  expect(strFromU8(back['b.json'])).toBe(text)
  expect(back['empty.txt']).toHaveLength(0)
})
