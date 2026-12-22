import './fire.js'; // keeps evaluation order
import { showPrompt } from '../game/objectives.js';
import { flyStep } from '../physics/projectile.js';
import { $, KB, keyLabel } from '../core/config.js';
import { V3, clamp, rnd, seededRnd, tmpV, tmpV2 } from '../core/math.js';
import { camera, scene } from '../engine/renderer.js';
import { FLASH_TEX, MODELS, SMOKE_TEX, canvasTex } from '../engine/assets.js';
import { SFX, sfxNoise } from '../engine/audio.js';
import { L, N, P, bombOn, foe, isFfa, levelGroup, mpOn, state } from '../core/state.js';
import { groundUnder, hAt, hasLOS, rayWorld } from '../physics/world.js';
import { DUST_TEX, chipMat, debris, decalX, emberBurst, gritBurst, puff } from '../fx/pools.js';
import { flash, gunLight, vmPlay } from './viewmodel.js';
import { GUN_CODES, WEAPONS, wCode } from './catalog.js';
import { UPV, addRecoil, setWeapon, shotD, shotO, startReload } from './fire.js';
import { damageBot, noise, setFlashT } from '../bots/body.js';
import { eyeP, hurtPlayer } from '../bots/ai.js';
import { feed, hitMarker, toast, updateAmmoHud } from '../ui/hud.js';
import { BUY, mpSend } from '../net/client.js';
import { NB } from '../net/bots.js';


/* ================= GRENADES ================= */
const NADES = { frag: { name: 'Осколкова', short: 'Оскол.', fuse: 3, color: 0x4b5a3c }, smoke: { name: 'Димова', short: 'Дим', fuse: 1.3, color: 0x9aa0a8 }, flash: { name: 'Світлова', short: 'Світло', fuse: 1.4, color: 0xdfe4ec } };
NADES.ext = { name: 'Вогнегасник', short: 'Вогн.', fuse: 0, color: 0xc0262b };
NADES.mine = { name: 'Міна', short: 'Міна', fuse: 0, color: 0x46502f }; NADES.trip = { name: 'Розтяжка', short: 'Розтяж.', fuse: 0, color: 0x4b5a3c };
const NADE_ORDER = ['frag', 'smoke', 'flash', 'ext', 'mine', 'trip'], NADE_KEY = { frag: 4, smoke: 5, flash: 6, ext: 'G', mine: 'M', trip: 'N' };
const EXT_TEX = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); g.fillStyle = '#b81f24'; g.fillRect(0, 0, 64, 64); g.fillStyle = '#f2f2f2'; g.fillRect(0, 22, 64, 20); g.fillStyle = '#b81f24'; g.font = 'bold 13px sans-serif'; g.fillText('CO2', 20, 37); const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; return t; })();
function extMesh() { // red cylinder, black valve and hose
  const g = new THREE.Group(), body = new THREE.Mesh(new THREE.CylinderGeometry(.09, .09, .5, 14), new THREE.MeshStandardMaterial({ map: EXT_TEX, roughness: .45, metalness: .2 }));
  body.position.y = .25; g.add(body);
  const top = new THREE.Mesh(new THREE.CylinderGeometry(.03, .05, .1, 10), new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: .6 })); top.position.y = .55; g.add(top);
  const hose = new THREE.Mesh(new THREE.CylinderGeometry(.018, .018, .32, 6), new THREE.MeshStandardMaterial({ color: 0x111111, roughness: .8 })); hose.position.set(.1, .42, 0); hose.rotation.z = -.5; g.add(hose);
  return g;
}
function sprayExt(a, b, mine) { // a white cloud along the jet; blinds whoever is caught in it, blocks sight like smoke
  const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz) || 1, ux = dx / len, uz = dz / len;
  const dP = Math.hypot(P.pos.x - a.x, P.pos.z - a.z); sfxNoise(clamp(.5 - dP / 40, .06, .5), 5200, 1.6);
  for (let k = 0; k < 3; k++) {
    const t = 1.4 + k * 1.6, pos = new V3(a.x + ux * t, a.y - 1.1, a.z + uz * t), s = { pos, t: 0, R: 0, parts: [], Rmax: 1.4 + k * .35, life: 7, white: true };
    for (let j = 0; j < 9; j++) {
      const an = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()), sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: SMOKE_TEX, color: 0xf4f6f8, transparent: true, depthWrite: false, opacity: .85 }));
      levelGroup.add(sp); s.parts.push({ sp, x: Math.cos(an) * r * .7, z: Math.sin(an) * r * .7, y: Math.random() * .7, s: Math.random() * .8, ph: Math.random() * 6, r: rnd(-.2, .2) });
    }
    L.smokes.push(s);
  }
  // whoever is in the jet: the local player is blinded white, campaign bots lose sight
  const inJet = (x, z, y) => { if (Math.abs((y || 0) - (a.y - 1.1)) > 1.6) return false; const px = x - a.x, pz = z - a.z, along = px * ux + pz * uz, side = Math.abs(px * uz - pz * ux); return along > .3 && along < 6.5 && side < .8 + along * .25; };
  if (!mine && P.alive && inJet(P.pos.x, P.pos.z, P.pos.y)) { P.blind = Math.max(P.blind || 0, 2.2); feed('Тебе обдали з вогнегасника'); }
  if (L.bots) for (const bt of L.bots) if (!bt.dead && inJet(bt.pos.x, bt.pos.z, bt.pos.y)) { bt.blindT = 3; bt.sees = false; bt.burnT = 0; }
  if (mpOn()) for (const rp of N.players.values()) if (rp.alive && inJet(rp.pos.x, rp.pos.z, rp.pos.y)) rp.burnT = 0;
  for (const nb of NB.values()) if (nb.alive && inJet(nb.pos.x, nb.pos.z, nb.pos.y)) { nb.tgt = null; nb.scanT = 2.5; }
}
const NADE_MODEL = { frag: ['sf_frag', .1], flash: ['sf_flash', .13], smoke: ['sf_smoke', .14] }, nadeCache = {};
function nadeModel(t) { // real grenade model scaled to size, centred; second copies in a pack ("...001") are dropped
  const d = NADE_MODEL[t], src = d && MODELS[d[0]]; if (!src) return null;
  if (!nadeCache[t]) {
    const inner = src.scene.clone(), wrap = new THREE.Group(); inner.traverse((o) => { if (o.isMesh && /001|blinn1/.test(o.name)) o.visible = false; });
    wrap.add(inner); wrap.updateMatrixWorld(true); const bb = new THREE.Box3(); inner.traverse((o) => { if (o.isMesh && o.visible) bb.expandByObject(o); });
    const sz = bb.getSize(new V3()), k = d[1] / Math.max(sz.x, sz.y, sz.z), c = bb.getCenter(new V3()); inner.scale.multiplyScalar(k); inner.position.sub(c.multiplyScalar(k));
    inner.traverse((o) => { if (o.isMesh) o.castShadow = true; }); nadeCache[t] = wrap;
  }
  return nadeCache[t].clone();
}
const nadeGeo = new THREE.CylinderGeometry(.045, .05, .12, 10), boomLight = new THREE.PointLight(0xffc070, 0, 14, 2); scene.add(boomLight);
function selectNade(t) { if (!t || !P.gren) return; P.gsel = t; updateAmmoHud(); toast(`${NADES[t].name}: ${P.gren[t] || 0}` + (t === 'mine' || t === 'trip' ? `, ${keyLabel(KB[t])} або ${keyLabel(KB.nade)} ${t === 'mine' ? 'ставить під ноги' : 'натягує впоперек проходу'}` : ''), 1.2); }
const canThrow = () => state === 'play' && L && P.alive && !L.defusing && (P.throwT || 0) <= L.time && !(mpOn() && (N.phase !== 'play' || BUY.open || N.act || (bombOn() && N.round.phase === 'buy')));
function nadePick() { let t = P.gsel; if (!P.gren[t]) { t = NADE_ORDER.find((k) => P.gren[k] > 0); if (!t) { toast('Гранати закінчились', 1.2); return null; } P.gsel = t; } return t; }
function nadeDown() { if (!canThrow()) return; const t = nadePick(); if (!t) return; if (t === 'frag') { P.cook = L.time; SFX.clink(); } else throwNade(); } // a frag: the pin is out while the key is down, it flies when you let go
function nadeUp() { if (P.cook) throwNade(); }
const nadeMesh = (t) => nadeModel(t) || new THREE.Mesh(nadeGeo, new THREE.MeshStandardMaterial({ color: NADES[t].color, roughness: .55, metalness: .3 }));
function shellMesh() { const m = new THREE.Group(), sh = new THREE.Mesh(new THREE.CylinderGeometry(.02, .02, .05, 10), new THREE.MeshStandardMaterial({ color: 0x8c7a3a, roughness: .4, metalness: .6 })), tip = new THREE.Mesh(new THREE.SphereGeometry(.02, 10, 8), new THREE.MeshStandardMaterial({ color: 0x3e4a33, roughness: .6 })); sh.rotation.x = Math.PI / 2; tip.position.z = .03; m.add(sh, tip); return m; }
// a throw or a launcher round as others see it. It travels in the "spray" message (code 16) with a[1] = 130 + kind * 15 + height, which old clients ignore
const NET_THROW = ['frag', 'smoke', 'flash', 'gl'];
function sendThrow(kind, pos, vel) { if (mpOn()) mpSend({ t: 'f', a: [pos.x, 130 + NET_THROW.indexOf(kind) * 15 + clamp(pos.y, 0, 14.9), pos.z].map((v) => +v.toFixed(2)), b: v3a(vel), w: 16 }); }
function netThrow(owner, a, b) { const k = Math.min(3, Math.floor((a[1] - 130) / 15)), kind = NET_THROW[k], gl = kind === 'gl', pos = new V3(a[0], a[1] - 130 - k * 15, a[2]), mesh = gl ? shellMesh() : nadeMesh(kind);
  mesh.position.copy(pos); levelGroup.add(mesh); L.nades.push({ type: gl ? 'frag' : kind, impact: gl, ghost: owner, pos, vel: new V3(b[0], b[1], b[2]), t: gl ? 6 : NADES[kind].fuse, mesh }); }
function throwNade() {
  if (!canThrow()) { P.cook = 0; return; }
  const t = P.cook ? 'frag' : nadePick(), burnt = P.cook ? L.time - P.cook : 0; P.cook = 0; if (!t || !P.gren[t]) return;
  if (t === 'mine' || t === 'trip') { placeTrap(t); return; }
  if (t === 'ext') { // spray, not a throw
    P.gren[t]--; P.throwT = L.time + 1.2; updateAmmoHud(); camera.getWorldDirection(tmpV2);
    const y = P.pos.y + 1.1, a = new V3(P.pos.x, y, P.pos.z), b = new V3(P.pos.x + tmpV2.x * 6.5, y, P.pos.z + tmpV2.z * 6.5); sprayExt(a, b, true); if (P.burnT > L.time) { P.burnT = 0; feed('Полум\'я збито вогнегасником'); }
    if (mpOn()) mpSend({ t: 'f', a: [a.x, a.y, a.z].map((v) => +v.toFixed(2)), b: [b.x, b.y, b.z].map((v) => +v.toFixed(2)), w: 16 });
    return;
  }
  P.gren[t]--; P.throwT = L.time + .8; P.kick = .8; updateAmmoHud(); SFX.toss();
  camera.getWorldDirection(tmpV2); eyeP.set(P.pos.x, P.pos.y + P.eye, P.pos.z);
  const pos = eyeP.clone().setY(eyeP.y - .12); if (rayWorld(pos, tmpV2, .55, true).t >= .55) pos.addScaledVector(tmpV2, .4);
  const vel = tmpV2.clone().multiplyScalar(12).add(new V3(0, 2.4, 0));
  const m = nadeMesh(t); m.position.copy(pos); levelGroup.add(m);
  L.nades.push({ type: t, pos, vel, t: NADES[t].fuse - burnt, mesh: m }); sendThrow(t, pos, vel);
}
function dropGhost(owner) { const i = L.nades.findIndex((n) => n.ghost === owner); if (i >= 0) { levelGroup.remove(L.nades[i].mesh); L.nades.splice(i, 1); } }
function updateNades(dt) {
  if (P.cook) { const left = NADES.frag.fuse - (L.time - P.cook); if (!P.alive || state !== 'play') P.cook = 0; else if (left < .6) throwNade(); else if (L.time - P.cook > .25) showPrompt(`Запал горить: ${left.toFixed(1)} с. Відпусти, щоб кинути`); }
  let bodies = null;
  for (let i = L.nades.length - 1; i >= 0; i--) {
    const n = L.nades[i]; n.t -= dt;
    if (n.impact && !bodies) { bodies = L.bots.filter((b) => !b.dead); if (mpOn()) for (const rp of N.players.values()) if (rp.alive && (foe(rp) || n.ghost)) bodies.push(rp); }
    const hit = flyStep(n, dt, n.impact ? bodies.filter((b) => b.id !== n.ghost) : bodies, () => { if (n.pos.distanceTo(P.pos) < 16) SFX.clink(); }) === 'hit'; if (hit) n.t = 0;
    const outside = Math.abs(n.pos.x) > L.W / 2 || Math.abs(n.pos.z) > L.H / 2;
    if (outside && n.pos.y < -8) { levelGroup.remove(n.mesh); L.nades.splice(i, 1); continue; }
    n.mesh.position.copy(n.pos); if (n.impact) { n.mesh.lookAt(tmpV.copy(n.pos).add(n.vel)); if (Math.random() < .5) puff(n.pos.clone(), new V3(rnd(-.2, .2), rnd(0, .3), rnd(-.2, .2)), 0x9a968c, .08, .4, .7, .5, DUST_TEX); } else if (!n.rest) n.mesh.rotation.x += dt * n.vel.length() * 1.5;
    if (n.ghost) { if (hit || n.t < -1) { levelGroup.remove(n.mesh); L.nades.splice(i, 1); } continue; } // somebody else's: their browser says when and where it goes off
    if (n.t <= 0) {
      levelGroup.remove(n.mesh); L.nades.splice(i, 1); detonate(n.type, n.pos, true);
      if (mpOn()) mpSend({ t: 'f', a: [n.pos.x, n.pos.y, n.pos.z], b: [n.pos.x, n.pos.y, n.pos.z], w: 13 + NADE_ORDER.indexOf(n.type) });
    }
  }
  for (let i = L.smokes.length - 1; i >= 0; i--) {
    const s = L.smokes[i], life = s.life || 16, Rm = s.Rmax || 3.4; s.t += dt; s.R = Rm * Math.min(1, s.t / (s.white ? .5 : 1.6));
    const fade = s.t > life - 3 ? Math.max(0, 1 - (s.t - (life - 3)) / 3) : 1;
    s.parts.forEach((q) => { const k = Math.min(1, s.t / 1.6); q.sp.position.set(s.pos.x + q.x * k * 2.6, s.pos.y + .5 + q.y * k * 2.1 + Math.sin(s.t * .5 + q.ph) * .1, s.pos.z + q.z * k * 2.6); q.sp.scale.setScalar((1.4 + q.s) * (.4 + k * .9)); q.sp.material.opacity = .82 * fade; q.sp.material.rotation += dt * q.r; });
    if (s.t > life) { s.parts.forEach((q) => levelGroup.remove(q.sp)); L.smokes.splice(i, 1); }
  }
  for (let i = L.booms.length - 1; i >= 0; i--) { const b = L.booms[i]; b.t -= dt; b.sp.material.opacity = Math.max(0, b.t / b.T); b.sp.scale.setScalar(b.S * (1.4 - b.t / b.T * .4)); if (b.t <= 0) { levelGroup.remove(b.sp); L.booms.splice(i, 1); } }
  flameTick(dt); burnTick(dt); trapTick(dt);
  blastTick(dt); boomLight.intensity = Math.max(0, boomLight.intensity - dt * 40);
  if (P.blind > 0) { P.blind = Math.max(0, P.blind - dt); $('#flashOv').style.opacity = String(Math.min(1, P.blind / 1.1)); }
}
/* ================= MINES & TRIPWIRES =================
   placed with the grenade key; only the browser that placed a trap decides when it goes off (it sees every foe), the others draw it and the blast */
const TRAP_ARM = 1.2, TRAP_MAX = 6, trapMats = {};
function trapMat(c, r, m, e) { const k = c + ':' + r + ':' + (m || 0) + ':' + (e || 0); if (!trapMats[k]) { const x = new THREE.MeshStandardMaterial({ roughness: r, metalness: m || 0 }); x.color.setHex(c).convertSRGBToLinear(); if (e) { x.emissive.setHex(e); x.emissiveIntensity = 2.2; } trapMats[k] = x; } return trapMats[k]; }
function trapLed(g, x, y, z) { const l = new THREE.Mesh(new THREE.SphereGeometry(.012, 8, 6), trapMat(0xff2a1a, .3, 0, 0xff2a1a)); l.position.set(x, y, z); l.visible = false; g.add(l); return l; }
function mineMesh() { // anti-personnel pressure mine: olive disc, ribbed rim, pressure cap
  const g = new THREE.Group(), body = new THREE.Mesh(new THREE.CylinderGeometry(.13, .145, .055, 20), trapMat(0x46502f, .82, .15)); body.position.y = .028; body.castShadow = true; g.add(body);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(.128, .009, 6, 24), trapMat(0x333a22, .7, .2)); rim.rotation.x = Math.PI / 2; rim.position.y = .056; g.add(rim);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(.045, .05, .022, 14), trapMat(0x2b2f25, .6, .4)); cap.position.y = .066; g.add(cap);
  const pin = new THREE.Mesh(new THREE.CylinderGeometry(.012, .012, .02, 8), trapMat(0x8d8a7e, .35, .8)); pin.position.y = .085; g.add(pin);
  return g;
}
function tripMesh(a, b, thick) { // two stakes, a wire at shin height, a frag grenade tied to the first stake
  const g = new THREE.Group(), wood = trapMat(0x5d4a33, .9), sg = new THREE.BoxGeometry(.03, .34, .03), H = .22;
  for (const q of [a, b]) { const st = new THREE.Mesh(sg, wood); st.position.set(q.x, q.y + .15, q.z); st.castShadow = true; g.add(st); }
  const d = new V3(b.x - a.x, 0, b.z - a.z), len = d.length(); d.normalize();
  const w = new THREE.Mesh(new THREE.CylinderGeometry(thick || .0035, thick || .0035, len, 5), trapMat(0xb9b6aa, .35, .85)); w.position.set((a.x + b.x) / 2, a.y + H, (a.z + b.z) / 2); w.quaternion.setFromUnitVectors(new V3(0, 1, 0), d); g.add(w);
  const n = nadeModel('frag') || new THREE.Mesh(nadeGeo, trapMat(0x4b5a3c, .55, .3)); n.position.set(a.x + d.x * .07, a.y + .2, a.z + d.z * .07); n.rotation.z = Math.PI / 2; n.rotation.y = -Math.atan2(d.z, d.x); g.add(n);
  return g;
}
const v3a = (v) => [v.x, v.y, v.z].map((n) => +n.toFixed(2));
function addTrap(type, a, b, own, owner, team) {
  const T = L.traps || (L.traps = []); if (!own && T.some((q) => q.owner === owner && q.type === type && q.a.distanceTo(a) < .3)) return null; // told twice
  const friend = own || (mpOn() && !isFfa() && team === N.team);
  const mesh = type === 'mine' ? mineMesh() : tripMesh(a, b); if (type === 'mine') mesh.position.copy(a); levelGroup.add(mesh);
  const led = friend ? (type === 'mine' ? trapLed(mesh, 0, .09, 0) : trapLed(mesh, a.x, a.y + .33, a.z)) : null;
  const tr = { type, a, b, own, owner, team, armT: L.time + TRAP_ARM, mesh, led, fireT: 0 }; T.push(tr); return tr;
}
function trapShare() { // someone joined: they have to see the traps and the special weapon that are already out
  if (!mpOn() || !P.alive) return; for (const q of L.traps || []) if (q.own && !q.fireT) mpSend({ t: 'f', a: v3a(q.a), b: v3a(q.b), w: q.type === 'mine' ? 17 : 18 });
  for (const p of L.pickups) if (p.special && p.mine) mpSend({ t: 'f', a: [p.x, 120, p.z], b: [0, 0, 0], w: 16 });
}
function trapRemove(i) { const tr = L.traps[i]; levelGroup.remove(tr.mesh); L.traps.splice(i, 1); }
function trapClear(owner) { if (!L || !L.traps) return; for (let i = L.traps.length - 1; i >= 0; i--) if (owner === undefined || L.traps[i].owner === owner) trapRemove(i); }
function placeTrap(t) {
  if (!P.onGround) { toast('Спершу стань на землю', 1.1); return; }
  if ((L.traps || []).filter((q) => q.own).length >= TRAP_MAX) { toast(`Уже стоїть ${TRAP_MAX} пасток`, 1.3); return; }
  camera.getWorldDirection(tmpV2); tmpV2.y = 0; if (tmpV2.lengthSq() < 1e-4) tmpV2.set(0, 0, -1); tmpV2.normalize();
  const fy = P.pos.y, o = new V3(P.pos.x, fy + .3, P.pos.z), wall = rayWorld(o, tmpV2, 1.2, true).t, ahead = Math.max(.35, Math.min(.9, wall - .3));
  const p = new V3(P.pos.x + tmpV2.x * ahead, fy, P.pos.z + tmpV2.z * ahead), hy = Math.max(hAt(p.x, p.z), groundUnder(p.x, p.z, .05, fy + .05)); if (Math.abs(hy - fy) < .6) p.y = hy; else p.copy(P.pos); // no floor ahead (a ledge, a crate): right under your feet
  let a = p, b = p;
  if (t === 'trip') { // the wire runs across the way you look, wall to wall (or 3.5 m each side)
    const s = new V3(tmpV2.z, 0, -tmpV2.x), c = new V3(p.x, p.y + .22, p.z), ns = s.clone().negate(), tl = Math.max(0, rayWorld(c, s, 3.5, true).t - .04), tr = Math.max(0, rayWorld(c, ns, 3.5, true).t - .04);
    if (tl + tr < .8) { toast('Тут нема де натягнути розтяжку', 1.3); return; }
    a = new V3(c.x + s.x * tl, p.y, c.z + s.z * tl); b = new V3(c.x - s.x * tr, p.y, c.z - s.z * tr);
  }
  P.gren[t]--; P.throwT = L.time + .9; P.kick = .5; updateAmmoHud(); SFX.clink();
  addTrap(t, a, b, true, mpOn() ? N.id : 0, mpOn() ? N.team : 'q');
  feed(t === 'mine' ? 'Міну встановлено: зведеться за секунду' : 'Розтяжку натягнуто: її можна перестрибнути');
  if (mpOn()) mpSend({ t: 'f', a: v3a(a), b: v3a(b), w: t === 'mine' ? 17 : 18 });
}
function trapTouch(tr, x, y, z) {
  if (tr.type === 'mine') return Math.hypot(x - tr.a.x, z - tr.a.z) < .7 && Math.abs(y - tr.a.y) < .8;
  if (y > tr.a.y + .2 || y < tr.a.y - .8) return false; // feet above the wire: jumped over it
  const ux = tr.b.x - tr.a.x, uz = tr.b.z - tr.a.z, l2 = ux * ux + uz * uz || 1, k = clamp(((x - tr.a.x) * ux + (z - tr.a.z) * uz) / l2, 0, 1);
  if (Math.hypot(tr.a.x + ux * k - x, tr.a.z + uz * k - z) >= .35) return false;
  tr.at = new V3(tr.a.x + ux * k, tr.a.y, tr.a.z + uz * k); return true; // the wire yanks the grenade to where it was caught
}
function trapTick(dt) {
  const T = L.traps; if (!T || !T.length) return;
  const blink = L.time % 1.1 < .14;
  for (let i = T.length - 1; i >= 0; i--) {
    const tr = T[i]; if (tr.led) tr.led.visible = blink && L.time > tr.armT;
    if (!tr.own) continue;
    if (tr.fireT) { if (L.time >= tr.fireT) trapBoom(i); continue; }
    if (L.time < tr.armT) continue;
    let hit = false;
    if (!mpOn()) { for (const b of L.bots) if (!b.dead && trapTouch(tr, b.pos.x, b.pos.y, b.pos.z)) { hit = true; break; } }
    else for (const rp of N.players.values()) if (rp.alive && foe(rp) && trapTouch(tr, rp.pos.x, rp.pos.y, rp.pos.z)) { hit = true; break; }
    if (hit) { tr.fireT = L.time + (tr.type === 'mine' ? .22 : .5); SFX.clink(); } // the click, then the blast
  }
}
function trapBoom(i) {
  const tr = L.traps[i], at = (tr.at || tr.a).clone(); at.y += .15; trapRemove(i);
  detonate('frag', at, true, true); feed(tr.type === 'mine' ? 'Хтось наступив на твою міну' : 'Хтось зачепив твою розтяжку');
  if (mpOn()) mpSend({ t: 'f', a: v3a(tr.a), b: v3a(at), w: 19 });
}
/* ================= GRENADE LAUNCHER & FLAMETHROWER ================= */
function dropSpecial(w) { // spent: the launcher / flamer goes back to its spot, the pistol comes out
  if (P.ammo[0] > 0 || P.reserve[0] > 0 || WEAPONS[0] !== w || !w.special || P.hasPrim === false) return; // also when you have already switched to another gun
  P.hasPrim = false; setTimeout(() => { if (P.alive && P.w === 0 && P.hasPrim === false) setWeapon(1); }, 300); feed(`${w.name}: заряди закінчились`);
}
function fireGL(w) {
  camera.getWorldPosition(shotO); camera.getWorldDirection(shotD);
  const pos = shotO.clone().addScaledVector(shotD, .5); pos.y -= .08; if (rayWorld(shotO, shotD, .6, true).t < .6) pos.copy(shotO);
  const vel = shotD.clone().multiplyScalar(60).add(new V3(0, 1.4, 0)), m = shellMesh(); m.position.copy(pos); levelGroup.add(m);
  L.nades.push({ type: 'frag', impact: true, pos, vel, t: 6, mesh: m }); sendThrow('gl', pos, vel);
  if (!mpOn()) noise(P.pos, 30, 'shot'); addRecoil(w); P.kick = 1.4; P.shake = Math.max(P.shake, .12);
  vmPlay(w.vm, 'Shoot', .3); flash.visible = true; flash.scale.setScalar(.16); setFlashT(.06); gunLight.intensity = 2;
  setTimeout(() => { if (WEAPONS[P.w] === w && P.ammo[P.w] === 0) { if (P.reserve[P.w] > 0) startReload(); } dropSpecial(w); }, 450);
}
const flames = [], FIRE_COL = [new THREE.Color(0xffb050), new THREE.Color(0xff7a1a), new THREE.Color(0xc23a10)];
function flamePart(p, v, s0, s1, T) {
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: DUST_TEX, color: 0xffd080, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
  sp.position.copy(p); sp.material.rotation = Math.random() * 6.28; levelGroup.add(sp); flames.push({ sp, v, t: 0, T, s0, s1 });
}
function flameTick(dt) { for (let i = flames.length - 1; i >= 0; i--) { const f = flames[i]; f.t += dt; const q = Math.min(1, f.t / f.T), m = f.sp.material;
  f.v.y += 2.2 * dt; f.v.multiplyScalar(1 - 1.6 * dt); f.sp.position.addScaledVector(f.v, dt); f.sp.scale.setScalar(f.s0 + (f.s1 - f.s0) * Math.sqrt(q)); m.rotation += dt * 1.5;
  if (q < .45) m.color.copy(FIRE_COL[0]).lerp(FIRE_COL[1], q / .45); else m.color.copy(FIRE_COL[1]).lerp(FIRE_COL[2], (q - .45) / .55); m.opacity = .62 * (1 - q * q);
  if (q >= 1) { levelGroup.remove(f.sp); m.dispose(); flames.splice(i, 1); if (Math.random() < .25) puff(f.sp.position.clone(), new V3(0, .6, 0), 0x2e2b28, .3, 1.1, 1.2, .35, DUST_TEX); } } }
const FLAME_R = 6.5;
function inFlame(a, d, x, y, z) { // cone along d from a: in range, close to the axis, nothing solid between
  const px = x - a.x, py = y - a.y, pz = z - a.z, along = px * d.x + py * d.y + pz * d.z; if (along < .2 || along > FLAME_R) return false;
  const side = Math.hypot(px - d.x * along, py - d.y * along, pz - d.z * along); if (side > .45 + along * .17) return false;
  return hasLOS(a, tmpV.set(x, y, z));
}
function flameJet(a, b, rp) { // someone else's jet: the fire, and it may catch you
  const d = b.clone().sub(a).normalize(); for (let k = 0; k < 6; k++) flamePart(a.clone().addScaledVector(d, rnd(.2, 1.2)), d.clone().multiplyScalar(rnd(7, 10)).add(new V3(rnd(-.6, .6), rnd(-.3, .5), rnd(-.6, .6))), .25, rnd(1, 1.6), rnd(.45, .7));
  const dP = Math.hypot(P.pos.x - a.x, P.pos.z - a.z); sfxNoise(clamp(.35 - dP / 50, .03, .35), 700, .2);
  if (rp && foe(rp) && P.alive && inFlame(a, d, P.pos.x, P.pos.y + 1.1, P.pos.z)) ignite(null, rp);
  if (mpOn()) for (const o of N.players.values()) if (o !== rp && o.alive && inFlame(a, d, o.pos.x, o.pos.y + 1, o.pos.z)) o.burnT = L.time + 10;
}
function ignite(target, src) { // 10 s of fire: you keep running, crouch to roll it out
  if (!target) { if (!(P.burnT > L.time)) { toast(`Ти гориш! Присядь (${keyLabel(KB.crouch)}), щоб збити полум'я`, 2.2); P.burnRoll = 0; } P.burnT = L.time + 10; P.burnSrc = src; return; }
  if (!(target.burnT > L.time)) { target.burnTick = L.time + .5; target.burnOut = Math.random() < .45 ? L.time + rnd(3, 7) : 0; }
  target.burnT = L.time + 10;
}
function fireFlame(w) {
  camera.getWorldPosition(shotO); camera.getWorldDirection(shotD);
  const mz = w.vm.userData.muzzle.getWorldPosition(new V3());
  for (let k = 0; k < 3; k++) flamePart(mz.clone().addScaledVector(shotD, rnd(0, .3)), shotD.clone().multiplyScalar(rnd(8, 11)).add(new V3(rnd(-.5, .5), rnd(-.25, .45), rnd(-.5, .5))), .12, rnd(.9, 1.5), rnd(.45, .7));
  gunLight.intensity = 1.6 + Math.random(); addRecoil(w); if (!mpOn()) noise(P.pos, 22, 'shot');
  if (L.time > (P.flameHitT || 0)) { P.flameHitT = L.time + .2; let hit = false;
    for (const b of L.bots) { if (b.dead || !inFlame(shotO, shotD, b.pos.x, b.pos.y + 1 * b.s, b.pos.z)) continue; hit = true; ignite(b); damageBot(b, w.dmg, false); }
    if (mpOn()) for (const rp of N.players.values()) { if (!rp.alive || !foe(rp) || !inFlame(shotO, shotD, rp.pos.x, rp.pos.y + 1, rp.pos.z)) continue; hit = true; rp.burnT = L.time + 10; rp.burnBy = N.id; rp.burnTick = L.time + 1; hitMarker(false); mpSend({ t: 'h', to: rp.id, dmg: w.dmg, head: false, w: wCode() }); }
    if (hit) L.hits++;
  }
  if (mpOn() && L.time > (P.flameNetT || 0)) { P.flameNetT = L.time + .12; const e = shotO.clone().addScaledVector(shotD, FLAME_R); mpSend({ t: 'f', a: [shotO.x, shotO.y + 50, shotO.z].map((v) => +v.toFixed(2)), b: [e.x, e.y, e.z].map((v) => +v.toFixed(2)), w: 16 }); }
  if (P.ammo[P.w] === 0) setTimeout(() => { if (WEAPONS[P.w] === w && P.ammo[P.w] === 0) { if (P.reserve[P.w] > 0) startReload(); } dropSpecial(w); }, 200);
}
let burnOv = null;
function bodyFire(x, y, z) { if (Math.random() < .6) flamePart(new V3(x + rnd(-.25, .25), y + rnd(.2, 1.5), z + rnd(-.25, .25)), new V3(rnd(-.3, .3), rnd(.8, 1.6), rnd(-.3, .3)), .2, rnd(.5, .8), rnd(.35, .55)); }
function burnTick(dt) {
  if (!burnOv) { burnOv = document.createElement('div'); burnOv.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:4;opacity:0;transition:opacity .3s;background:radial-gradient(ellipse at center,rgba(255,120,20,0) 45%,rgba(255,110,20,.35) 75%,rgba(200,40,0,.6) 100%)'; document.body.appendChild(burnOv); }
  const on = P.alive && P.burnT > L.time;
  if (on) {
    P.burnRoll = P.crouch ? (P.burnRoll || 0) + dt : Math.max(0, (P.burnRoll || 0) - dt * .5);
    if (P.burnRoll > .9) { P.burnT = 0; feed('Полум\'я збито'); }
    else { if (L.time > (P.burnTickT || 0)) { P.burnTickT = L.time + .5; if (!mpOn()) hurtPlayer(3, P.burnSrc && P.burnSrc.pos ? P.burnSrc : { pos: P.pos }); sfxNoise(.12, 600, .25); }
      if (Math.random() < .5) flamePart(eyeP.set(P.pos.x + rnd(-.3, .3), P.pos.y + rnd(.3, 1.1), P.pos.z + rnd(-.3, .3)).clone().addScaledVector(camera.getWorldDirection(tmpV2), .35), new V3(0, 1.2, 0), .15, .5, .35); }
  }
  burnOv.style.opacity = on && P.burnT > L.time ? String(.65 + Math.sin(L.time * 14) * .2) : '0';
  for (const b of L.bots) { if (!(b.burnT > L.time)) continue; if (b.dead) { b.burnT = 0; continue; }
    bodyFire(b.pos.x, b.pos.y, b.pos.z);
    if (b.burnOut && L.time > b.burnOut) { b.burnT = 0; b.crouch = true; setTimeout(() => { b.crouch = false; }, 900); continue; }
    if (L.time > b.burnTick) { b.burnTick = L.time + .5; damageBot(b, 3, false); } }
  if (mpOn()) for (const rp of N.players.values()) { if (!(rp.burnT > L.time)) continue; if (!rp.alive) { rp.burnT = 0; continue; }
    if (rp.crouch) { rp.burnRoll = (rp.burnRoll || 0) + dt; if (rp.burnRoll > .9) { rp.burnT = 0; rp.burnRoll = 0; continue; } } else rp.burnRoll = 0;
    bodyFire(rp.pos.x, rp.pos.y, rp.pos.z);
    if (rp.burnBy === N.id && L.time > (rp.burnTick || 0)) { rp.burnTick = L.time + 1; mpSend({ t: 'h', to: rp.id, dmg: 6, head: false, w: GUN_CODES.indexOf('flamer') }); } }
}
const SCORCH_TEX = canvasTex(128, 128, (g) => { const R = seededRnd(57); // blast scorch: soot core, ragged rays of burnt grit
  let gr = g.createRadialGradient(64, 64, 0, 64, 64, 62); gr.addColorStop(0, 'rgba(8,7,6,.85)'); gr.addColorStop(.35, 'rgba(20,18,16,.6)'); gr.addColorStop(.75, 'rgba(30,27,24,.18)'); gr.addColorStop(1, 'rgba(30,27,24,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(10,9,8,.45)'; for (let i = 0; i < 40; i++) { const a = R() * 6.28, r0 = 8 + R() * 14, r1 = r0 + 16 + R() * 34; g.lineWidth = .6 + R() * 2.2; g.beginPath(); g.moveTo(64 + Math.cos(a) * r0, 64 + Math.sin(a) * r0); g.lineTo(64 + Math.cos(a) * r1, 64 + Math.sin(a) * r1); g.stroke(); }
  g.fillStyle = 'rgba(12,10,9,.5)'; for (let i = 0; i < 90; i++) { const a = R() * 6.28, r = 14 + R() * 46; g.beginPath(); g.arc(64 + Math.cos(a) * r, 64 + Math.sin(a) * r, .5 + R() * 1.6, 0, 6.28); g.fill(); } });
const ringMat = new THREE.MeshBasicMaterial({ color: 0xd8d2c4, transparent: true, depthWrite: false, side: THREE.DoubleSide }), ringGeo = new THREE.RingGeometry(.82, 1, 48);
const blasts = [];
/* layered blast: white-hot core, rolling fireball, a ground shock ring, dust skirt, a dark smoke column that rises and spreads, grit, chips, embers and a scorch mark */
function blastFx(c, k) {
  boomSprite(c, 2.4 * k, 0xfff6e0, .09); // core flash
  for (let i = 0; i < 7; i++) { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: DUST_TEX, color: i < 3 ? 0xd9802e : 0xb8461a, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
    const v = new V3(rnd(-1, 1), rnd(.2, 1.1), rnd(-1, 1)).normalize().multiplyScalar(rnd(2.5, 5) * k); sp.position.copy(c); sp.material.rotation = Math.random() * 6.28; levelGroup.add(sp);
    blasts.push({ sp, v, t: 0, T: rnd(.28, .45), s0: .5 * k, s1: rnd(1.6, 2.6) * k, a: .75, fire: 1 }); }
  const ring = new THREE.Mesh(ringGeo, ringMat.clone()); ring.rotation.x = -Math.PI / 2; ring.position.set(c.x, hAt(c.x, c.z) + .04, c.z); levelGroup.add(ring); blasts.push({ sp: ring, t: 0, T: .35, s0: .3, s1: 4.2 * k, a: .22, ring: 1 });
  for (let i = 0; i < 10; i++) { const a = i / 10 * 6.28 + rnd(-.2, .2); puff(new V3(c.x + Math.cos(a) * .3, .15, c.z + Math.sin(a) * .3), new V3(Math.cos(a) * rnd(3, 5) * k, rnd(.1, .5), Math.sin(a) * rnd(3, 5) * k), 0x5e5a53, .3 * k, 1.6 * k, rnd(1.4, 2.2), .8, DUST_TEX); } // dust skirt along the floor
  for (let i = 0; i < 9; i++) { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: DUST_TEX, color: 0x34312d, transparent: true, depthWrite: false, opacity: 0 }));
    sp.position.set(c.x + rnd(-.3, .3), c.y + rnd(0, .4), c.z + rnd(-.3, .3)); sp.material.rotation = Math.random() * 6.28; levelGroup.add(sp);
    blasts.push({ sp, v: new V3(rnd(-.5, .5), rnd(1.2, 2.6) * k, rnd(-.5, .5)), t: -rnd(.05, .25), T: rnd(3.5, 5.5), s0: .8 * k, s1: rnd(2.8, 4.2) * k, a: rnd(.9, 1), smoke: 1 }); }
  gritBurst(c, UPV, 70, 0x3a3631, 2.2 * k); for (let i = 0; i < 5; i++) gritBurst(c, new V3(rnd(-1, 1), rnd(.1, .6), rnd(-1, 1)).normalize(), 18, 0x4a4640, 2 * k);
  debris(c, UPV, 14, null, chipMat, 2.2 * k); emberBurst(c, UPV, 26); emberBurst(c, new V3(1, .3, 0), 8); emberBurst(c, new V3(-1, .3, 0), 8);
  if (Math.abs(c.y - hAt(c.x, c.z)) < .6) decalX(new V3(c.x, hAt(c.x, c.z) + .012, c.z), UPV, SCORCH_TEX, 13 * k);
}
function blastTick(dt) { for (let i = blasts.length - 1; i >= 0; i--) { const b = blasts[i]; b.t += dt; if (b.t < 0) continue; const q = Math.min(1, b.t / b.T), m = b.sp.material;
  if (b.ring) { b.sp.scale.setScalar(b.s0 + (b.s1 - b.s0) * (1 - Math.pow(1 - q, 3))); m.opacity = b.a * (1 - q); }
  else { b.sp.position.addScaledVector(b.v, dt); b.v.multiplyScalar(1 - (b.smoke ? .6 : 6) * dt); if (b.smoke) { b.v.y = Math.max(b.v.y, .25); m.rotation += .15 * dt; }
    b.sp.scale.setScalar(b.s0 + (b.s1 - b.s0) * Math.sqrt(q));
    if (b.fire) { m.opacity = b.a * (1 - q * q); m.color.setRGB(.85 - q * .3, .5 - q * .35, .18 - q * .15); } else m.opacity = b.a * Math.min(1, b.t * 4) * (1 - q); }
  if (q >= 1) { levelGroup.remove(b.sp); m.dispose(); blasts.splice(i, 1); } } }
function boomSprite(pos, size, color, life) {
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: FLASH_TEX, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  sp.position.copy(pos); sp.scale.setScalar(size); levelGroup.add(sp); L.booms.push({ sp, t: life, T: life, S: size });
}
const nadeAim = new V3(), blastPush = (pos, d, R) => { const k = clamp(1 - d / R, 0, 1); return { pos, push: 1 + 4.5 * k, up: .8 + 3.2 * k }; };
function detonate(type, pos, mine, trap) {
  const d = pos.distanceTo(eyeP.set(P.pos.x, P.pos.y + P.eye, P.pos.z)), src = { pos };
  if (type === 'frag') L.boom = { pos: pos.clone(), t: L.time }; nadeAim.copy(pos).setY(Math.max(pos.y, .25));
  if (type === 'frag') {
    SFX.frag(d); blastFx(nadeAim, 1); if (!mpOn()) noise(pos, 45, 'boom'); boomLight.position.copy(nadeAim).setY(nadeAim.y + .4); boomLight.intensity = 11;
    P.shake = Math.max(P.shake, clamp(.7 - d / 25, 0, .7));
    if (!mine) return;
    const R = trap ? 5.5 : 6.5, K = trap ? 1.35 : 1; // a mine or a tripwire: smaller radius, deadlier close up
    for (const b of L.bots) { if (b.dead) continue; const bd = b.pos.distanceTo(pos); if (bd < R && hasLOS(nadeAim, tmpV.set(b.pos.x, 1 + b.pos.y, b.pos.z))) damageBot(b, 160 * K * Math.pow(1 - bd / R, 1.1), false, blastPush(pos, bd, R)); }
    if (mpOn()) for (const rp of N.players.values()) { if (!rp.alive || !foe(rp)) continue; const bd = rp.pos.distanceTo(pos); if (bd < R && hasLOS(nadeAim, tmpV.set(rp.pos.x, rp.pos.y + 1, rp.pos.z))) { hitMarker(false); mpSend({ t: 'h', to: rp.id, dmg: Math.min(110, Math.round(150 * K * Math.pow(1 - bd / R, 1.1))), head: false, w: trap ? 20 : 13 }); } }
    else { const pd = P.pos.distanceTo(pos); if (pd < R && hasLOS(nadeAim, eyeP)) hurtPlayer(110 * Math.pow(1 - pd / R, 1.3), src); }
  } else if (type === 'flash') {
    nadeAim.y = Math.max(pos.y, .1) + .5; // the flash is seen over low cover such as desks
    SFX.bang(d); boomSprite(nadeAim, 6, 0xffffff, .25); boomLight.position.copy(nadeAim); boomLight.intensity = 14;
    if (P.alive && hasLOS(nadeAim, eyeP)) {
      camera.getWorldDirection(tmpV2); const look = tmpV2.dot(tmpV.subVectors(nadeAim, eyeP).normalize());
      const k = clamp(1 - d / 24, 0, 1) * (look > .35 ? 1 : look > -.2 ? .55 : .22);
      if (k > .04) { P.blind = Math.max(P.blind || 0, .5 + k * 3.4); SFX.ring(k); }
    }
    for (const b of L.bots) { if (b.dead) continue; const bd = b.pos.distanceTo(pos); if (bd < 16 && hasLOS(nadeAim, tmpV.set(b.pos.x, 1.45 * b.s + b.pos.y, b.pos.z))) { b.blindT = 1.2 + 3.2 * (1 - bd / 16); b.sees = false; } }
  } else {
    SFX.smoke();
    const s = { pos: pos.clone().setY(hAt(pos.x, pos.z)), t: 0, R: 0, parts: [] };
    for (let k = 0; k < 24; k++) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()), sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: SMOKE_TEX, color: 0xc9ced6, transparent: true, depthWrite: false, opacity: .8 }));
      levelGroup.add(sp); s.parts.push({ sp, x: Math.cos(a) * r, z: Math.sin(a) * r, y: Math.random(), s: Math.random() * 1.2, ph: Math.random() * 6, r: rnd(-.2, .2) });
    }
    L.smokes.push(s);
  }
}
export { blastPush, dropGhost, nadeDown, nadeUp, netThrow, trapShare, NADES, NADE_KEY, NADE_MODEL, NADE_ORDER, addTrap, blastFx, blastTick, boomLight, boomSprite, detonate, extMesh, fireFlame, fireGL, flameJet, flames, mineMesh, nadeModel, selectNade, sprayExt, throwNade, trapClear, trapRemove, tripMesh, updateNades };
