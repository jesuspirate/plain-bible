// Sharing a note you wrote (or a bookmark, with no note), with the verses it's on: the note, then the
// verses, where they're from and a link that opens them in the reader's own
// Bible. Out to any app (the phone's share sheet), or copied where there's
// no share sheet, or with a circle when you're in one.
import { useState } from 'preact/hooks'
import { Bible } from './lib/data'
import { bookName } from './lib/books'
import { verseRanges } from './lib/refs'
import { plain } from './lib/text'
import { canShare, copyText, share, shareLink } from './lib/native'
import { tally } from './lib/tally'
import { toStandard } from './lib/versification'
import { canShareInCircles as inCircles, sharedPath, shareWithCircle } from './state'
import { CircleIcon, CopyIcon, ShareIcon } from './icons'
import { t } from './i18n'

export interface NoteToShare {
  book: string; chapter: number; verses: number[]; version: string; bible?: Bible
}

/** The verses' words: one verse plain, several each with its number. */
export function verseWords({ book, chapter, verses, bible }: NoteToShare) {
  const raw = (v: number) => bible?.books[book]?.[chapter - 1]?.[v - 1]
  return verses.length === 1
    ? plain(raw(verses[0]) ?? '')
    : verses.map(v => { const r = raw(v); return r ? `${v} ${plain(r)}` : '' }).filter(Boolean).join(' ')
}

/** What goes out: the note, a blank line, the verses, the reference and
 *  the link (numbered as everyone numbers it, to open in their Bible). */
export function noteShareText(note: string, n: NoteToShare) {
  const std = toStandard(n.bible, { book: n.book, chapter: n.chapter, verses: n.verses })
  const link = shareLink(`#/${sharedPath(n.version, std.book, std.chapter, Math.min(...std.verses), Math.max(...std.verses))}`)
  const words = verseWords(n)
  const ref = `${bookName(n.book)} ${n.chapter}:${verseRanges(n.verses)} (${n.version})`
  return `${note.trim() ? `${note.trim()}\n\n` : ''}${words ? `${words}\n` : ''}${ref}\n${link}`
}

/** Out of the app: the share sheet, or the clipboard where there's none.
 *  Must run straight from a tap (a share sheet opens only then). */
export async function sendNoteOut(note: string, n: NoteToShare): Promise<'shared' | 'copied' | 'failed'> {
  return sendTextOut(noteShareText(note, n))
}

/** Any text out of the app (a study page, say): the share sheet, or copied. */
export async function sendTextOut(text: string): Promise<'shared' | 'copied' | 'failed'> {
  tally('sh')
  if (canShare) { await share({ text }); return 'shared' }
  try { await copyText(text); return 'copied' } catch { return 'failed' }
}

/** What to say after: nothing once shared, else copied or not. */
export const afterOut = (r: 'shared' | 'copied' | 'failed') => r === 'shared' ? '' : r === 'copied' ? t('Copied') : t('Copy failed')

export function sendNoteToCircle(note: string, n: NoteToShare) {
  const text = n.verses.map(v => plain(n.bible?.books[n.book]?.[n.chapter - 1]?.[v - 1] ?? '')).filter(Boolean).join(' ')
  shareWithCircle({ verse: { book: n.book, chapter: n.chapter, verses: n.verses }, version: n.version, text, ...(note.trim() ? { note: note.trim() } : {}) })
}

/** Share a note: with a circle or out to other apps. Not in a circle,
 *  Share goes straight out, so this card is only for when there's a choice;
 *  `onClose` after a choice, or Cancel. */
export function NoteShareCard({ note, what, onClose }: { note: string; what: NoteToShare; onClose: () => void }) {
  const [msg, setMsg] = useState('')
  const ref = `${bookName(what.book)} ${what.chapter}:${verseRanges(what.verses)}`
  return (
    <div class="confirm-card note-share" role="alertdialog" aria-labelledby="note-share-title">
      <p id="note-share-title" class="confirm-title"><strong>{t('Share {ref}', { ref })}</strong></p>
      <div class="confirm-buttons">
        <button onClick={() => { sendNoteToCircle(note, what); onClose() }}><CircleIcon size={22} /> {t('With a circle')}</button>
        <button onClick={() => sendNoteOut(note, what).then(r => r === 'shared' ? onClose() : setMsg(r === 'copied' ? t('Copied') : t('Copy failed')))}>
          {canShare ? <><ShareIcon size={20} /> {t('Other apps')}</> : <><CopyIcon size={20} /> {t('Copy')}</>}</button>
        <button onClick={onClose}>{msg ? t('Done') : t('Cancel')}</button>
      </div>
      {msg && <p class="muted small" role="status">{msg}</p>}
    </div>
  )
}

/** The Share button's tap: in a circle, ask where; otherwise straight out. */
export function startNoteShare(note: string, what: NoteToShare, ask: () => void, said: (msg: string) => void) {
  if (inCircles()) return ask()
  sendNoteOut(note, what).then(r => { if (r !== 'shared') said(r === 'copied' ? t('Copied') : t('Copy failed')) })
}
