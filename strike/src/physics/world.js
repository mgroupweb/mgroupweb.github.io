import '../core/state.js'; // keeps evaluation order
import { V3, clamp, rnd, tmpM, tmpV, tmpV2 } from '../core/math.js';
import { SFX } from '../engine/audio.js';
import { L, N, P, bombOn, levelGroup, solids, state } from '../core/state.js';
import { cellCenter, cellOf, nearestWalk } from './nav.js';
import { fxGroup } from '../fx/pools.js';
import { BROKEN_TEX } from '../level/dressing.js';
import { HOUSE } from '../level/build.js';
import { MOVE } from '../bots/body.js';
 // {minx,maxx,minz,maxz,h}
function rayBox(o, d, b, maxT) {
  let tmin = 0, tmax = maxT, t1, t2, tt;
  if (Math.abs(d.x) < 1e-9) { if (o.x < b.minx || o.x > b.maxx) return -1; } else { t1 = (b.minx - o.x) / d.x; t2 = (b.maxx - o.x) / d.x; if (t1 > t2) { tt = t1; t1 = t2; t2 = tt; } if (t1 > tmin) tmin = t1; if (t2 < tmax) tmax = t2; if (tmin > tmax) return -1; }
  if (Math.abs(d.y) < 1e-9) { if (o.y < (b.y0 || 0) || o.y > b.h) return -1; } else { t1 = ((b.y0 || 0) - o.y) / d.y; t2 = (b.h - o.y) / d.y; if (t1 > t2) { tt = t1; t1 = t2; t2 = tt; } if (t1 > tmin) tmin = t1; if (t2 < tmax) tmax = t2; if (tmin > tmax) return -1; }
  if (Math.abs(d.z) < 1e-9) { if (o.z < b.minz || o.z > b.maxz) return -1; } else { t1 = (b.minz - o.z) / d.z; t2 = (b.maxz - o.z) / d.z; if (t1 > t2) { tt = t1; t1 = t2; t2 = tt; } if (t1 > tmin) tmin = t1; if (t2 < tmax) tmax = t2; if (tmin > tmax) return -1; }
  return tmin;
}
// bullets go through soft or thin things (and the very corner of a wall), losing damage on the way
const PEN = { fabric: [2.6, .08, .15], plant: [1.6, .05, .1], wood: [1.3, .2, .35], thin: [.7, .35, .6], car: [2.4, .3, .25], rack: [1.6, .3, .3], wall: [.4, .35, .8], sill: [2, .12, .12] }; // sill: the wall under an upstairs window and the lift room floor, so nobody is safe above the street
const ptO = new V3();
function rayExit(o, d, b) { // where a ray that is inside (or entering) a box leaves it
  let t = 1e9; const ax = (oo, dd, mn, mx) => { if (Math.abs(dd) < 1e-9) return; t = Math.min(t, Math.max((mn - oo) / dd, (mx - oo) / dd)); };
  ax(o.x, d.x, b.minx, b.maxx); ax(o.y, d.y, b.y0 || 0, b.h); ax(o.z, d.z, b.minz, b.maxz); return t;
}
// glass breaks: any shot (ours, a bot's, another player's) that crosses a pane shatters it on every client, the same trace gives the same result
const shardGeo = new THREE.BufferGeometry(); shardGeo.setAttribute('position', new THREE.Float32BufferAttribute([-.05, -.04, 0, .06, -.03, 0, -.01, .07, 0], 3)); shardGeo.computeVertexNormals();
const shardMat = new THREE.MeshStandardMaterial({ color: 0xcfe6f2, roughness: .05, metalness: .7, transparent: true, opacity: .75, side: THREE.DoubleSide, depthWrite: false });
const shards = []; let shardI = 0;
function shardPool() { if (shards.length) return; for (let i = 0; i < 90; i++) { const m = new THREE.Mesh(shardGeo, shardMat); m.visible = false; m.userData = { v: new V3(), t: 0, s: new V3() }; fxGroup.add(m); shards.push(m); } } // made on first use: fxGroup is created further down
function shatter(c, ax, ay, n, push, count) { // c centre, ax/ay pane axes with half sizes in their length, n push direction
  shardPool();
  for (let k = 0; k < count; k++) { const m = shards[shardI++ % shards.length], u = m.userData, a = rnd(-1, 1), b = rnd(-1, 1);
    m.position.copy(c).addScaledVector(ax, a).addScaledVector(ay, b); m.visible = true; u.t = rnd(1.6, 3); m.scale.setScalar(rnd(.6, 2.2));
    u.v.copy(n).multiplyScalar(push * rnd(.3, 1.4)).add(tmpV2.set(rnd(-.6, .6), rnd(-.4, 1), rnd(-.6, .6))); u.s.set(rnd(-12, 12), rnd(-12, 12), rnd(-12, 12)); m.rotation.set(rnd(0, 6), rnd(0, 6), rnd(0, 6)); }
}
const glP = new V3(), glN = new V3(), glA = new V3();
function glassAlong(o, d, tMax) {
  if (!L || !L.wins) return;
  for (const w of L.wins) { if (w.broken) continue; const dn = d.x * w.nx + d.z * w.nz; if (dn > -1e-4) continue;
    const t = ((w.x - o.x) * w.nx + (w.z - o.z) * w.nz) / dn; if (t <= 0 || t > tMax + .15) continue;
    glP.copy(o).addScaledVector(d, t); const lat = (glP.x - w.x) * w.nz - (glP.z - w.z) * w.nx; if (Math.abs(lat) > .95 || glP.y < w.y0 || glP.y > w.y1) continue;
    w.broken = true; w.glass.setMatrixAt(w.i, tmpM.copy(w.m).scale(tmpV.set(0, 0, 0))); w.glass.instanceMatrix.needsUpdate = true; w.shard.setMatrixAt(w.i, w.m); w.shard.instanceMatrix.needsUpdate = true;
    glA.set(w.nz, 0, -w.nx).multiplyScalar(.9); glN.set(w.nx, 0, w.nz); shatter(glP.set(w.x, (w.y0 + w.y1) / 2, w.z).addScaledVector(glN, .05), glA, tmpV.set(0, (w.y1 - w.y0) / 2 - .05, 0).clone(), glN, 1.2, 22);
    SFX.glass(glP); }
  for (const b of L.panes) { if (b.broken) continue; const t = rayBox(o, d, b, tMax); if (!(t > 0)) continue;
    b.broken = true; b.mesh.visible = false; const i = solids.indexOf(b); if (i >= 0) solids.splice(i, 1); // the frame stays, the opening can be walked through
    const cx = (b.minx + b.maxx) / 2, cz = (b.minz + b.maxz) / 2, along = b.maxx - b.minx > b.maxz - b.minz, half = (along ? b.maxx - b.minx : b.maxz - b.minz) / 2, hy = (b.h - (b.y0 || 0)) / 2, cy = (b.y0 || 0) + hy;
    glA.set(along ? half : 0, 0, along ? 0 : half); glN.copy(d).setY(0).normalize();
    const e = new THREE.Mesh(new THREE.PlaneGeometry(half * 2, hy * 2), new THREE.MeshStandardMaterial({ map: BROKEN_TEX, transparent: true, roughness: .05, metalness: .6, depthWrite: false, side: THREE.DoubleSide })); e.userData.ownGeo = true;
    e.position.set(cx, cy, cz); if (!along) e.rotation.y = Math.PI / 2; levelGroup.add(e); b.edge = e;
    shatter(new V3(cx, cy, cz), glA, new V3(0, hy - .05, 0), glN, 1.6, Math.min(40, 14 + half * 10)); SFX.glass(new V3(cx, cy, cz)); }
}
function glaze() { for (const b of L.panes) { if (!b.broken) continue; b.broken = false; b.mesh.visible = true; if (b.edge) { levelGroup.remove(b.edge); b.edge = null; } solids.push(b); } } // a new round: whole windows again
function onWindow(p) { if (!L || !L.wins) return false; for (const w of L.wins) { if (Math.abs((p.x - w.x) * w.nx + (p.z - w.z) * w.nz) > .12) continue; if (Math.abs((p.x - w.x) * w.nz - (p.z - w.z) * w.nx) < .98 && p.y > w.y0 - .03 && p.y < w.y1 + .03) return true; } return false; }
function shotTrace(o, d, maxT, cal) { // cal: how hard the bullet is (1 = rifle). {wr: where the bullet stops, pens: [{t, mult, pin, pout}]}
  const pens = []; let mult = 1, start = 0, wr = null; cal = cal || 1; ptO.copy(o);
  for (let k = 0; k < 4; k++) {
    const r = rayWorld(ptO, d, maxT - start), hit = r.hit, pe = hit && typeof hit === 'object' && PEN[hit.mat];
    wr = { t: r.t + start, hit }; if (!pe) break;
    const tin = wr.t; let tex = start + rayExit(ptO, d, hit), depth = (tex - tin) / pe[0], loss = pe[1] + pe[2] * (tex - tin), solid = false;
    for (let j = 0; j < 6 && depth <= cal; j++) { // boxes that touch or overlap are one thick wall: go on until the bullet is really out
      ptO.copy(o).addScaledVector(d, tex + .012); const b = solidAt(ptO); if (!b) break;
      const q = PEN[b.mat]; if (!q) { solid = true; break; }
      const t2 = tex + .012 + rayExit(ptO, d, b); depth += (t2 - tex) / q[0]; loss += q[2] * (t2 - tex); tex = t2;
    }
    if (solid || depth > cal) break;
    const m2 = mult * (1 - loss / cal); if (m2 < .15) break; mult = m2;
    pens.push({ t: tin, mult, pin: o.clone().addScaledVector(d, tin), pout: o.clone().addScaledVector(d, tex) });
    start = tex + .02; ptO.copy(o).addScaledVector(d, start);
  }
  return { wr, pens };
}
function solidAt(p) { for (const b of solids) if (!b.bars && !b.glass && p.x > b.minx && p.x < b.maxx && p.z > b.minz && p.z < b.maxz && p.y > (b.y0 || 0) && p.y < b.h) return b; return null; }
const penMul = (tr, x) => { let m = 1; for (const q of tr.pens) if (q.t < x) m = q.mult; return m; };
// returns {t, box|null, normal-ish}
function rayWorld(o, d, maxT, glass) {
  let best = maxT, hit = null;
  for (let i = 0; i < solids.length; i++) { if (solids[i].bars || solids[i].glass && !glass) continue; const t = rayBox(o, d, solids[i], best); if (t > 0 && t < best) { best = t; hit = solids[i]; } }
  if (d.y < 0) { const t = -o.y / d.y; if (t < best && (!L || Math.abs(o.x + d.x * t) <= L.W / 2 && Math.abs(o.z + d.z * t) <= L.H / 2)) { best = t; hit = 'floor'; } } // no floor outside the map (roof edge)
  if (L && L.theme.ceil && d.y > 0) { const t = (L.theme.wallH - o.y) / d.y; if (t < best) { best = t; hit = 'ceil'; } }
  return { t: best, hit };
}
// highest top under a circle that the feet were already above (crates, desks, barrels); walls are too tall to reach
function hAt(x, z) { // floor height of a mesh map cell (flat maps: 0)
  if (!L || !L.hf) return 0; const c = Math.floor(x + L.W / 2), r = Math.floor(z + L.H / 2); if (c < 0 || r < 0 || c >= L.W || r >= L.H) return 0; const i = r * L.W + c, v = L.hf[i];
  if (L.stair && L.stair[i]) { const f = x + L.W / 2 - c; if (L.stair[i] > 0 ? f < .5 : f >= .5) return v - HOUSE.rise; } // a stair cell holds two steps
  return v;
}
function stepOk(x0, z0, x1, z1) { // can feet go from one floor point to the next (no ledge, no stair side)
  if (!L.hf) return true; if (Math.abs(hAt(x1, z1) - hAt(x0, z0)) > .6) return false;
  if (!L.stair) return true; const a = cellOf(x0, z0), b = cellOf(x1, z1); return a.r === b.r || !L.stair[a.r * L.W + a.c] === !L.stair[b.r * L.W + b.c];
}
const stepH = () => (L && L.hf ? .55 : .06); // mesh maps have kerbs, ramps and stairs: walk up small steps
const wallTop = () => (L ? (L.theme.ceil ? L.theme.wallH - MOVE.eyeCrouch - .12 : L.theme.wallH - .05) : 99); // under a ceiling a top without room for a crouched body (vans in the garage) is a wall too
// anything as tall as the walls is a wall: never stood on, never jumped over (roof parapets are only 1.25 m)
const topOk = (b, feet, wt) => b.h < wt || b.deck || (feet > 6.5 && L.def.yard && !b.fence && !b.bars); // deck: a real floor above the wall height (roof, its stairs); racks and walls below that roof do not stick out through it, the yard fence and the railings still do
function groundUnder(x, z, r, feet) {
  let g = 0; const wt = wallTop();
  for (let i = 0; i < solids.length; i++) { const b = solids[i]; if (b.h > feet + stepH() || b.h <= g || !topOk(b, feet, wt) || b.glass) continue; if (x > b.minx - r && x < b.maxx + r && z > b.minz - r && z < b.maxz + r) g = b.h; }
  return g;
}
const JUMP_V = 6.4, GRAVITY = 17, TUCK = .45; // jump lifts the feet ~1.2 m; crouching in the air pulls the legs up another .45 m (crouch-jump onto a car or a high crate)
function jump() {
  if (state !== 'play' || !P.alive || !P.onGround || L.defusing || (bombOn() && N.round.phase === 'buy')) return;
  const tired = clamp(1 - (P.jumpTired || 0) * .3, .55, 1); // jumps chained back to back get lower (stamina), a short rest restores them
  P.vy = JUMP_V * (P.crouch ? .9 : 1) * Math.sqrt(tired); P.onGround = false; P.jumpTired = (P.jumpTired || 0) + 1; SFX.jump();
}
const losDir = new V3();
function hasLOS(a, b) {
  losDir.subVectors(b, a); const len = losDir.length(); if (len < .01) return true; losDir.multiplyScalar(1 / len);
  for (let i = 0; i < solids.length; i++) { if (solids[i].glass || solids[i].bars) continue; const t = rayBox(a, losDir, solids[i], len); if (t > 0 && t < len - .05) return false; }
  if (L && L.smokes) for (const s of L.smokes) { // a smoke cloud blocks the view through it
    if (s.R < .8) continue; const t = clamp((s.pos.x - a.x) * losDir.x + (s.pos.y + 1.2 - a.y) * losDir.y + (s.pos.z - a.z) * losDir.z, 0, len);
    const cx = a.x + losDir.x * t - s.pos.x, cy = a.y + losDir.y * t, cz = a.z + losDir.z * t - s.pos.z; if (cx * cx + cz * cz < s.R * s.R && cy < s.pos.y + 3 && cy > s.pos.y - 1.5) return false;
  }
  return true;
}
let tuckNow = 0; // pulled up legs clear obstacles below, they do not raise the head
const overhead = (b, feet) => !!b.y0 && (b.roof && feet - tuckNow < b.y0 || feet - tuckNow + 1.15 < b.y0); // a roof or the wall above a window: the body passes under it
function bodyFree(x, z, r, feet) { // nothing solid inside the body circle (2 cm of slack)
  const wt = wallTop(), q = (r - .02) * (r - .02);
  for (let i = 0; i < solids.length; i++) { const b = solids[i]; if ((b.h <= feet + stepH() && topOk(b, feet, wt)) || overhead(b, feet)) continue; const dx = x - clamp(x, b.minx, b.maxx), dz = z - clamp(z, b.minz, b.maxz); if (dx * dx + dz * dz < q) return false; }
  return true;
}
function segClear(x0, z0, x1, z1, feet) { // the body centre did not cross a solid on the way
  const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / .05); for (let i = 1; i < n; i++) if (!bodyFree(x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n, .04, feet)) return false; return true;
}
function keepInside(p, ox, oz, r, feet) { // safety net: never end a step inside a wall or on its other side
  const was = bodyFree(ox, oz, r, feet), now = bodyFree(p.x, p.z, r, feet);
  if (now && (!was || Math.hypot(p.x - ox, p.z - oz) < .3 || segClear(ox, oz, p.x, p.z, feet))) return;
  if (was) { p.x = ox; p.z = oz; return; }
  if (Math.abs(p.x - ox) + Math.abs(p.z - oz) > .02 && bodyFree(p.x, p.z, .1, feet)) return; // still being pushed out, the centre is in the open
  const i = nearestWalk(p.x, p.z); if (i < 0) return; const c = cellCenter(i); p.x = c.x; p.z = c.z; p.y = Math.max(p.y, hAt(c.x, c.z)); // trapped: back to the nearest open floor
}
function pushOut(p, r, feet) { for (let k = 0; k < 3; k++) if (!pushOnce(p, r, feet)) break; }
function pushOnce(p, r, feet) {
  let moved = false; const wt = wallTop();
  for (let i = 0; i < solids.length; i++) {
    const b = solids[i];
    if (feet != null && ((b.h <= feet + stepH() && topOk(b, feet, wt)) || overhead(b, feet))) continue; // standing on (or above) a crate / desk / step: it no longer blocks
    if (p.x < b.minx - r || p.x > b.maxx + r || p.z < b.minz - r || p.z > b.maxz + r) continue;
    const cx = clamp(p.x, b.minx, b.maxx), cz = clamp(p.z, b.minz, b.maxz);
    let dx = p.x - cx, dz = p.z - cz, d2 = dx * dx + dz * dz;
    if (d2 < r * r) {
      if (d2 < 1e-8) { // inside: push along smallest axis
        const ox = Math.min(p.x - b.minx, b.maxx - p.x), oz = Math.min(p.z - b.minz, b.maxz - p.z);
        if (ox < oz) p.x = (p.x - b.minx < b.maxx - p.x) ? b.minx - r : b.maxx + r; else p.z = (p.z - b.minz < b.maxz - p.z) ? b.minz - r : b.maxz + r;
      } else { const d = Math.sqrt(d2), k = (r - d) / d; p.x += dx * k; p.z += dz * k; }
      moved = true;
    }
  }
  return moved;
}
export function setTuckNow(v) { return (tuckNow = v); }
export { GRAVITY, TUCK, bodyFree, glassAlong, glaze, groundUnder, hAt, hasLOS, jump, keepInside, onWindow, overhead, penMul, pushOut, rayWorld, shards, shotTrace, stepOk };
