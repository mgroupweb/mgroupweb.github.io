import '../level/build.js'; // keeps evaluation order
import { V3, angDiff, clamp, tmpV, tmpV2 } from '../core/math.js';
import { camera } from '../engine/renderer.js';
import { SFX } from '../engine/audio.js';
import { L, N, P, bombOn, foe, input, mpOn } from '../core/state.js';
import { glassAlong, onWindow, penMul, rayWorld, shotTrace } from '../physics/world.js';
import { bloodHit, decal, ejectShell, spark, surfOf, surfaceHit, tracer } from '../fx/pools.js';
import { adsFov, flash, gunLight, vmPlay } from './viewmodel.js';
import { WEAPONS, buckshot, shotCode, wCode } from './catalog.js';
import { fireFlame, fireGL } from './explosives.js';
import { damageBot, noise, setFlashT } from '../bots/body.js';
import { feed, hitMarker, showSlots, updateAmmoHud } from '../ui/hud.js';
import { BUY, mpSend } from '../net/client.js';
import { isHost, nbHear } from '../net/bots.js';


/* ================= WEAPONS ================= */
function setWeapon(i, instant) {
  if (P.w !== i) P.lastW = P.w; P.w = i; WEAPONS.forEach((w, k) => { w.vm.visible = k === i; });
  const u = WEAPONS[i].vm.userData; Object.values(u.actions).forEach((a) => a.stop()); u.actions.Idle.play(); if (u.actions.Draw && !instant) vmPlay(WEAPONS[i].vm, 'Draw', .55);
  const muzzle = WEAPONS[i].vm.userData.muzzle; muzzle.add(flash);
  P.switching = instant ? 0 : .35; P.reloading = 0; input.tzoom = false; updateAmmoHud(); if (!instant) showSlots();
}
function switchWeapon(i) { if (i === P.w || !P.alive) return; setWeapon(i); }
function startReload() {
  const w = WEAPONS[P.w]; if (P.reloading > 0 || P.switching > 0 || P.ammo[P.w] >= w.mag || P.reserve[P.w] <= 0) return;
  P.reloading = w.reload; SFX.reload(); if (!w.gl) vmPlay(w.vm, P.ammo[P.w] === 0 && w.vm.userData.actions.ReloadEmpty ? 'ReloadEmpty' : 'Reload', w.reload);
}
function finishReload() {
  const w = WEAPONS[P.w], need = w.mag - P.ammo[P.w], take = Math.min(need, P.reserve[P.w]);
  P.ammo[P.w] += take; if (P.reserve[P.w] !== Infinity) P.reserve[P.w] -= take; updateAmmoHud();
}
const shotO = new V3(), shotD = new V3(), hitP = new V3();
function rayBot(o, d, b, maxT) { // returns {t, head}
  const s = b.s, hb = b.r.hb, cr = b.crouch ? .7 : 1, bx = b.pos.x, bz = b.pos.z, by = b.pos.y, R = hb.R * s, top = hb.top * s * cr, hc = hb.hc * s * cr, hr = hb.hr * s;
  let best = maxT, head = false;
  // head sphere
  const ox = o.x - bx, oy = o.y - by - hc, oz = o.z - bz, B = ox * d.x + oy * d.y + oz * d.z, C = ox * ox + oy * oy + oz * oz - hr * hr, disc = B * B - C;
  if (disc >= 0) { const t = -B - Math.sqrt(disc); if (t > 0 && t < best) { best = t; head = true; } }
  // body cylinder
  const a = d.x * d.x + d.z * d.z;
  if (a > 1e-9) { const bb = ox * d.x + oz * d.z, cc = ox * ox + oz * oz - R * R, dd = bb * bb - a * cc;
    if (dd >= 0) { // the whole stretch of the ray inside the cylinder counts, clipped to the body's height: close up, aiming down into the chest enters the cylinder above the shoulders
      const sq = Math.sqrt(dd); let t0 = (-bb - sq) / a, t1 = (-bb + sq) / a; const y0 = o.y - by;
      if (Math.abs(d.y) > 1e-6) { let ya = (.05 - y0) / d.y, yb = (top - y0) / d.y; if (ya > yb) [ya, yb] = [yb, ya]; t0 = Math.max(t0, ya); t1 = Math.min(t1, yb); } else if (y0 <= .05 || y0 >= top) t1 = -1;
      t0 = Math.max(t0, .01); if (t1 >= t0 && t0 < best) { best = t0; head = false; } } }
  return best < maxT ? { t: best, head } : null;
}
// recoil: every automatic weapon has its own fixed spray (up first, then a left/right sway), so it can be learnt and pulled down
const adsP = new V3();
const VIEW_PUNCH = .55; // share of the punch the camera shows; the rest only moves the bullets
function sprayStep(w, n) {
  const seed = (w.name || '').length * 1.7 + (w.mag || 0) * .13, r = w.recoil || 0;
  if (!w.auto || w.pellets) return [r * 1.15, (Math.sin(seed * 9.1 + n * 3.7) * .35) * r];
  const up = n < 8 ? 1.05 - n * .04 : .28, side = n < 4 ? Math.sin(seed + n) * .18 : Math.sin(seed + (n - 4) * .55) * 1.05;
  return [up * r, side * r];
}
function addRecoil(w) {
  const k = (P.crouch ? .75 : 1) * (1 - (P.ads || 0) * .2), [dp, dy] = sprayStep(w, P.sprayN | 0);
  P.punchP = Math.min(P.punchP + dp * k, .32); P.punchY = clamp(P.punchY + dy * k, -.14, .14); P.sprayN++; P.lastShotT = L.time;
}
const aimSens = () => 1 - (P.ads || 0) * (1 - adsFov(WEAPONS[P.w]));
function curSpread(w) { // inaccuracy: under ~1.3 m/s you are accurate (stop or counter-strafe before shooting), first shot is precise, moving scales with speed, airborne is wild, crouch helps
  const mv = clamp((P.speed - 1.3) / 3.3, 0, 1), air = P.onGround ? 0 : 1, first = P.sprayN < .5 && mv < .1 && !air;
  let s = w.spread * (first && !w.pellets ? .35 : 1) + mv * w.moveSpread + air * Math.max(.06, w.moveSpread * 2.5) + P.bloom;
  return s * (P.crouch && P.onGround ? .7 : 1) * (1 - (P.ads || 0) * (w.pellets ? .25 : .45));
}
function updateRecoil(dt) {
  const w = WEAPONS[P.w], idle = L.time - (P.lastShotT || -9) > Math.max(.12, (w.rate || .1) * 1.4);
  if (idle) { const d = Math.exp(-dt * 7.5); P.punchP *= d; P.punchY *= d; P.sprayN = Math.max(0, P.sprayN - dt * 14); }
}
function fireWeapon() {
  const w = WEAPONS[P.w];
  if (P.reloading > 0 || P.switching > 0 || !P.alive || L.defusing) return;
  if (mpOn() && (N.phase !== 'play' || BUY.open || N.act || (bombOn() && N.round.phase === 'buy'))) return;
  if (L.time < P.nextFire) return;
  if (w.melee) { meleeAttack(w); return; }
  if (!w.auto && P.triggerUsed) return;
  if (P.ammo[P.w] <= 0) { if (!P.triggerUsed) SFX.empty(); P.triggerUsed = true; P.nextFire = L.time + .25; if (P.reserve[P.w] > 0) startReload(); return; }
  P.triggerUsed = true; P.nextFire = L.time + w.rate; if (!P.inf) P.ammo[P.w]--; L.shots++; if (!mpOn()) noise(P.pos, 38, 'shot'); else if (isHost()) nbHear(P.pos.x, P.pos.z, N.id);
  SFX[w.sfx](); updateAmmoHud();
  if (w.gl || w.flame) { (w.gl ? fireGL : fireFlame)(w); return; }
  // spread
  const sp = curSpread(w); P.bloom = Math.min(P.bloom + w.bloom, .05);
  camera.getWorldPosition(shotO); camera.getWorldDirection(shotD);
  const right = tmpV.set(1, 0, 0).applyQuaternion(camera.quaternion).clone(), up = tmpV2.set(0, 1, 0).applyQuaternion(camera.quaternion).clone();
  if (!/double|sawedoff|revolver/.test(w.id || '')) ejectShell(shotO, shotD, right, up, !!w.pellets); // spent case flies out to the right
  const aimD = shotD.clone().addScaledVector(up, P.punchP * (1 - VIEW_PUNCH)).addScaledVector(right, -P.punchY * (1 - VIEW_PUNCH)).normalize(); // bullets land above what the view shows
  const nP = w.pellets || 1, hitsB = new Map(), hitsR = new Map(); let mzP = null, firstHit = null;
  for (let pi = 0; pi < nP; pi++) {
    const spd = (w.zoom && P.zoom > .8) ? sp * .15 : sp, ang = Math.random() * Math.PI * 2, rad = nP > 1 ? Math.sqrt(Math.random()) * spd : Math.random() * spd;
    shotD.copy(aimD).addScaledVector(right, Math.cos(ang) * rad).addScaledVector(up, Math.sin(ang) * rad).normalize();
    const tr = shotTrace(shotO, shotD, 120), wr = tr.wr; let best = wr.t, hitBot = null, head = false, hitRp = null;
    for (const b of L.bots) { if (b.dead) continue; const h = rayBot(shotO, shotD, b, best); if (h) { best = h.t; hitBot = b; head = h.head; } }
    if (mpOn()) for (const rp of N.players.values()) { if (!rp.alive || !foe(rp) || !rp.unit || !rp.unit.o.visible) continue; const h = rayBot(shotO, shotD, rp, best); if (h) { best = h.t; hitRp = rp; hitBot = null; head = h.head; } }
    hitP.copy(shotO).addScaledVector(shotD, best); if (!firstHit) firstHit = hitP.clone(); glassAlong(shotO, shotD, best);
    const fall = w.near ? buckshot(w, best) : w.range ? clamp(1.3 - best / w.range, .12, 1) : w.fo ? 1 - (1 - w.fo[1]) * clamp((best - w.fo[0]) / (2 * w.fo[0]), 0, 1) : 1, dmg = w.dmg * (head ? w.head : 1) * fall * penMul(tr, best);
    if (pi < 4) for (const q of tr.pens) if (q.t < best) { spark(q.pin, .12, 0xd8c8a8); spark(q.pout, .1, 0xd8c8a8); } // splinters / fluff where it went through
    if (!mzP) mzP = w.vm.userData.muzzle.getWorldPosition(new V3());
    if (pi < 4 || hitBot || hitRp) tracer(mzP, hitP);
    if (hitBot) { const e = hitsB.get(hitBot) || { d: 0, head: false }; e.d += dmg; e.head = e.head || head; hitsB.set(hitBot, e); if (pi < 4) bloodHit(hitP, shotD, head); }
    else if (hitRp) { const e = hitsR.get(hitRp) || { d: 0, head: false }; e.d += dmg; e.head = e.head || head; hitsR.set(hitRp, e); if (pi < 4) bloodHit(hitP, shotD, head); }
    else if (wr.hit && pi < 4 && !onWindow(hitP)) { // a window is a picture on the wall: no hole or dust floating in the city view
      if (wr.hit !== 'floor' && wr.hit !== 'ceil') { const b = wr.hit, n = new V3(); const e = .02; if (Math.abs(hitP.x - b.minx) < e) n.set(-1, 0, 0); else if (Math.abs(hitP.x - b.maxx) < e) n.set(1, 0, 0); else if (Math.abs(hitP.z - b.minz) < e) n.set(0, 0, -1); else if (Math.abs(hitP.z - b.maxz) < e) n.set(0, 0, 1); else n.set(0, 1, 0); if (pi < 2) surfaceHit(hitP, n, surfOf(b), b.h > 3 ? null : 0x8a8478, !w.pellets); else decal(hitP, n); }
      else { const fn = new V3(0, wr.hit === 'floor' ? 1 : -1, 0); if (pi < 2) surfaceHit(hitP, fn, 'stone', 0x55586a, !w.pellets); else decal(hitP, fn); }
    }
  }
  if (mpOn()) mpSend({ t: 'f', a: [P.pos.x, P.pos.y + P.eye - .25, P.pos.z], b: [firstHit.x, firstHit.y, firstHit.z], w: shotCode() });
  // recoil
  addRecoil(w); P.kick = 1;
  vmPlay(w.vm, 'Shoot', w.vm.userData.sfw ? Math.min(w.vm.userData.actions.Shoot.getClip().duration, w.vm.userData.keepShot ? w.rate * .95 : Math.max(.08, w.rate * .95)) : w.vm.userData.sf ? Math.max(.18, Math.min(.5, w.rate * 2.2)) : 0); flash.visible = true; flash.scale.setScalar(w.vm.userData.flash * (1 - (P.ads || 0) * .45)); flash.material.rotation = Math.random() * 6; setFlashT(.045); gunLight.intensity = 2.2;
  // alert bots by sound
  for (const b of L.bots) if (!b.dead && b.pos.distanceTo(P.pos) < 17) { if (b.state === 'patrol') { b.state = 'hunt'; b.react = L.def.diff.react; } b.lastSeen.copy(P.pos); b.lastSeenT = L.time; }
  if (hitsB.size || hitsR.size) L.hits++;
  hitsB.forEach((e, b) => { if (b.dead) return; if (w.near && b.hv) { const dx = b.pos.x - P.pos.x, dz = b.pos.z - P.pos.z, dd = Math.hypot(dx, dz) || 1, k = clamp(e.d / 25, 0, 5) * clamp(1.4 - dd / w.range, 0, 1); b.hv.x += dx / dd * k; b.hv.z += dz / dd * k; } damageBot(b, e.d, e.head); }); // a close blast shoves the body back
  hitsR.forEach((e, rp) => { hitMarker(e.head); e.head ? SFX.head() : SFX.hit(); mpSend({ t: 'h', to: rp.id, dmg: Math.min(WEAPONS[P.w].near ? 240 : 110, Math.round(e.d)), head: e.head, w: wCode() }); });
}
const UPV = new V3(0, 1, 0), meleeD = new V3();
function meleeAttack(w, stab) { // slash (LMB, alternating sides) or heavy stab (RMB: slower, shorter, harder)
  if (stab) { P.nextFire = L.time + 1; P.stabT = .55; P.slashT = 0; } else { P.nextFire = L.time + w.rate; P.slashT = .3; P.slashB = !P.slashB; }
  P.triggerUsed = true; SFX.knife();
  camera.getWorldPosition(shotO); camera.getWorldDirection(shotD);
  const reach = stab ? 1.8 : 2.1, dmgMul = stab ? 90 / 55 : 1; let best = reach, hb = null, hr = null, head = false; // stab: 90 to the body, a head stab kills
  for (const [off, pit] of [[0, 0], [-.25, 0], [.25, 0], [0, -.3], [-.2, -.3], [.2, -.3], [0, -.6]]) {
    meleeD.copy(shotD).applyAxisAngle(UPV, off); if (pit) { meleeD.y += pit; meleeD.normalize(); }
    for (const b of L.bots) { if (b.dead) continue; const h = rayBot(shotO, meleeD, b, best); if (h) { best = h.t; hb = b; hr = null; head = h.head; } }
    if (mpOn()) for (const rp of N.players.values()) { if (!rp.alive || !foe(rp) || !rp.unit || !rp.unit.o.visible) continue; const h = rayBot(shotO, meleeD, rp, best); if (h) { best = h.t; hr = rp; hb = null; head = h.head; } }
  }
  if (!hb && !hr) { // close cone: a foe within arm's length and ±40° of the view is hit whatever the rays missed
    const fx = shotD.x, fz = shotD.z, fl = Math.hypot(fx, fz) || 1, near = (u) => { const dx = u.pos.x - P.pos.x, dz = u.pos.z - P.pos.z, dl = Math.hypot(dx, dz); return dl < reach * .8 && Math.abs(u.pos.y - P.pos.y) < 1.2 && (dl < .45 || (dx * fx + dz * fz) / (dl * fl) > .76) ? dl : 0; };
    for (const b of L.bots) { if (b.dead) continue; const dl = near(b); if (dl && dl < best) { best = Math.max(.3, dl - .3); hb = b; head = false; } }
    if (mpOn()) for (const rp of N.players.values()) { if (!rp.alive || !foe(rp) || !rp.unit || !rp.unit.o.visible) continue; const dl = near(rp); if (dl && dl < best) { best = Math.max(.3, dl - .3); hr = rp; hb = null; head = false; } }
  }
  for (const b of L.bots) if (!b.dead && b.pos.distanceTo(P.pos) < 5 && b.state === 'patrol') { b.state = 'hunt'; b.react = L.def.diff.react; b.lastSeen.copy(P.pos); b.lastSeenT = L.time; }
  if (hb) {
    const back = Math.abs(angDiff(hb.yaw, Math.atan2(P.pos.x - hb.pos.x, P.pos.z - hb.pos.z))) > 2.1 && !hb.sees;
    SFX.stab(); hitP.copy(shotO).addScaledVector(shotD, best); spark(hitP, .3, 0xff6070);
    if (back) feed('Тихий удар у спину');
    damageBot(hb, back ? 999 : w.dmg * dmgMul * (head ? w.head : 1), head);
  } else if (hr) {
    const back = Math.abs(angDiff(hr.unit.o.rotation.y, Math.atan2(P.pos.x - hr.pos.x, P.pos.z - hr.pos.z))) > 2.1;
    SFX.stab(); hitMarker(head); hitP.copy(shotO).addScaledVector(shotD, best); spark(hitP, .3, 0xff6070);
    mpSend({ t: 'h', to: hr.id, dmg: back ? 110 : Math.round(w.dmg * dmgMul * (head ? w.head : 1)), head, w: 2 });
  } else { const wr = rayWorld(shotO, shotD, reach); if (wr.hit) { hitP.copy(shotO).addScaledVector(shotD, wr.t); spark(hitP, .14); SFX.clink(); } }
}
export { UPV, VIEW_PUNCH, addRecoil, adsP, aimSens, curSpread, finishReload, fireWeapon, meleeAttack, setWeapon, shotD, shotO, startReload, switchWeapon, updateRecoil };
