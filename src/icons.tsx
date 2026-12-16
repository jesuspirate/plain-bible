// Icons drawn as solid, simple shapes so they stay clear at any size and
// for tired eyes. They take the color of the text around them.
type P = { size?: number | string; class?: string }
const svg = (size: number | string = '1em', cls?: string) => ({ viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': true, class: cls })

/** A ribbon bookmark, like the one sewn into a printed Bible. */
export const BookmarkIcon = ({ size, class: c, filled = true }: P & { filled?: boolean }) => (
  <svg {...svg(size, c)}><path d="M6.5 2.5h11a1.5 1.5 0 0 1 1.5 1.5v18l-7-4.6L5 22V4a1.5 1.5 0 0 1 1.5-1.5z"
    fill={filled ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="2" stroke-linejoin="round" /></svg>
)

/** A page with lines: a note. */
export const NoteIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><path d="M4.5 3.5h10.5l4.5 4.5v12.5h-15z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" />
    <path d="M8 12h8M8 16h5.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" /></svg>
)

/** Two pages side by side, the right one with a pen on it: study mode. */
export const StudyIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><rect x="2.5" y="4" width="19" height="16" rx="2.5" fill="none" stroke="currentColor" stroke-width="2.2" />
    <path d="M12 4v16M5.8 9h3M5.8 13h3" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
    <path d="M14.8 16.2l.5-2.2 3.6-3.6a1.1 1.1 0 0 1 1.6 1.6l-3.6 3.6z" fill="currentColor" /></svg>
)

/** A clock with an arrow turning back: reading history. */
export const HistoryIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><path d="M4.6 13.5a7.6 7.6 0 1 0 1.6-6.3" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
    <path d="M3.5 3.8v4.6h4.6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
    <path d="M12 8v4.5l3 2" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" /></svg>
)

export const CopyIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><rect x="8.5" y="8.5" width="12" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="2.2" />
    <path d="M15.5 5.5V5a1.5 1.5 0 0 0-1.5-1.5H5A1.5 1.5 0 0 0 3.5 5v9A1.5 1.5 0 0 0 5 15.5h.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" /></svg>
)

export const ShareIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><path d="M12 3v12M7.5 7.5 12 3l4.5 4.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
    <path d="M8 11H6.5A1.5 1.5 0 0 0 5 12.5v7A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-7a1.5 1.5 0 0 0-1.5-1.5H16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" /></svg>
)

export const LinkIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3.2-3.2a4.5 4.5 0 0 0-6.4-6.4L12 5.6M14 10a4.5 4.5 0 0 0-6.4 0l-3.2 3.2a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" /></svg>
)

/** Two columns side by side: compare versions. */
export const CompareIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><rect x="3" y="4" width="7.5" height="16" rx="1.8" fill="none" stroke="currentColor" stroke-width="2.2" />
    <rect x="13.5" y="4" width="7.5" height="16" rx="1.8" fill="none" stroke="currentColor" stroke-width="2.2" /></svg>
)

/** A circular arrow: get the new version. */
export const RefreshIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
    <path d="M19.8 3.8v4.6h-4.6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
)


/** A loading spinner: a faint full ring with a quarter of it drawn bold.
 *  A true circle centred in its box, so it turns without wobbling. */
export const SpinnerIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2.4" opacity=".25" />
    <circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" pathLength="100" stroke-dasharray="28 72" /></svg>
)

/** Three friends joined in one circle, one on top: open rings, with the
 *  circle running from each friend to the next, no gaps (holding hands). */
export const CircleIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)} fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="5.1" r="2.6" /><circle cx="19.1" cy="17.4" r="2.6" /><circle cx="4.9" cy="17.4" r="2.6" /><path d="M14.57 5.51A8.2 8.2 0 0 1 20.03 14.97M17.46 19.42A8.2 8.2 0 0 1 6.54 19.42M3.97 14.97A8.2 8.2 0 0 1 9.43 5.51" /></svg>
)

/** A thick ×: close. Drawn, not typed, so it stays bold on every phone. */
export const CloseIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" /></svg>
)

/** A thick ‹: back. */
export const BackIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, 'back-icon' + (c ? ' ' + c : ''))}><path d="M15 4.5L7.5 12l7.5 7.5" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" /></svg>
)

/** A thick ‹ or ›: turn the page. Drawn, not typed, and placed on the middle
 *  of its box, so it sits right in the middle of a round button with every
 *  font (a typed ‹ sat low or to one side, by how each font draws it). */
export const TurnIcon = ({ size, class: c, back }: P & { back?: boolean }) => (
  <svg {...svg(size, c)}><path d={back ? 'M15 5.5L9 12l6 6.5' : 'M9 5.5l6 6.5-6 6.5'} fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
)

// Settings rows. Each row has one of these at its left, in the accent color,
// so the names line up down the whole sheet.
const line = { fill: 'none', stroke: 'currentColor', 'stroke-width': 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } as const

/** An open book: the Bible you read. */
export const BookIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><path d="M12 6.6C10 5.1 7 4.6 3 5v13.6c4-.4 7 .1 9 1.6 2-1.5 5-2 9-1.6V5c-4-.4-7 .1-9 1.6zM12 6.6v13.6" {...line} /></svg>
)

/** Books standing on a shelf: all the versions. */
export const BooksIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><path d="M3.5 4h4v16h-4zM10 6.5h4V20h-4zM15.8 7.8l3.6-1 2.7 12.4-3.6 1z" {...line} /></svg>
)

/** A magnifying glass: search. */
export const SearchIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><circle cx="10.5" cy="10.5" r="6.5" {...line} /><path d="M15.4 15.4l5.1 5.1" {...line} stroke-width="2.8" /></svg>
)

/** A small A and a big A: text size. */
export const TextSizeIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><path d="M2.5 19.5l3.6-9 3.6 9M3.8 16.3h4.6M11 19.5l5.3-14 5.3 14M13 14.3h6.6" {...line} /></svg>
)

/** A circle half light, half dark: the theme. */
export const ThemeIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><circle cx="12" cy="12" r="8.5" {...line} /><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" /></svg>
)

/** Lines of text: font and layout. */
export const LayoutIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><path d="M4 5.5h16M4 10h16M4 14.5h16M4 19h10" {...line} /></svg>
)

/** A phone whose bars slide out, up and down, leaving the words: hide bars while scrolling. */
export const HideBarsIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><rect x="5.5" y="2.5" width="13" height="19" rx="2.6" {...line} /><path d="M9.5 7.2 12 4.9l2.5 2.3M9.5 16.8l2.5 2.3 2.5-2.3M9 10.6h6M9 13.4h6" {...line} /></svg>
)

/** Into a tray: your data, to bring in or keep. */
export const DataIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><path d="M12 3.5v10.5M7.5 9.5l4.5 4.5 4.5-4.5M4 14.5v4A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5v-4" {...line} /></svg>
)

/** An i in a circle: about. */
export const InfoIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><circle cx="12" cy="12" r="9" {...line} /><path d="M12 11v6" {...line} stroke-width="2.6" /><circle cx="12" cy="7.4" r="1.5" fill="currentColor" /></svg>
)

/** A compass: the guided tour. */
export const CompassIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><circle cx="12" cy="12" r="9" {...line} /><path d="M15.6 8.4l-2 5.2-5.2 2 2-5.2z" fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" /></svg>
)

/** A square with a plus, as Safari draws Add to Home Screen. */
export const AddHomeIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><rect x="3.5" y="3.5" width="17" height="17" rx="4.5" {...line} /><path d="M12 8v8M8 12h8" {...line} stroke-width="2.6" /></svg>
)

/** A globe: the app's language. */
export const GlobeIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><circle cx="12" cy="12" r="9" {...line} /><path d="M3 12h18M12 3c2.6 2.6 3.8 5.6 3.8 9s-1.2 6.4-3.8 9c-2.6-2.6-3.8-5.6-3.8-9S9.4 5.6 12 3z" {...line} /></svg>
)

/** An arrow turning back: back to your own Bible. */
export const ReturnIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><path d="M8.5 4.5L4 9l4.5 4.5M4.5 9h10a5.5 5.5 0 0 1 0 11H10" {...line} /></svg>
)

/** A tick in a circle: signed in. */
export const CheckIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><circle cx="12" cy="12" r="9" {...line} /><path d="M7.8 12.4l2.9 2.9 5.6-6" {...line} stroke-width="2.6" /></svg>
)

/** An envelope: email. */
export const MailIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><rect x="3" y="5.5" width="18" height="13" rx="2" {...line} /><path d="M3.8 7l8.2 6 8.2-6" {...line} /></svg>
)

/** A key: a passkey. */
export const KeyIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><circle cx="7.5" cy="12" r="4" {...line} /><path d="M11.5 12h9.5M17.5 12v3.5M20.5 12v2.5" {...line} /></svg>
)

/** A phone: another device. */
export const PhoneIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><rect x="6.5" y="2.5" width="11" height="19" rx="2.5" {...line} /><path d="M10.5 18h3" {...line} /></svg>
)

/** Out through a door: sign out. */
export const SignOutIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><path d="M13.5 4.5h-7A1.5 1.5 0 0 0 5 6v12a1.5 1.5 0 0 0 1.5 1.5h7M10.5 12H21M17 8l4 4-4 4" {...line} /></svg>
)

/** A bin: delete. */
export const TrashIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><path d="M4 6.5h16M9.5 6.5v-2h5v2M6.5 6.5l1 13a1.5 1.5 0 0 0 1.5 1.4h6a1.5 1.5 0 0 0 1.5-1.4l1-13M10 10.5v6M14 10.5v6" {...line} /></svg>
)

/** A marker pen over a line: highlights. */
export const HighlightIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><path d="M15 3.8l5.2 5.2-8.6 8.6H6.4v-5.2zM12.3 6.5l5.2 5.2M3.5 21h10" {...line} /></svg>
)

/** A pencil: edit. */
export const EditIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><path d="M16.2 4.2l3.6 3.6L8.5 19.1 4 20l.9-4.5zM13.8 6.6l3.6 3.6" {...line} /></svg>
)

/** A speaker with sound waves: listen. */
export const SpeakerIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><path d="M3.5 9.5h3.5l5-4.5v14l-5-4.5H3.5z" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
    <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18.3 6.3a8 8 0 0 1 0 11.4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" /></svg>
)

/** Read along: an open book, its pages dipping at the spine over the curve of
 *  its cover, a play on its pages. Drawn in outline (it was solid, 11-24) so
 *  it sits as quietly as the Bible's name beside it (Jet's pick, 2026-11-27). */
export const ReadIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><path d="M12 5.2C10.1 3.2 7 2.4 3.4 2.8v14.8c3.6-.4 6.8.4 8.6 2.2 1.8-1.8 5-2.6 8.6-2.2V2.8C17 2.4 13.9 3.2 12 5.2z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" /><path d="M9.4 7.4v8l6.6-4z" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" />
    <path d="M1.6 5.6v14.4c4.4-.3 8 .3 10.4 2.2 2.4-1.9 6-2.5 10.4-2.2V5.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
)

export const PlayIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><path d="M7 4.5v15l13-7.5z" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" /></svg>
)

export const PauseIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><rect x="5.5" y="4.5" width="4.5" height="15" rx="1.2" fill="currentColor" /><rect x="14" y="4.5" width="4.5" height="15" rx="1.2" fill="currentColor" /></svg>
)

/** A bell: notifications. */
export const BellIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.8 2H4.2z" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
    <path d="M9.8 20.6a2.4 2.4 0 0 0 4.4 0" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" /></svg>
)


/** A video camera: recording mode, for filming the screen. */
export const VideoIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><rect x="2.5" y="6" width="13" height="12" rx="2.2" fill="currentColor" />
    <path d="M16.5 10.2l5-3v9.6l-5-3z" fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" /></svg>
)

/** A speech bubble: send a suggestion. */
export const SuggestIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 4v-4h0A2.5 2.5 0 0 1 4 13.5z" {...line} /><circle cx="8.5" cy="10" r="1.3" fill="currentColor" /><circle cx="12" cy="10" r="1.3" fill="currentColor" /><circle cx="15.5" cy="10" r="1.3" fill="currentColor" /></svg>
)

/* The apps people share verses to, in their own colors so they're known at a
   glance (drawn here: no outside code or pictures). The letters and marks are
   white on the colored disc. */
export const FacebookIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><circle cx="12" cy="12" r="12" fill="#1877F2" />
    <path d="M13.3 24v-8.4h2.8l.45-3.3H13.3v-2.1c0-.95.3-1.6 1.65-1.6h1.7V5.65a23 23 0 0 0-2.5-.13c-2.47 0-4.15 1.5-4.15 4.27v2.5H7.2v3.3H10V24Z" fill="#fff" /></svg>
)

export const XIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><circle cx="12" cy="12" r="12" fill="#000" />
    <path d="M16.2 6.3h1.95l-4.25 4.86 5 6.6h-3.92l-3.07-4.01-3.51 4.01H6.45l4.55-5.2L6.2 6.3h4.02l2.77 3.67Zm-.68 10.3h1.08L9.63 7.4H8.47Z" fill="#fff" /></svg>
)

export const WhatsAppIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)}><circle cx="12" cy="12" r="12" fill="#25D366" />
    <path d="M12 5.3a6.7 6.7 0 0 0-5.8 10.05L5.3 18.7l3.42-.88A6.7 6.7 0 1 0 12 5.3Z" fill="none" stroke="#fff" stroke-width="1.5" stroke-linejoin="round" />
    <path d="M9.75 8.9c.15-.35.32-.36.47-.36h.4c.13 0 .3.05.46.38l.5 1.2c.05.13.08.27 0 .42l-.22.36-.3.33c-.1.1-.2.21-.08.41.12.2.52.86 1.12 1.39.77.69 1.42.9 1.62 1 .2.1.32.08.44-.05l.6-.7c.14-.18.27-.15.45-.09l1.17.56c.2.1.32.14.37.22.05.08.05.47-.11.93-.17.46-.96.88-1.32.92-.34.04-.66.16-2.2-.46-1.88-.74-3.06-2.66-3.16-2.78-.09-.13-.75-1-.75-1.9 0-.91.47-1.36.64-1.54Z" fill="#fff" /></svg>
)

/** A prayer request: a speech bubble with a heart in it. */
export const AskIcon = ({ size, class: c }: P) => (
  <svg viewBox="0 0 24 24" width={size} height={size} class={c} aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
    <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 4v-4A2.5 2.5 0 0 1 4 13.5z" />
    <path d="M12 12.6s-3-1.8-3-3.7c0-1 .8-1.7 1.6-1.7.6 0 1.1.3 1.4.8.3-.5.8-.8 1.4-.8.8 0 1.6.7 1.6 1.7 0 1.9-3 3.7-3 3.7z" fill="currentColor" stroke-width="1.2" />
  </svg>
)

/** A cut tree stump with a new shoot: "the holy seed is its stump"
 *  (Isaiah 6:13; 11:1). Marks The Remnant in the circles list. */
export const RemnantIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)} fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <path d="M6.2 13.2v5.4c0 .9-.9 1.6-2.7 2.4h17c-1.8-.8-2.7-1.5-2.7-2.4v-5.4c-1.4.8-3.4 1.2-5.8 1.2s-4.4-.4-5.8-1.2z" fill="currentColor" />
    <ellipse cx="12" cy="13.2" rx="5.8" ry="1.9" />
    <path d="M12 13.2c0-.6.5-.9 1-.9" stroke-width="1.2" />
    <path d="M12 12.4V5.6" />
    <path d="M12 7.8c.2-2.8 2.2-4.7 5.6-4.8-.3 3.1-2.4 4.8-5.6 4.8z" fill="currentColor" stroke-width="1.2" />
    <path d="M12 9.8c-.3-2.1-1.9-3.4-4.4-3.4.2 2.2 1.8 3.4 4.4 3.4z" fill="currentColor" stroke-width="1.2" />
  </svg>
)

/** A door standing open: marks an Open door circle in the circles list. */
export const OpenDoorIcon = ({ size, class: c }: P) => (
  <svg {...svg(size, c)} fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <path d="M6 21V3h12v18" />
    <path d="M3.5 21h17" />
    <path d="M6 3l6.5 2v17.5L6 21z" fill="currentColor" />
  </svg>
)
