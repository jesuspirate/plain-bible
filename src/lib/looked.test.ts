import { beforeEach, describe, expect, it } from 'vitest'
import { lookedFor, lookedSince, paidName, unlooked } from './looked'

const store = new Map<string, string>()
;(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) }

describe('looked', () => {
  beforeEach(() => store.clear())
  it('knows the paid Bibles by the names people type', () => {
    expect(paidName('NIV')).toBe('niv')
    expect(paidName(' n.k.j.v ')).toBe('nkjv')
    expect(paidName('The Message')).toBe('msg')
    expect(paidName('Segond 21')).toBe('s21')
    expect(paidName('Bible de Jérusalem')).toBe('jerusalem')
    expect(paidName('RVR 1960')).toBe('rvr1960')
  })
  it('never counts a name we have, a part of a name, or anything else', () => {
    for (const x of ['kjv', 'bsb', 'ni', 'nk', 'lsg', 'john 3:16', '', 'french']) expect(paidName(x)).toBeUndefined()
  })
  it('keeps each once, and starts again once told', () => {
    lookedFor('niv'); lookedFor('NIV'); lookedFor('esv'); lookedFor('hello')
    const sent = lookedSince()
    expect(sent).toEqual(['niv', 'esv'])
    lookedFor('nlt')
    unlooked(sent)
    expect(lookedSince()).toEqual(['nlt'])
  })
})
