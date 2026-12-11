#!/bin/bash
# Add or replace one Eligible sales snapshot for the Gold Run game (KV key "sales").
# Usage: worker/gold-sales-put.sh 2026-12-11 4801234.56 5000000 6
#        (evaluatedOn, gold_sales, gold_required, gold_stores). Used by the daily scheduled task.
# KV reads lag writes by up to ~60 s: wait a minute between two runs, or the second one
# can read the old value and drop the row the first one added.
set -euo pipefail
cd "$(dirname "$0")"
ACC="${CF_ACCOUNT_ID:-ae7370730d28dc22d29a6b0c956be2e8}"
TOKEN="$(tr -d '[:space:]' < .cf-token)"
API="https://api.cloudflare.com/client/v4/accounts/$ACC"
H=(-H "Authorization: Bearer $TOKEN")
KV_ID="$(curl -s "${H[@]}" "$API/storage/kv/namespaces?per_page=100" | python3 -c "import sys,json; print(next((n['id'] for n in json.load(sys.stdin)['result'] if n['title']=='mgroup-gold-run-kv'),''))")"
[ -n "$KV_ID" ] || { echo "KV namespace mgroup-gold-run-kv not found: run deploy-gold-run.sh first"; exit 1; }
CUR="$(curl -s "${H[@]}" "$API/storage/kv/namespaces/$KV_ID/values/sales")"
NEW="$(python3 - "$CUR" "$1" "$2" "$3" "$4" <<'PY'
import sys, json, re
cur, d, s, req, st = sys.argv[1:6]
assert re.fullmatch(r"\d{4}-\d{2}-\d{2}", d), "date must be YYYY-MM-DD"
try:
    rows = json.loads(cur)
    if not isinstance(rows, list): rows = []
except Exception:
    rows = []
rows = [r for r in rows if r.get("id") != d]
rows.append({"id": d, "gold_sales": round(float(s), 2), "gold_required": float(req), "gold_stores": int(st)})
rows.sort(key=lambda r: r["id"])
print(json.dumps(rows))
PY
)"
curl -s -X PUT "${H[@]}" -H 'Content-Type: text/plain' "$API/storage/kv/namespaces/$KV_ID/values/sales" --data "$NEW" \
  | python3 -c "import sys,json; d=json.load(sys.stdin); assert d['success'], d.get('errors'); print('ok')"
echo "$NEW"
