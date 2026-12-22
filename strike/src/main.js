import './debug/qa.js'; // keeps evaluation order
import { $, AUTOTEST, BOTDBG, TS, params } from './core/config.js';
import { LEVELS, THEMES, mpLevel } from './data/levels.js';
import { V3 } from './core/math.js';
import { GFX, camera, drawFrame, gfxWatch, renderer, scene, setGfx } from './engine/renderer.js';
import { LD_NAME, MODELS, READY_Q, hiNext, ldTask, loadModel, loadTex, setREADY } from './engine/assets.js';
import { SNDRAW, SND_KEYS } from './engine/audio.js';
import { CLIENT_VER, L, N, P, fpsAvg, input, last, levelGroup, mpOn, setFpsAvg, setLast, setState_, solids, state } from './core/state.js';
import { hAt, jump, shotTrace } from './physics/world.js';
import { astar } from './physics/nav.js';
import { AK_ALIGN, QUAT, makeUnit, playAnim, setFIGHTER_SCALE, setUnitWeapon, syncGun } from './actors/units.js';
import { surfaceHit, updateFx } from './fx/pools.js';
import { KN, KNIFE_VM, KNS, KP, KSW, PISTOL_VM, RIFLE_VM, SFW, SF_ARMS, buildViewModels, gunVM, sfwLoad, vm } from './weapons/viewmodel.js';
import { GUNS, LOOT, SPECIAL, WEAPONS, equipGun, rndTick } from './weapons/catalog.js';
import { loadLogo } from './level/dressing.js';
import { buildLevel } from './level/build.js';
import { fireWeapon, meleeAttack } from './weapons/fire.js';
import { blastTick, detonate, flames, throwNade, updateNades } from './weapons/explosives.js';
import { MOVE, THINK_DT, botBody, damageBot, noise, pathWish } from './bots/body.js';
import { hurtPlayer, updateBot, updateHostage } from './bots/ai.js';
import { updateObjective, updatePickups, updateZoom } from './game/objectives.js';
import { updatePlayer } from './game/player.js';
import { updateHud } from './ui/hud.js';
import { briefing, hideOv, menu, start } from './ui/screens.js';
import { mpScreen, mpUpdate } from './net/client.js';
import { NB } from './net/bots.js';
import { autopilot, botDebugDraw } from './debug/qa.js';

function renderOnce() { if (L) { camera.position.set(P.pos.x, P.pos.y + P.eye, P.pos.z); camera.rotation.set(P.pitch, P.yaw, 0); } drawFrame(); }
function frame(now) {
  requestAnimationFrame(frame);
  const real = Math.min(.3, (now - last) / 1000); setLast(now); // a slow frame is played as several short steps, so walking speed does not depend on the frame rate
  setFpsAvg(fpsAvg + (((real > 0 ? 1 / real : 60) - fpsAvg) * .05));
  const parts = Math.max(1, Math.ceil(real / .05 - 1e-6)), dt = real / parts;
  if (state === 'play' && L) {
    const steps = TS * parts; for (let s = 0; s < steps; s++) {
      if (AUTOTEST && L.def.mode !== 'mp') autopilot(dt);
      L.time += dt;
      updatePlayer(dt);
      for (let i = 0; i < L.bots.length; i++) updateBot(L.bots[i], dt);
      updateHostage(dt); updateObjective(dt); updatePickups(dt); updateNades(dt); updateFx(dt); updateZoom(dt); rndTick(dt);
      if (state !== 'play') break;
    }
    updateHud(real);
  }
  for (let s = 0; s < parts && N.ws && mpOn(); s++) { mpUpdate(dt); if (state !== 'play') { L.time += dt; updateFx(dt); updateHud(dt); } }
  if (L && state !== 'loading') { drawFrame(); gfxWatch(real, fpsAvg); if (BOTDBG) botDebugDraw(); }
}

/* ================= BOOT ================= */
window.__strikeLog = [];
window.__strike = {
  get state() { return state; }, get level() { return L && L.idx + 1; },
  info() { return L && { state, level: L.idx + 1, hp: P.hp, time: +L.time.toFixed(1), timer: +L.timer.toFixed(1), alive: L.bots.filter((b) => !b.dead).length, bots: L.bots.length, kills: L.kills, hold: +L.holdT.toFixed(1), bombs: L.bombs.map((b) => b.done), hostage: L.hostage && { f: L.hostage.following, r: L.hostage.rescued }, fps: +fpsAvg.toFixed(0), pos: [+P.pos.x.toFixed(1), +P.pos.z.toFixed(1)] }; },
  go(i) { briefing(i); start(); }, mesh(k) { const lv = Object.assign(mpLevel(k), { diff: LEVELS[0].diff, goal: '', timer: 0 }); buildLevel(lv); const t = L.tsp.q[0]; P.pos.set(t.x, hAt(t.x, t.z), t.z); P.alive = true; P.hp = 100; setState_('play'); hideOv(); setLast(performance.now()); return { W: L.W, H: L.H, solids: solids.length }; }, hAt: (x, z) => hAt(x, z), get Lv() { return L; }, log: window.__strikeLog, get N() { return N; }, get M() { return MODELS; }, get WEAPONS() { return WEAPONS; }, get THREE() { return THREE; }, setUnitWeapon, get solids() { return solids; }, get input() { return input; }, get GFX() { return GFX; }, setGfx, jump() { jump(); }, nade() { throwNade(); },
  SFW, rebuildFp(key) { const G = GUNS[key]; if (G.vmSf) { vm.remove(G.vmSf); G.vmSf = null; } const nv = gunVM(key); WEAPONS.forEach((w) => { if (w.id === key) w.vm = nv; }); return !!nv.userData.sfw; },
  fire() { P.triggerUsed = false; P.nextFire = 0; fireWeapon(); return { ammo: P.ammo[P.w], res: P.reserve[P.w], nades: L.nades.length, flames: flames.length, burn: L.bots.filter((b) => b.burnT > L.time).length }; }, // QA helper: one trigger pull
  resume() { setState_('play'); }, // QA helper: unpause without the pointer lock
  sim(sec, fdt) { fdt = fdt || 1 / 60; setState_('play'); for (let k = 0; k < sec && state === 'play'; k += fdt) { L.time += fdt; updatePlayer(fdt); for (let i = 0; i < L.bots.length; i++) updateBot(L.bots[i], fdt); updateHostage(fdt); updateObjective(fdt); updateNades(fdt); updateFx(fdt); } return { hp: P.hp, alive: P.alive, bst: L.bst, st: L.bots.map(b => b.dead ? 'x' : b.state) }; }, // QA: run the match at a fixed frame time
  walkTest(x0, z0, x1, z1) { // QA: a bot body walks between two points
    const path = astar(x0, z0, x1, z1), b = { pos: new V3(x0, hAt(x0, z0), z0), s: 1, id: 1, path, pathI: 0, hv: { x: 0, z: 0 }, cmd: { x: 0, z: 0, s: 0 }, turn: 6, yaw: 0, lookYaw: 0 }; if (!path) return null; let t = 0, k = 0, jump = 0, py = b.pos.y;
    while (t < 40) { if (k++ % 5 === 0) { const w = pathWish(b, MOVE.run); if (!w) break; b.cmd = { x: w.x, z: w.z, s: w.s }; } botBody(b, 1 / 60); jump = Math.max(jump, Math.abs(b.pos.y - py)); py = b.pos.y; t += 1 / 60; }
    return { t: +t.toFixed(1), left: +Math.hypot(b.pos.x - x1, b.pos.z - z1).toFixed(2), y: +b.pos.y.toFixed(2), jump: +jump.toFixed(2) }; },
  routeTest(fdt) { // QA: one bot body walks the same route at a given frame time; returns arrival time and braking distance
    const path = astar(-6, 0, 6, 0) || []; const b = { pos: new V3(-6, 0, 0), s: 1, id: 1, path, pathI: 0, hv: { x: 0, z: 0 }, cmd: { x: 0, z: 0, s: 0 }, turn: 6, yaw: 0, lookYaw: 0 }; let t = 0, thinkT = 0, stopAt = null, peak = 0;
    while (t < 12) { thinkT -= fdt; if (thinkT <= 0) { thinkT += THINK_DT; const w = pathWish(b, MOVE.run); b.cmd = w ? { x: w.x, z: w.z, s: w.s } : { x: 0, z: 0, s: 0 }; if (!w && stopAt == null) stopAt = { t: +t.toFixed(3), x: +b.pos.x.toFixed(3) }; } botBody(b, fdt); peak = Math.max(peak, b.speedNow); t += fdt; if (stopAt && b.speedNow < .01) break; }
    return { arrive: stopAt, rest: +b.pos.x.toFixed(3), peak: +peak.toFixed(2), t: +t.toFixed(3) }; },
  get bst() { return L && L.bst; },
  hurt(d, head) { hurtPlayer(d, { pos: new V3(P.pos.x + 5, 0, P.pos.z), name: "QA" }, head); return { hp: +P.hp.toFixed(1), armor: +(P.armor || 0).toFixed(1), helmet: !!P.helmet }; }, // QA: a hit on the player
  noise(r, k) { noise(P.pos, r || 38, k || 'shot'); return L.bots.map(b => b.dead ? 'x' : b.state); }, // QA: the player makes a noise
  hostTick(t) { for (let k = 0; k < t; k += 1 / 60) updateHostage(1 / 60); return L.hostage && { following: L.hostage.following, p: +(L.freeP || 0).toFixed(2) }; }, // QA helper: run the hostage logic t seconds
  nade(p, t) { detonate('frag', p, false); if (t == null) return; setState_('pause'); for (let k = 0; k < t; k += 1 / 60) { blastTick(1 / 60); updateFx(1 / 60); } renderer.render(scene, camera); }, // QA helper: a frag blast at p (no damage), optionally frozen t seconds in
  fx(p, n, surf, color, t) { surfaceHit(p, n, surf || 'stone', color, true); let k = t || 0; while (k > 0) { updateFx(1 / 60); k -= 1 / 60; } renderer.render(scene, camera); }, // QA helper: an impact frozen t seconds in
  async fp(key, clip, t) { // QA helper: first person view of a catalogue weapon (waits for its animated pack), optionally posed at time t of a clip
    if (key && SFW[key] && !SF_ARMS[key]) await sfwLoad(key); const sl = key ? equipGun(key) : P.w; P.w = sl; updatePlayer(0); WEAPONS.forEach((w, i) => { if (w.vm) w.vm.visible = i === sl; }); vm.visible = true;
    const g = WEAPONS[sl].vm, u = g.userData; if (clip && u.actions[clip]) { Object.values(u.actions).forEach((a) => a.stop()); const a = u.actions[clip]; a.reset().play(); u.mixer.update(t || 0); } else u.mixer.update(0);
    g.position.copy(u.base); g.rotation.set(u.rx || 0, u.ry || 0, u.rz || 0); setState_('pause'); renderer.render(scene, camera); return { sfw: !!u.sfw, clips: Object.keys(u.actions) }; },
  show(kind, anim, dist, yaw, wcode) { // QA helper: put a figure in front of the camera (facing it), frozen in a pose
    if (window.__shown) levelGroup.remove(window.__shown.o); const u = makeUnit(kind); if (wcode != null) setUnitWeapon(u, wcode); const d = dist || 3; u.o.position.set(P.pos.x - Math.sin(P.yaw) * d, 0, P.pos.z - Math.cos(P.yaw) * d); u.o.rotation.y = P.yaw + (yaw || 0);
    levelGroup.add(u.o); playAnim(u, anim || 'Idle', 0); u.mixer.update(.4); window.__shown = u; syncGun(u); setState_('pause'); updatePlayer(0); vm.visible = false; L.bots.forEach((b) => { b.r.o.visible = false; }); renderer.render(scene, camera); return u.o.position.toArray().map((v) => +v.toFixed(2));
  }, get P() { return P; }, get L() { return L; }, get W() { return WEAPONS; }, equipGun, damageBot, shotTrace, KP, KSW, KN, KNS, meleeAttack, get NB() { return NB; }, get vm() { return vm; }, get cam() { return camera; }, get renderer() { return renderer; }, get scene() { return scene; }, get RV() { return { RIFLE_VM, PISTOL_VM, KNIFE_VM }; }
};
// animated arms packs: fetched one by one, but unpacked only between fights (menu, waiting to respawn), because a 5 MB pack costs a visible hitch
async function warmPacks() {
  const nap = (ms) => new Promise((r) => setTimeout(r, ms));
  for (const k of Object.keys(SFW).filter((q) => !SF_ARMS[q])) { const c = SFW[k]; if (c.p || MODELS['sfw_' + c.f]) { sfwLoad(k); continue; }
    try { await (await fetch('assets/models/sfw/' + c.f + '.glb')).arrayBuffer(); } catch (e) { continue; }
    while (state === 'play' && P.alive && !c.p) await nap(600); await sfwLoad(k); await nap(50); }
}
// the second visit starts from disk: sw.js keeps every asset and asks the server about each one only once per release
function swStart() {
  if (!('serviceWorker' in navigator) || (/^(localhost|127\.)/.test(location.hostname) && !params.has('sw'))) return;
  navigator.serviceWorker.register('sw.js?v=' + CLIENT_VER).then(() => navigator.serviceWorker.ready).then((reg) => setTimeout(() => reg.active && reg.active.postMessage({ keep: performance.getEntriesByType('resource').map((e) => e.name).filter((u) => u.includes('/strike/assets/')) }), 3000)).catch(() => {});
}
if (!AUTOTEST) { $('#loading').style.display = 'none'; if (/^[A-Za-z0-9]{3,8}$/.test(params.get('room') || '')) mpScreen(params.get('room').toUpperCase()); else menu(); } // the menu needs no models
Promise.all([
  ...['smooth_concrete_floor', 'interior_tiles', 'plastered_wall', 'metal_plate', 'corrugated_iron', 'asphalt_02', 'dirty_carpet'].map(loadTex),
  ...[...new Set(Object.values(THEMES).flatMap((t) => [t.floor, t.wall, t.pave].filter(Boolean)))].filter((n) => !['smooth_concrete_floor', 'interior_tiles', 'plastered_wall', 'metal_plate', 'corrugated_iron', 'asphalt_02', 'dirty_carpet'].includes(n)).map(loadTex), // every theme's floor and wall load behind the loading screen, so no map starts flat
  ...['rb_ncop', 'rb_swat', 'rb_mil04', 'rb_biz01', 'rb_bizf01'].map((k) => loadModel(k, 'assets/models/' + k + '.glb')),
  loadModel('suit', 'assets/models/suit.glb'),
  loadModel('woman', 'assets/models/woman.glb'),
  loadModel('glock', 'assets/models/glock.glb'),
  loadModel('lamp_fluo', 'assets/models/mounted_fluorescent_lights/mounted_fluorescent_lights.gltf'),
  loadModel('lamp_pend', 'assets/models/modern_ceiling_lamp_01/modern_ceiling_lamp_01.gltf'),
  loadModel('plant_big', 'assets/models/potted_plant_02/potted_plant_02.gltf'),
  loadModel('plant_small', 'assets/models/potted_plant_04/potted_plant_04.gltf'),
  loadModel('sofa', 'assets/models/sofa_03/sofa_03.gltf'),
  loadModel('cabinet', 'assets/models/drawer_cabinet/drawer_cabinet.gltf'),
  ldTask('prop', LD_NAME.logo, loadLogo),
  loadModel('fighter', 'assets/models/fighter.glb'),
  loadModel('ak47', 'assets/models/ak47.glb'),
  ...['ak', 'glock', ...LOOT, ...SPECIAL].map((k) => loadModel(GUNS[k].model, GUNS[k].model.startsWith('g3_') ? `assets/models/g3/g_${GUNS[k].model.slice(3)}.glb` : `assets/models/${GUNS[k].model}.glb`, GUNS[k].name.toLowerCase())),
  ...(AUTOTEST ? [] : SND_KEYS.map((k) => ldTask('snd', k.startsWith('v_') ? 'голос: ' + k.slice(2).replace(/_/g, ' ') : k.startsWith('st_') ? 'кроки: ' + k.split('_')[1] : k.startsWith('boom') ? 'вибух' : 'постріл: ' + (GUNS[k] ? GUNS[k].name.toLowerCase() : k), () => fetch('assets/sfx/' + k + '.m4a').then((r) => r.ok ? r.arrayBuffer() : null).catch(() => null).then((b) => { SNDRAW[k] = b; })))),
  loadModel('fps_akm', 'assets/models/fps_akm.glb'),
  loadModel('sf_m4', 'assets/models/sf/m4_fps.glb'),
  loadModel('sfw_W_glock', 'assets/models/sfw/W_glock.glb'),
  loadModel('sf_knife', 'assets/models/sf/K1.glb'),
  loadModel('sf_frag', 'assets/models/sf/G6.glb'), loadModel('sf_flash', 'assets/models/sf/G7.glb'), loadModel('sf_smoke', 'assets/models/sf/G8.glb'),
  loadModel('fps_glock', 'assets/models/fps_glock.glb'),
  loadModel('crate', 'assets/models/wooden_crate_01/wooden_crate_01.gltf'), loadModel('crate2', 'assets/models/wooden_crate_02/wooden_crate_02.gltf'), loadModel('carton', 'assets/models/cardboard_box_01/cardboard_box_01.gltf'),
  loadModel('barrel', 'assets/models/barrel_03/barrel_03.gltf'),
  loadModel('ccar', 'assets/models/covered_car/covered_car.gltf'),
  loadModel('pk_med', 'assets/models/pickups/medkit_koschey.glb'), loadModel('pk_ammo', 'assets/models/pickups/ammocan_chub.glb'), loadModel('pk_bomb', 'assets/models/pickups/bomb_tinley.glb'),
  loadModel('desk', 'assets/models/metal_office_desk/metal_office_desk.gltf')
]).then(() => {
  MODELS.lamp_fluo.scene.traverse((o) => { if (o.isMesh && o.material.name.includes('glass')) { o.material.emissive = new THREE.Color(0xf4f7ff); o.material.emissiveIntensity = 1.3; } });
  { const g = MODELS.glock.scene; g.updateMatrixWorld(true); g.userData = {}; MODELS.glock.userData.bb = new THREE.Box3().setFromObject(g); }
  for (const k in QUAT) { const g = MODELS[k], bb = new THREE.Box3().setFromObject(g.scene); g.userData.k = QUAT[k].h / (bb.max.y - bb.min.y);
    const rs = g.animations.find((c) => c.name.endsWith('|Run_Shoot')); if (rs) { g.userData.walkClip = rs.clone(); g.userData.walkClip.name = 'WalkGun'; } }
  { const sc = MODELS.fighter.scene, v = new V3(); sc.updateMatrixWorld(true); sc.getObjectByName('head_end').getWorldPosition(v); setFIGHTER_SCALE(1.8 / v.y); } // top of the helmet -> 1.8 m
  { const ak = MODELS.ak47.scene, c = new THREE.Box3().setFromObject(ak).getCenter(new V3()); // AK47 local (X barrel, Y up) -> the soldier's M4 mesh space (-Y barrel, Z up)
    AK_ALIGN.makeTranslation(.0005, .0045, -.034).multiply(new THREE.Matrix4().makeBasis(new V3(0, 1, 0), new V3(0, 0, 1), new V3(1, 0, 0))).multiply(new THREE.Matrix4().makeScale(.106, .106, .106)).multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z)); }
  buildViewModels();
  setREADY(true); $('#loading').style.display = 'none'; READY_Q.splice(0).forEach((f) => f()); hiNext();
  setTimeout(warmPacks, 2500);
  swStart();
  requestAnimationFrame(frame);
  if (AUTOTEST) { const lv = Math.max(1, Math.min(LEVELS.length, +params.get('autotest') || 1)); briefing(lv - 1); setTimeout(start, 300); }
}).catch((e) => { console.error(e); $('#loading').textContent = 'Не вдалося завантажити гру. Онови сторінку.'; });
export { renderOnce };
