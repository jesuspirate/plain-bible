// The donor's badge: a gold medal with the app's lamp, drawn on the device
// (canvas), so nothing about the giver ever leaves it. 1080×1350, the
// tallest a Facebook or Instagram feed shows whole, and fine for X and stories.
import { fit, wrap } from '../src/lib/versePicture'

export const BADGE_W = 1080
export const BADGE_H = 1350

type Look = { bg: string; text: string; muted: string; accent: string; line: string; glow: string }
export const LOOKS: Record<'light' | 'sepia' | 'dark', Look> = {
  light: { bg: '#faf8f3', text: '#22211f', muted: '#57534c', accent: '#7a4b1e', line: '#e4dfd4', glow: 'rgba(255,236,190,.75)' },
  sepia: { bg: '#f4ecd8', text: '#3b2f22', muted: '#5e503d', accent: '#7a4b1e', line: '#e0d3b6', glow: 'rgba(255,228,170,.75)' },
  dark: { bg: '#16161a', text: '#e6e3dc', muted: '#b4afa4', accent: '#e0a96d', line: '#2f2f36', glow: 'rgba(224,169,109,.28)' },
}

// The app's lamp (public/icon.svg), on a 512 square.
const FLAME = 'M272.1 72C264.9 115.2 303.8 144 321 180C336.9 213.1 332.6 256.3 306.6 280.8C292.2 295.2 276.4 302.4 257.7 302.4C217.4 302.4 191.4 272.2 191.4 236.2C191.4 201.6 213 177.1 231.8 157C251.9 135.4 269.2 110.9 272.1 72Z'
const WICK = 'M264.9 185.8C270.6 210.2 290.8 223.2 290.8 249.1C290.8 269.3 276.4 283.7 257.7 283.7C239 283.7 224.6 269.3 224.6 250.6C224.6 226.1 249 213.1 264.9 185.8Z'
const BOWL = 'M104 326H408C408 390 340 436 256 436C172 436 104 390 104 326Z'

export type Badge = {
  /** "I help keep the lamp lit." */ line: string
  /** "Supporter", on the ribbon. */ role: string
  /** "A quiet Bible, free for everyone." */ foot: string
  /** The giver's name, if they typed one. */ name?: string
  year: number
  look: keyof typeof LOOKS
  rtl?: boolean
}

export async function drawBadge(b: Badge): Promise<HTMLCanvasElement> {
  const look = LOOKS[b.look]
  const css = getComputedStyle(document.documentElement)
  const serif = css.getPropertyValue('--serif').trim() || 'Georgia, serif'
  const sans = css.getPropertyValue('--sans').trim() || 'system-ui, sans-serif'
  const all = b.line + b.role + b.foot + (b.name ?? '')
  await Promise.all([`500 60px ${serif}`, `italic 500 44px ${serif}`, `800 34px ${sans}`, `600 30px ${sans}`]
    .map(f => document.fonts?.load(f, all).catch(() => {})))

  const W = BADGE_W, H = BADGE_H
  const canvas = document.createElement('canvas')
  canvas.width = W; canvas.height = H
  const x = canvas.getContext('2d')!
  x.fillStyle = look.bg; x.fillRect(0, 0, W, H)

  const cx = W / 2, cy = 520, R = 318
  // A warm light around the medal, as if the lamp lit the page.
  const halo = x.createRadialGradient(cx, cy, R * .5, cx, cy, R * 1.75)
  // Fades to the same color, unseen: a fade to transparent black greys the page on the way.
  halo.addColorStop(0, look.glow); halo.addColorStop(1, look.glow.replace(/[\d.]+\)$/, '0)'))
  x.fillStyle = halo; x.fillRect(0, 0, W, H)
  // A quiet frame.
  x.strokeStyle = look.line; x.lineWidth = 3
  x.beginPath(); roundRect(x, 40, 40, W - 80, H - 80, 36); x.stroke()

  // ---- the medal: a gold ring, its words around it, a dark disc with the lamp ----
  x.save()
  x.shadowColor = 'rgba(60,35,5,.35)'; x.shadowBlur = 40; x.shadowOffsetY = 14
  const gold = x.createLinearGradient(cx - R, cy - R, cx + R, cy + R)
  gold.addColorStop(0, '#f8e1a8'); gold.addColorStop(.35, '#e2b062'); gold.addColorStop(.65, '#b9833c'); gold.addColorStop(1, '#f0cd85')
  x.fillStyle = gold; x.beginPath(); x.arc(cx, cy, R, 0, Math.PI * 2); x.fill()
  x.restore()
  x.strokeStyle = 'rgba(90,55,15,.55)'; x.lineWidth = 3
  for (const r of [R - 10, R - 74]) { x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.stroke() }
  const inner = R - 80
  const disc = x.createRadialGradient(cx, cy - inner * .35, inner * .1, cx, cy, inner)
  disc.addColorStop(0, '#3a2f24'); disc.addColorStop(1, '#17140f')
  x.fillStyle = disc; x.beginPath(); x.arc(cx, cy, inner, 0, Math.PI * 2); x.fill()

  // Around the ring: the app's name, in its own letters
  // (never translated: letters bent round a circle only work for Latin ones).
  ringText(x, '✦   MY QUIET BIBLE   ✦', cx, cy, R - 42, `800 36px ${sans}`, '#4a2c0c', 210)

  // The lamp, lit.
  const lampGlow = x.createRadialGradient(cx, cy - 60, 10, cx, cy - 60, inner * .9)
  lampGlow.addColorStop(0, 'rgba(242,181,106,.55)'); lampGlow.addColorStop(1, 'rgba(242,181,106,0)')
  x.fillStyle = lampGlow; x.beginPath(); x.arc(cx, cy, inner, 0, Math.PI * 2); x.fill()
  const s = 390 / 512
  x.save(); x.translate(cx - 256 * s, cy - 256 * s - 18); x.scale(s, s)
  x.fillStyle = '#f2b56a'; x.shadowColor = 'rgba(242,181,106,.9)'; x.shadowBlur = 60; x.fill(new Path2D(FLAME))
  x.shadowBlur = 0; x.fillStyle = '#2a221a'; x.fill(new Path2D(WICK))
  x.fillStyle = '#f4ecd8'; x.fill(new Path2D(BOWL))
  x.restore()

  // The ribbon across the bottom of the medal, with the giver's role.
  x.direction = b.rtl ? 'rtl' : 'ltr'
  x.font = `800 40px ${sans}`
  // The year goes on the ribbon, beside the role.
  const role = b.role.toLocaleUpperCase() + ' · ' + b.year
  const rw = Math.min(Math.max(x.measureText(role).width + 140, 420), W - 200), rh = 96, ry = cy + R - 70
  x.save()
  x.shadowColor = 'rgba(40,20,0,.35)'; x.shadowBlur = 18; x.shadowOffsetY = 8
  const tail = 46, notch = 24
  x.fillStyle = '#5c3712'
  for (const side of [-1, 1]) {
    const ex = cx + side * (rw / 2 + tail)
    x.beginPath()
    x.moveTo(cx + side * (rw / 2 - 20), ry + 18); x.lineTo(ex, ry + 18); x.lineTo(ex - side * notch, ry + 18 + rh / 2); x.lineTo(ex, ry + 18 + rh)
    x.lineTo(cx + side * (rw / 2 - 20), ry + 18 + rh); x.closePath(); x.fill()
  }
  const rib = x.createLinearGradient(0, ry, 0, ry + rh)
  rib.addColorStop(0, '#9a6226'); rib.addColorStop(1, '#6f4216')
  x.fillStyle = rib; x.beginPath(); roundRect(x, cx - rw / 2, ry, rw, rh, 10); x.fill()
  x.restore()
  x.fillStyle = '#fbefd3'; x.textAlign = 'center'; x.textBaseline = 'middle'
  x.fillText(role, cx, ry + rh / 2 + 2, rw - 60)

  // ---- the words under the medal ----
  const maxW = W - 220
  x.textBaseline = 'alphabetic'
  const measureAt = (size: number) => { x.font = `500 ${size}px ${serif}`; return (t: string) => x.measureText(t).width }
  const { size, lines } = fit(measureAt, b.line, maxW, () => b.name ? 150 : 210, 72, 40)
  // The words and the name, in the middle of the room under the ribbon.
  const block = lines.length * size * 1.15 + (b.name ? 84 : 0)
  let y = ry + rh + 18 + (H - 190 - (ry + rh + 18) - block) / 2 - size * .2
  x.fillStyle = look.text; x.font = `500 ${size}px ${serif}`
  for (const l of lines) { y += size * 1.15; x.fillText(l, cx, y) }
  if (b.name) {
    y += 84
    x.fillStyle = look.accent; x.font = `italic 500 48px ${serif}`
    x.fillText(b.name, cx, y, maxW)
  }
  x.fillStyle = look.muted; x.font = `500 30px ${sans}`
  const foot = wrap(t => x.measureText(t).width, b.foot, maxW)
  let fy = H - 140 - (foot.length - 1) * 40
  for (const l of foot) { x.fillText(l, cx, fy); fy += 40 }
  x.direction = 'ltr'
  x.fillStyle = look.accent; x.font = `700 32px ${sans}`
  x.fillText('myquietbible.com', cx, H - 86)
  return canvas
}

/** Letters set round a circle, clockwise, centered on the top, spread over
 *  `arc` degrees (the ribbon covers the bottom). */
function ringText(x: CanvasRenderingContext2D, text: string, cx: number, cy: number, r: number, font: string, color: string, arc: number) {
  x.save()
  x.font = font; x.fillStyle = color; x.textAlign = 'center'; x.textBaseline = 'middle'
  const chars = Array.from(text)
  const widths = chars.map(c => x.measureText(c).width)
  const total = widths.reduce((a, w) => a + w, 0)
  const span = arc * Math.PI / 180
  const extra = Math.max(0, (span * r - total) / chars.length)
  let a = -Math.PI / 2 - (total + extra * chars.length) / r / 2
  chars.forEach((c, i) => {
    const step = (widths[i] + extra) / r
    a += step / 2
    x.save(); x.translate(cx + r * Math.cos(a), cy + r * Math.sin(a)); x.rotate(a + Math.PI / 2)
    x.fillText(c, 0, 0); x.restore()
    a += step / 2
  })
  x.restore()
}

function roundRect(x: CanvasRenderingContext2D, l: number, t: number, w: number, h: number, r: number) {
  if (x.roundRect) { x.roundRect(l, t, w, h, r); return }
  x.moveTo(l + r, t); x.arcTo(l + w, t, l + w, t + h, r); x.arcTo(l + w, t + h, l, t + h, r)
  x.arcTo(l, t + h, l, t, r); x.arcTo(l, t, l + w, t, r); x.closePath()
}
