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

  private followers() { return this.state.getWebSockets().filter(ws => !this.isHost(ws) && !this.isScreen(ws)) }
  private isHost(ws: WebSocket) { return (ws.deserializeAttachment() as { host?: boolean } | null)?.host === true }
  /** A church screen: shows the count too, and isn't counted as a person. */
  private isScreen(ws: WebSocket) { return (ws.deserializeAttachment() as { screen?: boolean } | null)?.screen === true }
  private send(ws: WebSocket, msg: unknown) { try { ws.send(JSON.stringify(msg)) } catch { /* gone */ } }
  private tellHosts(gone?: WebSocket) {
    const n = this.followers().filter(ws => ws !== gone).length
    for (const ws of this.state.getWebSockets()) if (this.isHost(ws) || this.isScreen(ws)) this.send(ws, { n })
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
      // Everyone but the preacher: phones and church screens.
      for (const ws of this.state.getWebSockets()) if (!this.isHost(ws)) this.send(ws, { now: next.now, shown: next.shown })
      return reply({ ok: true, n: this.followers().length, ends: endsAt(next) })
    }
    if (action === 'check') return reply({ ok: true })
    if (action === 'count') return reply({ n: this.followers().length, ends: endsAt(r), now: r.now, shown: r.shown })
    if (action === 'end') { await this.end(r); return reply({ ok: true }) }
    return reply({ error: 'Not found' }, 404)
  }

  // The preacher's own socket says it's the preacher with the room key, so the
  // key never sits in an address.
  async webSocketMessage(ws: WebSocket, msg: string | ArrayBuffer) {
    if (typeof msg !== 'string' || msg.length > 200) return
    let m: { key?: unknown; screen?: unknown }
    try { m = JSON.parse(msg) } catch { return }
    if (m.key === 'ping') return
    if (m.screen === true) {
      ws.serializeAttachment({ screen: true })
      this.tellHosts()
      return
    }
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

// ---- church screens ------------------------------------------------------------
// A TV or projector opens /#/tv and shows 4 digits for a while. The preacher
// types them once (Add a screen) and gets the screen's key; from then on each
// new sermon from that device goes up on that screen by itself. The screen
// learns only room codes, which are public anyway.

export const PAIR_MS = 30 * 60_000
export const SCREEN_IDLE_MS = 90 * 24 * 3600_000

interface Screen { key: string; room?: string; v?: string[]; last: number }

/** Bibles named for a screen: one or two catalog ids. */
export function cleanVersions(x: unknown): string[] | null {
  if (!Array.isArray(x) || x.length < 1 || x.length > 2) return null
  return x.every(v => typeof v === 'string' && /^[A-Za-z0-9_-]{2,24}$/.test(v)) ? x as string[] : null
}

export class LiveScreen implements DurableObject {
  constructor(private state: DurableObjectState) {}
  private send(ws: WebSocket, msg: unknown) { try { ws.send(JSON.stringify(msg)) } catch { /* gone */ } }

  async fetch(req: Request): Promise<Response> {
    const action = new URL(req.url).pathname.slice(1)
    const s = await this.state.storage.get<Screen>('screen')
    if (action === 'ws') {
      if (req.headers.get('Upgrade') !== 'websocket') return reply({ error: 'Expected a WebSocket' }, 426)
      if (!s) return reply({ error: 'Not found' }, 404)
      const { 0: client, 1: server } = new WebSocketPair()
      this.state.acceptWebSocket(server)
      this.send(server, { room: s.room ?? null, v: s.v ?? null })
      return new Response(null, { status: 101, webSocket: client })
    }
    const body = await req.json<{ key?: string; room?: string; v?: unknown }>().catch(() => ({} as { key?: string; room?: string; v?: unknown }))
    if (action === 'init') {
      if (s || typeof body.key !== 'string') return reply({ error: 'busy' }, 409)
      await this.state.storage.put('screen', { key: await sha256(body.key), last: Date.now() })
      await this.state.storage.setAlarm(Date.now() + SCREEN_IDLE_MS)
      return reply({ ok: true })
    }
    if (!s) return reply({ error: 'Not found' }, 404)
    if (action === 'check') return typeof body.key === 'string' && sameText(await sha256(body.key), s.key) ? reply({ ok: true }) : reply({ error: 'Not your screen' }, 403)
    if (action === 'show') {
      if (typeof body.key !== 'string' || !sameText(await sha256(body.key), s.key)) return reply({ error: 'Not your screen' }, 403)
      // A preacher's lasting link (same kind of object) points at a room with no Bibles of its own.
      const v = body.v === undefined ? s.v ?? null : cleanVersions(body.v)
      if ((body.v !== undefined && !v) || typeof body.room !== 'string' || !LIVE_CODE.test(body.room)) return reply({ error: 'Bad request' }, 400)
      const next: Screen = { ...s, room: body.room, ...(v ? { v } : {}), last: Date.now() }
      await this.state.storage.put('screen', next)
      await this.state.storage.setAlarm(Date.now() + SCREEN_IDLE_MS)
      for (const ws of this.state.getWebSockets()) this.send(ws, { room: next.room, v: next.v })
      return reply({ ok: true })
    }
    return reply({ error: 'Not found' }, 404)
  }
  async webSocketMessage() { /* pings */ }
  async alarm() {
    const s = await this.state.storage.get<Screen>('screen')
    if (s && Date.now() - s.last < SCREEN_IDLE_MS) { await this.state.storage.setAlarm(s.last + SCREEN_IDLE_MS); return }
    for (const ws of this.state.getWebSockets()) try { ws.close(1000, 'gone') } catch { /* gone */ }
    await this.state.storage.deleteAll()
  }
}

/** The 4 digits a screen shows while waiting to be added: which screen they
 *  are, for half an hour, then forgotten. */
export class LivePair implements DurableObject {
  constructor(private state: DurableObjectState) {}
  async fetch(req: Request): Promise<Response> {
    const action = new URL(req.url).pathname.slice(1)
    const body = await req.json<{ handle?: string; key?: string }>().catch(() => ({} as { handle?: string; key?: string }))
    const p = await this.state.storage.get<{ handle: string; key: string; until: number }>('pair')
    const live = p && p.until > Date.now() ? p : undefined
    if (action === 'claim') {
      if (live || typeof body.handle !== 'string' || typeof body.key !== 'string') return reply({ error: 'busy' }, 409)
      const until = Date.now() + PAIR_MS
      await this.state.storage.put('pair', { handle: body.handle, key: body.key, until })
      await this.state.storage.setAlarm(until)
      return reply({ ok: true, until })
    }
    if (action === 'take') {
      if (!live) return reply({ error: 'Not found' }, 404)
      await this.state.storage.deleteAll()
      return reply({ handle: live.handle, key: live.key })
    }
    return reply({ error: 'Not found' }, 404)
  }
  async alarm() { await this.state.storage.deleteAll() }
}

export const SCREEN_HANDLE = /^[A-Za-z0-9_-]{16,40}$/
