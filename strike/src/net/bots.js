import './client.js'; // keeps evaluation order
import { mpFixed } from '../data/levels.js';
import { V3, angDiff, clamp, rnd } from '../core/math.js';
import { L, N, P, bombOn, isFfa, mpOn } from '../core/state.js';
import { hAt, hasLOS, shotTrace, stepOk } from '../physics/world.js';
import { astar, walkAt } from '../physics/nav.js';
import { GUNS, GUN_CODES, RND_SEC, rndOn } from '../weapons/catalog.js';
import { LIFT, inShaft, liftGo, netY } from '../level/build.js';
import { BOT_SQUAD, MOVE, PERC, THINK_DT, botBody, pathWish } from '../bots/body.js';
import { botEye } from '../bots/ai.js';
import { DEFUSE_S, PLANT_S, SITE, defTeam, mpSend, sitePos } from './client.js';

/* ================= ONLINE BOTS (AI runs in the host's browser, the room counts their hits) ================= */
const NB = new Map(), NB_ACC = .3, NB_REACT = .45, NB_SPEED = 4;
/* bot experience: learned from every kill in rooms this browser hosts, kept in localStorage per map
   - roles: kills / deaths per role; new bots pick the role that has paid off on this map more often
   - hot spots: where humans kill bots from; bots slow down, crouch and check those angles, snipers watch them
   - skill: if humans out-kill the bots, aim and reaction improve; if bots dominate, they ease off */
const NBB_KEY = 'mgStrikeBotBrain';
let NBB = (() => { try { return JSON.parse(localStorage.getItem(NBB_KEY)) || {}; } catch (e) { return {}; } })(), nbbDirty = 0;
function nbBrain() {
  const k = N.map || 'office', m = NBB[k] || (NBB[k] = { roles: { rifle: [0, 0], sniper: [0, 0], knife: [0, 0] }, hot: {}, bk: 0, hk: 0, games: 0 });
  const ratio = (m.bk + 4) / (m.hk + 4); // bot kills of humans vs human kills of bots
  m.acc = clamp(NB_ACC * Math.pow(ratio, -.45), .2, .44); m.react = clamp(NB_REACT * Math.pow(ratio, .35), .28, .7);
  return m;
}
function nbbSave(force) { if (!force && ++nbbDirty < 6) return; nbbDirty = 0; try { localStorage.setItem(NBB_KEY, JSON.stringify(NBB)); } catch (e) {} }
addEventListener('pagehide', () => { if (nbbDirty) nbbSave(true); });
function nbRole() { // roles that pay off are picked more (each still keeps a floor)
  const r = nbBrain().roles, w = {}; let sum = 0;
  for (const k of ['rifle', 'sniper', 'knife']) { const [ki, de] = r[k]; w[k] = Math.max(.12, (ki + 3) / (de + 3)) * (k === 'rifle' ? 1.6 : 1); sum += w[k]; }
  let x = Math.random() * sum; for (const k in w) { x -= w[k]; if (x <= 0) return k; } return 'rifle';
}
function nbLearn(m) { // a kill in a room this browser hosts
  const B = nbBrain(), vb = NB.get(m.id), kb = NB.get(m.by);
  if (kb && kb.role) B.roles[kb.role][0]++;
  if (vb && vb.role) B.roles[vb.role][1]++;
  if (vb && m.by && !kb) { // a human killed a bot: remember where the shooter stood
    B.hk++; const kp = m.by === N.id ? P.pos : (N.players.get(m.by) || {}).pos;
    if (kp) { const key = Math.round(kp.x) + ',' + Math.round(kp.z); B.hot[key] = (B.hot[key] || 0) + 1; }
    const ks = Object.keys(B.hot); if (ks.length > 60) { ks.sort((a, c) => B.hot[a] - B.hot[c]); ks.slice(0, ks.length - 60).forEach((q) => delete B.hot[q]); }
  }
  if (kb && !NB.get(m.id) && m.id) B.bk++;
  nbbSave();
}
function nbHotSpots() { const B = nbBrain(); return Object.entries(B.hot).filter((e) => e[1] >= 2).sort((a, c) => c[1] - a[1]).slice(0, 8).map(([k, w]) => { const [x, z] = k.split(',').map(Number); return { x, z, w }; }); }
const isHost = () => mpOn() && N.host === N.id;
function mpLiving() { // everyone alive we know a position for: me, the other players, this host's bots
  const out = []; if (P.alive && N.id) out.push({ id: N.id, team: N.team, x: P.pos.x, z: P.pos.z });
  for (const rp of N.players.values()) { if (!rp.alive) continue; const nb = NB.get(rp.id); const p = nb && nb.alive ? nb.pos : rp.pos; if (p) out.push({ id: rp.id, team: rp.team, x: p.x, z: p.z }); }
  return out;
}
function mpSpawnPoint(team, sp, id) {
  const side = mpFixed() && N.mode === 'bomb' && N.round ? (team === defTeam() ? 'q' : 'n') : team;
  const list = (L.tsp && (isFfa() ? L.tsp.q.concat(L.tsp.n) : L.tsp[side])) || [{ x: 0, z: 0 }], live = mpLiving().filter((f) => f.id !== id);
  let base = list[(sp | 0) % list.length];
  if (N.mode !== 'bomb') { // respawn: the base point farthest from living enemies (a little random so it is not predictable)
    const foes = live.filter((f) => isFfa() || f.team !== team); let best = -1;
    const cand = list.slice(); if (L.walk) list.forEach((b0) => { for (let k = 0; k < 6; k++) { const x = Math.round(b0.x + (Math.random() * 2 - 1) * 5) + (b0.x % 1), z = Math.round(b0.z + (Math.random() * 2 - 1) * 5) + (b0.z % 1); if (nbFree(x, z)) cand.push({ x, z }); } }); // team respawn: anywhere around the base, not one fixed point
    if (isFfa() && L.walk) for (let k = 0; k < 80; k++) { // free for all: any open floor of the map counts, not only the base points
      const c = (Math.random() * L.W) | 0, r = (Math.random() * L.H) | 0, x = c - L.W / 2 + .5, z = r - L.H / 2 + .5; if (nbFree(x, z) && nbFree(x + .6, z) && nbFree(x - .6, z)) cand.push({ x, z });
    }
    for (const s of cand) { let m = 60; for (const f of foes) m = Math.min(m, Math.hypot(f.x - s.x, f.z - s.z)); m += Math.random() * 2; if (m > best) { best = m; base = s; } }
  }
  // a free spot at that point: the centre or one around it, picked by id so two people spawning at once do not stack
  const ring = [[0, 0]]; for (let k = 0; k < 8; k++) ring.push([Math.sin(k * Math.PI / 4) * 1.1, Math.cos(k * Math.PI / 4) * 1.1]);
  const far = []; for (let k = 0; k < 10; k++) far.push([Math.sin(k * Math.PI / 5 + .3) * 2.1, Math.cos(k * Math.PI / 5 + .3) * 2.1]);
  const sh = (id | 0) % ring.length, cand = ring.slice(sh).concat(ring.slice(0, sh), far);
  for (const [dx, dz] of cand) { const x = base.x + dx, z = base.z + dz; if (!nbFree(x, z) || live.some((f) => Math.hypot(f.x - x, f.z - z) < 1)) continue; return { x, z, base }; }
  return { x: base.x, z: base.z, base };
}
const NB_RND = ['ak', 'shotgun', 'sawedoff', 'double', 'pump590', 'autoshot', 'sniper', 'smg', 'smg2', 'mp5', 'revolver'].map((k) => GUN_CODES.indexOf(k)); // codes below 13: from 13 up a shot message means grenades and flame
const nbRndCode = () => NB_RND[Math.random() * NB_RND.length | 0];
const NB_HIT = { shotgun: (d, h) => clamp(Math.round((h ? 95 : 80) - d * 5), 8, 90), revolver: (d, h) => (h ? 95 : 42), smg: (d, h) => (h ? 50 : 17) }; // random weapon mode: a bot's bullet hurts like the gun it holds
function nbSpawn(id, sp, team) {
  const rp = N.players.get(id); if (!rp || !L) return;
  team = team || rp.team; const b = NB.get(id) || { id, pos: new V3() }; NB.set(id, b); b.alive = false; const s = mpSpawnPoint(team, sp, id);
  let role = nbRole(), wc = role === 'knife' ? 2 : 0; const rg = rndOn(); if (rg) { wc = nbRndCode(); role = wc === NB_SNIPER ? 'sniper' : 'rifle'; }
  rp.hp = 100; b.lastHp = 100;
  Object.assign(b, { lift: null, lp: 0, up: false, role, wcode: wc, hasSniper: rg && role === 'sniper', perch: null, perchT: 0, hide: null, hideCd: 0, crouch: false, moveSpd: 0, team, alive: true, path: null, pathI: 0, repathT: 0, tgt: null, seeT: -9, nextFire: 0, burst: 0, sendT: 0, speed: 0, act: '', actEnd: 0, scanT: 0, strafeT: 0, strafe: 1, pitch: 0, hv: { x: 0, z: 0 }, cmd: { x: 0, z: 0, s: 0 }, s: 1, contact: 0, cand: null, aimF: null, lastSeen: null, lastSeenT: -99, heard: null, heardT: -99, roam: null, alertT: 0, simAcc: 0, site: Math.random() < .5 ? 'A' : 'B' });
  b.pos.set(s.x, hAt(s.x, s.z), s.z); b.yaw = mpFixed() ? Math.atan2(s.base.x, s.base.z) : s.base.z < 0 ? Math.PI : 0; b.lookYaw = b.yaw; nbSend(b);
}
function nbAdoptAll() { // this browser just became the host: carry on with the bots where they stand
  for (const rp of N.players.values()) {
    if (!rp.bot) continue; const last = rp.buf.length ? rp.buf[rp.buf.length - 1].v : null;
    if (!last) { if (rp.alive) nbSpawn(rp.id, (Math.random() * 4) | 0, rp.team); continue; }
    nbSpawn(rp.id, 0, rp.team); const b = NB.get(rp.id); b.pos.set(last[0], hAt(last[0], last[1]), last[1]); b.yaw = b.lookYaw = last[2]; b.alive = rp.alive;
  }
}
function nbFree(x, z) { return walkAt(x + .28, z + .28) && walkAt(x - .28, z + .28) && walkAt(x + .28, z - .28) && walkAt(x - .28, z - .28); }
function nbStep(b, dx, dz, d) { const l = Math.hypot(dx, dz) || 1, nx = b.pos.x + dx / l * d, nz = b.pos.z + dz / l * d; if (nbFree(nx, b.pos.z) && stepOk(b.pos.x, b.pos.z, nx, b.pos.z)) b.pos.x = nx; if (nbFree(b.pos.x, nz) && stepOk(b.pos.x, b.pos.z, b.pos.x, nz)) b.pos.z = nz; }
function nbSend(b) { mpSend({ t: 's', bot: b.id, v: [+b.pos.x.toFixed(2), +b.pos.z.toFixed(2), +b.yaw.toFixed(3), +b.pitch.toFixed(2), b.crouch ? 1 : 0, +b.speed.toFixed(2), b.wcode || 0, netY(b.pos)] }); }
function nbTargets() {
  const t = []; if (P.alive) t.push({ id: N.id, team: N.team, x: P.pos.x, y: P.pos.y, z: P.pos.z, crouch: P.crouch, moving: P.speed > 1, yaw: P.yaw });
  for (const rp of N.players.values()) {
    if (!rp.alive || !rp.pos) continue; const nb = NB.get(rp.id);
    if (nb) { if (nb.alive) t.push({ id: rp.id, team: rp.team, x: nb.pos.x, y: nb.pos.y, z: nb.pos.z, crouch: nb.crouch, moving: nb.speed > 1, yaw: nb.yaw }); }
    else if (rp.unit && rp.unit.o.visible) t.push({ id: rp.id, team: rp.team, x: rp.pos.x, y: rp.pos.y, z: rp.pos.z, crouch: rp.crouch, moving: true, yaw: rp.unit.o.rotation.y - Math.PI });
  }
  return t;
}
function nbShoot(b) {
  const t = b.tgt, d = Math.hypot(t.x - b.pos.x, t.z - b.pos.z);
  const sn = b.wcode === NB_SNIPER;
  const gk = GUNS[GUN_CODES[b.wcode || 0]] || GUNS.ak, nh = rndOn() && NB_HIT[gk.sfx];
  if (sn) b.nextFire = L.time + rnd(1.3, 1.9);
  else if (nh && (gk.pellets || gk.id === 'revolver')) b.nextFire = L.time + (gk.pellets ? rnd(.8, 1.2) : rnd(.5, .75));
  else { b.burst++; b.nextFire = L.time + (b.burst >= 4 ? rnd(.35, .65) : .11); if (b.burst >= 4) b.burst = 0; }
  // the bullet: a ray from the eyes along the aim (with the weapon's spread), first wall or body takes it
  const cy = Math.cos(b.pitch), g = GUNS[sn ? 'sniper' : 'ak'] || GUNS.ak, sp = (sn ? .002 : g.spread * 2) + ((b.speed || 0) > 1.3 ? g.moveSpread : 0);
  const dir = new V3(Math.sin(b.aimF) * cy, Math.sin(b.pitch), Math.cos(b.aimF) * cy); dir.x += rnd(-sp, sp); dir.y += rnd(-sp, sp); dir.z += rnd(-sp, sp); dir.normalize();
  const eye = new V3(b.pos.x, b.pos.y + (b.crouch ? 1.05 : 1.5), b.pos.z), wall = shotTrace(eye, dir, 60).wr.t, h = rayFoe(eye, dir, t, wall);
  const muz = new V3(b.pos.x + Math.sin(b.aimF) * .45, eye.y - .2, b.pos.z + Math.cos(b.aimF) * .45);
  if (!hasLOS(muz, eye.clone().addScaledVector(dir, Math.min(1.6, wall)))) { b.burst = 0; b.nextFire = L.time + .3; return; } // cover in front of the barrel: do not fire into it
  const end = eye.clone().addScaledVector(dir, h ? h.t : Math.min(wall, 60)), a = [muz.x, muz.y, muz.z], e = [end.x, end.y, end.z];
  mpSend({ t: 'f', bot: b.id, a: a.map((v) => +v.toFixed(2)), b: e.map((v) => +v.toFixed(2)), w: b.wcode || 0 });
  nbHear(b.pos.x, b.pos.z, b.id);
  if (h) mpSend({ t: 'h', bot: b.id, to: t.id, dmg: sn ? (h.head ? 110 : 90) : nh ? nh(d, h.head) : h.head ? 75 : 24, head: h.head, w: b.wcode || 0 });
}
function nbWalkTo(b, x, z, dt, near) { // follow an A* path; false once within `near`
  if (Math.hypot(x - b.pos.x, z - b.pos.z) < (near || .8)) return false;
  if (!b.path || b.pathI >= b.path.length || L.time > b.repathT || !b.goal || Math.hypot(b.goal.x - x, b.goal.z - z) > 1.5) { b.path = astar(b.pos.x, b.pos.z, x, z); b.pathI = 0; b.goal = { x, z }; b.repathT = L.time + 2.5 + Math.random(); }
  const w = pathWish(b, b.moveSpd || NB_SPEED); if (!w) return false; // same braking path follow as the campaign bots
  b.cmd = { x: w.x, z: w.z, s: w.s }; if (!b.tgt) b.lookYaw = Math.atan2(-w.x, -w.z); // online models face -z: yaw = direction + pi
  return true;
}
function nbObjective(b, dt) {
  const r = N.round, bomb = N.bomb || { state: 'none' };
  if (!bombOn() || !r || r.phase === 'warm') { // team / free for all / warm-up: hunt the nearest foe
    let best = null, bd = 1e9; // what this bot knows, not where everyone is: last seen, last heard, or a place to check
    if (b.lastSeen && L.time - b.lastSeenT < 8) best = b.lastSeen; else if (b.heard && L.time - b.heardT < 8) best = b.heard;
    if (best && Math.hypot(best.x - b.pos.x, best.z - b.pos.z) < 1.5) { if (best === b.lastSeen) b.lastSeenT = -99; else b.heardT = -99; best = null; }
    if (!best && b.alertT > L.time) { b.moveSpd = 0; return; } // heard something far: hold and watch
    if (!best) { if (!b.roam || Math.hypot(b.roam.x - b.pos.x, b.roam.z - b.pos.z) < 1.5 || L.time > (b.roamT || 0)) { b.roam = nbRoamGoal(b); b.roamT = L.time + 20; } best = b.roam; if (best) b.moveSpd = 3.2; }
    if (best) bd = Math.hypot(best.x - b.pos.x, best.z - b.pos.z);
    if (b.role === 'sniper' && nbSniperIdle(b, dt)) return;
    if (b.role === 'rifle') { for (const h of nbHotSpots()) { const d = Math.hypot(h.x - b.pos.x, h.z - b.pos.z); if (d < 11 && d > 2 && hasLOS(nbA.set(b.pos.x, b.pos.y + 1.5, b.pos.z), nbB.set(h.x, hAt(h.x, h.z) + 1.4, h.z))) { b.crouch = true; b.moveSpd = 2.2; b.watch = Math.atan2(-(h.x - b.pos.x), -(h.z - b.pos.z)); break; } } }
    if (b.role === 'knife' && best && bd < 16) { b.crouch = true; b.moveSpd = 2.4; } // sneak: crouched steps make no sound
    if (best) nbWalkTo(b, best.x, best.z, dt, b.role === 'knife' ? 1 : 2);
    if (b.watch != null && b.crouch) { b.lookYaw = b.watch; b.watch = null; } // pre-aim the learned angle
    return;
  }
  const atk = b.team === r.atk;
  if (atk) {
    if (bomb.state === 'dropped') { if (!nbWalkTo(b, bomb.x, bomb.z, dt, .9) && L.time > (b.pickT || 0)) { b.pickT = L.time + .4; nbSend(b); mpSend({ t: 'bpick', bot: b.id }); } return; }
    if (bomb.state === 'carried' && bomb.carrier === b.id) {
      const s = sitePos(b.site);
      if (nbWalkTo(b, s.x, s.z, dt, SITE.r - .9)) return;
      if (!b.act && L.time > (b.actRetry || 0)) { b.act = 'plant'; b.actOk = false; b.actT = L.time; b.actEnd = L.time + PLANT_S + .2; nbSend(b); mpSend({ t: 'act', bot: b.id, a: 'plant', site: b.site }); }
      return;
    }
    if (bomb.state === 'planted') { nbWalkTo(b, bomb.x + Math.sin(b.id) * 3, bomb.z + Math.cos(b.id) * 3, dt, 1); return; }
    const s = sitePos(b.site); nbWalkTo(b, s.x, s.z, dt, 3); return;
  }
  if (bomb.state === 'planted') {
    if (nbWalkTo(b, bomb.x, bomb.z, dt, 1.4)) return;
    if (!b.act && L.time > (b.actRetry || 0)) { b.act = 'defuse'; b.actOk = false; b.actT = L.time; b.actEnd = L.time + DEFUSE_S + .2; nbSend(b); mpSend({ t: 'act', bot: b.id, a: 'defuse' }); }
    return;
  }
  const s = sitePos(b.site); if (!nbWalkTo(b, s.x + Math.sin(b.id * 2.3) * 2, s.z + Math.cos(b.id * 2.3) * 2, dt, 1)) { b.lookT = (b.lookT || 0) - dt; if (b.lookT <= 0) { b.lookT = rnd(1.2, 2.5); b.lookYaw = Math.atan2(b.pos.x, b.pos.z) + rnd(-1.2, 1.2); } b.yaw += angDiff(b.yaw, b.lookYaw) * Math.min(1, dt * 3); }
}
const NB_SNIPER = GUN_CODES.indexOf('sniper'), nbA = new V3(), nbB = new V3();
function nbHear(x, z, who) { // a shot in the room: the two nearest free bots of the other side go to look, the rest only turn to it
  if (!isHost()) return; const ears = [];
  for (const b of NB.values()) { if (!b.alive || b.id === who || b.tgt) continue; const rp = N.players.get(who); if (rp && !isFfa() && rp.team === b.team) continue;
    const d = Math.hypot(b.pos.x - x, b.pos.z - z); if (d > 38) continue; if (!hasLOS(nbA.set(b.pos.x, b.pos.y + 1.5, b.pos.z), nbB.set(x, hAt(x, z) + 1.2, z)) && d > 21) continue; ears.push([d, b]); }
  ears.sort((a, c) => a[0] - c[0]); let going = [...NB.values()].filter((b) => b.alive && b.heard && L.time - b.heardT < 6).length;
  for (const [d, b] of ears) { const sp = .6 + d * .12;
    if (going < BOT_SQUAD.investigate) { going++; b.heard = { x: x + rnd(-sp, sp), z: z + rnd(-sp, sp) }; b.heardT = L.time; }
    else { b.lookYaw = Math.atan2(-(x - b.pos.x), -(z - b.pos.z)); b.alertT = L.time + 3; } }
}
function nbRoamGoal(b) { // no foe known: walk somewhere plausible (learned hot spots, else any open floor), not straight at a player it cannot know about
  const hs = nbHotSpots(); if (hs.length && Math.random() < .5) { const h = hs[(Math.random() * hs.length) | 0]; if (nbFree(h.x, h.z)) return h; }
  for (let k = 0; k < 40; k++) { const x = ((Math.random() * L.W) | 0) - L.W / 2 + .5, z = ((Math.random() * L.H) | 0) - L.H / 2 + .5; if (nbFree(x, z) && Math.hypot(x - b.pos.x, z - b.pos.z) > 6) return { x, z }; }
  return null;
}
function nbPts(t) { const c = t.crouch, y = t.y || 0; return [[y + (c ? 1.0 : 1.6)], [y + (c ? .8 : 1.2)], [y + (c ? .5 : .8)]].map(([h]) => new V3(t.x, h, t.z)); }
function rayFoe(o, d, t, maxT) { // a foe's hit zones from its network state: head sphere + body cylinder
  const c = t.crouch, y = t.y || 0, hc = y + (c ? 1.0 : 1.6), top = y + (c ? .9 : 1.45), R = .3, hr = .14; let best = maxT, head = false;
  const ox = o.x - t.x, oy = o.y - hc, oz = o.z - t.z, B = ox * d.x + oy * d.y + oz * d.z, C = ox * ox + oy * oy + oz * oz - hr * hr, disc = B * B - C;
  if (disc >= 0) { const q = -B - Math.sqrt(disc); if (q > 0 && q < best) { best = q; head = true; } }
  const a = d.x * d.x + d.z * d.z; if (a > 1e-9) { const bb = ox * d.x + oz * d.z, cc = ox * ox + oz * oz - R * R, dd = bb * bb - a * cc;
    if (dd >= 0) { const sq = Math.sqrt(dd); let t0 = (-bb - sq) / a, t1 = (-bb + sq) / a; if (Math.abs(d.y) > 1e-6) { let ya = (y + .05 - o.y) / d.y, yb = (top - o.y) / d.y; if (ya > yb) [ya, yb] = [yb, ya]; t0 = Math.max(t0, ya); t1 = Math.min(t1, yb); } t0 = Math.max(t0, .01); if (t1 >= t0 && t0 < best) { best = t0; head = false; } } }
  return best < maxT ? { t: best, head } : null;
}
function nbAim(b, dt) { // smooth aim with a drifting error; returns true when the barrel is on the target
  const t = b.tgt, pts = nbPts(t), tp = pts[b.aimPt || 1], acc = nbBrain().acc, sn = b.wcode === NB_SNIPER;
  const wantF = Math.atan2(tp.x - botEye.x, tp.z - botEye.z), wantP = Math.atan2(tp.y - botEye.y, Math.hypot(tp.x - botEye.x, tp.z - botEye.z));
  const E = (.04 + (.44 - acc) * .25) * (sn ? .5 : 1) * (t.moving ? 1.5 : 1), er = b.err || (b.err = { y: 0, p: 0, ty: 0, tp: 0, t: 0 });
  er.t -= dt; if (er.t <= 0) { er.t = rnd(.3, .5); er.ty = rnd(-1, 1) * E; er.tp = rnd(-.7, .7) * E; }
  er.y += (er.ty - er.y) * Math.min(1, dt * 4); er.p += (er.tp - er.p) * Math.min(1, dt * 4);
  if (b.aimF == null) b.aimF = b.yaw - Math.PI; const rate = b.turn * 1.4 * dt;
  b.aimF += clamp(angDiff(b.aimF, wantF + er.y), -rate, rate); b.pitch += clamp(clamp(wantP + er.p, -1.25, 1.25) - b.pitch, -rate, rate);
  b.lookYaw = b.aimF + Math.PI;
  return Math.abs(angDiff(b.aimF, wantF)) + Math.abs(b.pitch - wantP) < (sn ? .05 : .09) + E * 1.5;
}
function nbSniperIdle(b, dt) { // take a sniper rifle lying on the map, then hold a long sightline with the back to a wall
  if (!b.hasSniper) {
    const pk = L.pickups.find((p) => p.type === 'gun' && p.gun === 'sniper' && !p.taken);
    if (pk && nbWalkTo(b, pk.x, pk.z, dt, .7)) return true;
    if (pk) { pk.taken = true; pk.back = L.time + 25; if (pk.mesh) pk.mesh.visible = false; }
    b.hasSniper = true; b.wcode = NB_SNIPER; return true;
  }
  if (!b.perch || L.time > b.perchT) {
    const ps = nbPerches(), hs = nbHotSpots(); let best = null, bs = -1;
    for (const q of ps) { let sc = Math.random() * 2; for (const h of hs) if (hasLOS(nbA.set(q.x, hAt(q.x, q.z) + 1.5, q.z), nbB.set(h.x, hAt(h.x, h.z) + 1.4, h.z))) sc += h.w; if (sc > bs) { bs = sc; best = q; } }
    b.perch = best; if (best && hs.length) { const h = hs.find((o) => hasLOS(nbA.set(best.x, hAt(best.x, best.z) + 1.5, best.z), nbB.set(o.x, hAt(o.x, o.z) + 1.4, o.z))); if (h) best.yaw = Math.atan2(-(h.x - best.x), -(h.z - best.z)); }
    b.perchT = L.time + rnd(18, 30);
  }
  if (!b.perch) return false;
  if (nbWalkTo(b, b.perch.x, b.perch.z, dt, .5)) return true;
  b.crouch = true; b.lookT = (b.lookT || 0) - dt;
  if (b.lookT <= 0) { b.lookT = rnd(1.5, 3); b.lookYaw = b.perch.yaw + rnd(-.7, .7); }
  b.yaw += angDiff(b.yaw, b.lookYaw) * Math.min(1, dt * 2); return true;
}
function nbPerches() { // open cells with a wall close behind and long lines of sight in front
  if (L.nbPerch) return L.nbPerch; const out = [];
  for (let k = 0; k < 200; k++) {
    const x = ((Math.random() * L.W) | 0) - L.W / 2 + .5, z = ((Math.random() * L.H) | 0) - L.H / 2 + .5; if (!nbFree(x, z)) continue;
    let sc = 0, near = 0, far = 0, fy = 0;
    for (let a = 0; a < 8; a++) { const sx = Math.sin(a * Math.PI / 4), sz = Math.cos(a * Math.PI / 4); let d = 0; while (d < 40 && walkAt(x + sx * (d + .5), z + sz * (d + .5))) d += .5; sc += Math.min(d, 30); if (d < 1.2) near++; if (d > far) { far = d; fy = Math.atan2(-sx, -sz); } }
    if (near < 2 || far < 10) continue; out.push({ x, z, sc, yaw: fy });
  }
  out.sort((a, c) => c.sc - a.sc); return (L.nbPerch = out.slice(0, 6));
}
function nbCover(b, t) { // nearest open cell (within 6 m) that the foe cannot see at crouch height
  let best = null, bs = 1e9; nbA.set(t.x, (t.y || 0) + 1.5, t.z);
  const c0 = Math.floor(b.pos.x + L.W / 2), r0 = Math.floor(b.pos.z + L.H / 2);
  for (let dr = -6; dr <= 6; dr++) for (let dc = -6; dc <= 6; dc++) {
    const x = c0 + dc - L.W / 2 + .5, z = r0 + dr - L.H / 2 + .5, d = Math.hypot(x - b.pos.x, z - b.pos.z);
    if (d > 6.5 || d >= bs || !nbFree(x, z) || Math.hypot(x - t.x, z - t.z) < 4) continue;
    if (hasLOS(nbA, nbB.set(x, hAt(x, z) + 1.05, z))) continue; best = { x, z }; bs = d;
  }
  return best;
}
// nobody is safe upstairs: a foe who stays in a lift room gets a visitor
const upIn = (T, t) => t.y > 3.9 && (inShaft(T, t.x, t.z) || (t.x * T.sg > LIFT.room.x0 && t.x * T.sg < LIFT.room.x1 && t.z * T.sg > LIFT.room.z0 && t.z * T.sg < LIFT.room.z1));
const campT = new Map(); // foe id -> since when on a second floor, and when the last bot was sent
function nbStairsCheck(targets) { // the same for houses and galleries: after 6 s the nearest free bot climbs the stairs to look, then another every 8 s
  for (const t of targets) { if (NB.has(t.id)) continue; if (L.def.pit ? t.y > 1 : t.y < 2 || t.y > 3.9) { campT.delete(t.id); continue; } const c = campT.get(t.id) || { since: L.time, sent: 0 }; campT.set(t.id, c); if (c.since > L.time) c.since = L.time;
    if (L.time - c.since < 6 || (c.sent <= L.time && L.time - c.sent < 8)) continue; let best = null, bd = 1e9;
    for (const b of NB.values()) { if (!b.alive || b.lift || b.act || b.tgt || (N.bomb && N.bomb.carrier === b.id) || (!isFfa() && t.team === b.team)) continue; const d = Math.hypot(b.pos.x - t.x, b.pos.z - t.z); if (d < bd) { bd = d; best = b; } }
    if (best) { best.heard = { x: t.x, z: t.z }; best.heardT = L.time + 6; best.lastSeen = null; best.alertT = 0; best.path = null; c.sent = L.time; } }
}
function nbLiftCall(targets) {
  for (const T of L.lifts) { const up = targets.filter((t) => upIn(T, t) && !NB.has(t.id)); if (!up.length) { T.upT = 0; continue; }
    if (!T.upT) T.upT = L.time; if (L.time - T.upT < 4 || L.time < (T.nextBot || 0) || [...NB.values()].some((b) => b.alive && b.lift === T)) continue;
    let best = null, bd = 1e9; for (const b of NB.values()) { if (!b.alive || b.lift || b.act || b.role === 'knife' || (N.bomb && N.bomb.carrier === b.id) || !up.some((t) => isFfa() || t.team !== b.team)) continue; const d = Math.hypot(b.pos.x + T.sg * 1.2, b.pos.z + T.sg * 8.5); if (d < bd) { bd = d; best = b; } }
    if (best) { best.lift = T; best.lp = 0; best.liftT = L.time; T.nextBot = L.time + 7; } }
}
function nbRide(b, dt, targets) { // 0 walk to the door, 1 wait for the cabin, 2 step in, 3 go up, 4 fight in the room, 5 back to the door, 6 wait, 7 step in, 8 go down, 9 step out
  const T = b.lift, sg = T.sg, open = (n) => T.doors[n].k > .6, next = (n) => { b.lp = n; b.liftT = L.time; }; b.speedNow = 0;
  const go = (lx, lz, v) => { const dx = lx * sg - b.pos.x, dz = lz * sg - b.pos.z, d = Math.hypot(dx, dz); if (d < .05) return true; const k = Math.min(d, v * dt) / d; b.pos.x += dx * k; b.pos.z += dz * k; b.speedNow = v; if (!b.tgt) b.lookYaw = Math.atan2(-dx, -dz); return false; };
  const foe = targets.find((t) => upIn(T, t) && t.id !== b.id && (isFfa() || t.team !== b.team)), outward = Math.atan2(-sg, 0);
  if (b.lp < 2) { if (!foe || L.time - b.liftT > 25) { b.lift = null; return; } b.moveSpd = NB_SPEED;
    if (b.lp === 0) { if (!nbWalkTo(b, -1.2 * sg, -8.5 * sg, dt, .6)) next(1); } else { b.lookYaw = Math.atan2(sg, 0); if (T.to !== 0) liftGo(T.i, 0, true); else if (open(0)) { b.hv = { x: 0, z: 0 }; b.path = null; next(2); } } return; }
  if (b.lp === 2) { if (go(-3, -8.5, 3.2)) { liftGo(T.i, 1, true, true); next(3); } }
  else if (b.lp === 3) { if (!b.tgt) b.lookYaw = outward; if (T.to !== 1) liftGo(T.i, 1, true, true); else if (open(1)) next(4); }
  else if (b.lp === 4) { b.up = true; if (foe) b.liftT = L.time; else if (L.time - b.liftT > 3) return next(5); if (inShaft(T, b.pos.x, b.pos.z)) go(-1.2, -8.5, 3.2); else if (foe && !b.tgt && !inShaft(T, foe.x, foe.z)) go(clamp(foe.x * sg, -1.4, 1.4), clamp(foe.z * sg, -8.9, -4.1), 2.4); }
  else if (b.lp === 5) { if (go(-1.2, -8.5, 2.4)) next(6); }
  else if (b.lp === 6) { if (T.to !== 1) liftGo(T.i, 1, true); else if (open(1)) next(7); }
  else if (b.lp === 7) { if (go(-3, -8.5, 3.2)) { b.up = false; liftGo(T.i, 0, true, true); next(8); } }
  else if (b.lp === 8) { if (!b.tgt) b.lookYaw = outward; if (T.to !== 0) liftGo(T.i, 0, true, true); else if (open(0)) next(9); }
  else if (go(-1.2, -8.5, 3.2)) { b.lift = null; b.lp = 0; b.path = null; b.hv = { x: 0, z: 0 }; b.simAcc = 0; }
}
function nbUpdate(dt) {
  const frozen = bombOn() && N.round && (N.round.phase === 'buy' || N.round.phase === 'over'), targets = nbTargets(); if (L.hf && !frozen) nbStairsCheck(targets); if (L.lifts && !frozen) nbLiftCall(targets);
  for (const b of NB.values()) {
    if (!b.alive) continue;
    const rp = N.players.get(b.id); if (!rp) { NB.delete(b.id); continue; }
    if (b.turn == null) { b.turn = 4.2; b.hv = { x: 0, z: 0 }; b.s = 1; b.lookYaw = b.yaw; b.contact = 0; }
    b.team = rp.team; b.cmd = { x: 0, z: 0, s: 0 }; b.crouch = false; b.moveSpd = 0; b.pos.y = b.lift && b.lp > 1 ? (inShaft(b.lift, b.pos.x, b.pos.z) ? b.lift.y : b.up ? LIFT.top : 0) : hAt(b.pos.x, b.pos.z); botEye.set(b.pos.x, (b.crouchPrev ? MOVE.eyeCrouch : 1.5) + b.pos.y, b.pos.z);
    const hp = rp.hp == null ? 100 : rp.hp;
    if (hp < b.lastHp && b.role !== 'knife' && !b.hide && !b.act && L.time > b.hideCd && (hp < 50 || Math.random() < .5) && !frozen) { // hit: break line of sight, crouch, peek later
      const t = b.tgt || targets.find((o) => o.id === rp.lastBy); const c = t && nbCover(b, t); if (c) { b.hide = { x: c.x, z: c.z, until: L.time + rnd(1.6, 3), give: L.time + 4 }; b.hideCd = L.time + 5; }
    }
    if (hp < b.lastHp) b.lastHp_t = L.time; b.lastHp = hp;
    b.scanT -= dt;
    if (b.scanT <= 0) { // 12 times a second: field of view + rays to head, chest and pelvis; a short unbroken contact before it counts
      b.scanT = THINK_DT; let best = null, bd = 42, vis = null; const face = b.yaw - Math.PI, wide = b.tgt || L.time - b.lastHp_t < 2 || L.time - (b.lastSeenT || -99) < 3;
      for (const t of targets) { if (t.id === b.id || (!isFfa() && t.team === b.team)) continue; const d = Math.hypot(t.x - b.pos.x, t.z - b.pos.z); if (d >= bd) continue;
        if (!wide && d > 3.5 && Math.abs(angDiff(face, Math.atan2(t.x - b.pos.x, t.z - b.pos.z))) > 1.1) continue;
        const v = []; nbPts(t).forEach((p, i) => { if (hasLOS(botEye, p)) v.push(i); }); if (!v.length) continue; best = t; bd = d; vis = v; }
      if (best && b.cand === best.id) b.contact += THINK_DT; else { b.cand = best ? best.id : null; b.contact = best ? THINK_DT : 0; }
      if (best && (b.contact >= PERC.contact || (b.tgt && b.tgt.id === best.id))) {
        if (!b.tgt || b.tgt.id !== best.id) { b.seeT = L.time; b.react = rnd(.35, .55) * nbBrain().react / NB_REACT; } // reaction fixed once per sighting
        b.tgt = best; b.aimPt = vis.includes(1) ? 1 : vis.includes(2) ? 2 : 0; b.lastSeen = { x: best.x, z: best.z }; b.lastSeenT = L.time;
      } else if (!best) b.tgt = null;
    } else if (b.tgt) { const t = targets.find((o) => o.id === b.tgt.id); b.tgt = t || null; }
    if (b.lift && b.lp > 1) { // on the lift or in the room on top: a scripted walk, the aim and the gun work as usual
      if (b.tgt) { if (nbAim(b, dt) && L.time - b.seeT > (b.react || NB_REACT) && L.time >= b.nextFire && !frozen) { b.shotT = L.time; nbShoot(b); } } else b.aimF = null;
      nbRide(b, dt, targets); b.yaw += clamp(angDiff(b.yaw, b.lookYaw), -b.turn * dt, b.turn * dt); b.speed = b.speedNow; b.crouchPrev = false; b.sendT -= dt; if (b.sendT <= 0) { b.sendT = .1; nbSend(b); } continue;
    }
    if (b.act && ((!b.actOk && L.time - b.actT > .8) || (b.tgt && L.time - b.seeT > (b.react || NB_REACT)))) { // refused by the room, or a foe showed up: stop and fight
      if (b.actOk) mpSend({ t: 'act', bot: b.id, a: 'stop' }); b.act = ''; b.actRetry = L.time + 1;
    }
    if (b.act) { // planting or defusing: hold still, then tell the room
      if (L.time >= b.actEnd) { nbSend(b); mpSend({ t: 'done', bot: b.id }); b.act = ''; }
    } else if (b.hide && !frozen) { // run to cover, crouch there, then peek again
      b.moveSpd = 5;
      if (!nbWalkTo(b, b.hide.x, b.hide.z, dt, .35)) { b.crouch = true; if (L.time > b.hide.until) b.hide = null; }
      else if (L.time > b.hide.give) b.hide = null;
    } else if (b.tgt && b.role === 'knife') { // knife: dash in, stab (from behind = one hit)
      const t = b.tgt, dx = t.x - b.pos.x, dz = t.z - b.pos.z, dd = Math.hypot(dx, dz);
      if (!frozen) {
        if (dd > 1.3) { b.moveSpd = dd < 4 ? 6 : 4.6; nbWalkTo(b, t.x, t.z, dt, 1.1); }
        b.lookYaw = Math.atan2(-dx, -dz);
        if (dd < 1.7 && L.time >= b.nextFire) {
          b.nextFire = L.time + .55; const fx = -Math.sin(t.yaw || 0), fz = -Math.cos(t.yaw || 0), back = (-dx * fx - dz * fz) / (dd || 1) < -.3;
          mpSend({ t: 'h', bot: b.id, to: t.id, dmg: back ? 110 : 55, head: false, w: 2 });
        }
      }
    } else if (b.tgt) {
      const onT = nbAim(b, dt);
      if (!frozen) {
        const sn = b.wcode === NB_SNIPER;
        let busy = 0; for (const o of NB.values()) if (o !== b && o.tgt && o.tgt.id === b.tgt.id && L.time - (o.shotT || -9) < .8) busy++; // no ganging up: two shooters per target at a time
        if (busy < BOT_SQUAD.fire && L.time - b.seeT > (b.react || NB_REACT) + (sn ? .35 : 0) && L.time >= b.nextFire && onT) { b.shotT = L.time; nbShoot(b); }
        if (sn) b.crouch = true; // a sniper keeps still
        else { b.strafeT -= dt; if (b.strafeT <= 0) { b.strafeT = rnd(.5, 1.3); b.strafe = Math.random() < .5 ? -1 : 1; }
          const fx = Math.sin(b.aimF), fz = Math.cos(b.aimF), sx = fz * b.strafe, sz = -fx * b.strafe; if (walkAt(b.pos.x + sx * .6, b.pos.z + sz * .6)) b.cmd = { x: sx, z: sz, s: 1.8 }; else b.strafe = -b.strafe; }
      }
    } else if (!frozen) { if (b.lift) nbRide(b, dt, targets); else nbObjective(b, dt); }
    if (rndOn() && !frozen && (b.rndT = (b.rndT || RND_SEC * (.6 + Math.random() * .4)) - dt) <= 0) { b.rndT = RND_SEC; b.wcode = nbRndCode(); b.hasSniper = b.wcode === NB_SNIPER; b.role = b.hasSniper ? 'sniper' : 'rifle'; b.burst = 0; }
    if (!b.tgt) b.aimF = null;
    if (frozen) b.cmd = { x: 0, z: 0, s: 0 };
    botBody(b, dt); b.speed = b.speedNow; b.crouchPrev = b.crouch; // the same fixed-step body as the player: acceleration, braking, walls, steps
    b.sendT -= dt; if (b.sendT <= 0) { b.sendT = .1; nbSend(b); }
  }
}
export { NB, isHost, mpSpawnPoint, nbAdoptAll, nbBrain, nbHear, nbHotSpots, nbLearn, nbSpawn, nbUpdate };
