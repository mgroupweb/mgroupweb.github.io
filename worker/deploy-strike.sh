#!/bin/bash
# Deploy the Mgroup Strike multiplayer worker (strike-worker.js, Durable Object class Room) via the Cloudflare REST API.
# Needs: worker/.cf-token (Workers Scripts edit). No KV, no secrets.
set -euo pipefail
cd "$(dirname "$0")"
ACC="${CF_ACCOUNT_ID:-ae7370730d28dc22d29a6b0c956be2e8}"
NAME="mgroup-strike"
TOKEN="$(tr -d '[:space:]' < .cf-token)"
API="https://api.cloudflare.com/client/v4/accounts/$ACC"
H=(-H "Authorization: Bearer $TOKEN")
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

meta() { # $1 = 1 to include the Durable Object migration (first deploy)
  local MIG=""; [ "$1" = 1 ] && MIG=',"migrations":{"new_tag":"v1","new_sqlite_classes":["Room"]}'
  cat > "$TMP/meta.json" <<JSON
{"main_module":"strike-worker.js","compatibility_date":"2026-09-01"$MIG,
 "bindings":[{"type":"durable_object_namespace","name":"ROOMS","class_name":"Room"}]}
JSON
}
up() {
  curl -s -X PUT "${H[@]}" "$API/workers/scripts/$NAME" \
    -F "metadata=@$TMP/meta.json;type=application/json" \
    -F "strike-worker.js=@strike-worker.js;type=application/javascript+module" > "$TMP/up.json"
  python3 -c "import json,sys; d=json.load(open(sys.argv[1])); print('  ok' if d['success'] else '  fail: ' + json.dumps(d.get('errors'))); raise SystemExit(0 if d['success'] else 1)" "$TMP/up.json"
}
echo "→ upload script"
meta 1; up || { echo "  retry without migration (already applied)"; meta 0; up; }

echo "→ workers.dev route"
curl -s -X POST "${H[@]}" -H 'Content-Type: application/json' "$API/workers/scripts/$NAME/subdomain" -d '{"enabled":true,"previews_enabled":false}' \
  | python3 -c "import sys,json; d=json.load(sys.stdin); assert d['success'], d.get('errors'); print('  ok')"
SUB="$(curl -s "${H[@]}" "$API/workers/subdomain" | python3 -c "import sys,json; print(json.load(sys.stdin)['result']['subdomain'])")"
echo "URL: https://$NAME.$SUB.workers.dev"
