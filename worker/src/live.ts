// Live sermons: a preacher moves through passages and everyone following
// sees their own Bible go there. One small room per sermon, found by a
// 4-digit code. Only references travel (book, chapter, verses), never words
// or notes, and nobody following is named or counted by anything but a
// number. A room forgets everything when it ends: when the preacher ends
// it, after 90 quiet minutes, or 8 hours after it started.
//
// Phones following hold a WebSocket to the room (hibernating, so a room
// with nobody moving costs nothing); the preacher moves with plain POSTs.

/** A passage, in KJV numbering like every verse that crosses between people. */
export interface LivePassage { b: string; c: number; f?: number; t?: number }

export const QUIET_MS = 90 * 60_000
export const LONGEST_MS = 8 * 3600_000
export const SHOWN_MAX = 200

interface Room {
  owner: string
  key: string // sha-256 of the preacher's room key
  started: number
  last: number
  now: LivePassage | null
  shown: LivePassage[]
}

/** A passage as sent, or null when it isn't one. */
export function cleanPassage(x: unknown): LivePassage | null {
  if (!x || typeof x !== 'object') return null
  const p = x as Record<string, unknown>
  const int = (v: unknown, max: number) => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max
  if (typeof p.b !== 'string' || !/^[1-4]?[A-Za-z]{2,12}$/.test(p.b) || !int(p.c, 200)) return null
  const out: LivePassage = { b: p.b, c: p.c as number }
  if (p.f !== undefined) {
    if (!int(p.f, 250)) return null
    out.f = p.f as number
    out.t = p.t !== undefined && int(p.t, 250) && (p.t as number) >= out.f ? p.t as number : out.f
  }
  return out
}

const same = (a: LivePassage | null, b: LivePassage) => !!a && a.b === b.b && a.c === b.c && a.f === b.f && a.t === b.t

/** What a room remembers after one more passage is shown. */
export function afterShow(room: Room, p: LivePassage, now: number): Room {
  const last = room.shown[room.shown.length - 1]
  const shown = last && same(last, p) ? room.shown : [...room.shown, p].slice(-SHOWN_MAX)
  return { ...room, now: p, shown, last: now }
}

/** When a room ends by itself, with no more moves. */
export const endsAt = (room: Pick<Room, 'started' | 'last'>) => Math.min(room.last + QUIET_MS, room.started + LONGEST_MS)

async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('')
}
function sameText(a: string, b: string) {
  if (a.length !== b.length) return false
  let x = 0
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return x === 0
}
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

export class LiveRoom implements DurableObject {
  constructor(private state: DurableObjectState) {}

  private async room(): Promise<Room | null> {
    const r = await this.state.storage.get<Room>('room')
    if (!r) return null
    if (Date.now() >= endsAt(r)) { await this.end(r); return null }
    return r
  }

  private followers() { return this.state.getWebSockets().filter(ws => !this.isHost(ws)) }
  private isHost(ws: WebSocket) { return (ws.deserializeAttachment() as { host?: boolean } | null)?.host === true }
  private send(ws: WebSocket, msg: unknown) { try { ws.send(JSON.stringify(msg)) } catch { /* gone */ } }
  private tellHosts(gone?: WebSocket) {
    const n = this.followers().filter(ws => ws !== gone).length
    for (const ws of this.state.getWebSockets()) if (this.isHost(ws)) this.send(ws, { n })
  }

  private async end(r: Room | null) {
    for (const ws of this.state.getWebSockets()) {
      this.send(ws, { end: true, shown: r?.shown ?? [] })
      try { ws.close(1000, 'ended') } catch { /* gone */ }
    }
    await this.state.storage.deleteAll()
    await this.state.storage.deleteAlarm()
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url)
    const action = url.pathname.slice(1)
    if (action === 'ws') {
      if (req.headers.get('Upgrade') !== 'websocket') return reply({ error: 'Expected a WebSocket' }, 426)
      const r = await this.room()
      if (!r) return reply({ error: 'No sermon with that code right now' }, 404)
      const { 0: client, 1: server } = new WebSocketPair()
      this.state.acceptWebSocket(server)
      server.serializeAttachment({ host: false })
      this.send(server, { now: r.now, shown: r.shown })
      this.tellHosts()
      return new Response(null, { status: 101, webSocket: client })
    }
    if (action === 'claim') {
      const { owner, key } = await req.json<{ owner: string; key: string }>()
      if (await this.room()) return reply({ error: 'busy' }, 409)
      const now = Date.now()
      const r: Room = { owner, key: await sha256(key), started: now, last: now, now: null, shown: [] }
      await this.state.storage.put('room', r)
      await this.state.storage.setAlarm(endsAt(r))
      return reply({ ok: true, ends: endsAt(r) })
    }
    const r = await this.room()
    if (action === 'get') return r ? reply({ live: true, now: r.now, shown: r.shown }) : reply({ live: false }, 404)
    if (!r) return reply({ error: 'This sermon has ended' }, 410)
    const body = await req.json<{ key?: string; now?: unknown }>().catch(() => ({} as { key?: string; now?: unknown }))
    if (typeof body.key !== 'string' || !sameText(await sha256(body.key), r.key)) return reply({ error: 'Not your sermon' }, 403)
    if (action === 'show') {
      const p = cleanPassage(body.now)
      if (!p) return reply({ error: 'Bad passage' }, 400)
      const next = afterShow(r, p, Date.now())
      await this.state.storage.put('room', next)
      await this.state.storage.setAlarm(endsAt(next))
      for (const ws of this.followers()) this.send(ws, { now: next.now, shown: next.shown })
      return reply({ ok: true, n: this.followers().length, ends: endsAt(next) })
    }
    if (action === 'count') return reply({ n: this.followers().length, ends: endsAt(r), now: r.now, shown: r.shown })
    if (action === 'end') { await this.end(r); return reply({ ok: true }) }
    return reply({ error: 'Not found' }, 404)
  }

  // The preacher's own socket says it's the preacher with the room key, so the
  // key never sits in an address.
  async webSocketMessage(ws: WebSocket, msg: string | ArrayBuffer) {
    if (typeof msg !== 'string' || msg.length > 200) return
    let m: { key?: unknown }
    try { m = JSON.parse(msg) } catch { return }
    if (m.key === 'ping') return
    const r = await this.room()
    if (!r || typeof m.key !== 'string' || !sameText(await sha256(m.key), r.key)) return
    ws.serializeAttachment({ host: true })
    this.send(ws, { n: this.followers().length, ends: endsAt(r) })
  }
  async webSocketClose(ws: WebSocket) { this.tellHosts(ws) }
  async webSocketError(ws: WebSocket) { this.tellHosts(ws) }

  async alarm() {
    const r = await this.state.storage.get<Room>('room')
    if (!r) return
    if (Date.now() >= endsAt(r) - 1000) await this.end(r)
    else await this.state.storage.setAlarm(endsAt(r))
  }
}

/** Codes people type: four digits, never starting with 0 so none looks short. */
export const LIVE_CODE = /^[1-9]\d{3}$/
export const newCode = () => String(1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000))
