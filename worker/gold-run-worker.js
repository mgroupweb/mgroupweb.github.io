// Mgroup Gold Run: public leaderboard + sales snapshots for the office game at
// https://mgroupweb.github.io/gold-run/ (internal team game, noindex, not linked from the site).
//
// Why a worker: the game used to live only as a Claude artifact, whose shared storage needs a
// Claude sign-in. Here anyone with the link can play and get on the board, no account needed.
//
// Routes (CORS only for mgroupweb.github.io and the local preview):
//   GET  /data   -> { sales: [{id, gold_sales, gold_required, gold_stores}], top: [{name, score, level, at, won?}] }
//   POST /score  {pid, name, score, level, won} -> { ok, top, best }
// won: the player beat the final level (FINAL); it sticks to the player once earned (crown on the board).
// KV (binding KV): "sales" = snapshot rows, written by worker/gold-sales-put.sh (daily task);
//                  "top"   = best result per player id, max 100 entries.
// Rate limit (binding RL): 6 score posts per IP per minute.

const ORIGINS = ['https://mgroupweb.github.io', 'http://localhost:8779'];
const MAX_KEEP = 100;
const SHOW = 20;
const FINAL = 8; // levels in the game; nothing above it is a real run

function cors(req) {
  const o = req.headers.get('Origin') || '';
  return {
    'Access-Control-Allow-Origin': ORIGINS.includes(o) ? o : ORIGINS[0],
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin',
  };
}
const json = (req, body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors(req) } });

// One row per player name (case/space-insensitive): best score wins, the crown flag is kept
// if any of that name's runs beat the boss. Same person on another browser/phone = same row.
const nameKey = (n) => String(n || '').toLowerCase().replace(/\s+/g, ' ').trim();
const dedupe = (list) => {
  const by = new Map();
  for (const r of [...list].sort((a, c) => c.score - a.score)) {
    const k = nameKey(r.name), cur = by.get(k);
    if (!cur) by.set(k, { ...r });
    else if (r.won) cur.won = true;
  }
  return [...by.values()];
};
const publicTop = (list) => dedupe(list).slice(0, SHOW).map(({ pid, won, ...r }) => (won ? { ...r, won: true } : r));

// Loose upper bound of what a fair run can score after `level` levels (seats, level bonus,
// time bonus, boss/euro/bonus pickups), so obvious console edits are rejected.
const maxScore = (level) => 1500 * level * (level + 1) / 2 + 2000;

async function readJSON(env, key, fallback) {
  try { return (await env.KV.get(key, 'json')) || fallback; } catch { return fallback; }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });

    if (url.pathname === '/data' && req.method === 'GET') {
      const [sales, top] = await Promise.all([readJSON(env, 'sales', []), readJSON(env, 'top', [])]);
      return json(req, { sales, top: publicTop(top) });
    }

    if (url.pathname === '/score' && req.method === 'POST') {
      const origin = req.headers.get('Origin') || '';
      if (!ORIGINS.includes(origin)) return json(req, { ok: false, error: 'origin' }, 403);
      const ip = req.headers.get('CF-Connecting-IP') || 'x';
      if (env.RL) { const { success } = await env.RL.limit({ key: ip }); if (!success) return json(req, { ok: false, error: 'rate' }, 429); }
      let b; try { b = await req.json(); } catch { return json(req, { ok: false, error: 'json' }, 400); }
      const pid = String(b.pid || '').replace(/[^a-z0-9-]/gi, '').slice(0, 40);
      const name = String(b.name || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 24);
      const score = Math.floor(+b.score), level = Math.floor(+b.level);
      if (pid.length < 8 || !name) return json(req, { ok: false, error: 'input' }, 400);
      if (!(level >= 1 && level <= FINAL) || !(score >= 0 && score <= maxScore(level))) return json(req, { ok: false, error: 'score' }, 400);

      const wonNow = b.won === true && level === FINAL;
      const top = await readJSON(env, 'top', []);
      let i = top.findIndex((r) => r.pid === pid);
      if (i < 0) i = top.findIndex((r) => nameKey(r.name) === nameKey(name));
      const at = new Date().toISOString();
      let best = score;
      if (i >= 0) {
        best = Math.max(top[i].score, score);
        const won = !!top[i].won || wonNow;
        top[i] = score > top[i].score ? { pid, name, score, level, at, won } : { ...top[i], name, won };
      } else top.push({ pid, name, score, level, at, won: wonNow });
      const kept = dedupe(top).slice(0, MAX_KEEP);
      await env.KV.put('top', JSON.stringify(kept));
      return json(req, { ok: true, best, top: publicTop(kept) });
    }

    return json(req, { ok: false, error: 'not found' }, 404);
  },
};
