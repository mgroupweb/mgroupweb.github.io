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
//
// Admin (10 taps on the level pill, then the PIN = ADMIN_KEY secret, kept in worker/.admin-key):
//   POST /admin/login  {key} -> { tok }          tok = "exp.hmac", 12 h, rate limited (no brute force)
//   POST /admin/top    {tok} -> { rows, edits }  real rows (pid, log, dur) + the admin overlay
//   POST /admin/edits  {tok, edits|null}         overlay on the board: {pid: {name, score, level, won} | {del:true}};
//                                                 null = back to the original (real) results. Real runs keep saving under it.
//   POST /admin/layout {tok, desks|null}         desk positions [{x, z}] for every player's office (KV "layout")
//   POST /live/ping    {pid, name, st}  -> { cmds }   a player's game state every ~1.5 s (Durable Object Live, memory only)
//   POST /live/list    {tok} -> { players }      who plays now (seen < 6 s) with their state
//   POST /live/cmd     {tok, pid, cmd, text}     make it harder for that player: up | fast | time (-10 s) | plus (+10 s) | rm / add (one developer less / more) | msg, or say + text (message shown to the player)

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

const withEdits = (list, edits) => {
  if (!edits || typeof edits !== 'object') return list;
  const out = [];
  for (const r of list) { const e = edits[r.pid]; if (e && e.del) continue; out.push(e ? { ...r, ...e, adm: true } : r); }
  for (const [pid, e] of Object.entries(edits)) if (pid.startsWith('adm-') && !e.del) out.push({ pid, at: e.at || '', ...e, adm: true });
  return out;
};
const publicTop = (list, edits) => dedupe(withEdits(unbanned(list), edits)).slice(0, SHOW).map(({ pid, won, run, log, t0, dur, adm, ...r }) => (won ? { ...r, won: true } : r));
const cleanEdits = (raw) => {
  if (raw === null) return null;
  if (!raw || typeof raw !== 'object') return undefined;
  const o = {}; let n = 0;
  for (const [pid0, e] of Object.entries(raw)) {
    if (++n > 150) break;
    const pid = cleanPid(pid0); if (pid.length < 4 || !e || typeof e !== 'object') continue;
    if (e.del) { o[pid] = { del: true }; continue; }
    const name = String(e.name || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 24); if (!name) continue;
    const score = Math.max(0, Math.min(999999, Math.floor(+e.score) || 0)), level = Math.max(1, Math.min(FINAL, Math.floor(+e.level) || 1));
    o[pid] = { name, score, level, won: e.won === true, at: String(e.at || new Date().toISOString()).slice(0, 30) };
  }
  return o;
};
const cleanLayout = (raw) => {
  if (raw === null) return null;
  if (!Array.isArray(raw)) return undefined;
  return raw.slice(0, 8).map((d) => ({ x: Math.max(-12, Math.min(12, +(+d.x).toFixed(2) || 0)), z: Math.max(-6, Math.min(6, +(+d.z).toFixed(2) || 0)) }));
};
async function adminTok(env, exp) { return exp + '.' + (await hmac(env, 'admin|' + exp)).slice(0, 32); }
async function isAdmin(env, tok) {
  const [exp] = String(tok || '').split('.');
  return !!env.ADMIN_KEY && +exp > Date.now() && String(tok) === await adminTok(env, exp);
}
const sameText = (a, b) => { a = String(a); b = String(b); let d = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0); return d === 0; };

// Live players: one Durable Object instance keeps who plays now in memory (no storage, gone when idle).
export class Live {
  constructor() { this.p = new Map(); }
  async fetch(req) {
    const b = await req.json(); const now = Date.now();
    for (const [k, v] of this.p) if (now - v.seen > 60000) this.p.delete(k);
    if (b.op === 'ping') {
      const cur = this.p.get(b.pid) || { cmds: [] };
      cur.seen = now; cur.name = b.name; cur.st = b.st;
      const cmds = cur.cmds; cur.cmds = []; this.p.set(b.pid, cur);
      return Response.json({ cmds });
    }
    if (b.op === 'list') return Response.json({ players: [...this.p].filter(([, v]) => now - v.seen < 6000).map(([pid, v]) => ({ pid, name: v.name, st: v.st, ago: now - v.seen })) });
    if (b.op === 'cmd') { const cur = this.p.get(b.pid); if (!cur) return Response.json({ ok: false }); cur.cmds.push(b.cmd); cur.cmds = cur.cmds.slice(-10); return Response.json({ ok: true }); }
    return Response.json({ ok: false });
  }
}
const live = (env, body) => env.LIVE.get(env.LIVE.idFromName('office')).fetch('https://live/', { method: 'POST', body: JSON.stringify(body) }).then((r) => r.json());
const cleanSt = (st) => {
  if (!st || typeof st !== 'object') return null;
  const n = (v, a, b) => Math.max(a, Math.min(b, Math.round(+v * 100) / 100 || 0));
  return {
    lv: n(st.lv, 1, FINAL), sc: n(st.sc, 0, 999999), t: n(st.t, 0, 999), s: String(st.s || '').slice(0, 12), g: String(st.g || '').slice(0, 8), nd: n(st.nd, 0, 8),
    r: Array.isArray(st.r) ? st.r.slice(0, 8).map((x) => String(x || '').replace(/[\u0000-\u001f\u007f<>]/g, '').slice(0, 30)) : [],
    d: Array.isArray(st.d) ? st.d.slice(0, 8).map((a) => [n(a[0], -15, 15), n(a[1], -8, 8), String(a[2] || '').slice(0, 8), n(a[3], 0, 7)]) : [],
  };
};

// Run log from the game: points booked by category ([count, points]) + time left per level + client
// duration. Kept with the best run only (not public) so a top score can be checked line by line;
// `sum` != score means the score was changed outside the game's own scoring (console edit).
const LOG_KEYS = ['seat', 'level', 'final', 'tip', 'prem', 'dollar', 'home', 'rain', 'egg_logos', 'egg_bottles', 'egg_plants', 'roach'];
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
  return 10 * l * c + 50 * l + t * l + 20 * l + (60 * l + 25 * l) * visits + 15 * l + 50 * Math.ceil(t / 12); // + squashed cockroaches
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
      const [sales, top, edits, layout] = await Promise.all([readJSON(env, 'sales', []), readJSON(env, 'top', []), readJSON(env, 'edits', null), readJSON(env, 'layout', null)]);
      return json(req, { sales, top: publicTop(top, edits), layout });
    }

    if ((url.pathname.startsWith('/admin/') || url.pathname.startsWith('/live/')) && req.method === 'POST') {
      const origin = req.headers.get('Origin') || '';
      if (!ORIGINS.includes(origin)) return json(req, { ok: false, error: 'origin' }, 403);
      let b; try { b = await req.json(); } catch { return json(req, { ok: false, error: 'json' }, 400); }
      const ip = req.headers.get('CF-Connecting-IP') || 'x';
      if (url.pathname === '/live/ping') {
        const pid = cleanPid(b.pid); if (pid.length < 8 || !env.LIVE) return json(req, { cmds: [] });
        const name = String(b.name || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 24) || 'Гравець ' + pid.slice(0, 4);
        try { return json(req, await live(env, { op: 'ping', pid, name, st: cleanSt(b.st) })); } catch { return json(req, { cmds: [] }); }
      }
      if (url.pathname === '/admin/login') {
        if (env.RL) { const { success } = await env.RL.limit({ key: 'a:' + ip }); if (!success) return json(req, { ok: false, error: 'rate' }, 429); }
        if (!env.ADMIN_KEY || !sameText(String(b.key || '').trim(), env.ADMIN_KEY)) return json(req, { ok: false, error: 'key' }, 403);
        return json(req, { ok: true, tok: await adminTok(env, Date.now() + 12 * 3600 * 1000) });
      }
      if (!(await isAdmin(env, b.tok))) return json(req, { ok: false, error: 'admin' }, 403);
      if (url.pathname === '/admin/top') {
        const [top, edits, layout] = await Promise.all([readJSON(env, 'top', []), readJSON(env, 'edits', null), readJSON(env, 'layout', null)]);
        return json(req, { ok: true, rows: unbanned(top), edits: edits || {}, layout });
      }
      if (url.pathname === '/admin/edits') {
        const e = cleanEdits(b.edits); if (e === undefined) return json(req, { ok: false, error: 'input' }, 400);
        if (e === null || !Object.keys(e).length) await env.KV.delete('edits'); else await env.KV.put('edits', JSON.stringify(e));
        const top = await readJSON(env, 'top', []);
        return json(req, { ok: true, top: publicTop(top, e) });
      }
      if (url.pathname === '/admin/layout') {
        const l = cleanLayout(b.desks); if (l === undefined) return json(req, { ok: false, error: 'input' }, 400);
        if (l === null) await env.KV.delete('layout'); else await env.KV.put('layout', JSON.stringify(l));
        return json(req, { ok: true, layout: l });
      }
      if (!env.LIVE) return json(req, { ok: false, error: 'live' }, 500);
      if (url.pathname === '/live/list') return json(req, await live(env, { op: 'list' }));
      if (url.pathname === '/live/cmd') {
        let cmd = ['up', 'fast', 'time', 'plus', 'rm', 'add', 'msg'].includes(b.cmd) ? b.cmd : null;
        if (b.cmd === 'say') { const t = String(b.text || '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').trim().slice(0, 120); cmd = t ? { c: 'say', t } : null; }
        if (!cmd) return json(req, { ok: false, error: 'input' }, 400);
        return json(req, await live(env, { op: 'cmd', pid: cleanPid(b.pid), cmd }));
      }
      return json(req, { ok: false, error: 'not found' }, 404);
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
      return json(req, { ok: true, best, top: publicTop(kept, await readJSON(env, 'edits', null)) });
    }

    return json(req, { ok: false, error: 'not found' }, 404);
  },
};
