#!/usr/bin/env bash
# Deploy the optional sync service (worker/) to Cloudflare: creates the D1
# database on first run, applies migrations, deploys the Worker, and prints
# VITE_SYNC_URL=<url> for the app build. Needs CLOUDFLARE_API_TOKEN and
# CLOUDFLARE_ACCOUNT_ID in the environment; RESEND_API_KEY turns on email sign-in.
# Makes the notifications key (VAPID_KEY) on the first run that can.
#
# The test site's own sync service (scripts/deploy_test_site.sh) comes from
# here too: SYNC_NAME names it and its database (a separate Worker and D1, so
# nothing tested touches real accounts), and SYNC_ORIGINS lists its addresses.
set -euo pipefail
cd "$(dirname "$0")/../worker"
export CI=1
DB=${SYNC_NAME:-plain-bible-sync}
npm ci --silent >&2
if [ "$DB" != plain-bible-sync ]; then
  sed -i "s/^name = .*/name = \"$DB\"/; s/^database_name = .*/database_name = \"$DB\"/" wrangler.toml
  [ -n "${SYNC_ORIGINS:-}" ] && sed -i "s|^ORIGINS = .*|ORIGINS = \"$SYNC_ORIGINS\"|" wrangler.toml
  # Only the real service starts the daily posts (and the free plan allows
  # few timers per account).
  sed -i '/^\[triggers\]/,/^crons/d' wrangler.toml
fi

db_id() { npx wrangler d1 list --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s).find(d=>d.name===process.argv[1]);process.stdout.write(r?r.uuid:"")})' "$DB"; }
id=$(db_id)
if [ -z "$id" ]; then
  npx wrangler d1 create "$DB" >&2
  id=$(db_id)
fi
[ -n "$id" ] || { echo "Couldn't find or create D1 database $DB." >&2; exit 1; }
sed -i "s/^database_id = .*/database_id = \"$id\"/" wrangler.toml

npx wrangler d1 migrations apply "$DB" --remote >&2

# Storage for recorded readings (R2). Made once; if the account can't have it
# (R2 not turned on, or the token isn't allowed), the service deploys without
# it and the app simply doesn't offer those readings.
AUDIO=${SYNC_AUDIO:-plain-bible-audio}
if [ "$AUDIO" != plain-bible-audio ]; then
  sed -i "s/^bucket_name = .*/bucket_name = \"$AUDIO\"/" wrangler.toml
fi
if ! npx wrangler r2 bucket info "$AUDIO" >/dev/null 2>&1 && ! npx wrangler r2 bucket create "$AUDIO" >&2; then
  echo "No R2 storage for $AUDIO: deploying without recorded readings." >&2
  sed -i '/^\[\[r2_buckets\]\]/,/^bucket_name/d' wrangler.toml
fi
# The Bibles the daily hello may count (worker/src/known.ts): any in the
# catalog this build made that the list doesn't have yet. None is taken out.
if [ -f ../public/data/catalog.json ]; then
  node -e '
    const fs = require("fs"), at = "src/bibles.json", had = JSON.parse(fs.readFileSync(at, "utf8")), all = { ...had }
    for (const v of JSON.parse(fs.readFileSync("../public/data/catalog.json", "utf8")).translations) all[v.id] = v.lang
    fs.writeFileSync(at, JSON.stringify(all, null, 2) + "\n")
    const added = Object.keys(all).filter(id => !(id in had))
    if (added.length) console.error("New Bibles to count (add them to worker/src/bibles.json too): " + added.join(", "))
  ' >&2
fi
out=$(npx wrangler deploy 2>&1) || { echo "$out" >&2; exit 1; }
echo "$out" >&2

# Email sign-in: on once RESEND_API_KEY is a repository secret. EMAIL_SECRET
# (the key for email fingerprints) is made once and then never changed, or
# no one could sign in by email again.
# Only when the list really came back as valid JSON and really lacks it: a
# failed list once made a new one (2026-11-20) and every saved address stopped matching.
secrets_ok=0
if secrets=$(npx wrangler secret list 2>/dev/null) && echo "$secrets" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{process.exit(Array.isArray(JSON.parse(s))?0:1)})' 2>/dev/null; then
  secrets_ok=1
fi
# The real service always has secrets, so an empty list there means the list
# went wrong, never "make new keys" (a new key locks everyone out of email
# sign-in and turns off every phone's notifications). Only a brand-new test
# service may start from none (losing one there costs only test accounts).
if [ "$DB" = plain-bible-sync ] && ! echo "$secrets" | grep -q '"name"'; then secrets_ok=0; fi
if [ -n "${RESEND_API_KEY:-}" ]; then
  printf '%s' "$RESEND_API_KEY" | npx wrangler secret put RESEND_API_KEY >&2
  if [ "$secrets_ok" = 1 ]; then
    if ! echo "$secrets" | grep -q '"EMAIL_SECRET"'; then
      openssl rand -base64 32 | tr -d '\n' | npx wrangler secret put EMAIL_SECRET >&2
    fi
  else
    echo "Couldn't list the Worker's secrets; leaving EMAIL_SECRET as it is." >&2
  fi
fi
# The private numbers page (/stats, or myquietbible.com/stats/): on once STATS_KEY is a
# repository secret. Any long word works; it's the page's only lock.
if [ -n "${STATS_KEY:-}" ]; then
  printf '%s' "$STATS_KEY" | npx wrangler secret put STATS_KEY >&2
fi
# One of the maker's own bookmarks under the numbers page's title: on once
# STATS_EMAIL (the email he signs in to the app with) is a repository secret.
if [ -n "${STATS_EMAIL:-}" ]; then
  printf '%s' "$STATS_EMAIL" | npx wrangler secret put STATS_EMAIL >&2
fi
# Where report notices from circles go (default hello@, which the mail
# forwarder may hold back): on once REPORT_EMAIL is a repository secret.
if [ -n "${REPORT_EMAIL:-}" ]; then
  printf '%s' "$REPORT_EMAIL" | npx wrangler secret put REPORT_EMAIL >&2
fi
# Notifications in the App Store iPhone app: Apple's push key, on once
# APNS_KEY_ID and APNS_KEY_P8 are repository secrets (see ios/README.md).
if [ -n "${APNS_KEY_ID:-}" ] && [ -n "${APNS_KEY_P8:-}" ]; then
  printf '%s' "$APNS_KEY_ID" | npx wrangler secret put APNS_KEY_ID >&2
  printf '%s' "$APNS_KEY_P8" | npx wrangler secret put APNS_KEY_P8 >&2
fi
# The daily verse on X at 6:30 AM sharp: on once SOCIAL_DISPATCH_TOKEN is a
# repository secret (real service only).
if [ "$DB" = plain-bible-sync ] && [ -n "${SOCIAL_DISPATCH_TOKEN:-}" ]; then
  printf '%s' "$SOCIAL_DISPATCH_TOKEN" | npx wrangler secret put SOCIAL_DISPATCH_TOKEN >&2
fi
# Notifications for circles: the service's own key (VAPID), made here once
# and kept only as a Worker secret. Never changed after, or every phone
# would have to turn its notifications on again.
if [ "$secrets_ok" = 1 ] && ! echo "$secrets" | grep -q '"VAPID_KEY"'; then
  node -e 'const k=require("crypto").generateKeyPairSync("ec",{namedCurve:"P-256"}).privateKey.export({format:"jwk"});process.stdout.write(JSON.stringify(k))' \
    | npx wrangler secret put VAPID_KEY >&2
fi
url=$(echo "$out" | grep -oE 'https://[A-Za-z0-9.-]+\.workers\.dev' | head -1)
if [ -z "$url" ]; then
  echo "Deployed, but no workers.dev URL was printed. Is the workers.dev subdomain set up in the Cloudflare dashboard?" >&2
  exit 1
fi
echo "VITE_SYNC_URL=$url"
