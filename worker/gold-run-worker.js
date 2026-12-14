// Mgroup Gold Run: public leaderboard + sales snapshots for the office game at
// https://mgroupweb.github.io/gold-run/ (internal team game, noindex, not linked from the site).
//
// Why a worker: the game used to live only as a Claude artifact, whose shared storage needs a
// Claude sign-in. Here anyone with the link can play and get on the board, no account needed.
//
// Routes (CORS only for mgroupweb.github.io and the local preview):
//   GET  /data   -> { sales: [{id, gold_sales, gold_required, gold_stores}], top: [{name, score, level, at, won?}] }
//   POST /start  {pid} -> { run, sig }   signed run ticket, issued when a game starts
//   POST /score  {pid, name, score, level, won, eggs, cleared, log, run, sig, h} -> { ok, top, best }
// Anti-bot: a score needs a ticket signed here (RUN_KEY secret) for that pid, enough real
// time since the ticket for the levels claimed, and the page's input signals (h): real
// (isTrusted) taps, at least one per three developers seated, not machine-even rhythm, and no
// navigator.webdriver (Playwright, Selenium, Puppeteer). Fails with error 'bot' or 'run'.
// egg: legacy flag from when the plant pots skipped levels (the game no longer sends it). won: the player beat the final level (FINAL); it sticks to the player once earned (crown on the board).
// KV (binding KV): "sales" = snapshot rows, written by worker/gold-sales-put.sh (daily task);
//                  "top"   = best result per player id, max 100 entries.
// Rate limit (binding RL): 6 score posts per IP per minute.

const ORIGINS = ['https://mgroupweb.github.io', 'http://localhost:8779'];
const MAX_KEEP = 100;
const SHOW = 20;
const FINAL = 8; // levels in the game; nothing above it is a real run
// Player ids removed from the board for a forged score (owner decision 14.12: 56000 = the server ceiling,
// a 33 s run for 8 levels). Their rows are dropped on every read and save, their posts refused.
const BANNED = new Set(['9b6191c6-24a9-4ebe-9a64-bb9bcf5e51f2']);
const unbanned = (list) => list.filter((r) => !BANNED.has(r.pid));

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
// Developers per level (game: min(NAMES.length, 2 + level), 8 names).
const perLevel = (l) => Math.min(8, 2 + l);
const MS_PER_SEAT = 1500; // real time per seated developer (Iryna/Oleh help included): 8 levels >= 73.5 s, honest runs take 2+ min
const RUN_TTL = 3 * 3600 * 1000;
const enc = new TextEncoder();
async function hmac(env, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode(env.RUN_KEY || ''), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(msg)))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const cleanPid = (v) => String(v || '').replace(/[^a-z0-9-]/gi, '').slice(0, 40);

const publicTop = (list) => dedupe(unbanned(list)).slice(0, SHOW).map(({ pid, won, run, log, t0, dur, ...r }) => (won ? { ...r, won: true } : r));

// Run log from the game: points booked by category ([count, points]) + time left per level + client
// duration. Kept with the best run only (not public) so a top score can be checked line by line;
// `sum` != score means the score was changed outside the game's own scoring (console edit).
const LOG_KEYS = ['seat', 'level', 'final', 'tip', 'prem', 'dollar', 'home', 'rain', 'egg_logos', 'egg_bottles', 'egg_plants'];
function cleanLog(raw, score) {
  if (!raw || typeof raw !== 'object') return null;
  const o = {}; let sum = 0;
  for (const k of LOG_KEYS) {
    const e = raw[k];
    if (Array.isArray(e) && e.length === 2) { const c = Math.max(0, Math.floor(+e[0]) || 0), p = Math.max(0, Math.floor(+e[1]) || 0); o[k] = [c, p]; sum += p; }
  }
  o.lv = Array.isArray(raw.lv) ? raw.lv.slice(0, FINAL).map((x) => Math.max(0, Math.floor(+x) || 0)) : [];
  o.dur = Math.max(0, Math.floor(+raw.dur) || 0);
  o.sum = sum; o.ok = sum === score;
  return o;
}

// Upper bound of what a fair run can score after `level` levels, built from the game's own rules
// per level L (devs c, timer T): seats 10L*c, level bonus 50L + T*L (all time left), 4 dollars 5L,
// Vitalii every 16 s (4 premiums 15L + a tip 25L), 3 days off 5L; then +20% slack, + 2000 for
// Oleh's final bonus and + 3600 for the easter eggs (logos 1000, bottles 1500, pots 500, coin rain
// up to 600; they only add points, the game goes on). Level 8 = 30,628 (best honest run ~14.5K).
// The old bound (57,000) let a console-edited 56,000 through on 14.12.
const levelMax = (l) => {
  const c = perLevel(l), t = 30 + 6 * c - Math.min(15, 2 * (l - 1)), visits = l >= 2 ? Math.ceil(t / 16) : 0;
  return 10 * l * c + 50 * l + t * l + 20 * l + (60 * l + 25 * l) * visits + 15 * l;
};
const maxScore = (level) => { let s = 0; for (let l = 1; l <= level; l++) s += levelMax(l); return Math.round(s * 1.2) + 5600; };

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

    if (url.pathname === '/start' && req.method === 'POST') {
      const origin = req.headers.get('Origin') || '';
      if (!ORIGINS.includes(origin) || !env.RUN_KEY) return json(req, { ok: false, error: 'origin' }, 403);
      const ip = req.headers.get('CF-Connecting-IP') || 'x';
      if (env.RL) { const { success } = await env.RL.limit({ key: 's:' + ip }); if (!success) return json(req, { ok: false, error: 'rate' }, 429); }
      let b; try { b = await req.json(); } catch { return json(req, { ok: false, error: 'json' }, 400); }
      const pid = cleanPid(b.pid);
      if (pid.length < 8) return json(req, { ok: false, error: 'input' }, 400);
      const run = Date.now() + '.' + crypto.randomUUID().slice(0, 8);
      return json(req, { ok: true, run, sig: await hmac(env, pid + '|' + run) });
    }

    if (url.pathname === '/score' && req.method === 'POST') {
      const origin = req.headers.get('Origin') || '';
      if (!ORIGINS.includes(origin)) return json(req, { ok: false, error: 'origin' }, 403);
      const ip = req.headers.get('CF-Connecting-IP') || 'x';
      if (env.RL) { const { success } = await env.RL.limit({ key: ip }); if (!success) return json(req, { ok: false, error: 'rate' }, 429); }
      let b; try { b = await req.json(); } catch { return json(req, { ok: false, error: 'json' }, 400); }
      const pid = cleanPid(b.pid);
      const name = String(b.name || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 24);
      const score = Math.floor(+b.score), level = Math.floor(+b.level);
      if (pid.length < 8 || !name) return json(req, { ok: false, error: 'input' }, 400);
      if (BANNED.has(pid)) return json(req, { ok: false, error: 'bot' }, 400);
      if (!(level >= 1 && level <= FINAL) || !(score >= 0 && score <= maxScore(level))) return json(req, { ok: false, error: 'score' }, 400);

      // Ticket: signed for this pid, not expired, not older than this player's last saved run.
      const run = String(b.run || '').slice(0, 40), t = +run.split('.')[0];
      if (!env.RUN_KEY || !/^\d+\.[0-9a-f-]{8}$/.test(run) || String(b.sig || '') !== await hmac(env, pid + '|' + run)) return json(req, { ok: false, error: 'run' }, 400);
      const elapsed = Date.now() - t;
      if (!(elapsed >= 0 && elapsed < RUN_TTL)) return json(req, { ok: false, error: 'run' }, 400);
      // Human checks. Seats needed: every developer of every finished level (the egg skips to the boss).
      const h = b.h || {}, taps = Math.floor(+h.taps) || 0, cvv = +h.cv;
      const egg = b.egg === true;
      // levels finished in this run (the client counts them; the egg can jump after any of them)
      const cleared = Math.max(0, Math.min(FINAL, Math.floor(+b.cleared) || 0));
      const done = egg ? cleared : Math.max(cleared, level - 1, b.won === true && level === FINAL ? FINAL : 0);
      let seats = 0; for (let l = 1; l <= done; l++) seats += perLevel(l);
      const bot = h.wd === true
        || elapsed < seats * MS_PER_SEAT + (egg ? 3000 : 0)
        || taps < Math.floor(seats / 3) + (egg ? 3 : 0) // Iryna and Oleh seat some developers without taps
        || (taps >= 12 && Number.isFinite(cvv) && cvv < 0.12)
        || (egg && score > maxScore(cleared));
      if (bot) return json(req, { ok: false, error: 'bot' }, 400);

      const wonNow = b.won === true && level === FINAL;
      const top = unbanned(await readJSON(env, 'top', []));
      let i = top.findIndex((r) => r.pid === pid);
      if (i >= 0 && top[i].run && t < top[i].run) return json(req, { ok: false, error: 'run' }, 400);
      if (i < 0) i = top.findIndex((r) => nameKey(r.name) === nameKey(name));
      const at = new Date().toISOString();
      const log = cleanLog(b.log, score), dur = Math.round(elapsed / 1000);
      let best = score;
      if (i >= 0) {
        best = Math.max(top[i].score, score);
        const won = !!top[i].won || wonNow;
        top[i] = score > top[i].score ? { pid, name, score, level, at, won, run: t, t0: t, dur, log } : { ...top[i], name, won, run: Math.max(top[i].run || 0, t) };
      } else top.push({ pid, name, score, level, at, won: wonNow, run: t, t0: t, dur, log });
      const kept = dedupe(top).slice(0, MAX_KEEP);
      await env.KV.put('top', JSON.stringify(kept));
      return json(req, { ok: true, best, top: publicTop(kept) });
    }

    return json(req, { ok: false, error: 'not found' }, 404);
  },
};
