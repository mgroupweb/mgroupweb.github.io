import '../weapons/catalog.js'; // keeps evaluation order
import { SOLID } from '../data/levels.js';
import { TEX, TEX_M, canvasTex, detMat, surfMat } from '../engine/assets.js';
import { L, levelGroup, solids } from '../core/state.js';
import { rects, tubeKit } from './dressing.js';
import { HOUSE, steelRail } from './build.js';


/* two desert houses can be entered: the door is on the middle street, a staircase climbs from it, windows of the second floor look at the sites.
   c0, r0: corner of the 8 x 6 footprint; dir: the way the stairs climb (+1 east) */
const DHOUSE = { list: [{ c0: 10, r0: 15, dir: -1 }, { c0: 22, r0: 15, dir: 1 }], w: 8, h: 6, sill: 3.95, top: 5.3, ceil: 5.9, wall: 6.4, door: 2.5 };
const inDHouse = (c, r) => DHOUSE.list.find((q) => c >= q.c0 && c < q.c0 + DHOUSE.w && r >= q.r0 && r < q.r0 + DHOUSE.h);
function desertHeights(W, H) {
  L.hf = new Float32Array(W * H); L.stair = new Int8Array(W * H);
  for (const q of DHOUSE.list) for (let r = 1; r < 5; r++) for (let u = 1; u < 7; u++) { const i = (q.r0 + r) * W + (q.dir > 0 ? q.c0 + u : q.c0 + 7 - u);
    if (r < 3 && u < 6) { L.hf[i] = HOUSE.rise * 2 * u; L.stair[i] = q.dir; } else L.hf[i] = HOUSE.floor; }
}
/* desert old town: sandstone houses of different heights with plaster caps, paved squares, a covered passage, doors, shuttered windows, awnings and palms */
function desertBuild(map, W, H, mergeBoxes, addSolid, th) {
  const wx = (c) => c - W / 2 + .5, wz = (r) => r - H / 2 + .5, walk = (c, r) => r >= 0 && r < H && c >= 0 && c < W && !SOLID[map[r][c]] && map[r][c] !== '=' && !inDHouse(c, r);
  const walls = rects(map.map((row, r) => [...row].map((ch, c) => (ch === '#' && !inDHouse(c, r) ? '#' : ' ')).join('')), '#').map((q) => { const b = addSolid(q.c, q.r, q.w, q.h, th.wallH + ((q.c * 7 + q.r * 13) % 3) * 1.15, 0); b.mat = 'wall'; return b; });
  mergeBoxes(walls, surfMat(th.wall, th.wallTint, null), TEX_M[th.wall] || 3);
  mergeBoxes(walls.map((b) => ({ minx: b.minx - .07, maxx: b.maxx + .07, minz: b.minz - .07, maxz: b.maxz + .07, y0: b.h, h: b.h + .2 })), surfMat('white_stucco', 0xe9dcc4, null), 2); // plaster cap on every roof edge
  const plane = (q, y) => { const g = new THREE.PlaneGeometry(q.w, q.h); g.rotateX(-Math.PI / 2); g.translate(wx(q.c) - .5 + q.w / 2, y, wz(q.r) - .5 + q.h / 2); const ps = g.attributes.position, uv = g.attributes.uv; for (let i = 0; i < ps.count; i++) uv.setXY(i, ps.getX(i) / TEX_M[th.pave], ps.getZ(i) / TEX_M[th.pave]); return g; };
  const pv = rects(map, ','); if (pv.length) { const m = new THREE.Mesh(THREE.BufferGeometryUtils.mergeBufferGeometries(pv.map((q) => plane(q, .012))), surfMat(th.pave, 0xf3e4c8, null, { polygonOffset: true, polygonOffsetFactor: -1 })); m.receiveShadow = true; m.userData.ownGeo = true; levelGroup.add(m); }
  const tn = rects(map, '='); // covered passage: a slab over it and a warm lamp inside
  mergeBoxes(tn.map((q) => ({ minx: q.c - W / 2 - .1, maxx: q.c + q.w - W / 2 + .1, minz: q.r - H / 2, maxz: q.r + q.h - H / 2, y0: 3, h: th.wallH })), surfMat(th.wall, 0xd8c4a4, null), TEX_M[th.wall] || 3);
  { let r0 = 99, r1 = 0, sx = 0, n = 0; map.forEach((row, r) => [...row].forEach((ch, c) => { if (ch === '=') { r0 = Math.min(r0, r); r1 = Math.max(r1, r); sx += wx(c); n++; } })); // two lamps are enough for the whole passage
    for (const k of n ? [.22, .78] : []) { const pl = new THREE.PointLight(0xffc47a, 1.1, 11, 2); pl.position.set(sx / n, 2.6, wz(r0) + (r1 - r0) * k); levelGroup.add(pl); const bulb = new THREE.Mesh(new THREE.SphereGeometry(.09, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffe0a8, toneMapped: false })); bulb.position.copy(pl.position).y += .25; bulb.userData.ownGeo = true; levelGroup.add(bulb); } }
  const lin = (h) => new THREE.Color(h).convertSRGBToLinear(); // flat paints: written as seen on screen
  // doors, windows and awnings on wall faces that look onto a street
  const doors = [], frames = [], wood = [], wins = [], iron = [], aw = [[], [], []], shut = [[], [], []];
  const at = (x, z, dc, dr) => (list, u, y, n, wu, h, dn, tilt) => { const g = new THREE.BoxGeometry(dc ? dn : wu, h, dc ? wu : dn); if (tilt) { if (dc) g.rotateZ(-dc * tilt); else g.rotateX(dr * tilt); } g.translate(x + (dc ? dc * n : u), y, z + (dr ? dr * n : u)); list.push(g); }; // u: along the wall, n: out of it
  const windowAt = (B, y0, y1, w, o) => { // plaster surround, a stone sill, a wooden casement with bars and glass, louvred shutters
    const h = y1 - y0, cy = (y0 + y1) / 2, hw = w / 2;
    for (const k of [-1, 1]) B(frames, k * (hw + .06), cy, .05, .12, h, .1); B(frames, 0, y1 + .08, .06, w + .3, .16, .12); B(frames, 0, y0 - .06, .1, w + .34, .1, .2);
    if (!o.open) { B(wins, 0, cy, .012, w, h, .02); for (const k of [-1, 1]) B(wood, k * (hw - .03), cy, .035, .06, h, .05); for (const y of [y0 + .03, y1 - .03]) B(wood, 0, y, .035, w, .06, .05); B(wood, 0, cy, .035, .045, h, .045); B(wood, 0, y0 + h * .66, .033, w, .035, .04); }
    if (o.bars) { for (let k = 0; k < 5; k++) B(iron, -hw + (k + .5) * w / 5, cy, .1, .022, h, .022); for (const f of [.25, .75]) B(iron, 0, y0 + h * f, .1, w, .03, .012); }
    if (o.shut != null) for (const k of [-1, 1]) { const sw = w > 1.5 ? .74 : Math.min(.42, hw), u = k * (hw + .13 + sw / 2), L0 = shut[o.shut], n = .05 + .06;
      for (const e of [-1, 1]) B(L0, u + e * (sw / 2 - .025), cy, n, .05, h, .045); for (const y of [y0 + .03, cy, y1 - .03]) B(L0, u, y, n, sw, .06, .045);
      const m = Math.round(h / .1); for (let q = 1; q < m; q++) B(L0, u, y0 + q * h / m, n, sw - .08, .07, .012, .6); } };
  const used = new Set(), key = (c, r, dc, dr) => c + ',' + r + ',' + dc + ',' + dr;
  for (let r = 1; r < H - 1; r++) for (let c = 1; c < W - 1; c++) { if (map[r][c] !== '#') continue; const hs = inDHouse(c, r);
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { if (!walk(c + dc, r + dr)) continue; const hsh = ((c * 73856093) ^ (r * 19349663) ^ (dc * 83492791 + dr * 2971)) >>> 0;
      const x = wx(c) + dc * .5, z = wz(r) + dr * .5, B = at(x, z, dc, dr), face = (k) => { const a = c + (dc ? 0 : k), b = r + (dc ? k : 0); return a > 0 && b > 0 && a < W && b < H && map[b][a] === '#' && walk(a + dc, b + dr); }, side = (k) => used.has(key(c + (dc ? 0 : k), r + (dc ? k : 0), dc, dr));
      if (side(-1) || side(1)) continue; const wide = face(-1) && face(1); if (!wide) continue; // nothing hangs over a corner or touches its neighbour
      if (hs) { if (hsh % 2) { used.add(key(c, r, dc, dr)); windowAt(B, 1.15, 2.15, .7, { bars: true }); } continue; }
      if (hsh % 7 === 0) { used.add(key(c, r, dc, dr)); for (const k of [-1, 1]) B(frames, k * .57, 1.1, .05, .14, 2.2, .1); B(frames, 0, 2.27, .06, 1.4, .16, .12); for (let k = 0; k < 5; k++) B(doors, (k - 2) * .2, 1.09, .03, .188, 2.18, .05); for (const y of [.4, 1.75]) B(iron, 0, y, .06, .96, .06, .015); B(iron, .36, 1.05, .075, .04, .16, .04);
        if (hsh % 2) { const g = new THREE.BoxGeometry(dc ? .9 : 1.7, .05, dc ? 1.7 : .9); g.rotateX(dr * .32); g.rotateZ(-dc * .32); g.translate(x + dc * .45, 2.62, z + dr * .45); aw[hsh % 3].push(g); } }
      else if (hsh % 3 === 0) { used.add(key(c, r, dc, dr)); if (hsh % 5 === 0) windowAt(B, 1.15, 2.2, .75, { bars: true }); else windowAt(B, 2.45, 3.75, .82, { shut: hsh % 4 === 1 ? 2 : hsh % 2 }); } } }
  // the two houses with a second floor
  { const D = DHOUSE, F = HOUSE.floor, shell = [], steps = [], floors = [], roofs = [], caps = [], kit = tubeKit(), put = (list, x0, x1, z0, z1, o) => { const b = Object.assign({ minx: Math.min(x0, x1), maxx: Math.max(x0, x1), minz: z0, maxz: z1 }, o); solids.push(b); list.push(b); return b; };
    rects(map.map((row, r) => [...row].map((ch, c) => (ch === '#' && inDHouse(c, r) ? '#' : ' ')).join('')), '#').forEach((q) => { const b = addSolid(q.c, q.r, q.w, q.h, D.wall, 0); b.mat = 'wall'; shell.push(b); });
    for (const q of D.list) { const X = (u) => (q.dir > 0 ? q.c0 + u : q.c0 + 8 - u) - W / 2, Z = (v) => q.r0 + v - H / 2;
      for (let k = 0; k < 10; k++) put(steps, X(1 + k * .5), X(1.5 + k * .5), Z(1), Z(3), { h: HOUSE.rise * (k + 1), mat: 'concrete', floor: true });
      put(floors, X(1), X(7), Z(3), Z(5), { h: F, mat: 'wood', floor: true }); put(floors, X(6), X(7), Z(1), Z(3), { h: F, mat: 'wood', floor: true });
      put([], X(1), X(6), Z(2.94), Z(3), { h: F + .95, mat: 'thin', floor: true, bars: true }); kit.run([[X(1), F, Z(3.04)], [X(6), F, Z(3.04)]]); kit.wallRail([X(1.05), HOUSE.rise * 1.1, Z(1)], [X(6), F, Z(1)], [0, 1]);
      put(roofs, X(1), X(7), Z(1), Z(5), { y0: D.ceil, h: D.ceil + .2, mat: 'concrete', roof: true });
      put(shell, X(0), X(1), Z(1), Z(3), { y0: D.door, h: D.wall, mat: 'wall' }); // the wall over the door
      const e = .08, x0 = Math.min(X(0), X(8)), x1 = Math.max(X(0), X(8)); for (const [a, b, c, d] of [[x0 - e, x1 + e, Z(0) - e, Z(0) + .5], [x0 - e, x1 + e, Z(5) + .5, Z(6) + e], [x0 - e, x0 + .5, Z(0) + .5, Z(5) + .5], [x1 - .5, x1 + e, Z(0) + .5, Z(5) + .5]]) caps.push({ minx: a, maxx: b, minz: c, maxz: d, y0: D.wall, h: D.wall + .18 });
      // doorway: wooden posts and a beam, two leaves folded back against the wall, a lantern
      const B = at(X(0), Z(2), -q.dir, 0); for (const k of [-1, 1]) { B(wood, k * .95, D.door / 2, .02, .1, D.door, .16); for (let p = 0; p < 4; p++) B(doors, k * (1.14 + p * .2), 1.15, .05, .188, 2.3, .05); for (const y of [.4, 1.85]) B(iron, k * 1.44, y, .085, .8, .06, .015); }
      B(wood, 0, D.door - .04, .04, 2.3, .16, .22); B(iron, 0, 2.95, .12, .05, .05, .24);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(.16, .24, .16), new THREE.MeshBasicMaterial({ color: 0xffdc9a, toneMapped: false })); lamp.position.set(X(0) - q.dir * .24, 2.8, Z(2)); lamp.userData.ownGeo = true; levelGroup.add(lamp);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(.09, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffe0a8, toneMapped: false })); bulb.position.set(X(4), 5.75, Z(3)); bulb.userData.ownGeo = true; levelGroup.add(bulb);
      const rug = new THREE.Mesh(new THREE.PlaneGeometry(3, 1.3), new THREE.MeshStandardMaterial({ color: lin(0x7a2e22), roughness: 1, map: canvasTex(256, 112, (g, a, b) => { g.fillStyle = '#fff'; g.fillRect(0, 0, a, b); g.strokeStyle = '#e2b24a'; g.lineWidth = 6; g.strokeRect(9, 9, a - 18, b - 18); g.fillStyle = '#4d5f8a'; for (let k = 0; k < 5; k++) { const cx = 38 + k * 45; g.beginPath(); g.moveTo(cx, 28); g.lineTo(cx + 18, b / 2); g.lineTo(cx, b - 28); g.lineTo(cx - 18, b / 2); g.fill(); } }) })); rug.rotation.x = -Math.PI / 2; rug.position.set(X(3.6), F + .012, Z(4)); rug.receiveShadow = true; rug.userData.ownGeo = true; levelGroup.add(rug);
    }
    rects(map, 'w').forEach((q) => { const b = { minx: q.c - W / 2, maxx: q.c + q.w - W / 2, minz: q.r - H / 2, maxz: q.r + q.h - H / 2 }; for (const o of [{ h: D.sill, mat: 'sill' }, { y0: D.top, h: D.wall, mat: 'wall' }]) { const n = Object.assign({}, b, o); solids.push(n); shell.push(n); }
      const hq = inDHouse(q.c, q.r), dr = q.r === hq.r0 ? -1 : q.r === hq.r0 + 5 ? 1 : 0, dc = dr ? 0 : q.c === hq.c0 ? -1 : 1; windowAt(at(wx(q.c) + (q.w - 1) / 2 + dc * .5, wz(q.r) + (q.h - 1) / 2 + dr * .5, dc, dr), D.sill, D.top, Math.max(q.w, q.h), { open: true, shut: hq.dir > 0 ? 0 : 1 }); });
    floors.forEach((b) => shell.push(Object.assign({}, b, { h: F - .16 }))); const slabs = floors.map((b) => Object.assign({}, b, { y0: F - .16 })); // plaster under the wooden floor
    mergeBoxes(shell, surfMat('white_stucco', lin(0xe2bf8e), null), 2); mergeBoxes(caps, surfMat('white_stucco', lin(0xf0e2c8), null), 2); mergeBoxes(steps, surfMat(th.pave, 0xe2cfae, null), 2); mergeBoxes(slabs, surfMat('smooth_concrete_floor', 0xc99f6c, null), 2.5);
    mergeBoxes(roofs, new THREE.MeshStandardMaterial({ color: 0xd9c8a8, roughness: .95, emissive: 0x2a241a }), 2); kit.done(new THREE.MeshStandardMaterial({ color: lin(0x3a3430), roughness: .5, metalness: .6 })); }
  const add = (list, mat) => { if (!list.length) return; const m = new THREE.Mesh(THREE.BufferGeometryUtils.mergeBufferGeometries(list), mat); m.castShadow = true; m.receiveShadow = true; m.userData.ownGeo = true; levelGroup.add(m); list.forEach((g) => g.dispose()); };
  add(frames, surfMat('white_stucco', lin(0xeadcc2), null)); add(doors, new THREE.MeshStandardMaterial({ color: lin(0x7a5233), roughness: .9 })); add(wood, new THREE.MeshStandardMaterial({ color: lin(0x6e4a2c), roughness: .85 })); add(iron, new THREE.MeshStandardMaterial({ color: lin(0x25262a), roughness: .55, metalness: .6 }));
  add(wins, new THREE.MeshStandardMaterial({ roughness: .18, metalness: .25, map: canvasTex(128, 160, (g, a, b) => { // a dim room behind the glass: curtains at the sides, a slanted reflection of the sky
    const k = g.createLinearGradient(0, 0, 0, b); k.addColorStop(0, '#5d7f9c'); k.addColorStop(.45, '#2c3c4a'); k.addColorStop(1, '#171d22'); g.fillStyle = k; g.fillRect(0, 0, a, b);
    for (const m of [0, 1]) for (let i = 0; i < 5; i++) { g.fillStyle = i % 2 ? 'rgba(214,196,160,.55)' : 'rgba(176,156,120,.55)'; g.fillRect(m ? a - (i + 1) * 6 : i * 6, 0, 6, b); }
    g.fillStyle = 'rgba(220,236,250,.2)'; g.beginPath(); g.moveTo(40, 0); g.lineTo(78, 0); g.lineTo(28, b); g.lineTo(-10, b); g.fill(); g.beginPath(); g.moveTo(92, 0); g.lineTo(104, 0); g.lineTo(54, b); g.lineTo(42, b); g.fill(); }) }));
  [0x3f8ba3, 0x5f8a55, 0x9a6438].forEach((col, i) => add(shut[i], new THREE.MeshStandardMaterial({ color: lin(col), roughness: .8 })));
  [0xb4452f, 0x2e6f8e, 0xd6a03e].forEach((col, i) => add(aw[i], new THREE.MeshStandardMaterial({ color: lin(col), roughness: .9, side: THREE.DoubleSide })));
  // palms: a trunk you cannot walk through, fronds overhead
  const trunk = new THREE.MeshStandardMaterial({ color: lin(0x9a7850), roughness: .95 }), leaf = new THREE.MeshStandardMaterial({ color: lin(0x6f9440), roughness: .8, side: THREE.DoubleSide }), tg = [], lg = [];
  for (let r = 1; r < H - 1; r++) for (let c = 1; c < W - 1; c++) { if (map[r][c] !== ',' || ((c * 31 + r * 17) % 23) !== 0 || DHOUSE.list.some((q) => c > q.c0 - 4 && c < q.c0 + 12 && r > q.r0 && r < q.r0 + 11)) continue; // no palm in front of the windows you shoot from
    let open = true; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (!walk(c + a, r + b)) open = false; if (!open) continue;
    addSolid(c, r, 1, 1, 5, .36).mat = 'wood'; L.walk[r * W + c] = 0; const x = wx(c), z = wz(r);
    for (let k = 0; k < 6; k++) { const g = new THREE.CylinderGeometry(.13 - k * .01, .16 - k * .01, .9, 8); g.translate(x + k * k * .012, .45 + k * .88, z); tg.push(g); }
    for (let k = 0; k < 8; k++) { const g = new THREE.PlaneGeometry(.55, 2.4); g.translate(0, 1.2, 0); g.rotateX(1.15); g.rotateY(k / 8 * Math.PI * 2); g.translate(x + .3, 5.3, z); lg.push(g); } }
  add(tg, trunk); add(lg, leaf);
}

/* ================= «Штурм складу»: port warehouse, own layout =================
   a corrugated hall under a roof, a container catwalk along its north wall, an office annex outside with a flat roof;
   both are reached by stairs, and a vent opening in the hall wall joins the annex roof to the catwalk */
const YARD = { roof: [8, 8, 33, 22], top: 7, annex: [27, 5, 33, 7], deck: [20, 9, 32, 10], stairs: [[22, 6, 26, 7], [15, 9, 19, 10]], vent: [29, 8, 30, 8] };
function yardHeights(W, H) {
  L.hf = new Float32Array(W * H); L.stair = new Int8Array(W * H);
  for (const [c0, r0, c1, r1] of [YARD.annex, YARD.deck, YARD.vent]) for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) L.hf[r * W + c] = HOUSE.floor;
  for (const [c0, r0, c1, r1] of YARD.stairs) for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) { L.hf[r * W + c] = HOUSE.rise * 2 * (c - c0 + 1); L.stair[r * W + c] = 1; } // two steps per cell, climbing east
}
function yardBuild(map, W, H, mergeBoxes, addSolid, th) {
  const wx = (c) => c - W / 2 + .5, wz = (r) => r - H / 2 + .5, TOP = YARD.top, F = HOUSE.floor;
  const R4 = ([c0, r0, c1, r1]) => ({ minx: c0 - W / 2, maxx: c1 + 1 - W / 2, minz: r0 - H / 2, maxz: r1 + 1 - H / 2 });
  const solid = (b, o) => { Object.assign(b, o); solids.push(b); return b; };
  const fence = rects(map, '#').map((q) => { const b = addSolid(q.c, q.r, q.w, q.h, th.wallH, 0); b.mat = 'wall'; b.fence = true; return b; });
  mergeBoxes(fence, surfMat(th.wall, th.wallTint, null), TEX_M[th.wall] || 2.7);
  mergeBoxes(fence.map((b) => ({ minx: b.minx - .05, maxx: b.maxx + .05, minz: b.minz - .05, maxz: b.maxz + .05, y0: b.h, h: b.h + .12 })), detMat('paint', 0x6a6e74, { roughness: .6, metalness: .4 }), 1);
  // the hall: corrugated walls up to the roof, the vent opening in the north wall, a roof slab
  const iron = rects(map, 'I').map((q) => { const b = addSolid(q.c, q.r, q.w, q.h, TOP, 0); b.mat = 'wall'; return b; });
  { const v = R4(YARD.vent); iron.push(solid(Object.assign({}, v), { h: F, mat: 'wall', floor: true }), solid(Object.assign({}, v), { y0: 4.9, h: TOP, mat: 'wall' })); }
  { const [c0, r0, c1, r1] = YARD.roof, vc = (c, r) => r === YARD.vent[1] && c >= YARD.vent[0] && c <= YARD.vent[2]; // lintels over the gates and doors in the hall walls
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) { if ((r !== r0 && r !== r1 && c !== c0 && c !== c1) || map[r][c] === 'I' || vc(c, r)) continue;
      const b = addSolid(c, r, 1, 1, TOP, 0); b.y0 = (c === c0 || c === c1) ? 4.2 : 3.4; b.mat = 'wall'; iron.push(b); } }
  mergeBoxes(iron, surfMat('corrugated_iron_03', 0xe4eaf0, null, { metalness: .2 }), TEX_M.corrugated_iron_03);
  const rf = R4(YARD.roof), roof = { minx: rf.minx - .3, maxx: rf.maxx + .3, minz: rf.minz - .3, maxz: rf.maxz + .3, y0: TOP, h: TOP + .25 };
  solid(Object.assign({}, roof), { mat: 'metal', roof: true, deck: true }); mergeBoxes([roof], surfMat('corrugated_iron_03', 0x7d8792, null, { metalness: .35 }), 2);
  // hall floor: worn concrete over the yard asphalt
  const plane = (q, y, tex) => { const g = new THREE.PlaneGeometry(q.w, q.h); g.rotateX(-Math.PI / 2); g.translate(wx(q.c) - .5 + q.w / 2, y, wz(q.r) - .5 + q.h / 2); const ps = g.attributes.position, uv = g.attributes.uv; for (let i = 0; i < ps.count; i++) uv.setXY(i, ps.getX(i) / TEX_M[tex], ps.getZ(i) / TEX_M[tex]); return g; };
  const inner = map.map((row, r) => [...row].map((ch, c) => (c >= YARD.roof[0] && c <= YARD.roof[2] && r >= YARD.roof[1] && r <= YARD.roof[3] && ch !== 'I' && ch !== '#' ? ';' : ' ')).join(''));
  const hq = rects(inner, ';'); if (hq.length) { const m = new THREE.Mesh(THREE.BufferGeometryUtils.mergeBufferGeometries(hq.map((q) => plane(q, .012, 'concrete_floor_worn_001'))), surfMat('concrete_floor_worn_001', 0xd8d8d4, null, { polygonOffset: true, polygonOffsetFactor: -1 })); m.receiveShadow = true; m.userData.ownGeo = true; levelGroup.add(m); }
  // annex: plastered office block, gravel roof, windows and a door on the yard side
  const an = R4(YARD.annex); solid(Object.assign({}, an), { h: F, mat: 'wall', floor: true });
  mergeBoxes([{ minx: an.minx, maxx: an.maxx, minz: an.minz, maxz: an.maxz, h: F - .02 }], surfMat('plastered_wall', 0xc9c2b4, null), 2.5);
  mergeBoxes([{ minx: an.minx - .06, maxx: an.maxx + .06, minz: an.minz - .06, maxz: an.maxz + .06, y0: F - .02, h: F }], surfMat('tarred_gravel', 0xb8b4ac, null), 2.2);
  const dark = [], frames = [], steps = [], gBox = (list, x0, x1, y0, y1, z0, z1) => list.push({ minx: Math.min(x0, x1), maxx: Math.max(x0, x1), minz: Math.min(z0, z1), maxz: Math.max(z0, z1), y0, h: y1 });
  for (let k = 0; k < 3; k++) { const x = an.minx + 1.2 + k * 2.2; gBox(frames, x - .55, x + .55, 1.15, 2.25, an.minz - .06, an.minz); gBox(dark, x - .45, x + .45, 1.25, 2.15, an.minz - .08, an.minz - .04); }
  gBox(frames, an.maxx, an.maxx + .06, 0, 2.25, an.minz + .4, an.minz + 1.6); gBox(dark, an.maxx + .04, an.maxx + .08, 0, 2.15, an.minz + .5, an.minz + 1.5);
  // container catwalk: high-cube containers in two colours, a steel deck on top
  const dk = R4(YARD.deck); solid(Object.assign({}, dk), { h: F, mat: 'metal', floor: true });
  const cols = [0xa8453a, 0x3f6f9a], n = 2, len = (dk.maxx - dk.minx) / n;
  for (let i = 0; i < n; i++) mergeBoxes([{ minx: dk.minx + i * len + .04, maxx: dk.minx + (i + 1) * len - .04, minz: dk.minz + .02, maxz: dk.maxz - .02, h: F - .1 }], surfMat('corrugated_iron_03', cols[i], null, { metalness: .4 }), 1.2);
  mergeBoxes([{ minx: dk.minx, maxx: dk.maxx, minz: dk.minz, maxz: dk.maxz + .05, y0: F - .1, h: F }], new THREE.MeshStandardMaterial({ map: TEX.metal_plate, color: 0x5a6068, roughness: .5, metalness: .6 }), 1);
  // stairs: two steps per cell, posts on both sides
  const kit = tubeKit(), stone = [], cope = [], bars = (x0, x1, z0, z1, h) => solid({ minx: x0, maxx: x1, minz: z0, maxz: z1 }, { h, mat: 'thin', floor: true, bars: true }); // a railing stops a body, not a bullet or a look
  for (const st of YARD.stairs) { const b = R4(st), nk = (st[2] - st[0] + 1) * 2, roofway = st === YARD.stairs[0];
    if (roofway) { // the way to the roof is part of the building: stone steps between the hall wall and a plastered parapet with a coping, a handrail on the wall
      const z0 = b.minz - .2, z1 = b.minz, up = .9, len = b.maxx - b.minx, top = HOUSE.rise * nk;
      for (let k = 0; k < nk; k++) { const x0 = b.minx + k * .5, h = HOUSE.rise * (k + 1); stone.push(solid({ minx: x0, maxx: x0 + .5, minz: b.minz, maxz: b.maxz }, { h, mat: 'concrete', floor: true })); cope.push({ minx: x0 - .03, maxx: x0 + .05, minz: z1, maxz: b.maxz, y0: h - .05, h: h + .006 }); solid({ minx: x0, maxx: x0 + .5, minz: z0, maxz: z1 }, { h: h + up, mat: 'wall' }); }
      const sh = new THREE.Shape(); sh.moveTo(0, 0); sh.lineTo(len, 0); sh.lineTo(len, top + up); sh.lineTo(0, HOUSE.rise + up); const g = new THREE.ExtrudeGeometry(sh, { depth: .2, bevelEnabled: false }); { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 2.5, uv.getY(i) / 2.5); } g.translate(b.minx, 0, z0);
      const wall = new THREE.Mesh(g, surfMat('plastered_wall', 0xc9c2b4, null)); wall.castShadow = wall.receiveShadow = true; wall.userData.ownGeo = true; levelGroup.add(wall);
      const rise = top - HOUSE.rise, a = Math.atan2(rise, len), bar = (w, h, z, y) => { const q = new THREE.BoxGeometry(Math.hypot(len, rise), h, w); q.rotateZ(a); q.translate(b.minx + len / 2, HOUSE.rise + rise / 2 + y, z); return q; };
      const cap = new THREE.Mesh(bar(.3, .09, (z0 + z1) / 2, up + .04), surfMat('concrete_floor_worn_001', 0xffffff, null)); cap.castShadow = true; cap.userData.ownGeo = true; levelGroup.add(cap);
      kit.wallRail([b.minx + .05, HOUSE.rise * 1.1, b.maxz], [b.maxx, top + HOUSE.rise, b.maxz], [0, -1]);
      stone.push(solid({ minx: b.minx - .34, maxx: b.minx, minz: z0 - .07, maxz: z1 + .07 }, { h: 1.3, mat: 'wall' })); cope.push({ minx: b.minx - .4, maxx: b.minx + .04, minz: z0 - .13, maxz: z1 + .13, y0: 1.3, h: 1.4 }); // newel post
      continue; }
    for (let k = 0; k < nk; k++) { const x0 = b.minx + k * .5; steps.push(solid({ minx: x0, maxx: x0 + .5, minz: b.minz, maxz: b.maxz }, { h: HOUSE.rise * (k + 1), mat: 'metal', floor: true })); }
    for (let k = 0; k < nk; k++) for (const z of [b.maxz - .06]) bars(b.minx + k * .5, b.minx + k * .5 + .5, z, z + .06, HOUSE.rise * (k + 1) + .94);
    const base = HOUSE.rise, on = (x) => HOUSE.rise * (Math.min(nk - 1, Math.max(0, Math.floor((x - b.minx) / .5 + 1e-6))) + 1), z = b.maxz - .04; // one line: up the flight, then along the edge of the catwalk to the wall
    kit.run([[b.minx + .06, base + .06 * 2 * HOUSE.rise, z], [b.maxx, F, z], [dk.maxx - .03, F, z]], (x, zz, y) => (x < b.maxx - .01 ? on(x) : y));
    kit.wallRail([b.minx + .05, base * 1.1, b.minz], [b.maxx, F, b.minz], [0, 1]); }
  mergeBoxes(steps, surfMat('concrete_floor_worn_001', 0xd8d5cc, null), 3); mergeBoxes(stone, surfMat('concrete_floor_worn_001', 0xe6e2d8, null), 3); mergeBoxes(cope, surfMat('concrete_floor_worn_001', 0xffffff, null), 3);
  // rails along the open edges of the catwalk and the annex roof
  bars(dk.minx, dk.maxx, dk.maxz - .06, dk.maxz, F + .96);
  // second flight: from the annex roof west over the yard to a landing, then out onto the roof of the hall (14 x 0.28 = 3.92 m)
  { const T0 = an.minx, z0 = an.minz - .8, z1 = an.minz + .75, n2 = 14, LX = T0 - n2 * .5, L0 = LX - 2, RT = TOP + .25, re = roof.minz, st2 = (k) => F + HOUSE.rise * (k + 1), slab = [], posts = [];
    const deck = (x0, x1, za, zb, y0, h) => solid({ minx: x0, maxx: x1, minz: za, maxz: zb }, { y0, h, mat: 'concrete', floor: true, deck: true });
    const guard = (x0, x1, za, zb, y0, h) => solid({ minx: x0, maxx: x1, minz: za, maxz: zb }, { y0, h: h + .96, mat: 'thin', floor: true, bars: true });
    for (let k = 0; k < n2; k++) { const x1 = T0 - k * .5, h = st2(k); deck(x1 - .5, x1, z0, z1, h - .5, h); for (const z of [z0, z1 - .06]) guard(x1 - .5, x1, z, z + .06, h - .3, h); }
    slab.push(deck(T0, T0 + 2, z0, an.minz, F - .22, F), deck(L0, LX, z0, re, TOP - .22, TOP));
    const sh = new THREE.Shape(); sh.moveTo(0, F - .22); sh.lineTo(0, st2(0)); for (let k = 0; k < n2; k++) { sh.lineTo(-(k + 1) * .5, st2(k)); if (k < n2 - 1) sh.lineTo(-(k + 1) * .5, st2(k + 1)); } sh.lineTo(-n2 * .5, TOP - .22); sh.lineTo(-n2 * .5 + .5, TOP - .22);
    const g = new THREE.ExtrudeGeometry(sh, { depth: z1 - z0, bevelEnabled: false }); { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 3, uv.getY(i) / 3); } g.translate(T0, 0, z0);
    const fl = new THREE.Mesh(g, surfMat('concrete_floor_worn_001', 0xe6e2d8, null)); fl.castShadow = fl.receiveShadow = true; fl.userData.ownGeo = true; levelGroup.add(fl);
    for (const [c, r, y] of [[18, 4, TOP - .22], [22, 4, F + 2.1]]) { const x = wx(c), z = wz(r); posts.push(solid({ minx: x - .15, maxx: x + .15, minz: z - .15, maxz: z + .15 }, { h: y, mat: 'wall' })); L.walk[r * W + c] = 0; } // columns down to the yard
    mergeBoxes(slab.concat(posts), surfMat('concrete_floor_worn_001', 0xe6e2d8, null), 3);
    const lip = []; for (let k = 0; k < n2; k++) lip.push({ minx: T0 - k * .5 - .05, maxx: T0 - k * .5 + .004, minz: z0, maxz: z1, y0: st2(k) - .05, h: st2(k) + .005 }); mergeBoxes(lip, new THREE.MeshStandardMaterial({ color: 0xe8b020, roughness: .7 }), 1);
    const foot = (x, z, y) => (x < T0 && x > LX && z < an.minz + 1 && y < TOP - .01 ? st2(Math.min(n2 - 1, Math.max(0, Math.floor((T0 - x) / .5 - 1e-6)))) : y), o = .04, za = an.minz + o, xe = an.maxx - o, bx = T0 + 2 - o;
    kit.run([[L0 + o, TOP, re - .04], [L0 + o, TOP, z0 + o], [LX + .5, TOP, z0 + o], [T0 + .5, F, z0 + o], [bx, F, z0 + o], [bx, F, za], [xe, F, za], [xe, F, an.maxz - .03]], foot);
    kit.run([[T0 - .06, F + HOUSE.rise * 1.12, z1 - o], [LX + .5, TOP, z1 - o], [LX - o, TOP, z1 - o], [LX - o, TOP, re - .04]], foot);
    guard(L0, L0 + .06, z0, re, TOP - .2, TOP); guard(L0, LX, z0, z0 + .06, TOP - .2, TOP); guard(LX - .06, LX, z1 - .06, re, TOP - .2, TOP);
    guard(T0, T0 + 2, z0, z0 + .06, F - .2, F); guard(T0 + 1.94, T0 + 2, z0, an.minz + .06, F - .2, F); guard(T0 + 2, an.maxx, an.minz, an.minz + .06, F - .2, F); guard(an.maxx - .06, an.maxx, an.minz, an.maxz, F - .2, F);
    // the roof itself: gravel, a railing all around with the way out at the landing, two air handlers as cover
    const q = { minx: roof.minx + .12, maxx: roof.maxx - .12, minz: roof.minz + .12, maxz: roof.maxz - .12 }, e = q.minz;
    mergeBoxes([{ minx: roof.minx, maxx: roof.maxx, minz: roof.minz, maxz: roof.maxz, y0: RT, h: RT + .012 }], surfMat('tarred_gravel', 0xb8b4ac, null), 2.2);
    kit.run([[LX - o, RT, e], [q.maxx, RT, e], [q.maxx, RT, q.maxz], [q.minx, RT, q.maxz], [q.minx, RT, e], [L0 + o, RT, e]]);
    guard(LX - .06, q.maxx, e - .03, e + .03, TOP, RT); guard(q.minx, L0 + .06, e - .03, e + .03, TOP, RT); guard(q.minx, q.maxx, q.maxz - .03, q.maxz + .03, TOP, RT); guard(q.minx - .03, q.minx + .03, e, q.maxz, TOP, RT); guard(q.maxx - .03, q.maxx + .03, e, q.maxz, TOP, RT);
    const unit = [], cap = [], grill = []; for (const [x, z] of [[-7.5, -2.5], [5.5, -4], [-1, 3]]) { const b = { minx: x - 1.1, maxx: x + 1.1, minz: z - .7, maxz: z + .7 }; unit.push(solid(Object.assign({}, b), { y0: RT, h: RT + 1.25, mat: 'metal', deck: true })); cap.push({ minx: b.minx - .05, maxx: b.maxx + .05, minz: b.minz - .05, maxz: b.maxz + .05, y0: RT + 1.25, h: RT + 1.31 });
      for (let k = 0; k < 7; k++) for (const s2 of [b.minz - .012, b.maxz]) grill.push({ minx: x - .85, maxx: x + .85, minz: s2, maxz: s2 + .012, y0: RT + .2 + k * .13, h: RT + .27 + k * .13 }); }
    mergeBoxes(unit, detMat('paint', 0xaeb4ba, { roughness: .5, metalness: .4 }), 1); mergeBoxes(cap, detMat('paint', 0x7c838b, { roughness: .5, metalness: .5 }), 1); mergeBoxes(grill, detMat('paint', 0x2b3036, { roughness: .6, metalness: .4 }), 1);
  }
  kit.done(steelRail());
  // vent opening: a dark steel frame in the wall
  const vt = R4(YARD.vent);
  for (const q of [[vt.minx - .1, vt.maxx + .1, F - .02, F + .1], [vt.minx - .1, vt.maxx + .1, 4.82, 4.95], [vt.minx - .1, vt.minx + .02, F, 4.95], [vt.maxx - .02, vt.maxx + .1, F, 4.95]]) gBox(frames, q[0], q[1], q[2], q[3], vt.minz - .05, vt.maxz + .05);
  mergeBoxes(frames, detMat('paint', 0x3a3f46, { roughness: .5, metalness: .6 }), 1); mergeBoxes(dark, new THREE.MeshStandardMaterial({ color: 0x24303c, roughness: .2, metalness: .4 }), 1);
  // hall lights: lamps under the roof and a few real lights
  const lamps = []; for (const x of [12.5, 20.5, 28.5]) for (const z of [12.5, 19.5]) { const px = x - W / 2, pz = z - H / 2; gBox(lamps, px - .6, px + .6, TOP - .12, TOP - .04, pz - .15, pz + .15); }
  for (const x of [12.5, 20.5, 28.5]) { const pl = new THREE.PointLight(0xfff1dc, 1.9, 20, 2); pl.position.set(x - W / 2, TOP - .5, 16 - H / 2); levelGroup.add(pl); }
  mergeBoxes(lamps, new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff4e0).multiplyScalar(1.8), toneMapped: false }), 1);
}
export { YARD, desertBuild, desertHeights, yardBuild, yardHeights };
