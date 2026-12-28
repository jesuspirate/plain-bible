// The choices under Font and layout and Audio, in one place: the Settings
// pages and the lists that open beside the Settings button (settingslists.tsx)
// offer the same ones, in the same words.
import { Settings, useApp } from './state'
import { UNFOLDED, UPRIGHT, useWide } from './lib/spread'
import { useRecording } from './lib/recordMode'
import { t } from './i18n'

type Pick<K extends keyof Settings> = [Settings[K], string][]

export const layouts = (): Pick<'layout'> => [['verses', t('One verse per line')], ['paragraph', t('Paragraph')]]
export const verseNumberSizes = (): Pick<'verseNumbers'> => [['small', t('Small')], ['medium', t('Medium')], ['large', t('Large')]]
export const highlightLooks = (): Pick<'highlight'> => [['marker', t('Marker')], ['text', t('Colored text')], ['block', t('Block')]]
export const turns = (): Pick<'turn'> => [['stack', t('Stack')], ['slide', t('Side by side')], ['off', t('None')]]
export const spreads = (): Pick<'spread'> => [['double', t('Two pages')], ['single', t('One page')]]
export const follows = (): Pick<'follow'> => [['words', t('Word by word')], ['verse', t('Verse by verse')]]
export const overHighlights = (): Pick<'overHl'> => [['soft', t('Soft')], ['deeper', t('Deeper')], ['underline', t('Underline')]]

/** Which of the page-turning choices this screen has. */
export function usePages() {
  const { settings } = useApp()
  // The open book is showing now (see Reader): then the page turns like a
  // book, and Chapter turn does nothing, so it's left out until one page is used.
  const wide = useWide(settings.spreadUpright), recording = useRecording()
  // A tablet, whichever way it is held now: the choice for upright shows on its side too.
  const tablet = matchMedia('(hover: none)').matches && Math.min(screen.width, screen.height) >= 700
  const bigScreen = tablet || matchMedia(`(min-width: 1000px), ${UNFOLDED}, ${UPRIGHT}`).matches
  const bookOn = wide && settings.spread !== 'single' && (recording.on || !settings.parallel.some(id => id !== settings.version))
  return { tablet, bigScreen, bookOn }
}
