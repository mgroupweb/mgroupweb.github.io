import '../core/input.js'; // keeps evaluation order
import { SOLID } from '../data/levels.js';
import { V3, boxGeo, seededRnd, tmpM, tmpQ, tmpV, tmpV2 } from '../core/math.js';
import { renderer, scene } from '../engine/renderer.js';
import { MODELS, TEX, TEX_LINKS, TEX_MATS, TEX_USED, canvasTex, detMat, gltfLoader, loadModel, surfMat } from '../engine/assets.js';
import { L, levelGroup, setLevelGroup, solids } from '../core/state.js';
import { shards } from '../physics/world.js';
import { decals, sparks } from '../fx/pools.js';
import { YARD } from './layouts.js';
import { PIT } from './build.js';


/* ================= LEVEL BUILD ================= */
function clearLevel() {
  if (levelGroup) {
    scene.remove(levelGroup);
    levelGroup.traverse((o) => { if (o.isMesh || o.isInstancedMesh) { if (!o.isSkinnedMesh) o.geometry.dispose(); /* shared shapes are uploaded again when the next map needs them */ if (o.isSkinnedMesh) o.skeleton.dispose(); if (o.isInstancedMesh) o.dispose(); } else if (o.isLight && o.shadow && o.shadow.map) { o.shadow.map.dispose(); o.shadow.map = null; } });
  }
  for (const k in TEX_MATS) TEX_MATS[k] = []; TEX_LINKS.length = 0; TEX_USED.clear(); // materials of the old map are gone
  setLevelGroup(new THREE.Group()); scene.add(levelGroup); solids.length = 0; if (L) { L.wins = []; L.panes = []; }
  for (const m of shards) m.visible = false;
  for (const s of sparks) s.visible = false; for (const d of decals) d.visible = false;
}
// prepared instanced models: normalized so that bbox fits a unit cube footprint (min y = 0)
const PREP = {};
function liteGeo(geo, n) { // fewer triangles for a prop drawn hundreds of times: vertices of one texture island that share a cell of an n x n x n grid become one
  if (!geo.index) return geo; const ix = geo.index, pos = geo.attributes.position, N = pos.count, root = new Int32Array(N); for (let i = 0; i < N; i++) root[i] = i;
  const find = (i) => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
  for (let i = 0; i < ix.count; i += 3) { const a = find(ix.getX(i)); root[find(ix.getX(i + 1))] = a; root[find(ix.getX(i + 2))] = a; }
  geo.computeBoundingBox(); const b = geo.boundingBox, s = b.getSize(new V3()), cells = new Map(), q = (v, lo, d) => Math.round((v - lo) / (d || 1) * n), rep = new Int32Array(N);
  const at = (i) => [q(pos.getX(i), b.min.x, s.x), q(pos.getY(i), b.min.y, s.y), q(pos.getZ(i), b.min.z, s.z)];
  const off = (i, c) => Math.abs((pos.getX(i) - b.min.x) / (s.x || 1) * n - c[0]) + Math.abs((pos.getY(i) - b.min.y) / (s.y || 1) * n - c[1]) + Math.abs((pos.getZ(i) - b.min.z) / (s.z || 1) * n - c[2]);
  const keys = new Array(N); for (let i = 0; i < N; i++) { const c = at(i), k = keys[i] = find(i) + '_' + c.join('_'), d = off(i, c), was = cells.get(k); if (!was || d < was[1]) cells.set(k, [i, d]); }
  for (let i = 0; i < N; i++) rep[i] = cells.get(keys[i])[0];
  const out = [], seen = new Set(); for (let i = 0; i < ix.count; i += 3) { const a = rep[ix.getX(i)], c = rep[ix.getX(i + 1)], d = rep[ix.getX(i + 2)]; if (a === c || c === d || a === d) continue; const k = [a, c, d].sort((x, y) => x - y).join(); if (seen.has(k)) continue; seen.add(k); out.push(a, c, d); }
  const g = geo.clone(); g.setIndex(out); return g;
}
function prepModel(key) {
  if (PREP[key]) return PREP[key];
  const root = MODELS[key].scene; root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root), size = box.getSize(new V3()), parts = [];
  root.traverse((o) => { if (o.isMesh) { if (/^(crate|carton)/.test(key) && !o.material.userData.aged) { o.material.userData.aged = 1; o.material.color.multiply(key === 'carton' ? new THREE.Color(.66, .58, .52) : new THREE.Color(.58, .72, .80)); o.material.roughness = .92; } o.material.side = THREE.FrontSide; parts.push({ geo: key === 'carton' ? liteGeo(o.geometry, 16) : o.geometry, mat: o.material, local: o.matrixWorld.clone(), name: o.name }); } });
  const norm = new THREE.Matrix4().makeScale(1 / size.x, 1 / size.y, 1 / size.z).multiply(new THREE.Matrix4().makeTranslation(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2));
  return (PREP[key] = { parts, norm, size });
}
// real-world size of a prop from its own proportions: scale so that one axis has the given length
function dimsBy(key, axis, len) { const sz = prepModel(key).size, k = len / sz[axis]; return { w: sz.x * k, h: sz.y * k, d: sz.z * k }; }
function instances(key, list, tint) { // list of {x,z,w,h,d,rot,y[,col]}; tint(part) says which parts take the per-instance colour
  if (!list.length) return;
  const pm = prepModel(key);
  for (const part of pm.parts) {
    const im = new THREE.InstancedMesh(part.geo, part.mat, list.length);
    list.forEach((p, i) => {
      tmpM.compose(tmpV.set(p.x, p.y || 0, p.z), tmpQ.setFromAxisAngle(tmpV2.set(0, 1, 0), p.rot || 0), new V3(p.w, p.h, p.d));
      tmpM.multiply(pm.norm).multiply(part.local); im.setMatrixAt(i, tmpM);
      if (tint && p.col !== undefined && tint(part)) im.setColorAt(i, new THREE.Color(p.col).multiplyScalar(p.colK || 1));
    });
    im.castShadow = true; im.receiveShadow = true; levelGroup.add(im);
  }
}
/* ================= MESH MAPS =================
   Whole 3D scenes from Sketchfab (CC-BY, see assets/CREDITS.md). Their walk grid, floor heights, spawns and sites were
   baked offline into meshmaps.js by ray casts; here the model is placed on that grid. Walls are invisible boxes along
   the blocked cells, raised floor is boxes of the baked height, so movement, bullets, bots and bodies keep working. */
const MESH_URL = {}; // mesh maps removed 17.12 (open edges, 75 cm steps); the loader stays for a future own model
function meshMapLoad(key) { return MODELS['map_' + key] ? Promise.resolve(MODELS['map_' + key]) : loadModel('map_' + key, MESH_URL[key]).then(() => MODELS['map_' + key]); }
function meshMapBuild(def, MM, W, H) {
  scene.background = canvasTex(4, 256, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, def.mesh === 'arena' ? '#1d2440' : '#5f86b8'); gr.addColorStop(.6, def.mesh === 'arena' ? '#3b4a74' : '#a9c1dc'); gr.addColorStop(1, def.mesh === 'arena' ? '#56658f' : '#e9e2d2'); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
  const grp = levelGroup, put = (src) => {
    if (!L || L.def !== def || levelGroup !== grp) return;
    const o = src.scene.clone(true); o.position.set(-(MM.x0 + W / 2), -MM.base, -(MM.z0 + H / 2));
    o.traverse((m) => { if (!m.isMesh) return; m.castShadow = true; m.receiveShadow = true; const ms = Array.isArray(m.material) ? m.material : [m.material]; ms.forEach((x) => { x.side = THREE.FrontSide; if (x.map) x.map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); }); });
    grp.add(o); L.meshObj = o;
  };
  meshMapLoad(def.mesh).then(put).catch((e) => console.warn('mesh map', def.mesh, e));
}
function rects(map, ch) { // greedy rectangle merge for char
  const H = map.length, W = map[0].length, used = new Uint8Array(W * H), out = [];
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    if (map[r][c] !== ch || used[r * W + c]) continue;
    let w = 1; while (c + w < W && map[r][c + w] === ch && !used[r * W + c + w]) w++;
    let h = 1; outer: while (r + h < H) { for (let k = 0; k < w; k++) if (map[r + h][c + k] !== ch || used[(r + h) * W + c + k]) break outer; h++; }
    for (let rr = r; rr < r + h; rr++) for (let cc = c; cc < c + w; cc++) used[rr * W + cc] = 1;
    out.push({ c, r, w, h });
  }
  return out;
}
// brand signage: the Mgroup logo painted on long office walls, every few metres, alternating with a navy acrylic sign
let LOGO_TEX = null, LOGO_TEX_W = null, LOGO_TEX_B = null, EMBLEM_TEX = null;
// team portraits for the office walls (photos from mgroupweb.com/about-us/)
const TEAM_PICS = [{ f: 'oleh-stupak', n: 'Oleh Stupak' }, { f: 'iryna-mosiiuk', n: 'Iryna Mosiiuk' }, { f: 'tetiana-shokhanova', n: 'Tetiana Shokhanova' }, { f: 'vita', n: 'Vita Romanenko' }, { f: 'vladyslav-hurskyi', n: 'Vladyslav Hurskyi' }];
const nameTex = (n) => canvasTex(256, 48, (g, w, h) => { g.fillStyle = '#1f2544'; g.fillRect(0, 0, w, h); g.fillStyle = '#ffffff'; g.font = 'bold 20px sans-serif'; g.textAlign = 'center'; g.fillText(n, w / 2, 22); g.fillStyle = '#40d0ff'; g.font = 'bold 12px sans-serif'; g.fillText('MGROUP', w / 2, 40); });
function logoTexture(svg) {
  return new Promise((res) => { const img = new Image(); img.onload = () => { const c = document.createElement('canvas'); c.width = 1024; c.height = 256; const g = c.getContext('2d'); g.drawImage(img, 24, 6, 976, 236); const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.anisotropy = 4; res(t); }; img.onerror = () => res(null); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
}
function loadLogo() {
  const txl = new THREE.TextureLoader(), pic = (url) => new Promise((res) => txl.load(url, (t) => { t.encoding = THREE.sRGBEncoding; t.anisotropy = 4; res(t); }, null, () => res(null)));
  const emblem = fetch('assets/img/logo_ind.svg').then((r) => r.text()).then((svg) => new Promise((res) => { const img = new Image(); img.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 256; c.getContext('2d').drawImage(img, 0, 0, 256, 256); const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; res(t); }; img.onerror = () => res(null); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); })).then((t) => { EMBLEM_TEX = t; }).catch(() => {});
  const dark = fetch('assets/img/logo-full-black.svg').then((r) => r.text()).then(logoTexture).then((t) => { LOGO_TEX_B = t; }).catch(() => {});
  const team = Promise.all(TEAM_PICS.map((p) => pic('assets/img/team/' + p.f + '.jpg').then((t) => { p.tex = t; })));
  return Promise.all([emblem, dark, team, fetch('assets/img/mgroup-logo.svg').then((r) => r.text()).then((svg) => Promise.all([logoTexture(svg), logoTexture(svg.replace(/fill="#5A58E2"/g, 'fill="#ffffff"'))])).then(([a, b]) => { LOGO_TEX = a; LOGO_TEX_W = b; }).catch(() => {})]);
}
const WAY_MAT = {};
function wayMat(t, exit, w) { // plain printed wall sign: white text on green (exit) or on navy
  const k = t + exit; if (WAY_MAT[k]) return WAY_MAT[k]; const pw = Math.round(w * 400);
  const tex = canvasTex(pw, 96, (g, cw, ch) => { g.fillStyle = exit ? '#127a3e' : '#1f2544'; g.fillRect(0, 0, cw, ch); g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineWidth = 4; g.strokeRect(6, 6, cw - 12, ch - 12);
    g.fillStyle = '#fff'; g.font = '700 46px Inter, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t + (exit ? '  →' : ''), cw / 2, ch / 2 + 2); });
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; const face = exit ? new THREE.MeshBasicMaterial({ map: tex }) : new THREE.MeshStandardMaterial({ map: tex, roughness: .6 }), side = detMat('brushed', exit ? 0x2f8a52 : 0x3a4060, { roughness: .4, metalness: .6 });
  return (WAY_MAT[k] = [side, side, side, side, face, side]);
}
function placeLogos(map, W, H, wx, wz, wallH, furnish, darkWalls, windows) {
  const wall = (r, c) => r >= 0 && r < H && c >= 0 && c < W && map[r][c] === '#', open = (r, c) => r >= 0 && r < H && c >= 0 && c < W && L.walk[r * W + c];
  const floorAt = (r, c) => open(r, c) && map[r][c] === '.';
  const spots = [], dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    if (!wall(r, c)) continue;
    for (const [dr, dc] of dirs) {
      const nr = r + Math.abs(dc), nc = c + Math.abs(dr); // next wall cell along the face
      const isWin = (rr, cc) => windows && (rr === 0 || cc === 0 || rr === H - 1 || cc === W - 1); // outer walls carry the city windows (decorInterior), no room for a sign
      if (isWin(r, c) || isWin(nr, nc)) continue;
      if (!wall(nr, nc) || !open(r + dr, c + dc) || !open(nr + dr, nc + dc) || !open(r + 2 * dr, c + 2 * dc) || !open(r + 3 * dr, c + 3 * dc) || !open(nr + 2 * dr, nc + 2 * dc) || !open(nr + 3 * dr, nc + 3 * dc)) continue;
      const x = (wx(c) + wx(nc)) / 2 + dc * .5, z = (wz(r) + wz(nr)) / 2 + dr * .5;
      if (spots.some((p) => Math.hypot(p.x - x, p.z - z) < 4.5)) continue;
      spots.push({ x, z, nx: dc, nz: dr, cells: [[r + dr, c + dc], [nr + dr, nc + dc]], free: floorAt(r + dr, c + dc) && floorAt(nr + dr, nc + dc), a: [wx(c), wz(r)], b: [wx(nc), wz(nr)] });
    }
  }
  // every third spot: a sign; the rest get furniture (only on plain floor cells, which then become solid for bots)
  const signs = [], sofas = [], cabs = [], bigPlants = [], pend = [];
  const sd = dimsBy('sofa', 'x', 2.0), cd = dimsBy('cabinet', 'y', 1.05), bd = dimsBy('plant_big', 'y', 1.45), ld = dimsBy('lamp_pend', 'x', .5);
  const block = (sp, cx, cz, along, depth, h) => {
    const ax = sp.nx !== 0, bx = { minx: cx - (ax ? depth : along) / 2, maxx: cx + (ax ? depth : along) / 2, minz: cz - (ax ? along : depth) / 2, maxz: cz + (ax ? along : depth) / 2, h }; solids.push(bx); return bx;
  };
  spots.forEach((sp, i) => {
    const kind = i % 3, rot = Math.atan2(sp.nx, sp.nz);
    if (kind === 0 || !sp.free || !furnish) { signs.push(sp); return; }
    sp.cells.forEach(([r, c]) => { L.walk[r * W + c] = 0; });
    if (kind === 1) {
      const cx = sp.x + sp.nx * (sd.d / 2 + .04), cz = sp.z + sp.nz * (sd.d / 2 + .04);
      sofas.push({ x: cx, z: cz, w: sd.w, h: sd.h, d: sd.d, rot }); block(sp, cx, cz, sd.w, sd.d, .5).mat = 'fabric';
      pend.push({ x: sp.x + sp.nx * 1.6, z: sp.z + sp.nz * 1.6, y: wallH - ld.h - .5, w: ld.w, h: ld.h, d: ld.d, rot: 0 });
    } else {
      const fx = sp.a[0] + sp.nx * .5, fz = sp.a[1] + sp.nz * .5, gx = sp.b[0] + sp.nx * .5, gz = sp.b[1] + sp.nz * .5;
      const cx = fx + sp.nx * (cd.d / 2 + .03), cz = fz + sp.nz * (cd.d / 2 + .03);
      cabs.push({ x: cx, z: cz, w: cd.w, h: cd.h, d: cd.d, rot }); block(sp, cx, cz, cd.w, cd.d, cd.h).mat = 'wood';
      const px = gx + sp.nx * .4, pz = gz + sp.nz * .4; bigPlants.push({ x: px, z: pz, w: bd.w, h: bd.h, d: bd.d, rot: i }); block(sp, px, pz, .5, .5, 1.1).mat = 'plant';
    }
  });
  instances('sofa', sofas); instances('cabinet', cabs); instances('plant_big', bigPlants); instances('lamp_pend', pend);
  if (pend.length) { const pl = new THREE.InstancedMesh(new THREE.CylinderGeometry(.004, .004, .5, 4), new THREE.MeshBasicMaterial({ color: 0x111111 }), pend.length); pend.forEach((p, i) => { tmpM.makeTranslation(p.x, wallH - .25, p.z); pl.setMatrixAt(i, tmpM); }); levelGroup.add(pl); }
  const mPaint = new THREE.MeshStandardMaterial({ map: LOGO_TEX, transparent: true, roughness: .9, polygonOffset: true, polygonOffsetFactor: -2 });
  const mWhite = new THREE.MeshBasicMaterial({ map: LOGO_TEX_W, transparent: true, polygonOffset: true, polygonOffsetFactor: -4 });
  const mPlate = new THREE.MeshStandardMaterial({ color: 0x1f2544, roughness: .35, metalness: .2 }), mEdge = new THREE.MeshBasicMaterial({ color: 0x40d0ff });
  const gLogo = new THREE.PlaneGeometry(1.9, .475), gPlate = new THREE.BoxGeometry(2.3, .78, .04), gEdge = new THREE.BoxGeometry(2.3, .03, .045);
  const mDark = LOGO_TEX_B && new THREE.MeshStandardMaterial({ map: LOGO_TEX_B, transparent: true, roughness: .9, polygonOffset: true, polygonOffsetFactor: -2 });
  const mEmb = EMBLEM_TEX && new THREE.MeshStandardMaterial({ map: EMBLEM_TEX, roughness: .6, polygonOffset: true, polygonOffsetFactor: -2 });
  const mFrame = new THREE.MeshStandardMaterial({ color: 0x15171c, roughness: .5, metalness: .3 }), gFrame = new THREE.BoxGeometry(.62, .8, .035), gPhoto = new THREE.PlaneGeometry(.52, .52), gName = new THREE.PlaneGeometry(.52, .1);
  const pics = TEAM_PICS.filter((t) => t.tex); let pn = 0;
  const portrait = (g, x) => { const t = pics[pn++ % pics.length]; const f = new THREE.Mesh(gFrame, mFrame); f.position.set(x, 0, .018); g.add(f);
    const ph = new THREE.Mesh(gPhoto, t.mat || (t.mat = new THREE.MeshStandardMaterial({ map: t.tex, roughness: .55 }))); ph.position.set(x, .08, .037); g.add(ph);
    const nm = new THREE.Mesh(gName, t.nmat || (t.nmat = new THREE.MeshBasicMaterial({ map: nameTex(t.n) }))); nm.position.set(x, -.27, .037); g.add(nm); };
  // branding is rare: one lit Mgroup plate and one emblem per map; the other spots get team portraits (offices) or ordinary wayfinding signs
  const th = (L.def && L.def.theme) || '', WAY = th === 'showroom' ? ['СЕРВІС', 'ВИДАЧА АВТО', 'ТЕСТ-ДРАЙВ', 'КАСА'] : th === 'office' || th === 'lobby' ? ['ПЕРЕГОВОРНА 1', 'КУХНЯ', 'ІТ-ВІДДІЛ', 'ПЕРЕГОВОРНА 2'] : th === 'server' || th === 'dc' ? ['СЕРВЕРНА 2', 'ТІЛЬКИ ПЕРСОНАЛ', 'ЩИТОВА'] : th === 'parking' ? ['P1', 'ВИЇЗД', 'ЛІФТ', 'P2'] : th === 'warehouse' ? ['СЕКЦІЯ C', 'ВАНТАЖНА ЗОНА', 'СЕКЦІЯ D'] : ['ТІЛЬКИ ПЕРСОНАЛ', 'ТЕХНІЧНЕ ПРИМІЩЕННЯ'];
  const plateAt = 0, embAt = signs.length > 3 ? Math.floor(signs.length / 2) : -1; let wn = 0, exits = 0;
  signs.forEach((p, i) => {
    const g = new THREE.Group(); g.position.set(p.x + p.nx * .012, Math.min(2.15, wallH - .9), p.z + p.nz * .012); g.rotation.y = Math.atan2(p.nx, p.nz);
    if (i === plateAt) { const pl = new THREE.Mesh(gPlate, mPlate); pl.position.z = .02; g.add(pl); const ed = new THREE.Mesh(gEdge, mEdge); ed.position.set(0, -.4, .02); g.add(ed); const lg = new THREE.Mesh(gLogo, mWhite); lg.scale.setScalar(.92); lg.position.z = .042; g.add(lg);
      const lt = new THREE.PointLight(0x40d0ff, .6, 3.2, 2); lt.position.set(0, -.1, .5); g.add(lt); } // backlit reception sign
    else if (i === embAt && mEmb) { const e = new THREE.Mesh(new THREE.PlaneGeometry(.75, .75), mEmb); e.position.z = .01; g.add(e); }
    else if (i % 2 === 1 && pics.length && furnish) { g.position.y = Math.min(1.75, wallH - 1.1); portrait(g, -.45); portrait(g, .45); } // two framed team portraits at eye level
    else if (i % 2 === 0 || !furnish) { const exit = exits < 2 && i % 3 === 0; const t = exit ? 'ВИХІД' : WAY[wn++ % WAY.length]; if (exit) exits++; else if (wn > 4) return;
      const w = Math.max(.55, .1 + t.length * .085), sg = new THREE.Mesh(new THREE.BoxGeometry(w, .24, .025), wayMat(t, exit, w)); sg.position.set(0, exit ? .25 : 0, .013); g.add(sg); }
    else return;
    levelGroup.add(g);
  });
}
const SCREEN_TEX = [0, 1, 2].map((v) => canvasTex(256, 160, (g, w, h) => {
  let seed = v * 97 + 13; const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  g.fillStyle = '#0b1120'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#161d33'; g.fillRect(0, 0, w, 14); g.fillStyle = '#40d0ff'; g.font = 'bold 10px sans-serif'; g.fillText('mgroup', 6, 11);
  [['#ff5f57', w - 30], ['#febc2e', w - 20], ['#28c840', w - 10]].forEach(([c, x]) => { g.fillStyle = c; g.beginPath(); g.arc(x, 7, 3, 0, 7); g.fill(); });
  if (v === 1) { // dashboard: bars + line chart
    g.strokeStyle = '#26304d'; for (let y = 40; y < h; y += 24) { g.beginPath(); g.moveTo(10, y); g.lineTo(w - 10, y); g.stroke(); }
    for (let i = 0; i < 12; i++) { const bh = 20 + R() * 70; g.fillStyle = i % 3 ? '#5a58e2' : '#40d0ff'; g.fillRect(14 + i * 19, h - 12 - bh, 12, bh); }
    g.strokeStyle = '#3dff8f'; g.lineWidth = 2; g.beginPath(); for (let i = 0; i < 12; i++) g.lineTo(20 + i * 19, 60 - R() * 30 + i * 2); g.stroke();
  } else { // code editor
    g.fillStyle = '#121a2e'; g.fillRect(0, 14, 26, h);
    const cols = ['#40d0ff', '#c792ea', '#c3e88d', '#e6edf7', '#f78c6c', '#7f8aa8'];
    for (let y = 22, ln = 1; y < h - 4; y += 9, ln++) { g.fillStyle = '#4a5578'; g.fillRect(6, y, 10, 4); let x = 32 + (R() < .5 ? 0 : (R() < .5 ? 10 : 20)); const n = 1 + Math.floor(R() * 4); for (let k = 0; k < n && x < w - 10; k++) { const ww = 10 + R() * 50; g.fillStyle = cols[Math.floor(R() * cols.length)]; g.fillRect(x, y, ww, 4); x += ww + 5; } }
  }
}));
const KEYB_TEX = canvasTex(128, 40, (g, w, h) => { g.fillStyle = '#1a1c22'; g.fillRect(0, 0, w, h); g.fillStyle = '#2e323c'; for (let r = 0; r < 5; r++) for (let c = 0; c < 15; c++) g.fillRect(3 + c * 8.2, 3 + r * 7.2, 6.6, 5.6); g.fillRect(30, 3 + 5 * 7.2 - 7.2, 50, 5.6); });
const TOWER_TEX = canvasTex(64, 128, (g, w, h) => { g.fillStyle = '#16181d'; g.fillRect(0, 0, w, h); g.fillStyle = '#22252c'; for (let y = 30; y < h - 6; y += 5) for (let x = 6; x < w - 6; x += 5) g.fillRect(x, y, 3, 3); g.fillStyle = '#40d0ff'; g.fillRect(w / 2 - 4, 10, 8, 3); g.fillStyle = '#2d3038'; g.fillRect(8, 18, w - 16, 4); });
function workstations(desks) {
  const n = desks.length, put = (im, i, dk, lx, ly, lz, ry) => { const c = Math.cos(dk.rot), sn = Math.sin(dk.rot); tmpM.compose(tmpV.set(dk.x + lx * c + lz * sn, ly, dk.z - lx * sn + lz * c), tmpQ.setFromAxisAngle(tmpV2.set(0, 1, 0), dk.rot + (ry || 0)), new V3(1, 1, 1)); im.setMatrixAt(i, tmpM); };
  const mk = (geo, mat, cnt) => { const im = new THREE.InstancedMesh(geo, mat, cnt); im.castShadow = true; im.receiveShadow = true; levelGroup.add(im); return im; };
  const dark = detMat('plastic', 0x24262c, { roughness: .5, metalness: .1 }), alu = detMat('brushed', 0xb4b9c2, { roughness: .3, metalness: .85 });
  const bez = mk(new THREE.BoxGeometry(.6, .37, .025), dark, n), neck = mk(new THREE.BoxGeometry(.05, .22, .03), alu, n), foot = mk(new THREE.BoxGeometry(.24, .012, .17), alu, n);
  const kb = mk(new THREE.BoxGeometry(.44, .018, .14), [dark, dark, new THREE.MeshStandardMaterial({ map: KEYB_TEX, roughness: .6 }), dark, dark, dark], n);
  const mouse = mk(new THREE.BoxGeometry(.06, .02, .1), dark, n);
  const tw = mk(new THREE.BoxGeometry(.2, .44, .44), [dark, dark, dark, dark, new THREE.MeshStandardMaterial({ map: TOWER_TEX, roughness: .5, metalness: .3 }), dark], n);
  const scr = SCREEN_TEX.map((t) => mk(new THREE.PlaneGeometry(.57, .335), new THREE.MeshBasicMaterial({ map: t, toneMapped: false }), n));
  const cnt = [0, 0, 0]; scr.forEach((m) => (m.count = 0));
  desks.forEach((dk, i) => {
    const back = -dk.d * .22, H = .78;
    put(bez, i, dk, 0, H + .37, back); put(neck, i, dk, 0, H + .12, back - .04); put(foot, i, dk, 0, H + .006, back - .02);
    put(kb, i, dk, 0, H + .009, back + .32); put(mouse, i, dk, .32, H + .01, back + .33); put(tw, i, dk, dk.w * .38, .22, back);
    const v = i % 3, k = cnt[v]++; scr[v].count = cnt[v]; put(scr[v], k, dk, 0, H + .37, back + .0135);
  });
  const pd = dimsBy('plant_small', 'y', .32), plants = desks.filter((_, i) => i % 3 === 1).map((dk) => { const c = Math.cos(dk.rot), sn = Math.sin(dk.rot), lx = -dk.w * .38, lz = -dk.d * .2; return { x: dk.x + lx * c + lz * sn, z: dk.z - lx * sn + lz * c, y: .78, w: pd.w, h: pd.h, d: pd.d, rot: dk.rot }; });
  instances('plant_small', plants);
}
const CEIL_TEX = canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#cfd2d8'; g.fillRect(0, 0, w, h); for (let i = 0; i < 900; i++) { g.fillStyle = Math.random() < .5 ? 'rgba(120,124,135,.25)' : 'rgba(255,255,255,.3)'; g.fillRect(Math.random() * w, Math.random() * h, 1.5, 1.5); } g.fillStyle = '#8d929c'; g.fillRect(0, 0, w, 3); g.fillRect(0, 0, 3, h); g.fillRect(0, h / 2, w, 2); g.fillRect(w / 2, 0, 2, h); });
const SHADE_TEX = canvasTex(8, 128, (g, w, h) => { const gr = g.createLinearGradient(0, h, 0, 0); gr.addColorStop(0, 'rgba(0,0,0,.55)'); gr.addColorStop(.35, 'rgba(0,0,0,.18)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.clearRect(0, 0, w, h); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
const GRIME_TEX = canvasTex(512, 512, (g, w, h) => { // 2x2 atlas: stain, scuffs, wet patch, dust drift; dark alpha, so it reads on light and dark floors
  g.clearRect(0, 0, w, h); let seed = 7; const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const blob = (cx, cy, rr, a, col) => { const gr = g.createRadialGradient(cx, cy, 0, cx, cy, rr); gr.addColorStop(0, `rgba(${col},${a})`); gr.addColorStop(1, `rgba(${col},0)`); g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, rr, 0, 7); g.fill(); };
  for (let i = 0; i < 26; i++) blob(128 + (R() - .5) * 130, 128 + (R() - .5) * 130, 18 + R() * 46, .16 + R() * .12, '28,22,16');
  g.lineCap = 'round'; for (let i = 0; i < 40; i++) { const x = 256 + R() * 256, y = R() * 256, a = R() * 6.3, l = 20 + R() * 70; g.strokeStyle = `rgba(20,20,22,${.08 + R() * .14})`; g.lineWidth = 1 + R() * 4; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); }
  for (let i = 0; i < 14; i++) blob(128 + (R() - .5) * 110, 384 + (R() - .5) * 110, 30 + R() * 50, .22 + R() * .1, '12,14,18');
  for (let i = 0; i < 60; i++) blob(384 + (R() - .5) * 200, 384 + (R() - .5) * 200, 8 + R() * 30, .1 + R() * .1, '60,52,40');
});
// night city behind the windows: far skyline (opaque) and near towers (alpha), drawn for this game; the window shader looks into them with parallax
const cityRnd = seededRnd(7177);
function cityLayer(w, h, near) {
  return canvasTex(w, h, (g) => {
    if (!near) { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#070b18'); gr.addColorStop(.45, '#101829'); gr.addColorStop(.62, '#232a3d'); gr.addColorStop(.7, '#40383f'); gr.addColorStop(1, '#17151a'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 160; i++) { g.fillStyle = `rgba(255,255,255,${.15 + cityRnd() * .5})`; g.fillRect(cityRnd() * w, cityRnd() * h * .45, 1, 1); } } // a few stars
    const base = near ? h * .98 : h * .72, n = near ? 9 : 46;
    for (let i = 0; i < n; i++) {
      const bw = near ? 60 + cityRnd() * 90 : 14 + cityRnd() * 36, bh = near ? h * (.35 + cityRnd() * .55) : 30 + cityRnd() * h * .34, x = near ? (i / n) * w + cityRnd() * 30 - 15 : cityRnd() * w, y = base - bh;
      const sh = near ? 14 + (i % 3) * 5 : 10 + (i % 4) * 4, gr = g.createLinearGradient(0, y, 0, base); gr.addColorStop(0, `rgb(${sh + 6},${sh + 9},${sh + 22})`); gr.addColorStop(1, `rgb(${sh},${sh + 2},${sh + 12})`); g.fillStyle = gr; g.fillRect(x, y, bw, bh);
      if (near) { g.fillStyle = 'rgba(120,140,190,.1)'; g.fillRect(x, y, 3, bh); } // lit edge
      const cw = near ? 6 : 3, chh = near ? 8 : 4, lit = near ? .05 + cityRnd() * .1 : .04 + cityRnd() * .1; // most rooms are dark at this hour; some floors work late
      for (let yy = y + 5; yy < base - 4; yy += chh) { const late = cityRnd() < .1 ? .55 : lit; for (let xx = x + 3; xx < x + bw - cw; xx += cw) { const q = cityRnd(), on = q < late; g.globalAlpha = on ? .2 + Math.pow(cityRnd(), 2) * .7 : .5; g.fillStyle = on ? (cityRnd() < .68 ? '#ffcf94' : '#d3e4ff') : near ? '#1d2436' : '#161b2c'; g.fillRect(xx, yy, cw - (near ? 1.6 : 1), chh - (near ? 3 : 1.6)); g.globalAlpha = 1; } }
      if (!near) { g.fillStyle = 'rgba(58,54,84,.22)'; g.fillRect(x, y, bw, bh); } // haze of the distance
      if (cityRnd() < .35) { g.fillStyle = '#ff3b30'; g.fillRect(x + bw / 2 - 1, y - 3, near ? 3 : 2, near ? 3 : 2); } // aviation light
    }
    if (!near) { const gl = g.createLinearGradient(0, base - 30, 0, h); gl.addColorStop(0, 'rgba(255,170,90,0)'); gl.addColorStop(.5, 'rgba(255,170,90,.22)'); gl.addColorStop(1, 'rgba(30,24,30,1)'); g.fillStyle = gl; g.fillRect(0, base - 30, w, h - base + 30); } // street glow
  });
}
const CITY_FAR = cityLayer(1024, 512, false), CITY_NEAR = cityLayer(1024, 512, true);
CITY_FAR.wrapT = CITY_NEAR.wrapT = THREE.ClampToEdgeWrapping;
const CITY_MAT = new THREE.ShaderMaterial({ polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, uniforms: { far: { value: CITY_FAR }, near: { value: CITY_NEAR }, size: { value: new THREE.Vector2(1.9, 1.4) } },
  vertexShader: `varying vec2 vP; varying vec3 vC;
    void main() { mat4 m = modelMatrix;
      #ifdef USE_INSTANCING
      m = m * instanceMatrix;
      #endif
      vec4 wp = m * vec4(position, 1.0); vec3 d = cameraPosition - wp.xyz; vC = vec3(dot(normalize(m[0].xyz), d), dot(normalize(m[1].xyz), d), dot(normalize(m[2].xyz), d)); vP = position.xy; gl_Position = projectionMatrix * viewMatrix * wp; }`,
  fragmentShader: `uniform sampler2D far; uniform sampler2D near; varying vec2 vP; varying vec3 vC;
    vec4 layer(sampler2D t, float D, float S, float y0, float yS) { vec3 r = normalize(-vC); float k = D / max(.05, -r.z); vec2 p = vP + r.xy * k; return texture2D(t, vec2(p.x / S + .5, (p.y - y0) / yS)); }
    void main() { vec4 f = layer(far, 220.0, 520.0, -90.0, 260.0), n = layer(near, 40.0, 110.0, -38.0, 76.0);
      vec3 c = mix(f.rgb, n.rgb, n.a), v = normalize(vC); float fr = pow(1.0 - abs(v.z), 3.0), st = smoothstep(.34, .30, abs(fract((v.x * 1.7 + vP.x * .35) * .5) - .5)) * smoothstep(-.2, .5, v.y * -1.0 + vP.y * .4); c = c * c * 1.5 * (1.0 - fr * .6) + vec3(.050, .046, .040) * (.35 + st * .55 + fr * 3.0); gl_FragColor = vec4(c, 1.0); // the glass also mirrors a little of the lit room
      #include <encodings_fragment>
    }` });
const BROKEN_TEX = canvasTex(256, 256, (g, w, h) => { // what is left in the frame: jagged shards along the edges, cracks
  g.clearRect(0, 0, w, h); const R = seededRnd(99); g.fillStyle = 'rgba(190,220,240,.38)'; g.strokeStyle = 'rgba(235,248,255,.7)'; g.lineWidth = 1.2;
  const edge = (pts) => { g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); pts.slice(1).forEach((q) => g.lineTo(q[0], q[1])); g.closePath(); g.fill(); g.stroke(); };
  for (let i = 0; i < 9; i++) { const a = i / 9 * w, b = a + w / 9; edge([[a, 0], [b, 0], [a + (b - a) * R(), 18 + R() * 60]]); edge([[a, h], [b, h], [a + (b - a) * R(), h - 14 - R() * 50]]); }
  for (let i = 0; i < 9; i++) { const a = i / 9 * h, b = a + h / 9; edge([[0, a], [0, b], [14 + R() * 46, a + (b - a) * R()]]); edge([[w, a], [w, b], [w - 12 - R() * 40, a + (b - a) * R()]]); }
});
const EXIT_TEX = canvasTex(128, 48, (g, w, h) => { g.fillStyle = '#0f8a3c'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.font = 'bold 26px sans-serif'; g.textAlign = 'center'; g.fillText('EXIT', w / 2 + 12, 34); g.fillRect(10, 14, 14, 20); g.fillStyle = '#0f8a3c'; g.fillRect(14, 18, 6, 12); });
// warehouse racking, parking pillars and cars (all collision boxes come from the map letters)
const STRIPE_TEX = canvasTex(64, 64, (g, w, h) => { g.fillStyle = '#1c1d22'; g.fillRect(0, 0, w, h); g.fillStyle = '#f2c230'; for (let i = -2; i < 4; i++) { g.beginPath(); g.moveTo(i * 32, h); g.lineTo(i * 32 + 16, h); g.lineTo(i * 32 + 16 + h, 0); g.lineTo(i * 32 + h, 0); g.fill(); } });
const SPORT = ['goblin', 'p72', 'p930', 'rx7', 'saba'], SPORT_LEN = 4.2, SPORT_H = 1.15; let SPORT_P = null; // showroom sports cars (Sketchfab, CC-BY, see assets/CREDITS.md): loaded only when a map with parked cars opens
function sportLoad() { return SPORT_P || (SPORT_P = Promise.all(SPORT.map((k) => new Promise((res) => gltfLoader.load('assets/models/cars/' + k + '.glb', (g) => { MODELS['car_' + k] = g; res(); }, null, () => res()))))); }
function sportCars(list, low) { const lg = levelGroup, dy = L.def.pit && !low ? PIT.d : 0; // list of {x, z, rot, i}
  sportLoad().then(() => { if (levelGroup !== lg) return;
    SPORT.forEach((k, n) => { const key = 'car_' + k, at = list.filter((q) => q.i % SPORT.length === n); if (!MODELS[key] || !at.length) return;
      prepModel(key).parts.forEach((q) => { q.mat.side = THREE.DoubleSide; q.mat.envMapIntensity = /paint|body|chrome|rim/.test(q.mat.name) ? 1.2 : .8; }); instances(key, at.map((q) => Object.assign({}, q, { y: (q.y || 0) + dy }, dimsBy(key, 'z', q.len)))); });
    renderer.shadowMap.needsUpdate = true; });
}
let STAND_MAT = null;
function showroomStand(cx, cz, len, i) { // turntable under each car: dark disc, cyan glowing rim, a spotlight on every other bay
  if (!STAND_MAT) STAND_MAT = { disc: new THREE.MeshStandardMaterial({ color: 0x1a1d24, roughness: .25, metalness: .6 }), rim: new THREE.MeshBasicMaterial({ color: 0x40d0ff }) };
  const r = len * .62, d = new THREE.Mesh(new THREE.CylinderGeometry(r, r, .06, 40), STAND_MAT.disc); d.position.set(cx, .03, cz); d.receiveShadow = true; d.userData.ownGeo = true; levelGroup.add(d);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(r, .025, 6, 48), STAND_MAT.rim); rim.rotation.x = Math.PI / 2; rim.position.set(cx, .06, cz); rim.userData.ownGeo = true; levelGroup.add(rim);
  if (i % 2 === 0) { const sp = new THREE.SpotLight(0xffffff, 1.4, 9, .55, .5, 1.5); sp.position.set(cx, 4, cz); sp.target.position.set(cx, 0, cz); levelGroup.add(sp, sp.target); }
}
let HVAC_MAT = null;
function roofDressing(vb, map, W, H, wx, wz, th) {
  if (!HVAC_MAT) { const side = canvasTex(256, 256, (g, w, h) => { g.fillStyle = '#9aa1a8'; g.fillRect(0, 0, w, h); for (let y = 18; y < h - 14; y += 9) { g.fillStyle = '#5d646c'; g.fillRect(14, y, w - 28, 4); g.fillStyle = '#c3c9cf'; g.fillRect(14, y + 4, w - 28, 2); }
      g.strokeStyle = '#6b727a'; g.lineWidth = 6; g.strokeRect(3, 3, w - 6, h - 6); g.fillStyle = '#e8b220'; g.fillRect(w - 46, 10, 30, 12); }); // louvred panel with a maker plate
    HVAC_MAT = { side: new THREE.MeshStandardMaterial({ map: side, roughness: .55, metalness: .45 }), top: detMat('paint', 0x9aa1a8, { roughness: .5, metalness: .5 }), dark: detMat('rubber', 0x2a2d32, { roughness: .7 }), blade: detMat('brushed', 0x5a6068, { roughness: .4, metalness: .6 }), rail: detMat('paint', 0xd2b24a, { roughness: .45, metalness: .5 }) }; }
  const M = HVAC_MAT;
  vb.forEach((b) => { const w = b.maxx - b.minx, d = b.maxz - b.minz, cx = (b.minx + b.maxx) / 2, cz = (b.minz + b.maxz) / 2;
    const box = new THREE.Mesh(new THREE.BoxGeometry(w, b.h, d), [M.side, M.side, M.top, M.dark, M.side, M.side]); box.position.set(cx, b.h / 2, cz); box.castShadow = box.receiveShadow = true; box.userData.ownGeo = true; levelGroup.add(box);
    const n = Math.max(1, Math.round(Math.max(w, d) / 1.6)), along = w >= d; // round fans on top, one per 1.6 m
    for (let k = 0; k < n; k++) { const t = (k + .5) / n - .5, fx = cx + (along ? t * w : 0), fz = cz + (along ? 0 : t * d), r = Math.min(.62, Math.min(w, d) * .38);
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(r, r, .16, 24, 1, true), M.dark); ring.position.set(fx, b.h + .08, fz); ring.userData.ownGeo = true; levelGroup.add(ring);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(r * .18, r * .18, .1, 12), M.blade); hub.position.set(fx, b.h + .06, fz); hub.userData.ownGeo = true; levelGroup.add(hub);
      for (let j = 0; j < 4; j++) { const bl = new THREE.Mesh(new THREE.BoxGeometry(r * 1.7, .015, r * .32), M.blade); bl.position.set(fx, b.h + .05, fz); bl.rotation.set(.35, j * Math.PI / 4 + k, 0); bl.userData.ownGeo = true; levelGroup.add(bl); }
      const gr = new THREE.Mesh(new THREE.RingGeometry(r * .2, r, 24, 1), new THREE.MeshBasicMaterial({ color: 0x111316, wireframe: true })); gr.rotation.x = -Math.PI / 2; gr.position.set(fx, b.h + .165, fz); gr.userData.ownGeo = true; levelGroup.add(gr); }
  });
  // safety railing on the parapet
  const rh = th.wallH + .55, posts = [], rails = []; const hw = W / 2 - .5, hh = H / 2 - .5;
  [[-hw, -hh, hw, -hh], [-hw, hh, hw, hh], [-hw, -hh, -hw, hh], [hw, -hh, hw, hh]].forEach(([x0, z0, x1, z1]) => { const len = Math.hypot(x1 - x0, z1 - z0), nn = Math.ceil(len / 2.4);
    for (let i = 0; i <= nn; i++) posts.push([x0 + (x1 - x0) * i / nn, z0 + (z1 - z0) * i / nn]); rails.push([(x0 + x1) / 2, (z0 + z1) / 2, Math.max(.05, Math.abs(x1 - x0)), Math.max(.05, Math.abs(z1 - z0))]); });
  const pg = new THREE.CylinderGeometry(.03, .03, .55, 6), pm = new THREE.InstancedMesh(pg, M.rail, posts.length); posts.forEach(([x, z], i) => { tmpM.makeTranslation(x, th.wallH + .275, z); pm.setMatrixAt(i, tmpM); }); levelGroup.add(pm);
  rails.forEach(([x, z, lx, lz]) => { [rh, th.wallH + .28].forEach((y) => { const m = new THREE.Mesh(new THREE.BoxGeometry(lx, .045, lz), M.rail); m.position.set(x, y, z); m.userData.ownGeo = true; levelGroup.add(m); }); });
  // warm deck lights so the units read at night
  [[-.3, -.3], [.3, .3], [-.3, .3], [.3, -.3]].forEach(([fx, fz]) => { const lt = new THREE.PointLight(0xffc98a, .9, 16, 2); lt.position.set(fx * W, 3.2, fz * H); levelGroup.add(lt);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(.12, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffe2b0 })); lamp.position.copy(lt.position); lamp.userData.ownGeo = true; levelGroup.add(lamp);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(.04, .05, 3.2, 6), M.dark); pole.position.set(lt.position.x, 1.6, lt.position.z); pole.userData.ownGeo = true; levelGroup.add(pole); const px = lt.position.x, pz = lt.position.z; solids.push({ minx: px - .08, maxx: px + .08, minz: pz - .08, maxz: pz + .08, h: 3.2, mat: 'thin' }); }); // the light pole is solid: no walking through it
}
function industrialProps(map, addSolid, th) {
  const groups = {}, put = (key, geo) => (groups[key] = groups[key] || []).push(geo);
  const box = (key, w, h, d, x, y, z) => { const g = boxGeo(w, h, d, 2.5); g.translate(x, y + h / 2, z); put(key, g); };
  const R = seededRnd(map.length * 131 + map[0].length);
  // pallet racking: blue uprights, orange beams on three levels, pallets with boxes
  const cartons = [];
  rects(map, 's').forEach((q) => {
    const b = addSolid(q.c, q.r, q.w, q.h, 4.6, .06); b.mat = 'rack'; const w = b.maxx - b.minx, d = b.maxz - b.minz, cx = (b.minx + b.maxx) / 2, cz = (b.minz + b.maxz) / 2, alongX = w >= d, len = Math.max(w, d), dep = Math.min(w, d);
    const P2 = (a, o) => alongX ? [cx + a, cz + o] : [cx + o, cz + a];
    const bays = Math.max(1, Math.round(len / 2.6)), bl = len / bays;
    for (let i = 0; i <= bays; i++) for (const o of [-dep / 2 + .05, dep / 2 - .05]) { const [x, z] = P2(-len / 2 + i * bl, o); box('up', .09, 4.6, .09, x, 0, z); }
    for (const y of [.12, 1.5, 3.0, 4.4]) for (const o of [-dep / 2 + .05, dep / 2 - .05]) { const [x, z] = P2(0, o); box('beam', alongX ? len : .07, .12, alongX ? .07 : len, x, y, z); }
    for (let i = 0; i < bays; i++) for (const y of [.24, 1.62, 3.12]) {
      if (R() < .12) continue; const a = -len / 2 + (i + .5) * bl;
      for (const o of [-dep / 4, dep / 4]) {
        const [x, z] = P2(a, o); box('pallet', alongX ? bl * .8 : dep * .45, .13, alongX ? dep * .45 : bl * .8, x, y, z);
        const sw = alongX ? bl * .72 : dep * .4, sd = alongX ? dep * .4 : bl * .72, nA = 2, layers = 1 + (R() < .55 ? 1 : 0), cw = (alongX ? sw : sd) / nA, cdp = alongX ? sd : sw, ch = .42 + R() * .12; // real cardboard boxes, stacked
        for (let ly = 0; ly < layers; ly++) for (let n = 0; n < nA; n++) { if (ly && R() < .3) continue; const off = (n - (nA - 1) / 2) * cw, j = (R() - .5) * .04;
          cartons.push({ x: x + (alongX ? off : j), z: z + (alongX ? j : off), y: y + .13 + ly * ch, w: (alongX ? cw : cdp) * .96, h: ch * .97, d: (alongX ? cdp : cw) * .96, rot: (R() < .5 ? 0 : Math.PI) + (R() - .5) * .08 }); }
      }
    }
  });
  // concrete pillars with a hazard band
  rects(map, 'o').forEach((q) => { for (let r = 0; r < q.h; r++) for (let c = 0; c < q.w; c++) {
    const ph = L.def && L.def.yard ? YARD.top : th.wallH, b = addSolid(q.c + c, q.r + r, 1, 1, ph, .15), x = (b.minx + b.maxx) / 2, z = (b.minz + b.maxz) / 2; // in the port hall pillars carry the roof
    box('pillar', .7, ph, .7, x, 0, z); box('band', .72, .9, .72, x, .15, z);
  } });
  // parked cars and vans: body, cabin, glass, wheels, bay lines
  const paints = ['carA', 'carB', 'carC', 'carD'];
  const cars = [], sport = [], COVERS = [0xffffff, 0xdfe6f5, 0xf2e4c8, 0xd2e2cf, 0xbccbec, 0x8a8f99, 0xeed3c6]; // multiplied up: the scanned cover itself is dark grey
  rects(map, 'q').forEach((q, i) => {
    const van = Math.max(q.w, q.h) >= 5, b = addSolid(q.c, q.r, q.w, q.h, van ? 2.2 : 1.5, .12); b.mat = 'car'; const w = b.maxx - b.minx, d = b.maxz - b.minz, cx = (b.minx + b.maxx) / 2, cz = (b.minz + b.maxz) / 2, alongX = w >= d, len = Math.max(w, d), wid = Math.min(w, d);
    const P2 = (a, o) => alongX ? [cx + a, cz + o] : [cx + o, cz + a], B = (key, l, h, ww, a, y, o) => { const [x, z] = P2(a, o); box(key, alongX ? l : ww, h, alongX ? ww : l, x, y, z); };
    const paint = van ? 'carW' : paints[(i * 7 + q.c) % paints.length];
    const sporty = !van && (th.carCols || i % 4 === 0 || i % 4 === 3); // half of the parked cars are sports cars, evenly for both sides of a mirrored map; in the showroom all of them; the choice is the same for everyone in a room
    if (sporty) { b.h = SPORT_H; sport.push({ x: cx, z: cz, y: th.carCols ? .06 : 0, len: Math.min(SPORT_LEN, len + .45), rot: (alongX ? Math.PI / 2 : 0) + (R() < .5 ? Math.PI : 0), i: th.carCols ? i : (i >> 1) + map[0].length }); if (th.carCols) { showroomStand(cx, cz, len, i); return; } }
    if (!van && (sporty || MODELS.ccar)) { // real car under a dust cover, tinted per bay
      if (!sporty) cars.push({ x: cx, z: cz, w: wid * 1.02, h: 1.4 * (len / 4.38), d: len * 1.05, rot: (alongX ? Math.PI / 2 : 0) + (R() < .5 ? Math.PI : 0), col: COVERS[(i * 5 + q.c) % COVERS.length], colK: 1.9 });
      for (const o of [-wid / 2 - .35, wid / 2 + .35]) { const [x, z] = P2(0, o); const g = new THREE.PlaneGeometry(alongX ? len + .6 : .08, alongX ? .08 : len + .6); g.rotateX(-Math.PI / 2); g.translate(x, .012, z); put('line', g); }
      return;
    }
    if (van) { // box truck: cargo box at the back, lower cab with a windscreen at the front, dark chassis, three axles
      const cl = Math.min(1.7, len * .3), bl2 = len - cl - .08, bc = -len / 2 + bl2 / 2, cc = len / 2 - cl / 2;
      B('tyre', len * .96, .22, wid * .8, 0, .36, 0); // chassis
      B(paint, bl2, 1.72, wid, bc, .5, 0); B('carB', bl2 * 1.002, .32, wid * 1.01, bc, 1.15, 0); B('trim', bl2 * 1.004, .06, wid * 1.012, bc, 2.16, 0); // cargo box, blue band, roof rail
      B('trim', .05, 1.6, wid * .96, -len / 2 + .01, .54, 0); // rear doors frame
      B(paint, cl, 1.0, wid * .96, cc, .5, 0); B(paint, cl * .78, .62, wid * .94, cc - cl * .11, 1.5, 0); // cab: lower body and upper body
      B('glass', .06, .5, wid * .84, cc + cl * .28, 1.56, 0); B('glass', cl * .5, .4, wid * .96, cc - cl * .05, 1.6, 0); // windscreen, side windows
      B('trim', .1, .26, wid * 1.02, len / 2, .5, 0); B('light', .04, .12, wid * .8, len / 2 + .03, .84, 0); // bumper, lamps
      for (const a of [-len * .36, -len * .2, len * .3]) for (const o of [-wid / 2 + .04, wid / 2 - .04]) B('tyre', .78, .78, .28, a, 0, o);
    }
    else { B(paint, len, .62, wid, 0, .3, 0); B(paint, len * .5, .5, wid * .86, -len * .04, .92, 0); B('glass', len * .44, .4, wid * .9, -len * .04, .97, 0); B('light', .04, .12, wid * .8, len / 2, .66, 0); }
    if (!van) for (const a of [-len * .32, len * .32]) for (const o of [-wid / 2 + .02, wid / 2 - .02]) B('tyre', .62, .62, .22, a, 0, o);
    for (const o of [-wid / 2 - .35, wid / 2 + .35]) { const [x, z] = P2(0, o); const g = new THREE.PlaneGeometry(alongX ? len + .6 : .08, alongX ? .08 : len + .6); g.rotateX(-Math.PI / 2); g.translate(x, .012, z); put('line', g); }
  });
  const mats = {
    up: new THREE.MeshStandardMaterial({ color: 0x2c5aa8, roughness: .5, metalness: .5 }), beam: new THREE.MeshStandardMaterial({ color: 0xe0782a, roughness: .45, metalness: .5 }),
    pallet: new THREE.MeshStandardMaterial({ color: 0x9b7a4f, roughness: .9 }), carton: new THREE.MeshStandardMaterial({ color: 0xb48c5c, roughness: .95 }), carton2: new THREE.MeshStandardMaterial({ color: 0xc8a676, roughness: .95 }),
    pillar: new THREE.MeshStandardMaterial({ map: TEX.plastered_wall, color: 0xa4a8b0, roughness: .95 }), band: new THREE.MeshStandardMaterial({ map: STRIPE_TEX, roughness: .7 }),
    carA: new THREE.MeshStandardMaterial({ color: 0x9e1f2c, roughness: .35, metalness: .6 }), carB: new THREE.MeshStandardMaterial({ color: 0x1f3d72, roughness: .35, metalness: .6 }), carC: new THREE.MeshStandardMaterial({ color: 0xc9ccd2, roughness: .35, metalness: .6 }), carD: new THREE.MeshStandardMaterial({ color: 0x23252b, roughness: .35, metalness: .6 }), carW: new THREE.MeshStandardMaterial({ color: 0xe9ebee, roughness: .5, metalness: .3 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x1a2533, roughness: .1, metalness: .8 }), light: new THREE.MeshBasicMaterial({ color: 0xfff2c8 }), tyre: new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: .9 }),
    trim: new THREE.MeshStandardMaterial({ color: 0x3a3d44, roughness: .6, metalness: .5 }),
    line: new THREE.MeshBasicMaterial({ color: 0xe8e4d4, transparent: true, opacity: .55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
  };
  if (sport.length) sportCars(sport);
  instances('ccar', cars, (part) => /cover/i.test(part.name || '')); instances('carton', cartons);
  Object.keys(groups).forEach((k) => { const m = new THREE.Mesh(THREE.BufferGeometryUtils.mergeBufferGeometries(groups[k]), mats[k]); m.castShadow = k !== 'line'; m.receiveShadow = true; m.userData.ownGeo = true; levelGroup.add(m); groups[k].forEach((g) => g.dispose()); });
}
// interior realism: baseboards, windows to the night city on outer walls, door frames with lintels, exit signs, extinguishers
function decorInterior(map, W, H, wx, wz, th, def) {
  const wall = (r, c) => r >= 0 && r < H && c >= 0 && c < W && map[r][c] === '#', open = (r, c) => r >= 0 && r < H && c >= 0 && c < W && !SOLID[map[r][c]];
  const boxes = (list, mat, shadow) => { if (!list.length) return; const geos = list.map((b) => { const g = boxGeo(b.w, b.h, b.d, 2.5); g.translate(b.x, b.y + b.h / 2, b.z); return g; }); const m = new THREE.Mesh(THREE.BufferGeometryUtils.mergeBufferGeometries(geos), mat); m.castShadow = !!shadow; m.receiveShadow = true; m.userData.ownGeo = true; levelGroup.add(m); geos.forEach((g) => g.dispose()); };
  const base = [], jambs = [], lintels = [], wins = [], frames = [], exits = [], ext = [];
  const wallH = th.wallH, dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    if (!wall(r, c)) continue;
    for (const [dr, dc] of dirs) {
      if (!open(r + dr, c + dc)) continue;
      const fx = wx(c) + dc * .5, fz = wz(r) + dr * .5, along = dr !== 0;
      base.push({ x: fx + dc * .012, z: fz + dr * .012, y: 0, w: along ? 1 : .024, d: along ? .024 : 1, h: .1 });
      const outer = r === 0 || c === 0 || r === H - 1 || c === W - 1;
      if (th.windows && outer && (along ? c : r) % 3 === 1 && wall(r + Math.abs(dc), c + Math.abs(dr)) && wall(r - Math.abs(dc), c - Math.abs(dr))) {
        wins.push({ x: fx + dc * .006, z: fz + dr * .006, rot: Math.atan2(dc, dr) });
        [[0, 1.0, 1.9, .06], [0, wallH > 4 ? 3.0 : 2.4, 1.9, .06]].forEach(([o, y, ww, hh]) => frames.push({ x: fx + dc * .03, z: fz + dr * .03, y: y - hh / 2, w: along ? ww : .06, d: along ? .06 : ww, h: hh }));
        [-.95, 0, .95].forEach((o) => frames.push({ x: fx + dc * .03 + (along ? o : 0), z: fz + dr * .03 + (along ? 0 : o), y: 1.0, w: along ? .06 : .06, d: along ? .06 : .06, h: (wallH > 4 ? 3.0 : 2.4) - 1.0 }));
      }
    }
  }
  // doorways: a run of 1..5 open cells in a wall line, walls at both ends, open on both sides
  const doorH = Math.min(2.4, wallH - .4);
  const scan = (horiz) => {
    const N = horiz ? H : W, M = horiz ? W : H, at = (i, j) => horiz ? [i, j] : [j, i];
    for (let i = 1; i < N - 1; i++) for (let j = 1; j < M - 1; j++) {
      const [r, c] = at(i, j); if (!wall(r, c)) continue;
      let k = j + 1; while (k < M && open(...at(i, k))) k++;
      const len = k - j - 1; if (len < 1 || len > 5 || k >= M || !wall(...at(i, k))) continue;
      const [ra, ca] = at(i - 1, j + 1), [rb, cb] = at(i + 1, j + 1); if (!open(ra, ca) || !open(rb, cb)) continue;
      const [r0, c0] = at(i, j + 1), [r1, c1] = at(i, k - 1), x0 = wx(c0) - (horiz ? .5 : 0), x1 = wx(c1) + (horiz ? .5 : 0), z0 = wz(r0) - (horiz ? 0 : .5), z1 = wz(r1) + (horiz ? 0 : .5);
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, span = horiz ? x1 - x0 : z1 - z0;
      lintels.push({ x: cx, z: cz, y: doorH, w: horiz ? span : 1, d: horiz ? 1 : span, h: wallH - doorH });
      [[x0, z0], [x1, z1]].forEach(([x, z]) => jambs.push({ x, z, y: 0, w: horiz ? .1 : 1.08, d: horiz ? 1.08 : .1, h: doorH + .06 }));
      jambs.push({ x: cx, z: cz, y: doorH - .03, w: horiz ? span + .1 : 1.08, d: horiz ? 1.08 : span + .1, h: .09 });
      if (exits.length < 14) [-1, 1].forEach((sd) => exits.push({ x: cx + (horiz ? 0 : sd * .52), z: cz + (horiz ? sd * .52 : 0), y: doorH + .18, rot: horiz ? (sd > 0 ? 0 : Math.PI) : (sd > 0 ? Math.PI / 2 : -Math.PI / 2) }));
      if (ext.length < 10 && (i + j) % 2 === 0) { const sd = 1, ex = horiz ? x1 + .45 : cx + sd * .62, ez = horiz ? cz + sd * .62 : z1 + .45; if (open(Math.floor(ez + H / 2), Math.floor(ex + W / 2))) ext.push({ x: ex, z: ez }); }
      j = k - 1;
    }
  };
  scan(true); scan(false);
  boxes(base, detMat('rubber', 0x3a3d46, { roughness: .8 }));
  { // contact shade: walls darken toward the floor and under the ceiling, as real rooms do
    const sm = new THREE.MeshBasicMaterial({ map: SHADE_TEX, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, fog: true }), n = base.length;
    const lo = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, .9), sm, n), hi = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, .7), sm, n);
    base.forEach((b, i) => { const along = b.d < .1, rot = along ? (b.z > 0 ? Math.PI : 0) : (b.x > 0 ? -Math.PI / 2 : Math.PI / 2);
      // which side faces the room: the baseboard sits 12 mm off the wall face, toward the room
      const fx = along ? b.x : Math.round(b.x * 2) / 2, fz = along ? Math.round(b.z * 2) / 2 : b.z, nx = along ? 0 : Math.sign(b.x - fx), nz = along ? Math.sign(b.z - fz) : 0, ry = Math.atan2(nx, nz);
      tmpM.compose(tmpV.set(fx + nx * .004, .45, fz + nz * .004), tmpQ.setFromAxisAngle(tmpV2.set(0, 1, 0), ry), new V3(1, 1, 1)); lo.setMatrixAt(i, tmpM);
      tmpM.compose(tmpV.set(fx + nx * .004, wallH - .35, fz + nz * .004), tmpQ.setFromAxisAngle(tmpV2.set(0, 1, 0), ry).multiply(new THREE.Quaternion().setFromAxisAngle(tmpV2.set(0, 0, 1), Math.PI)), new V3(1, 1, 1)); hi.setMatrixAt(i, tmpM); });
    lo.renderOrder = hi.renderOrder = 2; levelGroup.add(lo); levelGroup.add(hi); }
  { // floor grime: stains, scuffs and dust, more along walls and in doorways where people walk
    let seed = (def.timer || 7) * 131 + W * 17 + H; const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647), spots = [];
    const near = (c, r) => wall(r - 1, c) || wall(r + 1, c) || wall(r, c - 1) || wall(r, c + 1), dens = { parking: 1.3, warehouse: 1.2, roof: 1, server: .6, dc: .5 }[def.theme] || .7;
    for (let k = 0; k < W * H * .12 * dens; k++) { const c = (R() * W) | 0, r = (R() * H) | 0; if (!open(r, c)) continue; if (!near(c, r) && R() < .55) continue; spots.push({ x: wx(c) + (R() - .5) * .8, z: wz(r) + (R() - .5) * .8, s: .7 + R() * 2.2, a: R() * 6.3, t: (R() * 4) | 0 }); }
    if (spots.length) { const geo = new THREE.PlaneGeometry(1, 1), uv = geo.attributes.uv, all = [];
      for (let t = 0; t < 4; t++) { const list = spots.filter((p) => p.t === t); if (!list.length) continue; const g2 = geo.clone(), u2 = g2.attributes.uv; for (let i = 0; i < u2.count; i++) u2.setXY(i, (t % 2) * .5 + uv.getX(i) * .5, (t < 2 ? .5 : 0) + uv.getY(i) * .5);
        const im = new THREE.InstancedMesh(g2, new THREE.MeshBasicMaterial({ map: GRIME_TEX, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, opacity: def.theme === 'lobby' ? .45 : .85 }), list.length);
        list.forEach((p, i) => { tmpM.compose(tmpV.set(p.x, .003, p.z), tmpQ.setFromEuler(new THREE.Euler(-Math.PI / 2, 0, p.a)), new V3(p.s, p.s, 1)); im.setMatrixAt(i, tmpM); }); im.renderOrder = 1; levelGroup.add(im); } } }
  if (def.mezz) lintels.forEach((q) => solids.push({ minx: q.x - q.w / 2, maxx: q.x + q.w / 2, minz: q.z - q.d / 2, maxz: q.z + q.d / 2, y0: q.y, h: wallH, mat: 'wall' })); // a tall hall: the wall over a door stops bullets
  boxes(lintels, surfMat(th.wall, th.wallTint), true); // same wall texture over the doors
  boxes(jambs, def.theme === 'office' || def.theme === 'lobby' ? detMat('wood', 0xa88c78, { roughness: .5 }) : detMat('paint', 0x5a606a, { roughness: .5, metalness: .3 }), true);
  boxes(frames, detMat('brushed', 0x5a5f68, { roughness: .35, metalness: .75 }));
  if (wins.length) { const wh = (wallH > 4 ? 3.0 : 2.4) - 1.0, im = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.9, wh), CITY_MAT, wins.length);
    const glass = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.9, wh), new THREE.MeshStandardMaterial({ color: 0x0c141c, roughness: .04, metalness: .9, transparent: true, opacity: .16, envMapIntensity: 1, depthWrite: false }), wins.length); // glass: reflections over the city view
    const shard = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.9, wh), new THREE.MeshStandardMaterial({ map: BROKEN_TEX, transparent: true, roughness: .05, metalness: .6, depthWrite: false, side: THREE.DoubleSide }), wins.length); // broken edges, shown when the pane is shot out
    const sill = new THREE.InstancedMesh(new THREE.BoxGeometry(1.95, .04, .2), detMat('paint', 0xe4e1da, { roughness: .45 }), wins.length);
    wins.forEach((w, i) => { const q = tmpQ.setFromAxisAngle(tmpV2.set(0, 1, 0), w.rot).clone(), nx = Math.sin(w.rot), nz = Math.cos(w.rot);
      tmpM.compose(tmpV.set(w.x + nx * .012, 1.0 + wh / 2, w.z + nz * .012), q, new V3(1, 1, 1)); im.setMatrixAt(i, tmpM);
      tmpM.compose(tmpV.set(w.x + nx * .03, 1.0 + wh / 2, w.z + nz * .03), q, new V3(1, 1, 1)); glass.setMatrixAt(i, tmpM); shard.setMatrixAt(i, tmpM.clone().scale(new V3(0, 0, 0)));
      L.wins.push({ x: w.x + nx * .03, z: w.z + nz * .03, nx, nz, y0: 1.0, y1: 1.0 + wh, i, m: tmpM.clone(), glass, shard, broken: false });
      tmpM.compose(tmpV.set(w.x + nx * .1, .98, w.z + nz * .1), q, new V3(1, 1, 1)); sill.setMatrixAt(i, tmpM); });
    sill.castShadow = true; shard.renderOrder = 3; levelGroup.add(im); levelGroup.add(glass); levelGroup.add(shard); levelGroup.add(sill); }
  if (exits.length) { const im = new THREE.InstancedMesh(new THREE.BoxGeometry(.36, .14, .04), [0, 1, 2, 3, 4, 5].map((f) => f === 4 ? new THREE.MeshBasicMaterial({ map: EXIT_TEX, toneMapped: false }) : detMat('plastic', 0xf0f0f0, { roughness: .4 })), exits.length);
    exits.forEach((e, i) => { tmpM.compose(tmpV.set(e.x, e.y, e.z), tmpQ.setFromAxisAngle(tmpV2.set(0, 1, 0), e.rot), new V3(1, 1, 1)); im.setMatrixAt(i, tmpM); }); levelGroup.add(im); }
  if (ext.length) { const red = detMat('paint', 0xc0141d, { roughness: .28, metalness: .25 }), blk = detMat('rubber', 0x2a2b30, { roughness: .7 });
    const body = new THREE.InstancedMesh(new THREE.CylinderGeometry(.075, .075, .48, 14), red, ext.length), head = new THREE.InstancedMesh(new THREE.CylinderGeometry(.03, .045, .1, 10), blk, ext.length);
    ext.forEach((e, i) => { tmpM.makeTranslation(e.x, .24, e.z); body.setMatrixAt(i, tmpM); tmpM.makeTranslation(e.x, .53, e.z); head.setMatrixAt(i, tmpM); }); body.castShadow = true; levelGroup.add(body); levelGroup.add(head); }
}
/* tubular railings: round handrail, thinner middle rails, posts on base plates; every corner and slope change is closed by a ball joint, so the runs always meet.
   A run is a line of points at foot level [x, y, z]; wallRail is a handrail on brackets, n = direction from the wall. */
function tubeKit() {
  const list = [], up = new V3(0, 1, 0), a = new V3(), b = new V3(), d = new V3(), q = new THREE.Quaternion(), m4 = new THREE.Matrix4(), one = new V3(1, 1, 1);
  const tube = (p, t, r) => { a.set(...p); b.set(...t); d.subVectors(b, a); const len = d.length(); if (len < .01) return; const g = new THREE.CylinderGeometry(r, r, len, 10, 1); q.setFromUnitVectors(up, d.normalize()); g.applyMatrix4(m4.compose(a.add(b).multiplyScalar(.5), q, one)); list.push(g); };
  const ball = (p, r) => { const g = new THREE.SphereGeometry(r, 10, 8); g.translate(...p); list.push(g); };
  const plate = (x, y, z) => { const g = new THREE.CylinderGeometry(.055, .055, .014, 12); g.translate(x, y + .007, z); list.push(g); };
  const lift = (p, h) => [p[0], p[1] + h, p[2]], TOP = .95;
  return {
    run(pts, foot) { // foot(x, z, y): real floor under a post (a step), y by default
      const post = (p) => { const y = foot ? foot(p[0], p[2], p[1]) : p[1]; tube([p[0], y, p[2]], lift(p, TOP), .02); plate(p[0], y, p[2]); };
      pts.forEach((p, i) => { ball(lift(p, TOP), .025); ball(lift(p, .5), .013); post(p); const t = pts[i + 1]; if (!t) return;
        for (const [h, r] of [[TOP, .025], [.72, .009], [.5, .013], [.28, .009]]) tube(lift(p, h), lift(t, h), r);
        const len = Math.hypot(t[0] - p[0], t[2] - p[2]), n = Math.max(1, Math.round(len / 1.25)); for (let k = 1; k < n; k++) { const f = k / n; post([p[0] + (t[0] - p[0]) * f, p[1] + (t[1] - p[1]) * f, p[2] + (t[2] - p[2]) * f]); } });
    },
    wallRail(p, t, n) { const o = .075, h = .92, A = [p[0] + n[0] * o, p[1] + h, p[2] + n[1] * o], B = [t[0] + n[0] * o, t[1] + h, t[2] + n[1] * o]; tube(A, B, .022); // both ends turn back into the wall
      for (const [e, w] of [[A, p], [B, t]]) { ball(e, .022); tube(e, [w[0], e[1], w[2]], .022); }
      const c = Math.max(2, Math.round(Math.hypot(t[0] - p[0], t[2] - p[2]) / 1.1)); for (let k = 1; k < c; k++) { const f = k / c, x = A[0] + (B[0] - A[0]) * f, y = A[1] + (B[1] - A[1]) * f, z = A[2] + (B[2] - A[2]) * f, wx = p[0] + (t[0] - p[0]) * f, wz = p[2] + (t[2] - p[2]) * f; tube([x, y, z], [x, y - .06, z], .009); tube([x, y - .06, z], [wx, y - .06, wz], .009); ball([x, y - .06, z], .009); const g = new THREE.CylinderGeometry(.03, .03, .012, 10); if (n[0]) g.rotateZ(Math.PI / 2); else g.rotateX(Math.PI / 2); g.translate(wx + n[0] * .006, y - .06, wz + n[1] * .006); list.push(g); } },
    done(mat) { if (!list.length) return; const m = new THREE.Mesh(THREE.BufferGeometryUtils.mergeBufferGeometries(list), mat); m.castShadow = m.receiveShadow = true; m.userData.ownGeo = true; levelGroup.add(m); list.forEach((g) => g.dispose()); list.length = 0; } };
}
export { BROKEN_TEX, CEIL_TEX, LOGO_TEX, SPORT_H, SPORT_LEN, clearLevel, decorInterior, dimsBy, industrialProps, instances, loadLogo, meshMapBuild, placeLogos, rects, roofDressing, sportCars, tubeKit, workstations };
