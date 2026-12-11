#!/usr/bin/env bash
# sandbox.myquietbible.com, served from Cloudflare Pages (scripts/sandbox-page/):
# a pull request's test site under a myquietbible.com address, so it signs in
# to the real account with the real passkeys. Open it from a pull request with
# https://sandbox.myquietbible.com/pr/<number>. For the owner's own tries only.
#
# DNS for myquietbible.com is at Njalla, so it needs one record there, once:
# CNAME "sandbox" pointing at the address this prints. The sync service must
# also list https://sandbox.myquietbible.com in ORIGINS (worker/wrangler.toml).
# Needs CLOUDFLARE_API_TOKEN (Account → Cloudflare Pages → Edit) and
# CLOUDFLARE_ACCOUNT_ID, as scripts/deploy_share.sh.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PROJECT=myquietbible-sandbox
TESTS=myquietbible-test
DOMAIN=sandbox.myquietbible.com
export CI=1
(cd "$ROOT/worker" && npm ci --silent >&2)
W="$ROOT/worker/node_modules/.bin/wrangler"
cd "$(mktemp -d)"
cf() { curl -sS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H 'Content-Type: application/json' "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/pages/projects/$1" "${@:2}"; }
sub() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(JSON.parse(s).result.subdomain||"")}catch{}})'; }

# Where the test sites are (scripts/deploy_test_site.sh makes that project).
tests=$(cf "$TESTS" | sub)
[ -n "$tests" ] || { echo "No Pages project $TESTS yet: the sandbox waits for the first test site." >&2; exit 0; }

if [ -z "$(cf "$PROJECT" | sub)" ]; then
  "$W" pages project create "$PROJECT" --production-branch main >&2 || true
fi
mkdir site
sed "s|__TEST_DOMAIN__|$tests|" "$ROOT/scripts/sandbox-page/_worker.js" > site/_worker.js
grep -q "__TEST_DOMAIN__" site/_worker.js && { echo "Test domain not filled in." >&2; exit 1; }
"$W" pages deploy site --project-name "$PROJECT" --branch main --commit-dirty=true

# Attaching the domain is harmless before DNS points here: it waits as pending.
cf "$PROJECT/domains" -X POST --data "{\"name\":\"$DOMAIN\"}" > /dev/null || true
status=$(cf "$PROJECT/domains/$DOMAIN" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(JSON.parse(s).result.status||"")}catch{}})')
echo "Sandbox address: point $DOMAIN (CNAME) at $(cf "$PROJECT" | sub). Domain status: ${status:-unknown}"
