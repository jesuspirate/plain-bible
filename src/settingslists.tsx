// The lists that open while a mouse rests on the Settings button. The first
// has the main pages; resting on Font and layout or Audio opens a second list
// to its left, and resting there on Font, Layout… a third with the choices,
// so the hand goes down and left from the corner. A choice shows on the page
// at once and the lists stay, to try another. A click on a row that opens a
// list still goes to its page in Settings. Two steps past the button and no
// more: bigger things (Account, Extras, Language) open their page.
import type { ComponentChildren, Ref } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { FONTS, openSettings, openStudy, Settings, useApp } from './state'
import { BookmarkIcon, GlobeIcon, LayoutIcon, SpeakerIcon, StudyIcon } from './icons'
import { follows, highlightLooks, layouts, overHighlights, spreads, turns, usePages, verseNumberSizes } from './choices'
import { heading, Spot } from './lib/aim'
import { t } from './i18n'

const OPEN = 110 // resting on a row, not passing over it
const SWITCH = 180 // another list is open: the mouse may only have slipped
const REST = 320 // stopped on the way to the open list: it wants this row after all

/** Which row the mouse means, and which row's list is open. While a list is
 *  open its row stays the one, until the mouse rests on another or moves on
 *  in a way that doesn't lead to the list. */
function useRows() {
  const [at, setAt] = useState<{ hot?: string; open?: string }>({})
  const now = useRef(at)
  now.current = at
  const want = useRef<string>()
  const timer = useRef<number>()
  const trail = useRef<(Spot & { t: number })[]>([])
  const stop = () => { clearTimeout(timer.current); want.current = undefined }
  useEffect(() => stop, [])
  const arm = (ms: number) => {
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => { const k = want.current; want.current = undefined; setAt({ hot: k, open: k }) }, ms)
  }
  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return
    const list = e.currentTarget as HTMLElement, el = e.target as Element
    // In a list further on: it got there, whatever it crossed on the way.
    if (el.closest('.ppeek') !== list) { stop(); trail.current = []; return }
    const spot = { x: e.clientX, y: e.clientY, t: e.timeStamp }
    // Where it was a moment ago, for its direction (the last step alone shakes).
    const seen = trail.current.filter(p => spot.t - p.t < 160)
    const from = seen[0] ?? trail.current[trail.current.length - 1]
    trail.current = [...seen, spot]
    const sub = list.querySelector(':scope > .psub')
    const aiming = !!sub && !!from && heading(from, spot, sub.getBoundingClientRect())
    const key = el.closest<HTMLElement>('[data-row]')?.dataset.row
    if (!key) { if (want.current && aiming) arm(REST); return }
    if (key === (sub ? now.current.open : now.current.hot) && !want.current) return
    if (key === now.current.open) { stop(); return }
    if (key !== want.current) {
      want.current = key
      if (!sub) setAt({ hot: key })
      arm(aiming ? REST : sub ? SWITCH : OPEN)
    } else if (aiming) arm(REST)
  }
  const onPointerLeave = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return
    stop(); trail.current = []
    if (!(e.currentTarget as HTMLElement).querySelector(':scope > .psub')) setAt({})
  }
  return { ...at, list: { onPointerMove, onPointerLeave } }
}

const ToLeft = () => (
  <svg class="ppeek-to" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M15 4.5L7.5 12l7.5 7.5" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" /></svg>
)
const Tick = () => (
  <svg class="ppeek-tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 12.5l5 5 10-11" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" /></svg>
)

/** A list beside the row it belongs to, moved up if it would pass the bottom
 *  of the window. It sits inside the list it came from, which places it. */
function Beside({ label, picks, children, ...on }: { label: string; picks?: boolean; children: ComponentChildren; onPointerMove?: (e: PointerEvent) => void; onPointerLeave?: (e: PointerEvent) => void }) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = box.current, from = el?.parentElement
    const row = from?.querySelector<HTMLElement>(':scope > [aria-expanded="true"]')
    if (!el || !from || !row) return
    const top = from.getBoundingClientRect().top
    const y = row.offsetTop - el.clientTop - parseFloat(getComputedStyle(el).paddingTop)
    el.style.top = Math.max(12 - top, Math.min(y, innerHeight - 12 - el.offsetHeight - top)) + 'px'
  })
  return <div ref={box} class={'peek ppeek psub' + (picks ? ' picks' : ' steps')} role="menu" aria-label={label} {...on}>{children}</div>
}

/** Choices of one setting, with a tick on the one in use. */
function Choices<K extends keyof Settings>({ k, opts, head, family, onPick }: { k: K; opts: [Settings[K], string][]; head?: string; family?: (v: Settings[K]) => string | undefined; onPick: () => void }) {
  const { settings, update } = useApp()
  return <>
    {head && <p class="ppeek-kicker">{head}</p>}
    {opts.map(([v, label]) => {
      const on = settings[k] === v
      return (
        <button role="menuitemradio" aria-checked={on} class={'ppeek-row' + (on ? ' on' : '')} style={{ fontFamily: family?.(v) }}
          onClick={() => { onPick(); update({ [k]: v } as Partial<Settings>) }}>
          <span class="ppeek-name">{label}</span>{on && <Tick />}
        </button>
      )
    })}
  </>
}

function LayoutList({ room, to, onPick }: { room: boolean; to: (page: string) => () => void; onPick: () => void }) {
  const { hot, open, list } = useRows()
  const { bigScreen, bookOn } = usePages()
  const rows: [string, string, ComponentChildren?][] = [
    ['font', t('Font'), <Choices k="font" opts={FONTS.map(f => [f.id, t(f.label)])} family={v => FONTS.find(f => f.id === v)?.family} onPick={onPick} />],
    ['layout', t('Layout'), <Choices k="layout" opts={layouts()} onPick={onPick} />],
    ['verseNums', t('Verse numbers'), <Choices k="verseNumbers" opts={verseNumberSizes()} onPick={onPick} />],
    ['highlights', t('Highlights'), <Choices k="highlight" opts={highlightLooks()} onPick={onPick} />],
  ]
  if (!bookOn || bigScreen) rows.push(['turning', t('Turning pages'), <>
    {bigScreen && <Choices k="spread" opts={spreads()} head={t('Big screen')} onPick={onPick} />}
    {!bookOn && <Choices k="turn" opts={turns()} head={bigScreen ? t('Chapter turn') : undefined} onPick={onPick} />}
  </>])
  rows.push(['searchBar', t('Search bar'), <Choices k="searchBar" opts={[[true, t('On')], [false, t('Off')]]} onPick={onPick} />], ['extras', t('Extras')])
  const sub = room ? rows.find(r => r[0] === open && r[2]) : undefined
  return (
    <Beside label={t('Font and layout')} {...list}>
      {rows.map(([page, name, picks]) => {
        const more = room && !!picks
        return (
          <button role="menuitem" data-row={page} aria-haspopup={more ? 'menu' : undefined} aria-expanded={more ? sub?.[0] === page : undefined}
            class={'ppeek-row' + (hot === page ? ' hot' : '')} onClick={to(page)}>{more && <ToLeft />}<span class="ppeek-name">{name}</span></button>
        )
      })}
      {sub && <Beside key={sub[0]} label={sub[1]} picks>{sub[2]}</Beside>}
    </Beside>
  )
}

export function SettingsLists({ box, person, onPick, onClose }: { box: Ref<HTMLDivElement>; person: ComponentChildren; onPick: () => void; onClose: () => void }) {
  const { sync } = useApp()
  const { hot, open, list } = useRows()
  const to = (page?: string) => () => { onClose(); openSettings(page) }
  // Lists that wouldn't fit beside this one don't open: a click still goes to the page.
  const tall = innerHeight >= 460, two = tall && innerWidth >= 600, three = tall && innerWidth >= 880
  const row = (key: string, icon: ComponentChildren, name: string, go = to(key), more = false) => (
    <button role="menuitem" data-row={key} aria-haspopup={more ? 'menu' : undefined} aria-expanded={more ? open === key : undefined}
      class={'ppeek-row' + (hot === key ? ' hot' : '')} onClick={go}>{more && <ToLeft />}{icon}{name}</button>
  )
  return (
    <div ref={box} class={'peek ppeek' + (two ? ' steps' : '')} role="menu" aria-label={t('Settings')} {...list}>
      {row('saved', <BookmarkIcon size={22} />, t('Saved'))}
      {row('study', <StudyIcon size={22} />, t('Study mode'), () => { onClose(); openStudy() })}
      {sync.enabled && row('sync', person, sync.account ? t('Account') : t('Sign in or sign up'))}
      {row('audio', <SpeakerIcon size={22} />, t('Audio'), to('audio'), two)}
      {row('reading', <LayoutIcon size={22} />, t('Font and layout'), to('reading'), two)}
      {row('language', <GlobeIcon size={22} />, t('Language'))}
      <button role="menuitem" data-row="all" class={'vpeek-all' + (hot === 'all' ? ' hot' : '')} onClick={to()}>{t('Settings')} <span aria-hidden="true">›</span></button>
      {two && open === 'reading' && <LayoutList room={three} to={to} onPick={onPick} />}
      {two && open === 'audio' && <Beside label={t('Audio')} picks>
        <Choices k="follow" opts={follows()} head={t('Read aloud')} onPick={onPick} />
        <Choices k="overHl" opts={overHighlights()} head={t('Over highlights')} onPick={onPick} />
      </Beside>}
    </div>
  )
}
