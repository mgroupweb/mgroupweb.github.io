import './body.js'; // keeps evaluation order
import { $, GOD, IS_TOUCH, KB } from '../core/config.js';
import { V3, angDiff, clamp, rnd, tmpV } from '../core/math.js';
import { SFX, stepAt } from '../engine/audio.js';
import { L, P, input, keys } from '../core/state.js';
import { bodyFree, glassAlong, hAt, hasLOS, pushOut, shotTrace } from '../physics/world.js';
import { astar, walkAt } from '../physics/nav.js';
import { playAnim } from '../actors/units.js';
import { spark, surfOf, surfaceHit, tracer } from '../fx/pools.js';
import { BOT_SQUAD, MOVE, PERC, THINK_DT, botBody, botDoors, botGun, botReaction, botSkill, canStand, noise, pathWish, playerPts, rayPlayer, setState, shareIntel } from './body.js';
import { showPrompt } from '../game/objectives.js';
import { PNAME, feedKill, toast, updateHpHud } from '../ui/hud.js';
import { fail, win } from '../ui/screens.js';


/* ================= BOT AI ================= */
const eyeP = new V3(), botEye = new V3();
function botPathTo(b, x, z) { b.path = astar(b.pos.x, b.pos.z, x, z); b.pathI = 0; b.pathT = L.time; b.goal = new V3(x, 0, z); }
function goCover(b) {
  // nearest cell next to something solid that hides the bot from the player: fully, or at crouch height (desk, crate, low wall)
  let best = null, bs = 1e9; const W = L.W, canCrouch = !!b.r.proc;
  for (let r = 0; r < L.H; r++) for (let c = 0; c < W; c++) {
    const i = r * W + c; if (!L.walk[i]) continue;
    const x = c - W / 2 + .5, z = r - L.H / 2 + .5, d = Math.hypot(x - b.pos.x, z - b.pos.z); if (d > 10 || d - 1.5 >= bs) continue;
    let adj = false; for (let k = 0; k < 4 && !adj; k++) { const nc = c + [1, -1, 0, 0][k], nr = r + [0, 0, 1, -1][k]; if (nc >= 0 && nr >= 0 && nc < W && nr < L.H && !L.walk[nr * W + nc]) adj = true; }
    if (!adj || Math.hypot(x - P.pos.x, z - P.pos.z) < 4) continue;
    const full = !hasLOS(eyeP, tmpV.set(x, 1.3 * b.s, z)), low = !full && canCrouch && !hasLOS(eyeP, tmpV.set(x, .8 * b.s, z));
    if (!full && !low) continue;
    const sc = d - (low ? 1.5 : 0); if (sc < bs) { bs = sc; best = { x, z, low }; }
  }
  b.coverT = L.time + 4;
  if (best) { b.state = 'cover'; b.coverLow = best.low; botPathTo(b, best.x, best.z); b.coverUntil = 0; b.peekUntil = 0; b.anchor = false; }
}
function moveBot(b, dt, speed) {
  if (!b.path || b.pathI >= b.path.length) return false;
  const t = b.path[b.pathI], dx = t.x - b.pos.x, dz = t.z - b.pos.z, d = Math.hypot(dx, dz);
  if (d < .25) { b.pathI++; return b.pathI < b.path.length; }
  const st = Math.min(d, speed * dt); b.pos.x += dx / d * st; b.pos.z += dz / d * st;
  b.moveYaw = Math.atan2(dx, dz);
  return true;
}
function hurtPlayer(dmg, b, head) {
  if (GOD || P.god || !P.alive || L.done) return;
  if (P.armor > 0 && (!head || P.helmet)) { const ab = dmg * (head ? .6 : .5); P.armor = Math.max(0, P.armor - ab * .6); dmg -= ab; if (!P.armor) P.helmet = false; } // vest takes half of a body hit; the head is covered only by the helmet
  P.hp -= dmg; P.shake = .25; P.tag = Math.max(P.tag || 0, clamp(dmg / 40, .25, .6)); SFX.hurt(); // tagging: a hit slows you down for a moment
  $('#vig').style.opacity = String(clamp(.35 + dmg / 25, 0, 1)); setTimeout(() => { $('#vig').style.opacity = '0'; }, 120);
  const a = Math.atan2(-(b.pos.x - P.pos.x), -(b.pos.z - P.pos.z)); const rel = angDiff(P.yaw, a);
  const arc = $('#dmgArc'); arc.parentElement.style.transform = `rotate(${-rel}rad)`; arc.style.transition = 'none'; arc.style.opacity = '1'; requestAnimationFrame(() => { arc.style.transition = 'opacity .8s'; arc.style.opacity = '0'; });
  if (P.hp <= 0) { P.hp = 0; P.alive = false; if (b) { b.k = (b.k || 0) + 1; feedKill(b.name || 'MGROUP Terrorist', 'n', b.r && b.r.wcls === 's' ? 'pistol' : 'rifle', PNAME(), 'q', false, true); } fail('Тебе вивели з бою', 'Нападники виявились швидшими. Спробуй частіше ховатися за укриттям і присідати під час стрільби.'); }
  updateHpHud();
}
function updateBot(b, dt) {
  b.r.mixer.update(dt);
  if (b.dead) { b.token = false; b.deadT += dt; if (b.deadT > 4) { b.pos.y -= dt * .5; if (b.deadT > 6) b.r.o.visible = false; } return; }
  if (b.turn == null) { b.turn = (b.boss ? 4.5 : 3.6) + botSkill() * 2.4; b.hv = { x: 0, z: 0 }; b.cmd = { x: 0, z: 0, s: 0 }; b.aimYaw = b.yaw; b.aimPitch = 0; b.err = { y: 0, p: 0, ty: 0, tp: 0, t: 0 }; b.contact = 0; b.lastVel = { x: 0, z: 0 }; b.stateT = -9; }
  const d = L.def.diff, dist = Math.hypot(P.pos.x - b.pos.x, P.pos.z - b.pos.z);
  botEye.set(b.pos.x, (b.crouch ? MOVE.eyeCrouch : MOVE.eyeStand) * b.s + b.pos.y, b.pos.z);
  /* ---- think: 12 times a second ---- */
  b.thinkT = (b.thinkT == null ? Math.random() * THINK_DT : b.thinkT) - dt;
  if (b.thinkT <= 0) { const T = THINK_DT; b.thinkT += T;
    if (b.blindT > 0) b.blindT -= T;
    // perception: field of view, range, then rays to head / chest / pelvis; detection needs a short unbroken contact
    b.vis = []; if (P.alive && !(b.blindT > 0) && dist < d.view * (b.boss ? 1.3 : 1)) {
      const toP = Math.atan2(P.pos.x - b.pos.x, P.pos.z - b.pos.z), fov = Math.abs(angDiff(b.yaw, toP)), aware = b.state !== 'patrol' || dist < 3.5;
      if (aware || fov < 1.1) playerPts().forEach((p, i) => { if (hasLOS(botEye, p)) b.vis.push(i); });
    }
    const contact = b.vis.length > 0; b.contact = contact ? b.contact + T : 0;
    const sees = contact && (b.contact >= PERC.contact || (b.sees && contact));
    if (sees && !b.sees) { b.react = botReaction(b); b.aimPitch = Math.atan2(playerPts()[1].y - botEye.y, Math.max(.5, dist)); } // reaction fixed once per sighting
    b.sees = sees;
    if (b.token && (!sees || L.time - b.tokenT > 4.5)) { b.token = false; b.tokenCd = L.time + (sees ? 1.5 : 0); } // a turn lasts a few seconds, then someone else gets it
    if (sees && !b.token && L.time > (b.tokenCd || 0) && L.bots.filter((o) => o.token && !o.dead).length < BOT_SQUAD.fire + (b.boss ? 1 : 0)) { b.token = true; b.tokenT = L.time; }
    if (sees) { b.lastSeen.copy(P.pos); b.lastSeenT = L.time; b.lastVel = { x: P.hv ? P.hv.x : 0, z: P.hv ? P.hv.z : 0 }; b.spotted = L.time; b.intel = false; b.aimPt = b.vis.includes(1) ? 1 : b.vis.includes(2) ? 2 : 0; // aim only at what is actually visible
      if (b.state !== 'engage' && b.state !== 'cover') { setState(b, 'engage', 'бачить гравця', true); shareIntel(b); } }
    // decisions
    const st = b.state;
    if (b.burnT > L.time) { // on fire: runs around blind, does not shoot; some drop and roll
      b.blindT = Math.max(b.blindT || 0, .3); b.sees = false; b.token = false; b.wantSpeed = 4.2;
      if (!b.path || b.pathI >= b.path.length || L.time - b.pathT > 1.5) for (let k = 0; k < 6; k++) { const x = b.pos.x + rnd(-6, 6), z = b.pos.z + rnd(-6, 6); if (walkAt(x, z)) { botPathTo(b, x, z); break; } }
    } else if (st === 'patrol') {
      b.waitT -= T;
      if ((!b.path || b.pathI >= b.path.length) && b.waitT <= 0) {
        if (L.def.mode === 'hold' && L.zone) { botPathTo(b, L.zone.x + rnd(-2, 2), L.zone.z + rnd(-2, 2)); setState(b, 'hunt', 'тримає зону', true); }
        else for (let k = 0; k < 6; k++) { const x = b.home.x + rnd(-7, 7), z = b.home.z + rnd(-7, 7); if (walkAt(x, z)) { botPathTo(b, x, z); break; } }
        b.waitT = rnd(1.5, 4);
      }
      b.wantSpeed = b.alertT > L.time ? 0 : 1.5;
    } else if (st === 'check') { // walk to the sound, look around, go back to patrol
      if (!b.path) botPathTo(b, b.heard.x, b.heard.z); b.wantSpeed = 2.4;
      if (b.pathI >= (b.path ? b.path.length : 0)) { b.lookAround = (b.lookAround || 0) + T; if (b.lookAround > 3) { b.lookAround = 0; setState(b, 'patrol', 'нічого не знайшов', true); b.path = null; } }
    } else if (st === 'hunt') { // go to the last known position (moved on by the last seen velocity), not to where the player really is
      const age = L.time - b.lastSeenT, lead = Math.min(age, 1.2), gx = L.def.mode === 'hold' && L.zone && age > 4 ? L.zone.x : b.lastSeen.x + b.lastVel.x * lead, gz = L.def.mode === 'hold' && L.zone && age > 4 ? L.zone.z : b.lastSeen.z + b.lastVel.z * lead;
      if (!b.path || L.time - b.pathT > 1.2) botPathTo(b, walkAt(gx, gz) ? gx : b.lastSeen.x, walkAt(gx, gz) ? gz : b.lastSeen.z);
      b.wantSpeed = 3.4;
      if (L.def.mode !== 'hold' && age > 12) { setState(b, 'patrol', 'втратив слід', true); b.path = null; }
    } else if (st === 'watch') { // just lost sight: hold the angle where the player vanished for a moment
      b.wantSpeed = 0; if (L.time - b.stateT > rnd(1.2, 2)) { setState(b, 'hunt', 'перевіряє останню позицію', true); b.path = null; }
    } else if (st === 'engage') {
      if (b.sees) {
        b.strafeT -= T; if (b.strafeT <= 0) { b.strafeT = rnd(.8, 2); b.strafe = Math.random() < .55 ? (Math.random() < .5 ? -1 : 1) : 0; }
        if (!b.token && !b.boss) { b.path = null; b.wantSpeed = 0; b.why = 'чекає черги, тримає кут'; if (!b.crouch && canStand(b) && Math.random() < .3) b.crouch = true; }
        else if (dist > 16 && !b.boss && !b.anchor) { if (L.time - b.pathT > .8) botPathTo(b, P.pos.x, P.pos.z); b.wantSpeed = 2.6; }
        else if (b.boss && dist > 5) { if (L.time - b.pathT > .8) botPathTo(b, P.pos.x, P.pos.z); b.wantSpeed = 1.8; }
        else { b.path = null; b.wantSpeed = 0; }
        if (!b.boss && b.burst === 0 && ((b.peekUntil && L.time > b.peekUntil) || (b.bursts >= 3 && L.time > b.coverT))) { b.bursts = 0; b.peekUntil = 0; b.anchor = false; b.coverT = 0; goCover(b); if (b.state === 'cover') { b.stateT = L.time; b.why = 'відходить в укриття'; } }
      } else if (L.time - b.lastSeenT > .6) { setState(b, Math.random() < .5 ? 'watch' : 'hunt', 'гравець зник з поля зору', true); b.path = null; }
    } else if (st === 'cover') {
      b.wantSpeed = 3.6;
      if (!b.path || b.pathI >= b.path.length) { b.wantSpeed = 0;
        if (!b.coverUntil) b.coverUntil = L.time + rnd(1.2, 2.6);
        if (b.coverLow) b.crouch = true;
        if (L.time > b.coverUntil && canStand(b)) { b.hp = Math.min(b.maxHp, b.hp + 10); b.crouch = false; setState(b, 'engage', 'виглядає з укриття', true); b.react = Math.min(b.react, .25); b.peekUntil = L.time + rnd(1.6, 2.8); b.anchor = !!b.coverLow; b.path = null; } }
    }
    if (b.state !== 'cover' && b.crouch && canStand(b) && !b.muzzleDuck) b.crouch = false;
    // movement command for the controller
    const w = b.wantSpeed > 0 ? pathWish(b, b.wantSpeed) : null;
    if (w) b.cmd = { x: w.x, z: w.z, s: w.s };
    else if (b.state === 'engage' && b.sees && b.strafe && !b.anchor) { const fy = Math.atan2(P.pos.x - b.pos.x, P.pos.z - b.pos.z), sx = Math.cos(fy) * b.strafe, sz = -Math.sin(fy) * b.strafe; if (walkAt(b.pos.x + sx * .6, b.pos.z + sz * .6)) b.cmd = { x: sx, z: sz, s: 1.6 }; else { b.strafe = -b.strafe; b.cmd = { x: 0, z: 0, s: 0 }; } }
    else b.cmd = { x: 0, z: 0, s: 0 };
    botDoors(b);
    // where to look: the target while it is seen, the last known spot while watching, else the way it walks (it can walk sideways or back while looking at a foe)
    if (b.sees) b.lookYaw = Math.atan2(P.pos.x - b.pos.x, P.pos.z - b.pos.z);
    else if (b.state === 'watch' || (b.state === 'cover' && b.wantSpeed === 0)) b.lookYaw = Math.atan2(b.lastSeen.x - b.pos.x, b.lastSeen.z - b.pos.z);
    else if (b.state === 'patrol' && b.alertT > L.time && b.heard) b.lookYaw = Math.atan2(b.heard.x - b.pos.x, b.heard.z - b.pos.z);
    else if (b.state === 'check' && b.wantSpeed === 0) b.lookYaw = (b.lookYaw || b.yaw) + Math.sin(L.time * 1.3 + b.id) * .5;
    else if (b.cmd.s > .3) b.lookYaw = Math.atan2(b.cmd.x, b.cmd.z);
  }
  /* ---- body: fixed-step physics ---- */
  botBody(b, dt);
  // bodies do not overlap (the player too)
  const bx0 = b.pos.x, bz0 = b.pos.z;
  for (const o of L.bots) { if (o === b || o.dead) continue; const dx = b.pos.x - o.pos.x, dz = b.pos.z - o.pos.z, dd = dx * dx + dz * dz; if (dd < .5 && dd > 1e-6) { const k = (.71 - Math.sqrt(dd)) * .5 / Math.sqrt(dd); b.pos.x += dx * k; b.pos.z += dz * k; } }
  if (P.alive) { const dx = b.pos.x - P.pos.x, dz = b.pos.z - P.pos.z, dd = dx * dx + dz * dz; if (dd < .3844 && dd > 1e-6 && P.pos.y < 1.5) { const k = (.62 - Math.sqrt(dd)) * .5 / Math.sqrt(dd); b.pos.x += dx * k; b.pos.z += dz * k; } }
  if (b.pos.x !== bx0 || b.pos.z !== bz0) { pushOut(b.pos, MOVE.radius * (b.s || 1), b.pos.y); if (!bodyFree(b.pos.x, b.pos.z, .2, b.pos.y) || L.hf && Math.abs(hAt(b.pos.x, b.pos.z) - b.pos.y) > .6) { b.pos.x = bx0; b.pos.z = bz0; } } // a crowd never squeezes a body into a wall or off a ledge
  b.r.o.rotation.y = b.yaw; b.r.crouchOn = !!b.crouch;
  /* ---- aim and trigger ---- */
  if (b.state === 'engage' && b.sees) botAimFire(b, dt, dist);
  else { b.aimYaw = b.yaw; b.aimPitch += (0 - b.aimPitch) * Math.min(1, dt * 4); }
  b.r.aimPitch = b.aimPitch;
  if (b.hitT > 0) { b.hitT -= dt; return; }
  const spd = b.speedNow || 0;
  if (spd > .3 && !b.crouch) { b.stepAcc = (b.stepAcc || 0) + spd * dt; if (b.stepAcc > (spd > 2.5 ? 2.1 : 1.5)) { b.stepAcc = 0; stepAt(b.pos, spd > 2.5 ? 1 : .35); } }
  // legs follow the real velocity, not the wish: no sliding
  const back = spd > .3 && Math.cos(angDiff(b.yaw, Math.atan2(b.hv.x, b.hv.z))) < -.3;
  b.r.legK = (back ? -1 : 1) * (spd > 2.5 ? clamp(spd / 4.4, .6, 1.4) : spd > .3 ? clamp(spd / 1.5, .5, 1.6) : 1); // stride rate from the real speed, played backwards when backing up
  playAnim(b.r, spd > 2.5 ? 'Running' : spd > .3 ? 'Walking' : (b.state === 'engage' && b.sees && b.react <= 0) ? 'Shoot' : 'Idle');
}
function botAimFire(b, dt, dist) {
  const d = L.def.diff, pts = playerPts(), tp = pts[b.aimPt || 1];
  const wantY = Math.atan2(tp.x - botEye.x, tp.z - botEye.z), wantP = Math.atan2(tp.y - botEye.y, Math.hypot(tp.x - botEye.x, tp.z - botEye.z));
  // smooth, slowly drifting aim error: worse on early stages, against a moving or far target
  const E = (.045 + (.45 - d.acc) * .3) * (b.boss ? .7 : 1) * (P.speed > 1.3 ? 1.5 : 1), er = b.err;
  er.t -= dt; if (er.t <= 0) { er.t = rnd(.3, .5); er.ty = rnd(-1, 1) * E; er.tp = rnd(-.7, .7) * E; }
  er.y += (er.ty - er.y) * Math.min(1, dt * 4); er.p += (er.tp - er.p) * Math.min(1, dt * 4);
  const rate = b.turn * 1.4 * dt; // the gun swings toward the point no faster than the body can turn
  b.aimYaw += clamp(angDiff(b.aimYaw, wantY + er.y), -rate, rate); b.aimPitch += clamp(wantP + er.p - b.aimPitch, -rate, rate);
  b.react -= dt; if (b.react > 0 || b.blindT > 0 || (!b.token && !b.boss)) return;
  const off = Math.abs(angDiff(b.aimYaw, wantY)) + Math.abs(b.aimPitch - wantP); if (off > .09 + E * 1.5) return; // not on target yet
  b.fireCd -= dt;
  if (b.burst > 0) { b.burstT -= dt; if (b.burstT <= 0) { b.burst--; b.burstT = Math.max(botGun(b).rate, b.boss ? .09 : .13); botShoot(b, dist); } }
  else if (b.fireCd <= 0) { b.burst = b.boss ? 5 : d.burst; b.burstT = 0; b.fireCd = rnd(d.cd[0], d.cd[1]) * (b.boss ? .8 : 1); b.bursts = (b.bursts || 0) + 1; }
}

function botShoot(b, dist) { // the same bullet as the player's: a ray along the barrel, first thing it meets takes the hit
  if (b.blindT > 0) return;
  const g = botGun(b), muz = tmpV.set(0, 0, 0); if (b.r.muzzle || b.r.gun) (b.r.muzzle || b.r.gun).getWorldPosition(muz); else muz.copy(botEye);
  const sp = g.spread * 2 + (b.speedNow > 1.3 ? g.moveSpread : 0), cy = Math.cos(b.aimPitch);
  const dir = new V3(Math.sin(b.aimYaw) * cy, Math.sin(b.aimPitch), Math.cos(b.aimYaw) * cy); dir.x += rnd(-sp, sp); dir.y += rnd(-sp, sp); dir.z += rnd(-sp, sp); dir.normalize();
  // the eyes see the target over the cover; the barrel is lower: if the cover is in front of the muzzle, do not fire into it
  const wEye = shotTrace(botEye, dir, 60).wr.t, hp = rayPlayer(botEye, dir, wEye);
  const probe = botEye.clone().addScaledVector(dir, Math.min(1.6, wEye));
  L.bst = L.bst || { shots: 0, hits: 0, heads: 0, blocked: 0 }; if (!hasLOS(muz, probe)) { L.bst.blocked++; b.burst = 0; b.why = 'ствол перекрито укриттям'; if (b.crouch && canStand(b)) b.crouch = false; else if (!b.strafe) b.strafe = b.id % 2 ? 1 : -1; return; }
  const end = hp ? botEye.clone().addScaledVector(dir, hp.t) : botEye.clone().addScaledVector(dir, Math.min(wEye, 60));
  tracer(muz, end); spark(muz, .3, 0xffd080); { const dl = end.distanceTo(muz); if (dl > .01) glassAlong(muz.clone(), end.clone().sub(muz).divideScalar(dl), dl); }
  if (!hp && wEye < 60) { const wr = shotTrace(botEye, dir, 60).wr, n = new V3(); if (wr.hit && typeof wr.hit === 'object') { const e = .03; if (Math.abs(end.x - wr.hit.minx) < e) n.set(-1, 0, 0); else if (Math.abs(end.x - wr.hit.maxx) < e) n.set(1, 0, 0); else if (Math.abs(end.z - wr.hit.minz) < e) n.set(0, 0, -1); else n.set(0, 0, 1); surfaceHit(end, n, surfOf(wr.hit), null, false); } }
  const dx = b.pos.x - P.pos.x, dz = b.pos.z - P.pos.z, pan = Math.sin(angDiff(P.yaw, Math.atan2(-dx, -dz)) * -1);
  SFX.bot(dist, -pan); noise(b.pos, 28, 'shot'); L.bst.shots++; if (hp) { L.bst.hits++; if (hp.head) L.bst.heads++; }
  if (hp) hurtPlayer(L.def.diff.dmg * (hp.head ? 2.5 : hp.leg ? .7 : 1) * (b.boss ? 1.4 : 1), b, hp.head); // where it lands is physics; how much it hurts stays the stage's balance
}

/* ================= HOSTAGE ================= */
function updateHostage(dt) {
  const h = L.hostage; if (!h) return; h.r.mixer.update(dt);
  if (h.rescued) return;
  const d = Math.hypot(P.pos.x - h.pos.x, P.pos.z - h.pos.z);
  if (!h.following) {
    const HOLD = 2.2; /* hold E: untie her and talk her into moving, not an instant switch */
    if (d < 2) { const hold = input.use || keys[KB.use]; L.freeP = hold ? (L.freeP || 0) + dt : 0; L.freeing = hold;
      if (!hold) showPrompt(IS_TOUCH ? 'Утримуй E, щоб вивести Mia' : 'Утримуй [E], щоб вивести Mia');
      else if (L.freeP >= HOLD) { L.freeP = 0; L.freeing = false; h.following = true; playAnim(h.r, 'Standing', .2); setTimeout(() => playAnim(h.r, 'Idle'), 500); toast('Mia йде за тобою. До зони евакуації!', 2.2); SFX.pick(); }
    } else { L.freeP = 0; L.freeing = false; }
    return;
  }
  const ex = L.extract, pin = ex && Math.hypot(P.pos.x - ex.x, P.pos.z - ex.z) < ex.r + 1;
  const tx = pin ? ex.x : P.pos.x, tz = pin ? ex.z : P.pos.z;
  if (d > 2.2 || pin) {
    if (L.time - h.pathT > .5 || !h.path) { h.path = astar(h.pos.x, h.pos.z, tx, tz); h.pathI = 0; h.pathT = L.time; }
    const fake = { path: h.path, pathI: h.pathI, pos: h.pos };
    const moved = moveBot(fake, dt, d > 5 ? 4.4 : 3.2); h.pathI = fake.pathI;
    if (moved) { h.r.o.rotation.y += angDiff(h.r.o.rotation.y, fake.moveYaw) * Math.min(1, dt * 8); playAnim(h.r, d > 5 ? 'Running' : 'Walking'); } else playAnim(h.r, 'Idle');
  } else playAnim(h.r, 'Idle');
  pushOut(h.pos, .3, h.pos.y || 0);
  if (L.extract && Math.hypot(h.pos.x - L.extract.x, h.pos.z - L.extract.z) < L.extract.r) { h.rescued = true; playAnim(h.r, 'Wave', .2); win(); }
}
export { botEye, eyeP, goCover, hurtPlayer, updateBot, updateHostage };
