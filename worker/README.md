# Metrics proxy (Cloudflare Worker) for the Domain Authority Checker

GitHub Pages is static, so third-party API keys cannot live in the page. This Worker keeps them
server-side, allows requests only from https://mgroupweb.github.io, caches every domain for 24h
and throttles to 10 checks per IP per 10 minutes.

## Deploy (5 minutes)
1. `npm i -g wrangler && wrangler login` (Cloudflare account that owns mgroupweb.com)
2. `cd worker && wrangler deploy` → note the URL, e.g. `https://mgroup-metrics.<account>.workers.dev`
3. Secrets (each is optional; the checker shows "—" for providers that are not configured):
   - `wrangler secret put MOZ_TOKEN`    — Moz API token (moz.com/api). Free tier: 50 rows/month (1 domain = 1 row). Gives DA, PA, Spam Score.
   - `wrangler secret put AHREFS_TOKEN` — Ahrefs API v3 token. Paid plan only. Gives DR, UR.
   - `wrangler secret put OPR_KEY`      — Open PageRank key (free, openpagerank.com). Gives OPR 0–10.
4. Put the Worker URL into `assets/js/authority.js` → `METRICS_ENDPOINT`, rebuild (`python3 _build/build_site.py`), push.

Fallback chain: Moz (30-day KV cache) → Cloudflare Radar rank bucket (CF_RADAR_TOKEN, free, 7-day cache) → Tranco authority. The Worker reads the Moz quota (quota.lookup, cached 1h) and stops calling Moz before the last rows are spent, so the free 50 rows are used only for domains not seen in the last 30 days.

## Limits and alerts
- Moz free tier: 50 rows/month, 1 domain = 1 row; Moz results are cached 30 days in KV. When Moz answers with a quota error the page shows a banner.
- Worker throttle: Rate Limiting binding, 10 checks per IP per minute (KV fallback 10 per 10 min) → the page shows a banner with the wait time.
- Tranco: public API rate-limits bursts (429); the page retries 3× with backoff and marks unresolved domains as Unknown.
- With `./deploy-api.sh` secrets are read from `worker/.moz-token`, `.ahrefs-token`, `.opr-key` (all gitignored).

## MCP server (`mcp-worker.js`) — public, no auth

- Endpoint: `https://mgroupweb.com/mcp` (nginx proxies to `https://mgroup-mcp.stupak-ol.workers.dev/mcp`). Streamable HTTP, stateless JSON-RPC (POST only; GET → 405).
- Card: `https://mgroupweb.com/mcp/server-card` (`application/mcp-server-card+json`), static copies at `/.well-known/mcp/server-card.json` and `/.well-known/ai-catalog.json`.
- Tools: search_mgroupweb, read_mgroupweb_page (Accept: text/markdown), list_shopify_services, estimate_shopify_plus_cost, shopify_migration_checklist, shopify_liquid_snippet, check_domain_authority (service binding → mgroup-metrics).
- Bindings: RL (30 calls/60 s per IP; X-Real-IP trusted only from the IPs in secret ORIGIN_IPS, set by deploy-mcp.sh from gitignored `worker/.origin-ips`), METRICS (service binding).
- Regenerate + deploy: `python3 _build/build_agent_files.py && worker/deploy-mcp.sh`. Then upload `agent/` to the WP root of DEV/PROD (`.well-known/`, `auth.md`).
- Smoke test: `curl -X POST https://mgroupweb.com/mcp -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`

## Mgroup Strike online mode (`strike-worker.js`), separate from every other worker

- URL: `https://mgroup-strike.stupak-ol.workers.dev` (health: `/health`), WebSocket: `wss://…/room/<CODE>?name=<nick>&team=q|n|auto`.
- One Durable Object `Room` per room code (class `Room`, binding `ROOMS`, SQLite-backed migration `v1`). No KV, no secrets.
- Rules live on the server: up to 10 players, teams q = QA and n = Null Crew, HP, kills, score, respawn after 3 s, match to 30 kills or 8 minutes, 10 s break, then a new match.
- Clients send their own position (15 Hz) and report hits; the room checks shooter alive, target alive, other team, damage ≤ 110, ≤ 12 hits/s, ≤ 90 messages/s, names stripped of markup.
- Origins allowed: `https://mgroupweb.github.io`, `http://localhost:*`, `http://127.0.0.1:*`.
- Deploy: `worker/deploy-strike.sh` (Cloudflare REST API, token in gitignored `worker/.cf-token`). Client override for tests: `strike/?server=wss://…`.
