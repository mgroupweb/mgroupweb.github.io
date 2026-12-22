import '../weapons/explosives.js'; // keeps evaluation order
import { BOTDBG } from '../core/config.js';
import { V3, angDiff, clamp, rnd, tmpV } from '../core/math.js';
import { SFX, voice } from '../engine/audio.js';
import { L, P, mpOn } from '../core/state.js';
import { hAt, hasLOS, keepInside, pushOut } from '../physics/world.js';
import { walkAt } from '../physics/nav.js';
import { deathFrom } from '../physics/ragdoll.js';
import { playAnim } from '../actors/units.js';
import { GUNS, WEAPONS } from '../weapons/catalog.js';
import { botEye, goCover } from './ai.js';
import { GUN_ICON, PNAME, feedKill, hitMarker, toast } from '../ui/hud.js';


let flashT = 0;
function damageBot(b, dmg, head) {
  b.hp -= dmg; if (b.human && b.hp > 0) { b.hitT = b.r.quat ? .28 : (Math.random() < .3 ? .2 : 0); playAnim(b.r, 'Hit', .05); } hitMarker(head); head ? SFX.head() : SFX.hit();
  if (b.state === 'patrol' || b.state === 'hunt') { b.state = 'engage'; b.react = L.def.diff.react * .6; }
  b.lastSeen.copy(P.pos); b.lastSeenT = L.time;
  if (b.hp <= 0) killBot(b, head);
  else if (!b.boss && b.state !== 'cover' && L.time > b.coverT && (b.hp < b.maxHp * .7 || Math.random() < .4)) goCover(b);
}
function killBot(b, head) {
  b.dead = true; b.deadT = 0; b.state = 'dead'; L.kills++; if (!mpOn()) { L.money += 300; } if (head) L.heads++;
  b.r.dieHead = !!head; playAnim(b.r, 'Death', .1); deathFrom(b.r, P.pos.x, P.pos.z); if (b.r.gun && !b.r.human) b.r.gun.visible = false; SFX.kill();
  L.streak = L.time - (L.lastKillT || -9) < 4 ? (L.streak || 1) + 1 : 1; L.lastKillT = L.time; if (L.streak === 2) voice('multi_kill');
  feedKill(PNAME(), 'q', WEAPONS[P.w].melee ? 'knife' : GUN_ICON[WEAPONS[P.w].id] || (P.w === 1 ? 'pistol' : 'rifle'), b.name || 'MGROUP Terrorist', 'n', head, true);
  if (b.boss) toast('Kernel Panic знешкоджено', 1.8);
}

/* ================= BOT CORE: one body model for player and bots =================
   The AI only decides where to go, where to look and when to pull the trigger (a command, 10-15 times a second).
   The engine decides the rest, exactly as for the player: acceleration and braking, sliding along walls, step height,
   crouch height, whether the bullet leaves the barrel and what it hits first. */
const MOVE = { run: 5, walk: 2.6, crouch: 2.2, accel: 11, friction: 5.2, stopSpeed: 2.4, airAccel: 14, airCap: .9, radius: .34, standH: 1.75, crouchH: 1.2, eyeStand: 1.62, eyeCrouch: 1.05, step: .3, brake: 9 };
const SIM_DT = 1 / 60, THINK_DT = 1 / 12;
function groundAccel(hv, wx, wz, wsp, dt, onGround) { // friction + acceleration toward the wished direction (the player uses this too)
  if (onGround !== false) {
    const v0 = Math.hypot(hv.x, hv.z); if (v0 > 0) { const drop = Math.max(v0, MOVE.stopSpeed) * MOVE.friction * dt, k = Math.max(0, v0 - drop) / v0; hv.x *= k; hv.z *= k; }
    const add = wsp - (hv.x * wx + hv.z * wz); if (add > 0) { const a = Math.min(add, MOVE.accel * wsp * dt); hv.x += a * wx; hv.z += a * wz; }
  } else { const cap = Math.min(wsp, MOVE.airCap), add = cap - (hv.x * wx + hv.z * wz); if (add > 0) { const a = Math.min(add, MOVE.airAccel * wsp * dt); hv.x += a * wx; hv.z += a * wz; } }
}
function charStep(c, wx, wz, wsp, dt) { // one fixed step of a bot body: accelerate, move, slide off walls, follow the floor
  const hv = c.hv || (c.hv = { x: 0, z: 0 }); groundAccel(hv, wx, wz, wsp, dt, true);
  const ox = c.pos.x, oz = c.pos.z, tx = ox + hv.x * dt, tz = oz + hv.z * dt; c.pos.x = tx; c.pos.z = tz;
  pushOut(c.pos, MOVE.radius * (c.s || 1), c.pos.y); keepInside(c.pos, ox, oz, MOVE.radius * (c.s || 1), c.pos.y);
  if (Math.abs(c.pos.x - tx) > 1e-4) hv.x = (c.pos.x - ox) / dt; if (Math.abs(c.pos.z - tz) > 1e-4) hv.z = (c.pos.z - oz) / dt; // what the wall took away is gone
  if (L.hf) { const g = hAt(c.pos.x, c.pos.z); if (g - c.pos.y <= MOVE.step + .02) c.pos.y = g; else { c.pos.x = ox; c.pos.z = oz; hv.x = hv.z = 0; } } // a step taller than 0.3 m stops the body
  return Math.hypot(c.pos.x - ox, c.pos.z - oz);
}
function canStand(b) { return !(L.theme.ceil && L.theme.wallH < MOVE.standH * (b.s || 1) + .05); } // headroom before standing up
function pathWish(b, speed) { // direction to the next waypoint and the speed the body can still stop from (brakes for the end, slows for sharp turns)
  if (!b.path || b.pathI >= b.path.length) return null;
  let t = b.path[b.pathI], dx = t.x - b.pos.x, dz = t.z - b.pos.z, d = Math.hypot(dx, dz);
  while (d < .3) { b.pathI++; if (b.pathI >= b.path.length) return null; t = b.path[b.pathI]; dx = t.x - b.pos.x; dz = t.z - b.pos.z; d = Math.hypot(dx, dz); }
  let rem = d; for (let i = b.pathI + 1; i < b.path.length && rem < 4; i++) rem += Math.hypot(b.path[i].x - b.path[i - 1].x, b.path[i].z - b.path[i - 1].z);
  let s = Math.min(speed, Math.max(0, rem - .22) * MOVE.friction + .3); // friction stops a body in about v / friction metres: ask only for a speed it can still stop from
  const n = b.path[b.pathI + 1]; if (n && d < 1.3) { const ax = dx / d, az = dz / d, nx = n.x - t.x, nz = n.z - t.z, nl = Math.hypot(nx, nz) || 1; if ((ax * nx + az * nz) / nl < .35) s = Math.min(s, Math.max(1.6, speed * .55)); }
  b.moveYaw = Math.atan2(dx, dz); return { x: dx / d, z: dz / d, s };
}
function narrowAt(x, z, ax, az) { const px = -az, pz = ax; return !walkAt(x + px * .9, z + pz * .9) && !walkAt(x - px * .9, z - pz * .9); } // a door or a one-cell gap across this heading
/* perception: rays from the eyes to the head, chest and pelvis; only points that are really visible can be aimed at */
const PERC = { contact: .18 }, botPts = [new V3(), new V3(), new V3()];
const BOT_SQUAD = { investigate: 2, fire: 2, hunt: 2 }; // how many bots may go after a sound, shoot at you at once, chase your last position
function playerPts() { const e = P.pos.y + P.eye; botPts[0].set(P.pos.x, e - .02, P.pos.z); botPts[1].set(P.pos.x, P.pos.y + P.eye * .72, P.pos.z); botPts[2].set(P.pos.x, P.pos.y + P.eye * .5, P.pos.z); return botPts; }
function rayPlayer(o, d, maxT) { // the player's hit zones: head sphere + body cylinder, lowered with the crouch like the camera
  const R = .3, top = P.pos.y + P.eye + .1, hc = P.pos.y + P.eye - .04, hr = .14; let best = maxT, head = false;
  const ox = o.x - P.pos.x, oy = o.y - hc, oz = o.z - P.pos.z, B = ox * d.x + oy * d.y + oz * d.z, C = ox * ox + oy * oy + oz * oz - hr * hr, disc = B * B - C;
  if (disc >= 0) { const t = -B - Math.sqrt(disc); if (t > 0 && t < best) { best = t; head = true; } }
  const a = d.x * d.x + d.z * d.z; if (a > 1e-9) { const bb = ox * d.x + oz * d.z, cc = ox * ox + oz * oz - R * R, dd = bb * bb - a * cc;
    if (dd >= 0) { const sq = Math.sqrt(dd); let t0 = (-bb - sq) / a, t1 = (-bb + sq) / a; const y0 = o.y; if (Math.abs(d.y) > 1e-6) { let ya = (P.pos.y + .05 - y0) / d.y, yb = (top - hr * 2 - y0) / d.y; if (ya > yb) [ya, yb] = [yb, ya]; t0 = Math.max(t0, ya); t1 = Math.min(t1, yb); } t0 = Math.max(t0, .01); if (t1 >= t0 && t0 < best) { best = t0; head = false; } } }
  return best < maxT ? { t: best, head } : null;
}
function botGun(b) { return GUNS[b.r && b.r.wcls === 's' ? 'glock' : 'ak']; } // the same weapon table the player uses
function botSkill() { const d = L.def.diff; return clamp((d.acc - .28) / .16, 0, 1); } // 0 = first stage .. 1 = last stage
function botReaction(b) { const k = L.def.diff.react / .75; return rnd(.35, .55) * k * (b.boss ? .7 : 1); } // fixed at the moment of detection
function setState(b, s, why, force) { // hold a decision at least 0.7 s unless something important happens
  if (b.state === s) return; if (!force && L.time - (b.stateT || -9) < .7) return;
  b.state = s; b.stateT = L.time; b.why = why || ''; if (BOTDBG) b.dbgLog = (s + ': ' + (why || '')).slice(0, 40);
}
/* sound: shots, running steps and blasts make noise; bots get an area, not the exact spot */
function noise(pos, radius, kind) {
  if (!L || !L.bots) return;
  // a noise does not pull the whole map in: the two nearest free bots go to check, the rest only turn to the sound and keep their post
  let going = L.bots.filter((o) => !o.dead && (o.state === 'check' || o.state === 'hunt')).length; const ears = [];
  for (const b of L.bots) { if (b.dead || b.state === 'engage') continue; const d = Math.hypot(b.pos.x - pos.x, b.pos.z - pos.z); if (d > radius) continue;
    const heard = hasLOS(botEye.set(b.pos.x, 1.5 * b.s + b.pos.y, b.pos.z), tmpV.set(pos.x, (pos.y || 0) + 1, pos.z)) ? d < radius : d < radius * .55; // walls muffle
    if (heard) ears.push([d, b]); }
  ears.sort((a, c) => a[0] - c[0]);
  for (const [d, b] of ears) { const sp = .6 + d * .12; b.heard = new V3(pos.x + rnd(-sp, sp), 0, pos.z + rnd(-sp, sp)); b.heardT = L.time;
    if (b.state === 'patrol' && going < BOT_SQUAD.investigate) { going++; setState(b, 'check', kind === 'shot' ? 'почув постріл' : kind === 'boom' ? 'почув вибух' : 'почув кроки', true); b.path = null; }
    else if (b.state === 'patrol') { b.lookYaw = Math.atan2(b.heard.x - b.pos.x, b.heard.z - b.pos.z); b.alertT = L.time + 4; b.why = 'насторожі, тримає позицію'; } }
}
function shareIntel(src) { // a bot that sees the player tells allies nearby: where and when, marked as heard from someone else
  for (const o of L.bots) { if (o === src || o.dead || o.sees) continue; if (Math.hypot(o.pos.x - src.pos.x, o.pos.z - src.pos.z) > 22) continue;
    o.lastSeen.copy(src.lastSeen); o.lastSeenT = src.lastSeenT; o.lastVel = src.lastVel; o.intel = true;
    const hunting = L.bots.filter((q) => !q.dead && q.state === 'hunt').length;
    if ((o.state === 'patrol' || o.state === 'check') && hunting < BOT_SQUAD.hunt) { setState(o, 'hunt', 'підтримка ' + (src.name || 'союзника'), true); o.path = null; } }
}
/* the controller: runs the body at a fixed 60 Hz between AI decisions, whatever the frame rate */
function botBody(b, dt) {
  b.simAcc = Math.min((b.simAcc || 0) + dt, .25); let moved = 0;
  const c = b.cmd || (b.cmd = { x: 0, z: 0, s: 0 });
  while (b.simAcc >= SIM_DT) { b.simAcc -= SIM_DT;
    let wx = c.x, wz = c.z, ws = c.s;
    if (b.sideT > 0) { b.sideT -= SIM_DT; wx = b.sideX; wz = b.sideZ; ws = 2; }
    if (b.yieldT > 0) { b.yieldT -= SIM_DT; wx = b.yieldX; wz = b.yieldZ; ws = .9; }
    const cap = b.crouch ? MOVE.crouch : MOVE.run; moved += charStep(b, wx, wz, Math.min(ws, cap), SIM_DT);
    b.yaw += clamp(angDiff(b.yaw, b.lookYaw == null ? b.yaw : b.lookYaw), -b.turn * SIM_DT, b.turn * SIM_DT); // limited turn rate
  }
  b.speedNow = Math.hypot(b.hv.x, b.hv.z);
  // stuck: trying to go but not getting anywhere for 0.8 s -> a short sidestep, then a new route
  if (c.s > .6 && !(b.yieldT > 0)) { b.stuckT = (b.stuckT || 0) + dt; b.stuckD = (b.stuckD || 0) + moved;
    if (b.stuckT > .8) { if (b.stuckD < .3) { b.stuckN = (b.stuckN || 0) + 1; if (b.stuckN === 1) { const sg = b.id % 2 ? 1 : -1; b.sideX = -c.z * sg; b.sideZ = c.x * sg; b.sideT = .45; b.why = 'обхід перешкоди'; } else { b.path = null; b.pathT = -9; b.stuckN = 0; b.why = 'новий маршрут'; } } else b.stuckN = 0; b.stuckT = 0; b.stuckD = 0; } }
  else { b.stuckT = 0; b.stuckD = 0; }
}
function botDoors(b) { // narrow passages: whoever is already in the gap goes first; otherwise the lower id; the other steps aside
  const c = b.cmd; if (!c || c.s < .5) return;
  for (const o of L.bots) { if (o === b || o.dead || !o.cmd || o.cmd.s < .5) continue;
    const dx = o.pos.x - b.pos.x, dz = o.pos.z - b.pos.z, d = Math.hypot(dx, dz); if (d > 1.6 || d < 1e-3) continue;
    const toward = (c.x * dx + c.z * dz) / d > .4, opposed = c.x * o.cmd.x + c.z * o.cmd.z < -.2; if (!toward) continue;
    const bIn = narrowAt(b.pos.x, b.pos.z, c.x, c.z), oIn = narrowAt(o.pos.x, o.pos.z, o.cmd.x, o.cmd.z), gap = bIn || oIn || narrowAt((b.pos.x + o.pos.x) / 2, (b.pos.z + o.pos.z) / 2, c.x, c.z);
    if (!gap && !opposed) continue;
    const iGo = bIn && !oIn ? true : oIn && !bIn ? false : b.id < o.id; if (iGo) continue;
    if (!(b.yieldT > 0)) { const sg = (dx * -c.z + dz * c.x) > 0 ? -1 : 1; b.yieldX = -c.z * sg * .8 - c.x * .6; b.yieldZ = c.x * sg * .8 - c.z * .6; const l = Math.hypot(b.yieldX, b.yieldZ); b.yieldX /= l; b.yieldZ /= l; b.yieldT = .6; b.why = 'пропускає ' + (o.name || 'союзника'); }
    return; }
}
export function setFlashT(v) { return (flashT = v); }
export { BOT_SQUAD, MOVE, PERC, THINK_DT, botBody, botDoors, botGun, botReaction, botSkill, canStand, damageBot, flashT, groundAccel, noise, pathWish, playerPts, rayPlayer, setState, shareIntel };
