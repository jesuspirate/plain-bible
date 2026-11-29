#!/usr/bin/env bash
# Publishes the Android app to Zapstore (zapstore.dev), the app store on Nostr.
# Zapstore gets the "Amazon and Huawei" build (works without Chrome), because
# many Zapstore phones have no Google apps. Listing text: zapstore.yaml;
# what's new: zapstore/release-notes.md.
#
#   1. Actions → "Release to Google Play (Android)" → Build for Amazon and Huawei.
#   2. Edit zapstore/release-notes.md.
#   3. scripts/zapstore_publish.sh --dry-run   (signs nothing, sends nothing)
#      scripts/zapstore_publish.sh             (signs on the phone in Amber)
#
# Needs gh and zsp 2.x (github.com/zapstore/zsp/releases).
# The first time, run `zsp` by hand: it proves the app is yours with the
# upload keystore (done 2026-11-29, valid until 2028-11-28).
# Signer: SIGN_WITH if set, else the private file in QUIET_BIBLE_ZAPSTORE_SIGNER
# (a bunker:// line from Amber, owner-only), else zsp's browser signer.
# Never print SIGN_WITH: a bunker:// line carries the pairing secret.
set -euo pipefail
cd "$(dirname "$0")/.."

dry_run=0
run_id=""
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) dry_run=1; shift ;;
    --run) run_id="${2:?--run needs a run id}"; shift 2 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

command -v gh >/dev/null || { echo "gh is needed" >&2; exit 1; }
command -v zsp >/dev/null || { echo "zsp 2.x is needed: github.com/zapstore/zsp/releases" >&2; exit 1; }

repo=jesuspirate/plain-bible
if [ -z "$run_id" ]; then
  run_id=$(gh run list -R "$repo" --workflow android.yml --status success -L 50 \
    --json databaseId,displayTitle \
    --jq '[.[] | select(.displayTitle | startswith("Amazon and Huawei"))][0].databaseId // empty')
  [ -n "$run_id" ] || { echo "No finished 'Build for Amazon and Huawei' run yet." >&2; exit 1; }
fi

out=android/app/build/outputs/apk/nochrome
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
gh run download "$run_id" -R "$repo" -D "$tmp" --pattern 'my-quiet-bible-amazon-huawei-*'
apk=$(find "$tmp" -name '*.apk' | head -n 1)
[ -n "$apk" ] || { echo "Run $run_id has no .apk" >&2; exit 1; }
mkdir -p "$out"
cp "$apk" "$out/app-nochrome.apk"
echo "APK from run $run_id: $(shasum -a 256 "$out/app-nochrome.apk" | cut -d' ' -f1)"

if [ "$dry_run" = 1 ]; then
  # Read-only: shows the APK, whether it is listed, the ownership proof and
  # the next step. Signs and sends nothing.
  zsp check
  exit 0
fi

if [ -z "${SIGN_WITH:-}" ] && [ -n "${QUIET_BIBLE_ZAPSTORE_SIGNER:-}" ]; then
  f="$QUIET_BIBLE_ZAPSTORE_SIGNER"
  perms=$(stat -f '%Lp' "$f" 2>/dev/null || stat -c '%a' "$f")
  [ "${perms: -2}" = "00" ] || { echo "The signer file must be owner-only (chmod 600)." >&2; exit 1; }
  SIGN_WITH=$(tr -d '\n' < "$f")
  case "$SIGN_WITH" in bunker://*) ;; *) echo "The signer file must hold a bunker:// line." >&2; exit 1 ;; esac
  export SIGN_WITH
fi
case "${SIGN_WITH:-}" in
  bunker://*)
    # Amber: no prompts here; every signature is still approved on the phone.
    echo "Approve each signature in Amber on the phone."
    zsp publish --quiet ;;
  *) zsp publish --skip-preview ;;
esac
