import '../physics/ragdoll.js'; // keeps evaluation order
import { V3, clamp, tmpV2 } from '../core/math.js';
import { MODELS } from '../engine/assets.js';
import { deathPose, deathReset, ragEnd, ragTick } from '../physics/ragdoll.js';
import { gunModel } from '../weapons/viewmodel.js';
import { GUNS, GUN_CODES } from '../weapons/catalog.js';


/* ================= CHARACTERS ================= */
let FIGHTER_SCALE = 1;
const HB_HUMAN = { R: .3, top: 1.42, hc: 1.64, hr: .17 };
// team looks: Null Crew = desert tan + AK, QA = navy + M4 (same CC-BY soldier model, tinted in code)
const FIGHTER_TINT = { n: { 'Material.003': 0x9c8a5c, 'Material.002': 0x5f5233 }, q: { 'Material.003': 0x3a4a78, 'Material.002': 0x222c4a }, b: { 'Material.003': 0x2a2b30, 'Material.002': 0x4a1416 } };
const HUMAN_MATS = {};
function humanMats(team) {
  if (HUMAN_MATS[team]) return HUMAN_MATS[team];
  const map = {}, tint = FIGHTER_TINT[team];
  MODELS.fighter.scene.traverse((o) => { if (o.isMesh) { const m = o.material; if (map[m.name]) return; const c = m.clone(); c.skinning = true; c.metalness = 0; c.roughness = .85;
    if (tint[m.name] != null) c.color.setHex(tint[m.name]).convertSRGBToLinear();
    if (m.name.includes('lambert')) { c.map = null; c.color.setHex(0x1c1d22).convertSRGBToLinear(); } // gloves
    map[m.name] = c; } });
  return (HUMAN_MATS[team] = map);
}
const PROC_BONES = ['spine', 'chest', 'neck', 'uplegL', 'uplegR', 'legL', 'legR', 'footL', 'footR'];
const pQ = new THREE.Quaternion(), pE = new THREE.Euler(), pX = new THREE.Quaternion(), AX_X = new V3(1, 0, 0);
function makeHuman(team, size) {
  const src = MODELS.fighter, o = THREE.SkeletonUtils.clone(src.scene), mats = humanMats(team);
  o.scale.setScalar(FIGHTER_SCALE * (size || 1));
  o.traverse((m) => { if (m.isMesh) { m.material = mats[m.material.name] || m.material; m.castShadow = false; m.receiveShadow = false; m.frustumCulled = false; } });
  // the file has one static clip ("Standing", rifle at low ready): apply it once and animate the rest procedurally
  const mx = new THREE.AnimationMixer(o); mx.clipAction(src.animations[0]).play(); mx.update(.01); mx.stopAllAction();
  const B = (n) => o.getObjectByName(n), bones = {}, base = {};
  PROC_BONES.forEach((n) => { bones[n] = B(n); base[n] = bones[n].quaternion.clone(); });
  const rn = B('RootNode'), hand = B('handR'), m4 = B('M4'), bi = m4.skeleton.boneInverses[m4.skeleton.bones.indexOf(hand)];
  let gun = m4;
  if (team !== 'q') { // swap the model's own M4 for the AK47 (same grip, matched to the M4 mesh space)
    m4.visible = false; B('M4_Amo').visible = false;
    gun = new THREE.Group(); gun.matrixAutoUpdate = false; gun.matrix.copy(bi).multiply(AK_ALIGN); gun.add(MODELS.ak47.scene.clone()); hand.add(gun);
  }
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, -.56, -.03).applyMatrix4(bi); hand.add(muzzle);
  const r = { o, mixer: null, actions: {}, cur: 'Idle', scale: size || 1, gun, muzzle, crouchK: 0, crouchOn: false, hb: HB_HUMAN, human: true, proc: true, team, bones, base, rn, rn0: rn.quaternion.clone(), rny: rn.position.y, t: Math.random() * 9, animT: 0, run: 0, aim: 0, hitK: 0 };
  r.mixer = { update: (dt) => humanTick(r, dt) };
  humanTick(r, 0);
  return r;
}
function humanTick(r, dt) {
  r.t += dt; r.animT += dt;
  const a = r.cur, dead = a === 'Death', k = Math.min(1, dt * 9);
  r.run += ((a === 'Running' ? 1 : a === 'Walking' ? .55 : 0) - r.run) * k;
  r.aim += ((a === 'Shoot' ? 1 : 0) - r.aim) * k;
  r.hitK = Math.max(0, r.hitK - dt * 4);
  const w = dead ? 0 : r.run, ph = r.t * (a === 'Running' ? 10.5 : 7), sn = Math.sin(ph), cs = Math.cos(ph), am = r.aim, kick = a === 'Shoot' ? Math.max(0, Math.sin(r.animT * 26)) * .05 : 0;
  const set = (n, x, y, z) => { r.bones[n].quaternion.copy(r.base[n]).multiply(pQ.setFromEuler(pE.set(x, y, z))); };
  r.crouchK += ((r.crouchOn || dead ? 1 : 0) - r.crouchK) * Math.min(1, dt * (dead ? 12 : 7)); const ck = r.crouchK;
  set('uplegL', sn * .55 * w + 1.05 * ck, 0, 0); set('uplegR', -sn * .55 * w + .55 * ck, 0, 0);
  set('legL', -(.08 + .75 * Math.max(0, cs)) * w - 1.9 * ck, 0, 0); set('legR', -(.08 + .75 * Math.max(0, -cs)) * w - 1.55 * ck, 0, 0);
  set('footL', (.3 * Math.max(0, cs) - .1 * sn) * w, 0, 0); set('footR', (.3 * Math.max(0, -cs) + .1 * sn) * w, 0, 0);
  const br = Math.sin(r.t * 1.9) * .015;
  const low = dead ? 0 : 1 - am; // the clip pose already aims straight ahead: patrol = rifle lowered
  set('spine', .1 * w + .08 * low + .12 * r.hitK, 0, 0);
  set('chest', br + .22 * low - kick + .2 * r.hitK, .15 * r.hitK, 0);
  set('neck', 0, 0, 0);
  // whole body: bladed stance when aiming, step bob, fall backwards on death
  if (dead) deathPose(r); else deathReset(r);
  r.rn.quaternion.copy(r.rn0);
  r.rn.position.y = r.rny + (Math.abs(sn) * .035 * w - ck * (dead ? .3 : .52)) / FIGHTER_SCALE;
}

function syncGun() {}
const AK_ALIGN = new THREE.Matrix4();
let rbN = 0;
function makeUnit(kind) {
  if (kind === 'merc' || kind === 'mpn') return makeRB(MODELS.rb_ncop ? 'rb_ncop' : rbN++ % 2 ? 'rb_mil04' : 'rb_mil01', 'n');
  if (kind === 'swat') return makeRB(MODELS.rb_swat ? 'rb_swat' : 'rb_pol01', 'q');
  if (kind === 'boss') { const r = makeRB('rb_mil04', 'n'); r.o.scale.setScalar(1.12); r.scale = 1.12; return r; }
  if (kind === 'hostage') return makeRB('rb_bizf01', 'c');
  return makeRB('rb_biz01', 'n');
}
// Quaternius CC0 characters with their own clips: "suit" = Null Crew operator in a suit, "woman" = Mia (intern)
const QUAT = {
  suit: { h: 1.8, gun: true, map: { Idle: 'Idle_Gun', Walking: 'WalkGun', Running: 'Run_Shoot', Shoot: 'Idle_Gun_Shoot', Hit: 'HitRecieve', Death: 'Death', Wave: 'Wave' },
    looks: [{ Suit: 0x2b2f3a, Tie: 0x7a1820, Hair: 0x1d1612 }, { Suit: 0x15171c, Tie: 0x15171c, Hair: 0x3a2a1c }, { Suit: 0x3b3f46, Tie: 0x1f2544, Hair: 0x0f0d0c }, { Suit: 0x23283a, Tie: 0x5a1818, Hair: 0x6b4a2a }] },
  woman: { h: 1.68, gun: false, map: { Idle: 'Female_Idle', Walking: 'Female_Walk', Running: 'Female_Run', Shoot: 'Female_Idle', Hit: 'Female_Idle', Death: 'Female_Death', Wave: 'Female_Clapping', Sitting: 'Female_Sitting', Standing: 'Female_Standing' },
    looks: [{ Shirt: 0x5a58e2, Pants: 0x1f2544 }] },
};
// ===== Microsoft Rocketbox (MIT) realistic people: own idle/walk/run/crouch clips, rifle held with two-bone IK =====
const RB = { faceY: 0, gunR: [-.15, 1.4, .3], gunLow: .55, gripR: .40, gripL: .70, glockFlip: 1 };
// third person weapons, in unit space (unit faces +Z, its right hand side is -X): rifle at the shoulder, pistol at arm's length, knife low in the right hand
const RB_WEP = [{ pos: [-.15, 1.4, .3] }, { pos: [-.04, 1.4, .46] }, { pos: [-.24, 1.08, .34], rx: -.35 }];
function knifeMesh() { if (MODELS.sf_knife) { const g = new THREE.Group(), m = MODELS.sf_knife.scene.clone(); m.rotation.y = Math.PI / 2; m.position.z = .075; m.scale.setScalar(1.12); m.traverse((o) => { if (o.isMesh) o.castShadow = true; }); g.add(m); return g; } return knifeMeshBox(); }
function knifeMeshBox() { // tactical knife, blade along +Z from the guard (origin = middle of the handle)
  const g = new THREE.Group(), steel = new THREE.MeshStandardMaterial({ color: 0xb4bbc6, roughness: .3, metalness: .45, emissive: 0x1c2027 }), dark = new THREE.MeshStandardMaterial({ color: 0x1b1d22, roughness: .7 });
  const sh = new THREE.Shape(); sh.moveTo(0, -.016); sh.lineTo(.19, -.017); sh.quadraticCurveTo(.25, -.015, .27, .006); sh.lineTo(.2, .016); sh.lineTo(0, .016); sh.lineTo(0, -.016); // long hunting blade: clip point and belly
  const blade = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: .004, bevelEnabled: true, bevelThickness: .0015, bevelSize: .0015, bevelSegments: 1 }), steel);
  blade.rotation.y = -Math.PI / 2; blade.position.set(-.002, 0, .06); g.add(blade);
  const fuller = new THREE.Mesh(new THREE.BoxGeometry(.0075, .005, .14), new THREE.MeshStandardMaterial({ color: 0x8a919c, roughness: .4, metalness: .5 })); fuller.position.set(-.0005, .004, .145); g.add(fuller);
  const guard = new THREE.Mesh(new THREE.BoxGeometry(.012, .05, .009), steel); guard.position.set(0, .004, .055); g.add(guard);
  const loop = new THREE.Mesh(new THREE.TorusGeometry(.011, .0026, 6, 14, Math.PI * 1.25), steel); loop.rotation.set(0, Math.PI / 2, Math.PI * .9); loop.position.set(0, -.026, .046); g.add(loop); // finger loop under the guard
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(.0145, .0165, .11, 12), dark); handle.rotation.x = Math.PI / 2; handle.scale.set(1, 1, .8); g.add(handle);
  for (const z of [-.03, -.005, .02]) { const r = new THREE.Mesh(new THREE.TorusGeometry(.0158, .0022, 5, 12), dark); r.position.z = z; g.add(r); } // grip rings
  const pom = new THREE.Mesh(new THREE.CylinderGeometry(.012, .017, .014, 10), steel); pom.rotation.x = Math.PI / 2; pom.position.z = -.062; g.add(pom);
  return g;
}
function fitAlongZ(src, len, flip) { // wrap a weapon model so that its longest axis runs along +Z, centred, given length
  const bb = new THREE.Box3().setFromObject(src.scene), sz = bb.getSize(new V3()), m = src.scene.clone(), inner = new THREE.Group(), outer = new THREE.Group();
  m.position.set(-(bb.min.x + bb.max.x) / 2, -(bb.min.y + bb.max.y) / 2, -(bb.min.z + bb.max.z) / 2); inner.add(m);
  const ax = sz.x >= sz.z ? 'x' : 'z'; inner.scale.setScalar(len / Math.max(sz.x, sz.z));
  inner.rotation.y = (ax === 'x' ? -Math.PI / 2 : 0) + (flip < 0 ? Math.PI : 0); outer.add(inner); return outer;
}
const ikA = new V3(), ikB = new V3(), ikC = new V3(), ikE = new V3(), ikN = new V3(), ikP = new V3(), ikD0 = new V3(), ikD1 = new V3(), ikQ = new THREE.Quaternion(), ikQ2 = new THREE.Quaternion();
function rotBoneTo(bone, from, to) { // rotate bone in world space so that the direction from->child turns into "to"
  ikQ.setFromUnitVectors(from, to); bone.getWorldQuaternion(ikQ2); ikQ2.premultiply(ikQ);
  bone.parent.getWorldQuaternion(ikQ).invert(); bone.quaternion.copy(ikQ.multiply(ikQ2)); bone.updateMatrixWorld(true);
}
function ik2(up, lo, hand, target, pole) {
  up.getWorldPosition(ikA); lo.getWorldPosition(ikB); hand.getWorldPosition(ikC);
  const a = ikA.distanceTo(ikB), b = ikB.distanceTo(ikC); ikN.subVectors(target, ikA); const d = Math.min(ikN.length(), (a + b) * .999); ikN.normalize();
  const ca = clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1), along = a * ca, hh = a * Math.sqrt(1 - ca * ca);
  ikP.subVectors(pole, ikA); ikP.addScaledVector(ikN, -ikP.dot(ikN)).normalize();
  ikE.copy(ikA).addScaledVector(ikN, along).addScaledVector(ikP, hh);
  rotBoneTo(up, ikD0.subVectors(ikB, ikA).normalize(), ikD1.subVectors(ikE, ikA).normalize());
  lo.getWorldPosition(ikB); hand.getWorldPosition(ikC);
  rotBoneTo(lo, ikD0.subVectors(ikC, ikB).normalize(), ikD1.subVectors(target, ikB).normalize());
}
function makeRB(key, team) {
  const src = MODELS[key], body = THREE.SkeletonUtils.clone(src.scene), o = new THREE.Group(); o.add(body);
  o.traverse((m) => { if (m.isMesh) { m.castShadow = false; m.receiveShadow = false; m.frustumCulled = false; const ms = Array.isArray(m.material) ? m.material : [m.material]; ms.forEach((x) => { x.roughness = Math.max(.6, x.roughness); x.metalness = 0; }); if (ms.some((x) => /opacity/i.test(x.name) && !x.map)) m.visible = false; } }); // lash/hair cards need an alpha map we don't ship
  body.rotation.y = RB.faceY; o.rotation.order = 'YXZ';
  if (!src.userData.rbInPlace) { // clips carry root motion: keep the height, the game moves the unit itself
    src.userData.rbInPlace = true;
    src.animations.forEach((c) => c.tracks.forEach((t) => { // remove the linear drift (travel), keep the bob
      if (t.name !== 'Bip01.position' && t.name !== 'Bip01_Pelvis.position') return;
      const v = t.values, n = v.length / 3; if (n < 2) return;
      for (let k = 0; k < 3; k++) { const d = v[(n - 1) * 3 + k] - v[k]; for (let i = 0; i < n; i++) v[i * 3 + k] -= d * i / (n - 1); }
    }));
  }
  const mixer = new THREE.AnimationMixer(body), actions = {};
  src.animations.forEach((clip) => { actions[clip.name] = mixer.clipAction(clip); });
  const B = (n) => body.getObjectByName(n), bones = { ua: B('Bip01_R_UpperArm'), fa: B('Bip01_R_Forearm'), ha: B('Bip01_R_Hand'), ual: B('Bip01_L_UpperArm'), fal: B('Bip01_L_Forearm'), hal: B('Bip01_L_Hand'), sp: B('Bip01_Spine2') || B('Bip01_Spine1'), head: B('Bip01_Head'), thL: B('Bip01_L_Thigh'), thR: B('Bip01_R_Thigh'), caL: B('Bip01_L_Calf'), caR: B('Bip01_R_Calf') };
  const armed = team !== 'c', weps = [];
  const gun = null, muzzle = null, gR = null, gL = null;
  const r = { o, mx: mixer, mixer: null, actions, cur: null, scale: 1, gun, muzzle, weps, wi: -1, armed, aimPitch: 0, hb: HB_HUMAN, human: true, rb: true, proc: true, team: team === 'q' ? 'q' : 'n', bones, gR, gL, t: Math.random() * 9, animT: 0, aim: 0, run: 0, hitK: 0, crouchK: 0, crouchOn: false, clip: null };
  const play = (n) => { if (r.clip === n || !actions[n]) return; const a = actions[n]; if (r.clip && actions[r.clip]) actions[r.clip].fadeOut(.2); a.reset().fadeIn(.2).play(); r.clip = n; };
  r.mixer = { update: (dt) => rbTick(r, dt, play, actions) };
  if (armed) setUnitWeapon(r, 0);
  play('Idle'); mixer.update(0);
  if (src.userData.rbOff === undefined) { o.updateMatrixWorld(true); const f = new V3(); B('Bip01_R_Foot').getWorldPosition(f); src.userData.rbOff = -f.y + .09; }
  body.position.y = src.userData.rbOff;
  return r;
}
function unitWeapon(code) { // third person weapon in unit space: barrel along +Z, hand targets gR / gL, muzzle
  const key = GUN_CODES[code] || 'ak', g = new THREE.Group(), e = { g, gR: new THREE.Object3D(), gL: null, muzzle: new THREE.Object3D(), cls: 'p' };
  if (key === 'knife') { g.add(knifeMesh()); e.gR.position.set(0, 0, -.02); e.muzzle.position.set(0, 0, .25); e.cls = 'k'; e.gL = new THREE.Object3D(); e.gL.position.set(.3, .1, -.12); g.add(e.gL); } // free hand up in front of the chest as a guard
  else {
    const c = GUNS[key], len = c.len, m = gunModel(c, len); m.rotation.y = -Math.PI / 2; m.position.set(0, m.userData.h * .45, -len / 2); g.add(m);
    const zAt = (t) => (t - .5) * len; e.cls = c.cls;
    e.gR.position.set(0, -.07, zAt(c.grip));
    if (c.cls === 'p') { e.gL = new THREE.Object3D(); e.gL.position.set(0, -.04, zAt(Math.min(.9, c.grip + (len > .8 ? .34 : .4)))); g.add(e.gL); }
    else { e.gL = new THREE.Object3D(); e.gL.position.set(.035, -.07, zAt(c.grip) + .01); g.add(e.gL); }
    e.muzzle.position.set(0, .02, len / 2); e.h = m.userData.h; e.len = len;
    e.gR.position.y = -m.userData.h * .3; if (c.cls === 'p') e.gL.position.y = m.userData.h * .45 - .075; // fist on the pistol grip, support hand under the handguard
  }
  g.add(e.gR); g.add(e.muzzle); return e;
}
function setUnitWeapon(r, code) {
  if (!r.armed || r.wi === code) return;
  if (!r.weps[code]) { const e = unitWeapon(code); e.g.visible = false; r.o.add(e.g); r.weps[code] = e; }
  r.weps.forEach((e, k) => { if (e) e.g.visible = k === code; }); const e = r.weps[code];
  r.wi = code; r.gun = e.g; r.gR = e.gR; r.gL = e.gL; r.muzzle = e.muzzle; r.wcls = e.cls; r.gh = e.h || 0; r.glen = e.len || 0;
}
const CROUCH_AX = new V3(0, 0, 1), crQ = new THREE.Quaternion();
function crouchStep(r, dt, moving) { // crouched and moving: the Crouch clip is a still pose, so step the legs by hand (duck walk) instead of gliding
  const b = r.bones, on = r.crouchK > .5 && moving; r.cw = (r.cw || 0) + ((on ? 1 : 0) - (r.cw || 0)) * Math.min(1, dt * 8); if (r.cw < .01 || !b.thL || !b.caL) return;
  r.cph = (r.cph || 0) + dt * 7.5; const s = Math.sin(r.cph), w = r.cw;
  const leg = (th, ca, ph) => { th.quaternion.multiply(crQ.setFromAxisAngle(CROUCH_AX, ph * .42 * w)); ca.quaternion.multiply(crQ.setFromAxisAngle(CROUCH_AX, -Math.max(0, -ph) * .5 * w)); };
  leg(b.thL, b.caL, s); leg(b.thR, b.caR, -s);
  if (b.sp) b.sp.quaternion.multiply(crQ.setFromAxisAngle(tmpV2.set(1, 0, 0), Math.sin(r.cph * 2) * .03 * w)); // small sway of the torso each step
}
const rbPole = new V3(), rbT = new V3(), rbSh = new V3(), rbHd = new V3(), rbRear = new V3(), rbOff = new V3(), rbEu = new THREE.Euler();
function rbTick(r, dt, play, actions) {
  r.t += dt; r.animT += dt; const a = r.cur, dead = a === 'Death', k = Math.min(1, dt * 8);
  r.aim += ((a === 'Shoot' || a === 'Walking' || a === 'Idle' ? 1 : 0) - r.aim) * k; r.run += ((a === 'Running' ? 1 : 0) - r.run) * k; // armed people keep the weapon up; only running lowers it r.hitK = Math.max(0, r.hitK - dt * 4);
  r.crouchK += ((r.crouchOn && !dead ? 1 : 0) - r.crouchK) * Math.min(1, dt * 7);
  if (dead && !r.ragFail) { if (r.die) r.o.rotation.set(0, r.die.yaw != null ? r.die.yaw : r.o.rotation.y, 0); if (ragTick(r, dt)) return; }
  else if (!dead && (r.rag || r.ragFail)) ragEnd(r);
  play(dead ? (actions.Crouch ? 'Crouch' : r.clip || 'Idle') : r.crouchK > .5 ? 'Crouch' : a === 'Running' ? 'Run' : a === 'Walking' ? 'Walk' : a === 'Wave' ? 'Cheer' : 'Idle');
  r.mx.update(dead && r.animT > .45 ? 0 : dt * (dead ? 1.6 : (r.legK || 1))); r.legK = 1;
  if (dead) deathPose(r); else deathReset(r);
  if (!dead) crouchStep(r, dt, a === 'Walking' || a === 'Running' || a === 'Shoot' && r.moving);
  if (!r.gun) return;
  r.o.updateMatrixWorld(true);
  // weapon: up and following the look pitch, low ready only while running; follows the chest
  const wp = RB_WEP[r.wcls === 's' ? 1 : r.wcls === 'k' ? 2 : 0], low = dead ? 1 : Math.max(1 - r.aim, r.run) * RB.gunLow, cy = r.crouchK * -.55, pit = dead ? 0 : clamp(r.aimPitch || 0, -.7, .7) * (1 - low);
  if (r.wcls === 'k') { // forward (hammer) grip: fist in front of the lower chest on the right, elbow bent, blade forward and a little up
    r.bones.ua.getWorldPosition(rbSh); r.o.worldToLocal(rbSh);
    r.gun.position.set(rbSh.x * .75, rbSh.y - .22 - low * .16, rbSh.z + .3 - low * .08);
    r.gun.rotation.set(-.35 + low * .9 + r.hitK * .25 + Math.sin(r.t * 1.7) * .02, .18, -.2);
  } else if (!r.glen) {
    r.gun.position.set(wp.pos[0], wp.pos[1] + cy - low * .12 + Math.sin(pit) * .12, wp.pos[2] - low * .05);
    r.gun.rotation.set(low * .6 - pit + (wp.rx || 0) * (1 - low) + r.hitK * .25 + Math.sin(r.t * 1.7) * .01, -low * .35, 0);
  } else { // from the skeleton: rifle stock in the right shoulder pocket, sight line at the eye; pistol held out in both hands at eye level
    r.bones.ua.getWorldPosition(rbSh); r.o.worldToLocal(rbSh); r.bones.head.getWorldPosition(rbHd); r.o.worldToLocal(rbHd);
    const eyeY = rbHd.y + .06, rx = low * .6 - pit + r.hitK * .2 + Math.sin(r.t * 1.7) * .008, ry = -low * .35;
    if (r.wcls === 's') rbRear.set(rbHd.x * .7 + rbSh.x * .3, eyeY - .07 - low * .2, rbHd.z + .3 - low * .12);
    else rbRear.set(rbSh.x * .55 + rbHd.x * .45, eyeY - .035 - low * .16, rbSh.z + .03 - low * .04);
    rbOff.set(0, -r.gh * .45, r.glen / 2).applyEuler(rbEu.set(rx, ry, 0));
    r.gun.position.copy(rbRear).add(rbOff); r.gun.rotation.set(rx, ry, 0);
  }
  r.gun.updateMatrixWorld(true);
  const yy = r.o.rotation.y;
  r.bones.sp.getWorldPosition(rbPole); rbPole.y -= 1; rbPole.x -= Math.cos(yy) * .7; rbPole.z += Math.sin(yy) * .7; r.gR.getWorldPosition(rbT); ik2(r.bones.ua, r.bones.fa, r.bones.ha, rbT, rbPole);
  if (r.gL) { r.bones.sp.getWorldPosition(rbPole); rbPole.y -= 1; rbPole.x += Math.cos(yy) * .5; rbPole.z -= Math.sin(yy) * .5; r.gL.getWorldPosition(rbT); ik2(r.bones.ual, r.bones.fal, r.bones.hal, rbT, rbPole); }
}
const QUAT_MATS = {}, QUAT_GUN = { off: [1.0, .06], r: [0, 0, Math.PI / 2], len: .19 }; // J-Toastie Glock in the wrist bone: barrel along the hand, grip in the palm
let quatN = 0;
function makeQuat(key) {
  const cfg = QUAT[key], src = MODELS[key], o = THREE.SkeletonUtils.clone(src.scene), li = quatN++ % cfg.looks.length, look = cfg.looks[li], mk = key + li;
  const mats = QUAT_MATS[mk] || (QUAT_MATS[mk] = {});
  o.traverse((m) => { if (!m.isMesh) return; const ms = Array.isArray(m.material) ? m.material : [m.material];
    const nm = ms.map((x) => { if (!mats[x.name]) { const c = x.clone(); c.skinning = true; c.metalness = 0; c.roughness = x.name === 'Skin' ? .6 : .85; if (look[x.name] != null) c.color.setHex(look[x.name]).convertSRGBToLinear(); mats[x.name] = c; } return mats[x.name]; });
    m.material = Array.isArray(m.material) ? nm : nm[0]; m.castShadow = false; m.receiveShadow = false; m.frustumCulled = false; });
  o.scale.setScalar(src.userData.k);
  const mixer = new THREE.AnimationMixer(o), actions = {};
  src.animations.forEach((clip) => { actions[clip.name.split('|').pop()] = mixer.clipAction(clip); });
  if (actions.Run_Shoot) { actions.WalkGun = mixer.clipAction(src.userData.walkClip); actions.WalkGun.timeScale = .62; }
  ['Death', 'Wave', 'HitRecieve', 'Female_Death', 'Female_Standing', 'Female_Sitting'].forEach((n) => { if (actions[n]) { actions[n].setLoop(THREE.LoopOnce); actions[n].clampWhenFinished = true; } });
  let gun = null, muzzle = null;
  if (cfg.gun) {
    o.updateMatrixWorld(true); const wrist = o.getObjectByName('WristR'), ws = wrist.getWorldScale(new V3()).x;
    gun = new THREE.Group(); const pg = MODELS.glock.scene.clone(), bb = MODELS.glock.userData.bb, sz = bb.getSize(new V3()), k = QUAT_GUN.len / Math.max(sz.x, sz.y, sz.z);
    pg.position.set(-(bb.min.x + bb.max.x) / 2 + QUAT_GUN.off[0], -(bb.min.y + bb.max.y) / 2 + QUAT_GUN.off[1], -(bb.min.z + bb.max.z) / 2); gun.add(pg);
    muzzle = new THREE.Object3D(); muzzle.position.set(pg.position.x + bb.max.x, pg.position.y + bb.max.y * .7, 0); gun.add(muzzle);
    gun.scale.setScalar(k / ws); gun.rotation.set(QUAT_GUN.r[0], QUAT_GUN.r[1], QUAT_GUN.r[2]);
    gun.userData.ws = ws; wrist.add(gun);
  }
  return { o, mixer, actions, cur: null, scale: 1, gun, muzzle, amap: cfg.map, hb: HB_HUMAN, human: true, quat: true, team: 'n' };
}
function playAnim(r, name, fade) {
  if (r.proc) { if (name === 'Hit') { r.hitK = 1; return; } if (r.cur !== name) { r.cur = name; r.animT = 0; } return; }
  name = (r.amap && r.amap[name]) || name;
  if (r.cur === name || !r.actions[name]) return;
  const a = r.actions[name]; if (r.cur && r.actions[r.cur]) r.actions[r.cur].fadeOut(fade == null ? .2 : fade);
  a.reset().setEffectiveWeight(1).fadeIn(fade == null ? .2 : fade).play(); r.cur = name;
}
export function setFIGHTER_SCALE(v) { return (FIGHTER_SCALE = v); }
export { AK_ALIGN, QUAT, ik2, knifeMesh, makeUnit, playAnim, setUnitWeapon, syncGun };
