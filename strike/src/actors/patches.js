// Ukrainian insignia sewn on the fighters: flag, unit patch, callsign tape, back panel. Each patch is a small skinned mesh laid on the clothes of the bind pose, so it moves with the body.
import { V3, seededRnd } from '../core/math.js';
import { canvasTex } from '../engine/assets.js';
const CALLS = ['КОЗАК', 'СОКІЛ', 'ВОВК', 'ХМАРА', 'ЯСТРУБ', 'ДЖУРА', 'ГРІМ', 'БАРС'];
const S = 1024, CELL = { flag: [0, 0, 384, 256], unit: [400, 0, 256, 256], back: [0, 272, 640, 224] };
CALLS.forEach((c, i) => { CELL['c' + i] = [i % 2 * 330, 512 + (i >> 1) * 112, 320, 100]; });
let MAT = null; const CACHE = {}; let nth = 0;
function trident(g, x, y, h, col) { // simplified state trident, symmetric around x
  const k = h / 100; g.save(); g.translate(x, y); g.scale(k, k); g.strokeStyle = col; g.lineWidth = 7; g.lineJoin = g.lineCap = 'round';
  for (const s of [1, -1]) { g.beginPath(); g.moveTo(s * 34, -46); g.lineTo(s * 34, 24); g.lineTo(s * 10, 24); g.moveTo(s * 34, -46); g.quadraticCurveTo(s * 17, -30, s * 16, -6); g.quadraticCurveTo(s * 15, 6, s * 24, 7); g.moveTo(s * 34, 7); g.lineTo(s * 12, 7); g.moveTo(0, -48); g.quadraticCurveTo(s * 8, -26, s * 5, -6); g.quadraticCurveTo(s * 2, 16, s * 13, 34); g.quadraticCurveTo(s * 8, 44, 0, 50); g.stroke(); }
  g.restore();
}
function patchMat() {
  if (MAT) return MAT;
  const t = canvasTex(S, S, (g) => { const R = seededRnd(24);
    const box = (n, bg, edge) => { const [x, y, w, h] = CELL[n]; g.fillStyle = edge; g.fillRect(x, y, w, h); g.fillStyle = bg; g.fillRect(x + 9, y + 9, w - 18, h - 18); return [x, y, w, h]; };
    { const [x, y, w, h] = box('flag', '#0b58b4', '#1b1d1c'); g.fillStyle = '#e9c21a'; g.fillRect(x + 9, y + h / 2, w - 18, h / 2 - 9); }
    { const [x, y, w] = CELL.unit, r = w / 2; g.beginPath(); g.arc(x + r, y + r, r - 2, 0, 7); g.fillStyle = '#c9a227'; g.fill(); g.beginPath(); g.arc(x + r, y + r, r - 13, 0, 7); g.fillStyle = '#14284e'; g.fill(); trident(g, x + r, y + r - 14, 128, '#e9c21a'); g.fillStyle = '#e9c21a'; g.font = '800 30px Montserrat, Arial, sans-serif'; g.textAlign = 'center'; g.fillText('MGROUP', x + r, y + w - 36); }
    { const [x, y, w, h] = box('back', '#23291f', '#15180f'); g.fillStyle = '#e8ead9'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '900 104px Montserrat, Arial, sans-serif'; g.fillText('УКРАЇНА', x + w / 2, y + h * .42, w - 50); g.fillStyle = '#0b58b4'; g.fillRect(x + 40, y + h - 58, w - 80, 16); g.fillStyle = '#e9c21a'; g.fillRect(x + 40, y + h - 42, w - 80, 16); }
    CALLS.forEach((c, i) => { const [x, y, w, h] = box('c' + i, '#39402c', '#20241a'); g.fillStyle = '#0b58b4'; g.fillRect(x + 18, y + 26, 62, 24); g.fillStyle = '#e9c21a'; g.fillRect(x + 18, y + 50, 62, 24); g.fillStyle = '#e3e2c8'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '800 50px Montserrat, Arial, sans-serif'; g.fillText(c, x + 198, y + h / 2 + 3, 212); });
    for (let i = 0; i < 52000; i++) { g.fillStyle = R() < .55 ? 'rgba(0,0,0,.13)' : 'rgba(255,255,255,.09)'; g.fillRect(R() * S, R() * S, 1, 3 + R() * 4); } // threads
    for (let i = 0; i < 60; i++) { const x = R() * S, y = R() * S, q = 14 + R() * 50, gr = g.createRadialGradient(x, y, 0, x, y, q); gr.addColorStop(0, 'rgba(70,60,44,.22)'); gr.addColorStop(1, 'rgba(70,60,44,0)'); g.globalCompositeOperation = 'source-atop'; g.fillStyle = gr; g.fillRect(x - q, y - q, q * 2, q * 2); g.globalCompositeOperation = 'source-over'; } });
  t.anisotropy = 8; return (MAT = new THREE.MeshStandardMaterial({ map: t, roughness: .95, metalness: 0, skinning: true, alphaTest: .5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide }));
}
function measure(body, key) { // where each patch lies on the clothes of this model (bind pose), once per model
  const meshes = []; body.traverse((m) => { if (m.isSkinnedMesh) meshes.push(m); }); if (!meshes.length) return [];
  const inv = new THREE.Matrix4(), bp = {}; for (const m of meshes) m.skeleton.bones.forEach((b, i) => { if (!bp[b.name]) bp[b.name] = new V3().setFromMatrixPosition(inv.copy(m.skeleton.boneInverses[i]).invert()); });
  const q = (n) => bp['Bip01_' + n], head = q('Head'), pel = q('Pelvis'), ru = q('R_UpperArm'), lu = q('L_UpperArm'), rf = q('R_Forearm'), lf = q('L_Forearm'), foot = q('R_Foot'), sp = q('Spine2') || q('Spine1'); if (!head || !pel || !ru || !lu || !rf || !lf || !foot || !sp) return [];
  const up = head.clone().sub(pel).normalize(), right = ru.clone().sub(lu).normalize(), fw = up.clone().cross(right).normalize(), u = head.clone().sub(foot).dot(up) / 1.5; // u: one metre in model units
  const tri = []; meshes.forEach((m, mi) => { const g = m.geometry, p = g.attributes.position, ix = g.index, n = ix ? ix.count : p.count, v = []; for (let i = 0; i < p.count; i++) v.push(new V3().fromBufferAttribute(p, i).applyMatrix4(m.bindMatrix)); for (let i = 0; i < n; i += 3) { const a = ix ? ix.getX(i) : i, b = ix ? ix.getX(i + 1) : i + 1, c = ix ? ix.getX(i + 2) : i + 2; const t = [v[a], v[b], v[c], mi]; t.v = [a, b, c]; tri.push(t); } });
  const ray = new THREE.Ray(), hitV = new V3(), out = [];
  const arm = (a, b, s) => { const ax = b.clone().sub(a), l = ax.length(), at = key.startsWith('rb_mil') ? .32 : .46; ax.normalize(); const n = right.clone().multiplyScalar(s).add(up.clone().multiplyScalar(.9)); n.addScaledVector(ax, -n.dot(ax)).normalize(); return { c: a.clone().addScaledVector(ax, l * at), n, p: ax.clone().negate() }; };
  const chest = sp.clone().lerp(ru.clone().add(lu).multiplyScalar(.5), .35);
  const spots = [Object.assign(arm(ru, rf, 1), { cell: 'flag', w: .092, h: .061 }), Object.assign(arm(lu, lf, -1), { cell: 'unit', w: .082, h: .082 }),
    { c: chest.clone().addScaledVector(right, -.075 * u).addScaledVector(up, .035 * u), n: fw, p: up, cell: 'call', w: .125, h: .039 }, { c: chest.clone().addScaledVector(right, .085 * u).addScaledVector(up, .035 * u), n: fw, p: up, cell: 'flag', w: .066, h: .044 },
    { c: chest.clone().addScaledVector(up, .02 * u), n: fw.clone().negate(), p: up, cell: 'back', w: key.startsWith('rb_mil') ? .17 : .27, h: key.startsWith('rb_mil') ? .06 : .095 }];
  for (const s of spots) {
    const sx = s.p.clone().cross(s.n).normalize(), W = s.w * u, H = s.h * u, NX = 6, NY = 4, near = tri.filter((t) => t[0].distanceTo(s.c) < Math.max(W, H) + .3 * u), dep = [], face = []; let who = null;
    for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) {
      ray.origin.copy(s.c).addScaledVector(sx, (i / NX - .5) * W).addScaledVector(s.p, (.5 - j / NY) * H).addScaledVector(s.n, .45 * u); ray.direction.copy(s.n).negate(); let best = 1e9, bt = null;
      for (const t of near) if (ray.intersectTriangle(t[0], t[1], t[2], false, hitV)) { const d = hitV.distanceTo(ray.origin); if (d < best) { best = d; bt = t; } }
      dep.push(best); face.push(bt); if (i === NX / 2 && j === NY / 2) who = bt;
    }
    if (!who) continue; const mid = dep.filter((d) => d < 1e8).sort((a, b) => a - b), flat = s.cell === 'back' || s.cell === 'call' || s.w < .08, med = mid[flat ? mid.length * .15 | 0 : mid.length >> 1], tol = s.cell === 'flag' && s.w > .08 || s.cell === 'unit' ? .025 * u : .012 * u, pos = [], nor = [], ui = [], si = [], sw = [], idx = [];
    const own = meshes[who[3]].skeleton.bones.map((x) => x.name), bc = new V3();
    const skin = ([t], p) => { // bone weights of the cloth under this point, in the numbering of the patch's own skeleton
      const m = meshes[t[3]], A = m.geometry.attributes.skinIndex, Q = m.geometry.attributes.skinWeight, acc = {}; THREE.Triangle.getBarycoord(p, t[0], t[1], t[2], bc);
      t.v.forEach((v, n) => { const w = Math.max(0, [bc.x, bc.y, bc.z][n]); ['X', 'Y', 'Z', 'W'].forEach((c) => { const x = own.indexOf(m.skeleton.bones[A['get' + c](v)].name), q = Q['get' + c](v) * w; if (x >= 0 && q > 0) acc[x] = (acc[x] || 0) + q; }); });
      const top = Object.entries(acc).sort((x, y) => y[1] - x[1]).slice(0, 4), sum = top.reduce((x, y) => x + y[1], 0) || 1; while (top.length < 4) top.push([0, 0]); return [top.map((x) => +x[0]), top.map((x) => x[1] / sum)];
    };
    for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) { const d = Math.max(med - tol, Math.min(med + tol, dep[j * (NX + 1) + i])) - .004 * u, p = s.c.clone().addScaledVector(sx, (i / NX - .5) * W).addScaledVector(s.p, (.5 - j / NY) * H).addScaledVector(s.n, .45 * u - d);
      const [wi, ww] = flat ? skin([who], p) : skin([face[j * (NX + 1) + i] || who], p);
      pos.push(p.x, p.y, p.z); nor.push(s.n.x, s.n.y, s.n.z); ui.push(i / NX, j / NY); si.push(...wi); sw.push(...ww);
      if (i < NX && j < NY) { const a = j * (NX + 1) + i, b = a + NX + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); } }
    out.push({ mi: who[3], cell: s.cell, pos, nor, ui, si, sw, idx });
  }
  return out;
}
export function addPatches(key, body) {
  const spec = CACHE[key] || (CACHE[key] = { list: measure(body, key), geo: {} }), meshes = [], call = 'c' + nth++ % CALLS.length; body.traverse((m) => { if (m.isSkinnedMesh) meshes.push(m); });
  spec.list.forEach((s, k) => {
    const cell = s.cell === 'call' ? call : s.cell, id = k + cell;
    if (!spec.geo[id]) { const [x, y, w, h] = CELL[cell], g = new THREE.BufferGeometry(), uv = []; for (let i = 0; i < s.ui.length; i += 2) uv.push((x + 1 + s.ui[i] * (w - 2)) / S, 1 - (y + 1 + s.ui[i + 1] * (h - 2)) / S);
      g.setAttribute('position', new THREE.Float32BufferAttribute(s.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(s.nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(s.si, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(s.sw, 4)); g.setIndex(s.idx); g.computeVertexNormals(); spec.geo[id] = g; }
    const m = new THREE.SkinnedMesh(spec.geo[id], patchMat()); m.name = 'patch'; m.frustumCulled = false; m.receiveShadow = true; meshes[s.mi].parent.add(m); m.bind(meshes[s.mi].skeleton, new THREE.Matrix4());
  });
}
