// Searches that found something (words with results, or a passage you went
// to), newest first. The reader's search and study mode's share them, so a
// search from one is one tap away in the other. Searches that found nothing
// are never kept.
export const RECENT = 'plain-bible:recent'
const KEEP = 8

export function loadRecent(): string[] {
  try { const x = JSON.parse(localStorage.getItem(RECENT) || '[]'); return Array.isArray(x) ? x.filter(s => typeof s === 'string') : [] } catch { return [] }
}

export function rememberSearch(q: string) {
  q = q.trim()
  if (!q) return
  const key = q.toLowerCase()
  const list = [q, ...loadRecent().filter(x => x.toLowerCase() !== key)].slice(0, KEEP)
  try { localStorage.setItem(RECENT, JSON.stringify(list)) } catch { /* private mode */ }
}

export function clearRecent() { try { localStorage.removeItem(RECENT) } catch { /* ignore */ } }
