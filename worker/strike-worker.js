// Mgroup Strike: team multiplayer server (Cloudflare Worker + one Durable Object per room).
// Clients are authoritative for their own movement; the room owns HP, kills, score, respawns and the match clock.
// Endpoint: wss://mgroup-strike.<sub>.workers.dev/room/<CODE>?name=<nick>&team=q|n|auto&mode=team|ffa&ver=<client build>
// mode is fixed by whoever opens an empty room: team = QA vs Null Crew, ffa = every player for themself.
// Separate from every other Mgroup worker on purpose (own script, own Durable Object class).

const ORIGINS = [/^https:\/\/mgroupweb\.github\.io$/, /^http:\/\/localhost(:\d+)?$/, /^http:\/\/127\.0\.0\.1(:\d+)?$/];
const MAX_PLAYERS = 10;
const GOAL = 30;                 // team kills to win
const GOAL_FFA = 20;             // personal kills to win in free for all
const MATCH_MS = 8 * 60 * 1000;  // time limit
const RESPAWN_MS = 3000;
const BREAK_MS = 10000;          // pause between matches
const SPAWNS = 4;                // spawn points per team in the arena map
const TEAMS = ['q', 'n'];        // q = QA team, n = Null Crew

const json = (o) => JSON.stringify(o);
const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null);
const r2 = (v) => Math.round(v * 100) / 100;
function cleanName(s) {
  s = String(s || '').replace(/[\u0000-\u001f<>&"'`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16);
  return s || 'Гравець';
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = req.headers.get('Origin') || '';
    const cors = { 'access-control-allow-origin': ORIGINS.some((r) => r.test(origin)) ? origin : 'https://mgroupweb.github.io', 'content-type': 'application/json' };
    if (url.pathname === '/' || url.pathname === '/health') return new Response(json({ ok: true, game: 'mgroup-strike' }), { headers: cors });
    const m = url.pathname.match(/^\/room\/([A-Z0-9]{3,8})$/);
    if (!m) return new Response(json({ error: 'not found' }), { status: 404, headers: cors });
    if (req.headers.get('Upgrade') !== 'websocket') return new Response(json({ error: 'expected websocket' }), { status: 426, headers: cors });
    if (origin && !ORIGINS.some((r) => r.test(origin))) return new Response('forbidden', { status: 403 });
    try { return await env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(req); }
    catch (e) { return new Response(json({ error: 'room', detail: String(e && e.message || e) }), { status: 500, headers: cors }); }
  }
};

export class Room {
  constructor(state, env) {
    this.state = state;
    this.players = new Map();
    this.nextId = 1;
    this.score = { q: 0, n: 0 };
    this.mode = 'team';
    this.phase = 'play';
    this.endsAt = 0;
    this.clock = null;
  }

  async fetch(req) {
    const url = new URL(req.url);
    const pair = new WebSocketPair();
    const client = pair[0], ws = pair[1];
    ws.accept();
    if (this.players.size >= MAX_PLAYERS) {
      ws.send(json({ t: 'full' })); ws.close(1000, 'full');
      return new Response(null, { status: 101, webSocket: client });
    }
    if (!this.players.size) { this.mode = url.searchParams.get('mode') === 'ffa' ? 'ffa' : 'team'; this.resetMatch(false); }
    const counts = this.counts();
    let team = url.searchParams.get('team');
    if (!TEAMS.includes(team) || counts[team] - counts[team === 'q' ? 'n' : 'q'] >= 2) team = counts.q <= counts.n ? 'q' : 'n';
    const p = { id: this.nextId++, name: cleanName(url.searchParams.get('name')), ver: String(url.searchParams.get('ver') || '').replace(/[^0-9a-z.]/gi, '').slice(0, 12), team, hp: 100, alive: true, k: 0, d: 0, ws, v: null, win: Date.now(), msgs: 0, hitWin: Date.now(), hits: 0, spawnTimer: null };
    this.players.set(p.id, p);
    ws.send(json({ t: 'hello', id: p.id, team, sp: this.spawnIdx(), players: this.list(), score: this.score, phase: this.phase, endsAt: this.endsAt, now: Date.now(), goal: this.goal(), mode: this.mode, max: MAX_PLAYERS }));
    this.broadcast({ t: 'join', p: this.pub(p) }, p);
    ws.addEventListener('message', (e) => this.onMessage(p, e.data));
    const bye = () => this.leave(p);
    ws.addEventListener('close', bye); ws.addEventListener('error', bye);
    return new Response(null, { status: 101, webSocket: client });
  }

  counts() { const c = { q: 0, n: 0 }; for (const p of this.players.values()) c[p.team]++; return c; }
  goal() { return this.mode === 'ffa' ? GOAL_FFA : GOAL; }
  foes(a, b) { return a !== b && (this.mode === 'ffa' || a.team !== b.team); }
  pub(p) { return { id: p.id, name: p.name, team: p.team, hp: p.hp, alive: p.alive, k: p.k, d: p.d, v: p.v, ver: p.ver }; }
  list() { return [...this.players.values()].map((p) => this.pub(p)); }
  spawnIdx() { return (Math.random() * SPAWNS) | 0; }
  send(p, o) { try { p.ws.send(typeof o === 'string' ? o : json(o)); } catch (e) { /* closed */ } }
  broadcast(o, except) { const s = json(o); for (const p of this.players.values()) if (p !== except) this.send(p, s); }

  onMessage(p, data) {
    if (typeof data !== 'string' || data.length > 400) return;
    const now = Date.now();
    if (now - p.win > 1000) { p.win = now; p.msgs = 0; }
    if (++p.msgs > 90) return; // flood guard
    let m; try { m = JSON.parse(data); } catch (e) { return; }
    if (!m || typeof m.t !== 'string') return;

    if (m.t === 's') { // own state: x, z, yaw, pitch, crouch, speed, weapon code (0 rifle, 1 pistol, 2 knife, 3+ weapons picked up on the map), height (jumps, crates; optional)
      const v = m.v; if (!Array.isArray(v) || (v.length !== 7 && v.length !== 8)) return;
      const x = num(v[0], -60, 60), z = num(v[1], -60, 60), yaw = num(v[2], -1e4, 1e4), pitch = num(v[3], -2, 2), spd = num(v[5], 0, 8);
      if (x === null || z === null || yaw === null || pitch === null || spd === null) return;
      const y = v.length === 8 ? (num(v[7], 0, 4) || 0) : 0;
      const w = num(v[6], 0, 15) || 0;
      p.v = [r2(x), r2(z), r2(yaw % (Math.PI * 2)), r2(pitch), v[4] ? 1 : 0, r2(spd), Math.round(w), r2(y)];
      if (p.alive) this.broadcast({ t: 's', id: p.id, v: p.v }, p);
    } else if (m.t === 'f') { // shot for tracer and sound
      if (!p.alive || !Array.isArray(m.a) || !Array.isArray(m.b) || m.a.length !== 3 || m.b.length !== 3) return;
      const a = m.a.map((n) => num(n, -200, 200)), b = m.b.map((n) => num(n, -200, 200));
      if (a.includes(null) || b.includes(null)) return;
      this.broadcast({ t: 'f', id: p.id, a: a.map(r2), b: b.map(r2), w: Math.round(num(m.w, 0, 15) || 0) }, p);
    } else if (m.t === 'h') { // shooter reports a hit
      if (this.phase !== 'play' || !p.alive) return;
      if (now - p.hitWin > 1000) { p.hitWin = now; p.hits = 0; }
      if (++p.hits > 12) return; // faster than any weapon fires
      const tgt = this.players.get(m.to), dmg = num(m.dmg, 0, 110);
      if (!tgt || !tgt.alive || !this.foes(tgt, p) || !dmg) return;
      tgt.hp = Math.max(0, tgt.hp - dmg);
      this.broadcast({ t: 'hp', id: tgt.id, hp: tgt.hp, by: p.id });
      if (tgt.hp <= 0) this.kill(tgt, p, !!m.head);
    } else if (m.t === 'team') {
      const want = m.team; if (this.mode === 'ffa' || !TEAMS.includes(want) || want === p.team) return;
      const c = this.counts(); if (c[want] - c[p.team] >= 1) return this.send(p, { t: 'msg', text: 'Команди вже нерівні, зміна недоступна' });
      p.team = want; p.alive = false; p.hp = 0;
      this.broadcast({ t: 'team', id: p.id, team: want });
      this.scheduleSpawn(p, 800);
    } else if (m.t === 'ping') {
      this.send(p, { t: 'pong', c: m.c, now });
    }
  }

  kill(victim, killer, head) {
    victim.alive = false; victim.d++; killer.k++; this.score[killer.team]++;
    this.broadcast({ t: 'kill', id: victim.id, by: killer.id, head, score: this.score, k: killer.k, d: victim.d });
    if (this.mode === 'ffa' ? killer.k >= GOAL_FFA : this.score[killer.team] >= GOAL) this.endMatch(this.mode === 'ffa' ? killer.id : killer.team);
    else this.scheduleSpawn(victim, RESPAWN_MS);
  }

  scheduleSpawn(p, ms) {
    clearTimeout(p.spawnTimer);
    p.spawnTimer = setTimeout(() => {
      if (!this.players.has(p.id) || this.phase !== 'play') return;
      p.hp = 100; p.alive = true;
      this.broadcast({ t: 'spawn', id: p.id, sp: this.spawnIdx(), team: p.team });
    }, ms);
  }

  endMatch(winner) {
    if (this.phase !== 'play') return;
    this.phase = 'end';
    for (const p of this.players.values()) clearTimeout(p.spawnTimer);
    this.broadcast({ t: 'end', winner, score: this.score, board: this.list() });
    setTimeout(() => this.resetMatch(true), BREAK_MS);
  }

  resetMatch(announce) {
    this.phase = 'play'; this.score = { q: 0, n: 0 }; this.endsAt = Date.now() + MATCH_MS;
    for (const p of this.players.values()) { p.k = 0; p.d = 0; p.hp = 100; p.alive = true; clearTimeout(p.spawnTimer); }
    clearInterval(this.clock);
    this.clock = setInterval(() => {
      if (!this.players.size) { clearInterval(this.clock); this.clock = null; return; }
      if (this.phase !== 'play' || Date.now() < this.endsAt) return;
      if (this.mode === 'ffa') { const top = [...this.players.values()].sort((a, b) => b.k - a.k || a.d - b.d); this.endMatch(!top.length || (top[1] && top[1].k === top[0].k) ? 'draw' : top[0].id); }
      else this.endMatch(this.score.q === this.score.n ? 'draw' : this.score.q > this.score.n ? 'q' : 'n');
    }, 1000);
    if (announce) {
      for (const p of this.players.values()) this.send(p, { t: 'start', score: this.score, endsAt: this.endsAt, now: Date.now(), sp: this.spawnIdx(), players: this.list() });
    }
  }

  leave(p) {
    if (!this.players.has(p.id)) return;
    clearTimeout(p.spawnTimer);
    this.players.delete(p.id);
    this.broadcast({ t: 'leave', id: p.id });
    if (!this.players.size) { clearInterval(this.clock); this.clock = null; }
  }
}
