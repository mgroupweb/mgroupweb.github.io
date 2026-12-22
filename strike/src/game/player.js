import './objectives.js'; // keeps evaluation order
import { KB, save } from '../core/config.js';
import { V3, clamp, rnd, tmpV2 } from '../core/math.js';
import { camera } from '../engine/renderer.js';
import { SFX, sfxNoise, sfxStep, surfaceAt } from '../engine/audio.js';
import { L, N, P, bombOn, input, keys, mpOn, solids, state } from '../core/state.js';
import { GRAVITY, TUCK, groundUnder, keepInside, overhead, pushOut, rayWorld, setTuckNow } from '../physics/world.js';
import { adsPose, flash, gunLight, knifePose, knifePose2 } from '../weapons/viewmodel.js';
import { GUNS, WEAPONS } from '../weapons/catalog.js';
import { liftStep, trampStep } from '../level/build.js';
import { VIEW_PUNCH, adsP, finishReload, fireWeapon, startReload, updateRecoil } from '../weapons/fire.js';
import { armTeam } from '../weapons/arms.js';
import { MOVE, flashT, groundAccel, noise, setFlashT } from '../bots/body.js';
import { eyeP } from '../bots/ai.js';


/* ================= PLAYER UPDATE ================= */
function bodyBlock(p, feet) { // other bodies are solid cylinders (0.62 m apart), unless you are standing above their heads
  const push = (q) => { if (Math.abs(feet - (q.y || 0)) > 1.5) return; const dx = p.x - q.x, dz = p.z - q.z, d2 = dx * dx + dz * dz; if (d2 < .3844 && d2 > 1e-6) { const d = Math.sqrt(d2), k = (.62 - d) / d; p.x += dx * k; p.z += dz * k; } };
  for (const b of L.bots) if (!b.dead) push(b.pos);
  if (L.hostage && !L.hostage.rescued) push(L.hostage.pos);
  if (N.players) N.players.forEach((rp) => { if (rp.alive !== false && rp.pos) push(rp.pos); });
}
function weaponSpeed(w) { // run speed by what you carry: knife and pistols fastest, SMGs next, rifles, shotguns, the sniper rifle slowest
  if (w.melee) return 5.4; if (w.spd) return w.spd; const g = GUNS[w.id] || w;
  return g.zoom ? 4.2 : g.pellets ? 4.4 : g.cls === 's' || w.id === 'pistol' ? 5 : g.rate < .09 && (g.mag || 0) <= 32 && (g.dmg || 0) < 24 ? 4.85 : 4.6;
}
const gunO = new V3(), GUN_RAY = [[0, 0], [.13, -.12], [.05, -.24]];
function updatePlayer(dt) {
  armTeam(mpOn() ? N.team : 'q');
  if (L.lifts && dt > 0) liftStep(dt);
  let mx = 0, mz = 0;
  if (input.auto) { mx = input.auto.x; mz = input.auto.z; }
  else {
    const f = (keys[KB.fwd] || keys.ArrowUp ? 1 : 0) - (keys[KB.back] || keys.ArrowDown ? 1 : 0) - input.jy;
    const s = (keys[KB.right] || keys.ArrowRight ? 1 : 0) - (keys[KB.left] || keys.ArrowLeft ? 1 : 0) + input.jx;
    const fx = -Math.sin(P.yaw), fz = -Math.cos(P.yaw), rx = Math.cos(P.yaw), rz = -Math.sin(P.yaw);
    mx = fx * f + rx * s; mz = fz * f + rz * s;
  }
  const len = Math.hypot(mx, mz); if (len > 1) { mx /= len; mz /= len; }
  const walk = keys[KB.walk] || (KB.walk === 'ShiftLeft' && keys.ShiftRight);
  const sp = !P.alive ? 0 : L.defusing || (bombOn() && (N.round.phase === 'buy' || N.act)) ? 0 : (P.crouch ? 2.2 : walk ? 2.6 : P.zoom > .5 ? 2.5 : weaponSpeed(WEAPONS[P.w]) * (1 - (P.ads || 0) * .35)) * (1 - (P.tag || 0)) * (1 - (P.landSlow || 0));
  // ground friction + acceleration and air strafing (GoldSrc-style): speed builds up and bleeds off instead of snapping
  const hv = P.hv || (P.hv = { x: 0, z: 0 }), ml = Math.hypot(mx, mz), wx = ml ? mx / ml : 0, wz = ml ? mz / ml : 0;
  let wsp = sp * Math.min(1, ml) * (P.fly ? 1.6 : 1);
  groundAccel(hv, wx, wz, wsp, dt, P.onGround || !!P.fly); // the same body rules as the bots (MOVE)
  if (!P.alive) { hv.x = 0; hv.z = 0; }
  const ox = P.pos.x, oz = P.pos.z, hv0 = Math.hypot(hv.x, hv.z), tx = ox + hv.x * dt, tz = oz + hv.z * dt; P.pos.x = tx; P.pos.z = tz;
  const tuck = !P.onGround && P.crouch && P.alive ? TUCK : 0; // legs pulled up in the air: obstacles below the tucked feet do not block
  setTuckNow(tuck); bodyBlock(P.pos, P.pos.y + tuck); pushOut(P.pos, .34, P.pos.y + tuck);
  P.pos.x = clamp(P.pos.x, -L.W / 2 + .4, L.W / 2 - .4); P.pos.z = clamp(P.pos.z, -L.H / 2 + .4, L.H / 2 - .4); // hard map bounds: whatever happens, never outside
  if (P.alive) keepInside(P.pos, ox, oz, .34, P.pos.y + tuck);
  if (dt > 0) { if (Math.abs(P.pos.x - tx) > 1e-4) hv.x = (P.pos.x - ox) / dt; if (Math.abs(P.pos.z - tz) > 1e-4) hv.z = (P.pos.z - oz) / dt; const q = Math.hypot(hv.x, hv.z); if (q > hv0 && q > .5) { const k = Math.max(hv0, .5) / q; hv.x *= k; hv.z *= k; } } // a wall only takes speed away, it never throws the body
  // vertical: gravity, landing on props, head against the ceiling
  const prevY = P.pos.y;
  if (P.fly && P.alive) { const up = (keys[KB.jump] ? 1 : 0) - (keys[KB.crouch] || keys.ControlLeft || keys.ControlRight ? 1 : 0); P.vy += (up * (walk ? 3 : 7) - P.vy) * Math.min(1, dt * 8); P.crouch = false; P.landSlow = 0; } else P.vy -= GRAVITY * dt;
  P.pos.y += P.vy * dt; if (P.fly) P.pos.y = Math.min(P.pos.y, L.theme.ceil ? L.theme.wallH : L.theme.wallH + 6);
  const gH = groundUnder(P.pos.x, P.pos.z, .3, prevY + tuck);
  if (P.onGround && P.alive && !P.fly && P.vy <= 0 && P.pos.y > gH && prevY - gH < .32) P.pos.y = gH; // walking down a step keeps the feet on it: no fall, no landing that slows you
  if (L.tramp && trampStep(dt)) { /* thrown up */ } else if (P.pos.y <= gH) { if (!P.onGround && P.vy < -3 && !P.fly) { P.land = Math.min(1, -P.vy / 9); P.landSlow = Math.max(P.landSlow || 0, clamp((-P.vy - 3) / 12, .1, .45)); SFX.land(); } P.pos.y = gH; P.vy = 0; P.onGround = true; } else P.onGround = false;
  let low = L.theme.ceil ? L.theme.wallH : 1e9; // the lowest thing over the head
  if (L.hf && P.alive) for (const b of solids) { // the head stops under a roof and under the top of a window
    if (!b.y0 || b.glass || P.pos.x < b.minx - .34 || P.pos.x > b.maxx + .34 || P.pos.z < b.minz - .34 || P.pos.z > b.maxz + .34 || !overhead(b, prevY + tuck)) continue;
    low = Math.min(low, b.y0); const lim = b.y0 - (P.crouch ? 1.2 : 1.72); if (P.pos.y > lim) { P.pos.y = Math.max(lim, gH); if (P.vy > 0) P.vy = 0; }
  }
  setTuckNow(0);
  P.tag = Math.max(0, (P.tag || 0) - dt * 1.6); P.landSlow = Math.max(0, (P.landSlow || 0) - dt * 1.4); if (P.onGround) P.jumpTired = Math.max(0, (P.jumpTired || 0) - dt * 1.2);
  if (low < 1e8 && P.alive || P.forceCrouch) { // headroom: on a car or a crate under a low ceiling, or in a window opening, you stay crouched, and stand up by yourself once there is room
    const noRoom = P.pos.y + MOVE.eyeStand + .1 > low;
    if (noRoom && P.onGround && !P.crouch) { P.crouch = true; P.forceCrouch = true; }
    else if (P.forceCrouch && !noRoom) { P.crouch = false; P.forceCrouch = false; }
    const head = P.crouch ? Math.min(P.eye, MOVE.eyeCrouch) : P.eye; // crouching pulls the head down at once, the camera follows smoothly
    if (L.theme.ceil && P.pos.y + head + .12 > L.theme.wallH) { P.pos.y = L.theme.wallH - head - .12; if (P.vy > 0) P.vy = 0; }
  }
  P.land = Math.max(0, P.land - dt * 5);
  P.speed = Math.hypot(P.hv.x, P.hv.z);
  const targetEye = P.alive ? (P.crouch ? MOVE.eyeCrouch : MOVE.eyeStand) : .35;
  P.eye += (targetEye - P.eye) * Math.min(1, dt * 10);
  if (P.pos.y + P.eye + .08 > low) P.eye = Math.max(.35, low - .08 - P.pos.y); // the camera never pokes through the ceiling
  P.bob += P.speed * dt * (P.crouch ? 3.8 : 2.2); // short duck-walk steps come faster
  if (P.onGround && P.speed > 3.2 && !P.crouch) { P.stepAcc = (P.stepAcc || 0) + P.speed * dt; if (P.stepAcc > 2.1) { P.stepAcc = 0; sfxStep(surfaceAt(P.pos.x, P.pos.z, P.pos.y), .75, 0); if (!mpOn()) noise(P.pos, 9, 'step'); } }
  P.bloom = Math.max(0, P.bloom - dt * .06); updateRecoil(dt);
  // weapon timers
  if (P.reloading > 0) { P.reloading -= dt; if (P.reloading <= 0) { P.reloading = 0; finishReload(); } }
  if (P.switching > 0) P.switching = Math.max(0, P.switching - dt);
  { const w = WEAPONS[P.w], on = w.spin && input.fire && P.alive && P.reloading <= 0 && P.switching <= 0 && P.ammo[P.w] > 0; if (on && !P.spin) sfxNoise(.16, 700, w.spin); P.spin = on ? Math.min(1, (P.spin || 0) + dt / w.spin) : Math.max(0, (P.spin || 0) - dt * 1.5); } // barrels spin up before the first round
  if (input.fire && state === 'play') fireWeapon(); else P.triggerUsed = false;
  if (!input.fire) P.triggerUsed = false;
  if (save.autoRel && P.ammo[P.w] === 0 && P.reloading <= 0 && P.reserve[P.w] > 0 && !input.fire) startReload();
  // camera
  const bobY = save.bob ? Math.sin(P.bob * 2) * (P.crouch ? .03 * Math.min(1, P.speed / 1.4) : .035 * Math.min(1, P.speed / 4)) * (P.onGround ? 1 : 0) : 0, sh = P.shake > 0 ? (P.shake -= dt, rnd(-.012, .012) * (save.bob ? 1 : .3)) : 0;
  camera.position.set(P.pos.x, P.pos.y + P.eye + bobY - P.land * .12, P.pos.z);
  const sway = P.zoom > .5 ? .0016 * (P.crouch ? .45 : 1) * (1 + Math.min(1, P.speed / 2)) : 0, sT = L.time; // breathing moves a scoped rifle, crouching steadies it
  camera.rotation.set(P.pitch + sh + P.punchP * VIEW_PUNCH + sway * (Math.sin(sT * 1.7) + .4 * Math.sin(sT * 3.1)), P.yaw + P.punchY * VIEW_PUNCH + sway * (Math.sin(sT * 1.1 + 1) + .3 * Math.sin(sT * 2.7)), P.alive ? 0 : .5);
  eyeP.set(P.pos.x, P.pos.y + P.eye, P.pos.z);
  // view model
  const w = WEAPONS[P.w], g = w.vm, base = g.userData.base;
  P.kick = Math.max(0, P.kick - dt * 12);
  const swd = P.switching / .35, df = L.defusing ? 1 : 0, u = g.userData, rl = w.gl && P.reloading > 0 ? Math.sin(Math.PI * clamp(1 - P.reloading / w.reload, 0, 1)) : 0; // launcher: break open, tilt down, load, back up
  u.mixer.update(dt); if (u.hideL) u.hideL.scale.setScalar(1e-4); if (u.knife) knifePose(g, dt); if (u.cur && !u.cur.isRunning() && (u.cur.time >= u.cur.getClip().duration - .001 || P.reloading <= 0 && u.cur.getClip().name.includes('Reload'))) { u.cur.stop(); u.cur = null; u.actions.Idle.reset().play(); }
  camera.getWorldDirection(tmpV2); let near = 9; const wl = w.len || (w.melee ? .3 : P.w ? .19 : .88), need = u.knife || u.knife2 ? .45 : .32 + wl * .72; // how far this weapon sticks out
  for (let i = 0; i < 3; i++) { gunO.set(eyeP.x + Math.cos(P.yaw) * GUN_RAY[i][0], eyeP.y + GUN_RAY[i][1], eyeP.z - Math.sin(P.yaw) * GUN_RAY[i][0]); const t = rayWorld(gunO, tmpV2, 1.4, true); near = Math.min(near, t.hit === 'floor' ? 9 : t.t); } // the eye line, the barrel on the right and the fore-end below
  P.wallK += (clamp((need - near) / (need * .6), 0, 1) - P.wallK) * Math.min(1, dt * 11);
  const dy = Math.atan2(Math.sin(P.yaw - (P.lagY == null ? P.yaw : P.lagY)), Math.cos(P.yaw - (P.lagY == null ? P.yaw : P.lagY))), lagM = clamp(wl, .25, 1.1); P.lagY = P.yaw; // a turn leaves the weapon a little behind, the heavier the more
  P.swX = clamp((P.swX || 0) + dy * .35 * lagM, -.09, .09) * Math.exp(-dt * 9); P.swY = clamp((P.swY || 0) + (P.pitch - (P.lagP == null ? P.pitch : P.lagP)) * .3 * lagM, -.07, .07) * Math.exp(-dt * 9); P.lagP = P.pitch;
  g.position.set(base.x + Math.sin(P.bob) * .004, base.y + Math.abs(Math.cos(P.bob)) * .003 - swd * .1 - df * .08 - P.wallK * .05 - rl * .035, base.z + P.kick * .012 + P.wallK * .09); g.position.x -= P.swX * .16 * (1 - P.ads);
  g.rotation.set(P.kick * .03 - swd * .8 + P.wallK * (w.cls === 's' ? .5 : .85) - rl * .22 - P.swY * (1 - P.ads) + (u.rx || 0), P.wallK * .3 - P.swX * (1 - P.ads) + rl * .12 + (u.ry || 0), (u.rz || 0) + rl * .3);
  const sight = P.ads > 0 ? adsPose(w) : null; if (sight) { const k = P.ads * P.ads * (3 - 2 * P.ads) * (1 - P.wallK); adsP.copy(sight.p); adsP.x += Math.sin(P.bob) * .0008; adsP.y -= Math.abs(Math.cos(P.bob)) * .0008; adsP.z += P.kick * .014; g.position.lerp(adsP, k); g.quaternion.slerp(sight.q, k); } // sights up to the eye
  if (P.stabT > 0) P.stabT -= dt;
  if (P.slashT > 0) { P.slashT -= dt; if (!u.knife && !u.knife2) { const k = Math.sin((1 - P.slashT / .3) * Math.PI); g.position.x -= k * .06; g.position.z -= k * .1; g.rotation.z += k * .7; g.rotation.y += k * .35; } }
  if (u.knife2) { g.position.copy(base); g.rotation.set(0, 0, 0); knifePose2(g, dt); } // knife: no walk bob, kick or wall pull on the arm // after this frame's bob, kick and wall pull are on g: posing against last frame's g made the arm shake while walking or landing
  g.visible = P.alive;
  if (flashT > 0) { setFlashT(flashT - (dt)); if (flashT <= 0) { flash.visible = false; gunLight.intensity = 0; } }
}
export { updatePlayer };
