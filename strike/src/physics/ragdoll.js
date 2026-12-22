import './nav.js'; // keeps evaluation order
import { V3, clamp, rnd } from '../core/math.js';
import { L, levelGroup, solids } from '../core/state.js';
import { walkAt } from './nav.js';

const DQ = new THREE.Quaternion(), DQ2 = new THREE.Quaternion(), DQ3 = new THREE.Quaternion(), DAX = new V3(), DAX2 = new V3(), AX_Y = new V3(0, 1, 0);
function deathFrom(r, x, z) { // fall away from the shooter (a bit to a side), never into a wall
  const o = r.o, px = o.position.x, pz = o.position.z;
  let a = x == null ? Math.random() * Math.PI * 2 : Math.atan2(px - x, pz - z) + rnd(-.45, .45);
  for (const da of [0, .6, -.6, 1.2, -1.2, 1.9, -1.9, Math.PI]) {
    const b = a + da; let ok = true;
    for (const d of [.5, 1, 1.6]) if (!walkAt(px + Math.sin(b) * d, pz + Math.cos(b) * d)) { ok = false; break; }
    if (ok) { a = b; break; }
  }
  r.die = { a, yaw: o.rotation.y, roll: rnd(-.4, .4), twist: rnd(-.5, .5) };
}
function deathPose(r) {
  const t = r.animT, d = r.die || (r.die = { a: r.o.rotation.y + Math.PI, yaw: r.o.rotation.y, roll: 0, twist: 0 });
  const p = clamp((t - .14) / .5, 0, 1); let th = p * p * 1.5; // gravity: slow start, fast end
  if (t > .64) { const s2 = t - .64; th -= .16 * Math.sin(s2 * 15) * Math.exp(-s2 * 7); } // impact bounce
  DAX.set(Math.cos(d.a), 0, -Math.sin(d.a)); DQ.setFromAxisAngle(DAX, th);
  DAX2.set(Math.sin(d.a), 0, Math.cos(d.a)); DQ3.setFromAxisAngle(DAX2, d.roll * p);
  DQ2.setFromAxisAngle(AX_Y, d.yaw + d.twist * p);
  r.o.quaternion.copy(DQ).multiply(DQ3).multiply(DQ2);
}
function deathReset(r) { if (r.die) { r.die = null; r.o.rotation.set(0, r.o.rotation.y, 0); } }
/* ================= RAGDOLL (own Verlet solver) =================
   On death a Rocketbox body turns into 15 point masses on its joints, held by bone-length constraints, a braced
   torso and range limits for elbows, knees and the spine. It falls under gravity with the hit impulse, collides with
   the floor, props and walls, rubs on the ground and goes to sleep when still. Bones are posed from the points every
   frame (segment direction for limbs, two-axis frames for the pelvis and the chest). The weapon drops on its own. */
const RAG_BONES = ['Bip01_Pelvis', 'Bip01_Spine2', 'Bip01_Head', 'Bip01_R_UpperArm', 'Bip01_R_Forearm', 'Bip01_R_Hand', 'Bip01_L_UpperArm', 'Bip01_L_Forearm', 'Bip01_L_Hand', 'Bip01_R_Thigh', 'Bip01_R_Calf', 'Bip01_R_Foot', 'Bip01_L_Thigh', 'Bip01_L_Calf', 'Bip01_L_Foot'];
const RAG_G = 9.81; // bodies fall with real gravity (the player's jump uses a snappier 17)
const RAG_R = [.13, .15, .12, .07, .06, .06, .07, .06, .06, .08, .07, .06, .08, .07, .06]; // collision radius per point
const RAG_M = [3, 3, 1.2, 1, .7, .4, 1, .7, .4, 1.6, 1, .5, 1.6, 1, .5]; // relative masses
// segments posed by direction: [bone point, child point]
const RAG_SEG = [[3, 4], [4, 5], [6, 7], [7, 8], [9, 10], [10, 11], [12, 13], [13, 14]];
const ragV = new V3(), ragV2 = new V3(), ragV3 = new V3(), ragQ = new THREE.Quaternion(), ragQ2 = new THREE.Quaternion(), ragM = new THREE.Matrix4();
function ragFrame(out, a, b, l, r) { // orthonormal frame: up = a->b, side = l->r
  const up = ragV.subVectors(b, a).normalize(), sd = ragV2.subVectors(r, l); sd.addScaledVector(up, -sd.dot(up)).normalize(); const fw = ragV3.crossVectors(sd, up).normalize();
  ragM.makeBasis(sd, up, fw); return out.setFromRotationMatrix(ragM);
}
function ragStart(r) {
  const body = r.o.children[0], bones = RAG_BONES.map((n) => body.getObjectByName(n));
  if (bones.some((b) => !b)) return null;
  r.o.updateMatrixWorld(true);
  const pts = bones.map((b) => b.getWorldPosition(new V3())), d = r.die || { a: r.o.rotation.y + Math.PI };
  const dir = new V3(Math.sin(d.a), 0, Math.cos(d.a)), face = new V3(Math.sin(r.o.rotation.y), 0, Math.cos(r.o.rotation.y));
  const blast = r.dieUp > 0, spd = (r.diePush || rnd(.4, .9)) * (r.dieHead ? 1.25 : 1), dt0 = 1 / 120; // a bullet does not throw a body, it drops; a blast does
  // impulse: the upper body takes the hit, the pelvis less, legs buckle forward at the knees
  const kick = [.55, 1, r.dieHead ? 1.6 : 1, .9, .9, .9, .9, .9, .9, .25, .35, .1, .25, .35, .1];
  const prev = pts.map((q, i) => { const v = dir.clone().multiplyScalar(spd * (blast ? .8 + kick[i] * .3 : kick[i])); if (!blast && (i === 10 || i === 13)) v.addScaledVector(face, .9); v.y = blast ? r.dieUp * rnd(.8, 1.1) : i < 9 ? -.4 : 0; return q.clone().addScaledVector(v, -dt0); });
  const C = [], dist = (a, b) => pts[a].distanceTo(pts[b]);
  const rod = (a, b, k) => C.push([a, b, dist(a, b), dist(a, b), k == null ? 1 : k]);
  const range = (a, b, lo, hi, k) => { const L0 = dist(a, b); C.push([a, b, L0 * lo, L0 * hi, k == null ? 1 : k]); };
  // torso: chest box braced, pelvis box braced, spine bends within limits
  [[1, 2], [1, 3], [1, 6], [3, 6], [2, 3], [2, 6], [0, 9], [0, 12], [9, 12]].forEach(([a, b]) => rod(a, b));
  rod(0, 1); range(3, 9, .8, 1.06, .6); range(6, 12, .8, 1.06, .6); range(3, 12, .85, 1.06, .6); range(6, 9, .85, 1.06, .6); range(2, 0, .82, 1.02, .5);
  // limbs: bones are rods; elbows and knees can bend but not fold through
  [[3, 4], [4, 5], [6, 7], [7, 8], [9, 10], [10, 11], [12, 13], [13, 14]].forEach(([a, b]) => rod(a, b));
  const lim = (a, m, b, lo) => { const L0 = dist(a, m) + dist(m, b); C.push([a, b, L0 * lo, L0 * .999, 1]); };
  lim(3, 4, 5, .3); lim(6, 7, 8, .3); lim(9, 10, 11, .5); lim(12, 13, 14, .5);
  range(10, 1, .45, 9, .5); range(13, 1, .45, 9, .5); range(5, 0, .2, 9, .4); range(8, 0, .2, 9, .4); // knees / hands do not sink into the torso
  // rest orientations for the posing step
  const F0p = ragFrame(new THREE.Quaternion(), pts[0], pts[1], pts[12], pts[9]), F0c = ragFrame(new THREE.Quaternion(), pts[1], pts[2], pts[6], pts[3]);
  const wq = bones.map((b) => b.getWorldQuaternion(new THREE.Quaternion()));
  const rest = { p: F0p.clone().invert().multiply(wq[0]), c: F0c.clone().invert().multiply(wq[1]), seg: RAG_SEG.map(([a, b]) => ({ d: pts[b].clone().sub(pts[a]).normalize(), q: wq[a].clone() })) };
  // the weapon leaves the hands: two points along its barrel
  let gun = null;
  if (r.gun && r.gun.visible && r.gun.parent) {
    const g = r.gun; g.updateMatrixWorld(true); levelGroup.attach(g); const half = Math.max(.12, (r.glen || .5) / 2);
    const a = new V3(0, 0, -half).applyMatrix4(g.matrixWorld), b = new V3(0, 0, half).applyMatrix4(g.matrixWorld), q0 = g.quaternion.clone();
    const v = dir.clone().multiplyScalar(spd * .8).add(face.clone().multiplyScalar(.6)); v.y = blast ? r.dieUp : .6;
    gun = { g, p: [a, b], o: [a.clone().addScaledVector(v, -dt0), b.clone().addScaledVector(v, -dt0 * .6)], L: half * 2, q0, d0: b.clone().sub(a).normalize(), mid: new V3() };
  }
  return { bones, p: pts, o: prev, C, rest, acc: 0, t: 0, still: 0, sleep: false, y0: r.o.position.y, gun };
}
function ragCollide(p, o, rad) { // floor, prop tops and walls (solids are boxes from the floor up to h)
  let ground = false;
  if (p.y < rad) { p.y = rad; ground = true; }
  for (let i = 0; i < solids.length; i++) {
    const b = solids[i]; if (p.y - rad >= b.h || (b.y0 && p.y + rad < b.y0) || p.x < b.minx - rad || p.x > b.maxx + rad || p.z < b.minz - rad || p.z > b.maxz + rad) continue;
    if (o.y - rad >= b.h - .03 && p.x > b.minx - rad * .5 && p.x < b.maxx + rad * .5 && p.z > b.minz - rad * .5 && p.z < b.maxz + rad * .5) { p.y = b.h + rad; ground = true; continue; } // landed on top
    const cx = clamp(p.x, b.minx, b.maxx), cz = clamp(p.z, b.minz, b.maxz); let dx = p.x - cx, dz = p.z - cz, d2 = dx * dx + dz * dz;
    if (d2 > rad * rad) continue;
    if (d2 < 1e-8) { const ox = Math.min(p.x - b.minx, b.maxx - p.x), oz = Math.min(p.z - b.minz, b.maxz - p.z); if (ox < oz) p.x = p.x - b.minx < b.maxx - p.x ? b.minx - rad : b.maxx + rad; else p.z = p.z - b.minz < b.maxz - p.z ? b.minz - rad : b.maxz + rad; }
    else { const d = Math.sqrt(d2), k = (rad - d) / d; p.x += dx * k; p.z += dz * k; }
  }
  if (L.theme && L.theme.ceil && p.y > L.theme.wallH - rad) p.y = L.theme.wallH - rad;
  return ground;
}
function ragStep(R, h) {
  const g = RAG_G * h * h, P_ = R.p, O = R.o; let motion = 0;
  for (let i = 0; i < P_.length; i++) { const p = P_[i], o = O[i]; const vx = (p.x - o.x) * .995, vy = (p.y - o.y) * .995, vz = (p.z - o.z) * .995; o.copy(p); p.x += vx; p.y += vy - g; p.z += vz; motion += vx * vx + vy * vy + vz * vz; }
  for (let it = 0; it < 8; it++) {
    for (const c of R.C) { const a = P_[c[0]], b = P_[c[1]]; ragV.subVectors(b, a); const d = ragV.length() || 1e-6; let t = d < c[2] ? c[2] : d > c[3] ? c[3] : d; if (t === d) continue;
      const wa = 1 / RAG_M[c[0]], wb = 1 / RAG_M[c[1]], k = c[4] * (d - t) / d / (wa + wb); a.addScaledVector(ragV, k * wa); b.addScaledVector(ragV, -k * wb); }
    for (let i = 0; i < P_.length; i++) if (ragCollide(P_[i], O[i], RAG_R[i]) && it === 7) { O[i].x += (P_[i].x - O[i].x) * .35; O[i].z += (P_[i].z - O[i].z) * .35; } // ground friction
  }
  const G = R.gun; if (G) {
    for (let i = 0; i < 2; i++) { const p = G.p[i], o = G.o[i]; const vx = (p.x - o.x) * .995, vy = (p.y - o.y) * .995, vz = (p.z - o.z) * .995; o.copy(p); p.x += vx; p.y += vy - g; p.z += vz; motion += vx * vx + vy * vy + vz * vz; }
    for (let it = 0; it < 4; it++) { ragV.subVectors(G.p[1], G.p[0]); const d = ragV.length() || 1e-6, k = (d - G.L) / d / 2; G.p[0].addScaledVector(ragV, k); G.p[1].addScaledVector(ragV, -k);
      for (let i = 0; i < 2; i++) if (ragCollide(G.p[i], G.o[i], .03) && it === 3) { G.o[i].x += (G.p[i].x - G.o[i].x) * .5; G.o[i].z += (G.p[i].z - G.o[i].z) * .5; } }
  }
  return motion;
}
function ragPose(r, R) {
  const P_ = R.p, sink = r.o.position.y - R.y0, B = R.bones;
  const put = (bone, wq) => { bone.parent.getWorldQuaternion(ragQ2); bone.quaternion.copy(ragQ2.invert().multiply(wq)); bone.updateMatrixWorld(true); };
  // pelvis: position and frame
  const pel = B[0]; ragV.copy(P_[0]); ragV.y += sink; pel.parent.updateMatrixWorld(true); pel.position.copy(pel.parent.worldToLocal(ragV));
  put(pel, ragFrame(ragQ, P_[0], P_[1], P_[12], P_[9]).multiply(R.rest.p));
  put(B[1], ragFrame(ragQ, P_[1], P_[2], P_[6], P_[3]).multiply(R.rest.c));
  RAG_SEG.forEach(([a, b], i) => { const s = R.rest.seg[i]; ragV.subVectors(P_[b], P_[a]).normalize(); ragQ.setFromUnitVectors(s.d, ragV).multiply(s.q); put(B[a], ragQ); });
  const G = R.gun; if (G) { G.mid.addVectors(G.p[0], G.p[1]).multiplyScalar(.5); G.g.position.copy(G.mid); G.g.position.y += sink; ragV.subVectors(G.p[1], G.p[0]).normalize(); G.g.quaternion.setFromUnitVectors(G.d0, ragV).multiply(G.q0); }
}
function ragTick(r, dt) {
  if (!r.rag) { r.rag = ragStart(r); if (!r.rag) { r.ragFail = true; return false; } }
  const R = r.rag; R.t += dt;
  if (!R.sleep) {
    R.acc = Math.min(R.acc + dt, .1); let m = 0, n = 0;
    while (R.acc >= 1 / 120) { R.acc -= 1 / 120; m += ragStep(R, 1 / 120); n++; }
    if (n) { R.still = m / n < 2e-7 ? R.still + dt : 0; if (R.still > .6 || R.t > 8) R.sleep = true; }
  }
  if (!R.sleep || R.lastSink !== r.o.position.y) { ragPose(r, R); R.lastSink = r.o.position.y; }
  return true;
}
function ragEnd(r) { // back to life (online respawn): weapon back to the hands, animation takes the bones again
  const R = r.rag; r.rag = null; r.ragFail = false; if (R && R.gun && R.gun.g) r.o.add(R.gun.g);
}
export { deathFrom, deathPose, deathReset, ragEnd, ragTick };
