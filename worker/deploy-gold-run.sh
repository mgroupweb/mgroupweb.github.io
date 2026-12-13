#!/bin/bash
# Deploy the Mgroup Gold Run leaderboard worker (gold-run-worker.js) via the Cloudflare REST API.
# Needs: worker/.cf-token (Workers Scripts + KV). Creates KV namespace mgroup-gold-run-kv on first run.
set -euo pipefail
cd "$(dirname "$0")"
ACC="${CF_ACCOUNT_ID:-ae7370730d28dc22d29a6b0c956be2e8}"
NAME="mgroup-gold-run"
TOKEN="$(tr -d '[:space:]' < .cf-token)"
API="https://api.cloudflare.com/client/v4/accounts/$ACC"
H=(-H "Authorization: Bearer $TOKEN")
ok() { python3 -c "import sys,json; d=json.load(sys.stdin); assert d['success'], d.get('errors'); print('  ok')"; }

echo "→ KV namespace mgroup-gold-run-kv"
KV_ID="$(curl -s "${H[@]}" "$API/storage/kv/namespaces?per_page=100" | python3 -c "import sys,json; print(next((n['id'] for n in json.load(sys.stdin)['result'] if n['title']=='mgroup-gold-run-kv'),''))")"
if [ -z "$KV_ID" ]; then
  KV_ID="$(curl -s -X POST "${H[@]}" -H 'Content-Type: application/json' "$API/storage/kv/namespaces" -d '{"title":"mgroup-gold-run-kv"}' | python3 -c "import sys,json; d=json.load(sys.stdin); assert d['success'], d.get('errors'); print(d['result']['id'])")"
  echo "  created ${KV_ID:0:8}…"
else
  echo "  exists ${KV_ID:0:8}…"
fi

echo "→ run-ticket key (worker/.run-key, kept local)"
[ -s .run-key ] || { (umask 077; openssl rand -hex 32 > .run-key); echo "  created"; }
RUN_KEY="$(tr -d '[:space:]' < .run-key)"

echo "→ upload script"
trap 'rm -f /tmp/gold-run-metadata.json' EXIT
cat > /tmp/gold-run-metadata.json <<JSON
{"main_module":"gold-run-worker.js","compatibility_date":"2026-09-01",
 "bindings":[{"type":"kv_namespace","name":"KV","namespace_id":"$KV_ID"},
             {"type":"ratelimit","name":"RL","namespace_id":"1003","simple":{"limit":6,"period":60}},
             {"type":"secret_text","name":"RUN_KEY","text":"$RUN_KEY"}]}
JSON
curl -s -X PUT "${H[@]}" "$API/workers/scripts/$NAME" \
  -F "metadata=@/tmp/gold-run-metadata.json;type=application/json" \
  -F "gold-run-worker.js=@gold-run-worker.js;type=application/javascript+module" | ok

echo "→ workers.dev route"
curl -s -X POST "${H[@]}" -H 'Content-Type: application/json' "$API/workers/scripts/$NAME/subdomain" -d '{"enabled":true,"previews_enabled":false}' | ok
SUB="$(curl -s "${H[@]}" "$API/workers/subdomain" | python3 -c "import sys,json; print(json.load(sys.stdin)['result']['subdomain'])")"
echo "URL: https://$NAME.$SUB.workers.dev"
