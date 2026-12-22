import '../actors/units.js'; // keeps evaluation order
import { V3, rnd, seededRnd, tmpV, tmpV2 } from '../core/math.js';
import { scene } from '../engine/renderer.js';
import { SPARK_TEX, canvasTex } from '../engine/assets.js';
import { hAt, rayWorld, shards } from '../physics/world.js';


/* ================= FX POOLS ================= */
const fxGroup = new THREE.Group(); scene.add(fxGroup);
const sparks = [];
for (let i = 0; i < 24; i++) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: SPARK_TEX, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })); s.visible = false; s.userData.t = 0; fxGroup.add(s); sparks.push(s); }
let sparkI = 0;
function spark(p, size, color) { const s = sparks[sparkI++ % sparks.length]; s.position.copy(p); s.scale.setScalar(size); s.material.color.setHex(color || 0xffffff); s.material.opacity = 1; s.visible = true; s.userData.t = .18; }
const HOLE_TEX = canvasTex(64, 64, (g, w, h) => { // bullet hole: dark core, torn rim, soft scorch, drawn for this game
  const R = seededRnd(41); let gr = g.createRadialGradient(32, 32, 0, 32, 32, 30); gr.addColorStop(0, 'rgba(20,18,16,.55)'); gr.addColorStop(.5, 'rgba(40,36,32,.25)'); gr.addColorStop(1, 'rgba(40,36,32,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(200,195,185,.35)'; for (let i = 0; i < 10; i++) { const a = R() * 6.28, r = 7 + R() * 4; g.beginPath(); g.arc(32 + Math.cos(a) * r, 32 + Math.sin(a) * r, 1 + R() * 1.6, 0, 6.28); g.fill(); }
  g.strokeStyle = 'rgba(25,22,20,.55)'; g.lineWidth = .9; for (let i = 0; i < 7; i++) { let a = R() * 6.28, r = 6, x = 32 + Math.cos(a) * r, y = 32 + Math.sin(a) * r; g.beginPath(); g.moveTo(x, y); const L = 10 + R() * 14; for (let k = 0; k < 4; k++) { a += (R() - .5) * .9; r += L / 4; x = 32 + Math.cos(a) * r; y = 32 + Math.sin(a) * r; g.lineTo(x, y); } g.stroke(); } // hairline cracks
  g.beginPath(); for (let i = 0; i <= 14; i++) { const a = i / 14 * 6.28, r = 5.5 + R() * 2.2; g[i ? 'lineTo' : 'moveTo'](32 + Math.cos(a) * r, 32 + Math.sin(a) * r); } g.closePath(); g.fillStyle = '#0a0908'; g.fill(); });
const decalMat = new THREE.MeshBasicMaterial({ map: HOLE_TEX, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
const decalGeo = new THREE.PlaneGeometry(.15, .15);
const decals = []; let decalI = 0;
for (let i = 0; i < 40; i++) { const m = new THREE.Mesh(decalGeo, decalMat); m.visible = false; fxGroup.add(m); decals.push(m); }
function decal(p, n) { const m = decals[decalI++ % decals.length]; m.material = decalMat; m.position.copy(p).addScaledVector(n, .006); m.lookAt(tmpV.copy(p).add(n)); m.rotateZ(Math.random() * 6.28); m.scale.setScalar(.8 + Math.random() * .4); m.visible = true; }
const tracerGeo = new THREE.BufferGeometry(); tracerGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(12 * 6), 3));
const tracerMat = new THREE.LineBasicMaterial({ color: 0xffd27a, transparent: true, opacity: .85 });
const tracers = new THREE.LineSegments(tracerGeo, tracerMat); tracers.frustumCulled = false; fxGroup.add(tracers);
const tracerT = new Float32Array(12); let tracerI = 0;
function tracer(a, b, color) {
  const i = tracerI++ % 12, pa = tracerGeo.attributes.position.array; pa.set([a.x, a.y, a.z, b.x, b.y, b.z], i * 6); tracerT[i] = .06; tracerGeo.attributes.position.needsUpdate = true;
}
const chipGeo = new THREE.BoxGeometry(.035, .035, .02), chipMat = new THREE.MeshLambertMaterial({ color: 0xc9ccd4 });
const chips = []; let chipI = 0;
for (let i = 0; i < 90; i++) { const m = new THREE.Mesh(chipGeo, chipMat); m.visible = false; m.userData = { v: new V3(), t: 0, s: new V3() }; fxGroup.add(m); chips.push(m); }
const dustMat = new THREE.SpriteMaterial({ map: SPARK_TEX, color: 0xb8bcc6, transparent: true, depthWrite: false, opacity: .5 });
const dusts = []; let dustI = 0;
for (let i = 0; i < 12; i++) { const s = new THREE.Sprite(dustMat.clone()); s.visible = false; s.userData = { t: 0, v: new V3() }; fxGroup.add(s); dusts.push(s); }
function wallImpact(p, n, color) {
  for (let k = 0; k < 5; k++) {
    const m = chips[chipI++ % chips.length], u = m.userData; m.geometry = chipGeo; m.scale.setScalar(1); m.position.copy(p).addScaledVector(n, .03); m.visible = true; u.t = 1.4;
    u.v.copy(n).multiplyScalar(rnd(1.2, 3)).add(tmpV2.set(rnd(-1.4, 1.4), rnd(.4, 2.4), rnd(-1.4, 1.4))); u.s.set(rnd(-14, 14), rnd(-14, 14), rnd(-14, 14));
    m.material = color ? chipMatFor(color) : chipMat;
  }
  const d = dusts[dustI++ % dusts.length]; d.position.copy(p).addScaledVector(n, .08); d.scale.setScalar(.25); d.material.opacity = .55; d.userData.t = .6; d.userData.v.copy(n).multiplyScalar(.5).y += .25; d.visible = true;
}
const CHIP_MATS = {};
/* material-aware impacts: stone dust and chips, wood splinters, hot sparks off metal, blood mist and splats on people */
const decalMats = {}; function decalMatFor(tex) { return decalMats[tex.uuid] || (decalMats[tex.uuid] = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })); }
const METAL_HOLE = canvasTex(64, 64, (g) => { const gr = g.createRadialGradient(32, 32, 0, 32, 32, 22); gr.addColorStop(0, 'rgba(10,10,12,1)'); gr.addColorStop(.28, 'rgba(25,25,28,.95)'); gr.addColorStop(.36, 'rgba(215,215,220,.85)'); gr.addColorStop(.6, 'rgba(120,120,125,.25)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); });
const BLOOD_TEX = canvasTex(128, 128, (g) => { const R = seededRnd(77); g.fillStyle = 'rgba(92,6,10,.85)'; g.beginPath(); for (let i = 0; i <= 18; i++) { const a = i / 18 * 6.28, r = 20 + R() * 14; g[i ? 'lineTo' : 'moveTo'](64 + Math.cos(a) * r, 64 + Math.sin(a) * r); } g.closePath(); g.fill();
  for (let i = 0; i < 26; i++) { const a = R() * 6.28, r = 30 + R() * 32, s = 1 + R() * 4; g.globalAlpha = .5 + R() * .4; g.beginPath(); g.arc(64 + Math.cos(a) * r, 64 + Math.sin(a) * r, s, 0, 6.28); g.fill(); g.globalAlpha = .45; g.fillRect(64 + Math.cos(a) * r * .6, 64 + Math.sin(a) * r * .6, 1.5, 1.5); } });
function decalX(p, n, tex, size) { const m = decals[decalI++ % decals.length]; m.material = decalMatFor(tex); m.position.copy(p).addScaledVector(n, .007); m.lookAt(tmpV.copy(p).add(n)); m.rotateZ(Math.random() * 6.28); m.scale.setScalar(size); m.visible = true; }
const MIST_TEX = canvasTex(64, 64, (g) => { const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,.9)'); gr.addColorStop(.5, 'rgba(255,255,255,.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); });
const DUST_TEX = canvasTex(128, 128, (g) => { const R = seededRnd(93); // clumpy dust: many soft blobs, brighter core, ragged edge
  for (let i = 0; i < 26; i++) { const a = R() * 6.28, d = R() * 34, x = 64 + Math.cos(a) * d, y = 64 + Math.sin(a) * d, r = 14 + R() * 22; const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, `rgba(255,255,255,${.24 + R() * .2})`); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); }
  const im = g.getImageData(0, 0, 128, 128), D = im.data; for (let i = 0; i < D.length; i += 4) { const n = .75 + R() * .25; D[i + 3] = Math.min(255, D[i + 3] * n); } g.putImageData(im, 0, 0); });
const puffs = []; let puffI = 0;
for (let i = 0; i < 48; i++) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: MIST_TEX, transparent: true, depthWrite: false })); s.visible = false; s.userData = { t: 0, life: 1, v: new V3(), s0: .2, s1: .8, a: .5 }; fxGroup.add(s); puffs.push(s); }
function puff(p, v, color, s0, s1, life, a, tex) { const s = puffs[puffI++ % puffs.length], u = s.userData; s.material.map = tex || MIST_TEX; u.g = tex === DUST_TEX ? 1 : 0; s.position.copy(p); s.material.color.setHex(color); s.material.rotation = Math.random() * 6.28; u.v.copy(v); u.t = u.life = life; u.s0 = s0; u.s1 = s1; u.a = a; s.visible = true; s.scale.setScalar(s0); s.material.opacity = a; }
const embers = []; let emberI = 0;
for (let i = 0; i < 40; i++) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: SPARK_TEX, color: 0xffb060, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false })); s.visible = false; s.userData = { t: 0, v: new V3() }; fxGroup.add(s); embers.push(s); }
function emberBurst(p, n, k) { for (let i = 0; i < k; i++) { const s = embers[emberI++ % embers.length], u = s.userData; s.position.copy(p).addScaledVector(n, .02); u.v.copy(n).multiplyScalar(rnd(1.5, 4)).add(tmpV2.set(rnd(-2.2, 2.2), rnd(-.5, 2.6), rnd(-2.2, 2.2))); u.t = rnd(.18, .45); s.scale.setScalar(rnd(.025, .05)); s.visible = true; } }
const GRIT_N = 700, gritGeo = new THREE.BufferGeometry(), gritP = new Float32Array(GRIT_N * 3).fill(-999), gritC = new Float32Array(GRIT_N * 3), gritV = new Float32Array(GRIT_N * 3), gritT = new Float32Array(GRIT_N); let gritI = 0;
gritGeo.setAttribute('position', new THREE.BufferAttribute(gritP, 3)); gritGeo.setAttribute('color', new THREE.BufferAttribute(gritC, 3));
const grit = new THREE.Points(gritGeo, new THREE.PointsMaterial({ size: .011, vertexColors: true, sizeAttenuation: true, transparent: true, opacity: .95, depthWrite: false })); grit.frustumCulled = false; fxGroup.add(grit);
const gritCol = new THREE.Color();
function gritBurst(p, n, k, color, sp) { // fine grit: a fast cone off the surface, falls and bounces
  gritCol.setHex(color); for (let i = 0; i < k; i++) { const j = gritI++ % GRIT_N, o = j * 3, sh = rnd(.45, .8);
    gritP[o] = p.x + n.x * .02; gritP[o + 1] = p.y + n.y * .02; gritP[o + 2] = p.z + n.z * .02; const v = rnd(.8, 3.2) * sp;
    gritV[o] = n.x * v + rnd(-.9, .9) * sp; gritV[o + 1] = n.y * v + rnd(-.5, 1.4) * sp; gritV[o + 2] = n.z * v + rnd(-.9, .9) * sp; gritT[j] = rnd(.5, 1.3);
    gritC[o] = gritCol.r * sh; gritC[o + 1] = gritCol.g * sh; gritC[o + 2] = gritCol.b * sh; }
  gritGeo.attributes.position.needsUpdate = true; gritGeo.attributes.color.needsUpdate = true; }
const ROCK_GEOS = [new THREE.TetrahedronGeometry(.02), new THREE.DodecahedronGeometry(.014), new THREE.OctahedronGeometry(.016), new THREE.BoxGeometry(.03, .018, .012)];
const splGeo = new THREE.BoxGeometry(.01, .01, .07), dropGeo = new THREE.SphereGeometry(.012, 5, 4), bloodMat = new THREE.MeshLambertMaterial({ color: 0x5a0608 });
function debris(p, n, k, geo, mat, sp) { for (let i = 0; i < k; i++) { const m = chips[chipI++ % chips.length], u = m.userData; m.geometry = geo || ROCK_GEOS[i % ROCK_GEOS.length]; m.scale.setScalar(geo ? 1 : rnd(.45, 1.5)); m.material = mat; m.position.copy(p).addScaledVector(n, .03); m.visible = true; u.t = 1.2; u.v.copy(n).multiplyScalar(rnd(1, 2.6) * sp).add(tmpV2.set(rnd(-1.3, 1.3), rnd(.3, 2.2), rnd(-1.3, 1.3)).multiplyScalar(sp)); u.s.set(rnd(-16, 16), rnd(-16, 16), rnd(-16, 16)); } }
const shellGeo = new THREE.CylinderGeometry(.0055, .0055, .024, 7), shellGeoSg = new THREE.CylinderGeometry(.011, .011, .06, 8), brassMat = new THREE.MeshStandardMaterial({ color: 0xc8a040, roughness: .3, metalness: .9 }), hullMat = new THREE.MeshStandardMaterial({ color: 0xa01818, roughness: .5 });
function ejectShell(o, d, right, up, sg) { const m = chips[chipI++ % chips.length], u = m.userData; m.scale.setScalar(1); m.geometry = sg ? shellGeoSg : shellGeo; m.material = sg ? hullMat : brassMat;
  m.position.copy(o).addScaledVector(d, .38).addScaledVector(right, .14).addScaledVector(up, -.08); m.visible = true; u.t = 1.6;
  u.v.copy(right).multiplyScalar(rnd(1.8, 2.8)).addScaledVector(up, rnd(1.2, 2)).addScaledVector(d, rnd(-.3, .3)); u.s.set(rnd(-20, 20), rnd(-6, 6), rnd(-20, 20)); }
function surfOf(b) { if (!b || typeof b !== 'object') return 'stone'; if (b.mat === 'car' || b.mat === 'rack' || b.mat === 'thin') return 'metal'; if (b.mat === 'wood') return 'wood'; return 'stone'; }
const dustCol = new THREE.Color(), dustTmp = new THREE.Color();
function surfaceHit(p, n, surf, color, heavy) {
  const q = (d) => p.clone().addScaledVector(n, d), up = (x, y) => tmpV2.copy(n).multiplyScalar(x).setY(tmpV2.y * x + y);
  if (surf === 'metal') { decalX(p, n, METAL_HOLE, .07); spark(p, .2, 0xfff0c0); emberBurst(p, n, heavy ? 12 : 8); gritBurst(p, n, 8, 0x55585e, 1);
    puff(q(.05), up(.5, .15), 0x77777a, .05, .4, .55, .3, DUST_TEX); return; }
  decal(p, n);
  if (surf === 'wood') { debris(p, n, heavy ? 8 : 5, splGeo, chipMatFor(0x8a6440), 1.1); gritBurst(p, n, heavy ? 22 : 14, 0xa07a50, .8);
    puff(q(.04), up(1.6, .1), 0xb59a78, .04, .3, .3, .45, DUST_TEX); puff(q(.08), up(.35, .12), 0xa38b6c, .12, .6, 1.1, .3, DUST_TEX); return; }
  // plaster, concrete, brick: tint from the wall, greyed like real dust
  dustCol.setHex(color || 0xa8a49c); dustTmp.setHex(0x8f8a80); dustCol.lerp(dustTmp, .6).multiplyScalar(.62); const dc = dustCol.getHex(); // sprites are unlit: darken to sit in the room light
  debris(p, n, heavy ? 7 : 4, null, color ? chipMatFor(color) : chipMat, 1);
  gritBurst(p, n, heavy ? 22 : 14, dc, 1); spark(q(.02), .05, 0xfff2d8);
  puff(q(.03), up(2.4, .05), dc, .05, .45, .4, .75, DUST_TEX); // fast jet out of the hole
  puff(q(.06), up(.7, .18), dc, .14, 1, 1.6, .6, DUST_TEX); // main cloud
  puff(q(.1), up(.25, -.04), dc, .3, 1.4, 2.8, .26, DUST_TEX); // haze that hangs and settles
}
function bloodHit(p, dir, head) {
  puff(p, tmpV2.copy(dir).multiplyScalar(.6), 0x7a0a0e, head ? .14 : .1, head ? .7 : .45, head ? .5 : .35, .75);
  puff(p, tmpV2.copy(dir).multiplyScalar(1.4), 0x9c1418, .06, .3, .25, .6);
  debris(p, dir, head ? 6 : 3, dropGeo, bloodMat, .8);
  const wr = rayWorld(p, dir, 2.2); if (wr.hit && wr.hit !== 'ceil') { const q = p.clone().addScaledVector(dir, wr.t); let n; if (wr.hit === 'floor') n = new V3(0, 1, 0); else { const b = wr.hit, e = .03; n = Math.abs(q.x - b.minx) < e ? new V3(-1, 0, 0) : Math.abs(q.x - b.maxx) < e ? new V3(1, 0, 0) : Math.abs(q.z - b.minz) < e ? new V3(0, 0, -1) : new V3(0, 0, 1); } decalX(q, n, BLOOD_TEX, (head ? .5 : .32) * (1 - wr.t / 3)); }
}
function chipMatFor(c) { return CHIP_MATS[c] || (CHIP_MATS[c] = new THREE.MeshLambertMaterial({ color: c })); }
function updateFx(dt) {
  for (const m of chips) if (m.visible) {
    const u = m.userData; u.t -= dt; if (u.t <= 0) { m.visible = false; continue; }
    u.v.y -= 9.8 * dt; m.position.addScaledVector(u.v, dt); m.rotation.x += u.s.x * dt; m.rotation.y += u.s.y * dt;
    const fy = hAt(m.position.x, m.position.z); if (m.position.y < fy + .018 && m.position.y > fy - .5) { m.position.y = fy + .018; u.v.y *= -.35; u.v.x *= .6; u.v.z *= .6; u.s.multiplyScalar(.5); }
  }
  for (const m of shards) if (m.visible) { const u = m.userData; u.t -= dt; if (u.t <= 0) { m.visible = false; continue; }
    u.v.y -= 9.8 * dt; m.position.addScaledVector(u.v, dt); const fy = hAt(m.position.x, m.position.z) + .012; if (m.position.y > fy || m.position.y < fy - .5) { m.rotation.x += u.s.x * dt; m.rotation.y += u.s.y * dt; } else { m.position.y = fy; u.v.set(0, 0, 0); m.rotation.set(-Math.PI / 2, 0, m.rotation.z); } }
  for (const d of dusts) if (d.visible) { const u = d.userData; u.t -= dt; if (u.t <= 0) { d.visible = false; continue; } d.position.addScaledVector(u.v, dt); d.scale.setScalar(.25 + (.6 - u.t) * 1.2); d.material.opacity = u.t / .6 * .55; }
  for (const s of puffs) if (s.visible) { const u = s.userData; u.t -= dt; if (u.t <= 0) { s.visible = false; continue; } const k = 1 - u.t / u.life; s.position.addScaledVector(u.v, dt); u.v.multiplyScalar(1 - 2.5 * dt); s.scale.setScalar(u.s0 + (u.s1 - u.s0) * Math.sqrt(k)); s.material.opacity = u.a * (1 - k) * Math.min(1, k * 12 + .35); if (u.g) { u.v.y -= .12 * dt; s.material.rotation += .25 * dt; } }
  let gm = false; for (let j = 0; j < GRIT_N; j++) { if (gritT[j] <= 0) continue; const o = j * 3; gritT[j] -= dt; gm = true; if (gritT[j] <= 0) { gritP[o + 1] = -999; continue; }
    gritV[o + 1] -= 9.8 * dt; const dr = 1 - 2.6 * dt; gritV[o] *= dr; gritV[o + 2] *= dr; gritP[o] += gritV[o] * dt; gritP[o + 1] += gritV[o + 1] * dt; gritP[o + 2] += gritV[o + 2] * dt;
    if (gritP[o + 1] < .006) { gritP[o + 1] = .006; gritV[o + 1] *= -.25; gritV[o] *= .4; gritV[o + 2] *= .4; } }
  if (gm) gritGeo.attributes.position.needsUpdate = true;
  for (const s of embers) if (s.visible) { const u = s.userData; u.t -= dt; if (u.t <= 0) { s.visible = false; continue; } u.v.y -= 9.8 * dt; s.position.addScaledVector(u.v, dt); s.material.color.setRGB(1, .55 + u.t, .25 + u.t * .6); const fy = hAt(s.position.x, s.position.z) + .01; if (s.position.y < fy && s.position.y > fy - .5) { s.position.y = fy; u.v.y *= -.3; } }
  for (const s of sparks) if (s.visible) { s.userData.t -= dt; s.material.opacity = Math.max(0, s.userData.t / .18); if (s.userData.t <= 0) s.visible = false; }
  const pa = tracerGeo.attributes.position.array; let ch = false;
  for (let i = 0; i < 12; i++) if (tracerT[i] > 0) { tracerT[i] -= dt; if (tracerT[i] <= 0) { pa.fill(0, i * 6, i * 6 + 6); ch = true; } }
  if (ch) tracerGeo.attributes.position.needsUpdate = true;
}
export { DUST_TEX, bloodHit, chipMat, debris, decal, decalX, decals, ejectShell, emberBurst, fxGroup, gritBurst, puff, spark, sparks, surfOf, surfaceHit, tracer, updateFx };
