import '../fx/pools.js'; // keeps evaluation order
import { dressArms } from './arms.js';
import { V3, clamp } from '../core/math.js';
import { camera } from '../engine/renderer.js';
import { FLASH_TEX, MODELS, gltfLoader } from '../engine/assets.js';
import { L, P } from '../core/state.js';
import { ik2, knifeMesh } from '../actors/units.js';
import { GUNS, WEAPONS } from './catalog.js';


/* ================= VIEW MODEL ================= */
const vm = new THREE.Group(); camera.add(vm);
const gunLight = new THREE.PointLight(0xffc070, 0, 7, 2); camera.add(gunLight); gunLight.position.set(.2, -.1, -.9);
const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: FLASH_TEX, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true }));
flash.visible = false; flash.renderOrder = 10;
const VM_K = .013; // rig units -> metres, scaled down towards the eye (same picture, no clipping into walls)
// eye = where the camera sits in the rig's own space (rig looks along +X, +Z is to the right)
function gunModel(cfg, len) { // weapon model turned so the muzzle points +X; rear at x = 0, top at y = 0, centred on z
  const outer = new THREE.Group(), inner = new THREE.Group(), m = THREE.SkeletonUtils.clone(MODELS[cfg.model].scene); inner.add(m); outer.add(inner);
  inner.rotation.set(cfg.roll || 0, { '+x': 0, '-x': Math.PI, '+z': Math.PI / 2, '-z': -Math.PI / 2 }[cfg.axis] || 0, cfg.tilt || 0); // roll turns a model that lies on its side
  outer.updateMatrixWorld(true); const bb = new THREE.Box3(), v = new V3();
  m.traverse((o) => { // skinned parts: measure the posed vertices, not the bind geometry
    if (!o.isMesh) return; if (!o.isSkinnedMesh) { bb.expandByObject(o); return; }
    o.skeleton.update(); const n = o.geometry.attributes.position.count, st = Math.max(1, (n / 600) | 0);
    for (let i = 0; i < n; i += st) { o.boneTransform(i, v); bb.expandByPoint(v.applyMatrix4(o.matrixWorld)); }
  });
  const k = len / (bb.max.x - bb.min.x);
  inner.scale.setScalar(k); inner.position.set(-k * bb.min.x, -k * bb.max.y, -k * (bb.min.z + bb.max.z) / 2);
  m.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.frustumCulled = false; const ms = Array.isArray(o.material) ? o.material : [o.material]; ms.forEach((x) => { if (x.metalness > .5) x.metalness = .5; }); } }); // packs exported fully metallic read black without a reflection map
  outer.userData.h = k * (bb.max.y - bb.min.y); return outer;
}
function buildFpsVM(key, eye, tipWorld, tipBone, flashSize, swap) {
  const src = MODELS[key], o = swap ? THREE.SkeletonUtils.clone(src.scene) : src.scene, g = new THREE.Group(), h = new THREE.Group();
  h.rotation.y = Math.PI / 2; h.scale.setScalar(VM_K); h.position.set(-eye[2] * VM_K, -eye[1] * VM_K, eye[0] * VM_K); h.add(o); g.add(h);
  o.traverse((m) => { if (m.isMesh) { m.renderOrder = 5; m.frustumCulled = false; m.castShadow = false; if (m.material.name === 'Shirt') { m.material = m.material.clone(); m.material.color.setHex(0x2a3352).convertSRGBToLinear(); } } });
  dressArms(o, /^(Shirt|Skin|Glove)$/);
  const mixer = new THREE.AnimationMixer(o), actions = {};
  src.animations.forEach((c) => { actions[c.name.replace(/^.*\|/, '')] = mixer.clipAction(c); });
  ['Shoot', 'Reload'].forEach((n) => { actions[n].setLoop(THREE.LoopOnce); actions[n].clampWhenFinished = true; });
  actions.Idle.play(); mixer.update(.1); o.updateMatrixWorld(true);
  const bone = o.getObjectByName(tipBone), muzzle = new THREE.Object3D();
  if (swap) { // hide the rig's own gun, put the picked-up model into the same hands
    const ref = new THREE.Box3(); o.traverse((m) => { if (m.isMesh && m.parent.name !== 'ArmModel') { ref.expandByObject(m); m.visible = false; } });
    const rl = ref.max.x - ref.min.x, upm = rl / swap.refLen, len = swap.len * upm, gm = gunModel(swap, len);
    gm.traverse((m) => { if (m.isMesh) m.renderOrder = 5; });
    gm.position.set(ref.min.x + swap.refGrip * rl - swap.grip * len, ref.max.y - (swap.top || .015) * upm, (ref.min.z + ref.max.z) / 2 + (swap.dz || 0) * upm);
    tipWorld = [gm.position.x + len, gm.position.y - .025 * upm, gm.position.z];
    if (swap.inHand) { // melee: handle centred in the right fist, blade tilted forward and up
      const fist = new V3().setFromMatrixPosition(o.getObjectByName('HandR001').matrixWorld).lerp(new V3().setFromMatrixPosition(o.getObjectByName('IndexR001').matrixWorld), .5);
      o.updateMatrixWorld(true); fist.applyMatrix4(new THREE.Matrix4().copy(o.matrixWorld).invert());
      const piv = new THREE.Group(); piv.position.copy(fist).add(new V3().fromArray(swap.inHand.off || [0, 0, 0]).multiplyScalar(upm)); piv.rotation.set(swap.inHand.roll || 0, swap.inHand.yaw || 0, swap.inHand.pitch || 0);
      gm.position.set(-swap.grip * len, (gm.userData.h || 0) / 2, 0); piv.add(gm); piv.updateMatrixWorld(true);
      tipWorld = new V3(len * (1 - swap.grip), 0, 0).applyMatrix4(piv.matrixWorld).toArray();
      const wrap = new THREE.Group(); wrap.add(piv); bone.updateMatrixWorld(true); wrap.applyMatrix4(new THREE.Matrix4().copy(bone.matrixWorld).invert()); bone.add(wrap);
      muzzle.position.copy(bone.worldToLocal(new V3().fromArray(tipWorld).applyMatrix4(o.parent ? new THREE.Matrix4() : new THREE.Matrix4()))); bone.add(muzzle);
      g.userData = { muzzle, base: new V3(0, 0, 0), mixer, actions, flash: flashSize, kpiv: piv }; return g;
    }
    gm.updateMatrix(); bone.updateMatrixWorld(true); gm.matrix.premultiply(new THREE.Matrix4().copy(bone.matrixWorld).invert()); gm.matrix.decompose(gm.position, gm.quaternion, gm.scale); bone.add(gm);
  }
  muzzle.position.copy(bone.worldToLocal(new V3().fromArray(tipWorld))); bone.add(muzzle);
  g.userData = { muzzle, base: new V3(0, 0, 0), mixer, actions, flash: flashSize };
  return g;
}
function buildSfVM(key, flashSize, swap) { // Sketchfab FPS pack: one timeline cut into clips, camera joint = our eye; swap = a catalogue gun held by these arms instead of the M4
  const src = MODELS[key], o = swap ? THREE.SkeletonUtils.clone(src.scene) : src.scene, g = new THREE.Group(), h = new THREE.Group(); h.add(o); g.add(h);
  o.traverse((m) => { if (m.isMesh) { m.renderOrder = 5; m.frustumCulled = false; m.castShadow = false; if (m.material.name === 'Hand_D') { m.material.color.setHex(0x22343c).convertSRGBToLinear(); m.material.shininess = 4; if (m.material.specular) m.material.specular.setScalar(.04); } } }); // bare forearm -> QA uniform sleeve
  dressArms(o, /^(Hand_D|Glove_D)$/);
  const clips = {}; src.animations.forEach((c) => { let a = 1e9, b = 0; c.tracks.forEach((t) => { a = Math.min(a, t.times[0]); b = Math.max(b, t.times[t.times.length - 1]); }); c.tracks.forEach((t) => t.shift(-a)); c.duration = b - a; clips[c.name] = c; });
  const mixer = new THREE.AnimationMixer(o), actions = {}, once = (n, c) => { if (!c) return; const a = mixer.clipAction(c); a.setLoop(THREE.LoopOnce); a.clampWhenFinished = true; actions[n] = a; };
  const idle = clips.Reload.clone(); idle.name = 'Idle'; actions.Idle = mixer.clipAction(idle); actions.Idle.timeScale = 0;
  once('Shoot', clips.Fire); once('Reload', clips.Reload); once('ReloadEmpty', clips.Reload_Empty); once('Draw', clips.Draw);
  actions.Idle.play(); mixer.update(0); h.updateMatrixWorld(true);
  const cam = o.getObjectByName('FPS_Camera_j_01'), p = new V3().setFromMatrixPosition(cam.matrixWorld);
  h.rotation.y = Math.PI; h.position.set(p.x, -p.y, p.z); g.updateMatrixWorld(true);
  const main = o.getObjectByName('Main_j_049'), body = o.getObjectByName('Main'), bb = new THREE.Box3(); body.traverse((m) => { if (m.isMesh) bb.expandByObject(m); });
  const gInv = new THREE.Matrix4().copy(g.matrixWorld).invert(), tip = new V3(), mesh = []; body.traverse((m) => { if (m.isMesh) mesh.push(m); });
  let best = 1e9; mesh.forEach((m) => { const pos = m.geometry.attributes.position, v = new V3(); for (let i = 0; i < pos.count; i += 3) { v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld).applyMatrix4(gInv); if (v.z < best) { best = v.z; tip.copy(v); } } });
  let muzzle = new THREE.Object3D(); muzzle.position.copy(main.worldToLocal(tip.applyMatrix4(g.matrixWorld))); main.add(muzzle);
  if (swap) { // same arms and animation as the M4; its parts are hidden and the other gun sits in the same grip, top line on the M4's
    const cfg = GUNS[swap], sc = (bb.max.z - bb.min.z) / GUNS.ak.len, gm = gunModel(cfg, cfg.len * sc);
    o.traverse((m) => { if (m.isMesh && !/^(Hand_D|Glove_D)$/.test(m.material.name)) m.visible = false; });
    const gripZ = bb.max.z - GUNS.ak.grip * sc; gm.rotation.y = Math.PI / 2; gm.position.set((bb.min.x + bb.max.x) / 2, bb.max.y - .01 * sc, gripZ + cfg.grip * sc); g.add(gm); g.updateMatrixWorld(true); main.attach(gm);
    gm.traverse((m) => { if (m.isMesh) m.renderOrder = 5; });
    muzzle = new THREE.Object3D(); muzzle.position.set(cfg.len * sc, -gm.userData.h * .35, 0); gm.add(muzzle); }
  g.userData = { muzzle, base: new V3(.035, -.03, 0), mixer, actions, flash: flashSize, sf: true };
  return g;
}
// animated first person packs (Sketchfab CC-BY, see CREDITS): clip names, or [from, to] seconds cut out of one timeline; cam = joint at the eye, else fitted by gun length
const SFW_SLEEVE = 0x1f2526, SFW_GLOVE = 0x33312c; // the M4 arms: dark sleeve (Hand_D texture under 0x22343c) and dark olive gloves
const SFW = {
  glock: { f: 'W_glock', Idle: 'FPS_Pistol_Idle', Shoot: 'FPS_Pistol_Fire', Reload: 'FPS_Pistol_Reload_easy', ReloadEmpty: 'FPS_Pistol_Reload_full', cam: 'Head_Cam_014', off: [.035, -.05, -.13], arms: /^arms$/i, flash: .08 },
  shotgun: { f: 'W_shotgun', Idle: 'SG_FPS_Idle', Shoot: 'SG_FPS_Shot', Reload: 'SG_FPS_Reload', cam: 'Head_Cam_014', off: [.03, -.03, -.1], arms: /^material$/i, flash: .14, keepShot: true },
  pump590: { f: 'W_shotgun', swap: [.057, .004, 0, 1, .063], Idle: 'SG_FPS_Idle', Shoot: 'SG_FPS_Shot', Reload: 'SG_FPS_Reload', cam: 'Head_Cam_014', off: [.03, -.03, -.1], arms: /^material$/i, flash: .14, keepShot: true }, // held by the pump shotgun's hands: same stock and fore-end
  m79: { f: 'W_shotgun', swap: [.057, .038, .02, 1.12, .063], lh: [-.005, -.02, .1], Idle: 'SG_FPS_Idle', Shoot: 'SG_FPS_Shot', Reload: 'SG_FPS_Reload', cam: 'Head_Cam_014', off: [.03, -.03, -.1], arms: /^material$/i, flash: .14, keepShot: true },
  autoshot: { f: 'W_autoshot', Idle: ['M4_Fire', 0], Shoot: 'M4_Fire', Reload: 'M4_ReloadOne_type1', ReloadEmpty: 'M4_ReloadFull_type1', len: 1, at: [.09, -.02, .15], arms: /sleeve|glove/i, flash: .14, cm: true },
  sawedoff: { f: 'W_sawed', Idle: [0, 0], Shoot: [0, .45], Reload: [1.0, 2.8], Draw: [3.0, 3.6], len: .55, at: [0, -.08, -.3], arms: /^arms$/i, flash: .14 },
  double: { f: 'W_sawed', Idle: [0, 0], Shoot: [0, .45], Reload: [1.0, 2.8], Draw: [3.0, 3.6], len: .55, at: [0, -.08, -.3], arms: /^arms$/i, flash: .14 },
  sniper: { f: 'W_sniper', Idle: 'SRifle_Idle', Shoot: 'SRifle_Shot_nosight', Reload: 'SRifle_Reload', ReloadEmpty: 'SRifle_Reload_Full', cam: 'Camera', off: [.04, -.04, -.09], arms: /^arms$/i, flash: .12, keepShot: true },
  smg: { f: 'W_smg', Idle: 'KDW_DPose_Idle', Shoot: 'KDW_Shot', Reload: 'KDW_Reload_fast', ReloadEmpty: 'KDW_Reload_full', Draw: 'KDW_Draw', cam: 'Camera', s: .6, off: [.02, -.02, 0], arms: /^arms$/i, flash: .1 },
  smg2: { f: 'W_smg2', Idle: ['Reload', 0], Shoot: 'Shoot', Reload: 'Reload', Draw: 'Draw', len: .75, at: [.09, -.035, .06], arms: /^Hand_D$|^Glove_D$/i, flash: .1, shift: true },
  mp5: { f: 'W_mp5', Idle: 'Arms_Idle', Shoot: 'Arms_Fire', Reload: 'Arms_notfullreload', ReloadEmpty: 'Arms_fullreload', Draw: 'Arms_Draw', len: .8, at: [.125, -.095, -.19], arms: /^lambert1$/i, flash: .1, shift: true, dip: { bone: /^UpperArm_L_/, y: .34, Reload: [1.03, 1.18, 1.5, 1.74], ReloadEmpty: [1.03, 1.18, 1.4, 1.6] }, parts: { s: 1.8, at: [.13, -.31, -.581], muzzle: [0, .065, .332], on: { Body: /^bdy_/, Stock: /^bdy_/, Mag: /^mag_/, Bolt: /^bolt_/, CH: /^charginghandle_/ } } },
  lmg: { f: 'W_lmg', Idle: [12.6, 12.6], Shoot: [0, .34], Reload: [.37, 5.47], Draw: [11.03, 12.57], eye: [.057, .162, -.355], off: [.07, -.045, .06], arms: /^arms$/i, flash: .16 }, // keyframes from the pack page at 30 fps
  flamer: { f: 'W_flamer', Idle: [6.45, 6.45], Shoot: [6.38, 6.45], Reload: [.75, 5.6], Draw: [5.7, 6.45], eye: [6, 38, -64], s: .009, rot: [0, Math.PI - .22, 0], arms: /^arms$/i, flash: .01 }, // one 6.5 s take (cm units): rest pose at the end, canister swap 1.25-2.5 s; left hand on the nozzle, right on the grip
  ak74: { f: 'W_ak74', Idle: [.3, .3], Shoot: [0, .3], Reload: [.35, 3.2], eye: [9, 22, -40], s: .01, rot: [0, Math.PI + .07, 0], arms: /^arms$/i, flash: .12 }, // one 8.1 s take (cm): fire 0-.3 ending in the rest pose, reload with charging .35-3.2, second reload, ready
  minigun: { f: 'W_minigun', Idle: [.4, .4], Shoot: [0, .2], Reload: [2.03, 4.27], Draw: [4.67, 5.3], eye: [-.03, .3, -.66], s: 1, rot: [.05, Math.PI, 0], arms: /^arms$/i, flash: .16 }, // keyframes from the pack page at 30 fps: fire 0-6, reload 61-128, ready 140-159
  makarov: { f: 'W_makarov', Idle: 'MK_Idle', Shoot: 'MK_Shot', Reload: 'MK_ReloadFast', ReloadEmpty: 'MK_ReloadFull', cam: 'Head_Cam_014', off: [.05, -.09, -.1], arms: /^(arms|material)$/i, badArms: /^material$/i, armsFrom: 'glock', flash: .08 }, // its arm mesh ships broken (vertices thousands of units off): the Glock pack's arms ride the same rig
  revolver: { f: 'W_revolver', Idle: [0, 0], Shoot: [0, .35], Reload: [.75, 7.4], Draw: [9.7, 10.66], len: .4, at: [.06, -.035, -.2], arms: /^arms$/i, flash: .09 }
};
// aiming down the sights (RMB): rear and front sight points of each first person model in its own space, distance from the eye, how far the line sits under the screen centre, roll
const ADS = {
  ak: [[.068, -.007, -.19], [.068, -.008, -.61], .2, 0], ak74: [[.04, -.027, -.66], [.001, -.018, -1.03], .5, .004], lmg: [[.127, -.023, -.28], [.127, -.025, -.9], .26, .004],
  smg: [[.0655, -.059, -.19], [.062, -.064, -.64], .24, .004], smg2: [[.0898, -.041, -.27], [.09, -.034, -.62], .24, 0], mp5: [[.13, -.0926, -.5], [.13, -.0926, -1.089], .34, 0],
  glock: [[.074, -.122, -.46], [.06, -.123, -.63], .36, .003, -.12], makarov: [[.1445, -.032, -1.3], [.132, -.025, -1.85], 1.35, 0], revolver: [[.06, -.032, -.25], [.061, -.029, -.58], .36, .002],
  shotgun: [[.093, -.036, -.45], [.063, -.029, -1.18], .34, .004], pump590: [[.106, -.036, -.45], [.061, -.034, -1.17], .34, .004], autoshot: [[.088, -.017, -.2], [.082, -.01, -.83], .24, 0], m79: [[.104, -.034, -.4], [.073, -.021, -.92], .3, .004]
};
const ADS_POSE = {};
function adsPose(w) { // where the gun goes so that its sight line runs along the view axis; null = no sights to look through (two sawed-offs, minigun, flamer: they only zoom)
  const a = ADS[w.id], u = w.vm && w.vm.userData; if (!a || !u || !(u.sfw || w.id === 'ak' || SF_ARMS[w.id])) return null; // the stand-in shown while a pack loads has other sights
  if (!ADS_POSE[w.id]) { const R = new V3().fromArray(a[0]), d = new V3().fromArray(a[1]).sub(R).normalize(), m = new THREE.Matrix4().makeRotationZ(a[4] || 0).multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-Math.asin(d.y), Math.atan2(d.x, -d.z), 0)));
    ADS_POSE[w.id] = { p: new V3(0, -a[3], -a[2]).sub(R.applyMatrix4(m)), q: new THREE.Quaternion().setFromRotationMatrix(m) }; }
  return ADS_POSE[w.id];
}
const adsFov = (w) => (w.cls === 's' || w.pellets || w.gl || w.flame || w.id === 'minigun' ? .8 : .72); // share of the normal field of view
function sfwLoad(key) {
  const c = SFW[key]; if (!c || SF_ARMS[key]) return null; const mk = 'sfw_' + c.f; // weapons held by the M4 arms need no pack
  if (!c.p) { c.p = MODELS[mk] ? Promise.resolve(MODELS[mk]) : new Promise((res) => gltfLoader.load('assets/models/sfw/' + c.f + '.glb', (g) => { MODELS[mk] = g; res(g); }, null, () => res(null))); if (c.armsFrom) c.p = Promise.all([c.p, sfwLoad(c.armsFrom)]).then(([g, a]) => (a ? g : null)); }
  c.p.then((g) => { if (!g) return; const nv = gunVM(key); WEAPONS.forEach((w) => { if (w.id === key && w.vm && w.vm !== nv) { const was = w.vm.visible; w.vm.visible = false; w.vm = nv; nv.visible = was; } }); });
  return c.p;
}
function buildSfwVM(key) {
  const c = SFW[key], src = MODELS['sfw_' + c.f]; if (c.cm) src.scene.traverse((m) => { if (!m.isMesh || m.geometry.userData.cm) return; const q = m.geometry; q.userData.cm = true; q.computeBoundingBox(); if (q.boundingBox.getSize(new V3()).length() > 100) q.scale(.01, .01, .01); }); // this file keeps the gun in centimetres and the arms in metres
  const o = THREE.SkeletonUtils.clone(src.scene), g = new THREE.Group(), h = new THREE.Group(); h.add(o); g.add(h);
  if (c.armsFrom) { // the pack's own arm mesh is broken: borrow the arms of a pack on the same rig, rebound to this pack's bones by name
    const st = (n) => n.replace(/_\d+$/, ''), bones = {}, drop = []; o.traverse((m) => { if (m.isBone) bones[st(m.name)] = m; if (m.isMesh && (Array.isArray(m.material) ? m.material : [m.material]).some((x) => c.badArms.test(x.name))) drop.push(m); });
    const host = drop[0] ? drop[0].parent : o; drop.forEach((m) => m.parent.remove(m));
    const a = SFW[c.armsFrom], as = MODELS['sfw_' + a.f].scene; as.updateMatrixWorld(true);
    as.traverse((m) => { if (!m.isSkinnedMesh || !(Array.isArray(m.material) ? m.material : [m.material]).some((x) => a.arms.test(x.name))) return; const alias = { PBody: 'Body', Rif: 'Slide', Rif_end: 'Slide_end', Trigger: 'Trig', Trigger_end: 'Trig_end', Pmag: 'Mag', Pmag_end: 'Mag_end' }, bs = m.skeleton.bones.map((b) => bones[st(b.name)] || bones[alias[st(b.name)]]); if (bs.some((b) => !b)) return;
      const n = new THREE.SkinnedMesh(m.geometry, m.material); n.name = m.name; host.add(n); n.bind(new THREE.Skeleton(bs, m.skeleton.boneInverses.map((x) => x.clone())), m.bindMatrix.clone()); n.frustumCulled = false; });
  }
  const isArm = (m) => (Array.isArray(m.material) ? m.material : [m.material]).some((x) => c.arms.test(x.name));
  const mats = new Map(); o.traverse((m) => { if (!m.isMesh) return; m.renderOrder = 5; m.frustumCulled = false; m.castShadow = false;
    const one = (x) => { if (!mats.has(x)) { const y = x.clone(); if (y.metalness > .5) y.metalness = .5; if (x.name === 'Hand_D') y.color.setHex(0x22343c).convertSRGBToLinear(); else if (x.name !== 'Glove_D' && c.arms.test(x.name)) { y.userData.armMap = x.map; y.map = null; y.color.setHex(/glove/i.test(x.name) ? SFW_GLOVE : SFW_SLEEVE).convertSRGBToLinear(); y.roughness = .85; y.metalness = 0; y.emissive && y.emissive.setHex(0); y.vertexColors = false; y.needsUpdate = true; } mats.set(x, y); } return mats.get(x); };
    m.material = Array.isArray(m.material) ? m.material.map(one) : one(m.material); });
  dressArms(o, c.armsFrom ? SFW[c.armsFrom].arms : c.arms, key === 'smg2' && MODELS.sf_m4 ? MODELS.sf_m4.scene : null);
  const clean = (n) => n.replace(/^.*\|/, ''), byName = {}; src.animations.forEach((a) => { byName[clean(a.name)] = a; });
  const prep = (a) => { const n = a.clone(); if (c.shift) { let t0 = 1e9; n.tracks.forEach((t) => { t0 = Math.min(t0, t.times[0]); }); n.tracks.forEach((t) => t.shift(-t0)); n.resetDuration(); } return n; };
  const cut = (a, t0, t1) => { const n = a.clone(); n.tracks = n.tracks.map((t) => t.clone().trim(t0, t1).shift(-t0)).filter((t) => t.times.length); n.duration = Math.max(.05, t1 - t0); return n; };
  const whole = src.animations[0], mixer = new THREE.AnimationMixer(o), actions = {};
  const clipFor = (name) => { const v = c[name]; if (v == null) return null; let a;
    if (Array.isArray(v) && typeof v[0] === 'string') { const b = prep(byName[v[0]]); a = cut(b, v[1], v[1] + .001); }
    else if (Array.isArray(v)) a = cut(whole, v[0], v[1] > v[0] ? v[1] : v[0] + .001);
    else a = byName[v] && prep(byName[v]);
    if (a) a.name = name; return a; };
  ['Idle', 'Shoot', 'Reload', 'ReloadEmpty', 'Draw'].forEach((n) => { const a = clipFor(n); if (!a) return; const act = mixer.clipAction(a); if (n === 'Idle') { if (a.duration < .1) act.timeScale = 0; } else { act.setLoop(THREE.LoopOnce); act.clampWhenFinished = true; } actions[n] = act; });
  actions.Idle.play(); mixer.update(0); if (c.rot) h.rotation.set(...c.rot); else h.rotation.y = Math.PI; h.scale.setScalar(c.s || 1); g.updateMatrixWorld(true);
  // gun parts: every mesh that is not an arm; measured posed (skinned vertices)
  const gun = []; o.traverse((m) => { if (m.isMesh && !isArm(m)) gun.push(m); });
  const gInv = new THREE.Matrix4(), v = new V3(), meas = () => { g.updateMatrixWorld(true); gInv.copy(g.matrixWorld).invert(); const P = [];
    gun.forEach((m) => { if (m.isSkinnedMesh) m.skeleton.update(); const pos = m.geometry.attributes.position, st = Math.max(1, (pos.count / 1500) | 0);
      for (let i = 0; i < pos.count; i += st) { if (m.isSkinnedMesh) m.boneTransform(i, v); else v.fromBufferAttribute(pos, i); v.applyMatrix4(m.matrixWorld).applyMatrix4(gInv); if (isFinite(v.x + v.y + v.z)) P.push([v.x, v.y, v.z, m, i]); } });
    const q = (ax, f) => { const a = P.map((p) => p[ax]).sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.max(0, Math.round(f * (a.length - 1))))]; }; // stray vertices (ejected shells, far helpers) do not count
    const bb = new THREE.Box3(new V3(q(0, .02), q(1, .02), q(2, .02)), new V3(q(0, .98), q(1, .98), q(2, .98)));
    let best = null; P.forEach((p) => { if (p[2] >= bb.min.z - .02 * (bb.max.z - bb.min.z) && Math.abs(p[0] - (bb.min.x + bb.max.x) / 2) < (bb.max.x - bb.min.x) && (!best || p[2] < best[2])) best = p; });
    return { bb, tip: best && new V3(best[0], best[1], best[2]), tipM: best && best[3], tipI: best && best[4] }; };
  if (c.cam) { const cam = o.getObjectByName(c.cam), p = new V3(); g.updateMatrixWorld(true); cam.getWorldPosition(p); g.worldToLocal(p); h.position.sub(p); }
  else if (c.eye) { h.updateMatrix(); h.position.set(0, 0, 0); const e = new V3().fromArray(c.eye).applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(h.rotation)).multiplyScalar(c.s || 1); h.position.copy(e).negate(); } // eye point of the pack (model units), the gun points away from it
  else { let r = meas(); const k = c.len / Math.max(1e-6, r.bb.max.z - r.bb.min.z); h.scale.setScalar(k); h.position.set(0, 0, 0); r = meas();
    h.position.set(c.at[0] - (r.bb.min.x + r.bb.max.x) / 2, c.at[1] - r.bb.max.y, c.at[2] - r.bb.max.z); }
  h.position.add(new V3().fromArray(c.off || [0, 0, 0]));
  if (c.lh) { const L = /^(Arm_L|IK_Hand_Cntrl_L)_\d+$/, D = {}, tr = new Set(); g.updateMatrixWorld(true); o.traverse((b) => { if (!L.test(b.name)) return; const M = new THREE.Matrix4().copy(b.parent.matrixWorld).invert().multiply(g.matrixWorld), a = new V3(0, 0, 0).applyMatrix4(M); D[b.name] = new V3().fromArray(c.lh).applyMatrix4(M).sub(a); b.position.add(D[b.name]); }); // the left hand holds further back on a short gun, in every clip
    Object.values(actions).forEach((a) => a.getClip().tracks.forEach((t) => { const m = /^(.+)\.position$/.exec(t.name), d = m && D[m[1]]; if (!d || tr.has(t)) return; tr.add(t); for (let i = 0; i < t.values.length; i += 3) { t.values[i] += d.x; t.values[i + 1] += d.y; t.values[i + 2] += d.z; } })); mixer.update(0); }
  if (c.dip) { let b = null; o.traverse((x) => { if (c.dip.bone.test(x.name)) b = x; }); g.updateMatrixWorld(true); // while the hand is below the frame fetching a magazine the elbow stayed in it and showed the cut end of the sleeve: the whole arm goes down for that moment
    if (b) { const M = new THREE.Matrix4().copy(b.parent.matrixWorld).invert().multiply(g.matrixWorld), d = new V3(0, -c.dip.y, 0).applyMatrix4(M).sub(new V3().applyMatrix4(M)), sm = (t, x, y) => { const k = Math.min(1, Math.max(0, (t - x) / (y - x))); return k * k * (3 - 2 * k); };
      for (const n of ['Reload', 'ReloadEmpty']) { const w = c.dip[n], t = w && actions[n] && actions[n].getClip().tracks.find((q) => q.name === b.name + '.position'); if (t) for (let i = 0; i < t.times.length; i++) { const k = sm(t.times[i], w[0], w[1]) * (1 - sm(t.times[i], w[2], w[3])); t.values[i * 3] += d.x * k; t.values[i * 3 + 1] += d.y * k; t.values[i * 3 + 2] += d.z * k; } } } }
  let r = meas(); if (c.swap) { // another gun in the same hands: trigger to trigger, top line to top line, carried by the bone that carries the original
    const cfg = GUNS[key], own = GUNS.shotgun, sc = (r.bb.max.z - r.bb.min.z) / own.len, gm = gunModel(cfg, cfg.len * sc * c.swap[3]), m0 = gun.slice().sort((a, b) => b.geometry.attributes.position.count - a.geometry.attributes.position.count)[0], n = {}, A = m0.geometry.attributes.skinIndex; for (let i = 0; i < A.count; i += 5) n[A.getX(i)] = (n[A.getX(i)] || 0) + 1;
    const sz = sc * c.swap[3], bone = m0.skeleton.bones[+Object.entries(n).sort((a, b) => b[1] - a[1])[0][0]]; gm.rotation.y = Math.PI / 2 + c.swap[4]; gm.position.set((r.bb.min.x + r.bb.max.x) / 2 + c.swap[0], r.bb.max.y + c.swap[1], r.bb.max.z - own.grip * sc + cfg.grip * sz + c.swap[2]); g.add(gm); g.updateMatrixWorld(true); bone.attach(gm); m0.visible = false; gm.traverse((m) => { if (m.isMesh) { m.renderOrder = 5; m.frustumCulled = false; m.castShadow = false; } }); r = { tip: new V3(gm.position.x, 0, 0), tipM: null, gm };
    r.tip.set(cfg.len * sz, -gm.userData.h * .35, 0); }
  if (c.parts && MODELS[GUNS[key].model]) { // a detailed gun over the pack's plain one: each part rides the bone that moved the same part, so the reload still pulls the magazine out
    const q = c.parts, gm = MODELS[GUNS[key].model].scene.clone(true), bs = gun[0].skeleton.bones, mt = new Map(); gm.scale.setScalar(q.s); gm.rotation.y = Math.PI; gm.position.set(...q.at); g.add(gm); g.updateMatrixWorld(true);
    let body = null; Object.keys(q.on).forEach((n) => { const m = gm.getObjectByName(n), b = bs.find((z) => q.on[n].test(z.name)); if (!m || !b) return; if (!mt.has(m.material)) { const y = m.material.clone(); y.metalness = .55; y.roughness = 1.7; y.envMapIntensity = .55; mt.set(m.material, y); } m.material = mt.get(m.material); m.renderOrder = 5; m.frustumCulled = false; m.castShadow = false; b.attach(m); if (n === 'Body') body = m; });
    g.remove(gm); gun.forEach((m) => { m.visible = false; }); if (body) r = { tip: new V3(...q.muzzle), tipM: null, gm: body }; }
  const muzzle = new THREE.Object3D(); let host = r.tipM || g;
  if (r.tipM && r.tipM.isSkinnedMesh) { const si = r.tipM.geometry.attributes.skinIndex, sw = r.tipM.geometry.attributes.skinWeight; let bi = 0, bw = -1; const gc = (a, i, j) => [a.getX, a.getY, a.getZ, a.getW][j].call(a, i); for (let j = 0; j < 4; j++) { const w = gc(sw, r.tipI, j); if (w > bw) { bw = w; bi = gc(si, r.tipI, j); } } host = r.tipM.skeleton.bones[bi]; }
  if (r.gm) { muzzle.position.copy(r.tip); r.gm.add(muzzle); } else { host.updateMatrixWorld(true); muzzle.position.copy(host.worldToLocal(r.tip.clone().applyMatrix4(g.matrixWorld))); host.add(muzzle); }
  g.userData = { muzzle, base: new V3(0, 0, 0), mixer, actions, flash: c.flash, sf: true, sfw: key, keepShot: !!c.keepShot };
  return g;
}
function vmPlay(g, name, dur) {
  const u = g.userData, a = u.actions[name]; if (!a) return;
  if (dur) a.timeScale = a.getClip().duration / dur;
  u.actions.Idle.stop(); a.reset().play(); u.cur = a;
}
let RIFLE_VM = null, PISTOL_VM = null, KNIFE_VM = null;
// knife in first person: arm bent, fist low on the right seen from the knuckles, blade forward, up and a little left (arm IK + fist aim every frame)
const KP = { hand: [.072, -.058, -.1], pole: [.3, -.35, .05], lh: [-.058, -.064, -.1], lpole: [-.3, -.35, .05], ltip: [.25, 1, 0], lspine: [1, -.25, 0], tip: [-.82, .4, -.42], spine: [.5, 1, .35] };
// swing keys: [time, hand offset, blade direction]; slash A right to left, slash B backhand left to right, stab = pull back and thrust
const KSW = {
  a: [[0, [0, 0, 0], null], [.18, [.05, .08, .03], [.2, .85, -.5]], [.48, [-.2, -.11, -.13], [-.9, -.3, -.35]], [.7, [-.17, -.15, -.07], [-.7, -.55, -.45]], [1, [0, 0, 0], null]],
  b: [[0, [0, 0, 0], null], [.18, [-.13, -.06, -.02], [-.75, .3, -.6]], [.48, [.06, .05, -.1], [.8, .2, -.55]], [.7, [.06, .03, -.05], [.6, .1, -.75]], [1, [0, 0, 0], null]],
  s: [[0, [0, 0, 0], null], [.3, [.0, .03, .07], [-.15, .35, -1]], [.52, [-.08, .07, -.2], [-.05, .15, -1]], [.72, [-.07, .06, -.16], [-.05, .12, -1]], [1, [0, 0, 0], null]]
};
const kpV = new V3(), kpP = new V3(), kpQ = new THREE.Quaternion(), kpQ2 = new THREE.Quaternion(), kpQ3 = new THREE.Quaternion(), kpQ4 = new THREE.Quaternion(), kpX = new V3(), kpY = new V3(), kpZ = new V3(), kpM = new THREE.Matrix4(), kpT = new V3(), kpH = new V3(), kpA = new V3(), kpB = new V3();
const kpBasis = (tip, spine) => { kpX.copy(tip).normalize(); kpY.fromArray(spine); kpZ.crossVectors(kpX, kpY).normalize(); kpY.crossVectors(kpZ, kpX); return kpM.makeBasis(kpX, kpY, kpZ); };
function kpSwing(keys, t) { // hand offset -> kpH, blade direction -> kpT (smooth between keys)
  kpH.set(0, 0, 0); kpT.fromArray(KP.tip).normalize();
  for (let i = 0; i < keys.length - 1; i++) { const [t0, h0, d0] = keys[i], [t1, h1, d1] = keys[i + 1]; if (t < t0 || t > t1) continue;
    let k = (t - t0) / (t1 - t0); k = k * k * (3 - 2 * k);
    kpH.fromArray(h0).lerp(kpA.fromArray(h1), k);
    kpA.fromArray(d0 || KP.tip).normalize(); kpB.fromArray(d1 || KP.tip).normalize(); kpT.copy(kpA).lerp(kpB, k).normalize(); break; }
}
function knifePose(g, dt) {
  const u = g.userData; if (!u.kb) u.kb = { up: g.getObjectByName('UpperArmR001'), lo: g.getObjectByName('LowerArmR001'), hand: g.getObjectByName('HandR001'), lup: g.getObjectByName('UpperArmL'), llo: g.getObjectByName('LowerArmL'), lhand: g.getObjectByName('HandL') };
  const b = u.kb, tt = L ? L.time : 0; g.updateMatrixWorld(true);
  if (P.stabT > 0) kpSwing(KSW.s, 1 - P.stabT / .55); else if (P.slashT > 0) kpSwing(P.slashB ? KSW.b : KSW.a, 1 - P.slashT / .3); else { kpH.set(0, 0, 0); kpT.fromArray(KP.tip).normalize(); }
  kpH.x += Math.sin(tt * 1.3) * .0012; kpH.y += Math.sin(tt * 2.1) * .0009; // breathing
  kpV.fromArray(KP.hand).add(kpH); kpP.fromArray(KP.pole); camera.localToWorld(kpV); camera.localToWorld(kpP);
  ik2(b.up, b.lo, b.hand, kpV, kpP);
  if (b.lup) { kpV.fromArray(KP.lh); kpV.x -= kpH.x * .25; kpV.y += Math.sin(tt * 2.1 + 1) * .0008 - kpH.y * .2; kpP.fromArray(KP.lpole); camera.localToWorld(kpV); camera.localToWorld(kpP); ik2(b.lup, b.llo, b.lhand, kpV, kpP); } // free hand follows the swing a little
  if (!u.kpiv) return;
  u.kpiv.quaternion.setFromRotationMatrix(kpBasis(kpA.fromArray(KP.ltip), KP.lspine)); g.updateMatrixWorld(true); // the knife runs through the fist like a pistol grip
  kpQ.setFromRotationMatrix(kpBasis(kpT, KP.spine)).premultiply(camera.getWorldQuaternion(kpQ2)); // where the blade should point
  u.kpiv.getWorldQuaternion(kpQ3); kpQ.multiply(kpQ3.invert()); // turn the whole fist by that much
  b.hand.getWorldQuaternion(kpQ3); b.hand.parent.getWorldQuaternion(kpQ4);
  b.hand.quaternion.copy(kpQ4.invert().multiply(kpQ.multiply(kpQ3)));
}
const KNIFE = { model: 'knife', axis: '+z', len: .35, grip: .17, inHand: { roll: -.5, yaw: .15, pitch: .02, off: [0, .01, 0] } };
// knife on the M4 arms (same sleeves and gloves as the rifle): the right fist closes on the handle the way it closes on the pistol grip,
// the left arm is folded away. Fist position and blade direction chase their targets through springs (stiffness + damping, real seconds),
// so a slash has wind up, weight, overshoot and a settle, the view lags a turn of the head, and walking sways the fist.
const KN = { hand: [.15, -.14, -.3], pole: [.5, -.55, .35], tip: [-.3, .5, -.8], up: [.15, .2, .97], roll: 0, fo: [0, 0, 0], f: 6.5, z: .62, fs: 10, zs: .62, sway: [.02, .015], edge: 1, reach: .5 };
const KNS = { // swings: [t 0..1, fist offset (m, camera space), blade direction]; slash A right to left, B backhand left to right, stab = draw back and thrust
  a: [[0, [0, 0, 0], null], [.12, [.05, .05, .03], [.6, .7, -.35]], [.34, [-.22, .02, -.12], [-.95, -.1, -.35]], [.46, [-.2, -.01, -.08], [-.8, -.35, -.45]], [1, [0, 0, 0], null, 1]],
  b: [[0, [0, 0, 0], null], [.12, [-.11, .05, .0], [-.8, .55, -.25]], [.34, [.06, -.02, -.06], [.8, -.1, -.6]], [.46, [.05, -.04, -.02], [.6, -.3, -.7]], [1, [0, 0, 0], null, 1]],
  s: [[0, [0, 0, 0], null], [.22, [.03, .015, .07], [-.15, .35, -1]], [.38, [-.05, .04, -.2], [-.05, .12, -1]], [.5, [-.04, .03, -.16], [-.05, .1, -1]], [1, [0, 0, 0], null, 1]]
};
const knA = new V3(), knB = new V3(), knC = new V3(), knT = new V3(), knU = new V3(), knQ = new THREE.Quaternion(), knQ2 = new THREE.Quaternion(), knM = new THREE.Matrix4();
function knSwing(keys, t, outP, outT) {
  outP.set(0, 0, 0); outT.fromArray(KN.tip).normalize();
  for (let i = 0; i < keys.length - 1; i++) { const [t0, h0, d0] = keys[i], [t1, h1, d1] = keys[i + 1]; if (t < t0 || t > t1) continue;
    let k = (t - t0) / (t1 - t0); if (keys[i + 1][3]) k = k * k * (3 - 2 * k); // linear, the return eased: it starts and lands softly: the target never stops at a key, the springs round it off (smoothstep per key made the fist halt between wind up and cut)
    outP.fromArray(h0).lerp(knA.fromArray(h1), k);
    knA.fromArray(d0 || KN.tip).normalize(); knB.fromArray(d1 || KN.tip).normalize(); outT.copy(knA).lerp(knB, k).normalize(); return; }
}
function buildKnifeM4() {
  const src = MODELS.sf_m4, o = THREE.SkeletonUtils.clone(src.scene), g = new THREE.Group(), h = new THREE.Group(); h.add(o); g.add(h);
  o.traverse((m) => { if (!m.isMesh) return; m.renderOrder = 5; m.frustumCulled = false; m.castShadow = false;
    if (m.material.name === 'Hand_D' || m.material.name === 'Glove_D') { m.material = m.material.clone(); if (m.material.name === 'Hand_D') { m.material.color.setHex(0x22343c).convertSRGBToLinear(); m.material.shininess = 4; if (m.material.specular) m.material.specular.setScalar(.04); } }
    else m.visible = false; }); // the rifle, magazine and rounds stay in the rifle model
  dressArms(o, /^(Hand_D|Glove_D)$/);
  const clip = src.animations.find((c) => c.name === 'Reload'), mixer = new THREE.AnimationMixer(o), idle = mixer.clipAction(clip); idle.timeScale = 0; idle.play(); mixer.update(0); h.updateMatrixWorld(true);
  const cam = o.getObjectByName('FPS_Camera_j_01'), cp = new V3().setFromMatrixPosition(cam.matrixWorld); h.rotation.y = Math.PI; h.position.set(cp.x, -cp.y - .02, cp.z - .12); g.updateMatrixWorld(true); // shoulders a little forward: the M4 arm is short for a one hand hold
  const B = (n) => o.getObjectByName(n), hand = B('RightHand_05'), at = (n) => hand.worldToLocal(B(n).getWorldPosition(new V3()));
  // grip frame in the hand: the handle runs across the fist (index knuckle to little finger), the blade leaves on the thumb side
  const chain = (f) => { const v = new V3(); let n = 0; hand.traverse((x) => { if (x.isBone && x.name.startsWith('RightHand' + f)) { v.add(at(x.name)); n++; } }); return v.multiplyScalar(1 / Math.max(1, n)); };
  const ci = chain('Index'), cm = chain('Middle'), cr = chain('Ring'), cpk = chain('Pinky'), th = at('RightHandThumb3_08');
  // the curled fingers circle the handle: its centre sits inside the curl, toward the thumb (palm side) and back toward the knuckles
  const fist = new V3().add(ci).add(cm).add(cr).add(cpk).multiplyScalar(.25), palm = new V3().subVectors(th, fist).normalize(); fist.addScaledVector(palm, 1.5).addScaledVector(cm.clone().normalize(), -1.5);
  const bx = new V3().subVectors(ci, cpk).normalize(), by = new V3(0, -1, 0); by.addScaledVector(bx, -by.dot(bx)).normalize(); const bz = new V3().crossVectors(bx, by);
  const holder = new THREE.Group(); holder.position.copy(fist); holder.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(bx, by, bz)); hand.add(holder);
  const ws = hand.getWorldScale(new V3()).x, roll = new THREE.Group(); roll.scale.setScalar(1 / ws); holder.add(roll);
  const len = KNIFE.len, gm = gunModel(KNIFE, len); gm.position.set(-KNIFE.grip * len, (gm.userData.h || 0) / 2, 0); gm.traverse((m) => { if (m.isMesh) m.renderOrder = 5; }); roll.add(gm);
  const muzzle = new THREE.Object3D(); muzzle.position.set(len * (1 - KNIFE.grip), 0, 0); roll.add(muzzle);
  const actions = { Idle: idle };
  g.userData = { muzzle, base: new V3(0, 0, 0), mixer, actions, flash: .01, knife2: true, hideL: B('LeftArm_026'), kb: { up: B('RightArm_03'), lo: B('RightForeArm_04'), hand }, holder, roll, fistL: fist.clone() };
  return g;
}
function knifePose2(g, dt) {
  const u = g.userData, b = u.kb, root = g.children[0];
  if (!u.q0) u.q0 = [b.up, b.lo, b.hand].map((x) => x.quaternion.clone()); else [b.up, b.lo, b.hand].forEach((x, i) => x.quaternion.copy(u.q0[i])); // IK from the same rest pose every frame (the paused idle does not reset the bones): solving from last frame's arm made it jump between solutions
  if (!u.r0) { u.r0 = root.position.clone(); g.updateMatrixWorld(true); u.sh0 = camera.worldToLocal(b.up.getWorldPosition(new V3())); } const tt = L ? L.time : 0; if (!u.ks) u.ks = { p: new V3().fromArray(KN.hand), v: new V3(), t: new V3().fromArray(KN.tip).normalize(), tv: new V3(), e: new V3().fromArray(KN.up).normalize(), ev: new V3(), yaw: P.yaw, pitch: P.pitch };
  const k = u.ks;
  // a new strike restarts the picture: the hit window (slashT .3 s, stabT .55 s) is shorter than the motion, which ends with a slow return
  if (P.slashT > (k.sl || 0) + .05) { k.aK = P.slashB ? 'b' : 'a'; k.aT = 0; k.aD = .55; } if (P.stabT > (k.st || 0) + .05) { k.aK = 's'; k.aT = 0; k.aD = .8; } k.sl = P.slashT; k.st = P.stabT;
  if (k.aK) { k.aT += dt; if (k.aT >= k.aD) k.aK = null; }
  const swing = !!k.aK;
  if (swing) knSwing(KNS[k.aK], k.aT / k.aD, knC, knT); else { knC.set(0, 0, 0); knT.fromArray(KN.tip).normalize(); }
  // target fist: rest pose + swing + breathing + walk sway + the lag of a turning head (the arm is mass, the camera is not)
  let dy = P.yaw - k.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); const dp = P.pitch - k.pitch; k.yaw = P.yaw; k.pitch = P.pitch; const idt = 1 / Math.max(dt, 1e-3), lp = 1 - Math.exp(-dt * 14); k.yr = (k.yr || 0) + (clamp(dy * idt, -6, 6) - (k.yr || 0)) * lp; k.pr = (k.pr || 0) + (clamp(dp * idt, -6, 6) - (k.pr || 0)) * lp;
  knC.x += KN.hand[0]; // the knife stays still on screen: it moves only when it strikes (no breathing, walk sway or turn lag)
  knC.y += KN.hand[1];
  knC.z += KN.hand[2];
  const f = swing ? KN.fs : KN.f, z = swing ? KN.zs : KN.z, w = 2 * Math.PI * f, kk = w * w, cc = 2 * z * w, n = Math.max(1, Math.ceil(dt * 240)), h = Math.min(dt, .1) / n;
  // the edge leads the cut: blade "up" turns against the fist's velocity while it moves fast
  knU.fromArray(KN.up).normalize(); // the wrist keeps its roll: turning the edge from velocity made the blade wobble after every cut
  for (let i = 0; i < n; i++) {
    k.v.addScaledVector(knA.subVectors(knC, k.p).multiplyScalar(kk).addScaledVector(k.v, -cc), h); k.p.addScaledVector(k.v, h);
    const wq = w * .95, kq = wq * wq, cq = 2 * .9 * wq; // wrist: a little softer than the arm and well damped, no ringing
    k.tv.addScaledVector(knA.subVectors(knT, k.t).multiplyScalar(kq).addScaledVector(k.tv, -cq), h); k.t.addScaledVector(k.tv, h).normalize();
    k.ev.addScaledVector(knA.subVectors(knU, k.e).multiplyScalar(kq * .6).addScaledVector(k.ev, -cq * .8), h); k.e.addScaledVector(k.ev, h).normalize();
  }
  // blade frame in camera space -> world; holder (fixed in the fist) must take it, so the hand turns by holder^-1
  knB.copy(k.e).addScaledVector(k.t, -k.e.dot(k.t)).normalize(); knA.crossVectors(k.t, knB);
  knQ.setFromRotationMatrix(knM.makeBasis(k.t, knB, knA)); knQ.premultiply(camera.getWorldQuaternion(knQ2)); // blade world orientation
  u.roll.rotation.set(KN.roll, 0, 0); u.roll.updateMatrix();
  knQ2.copy(u.holder.quaternion).multiply(u.roll.quaternion).invert(); const handQ = knQ.clone().multiply(knQ2); // hand world orientation
  // place the hand so the fist lands on the target: hand target = fist target - (fist offset turned by the hand)
  g.updateWorldMatrix(true, true); const ws = b.hand.getWorldScale(knA).x; knB.copy(u.fistL).multiplyScalar(ws).applyQuaternion(handQ);
  { const d = knA.subVectors(k.p, u.sh0), ex = d.length() - KN.reach; root.position.copy(u.r0); if (ex > 0) root.position.addScaledVector(d.normalize(), Math.min(ex, .14)); g.updateMatrixWorld(true); } // past arm's length the shoulder follows: the body turns into a cut and lunges into a stab
  knC.copy(k.p).add(new V3().fromArray(KN.fo)); camera.localToWorld(knC); knC.sub(knB);
  knA.fromArray(KN.pole); camera.localToWorld(knA); ik2(b.up, b.lo, b.hand, knC, knA);
  b.hand.parent.getWorldQuaternion(knQ2); b.hand.quaternion.copy(knQ2.invert().multiply(handQ)); b.hand.updateMatrixWorld(true);
}

function buildViewModels() {
  RIFLE_VM = MODELS.sf_m4 ? buildSfVM('sf_m4', .11) : buildFpsVM('fps_akm', [-11, 5.4, -2.9], [12.4, 1.41, 1.72], 'Root', .11);
  PISTOL_VM = MODELS.sfw_W_glock ? buildSfwVM('glock') : buildFpsVM('fps_glock', [-9.5, 3.9, .6], [5.52, 1.75, 3.66], 'Root', .08);
  [RIFLE_VM, PISTOL_VM].forEach((g) => { vm.add(g); g.visible = false; });
  MODELS.knife = { scene: (() => { const k = new THREE.Group(); k.add(knifeMesh()); return k; })(), animations: [] };
  if (MODELS.sf_m4) { KNIFE_VM = buildKnifeM4(); vm.add(KNIFE_VM); KNIFE_VM.visible = false; } // the M4 arms hold the knife (posed by knifePose2)
  else { KNIFE_VM = buildFpsVM('fps_glock', [-9.5, 3.9, .6], null, 'Root', .01, Object.assign({ refLen: .186, refGrip: .25 }, KNIFE)); vm.add(KNIFE_VM); KNIFE_VM.visible = false;
    KNIFE_VM.userData.knife = true; } // old rig fallback: right fist holds the knife, the free left hand hangs low on the left (posed in knifePose)
  WEAPONS[0].vm = RIFLE_VM; WEAPONS[1].vm = PISTOL_VM; WEAPONS[2].vm = KNIFE_VM; GUNS.ak.vm = RIFLE_VM; GUNS.glock.vm = PISTOL_VM; GUNS.glock.vmSf = PISTOL_VM; GUNS.ak.vmSf = RIFLE_VM;
}
const SF_ARMS = {}; // weapons without a pack of their own, held by the M4 arms (none now: their right hand hung under the stock)
function gunVM(key) { // first person model for a catalogue weapon, built on first use
  const g = GUNS[key]; if (g.vmSf) return g.vmSf;
  if (SF_ARMS[key] && MODELS.sf_m4 && MODELS[g.model]) { g.vmSf = buildSfVM('sf_m4', .14, key); vm.add(g.vmSf); g.vmSf.visible = false; return g.vmSf; }
  if (SFW[key]) { if (MODELS['sfw_' + SFW[key].f]) { g.vmSf = buildSfwVM(key); vm.add(g.vmSf); g.vmSf.visible = false; return g.vmSf; } sfwLoad(key); if (MODELS.sf_m4 && MODELS[g.model]) { if (!g.vmTmp) { g.vmTmp = buildSfVM('sf_m4', .14, key); vm.add(g.vmTmp); g.vmTmp.visible = false; } return g.vmTmp; } } // animated pack loads in the background; the M4 arms hold the gun until then (never the old black rig)
  if (g.vm) return g.vm;
  const pistol = g.cls === 's';
  g.vm = pistol ? buildFpsVM('fps_glock', [-9.5, 3.9, .6], null, 'Root', .09, Object.assign({ refLen: .186, refGrip: .25 }, g))
    : buildFpsVM('fps_akm', [-11, 5.4, -2.9], null, 'Root', g.pellets ? .14 : .11, Object.assign({ refLen: .88, refGrip: .36 }, g));
  vm.add(g.vm); g.vm.visible = false; return g.vm;
}
export { KN, KNIFE_VM, KNS, KP, KSW, PISTOL_VM, RIFLE_VM, SFW, SF_ARMS, adsFov, adsPose, buildViewModels, flash, gunLight, gunModel, gunVM, knifePose, knifePose2, sfwLoad, vm, vmPlay };
