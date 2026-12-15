# My Quiet Bible on Google Play

This folder is the Google Play app: a Trusted Web Activity, made with
[Bubblewrap](https://github.com/GoogleChromeLabs/bubblewrap). It opens
https://myquietbible.com full screen in the phone's Chrome, so it is the very
same Bible: offline, notifications for circles, passkeys, everything. A change
to the site reaches the Play app at once; the app only needs a new upload when
this folder changes.

- Package names:
  - `com.myquietbible.android`: Google Play (the `play` build type). This
    listing was made new in the Orangevie LLC Play account in December 2026.
  - `com.myquietbible.app`: everything else (Zapstore, Amazon, Huawei,
    F-Droid), and the first Play listing from the personal account. These
    stores know the app by this name, so it must never change for them.
  - The Java code keeps the `com.myquietbible.app` namespace in every build;
    only the app's id differs (`androidComponents` in `app/build.gradle`).
- Launcher name: Quiet Bible

## Building

`.github/workflows/android.yml` does it on GitHub, no Android Studio needed.
Actions → **Release to Google Play (Android)** → Run workflow:

1. Add the repository secret `ANDROID_KEY_PASSWORD`: a long password you
   choose. Keep it in your password manager.
2. Run **Make upload key**. Download `upload-key` from the run (it is kept one
   day). Keep `upload.keystore` with the password. Paste the text of
   `upload.keystore.base64.txt` into a new secret `ANDROID_KEYSTORE_BASE64`.
3. Run **Build for Google Play** (`./gradlew bundlePlay`, package
   `com.myquietbible.android`; the run stops if the package is wrong).
   Download the `.aab` from the run and upload it in Play Console (the run's summary page lists the steps). Each run gets a
   higher version number by itself (1.0 plus the run number).

With Play App Signing (the default), Google keeps the key that signs the app
for phones. The upload key only proves an upload came from you; if it is ever
lost, Play Console can reset it.

## Linking the app to the site

Android opens the app without an address bar only when the site lists the
app's signing key. Copy the SHA-256 fingerprint(s) from Play Console → Test
and release → App integrity → App signing (the app signing key, and the upload
key if you like), and put them in the repository variable
`ANDROID_CERT_SHA256`, separated by spaces. The next deploy writes
`/.well-known/assetlinks.json` (`scripts/assetlinks.sh`), listing both
packages with every fingerprint. The new Play app (`com.myquietbible.android`)
got its own app signing key from Google, so its fingerprint goes in the
same variable next to the old ones; keep the old ones for the other stores.

Every key that has ever signed an installed app is also written down in
`android/cert-fingerprints.txt`, and the deploy always includes that list. So
editing the variable can't drop a key by accident (in December 2026 the first
Play app's key fell out of the variable, and that app opened with an address
bar). Add new keys to that file too, and only remove one when no phone still
has an app signed with it.

## Changing the app

`twa-manifest.json` holds the settings. After editing it, run
`npx @bubblewrap/cli update --skipVersionUpgrade` here to regenerate the
project (then put back the signing and version lines in `app/build.gradle`).

## Icon and launch screen

The home screen icon and the launch screen are drawn by hand, not by
Bubblewrap: the lamp with no square tile, on leather brown (ink in dark mode).

- `res/mipmap-anydpi-v26/ic_launcher.xml` + `res/drawable/ic_launcher_foreground.xml`:
  the icon (lamp inside the safe circle, ink background, themed-icon layer).
- `res/values-v31/styles.xml` + `res/drawable/splash_icon.xml`: Android 12+'s
  own launch screen.
- `res/drawable-*/splash.png` (light) and `res/drawable-night-*/splash.png`
  (dark): the splash Chrome shows next, the same lamp at the same size.
- Colours: `res/values/colors.xml`, `res/values-night/colors.xml`, and
  `backgroundColor` in `app/build.gradle`.

`bubblewrap update` overwrites the icon and splash files, so put these back
after running it.

## F-Droid

F-Droid builds this same folder from source and signs it with its own key.
The store text and pictures are in `fastlane/metadata/android/` at the top of
the repository, and `android/fdroid/com.myquietbible.app.yml` is the draft
build recipe to send to F-Droid. Someone with the Google Play version can't
update to the F-Droid one (the keys differ); they remove the app and install
again.

## Amazon Appstore and Huawei AppGallery

Fire tablets and Huawei phones have no Chrome, so the Trusted Web Activity
can't open there. The `nochrome` build type (`app/src/nochrome/`) opens the
site in the device's own WebView instead, full screen, with the microphone
allowed for praying out loud and file picking for imports. Links to other
sites open outside the app. The site hides the Support page there, as in the
Play app (user agent `QuietBibleAndroid/`).

Actions → **Release to Google Play (Android)** → Run workflow → **Build for
Amazon and Huawei** makes a signed `.apk` (same upload key). Pull requests
also build a test `.apk` signed with Android's test key. The Google Play
build (`bundlePlay`) is unchanged: no microphone permission, no WebView.

The WebView keeps its own storage, apart from any browser on the device.
Passkeys and web notifications don't work in a WebView; email sign-in does.

## Zapstore

Zapstore (zapstore.dev) is an app store on Nostr. It gets the same
Amazon and Huawei `.apk`, since many Zapstore phones have no Google apps.
The listing is `zapstore.yaml` at the top of the repository (same text and
pictures as `fastlane/`), and what's new is `zapstore/release-notes.md`.

1. Run **Build for Amazon and Huawei** (above).
2. Edit `zapstore/release-notes.md`.
3. `scripts/zapstore_publish.sh --dry-run` runs `zsp check`: read-only.
4. `scripts/zapstore_publish.sh` publishes; approve each signature in Amber.
   It uses `SIGN_WITH`, or the owner-only file named in
   `QUIET_BIBLE_ZAPSTORE_SIGNER` (a `bunker://` line from Amber).

Zapstore offers an update when the version number goes up, so each new
build is a higher number by itself. Zapstore only lists an app whose
signing key is proven to belong to the publisher: the upload key's proof
was made with `zsp` (the wizard) and lasts until November 2028. Renew it
the same way, by hand, with the keystore from Bitwarden.
