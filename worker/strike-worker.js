// Mgroup Strike: team multiplayer server (Cloudflare Worker + one Durable Object per room).
// Clients are authoritative for their own movement; the room owns HP, kills, score, respawns and the match clock.
// Endpoint: wss://mgroup-strike.<sub>.workers.dev/room/<CODE>?name=<nick>&team=q|n|auto&mode=team|ffa|bomb&bots=0..9&map=office|warehouse|parking|openspace|lobby|server|meeting|roof|stock|garage|dc|showroom|block|terminal&ver=<client build>
// mode is fixed by whoever opens an empty room: team = QA vs Null Crew, ffa = every player for themself,
// bomb = rounds with a buy phase and money: attackers plant a bomb on site A or B in the defenders' half, defenders stop or defuse it.
// Separate from every other Mgroup worker on purpose (own script, own Durable Object class).

const ORIGINS = [/^https:\/\/mgroupweb\.github\.io$/, /^http:\/\/localhost(:\d+)?$/, /^http:\/\/127\.0\.0\.1(:\d+)?$/];
const MAX_PLAYERS = 10;
const GOAL = 50;                 // team kills to win
const GOAL_FFA = 30;             // personal kills to win in free for all
const MATCH_MS = 15 * 60 * 1000; // time limit
// public room list: every live room reports a short summary to one registry instance (same class, special name that no room code can match)
const LOBBY = '__lobby__', REPORT_MS = 10000, STALE_MS = 35000;
const RESPAWN_MS = 3000;
const BREAK_MS = 10000;          // pause between matches
const SILENT_MS = 12000;          // the host has said nothing for this long (it pings every 4 s): give the bots to another browser
const SPAWNS = 4;
const SAFE_MS = 2500;             // spawn protection after a respawn (team / ffa), ends when the player fires                // spawn points per team in the arena map
const TEAMS = ['q', 'n'];        // q = QA team, n = Null Crew
// bots: the room creator picks how many (URL bots=0..9, later the host can change it with {t:'bots', n}).
// The room host (the human with the lowest id) runs their AI in the browser and sends their packets with a bot id;
// the room treats a bot like any player for HP, kills, money and rounds.
const BOT_NAMES = ['Бот Сокіл', 'Бот Рись', 'Бот Вовк', 'Бот Тур', 'Бот Беркут', 'Бот Яструб', 'Бот Лис', 'Бот Борсук', 'Бот Ворон'];
const BOT_MSGS = ['s', 'f', 'h', 'act', 'done', 'bpick'];
// bomb mode
const ROUNDS_TO_WIN = 8, HALF = 7;
const BUY_LATE_MS = 15000; // buying still works this long after the round goes live
const BUY_MS = 12000, ROUND_MS = 115000, BOMB_MS = 40000, OVER_MS = 6000, PLANT_MS = 3000, DEFUSE_MS = 6000, KIT_MS = 3500;
const MONEY0 = 800, MONEY_MAX = 16000, WIN_CASH = 3250, LOSS_CASH = 1400, LOSS_STEP = 500, LOSS_MAX = 3400, PLANT_CASH = 300, PLANT_TEAM = 800, DEFUSE_CASH = 300;
const SITE_R = 2.6;
// bomb sites per map (keep in sync with MP_MAPS in strike/index.html): x is negative in the QA half, positive in the Null Crew half
const SITE_DEF = { office: { x: 5.5, A: -7, B: 6 }, warehouse: { x: 3.5, A: -6, B: 6 }, parking: { x: 4.5, A: -5, B: 5 } };
// campaign maps: fixed [x, z] per site (whole map, defenders always spawn next to the sites)
const SITE_FIXED = { desert: { A: [-12.5, 6.5], B: [11.5, 6.5] }, yard: { A: [1.5, 0.5], B: [15.5, -3.5] }, block: { A: [-12.5, 0.0], B: [12.5, 0.0] }, terminal: { A: [-15.5, 0.0], B: [15.5, 0.0] }, showroom: { A: [-11.5, -0.5], B: [11.5, -0.5] }, openspace: { A: [-0.5, -7.5], B: [-10.5, 7.5] }, lobby: { A: [-8.5, 3.5], B: [10.5, 4.5] }, server: { A: [-9.5, -2.5], B: [0.5, 9.5] }, meeting: { A: [-3.5, 9.5], B: [8.5, 9.5] }, roof: { A: [-8.5, 3.0], B: [9.5, 4.0] }, stock: { A: [-11.5, 0.5], B: [-1.5, 8.5] }, garage: { A: [16.5, -8.5], B: [-0.5, 4.5] }, dc: { A: [16.5, -8.0], B: [-2.5, 8.0] } };
const PRICE = { makarov: 400, ak74: 2500, minigun: 6400, revolver: 600, smg2: 1050, smg: 1250, mp5: 1500, sawedoff: 1100, double: 1050, shotgun: 1200, pump590: 1300, autoshot: 2000, ak: 2700, lmg: 5200, sniper: 4750, armor: 650, helmet: 1000, frag: 300, flash: 200, smoke: 300, kit: 400, mine: 400, trip: 350 };
const KILL_CASH = (w) => w === 2 ? 1500 : w >= 3 && w <= 7 ? 900 : w === 8 ? 100 : w >= 9 && w <= 11 ? 600 : 300; // codes = client GUN_CODES: 2 knife, 3-7 shotguns, 8 sniper, 9-11 SMGs, 13+ grenades

const json = (o) => JSON.stringify(o);
const BUCKSHOT = new Set([3, 4, 5, 6, 7]); // shotgun codes, keep in sync with GUN_CODES in the client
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
    if (url.pathname === '/rooms') { // open rooms with players, scores and the total online count
      try { const r = await env.ROOMS.get(env.ROOMS.idFromName(LOBBY)).fetch('https://lobby/list'); return new Response(await r.text(), { headers: Object.assign({ 'cache-control': 'no-store' }, cors) }); }
      catch (e) { return new Response(json({ rooms: [], online: 0 }), { headers: cors }); }
    }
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
    this.state = state; this.env = env; this.code = ''; this.lastRep = 0; this.rooms = null;
    this.players = new Map();
    this.nextId = 1;
    this.score = { q: 0, n: 0 };
    this.mode = 'team';
    this.map = 'office';
    this.phase = 'play';
    this.r = null; // bomb mode round state
    this.botsWant = 0;
    this.host = 0;
    this.endsAt = 0;
    this.clock = null;
  }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.hostname === 'lobby') return this.lobby(url, req);
    const cm = url.pathname.match(/^\/room\/([A-Z0-9]{3,8})$/); if (cm) this.code = cm[1];
    const pair = new WebSocketPair();
    const client = pair[0], ws = pair[1];
    ws.accept();
    if (this.humans() >= MAX_PLAYERS) {
      ws.send(json({ t: 'full' })); ws.close(1000, 'full');
      return new Response(null, { status: 101, webSocket: client });
    }
    if (!this.humans()) {
      for (const b of [...this.players.values()]) this.players.delete(b.id); // no leftovers from an earlier match
      const md = url.searchParams.get('mode'), mp = url.searchParams.get('map'), nb = parseInt(url.searchParams.get('bots'), 10);
      this.mode = md === 'ffa' || md === 'bomb' ? md : 'team'; this.map = SITE_DEF[mp] || SITE_FIXED[mp] ? mp : 'office';
      this.botsWant = Number.isFinite(nb) ? Math.max(0, Math.min(MAX_PLAYERS - 1, nb)) : 0;
      this.resetMatch(false);
    }
    if (this.players.size >= MAX_PLAYERS) { const b = [...this.players.values()].find((x) => x.bot); if (b) this.leave(b); } // a human takes a bot's place
    const counts = this.counts();
    let team = url.searchParams.get('team');
    if (!TEAMS.includes(team) || counts[team] - counts[team === 'q' ? 'n' : 'q'] >= 2) team = counts.q <= counts.n ? 'q' : 'n';
    const p = { id: this.nextId++, name: cleanName(url.searchParams.get('name')), ver: String(url.searchParams.get('ver') || '').replace(/[^0-9a-z.]/gi, '').slice(0, 12), team, hp: 100, alive: true, k: 0, d: 0, ws, v: null, win: Date.now(), msgs: 0, hitWin: Date.now(), hits: 0, spawnTimer: null,
      money: MONEY0, armor: 0, helmet: false, kit: false, actT: 0, act: '' };
    if (this.mode === 'bomb' && this.r && this.r.phase !== 'warm' && this.r.phase !== 'buy') { p.alive = false; p.hp = 0; } // joins a live round: waits for the next one
    p.safeUntil = Date.now() + SAFE_MS;
    this.players.set(p.id, p);
    if (!this.host) this.host = p.id;
    ws.send(json({ t: 'hello', id: p.id, team, sp: this.spawnIdx(), players: this.list(), score: this.score, phase: this.phase, endsAt: this.endsAt, now: Date.now(), goal: this.goal(), mode: this.mode, map: this.map, max: MAX_PLAYERS, round: this.roundInfo(p), host: this.host, bots: this.botsWant }));
    this.broadcast({ t: 'join', p: this.pub(p) }, p);
    this.syncBots();
    if (this.mode === 'bomb' && this.r && this.r.phase === 'warm') this.tryStartRounds();
    ws.addEventListener('message', (e) => this.onMessage(p, e.data));
    const bye = () => this.leave(p);
    ws.addEventListener('close', bye); ws.addEventListener('error', bye);
    this.report(true);
    return new Response(null, { status: 101, webSocket: client });
  }

  // registry instance: keeps the last summary of every room in memory; rooms re-report while they run, so a restart heals itself
  async lobby(url, req) {
    if (!this.rooms) this.rooms = new Map();
    const now = Date.now();
    if (url.pathname === '/report' && req.method === 'POST') {
      const d = await req.json().catch(() => null);
      if (d && /^[A-Z0-9]{3,8}$/.test(d.code || '')) { if (d.gone) this.rooms.delete(d.code); else this.rooms.set(d.code, Object.assign(d, { at: now })); }
      return new Response('ok');
    }
    const rooms = [];
    for (const [k, r] of this.rooms) { if (now - r.at > STALE_MS) this.rooms.delete(k); else rooms.push(r); }
    rooms.sort((a, b) => b.humans - a.humans || a.code.localeCompare(b.code));
    return new Response(json({ rooms: rooms.slice(0, 40), online: rooms.reduce((n, r) => n + r.humans, 0), now }));
  }
  report(force) { // tell the registry who plays here (throttled; immediate on join and leave)
    if (!this.code) return; const now = Date.now(); if (!force && now - this.lastRep < REPORT_MS) return; this.lastRep = now;
    const h = this.humans(), all = [...this.players.values()];
    const body = h ? { code: this.code, mode: this.mode, map: this.map, humans: h, bots: all.length - h, max: MAX_PLAYERS, score: this.score, goal: this.goal(), phase: this.phase, endsAt: this.endsAt, now,
      wins: this.mode === 'bomb' && this.r ? this.r.wins : null, rn: this.mode === 'bomb' && this.r ? this.r.n : 0,
      players: all.sort((a, b) => b.k - a.k || a.d - b.d).slice(0, MAX_PLAYERS).map((p) => ({ n: p.name, t: p.team, k: p.k, d: p.d, b: p.bot ? 1 : 0 })) } : { code: this.code, gone: true };
    try { this.env.ROOMS.get(this.env.ROOMS.idFromName(LOBBY)).fetch('https://lobby/report', { method: 'POST', body: json(body) }).catch(() => {}); } catch (e) {}
  }

  counts() { const c = { q: 0, n: 0 }; for (const p of this.players.values()) c[p.team]++; return c; }
  dropBomb(p) { const b = this.mode === 'bomb' && this.r ? this.r.bomb : null; if (b && b.state === 'carried' && b.carrier === p.id) { b.state = 'dropped'; b.carrier = 0; b.x = p.v ? p.v[0] : 0; b.z = p.v ? p.v[1] : 0; this.broadcast({ t: 'bomb', b }); } }
  electHost() { // lowest id among humans whose tab is in front (bots run in the host's browser), else any human
    const hs = [...this.players.values()].filter((x) => !x.bot), now = Date.now(), live = hs.filter((x) => !x.away && now - (x.seen || now) < SILENT_MS), pick = (live.length ? live : hs).reduce((a, x) => (!a || x.id < a.id ? x : a), null);
    const id = pick ? pick.id : 0; if (id !== this.host) { this.host = id; if (id) this.broadcast({ t: 'host', id }); }
  }
  late(p, w, now) { return w >= 13 && w <= 15 && now - (p.diedAt || 0) < 8000; } // a grenade thrown before death still goes off
  hostCheck(now) { const h = this.players.get(this.host); if (!h || (!h.away && now - (h.seen || now) > SILENT_MS)) this.electHost(); } // the host's browser froze: the bots move to another one
  humans() { let n = 0; for (const p of this.players.values()) if (!p.bot) n++; return n; }
  bots() { return [...this.players.values()].filter((p) => p.bot); }
  addBot() {
    const c = this.counts(), team = this.mode === 'ffa' ? 'n' : c.q <= c.n ? 'q' : 'n', used = new Set([...this.players.values()].map((p) => p.name));
    const p = { id: this.nextId++, name: BOT_NAMES.find((n) => !used.has(n)) || 'Бот', bot: true, ver: 'bot', team, hp: 100, alive: true, k: 0, d: 0, ws: null, v: null, win: Date.now(), msgs: 0, hitWin: Date.now(), hits: 0, spawnTimer: null,
      money: MONEY0, armor: 0, helmet: false, kit: false, actT: 0, act: '' };
    if (this.mode === 'bomb' && this.r && this.r.phase !== 'warm' && this.r.phase !== 'buy') { p.alive = false; p.hp = 0; }
    this.players.set(p.id, p); this.broadcast({ t: 'join', p: this.pub(p) });
    return p;
  }
  syncBots() { // bring the bot count to the wanted number (humans first) and keep the teams even
    if (!this.humans()) return;
    const bots = this.bots(), want = Math.max(0, Math.min(this.botsWant, MAX_PLAYERS - this.humans()));
    while (bots.length > want) { const c = this.counts(), big = c.q >= c.n ? 'q' : 'n'; let i = bots.findIndex((b) => b.team === big); if (i < 0) i = bots.length - 1; this.leave(bots.splice(i, 1)[0]); }
    while (bots.length < want) bots.push(this.addBot());
    if (this.mode !== 'ffa') for (let k = 0; k < 6; k++) {
      const c = this.counts(), big = c.q - c.n >= 2 ? 'q' : c.n - c.q >= 2 ? 'n' : ''; if (!big) break;
      const carrier = this.r && this.r.bomb && this.r.bomb.state === 'carried' ? this.r.bomb.carrier : 0;
      const b = bots.find((x) => x.team === big && x.id !== carrier) || bots.find((x) => x.team === big); if (!b) break;
      this.dropBomb(b);
      b.team = big === 'q' ? 'n' : 'q'; b.alive = false; b.hp = 0; this.broadcast({ t: 'team', id: b.id, team: b.team }); this.scheduleSpawn(b, 800);
    }
    if (this.mode === 'bomb' && this.r) { this.tryStartRounds(); this.checkRound(); }
  }
  goal() { return this.mode === 'ffa' ? GOAL_FFA : GOAL; }
  foes(a, b) { return a !== b && (this.mode === 'ffa' || a.team !== b.team); }
  pub(p) { return { id: p.id, name: p.name, team: p.team, hp: p.hp, alive: p.alive, k: p.k, d: p.d, v: p.v, ver: p.ver, bot: p.bot ? 1 : undefined, ping: p.ping || undefined, money: this.mode === 'bomb' ? p.money : undefined }; }
  list() { return [...this.players.values()].map((p) => this.pub(p)); }
  spawnIdx() { return (Math.random() * SPAWNS) | 0; }
  send(p, o) { if (!p.ws) return; try { p.ws.send(typeof o === 'string' ? o : json(o)); } catch (e) { /* closed */ } }
  broadcast(o, except) { const s = json(o); for (const p of this.players.values()) if (p !== except) this.send(p, s); }

  onMessage(p, data) {
    if (typeof data !== 'string' || data.length > 400) return;
    const now = Date.now(); p.seen = now;
    if (now - p.win > 1000) { p.win = now; p.msgs = 0; }
    if (++p.msgs > 90 + (p.id === this.host ? 45 * this.botsWant : 0)) return; // flood guard (the host also speaks for the bots)
    let m; try { m = JSON.parse(data); } catch (e) { return; }
    if (!m || typeof m.t !== 'string') return;
    if (m.bot != null) { // the host acting for one of the bots
      if (p.bot || p.id !== this.host || !BOT_MSGS.includes(m.t)) return;
      const b = this.players.get(m.bot); if (!b || !b.bot) return; p = b;
    } else if (m.t === 'bots') {
      if (p.id !== this.host) return; const n = num(m.n, 0, MAX_PLAYERS - 1); if (n === null) return;
      this.botsWant = Math.round(n); this.syncBots();
      this.broadcast({ t: 'bots', n: this.botsWant }); this.broadcast({ t: 'msg', text: this.botsWant ? `Ботів у кімнаті: ${this.botsWant}` : 'Ботів вимкнено' });
      return;
    }

    if (m.t === 's') { // own state (or a bot's, sent by the host): x, z, yaw, pitch, crouch, speed, weapon code (0 rifle, 1 pistol, 2 knife, 3+ weapons picked up on the map), height (jumps, crates; optional)
      const v = m.v; if (!Array.isArray(v) || (v.length !== 7 && v.length !== 8)) return;
      const x = num(v[0], -60, 60), z = num(v[1], -60, 60), yaw = num(v[2], -1e4, 1e4), pitch = num(v[3], -2, 2), spd = num(v[5], 0, 8);
      if (x === null || z === null || yaw === null || pitch === null || spd === null) return;
      const y = v.length === 8 ? (num(v[7], 0, 40) || 0) : 0; // up to 40 m: the admin fly mode
      const w = num(v[6], 0, 39) || 0;
      p.v = [r2(x), r2(z), r2(yaw % (Math.PI * 2)), r2(pitch), v[4] ? 1 : 0, r2(spd), Math.round(w), r2(y)];
      if (p.alive) this.broadcast({ t: 's', id: p.id, v: p.v }, p.bot ? null : p);
    } else if (m.t === 'f') { // shot for tracer and sound
      if ((!p.alive && m.w !== 19 && !this.late(p, m.w, now)) || !Array.isArray(m.a) || !Array.isArray(m.b) || m.a.length !== 3 || m.b.length !== 3) return; // 19: a mine or tripwire going off, also after its owner died
      const a = m.a.map((n) => num(n, -200, 200)), b = m.b.map((n) => num(n, -200, 200));
      if (a.includes(null) || b.includes(null)) return;
      p.safeUntil = 0; // shooting ends the spawn protection
      this.broadcast({ t: 'f', id: p.id, a: a.map(r2), b: b.map(r2), w: Math.round(num(m.w, 0, 63) || 0) }, p.bot ? null : p);
    } else if (m.t === 'h') { // shooter reports a hit
      if (this.phase !== 'play' || (!p.alive && m.w !== 20 && !this.late(p, m.w, now))) return; // 20: blast of a mine or tripwire, it outlives its owner
      if (this.mode === 'bomb' && this.r && (this.r.phase === 'buy' || this.r.phase === 'over')) return;
      if (now - p.hitWin > 1000) { p.hitWin = now; p.hits = 0; }
      if (++p.hits > 30) return; // faster than any weapon fires
      const tgt = this.players.get(m.to); let dmg = num(m.dmg, 0, BUCKSHOT.has(m.w) ? 240 : m.w === 8 ? 200 : 110); // a shotgun at arm's length beats armour
      if (!tgt || !tgt.alive || !this.foes(tgt, p) || !dmg) return;
      if (tgt.safeUntil && now < tgt.safeUntil) return; // just spawned
      if (tgt.god) return; // admin immortality (easter egg in the client)
      if (this.mode === 'bomb' && tgt.armor > 0 && (!m.head || tgt.helmet)) { const absorbed = dmg * (m.head ? .45 : .5); dmg -= absorbed; tgt.armor = Math.max(0, tgt.armor - absorbed * .9); }
      tgt.hp = Math.max(0, Math.round(tgt.hp - dmg));
      this.broadcast({ t: 'hp', id: tgt.id, hp: tgt.hp, by: p.id, ar: Math.round(tgt.armor) });
      if (tgt.hp <= 0) this.kill(tgt, p, !!m.head, Math.round(num(m.w, 0, 63) || 0));
    } else if (m.t === 'team') {
      const want = m.team; if (this.mode === 'ffa' || !TEAMS.includes(want) || want === p.team) return;
      const c = this.counts(); if (c[want] - c[p.team] >= 1) return this.send(p, { t: 'msg', text: 'Команди вже нерівні, зміна недоступна' });
      p.team = want; p.alive = false; p.hp = 0;
      this.broadcast({ t: 'team', id: p.id, team: want });
      if (this.mode === 'bomb' && this.r) { const b = this.r.bomb; if (b.state === 'carried' && b.carrier === p.id) { b.state = 'dropped'; b.carrier = 0; b.x = p.v ? p.v[0] : 0; b.z = p.v ? p.v[1] : 0; this.broadcast({ t: 'bomb', b }); } this.checkRound(); this.tryStartRounds(); }
      this.scheduleSpawn(p, 800);
      this.syncBots();
    } else if (m.t === 'adm') { // easter egg admin panel: immortality on or off for this player
      p.god = !!m.god;
    } else if (m.t === 'away') { // tab hidden / shown: the bots move to a browser that is in front
      p.away = !!m.on; if (p.away ? p.id === this.host : this.players.size) this.electHost();
    } else if (this.mode === 'bomb' && this.r) {
      this.bombMsg(p, m, now);
    }
    if (m.t === 'ping') {
      this.send(p, { t: 'pong', c: m.c, now });
      const g = Math.round(+m.p); if (g > 0 && g < 10000 && g !== p.ping) { p.ping = g; this.broadcast({ t: 'pg', id: p.id, p: g }, p); } // everyone's delay for the Tab table
    }
  }

  kill(victim, killer, head, w) {
    if (this.mode === 'bomb') return this.roundKill(victim, killer, head, w);
    victim.alive = false; victim.diedAt = Date.now(); victim.d++; killer.k++; this.score[killer.team]++;
    this.broadcast({ t: 'kill', id: victim.id, by: killer.id, head, score: this.score, k: killer.k, d: victim.d });
    if (this.mode === 'ffa' ? killer.k >= GOAL_FFA : this.score[killer.team] >= GOAL) this.endMatch(this.mode === 'ffa' ? killer.id : killer.team);
    else this.scheduleSpawn(victim, RESPAWN_MS);
  }

  /* ================= bomb mode ================= */
  site(name) {
    const fx = SITE_FIXED[this.map]; if (fx) return { x: fx[name][0], z: fx[name][1] };
    const def = this.r.atk === 'n' ? 'q' : 'n', st = SITE_DEF[this.map] || SITE_DEF.office; return { x: def === 'q' ? -st.x : st.x, z: st[name] };
  }
  near(p, pos, r) { return p.v && Math.hypot(p.v[0] - pos.x, p.v[1] - pos.z) <= r; }
  alive(team) { let n = 0; for (const p of this.players.values()) if (p.team === team && p.alive) n++; return n; }
  roundInfo(p) {
    if (this.mode !== 'bomb' || !this.r) return null; const r = this.r;
    return { phase: r.phase, n: r.n, endsAt: r.endsAt, buyUntil: r.buyUntil || 0, atk: r.atk, wins: r.wins, bomb: r.bomb, money: p ? p.money : 0, armor: p ? Math.round(p.armor) : 0, helmet: p ? p.helmet : false, kit: p ? p.kit : false, now: Date.now() };
  }
  sendRound(extra) { for (const p of this.players.values()) this.send(p, Object.assign({ t: 'round', r: this.roundInfo(p) }, extra || {})); }
  pay(p, amount) { p.money = Math.max(0, Math.min(MONEY_MAX, p.money + amount)); }
  tryStartRounds() { const c = this.counts(); if (this.r.phase === 'warm' && c.q > 0 && c.n > 0) { this.r.n = 0; this.newRound(true); } }
  newRound(first) {
    const r = this.r; r.n++; r.phase = 'buy'; r.endsAt = Date.now() + BUY_MS; r.buyUntil = r.endsAt; r.planter = 0;
    if (first) { r.wins = { q: 0, n: 0 }; r.loss = { q: 0, n: 0 }; r.atk = 'n'; for (const p of this.players.values()) { p.money = MONEY0; p.armor = 0; p.helmet = false; p.kit = false; p.k = 0; p.d = 0; } }
    if (r.n === HALF + 1) { r.atk = r.atk === 'n' ? 'q' : 'n'; r.loss = { q: 0, n: 0 }; for (const p of this.players.values()) { p.money = MONEY0; p.armor = 0; p.helmet = false; p.kit = false; } }
    const atk = [...this.players.values()].filter((p) => p.team === r.atk);
    const pool = atk.some((p) => !p.bot) ? atk.filter((p) => !p.bot) : atk;
    r.bomb = { state: atk.length ? 'carried' : 'none', carrier: atk.length ? pool[(Math.random() * pool.length) | 0].id : 0, x: 0, z: 0, site: '', at: 0 };
    let i = 0; const botSpawns = [];
    for (const p of this.players.values()) {
      clearTimeout(p.spawnTimer); const fresh = !p.alive || first || r.n === HALF + 1; p.hp = 100; p.alive = true; p.act = ''; const sp = i++ % SPAWNS;
      if (p.bot) botSpawns.push({ t: 'spawn', id: p.id, sp, team: p.team, round: 1 }); else this.send(p, { t: 'round', r: this.roundInfo(p), sp, keep: !fresh });
    }
    botSpawns.forEach((m) => this.broadcast(m)); // after the round info, so the host already knows who attacks (side of the base)
    this.broadcast({ t: 'rlist', players: this.list() });
  }
  roundKill(victim, killer, head, w) {
    const r = this.r; victim.alive = false; victim.diedAt = Date.now(); victim.d++; victim.act = ''; victim.armor = 0; victim.helmet = false; victim.kit = false;
    if (killer && killer !== victim) { killer.k++; if (r.phase !== 'warm') this.pay(killer, KILL_CASH(w)); this.send(killer, { t: 'money', money: killer.money }); }
    this.broadcast({ t: 'kill', id: victim.id, by: killer ? killer.id : 0, head, score: r.wins, k: killer ? killer.k : 0, d: victim.d });
    if (r.bomb.state === 'carried' && r.bomb.carrier === victim.id) { r.bomb.state = 'dropped'; r.bomb.carrier = 0; r.bomb.x = victim.v ? victim.v[0] : 0; r.bomb.z = victim.v ? victim.v[1] : 0; this.broadcast({ t: 'bomb', b: r.bomb }); }
    if (r.phase === 'warm') { this.scheduleSpawn(victim, RESPAWN_MS); return; }
    this.checkRound();
  }
  checkRound() {
    const r = this.r; if (r.phase !== 'live' && r.phase !== 'planted') return;
    const def = r.atk === 'n' ? 'q' : 'n';
    if (!this.alive(def)) return this.endRound(r.atk, 'elim');
    if (r.phase === 'live' && !this.alive(r.atk)) return this.endRound(def, 'elim');
  }
  endRound(win, why) {
    const r = this.r; if (r.phase === 'over') return; r.phase = 'over'; r.endsAt = Date.now() + OVER_MS;
    const lose = win === 'q' ? 'n' : 'q'; r.wins[win]++; r.loss[win] = 0; r.loss[lose] = Math.min(4, r.loss[lose] + 1);
    for (const p of this.players.values()) {
      if (p.team === win) this.pay(p, WIN_CASH);
      else this.pay(p, Math.min(LOSS_MAX, LOSS_CASH + LOSS_STEP * (r.loss[lose] - 1)) + (p.team === r.atk && r.planter ? PLANT_TEAM : 0));
    }
    this.score = r.wins;
    this.sendRound({ win, why });
    if (r.wins[win] >= ROUNDS_TO_WIN) this.endT = setTimeout(() => this.endMatch(win), 2500);
    else if (r.n >= HALF * 2 + 1) this.endT = setTimeout(() => this.endMatch(r.wins.q === r.wins.n ? 'draw' : r.wins.q > r.wins.n ? 'q' : 'n'), 2500);
  }
  roundTick(now) {
    const r = this.r; if (!r || this.phase !== 'play') return;
    if (r.phase === 'warm') return;
    const c = this.counts(); if (!c.q || !c.n) { r.phase = 'warm'; r.bomb = { state: 'none' }; this.sendRound(); for (const p of this.players.values()) if (!p.alive) this.scheduleSpawn(p, 1000); return; }
    if (now < r.endsAt) return;
    if (r.phase === 'buy') { r.phase = 'live'; r.endsAt = now + ROUND_MS; r.buyUntil = now + BUY_LATE_MS; this.sendRound(); }
    else if (r.phase === 'live') this.endRound(r.atk === 'n' ? 'q' : 'n', 'time');
    else if (r.phase === 'planted') { // explosion: hurts everyone close, attackers win
      const b = r.bomb; b.state = 'exploded';
      for (const p of this.players.values()) { if (!p.alive || !p.v || p.god) continue; const d = Math.hypot(p.v[0] - b.x, p.v[1] - b.z); if (d < 14) { p.hp = Math.max(0, Math.round(p.hp - 130 * (1 - d / 14))); this.broadcast({ t: 'hp', id: p.id, hp: p.hp, by: 0 }); if (p.hp <= 0) { p.alive = false; p.d++; this.broadcast({ t: 'kill', id: p.id, by: 0, head: false, score: r.wins, k: 0, d: p.d }); } } }
      this.broadcast({ t: 'bomb', b }); this.endRound(r.atk, 'boom');
    } else if (r.phase === 'over') this.newRound(false);
  }
  bombMsg(p, m, now) {
    const r = this.r, b = r.bomb, def = r.atk === 'n' ? 'q' : 'n';
    if (m.t === 'buy') {
      const item = String(m.item || ''), price = PRICE[item];
      const canBuy = r.phase === 'warm' || r.phase === 'buy' || (r.phase === 'live' && now < r.buyUntil);
      if (!price || !p.alive || !canBuy) return this.send(p, { t: 'buy', ok: false, item, money: p.money, why: canBuy ? '' : 'time' });
      if (item === 'kit' && (p.team !== def || p.kit)) return this.send(p, { t: 'buy', ok: false, item, money: p.money });
      if ((item === 'armor' && p.armor >= 100) || (item === 'helmet' && p.armor >= 100 && p.helmet)) return this.send(p, { t: 'buy', ok: false, item, money: p.money, why: 'have' });
      const cost = item === 'helmet' && p.armor >= 100 ? 350 : price;
      if (r.phase !== 'warm' && p.money < cost) return this.send(p, { t: 'buy', ok: false, item, money: p.money, why: 'money' });
      if (r.phase !== 'warm') p.money -= cost;
      if (item === 'armor') p.armor = 100; else if (item === 'helmet') { p.armor = 100; p.helmet = true; } else if (item === 'kit') p.kit = true;
      return this.send(p, { t: 'buy', ok: true, item, money: p.money, armor: Math.round(p.armor), helmet: p.helmet, kit: p.kit });
    }
    if (!p.alive || (r.phase !== 'live' && r.phase !== 'planted')) return;
    if (m.t === 'bpick' && b.state === 'dropped' && p.team === r.atk && this.near(p, b, 1.8)) { b.state = 'carried'; b.carrier = p.id; this.broadcast({ t: 'bomb', b }); }
    else if (m.t === 'act') { // start planting / defusing (the room times it)
      if (m.a === 'plant' && r.phase === 'live' && b.state === 'carried' && b.carrier === p.id && ['A', 'B'].includes(m.site) && this.near(p, this.site(m.site), SITE_R + .6)) { p.act = 'plant'; p.actT = now; p.actSite = m.site; this.broadcast({ t: 'act', id: p.id, a: 'plant' }, p); }
      else if (m.a === 'defuse' && r.phase === 'planted' && p.team === def && this.near(p, b, 2.2)) { p.act = 'defuse'; p.actT = now; this.broadcast({ t: 'act', id: p.id, a: 'defuse' }, p); }
      else if (m.a === 'stop') { p.act = ''; this.broadcast({ t: 'act', id: p.id, a: 'stop' }, p); }
    } else if (m.t === 'done') {
      if (p.act === 'plant' && now - p.actT >= PLANT_MS - 350 && r.phase === 'live' && b.carrier === p.id && this.near(p, this.site(p.actSite), SITE_R + .9)) {
        p.act = ''; r.phase = 'planted'; r.endsAt = now + BOMB_MS; r.planter = p.id; Object.assign(b, { state: 'planted', carrier: 0, x: p.v[0], z: p.v[1], site: p.actSite, at: now + BOMB_MS });
        this.pay(p, PLANT_CASH); this.send(p, { t: 'money', money: p.money }); this.sendRound();
      } else if (p.act === 'defuse' && now - p.actT >= (p.kit ? KIT_MS : DEFUSE_MS) - 350 && r.phase === 'planted' && this.near(p, b, 2.4)) {
        p.act = ''; b.state = 'defused'; this.pay(p, DEFUSE_CASH); this.send(p, { t: 'money', money: p.money }); this.broadcast({ t: 'bomb', b, by: p.id }); this.endRound(def, 'defuse');
      }
    }
  }

  scheduleSpawn(p, ms) {
    clearTimeout(p.spawnTimer);
    p.spawnTimer = setTimeout(() => {
      if (!this.players.has(p.id) || this.phase !== 'play') return;
      if (this.mode === 'bomb' && this.r && this.r.phase !== 'warm') return; // rounds: wait for the next one
      p.hp = 100; p.alive = true; p.safeUntil = Date.now() + SAFE_MS;
      this.broadcast({ t: 'spawn', id: p.id, sp: this.spawnIdx(), team: p.team });
    }, ms);
  }

  endMatch(winner) {
    if (this.phase !== 'play') return;
    this.phase = 'end';
    for (const p of this.players.values()) clearTimeout(p.spawnTimer);
    this.broadcast({ t: 'end', winner, score: this.score, board: this.list() });
    clearTimeout(this.endT); this.endT = setTimeout(() => this.resetMatch(true), BREAK_MS);
  }

  resetMatch(announce) {
    clearTimeout(this.endT); this.phase = 'play'; this.score = { q: 0, n: 0 }; this.endsAt = Date.now() + (this.mode === 'bomb' ? 60 * 60 * 1000 : MATCH_MS);
    for (const p of this.players.values()) { p.k = 0; p.d = 0; p.hp = 100; p.alive = true; p.safeUntil = Date.now() + SAFE_MS; clearTimeout(p.spawnTimer); p.money = MONEY0; p.armor = 0; p.helmet = false; p.kit = false; }
    if (this.mode === 'bomb') this.r = { phase: 'warm', n: 0, endsAt: 0, atk: 'n', wins: { q: 0, n: 0 }, loss: { q: 0, n: 0 }, bomb: { state: 'none' }, planter: 0 };
    clearInterval(this.clock);
    this.clock = setInterval(() => {
      if (!this.humans()) { clearInterval(this.clock); this.clock = null; return; }
      this.report(false); this.hostCheck(Date.now());
      if (this.mode === 'bomb') { this.roundTick(Date.now()); return; }
      if (this.phase !== 'play' || Date.now() < this.endsAt) return;
      if (this.mode === 'ffa') { const top = [...this.players.values()].sort((a, b) => b.k - a.k || a.d - b.d); this.endMatch(!top.length || (top[1] && top[1].k === top[0].k) ? 'draw' : top[0].id); }
      else this.endMatch(this.score.q === this.score.n ? 'draw' : this.score.q > this.score.n ? 'q' : 'n');
    }, this.mode === 'bomb' ? 250 : 1000);
    if (announce) {
      for (const p of this.players.values()) this.send(p, { t: 'start', score: this.score, endsAt: this.endsAt, now: Date.now(), sp: this.spawnIdx(), players: this.list(), round: this.roundInfo(p) });
      for (const b of this.bots()) this.broadcast({ t: 'spawn', id: b.id, sp: this.spawnIdx(), team: b.team });
      if (this.mode === 'bomb') this.tryStartRounds();
    }
  }

  leave(p) {
    if (!this.players.has(p.id)) return;
    clearTimeout(p.spawnTimer);
    this.players.delete(p.id);
    this.broadcast({ t: 'leave', id: p.id });
    if (!p.bot) this.report(true);
    if (this.mode === 'bomb' && this.r) { const b = this.r.bomb; if (b.state === 'carried' && b.carrier === p.id) { b.state = 'dropped'; b.carrier = 0; b.x = p.v ? p.v[0] : 0; b.z = p.v ? p.v[1] : 0; this.broadcast({ t: 'bomb', b }); } this.checkRound(); }
    if (p.bot) return;
    if (!this.humans()) { for (const b of this.bots()) { clearTimeout(b.spawnTimer); this.players.delete(b.id); } this.host = 0; clearInterval(this.clock); this.clock = null; return; }
    if (this.host === p.id) this.electHost();
    this.syncBots(); // a freed slot goes back to a bot
  }
}
