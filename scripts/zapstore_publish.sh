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
# Needs gh and zsp (go install github.com/zapstore/zsp@latest).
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
command -v zsp >/dev/null || { echo "zsp is needed: go install github.com/zapstore/zsp@latest" >&2; exit 1; }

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
  pubkey=$(sed -n 's/^pubkey:[[:space:]]*//p' zapstore.yaml)
  [ -n "$pubkey" ] || { echo "zapstore.yaml has no pubkey for a dry run" >&2; exit 1; }
  SIGN_WITH="$pubkey" zsp publish zapstore.yaml --offline --quiet --skip-preview > "$tmp/events.json"
  python3 -I - "$tmp/events.json" <<'PY'
import json, sys
for line in open(sys.argv[1]):
    if not line.strip():
        continue
    for e in (lambda x: x if isinstance(x, list) else [x])(json.loads(line)):
        tags = {t[0]: t[1] for t in e.get('tags', []) if len(t) > 1}
        print(e['kind'], tags.get('d') or tags.get('i'), tags.get('version', ''), tags.get('apk_certificate_hash', ''))
PY
  echo "Dry run: nothing signed or sent."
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
    zsp publish zapstore.yaml --quiet --skip-preview ;;
  *) zsp publish zapstore.yaml --skip-preview ;;
esac
