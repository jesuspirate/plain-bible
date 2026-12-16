// Cloudflare refuses fetch(..., { redirect: 'error' }) with a TypeError
// before anything is sent. Used for the push services, it silenced every
// circle notification from Dec 10 to Dec 16 2026. Only 'follow' or 'manual'.
import { describe, expect, it } from 'vitest'

type Entry = { name: string; isDirectory(): boolean }
const node = (name: string) => import(name)
const fs = await node('node:fs') as { readdirSync(d: string, o: { withFileTypes: true }): Entry[]; readFileSync(f: string, e: 'utf8'): string }
const at = (import.meta as unknown as { url: string }).url
const here = new URL('.', at).pathname
const roots = [here, new URL('../../scripts/', at).pathname]
const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e: Entry) =>
  e.isDirectory() ? (e.name === 'node_modules' ? [] : files(dir + e.name + '/'))
    : /\.(ts|js|mjs)$/.test(e.name) && !e.name.endsWith('.test.ts') ? [dir + e.name] : [])

describe('fetch redirect setting', () => {
  it('never asks Cloudflare for redirect "error"', () => {
    const bad = roots.flatMap(files).filter(f => /redirect\s*:\s*['"]error['"]/.test(fs.readFileSync(f, 'utf8')))
    expect(bad).toEqual([])
  })
})
