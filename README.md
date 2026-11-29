# My Quiet Bible

Live at https://myquietbible.com. Also in the App Store for iPhone, iPad, Mac and Apple Watch
(https://apps.apple.com/app/my-quiet-bible/id6831915876), the Microsoft Store
(https://apps.microsoft.com/detail/9P106B8N4X65) and Zapstore
(https://zapstore.dev/apps/com.myquietbible.app); in review on Google Play.

Read, pray, share, repeat. The Bible in many versions and languages, thorough search, and a quiet
place to pray, with no reading plans, devotionals or curated content. An account is optional and
only needed for sync and prayer circles. The app itself speaks more than 70 languages.

- **162 versions in 85 languages**, all public domain or openly licensed
  (KJV, Berean Standard Bible, ASV, YLT, Douay-Rheims, Reina-Valera 1909, Luther 1545,
  French (Louis Segond 1910, Martin 1744, Darby, Crampon), Russian Synodal, Chinese Union, Korean, Japanese, Latin Vulgate,
  the Hebrew Westminster Leningrad Codex, Greek New Testaments, and many more). From eBible.org:
  Swahili, Arabic (Van Dyck), Hindi, Bengali and nine more languages of India and Nepal, Persian,
  Modern Hebrew, Italian, Indonesian, Simplified Chinese, Kurdish, Uyghur, and thirteen more African
  languages (Hausa, Yoruba, Igbo, Oromo, Chichewa, Shona, Lingala, Luganda, Kikuyu, Dholuo,
  Twi, Ewe, Ndebele), most in Biblica's open (CC BY-SA 4.0) contemporary versions.
- **The Ethiopian Orthodox Tewahedo canon**, the widest canon in use, in three languages:
  `EthEn` in English (the King James with the Apocrypha, plus 1 Enoch and Jubilees in
  R. H. Charles' translations), `EthFr` in French (Crampon 1923, Giguet's Septante, and Hénoch),
  and `GEZ`, 25 books in Ge'ez itself from the Beta Masaheft transcriptions. 1 Enoch, Jubilees,
  the Meqabyan and 4 Baruch have their own section in the book picker and answer to
  `in:ethiopian` in search. No openly licensed Amharic Bible was found; the published ones are
  under Bible Society copyright.
- **Strong's numbers** in KJV, BSB, the Hebrew OT (Open Scriptures Hebrew Bible) and the Greek NT
  (Statistical Restoration GNT). Tap a word to see the Hebrew or Greek and its dictionary entry.
- **Search** across one or many versions at once, with a per-book breakdown of results.
- **Always-there search bar** in the style of the iOS search field, pinned while you read. It shows where you
  are, opens to a strip of the book's chapters, and gives instant results as you type, a verse preview when you
  type a reference (English or French book names), recent searches, and voice input where supported.
  Press `/` or Cmd/Ctrl+K to focus it.
- **Tap a verse** to highlight it in one of eight colors, bookmark, copy, share or compare it. Swipe left or right
  to change chapters. Highlights belong to the verse, so they show in every version. Highlights can look like a
  marker pen (default), colored text, or a full block (Settings). Double-tap a verse to highlight it in the last color
  you used (or take the highlight off). Select several verses to write one note on all of them.
- **Listen and Read along**: the Berean Standard Bible and the King James Version are read aloud by a recorded
  narrator, played straight from openbible.com (the Berean Bible's publisher), and the French Louis Segond 1910
  by Trésor Sonore's narrators (« Voix : tresorsonore.com »), served by the sync Worker. The highlight follows
  the narrator word by word, and the next chapter carries on by itself. Every other Bible is read by the device's
  own voice where it has one. Listen is in the verse bar; Read along is the icon at the end of the search field.
  The word times are in `public/audio-times/`, made by `scripts/align_audio.py` and `scripts/align_audio_ctc.py`.
- **Prayer**: the 🙏 button (bottom right; hold it for skin tones) records a spoken prayer, kept on the device,
  with the verses you were reading and topics you pick. Your prayers lists them by day, with answered prayers
  and favorites marked. Signed in, prayers sync end-to-end encrypted (the server never holds the key).
- **Circles**: small private groups (up to 50 people) to share verses and prayers with, with reactions and
  notifications. An Open door circle lets one leader share with up to 300 people who never see each other.
  Circles need an account.
- **Sharing**: share verses as text with a link, as a picture drawn on the device, or straight to Facebook,
  X or WhatsApp. A shared verse opens in the reader's own Bible.
- **History button** (top right): one tap goes back to the previous chapter and verse, a second tap brings you back,
  so you can bounce between two passages. Hold it to see recent places. Kept on the device only.
- **Simple layout**: the top bar has only the history button and Settings; the bottom has the search bar,
  Circles and 🙏. Settings is a sheet with a short list (Saved, Account, Audio, Font and layout, Language,
  Your data, Take the tour, Report a problem, About), each opening its own page. A short guided tour shows
  the basics, and Teaching mode puts the verse large on screen for recording or teaching.
- **Saved** page listing your highlights and bookmarks in Bible order, filterable by color.
- **Import** highlights and saved verses exported from other Bible apps (a .zip, .html or .txt export) or any
  list of references, and back up your data to a JSON file.
- **Reading fonts**: Literata, Source Serif, EB Garamond, Inter, Atkinson Hyperlegible, or the system font.
  Light, dark and sepia themes.
- **Parallel reading** of up to six versions side by side, and a two-page open book on wide screens.
- **Works offline** as an installable web app (PWA): the app itself, your Default Bible and any version you open or save are kept on the device. It reopens on the exact verse you were reading. Settings, highlights and bookmarks stay on your device; the network is used only for sign-in, sync, circles, sharing and recorded narrators.

## Welcome page

`welcome/` is the landing page: what My Quiet Bible is, the lamp verse in a few languages, and the
steps to put it on a Home Screen, in the app's own colors and fonts (Light, Sepia or Dark). A first
visit to the bare address opens it (`index.html` sends you there when nothing has been saved on the
device and the address carries no link); the Bible is one tap away, and after that the bare address
opens the Bible. An app on a Home Screen never sees it, nor does any link into the Bible (a shared
verse, a circle invite, a move link). Settings → About links to it. It is a second page of the same
Vite build (`vite.config.ts`), so it shares the fonts and is saved offline with the app. The number
of versions and languages in its text (and in the app's description) is read from the catalog at build
time. Screenshots are in `docs/welcome/`.

## Store apps

- **iPhone, iPad, Mac and Apple Watch**: a small native app in [ios/](ios/README.md) shows this same website
  in its own window, with Home Screen widgets (pray, verse of the day), circle notifications and a Watch app
  that records a prayer. Live in the App Store. `.github/workflows/ios-release.yml` uploads a new version.
- **Android**: a Trusted Web Activity in [android/](android/README.md), built by `.github/workflows/android.yml`,
  now in testing on Google Play.

Both show the live website, so a change to the site reaches every app without a store release; only changes
inside `ios/` or `android/` need a new upload.

## Fedi

Inside the Fedi app, you can sign in with your Fedi Nostr key in one tap (that sign-in is offered only there),
and the prayer key is sealed to that key (NIP-44).

## Search syntax

| Query | Finds |
| --- | --- |
| `faith` | the whole word, any case or accent |
| `"in the beginning"` | an exact phrase |
| `faith works` / `faith AND works` | verses with both words |
| `mercy OR grace` / `mercy \| grace` | either word |
| `love -hate` / `love NOT hate` | love but not hate |
| `(mercy OR grace) peace` | grouping |
| `redeem*`, `l?ve` | wildcards |
| `light NEAR/3 darkness` | words at most 3 words apart |
| `H430`, `G26` | a Strong's number |
| `/^And it came to pass/` | a regular expression |
| `kingdom in:gospels` | limit to books: `in:nt`, `in:ot`, `in:john`, `in:gen-deut`, `in:romans,galatians` |
| `John 3:16` | jumps to the passage |

Options: match case, match accents and Hebrew vowel points, match inside words.
Accents and vowel points are ignored by default, so `θεος` finds `Θεὸς` and `אלהים` finds `אֱלֹהִ֑ים`.
Chinese and Japanese text is matched without needing word breaks.

## Optional account sync

Signing in is optional, with a passkey or a 6-digit code sent by email (no password). A small Cloudflare Worker in
[`worker/`](worker) keeps one JSON document per account in D1: highlights, bookmarks, notes and settings.
The same Worker carries circles, encrypted prayer sync, reports from Report a problem and anonymous daily usage counts.
Each verse keeps its newest change, so edits on two devices merge cleanly.

To turn it on, add two repository secrets: `CLOUDFLARE_API_TOKEN` (an API token from the
"Edit Cloudflare Workers" template plus Account → D1 → Edit) and `CLOUDFLARE_ACCOUNT_ID`.
The next push to `main` creates the database, deploys the Worker and builds the app pointing at it.
Passkeys are tied to the `RP_ID` domain in `worker/wrangler.toml`.

Email sign-in turns on once a third repository secret, `RESEND_API_KEY`, is set (a free
[Resend](https://resend.com) account with `myquietbible.com` verified as a sending domain). The deploy
also makes `EMAIL_SECRET` once, the key for the email fingerprints; never change it. Addresses are not
stored, only that fingerprint and a hint. Codes come from `EMAIL_FROM` in `worker/wrangler.toml`.

### Linking another device

Settings → Account (or Your prayers) → "Link another device" makes a link, valid for an hour, that
carries a fresh sign-in and the prayer key, encrypted with a key that only travels in the link's
`#fragment` (`src/move.tsx`, `src/lib/move.ts`, the Worker's `/move`), so the other device is signed in
and its synced prayers unlocked with nothing to type.

GitHub Pages serves myquietbible.com.

Local development: `cd worker && npm install && npx wrangler d1 migrations apply plain-bible-sync --local &&
npx wrangler dev --var RP_ID:localhost --var ORIGINS:http://localhost:5173`, then run the app with
`VITE_SYNC_URL=http://localhost:8787 npm run dev`.

## Development

```sh
npm install
npm run data      # downloads source texts into ./sources and builds public/data (several hundred MB)
npm run dev
npm test
```

The Bible data is generated, not committed. `scripts/build_data.py` reads:

- [scrollmapper/bible_databases](https://github.com/scrollmapper/bible_databases): most translations,
  plus KJV, BSB and the Greek NT with Strong's tagging. Only translations whose license is public domain,
  CC0, CC BY, CC BY-SA or GPL are included; non-commercial and no-derivatives licenses are skipped.
- [openscriptures/morphhb](https://github.com/openscriptures/morphhb): Hebrew Bible with Strong's (CC BY 4.0).
- [Beblia/Holy-Bible-XML-Format](https://github.com/Beblia/Holy-Bible-XML-Format): Louis Segond 1910 (public domain).
- [openscriptures/strongs](https://github.com/openscriptures/strongs): Strong's dictionary (CC BY-SA).
- [eBible.org](https://ebible.org): most of the African, Asian and Middle Eastern languages, only open
  or public domain texts.
- [scrollmapper/bible_databases_deuterocanonical](https://github.com/scrollmapper/bible_databases_deuterocanonical)
  and [LPettay/ethiopian-bible](https://github.com/LPettay/ethiopian-bible): deuterocanonical and Ethiopian books.

Big media (the French recordings, shared verse pictures) live in Cloudflare R2 behind the Worker, not in the
Pages build.

## Deploying

`.github/workflows/deploy.yml` builds the data and the app and publishes to GitHub Pages on every push to `main`.
In the repository settings, set **Pages → Source** to **GitHub Actions**, and add a custom domain there if you like.
The app uses relative paths, so it works on a custom domain or under `/plain-bible/`.

### Test site

Every pull request is also put on its own test address, `https://pr-<number>.myquietbible-test.pages.dev` (Cloudflare Pages), shown on the pull request as **View deployment**, so a change can be tried on a phone before it is merged.
It keeps its own storage (another address), talks to its own sync service and database (`plain-bible-sync-test`), so test accounts, circles and counts never touch real ones, and is hidden from search engines.
On a Home Screen it is called **MQB Test**. See `scripts/deploy_test_site.sh`.

## License

The app's code is free software under the [GNU Affero General Public License, version 3](LICENSE)
(AGPL-3.0). Anyone may use, study, change and share it, as long as every copy, including a copied
sync server, stays open under the same license. The name "My Quiet Bible" and its logo are not part
of the license.

Each Bible text keeps its own license (public domain, CC0, CC BY, CC BY-SA and others).

