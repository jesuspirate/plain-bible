// A stretch of silence on a loop, made in memory (nothing downloaded).
//
// On Android, while the phone's own voice reads (a Bible with no recording),
// a page with no sound of its own playing is put to sleep soon after the
// screen locks: the verse being spoken finishes, and the next one never
// comes. Playing this silence alongside keeps the page awake for the next
// verse and chapter, and puts the chapter with play and pause on the lock
// screen. (The iPhone app does the same in ios/QuietBible/SpeechBridge.swift.)
let el: HTMLAudioElement | undefined
let url = ''

function silence() {
  if (url) return url
  const rate = 8000, n = rate * 20, b = new Uint8Array(44 + n), v = new DataView(b.buffer)
  const str = (at: number, s: string) => { for (let i = 0; i < s.length; i++) b[at + i] = s.charCodeAt(i) }
  str(0, 'RIFF'); v.setUint32(4, 36 + n, true); str(8, 'WAVE'); str(12, 'fmt ')
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true)
  str(36, 'data'); v.setUint32(40, n, true); b.fill(128, 44)
  return url = URL.createObjectURL(new Blob([b], { type: 'audio/wav' }))
}

/** 'play' while the voice reads, 'pause' while it waits, 'stop' when reading aloud ends. */
export function keepAwake(want: 'play' | 'pause' | 'stop') {
  if (typeof Audio === 'undefined') return
  if (want === 'play') {
    if (!el) { el = new Audio(); el.loop = true }
    if (!el.src) el.src = silence()
    if (el.paused) el.play().catch(() => { /* not allowed yet: the next tap starts it */ })
  } else if (el) {
    if (!el.paused) el.pause()
    if (want === 'stop' && el.src) { el.removeAttribute('src'); el.load() }
  }
}
