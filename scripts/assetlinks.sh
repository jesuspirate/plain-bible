#!/usr/bin/env bash
# Writes dist/.well-known/assetlinks.json, the file that tells Android the
# Android apps belong to myquietbible.com: com.myquietbible.android (Google
# Play, since December 2026) and com.myquietbible.app (Zapstore, Amazon,
# Huawei, F-Droid, and the first Play listing). With it
# the app opens full screen with no address bar, and shares passkeys with
# the site. It lists the SHA-256 fingerprints of the keys that sign the app,
# from the repository variable ANDROID_CERT_SHA256 (Play Console → Test and
# release → App integrity → App signing; several can be separated by spaces
# or commas; add the new Play app's App signing key there too). Both
# packages list every fingerprint: a fingerprint only matters for an app
# signed with that key. Without the variable no file is written.
set -euo pipefail
fingerprints="${ANDROID_CERT_SHA256:-}"
[ -z "$fingerprints" ] && exit 0
mkdir -p dist/.well-known
FPS="$fingerprints" python3 - <<'PY'
import json, os, re
fps = [f.upper() for f in re.split(r'[\s,]+', os.environ['FPS']) if f]
for f in fps:
    if not re.fullmatch(r'([0-9A-F]{2}:){31}[0-9A-F]{2}', f):
        raise SystemExit(f'Not a SHA-256 fingerprint: {f}')
statement = [{
    'relation': ['delegate_permission/common.handle_all_urls', 'delegate_permission/common.get_login_creds'],
    'target': {'namespace': 'android_app', 'package_name': package, 'sha256_cert_fingerprints': fps},
} for package in ('com.myquietbible.android', 'com.myquietbible.app')]
with open('dist/.well-known/assetlinks.json', 'w') as out:
    json.dump(statement, out, indent=2)
print(f'assetlinks.json written with {len(fps)} fingerprint(s)')
PY
