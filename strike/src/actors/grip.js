// How a fighter holds each weapon: where the palms sit, how the wrists turn, how the fingers close, and what the gun does next to a wall.
import { V3, clamp } from '../core/math.js';
import { rayWorld } from '../physics/world.js';
// m: sh = stock in the shoulder, hip = carried low, pi = pistol in both hands. R / L: [place along the gun 0..1, height in cm from its middle, kind of grip]
export const HOLD = {
  ak: { m: 'sh', R: [.315, -5, 'pg'], L: [.66, 1.5, 'under'] }, ak74: { m: 'sh', R: [.305, -3.5, 'pg'], L: [.655, 2.5, 'under'] },
  sniper: { m: 'sh', R: [.36, 5, 'sw'], L: [.675, -1, 'vert'] }, lmg: { m: 'sh', R: [.3, -4, 'pg'], L: [.6, -5, 'vert'] },
  shotgun: { m: 'sh', R: [.27, 1.5, 'sw'], L: [.68, -1, 'under'] }, pump590: { m: 'sh', R: [.27, .5, 'sw'], L: [.62, 1, 'under'] }, double: { m: 'sh', R: [.31, 3.5, 'sw'], L: [.58, 4.5, 'under'] },
  autoshot: { m: 'sh', R: [.3, -5, 'pg'], L: [.66, -2.5, 'under'] }, m79: { m: 'sh', R: [.33, -1.5, 'sw'], L: [.72, -2.5, 'under'] },
  smg: { m: 'sh', out: .14, R: [.33, 3, 'pg'], L: [.8, 5, 'under'] }, smg2: { m: 'sh', R: [.4, 0, 'pg'], L: [.85, -4, 'vert'] }, mp5: { m: 'sh', R: [.38, -5, 'pg'], L: [.69, 2.5, 'under'] },
  sawedoff: { m: 'hip', at: [.75, -.17, .26], R: [.17, -1, 'sw'], L: [.7, -2.5, 'under'] }, flamer: { m: 'hip', at: [.95, -.26, .16], R: [.075, -5, 'pg'], L: [.52, 1, 'under'] },
  minigun: { m: 'hip', at: [1, -.27, .2], R: [.05, 8, 'pg'], L: [.3, 4, 'vert'] },
  glock: { m: 'pi', R: [.27, -2.5, 'pg'], L: [.3, -3.2, 'sup'] }, makarov: { m: 'pi', R: [.15, -2, 'pg'], L: [.18, -2.8, 'sup'] }, revolver: { m: 'pi', R: [.15, -2, 'pg'], L: [.19, -2.8, 'sup'] }
};
// directions for the right hand in gun space (barrel +Z, up +Y, the shooter's left +X); the left hand mirrors x. dir: wrist to knuckles, palm: out of the palm, r: half thickness of what is held
const KIND = {
  pg: { dir: [.2, -.12, .97], palm: [.97, 0, -.2], r: .018, curl: [62, 80, 45], trig: [30, 45, 25], thumb: 30 },
  sw: { dir: [.3, -.42, .86], palm: [.93, .3, -.16], r: .02, curl: [55, 72, 40], trig: [28, 40, 25], thumb: 34 },
  under: { dir: [.5, .16, .85], palm: [0, 1, -.15], r: .012, curl: [42, 48, 30], thumb: 18 },
  vert: { dir: [.22, .02, .97], palm: [.97, 0, -.22], r: .02, curl: [66, 80, 45], thumb: 34 },
  sup: { dir: [.38, -.2, .9], palm: [.9, .1, -.4], r: .034, curl: [48, 62, 36], thumb: 22 }
};
const RIGS = {}, q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion(), qp = new THREE.Quaternion(), m0 = new THREE.Matrix4(), D = new V3(), N = new V3(), X = new V3(), UPY = new V3(0, 1, 0);
const basis = (d, n, out) => out.setFromRotationMatrix(m0.makeBasis(d, n, X.crossVectors(d, n)));
function handRig(key, body) { // rest pose of both hands from the bind matrices, once per model
  if (RIGS[key]) return RIGS[key]; const B = {}, one = new V3();
  body.traverse((m) => { if (m.isSkinnedMesh) m.skeleton.bones.forEach((b, i) => { if (B[b.name]) return; const p = new V3(), q = new THREE.Quaternion(); new THREE.Matrix4().copy(m.skeleton.boneInverses[i]).invert().decompose(p, q, one); B[b.name] = { p, q }; }); });
  const rig = {};
  for (const s of ['R', 'L']) {
    const g = (n) => B['Bip01_' + s + '_' + n], h = g('Hand'); if (!h || !g('Finger1') || !g('Finger2') || !g('Finger4')) continue;
    const inv = h.q.clone().invert(), f = g('Finger2').p.clone().sub(h.p), len = f.length(); f.normalize(); const a = g('Finger1').p.clone().sub(g('Finger4').p), n = s === 'R' ? a.clone().cross(f).normalize() : f.clone().cross(a).normalize(), ax = f.clone().cross(n), fl = [];
    for (let j = 0; j < 5; j++) for (let k = 0; k < 3; k++) { const nm = 'Finger' + j + (k || ''), b = g(nm), pa = k ? g('Finger' + j + (k > 1 ? k - 1 : '')) : h; if (!b || !pa) continue;
      let axis = ax; if (!j) { const nx = g('Finger0' + (k < 2 ? k + 1 : k)), t = nx && nx !== b ? nx.p.clone().sub(b.p).normalize() : f; axis = t.clone().cross(n.clone().addScaledVector(f, .5)).normalize(); }
      fl.push({ name: 'Bip01_' + s + '_' + nm, j, k, rest: pa.q.clone().invert().multiply(b.q), axis: axis.clone().applyQuaternion(b.q.clone().invert()) }); }
    rig[s] = { len, inv: basis(f.applyQuaternion(inv), n.applyQuaternion(inv), new THREE.Quaternion()).invert(), fl };
  }
  return (RIGS[key] = rig);
}
export function gripInit(r, key, body) { const rig = handRig(key, body); r.grip = {}; for (const s of ['R', 'L']) if (rig[s]) r.grip[s] = { rig: rig[s], hand: body.getObjectByName('Bip01_' + s + '_Hand'), f: rig[s].fl.map((x) => ({ x, b: body.getObjectByName(x.name) })).filter((x) => x.b) }; }
export const gripPoint = (h, len, out) => out.set(0, h[1] / 100, (h[0] - .5) * len);
export function wristTarget(r, s, h, out) { // world place of the wrist so that the palm lies on the weapon
  const g = r.grip[s], k = KIND[h[2]], m = s === 'R' ? 1 : -1, sc = r.o.scale.x; r.gun.getWorldQuaternion(q0);
  D.set(k.dir[0] * m, k.dir[1], k.dir[2]).normalize(); N.set(k.palm[0] * m, k.palm[1], k.palm[2]); N.addScaledVector(D, -N.dot(D)).normalize(); D.applyQuaternion(q0); N.applyQuaternion(q0);
  g.want = basis(D, N, g.want || new THREE.Quaternion()).multiply(g.rig.inv);
  r.gun.localToWorld(gripPoint(h, r.glen, out)); return out.addScaledVector(D, -g.rig.len * .8 * sc).addScaledVector(N, -(k.r + .02) * sc);
}
export function closeHand(r, s, h) { // turn the wrist and close the fingers
  const g = r.grip[s], k = KIND[h[2]]; g.hand.parent.getWorldQuaternion(qp).invert(); g.hand.quaternion.copy(qp).multiply(g.want);
  for (const { x, b } of g.f) { const c = x.j ? (x.j === 1 && k.trig && s === 'R' ? k.trig : k.curl)[x.k] : k.thumb * (x.k ? 1 : .5); b.quaternion.copy(x.rest).multiply(q1.setFromAxisAngle(x.axis, c * Math.PI / 180)); }
  g.hand.updateMatrixWorld(true);
}
export function twist(b, a) { // turn a bone around the vertical on top of its animation (a still clip does not write the bone again, so remember the clean pose)
  if (!b) return; const u = b.userData; if (u.tw && b.quaternion.equals(u.tw)) b.quaternion.copy(u.clean); (u.clean = u.clean || new THREE.Quaternion()).copy(b.quaternion);
  b.parent.getWorldQuaternion(qp); q0.copy(qp).invert(); X.copy(UPY).applyQuaternion(q0); b.quaternion.premultiply(q1.setFromAxisAngle(X, a)); (u.tw = u.tw || new THREE.Quaternion()).copy(b.quaternion); b.updateMatrixWorld(true);
}
const wo = new V3(), wd = new V3();
export function wallAhead(r, y, reach, dt) { // free space in front of the chest, in metres (checked about 12 times a second)
  r.wallT = (r.wallT || 0) - dt; if (r.wallT > 0) return r.wallD; r.wallT = .08; const a = r.o.rotation.y; r.o.getWorldPosition(wo); wo.y += y; wd.set(Math.sin(a), 0, Math.cos(a)); wo.x -= Math.cos(a) * .12; wo.z += Math.sin(a) * .12; // along the right side, where the barrel is
  return (r.wallD = rayWorld(wo, wd, reach + .3, true).t);
}
export const upAngle = (free, len) => Math.acos(clamp(free / len, .1, 1)); // how far the barrel must rise to fit
