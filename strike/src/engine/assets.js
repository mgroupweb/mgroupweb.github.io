import './renderer.js'; // keeps evaluation order
import { $, IS_TOUCH } from '../core/config.js';
import { V3, boxGeo, seededRnd } from '../core/math.js';
import { canvas, renderer } from './renderer.js';
import { roomFx } from './light.js';
import { L, levelGroup, solids } from '../core/state.js';


/* ================= ASSETS ================= */
const texLoader = new THREE.TextureLoader();
const TEX = {};
const TEXN = {}, TEXR = {};
const texFile = (file, srgb, into, name, dir) => new Promise((res) => texLoader.load('assets/tex/' + dir + file + '.webp', (t) => {
  t.wrapS = t.wrapT = THREE.RepeatWrapping; if (srgb) t.encoding = THREE.sRGBEncoding; t.anisotropy = Math.min(IS_TOUCH ? 4 : 16, renderer.capabilities.getMaxAnisotropy());
  const ok = () => { into[name] = t; res(); }; t.image.decode ? t.image.decode().then(ok, ok) : ok(); // decoded off the main thread, so the swap never stalls a frame
}, undefined, () => { console.warn('texture missing', file); res(); }));
const texSet = (name, dir, A, B, C) => Promise.all([texFile(name, true, A, name, dir), texFile(name + '_nor', false, B, name, dir), texFile(name + '_rough', false, C, name, dir)]);
function loadTex(name) { return ldTask('tex', LD_NAME[name] || name, () => texSet(name, '', TEX, TEXN, TEXR)); } // the light 512 px set (1 MB for all themes) starts the game
// desktop: the 2K sets with baked ambient occlusion follow in the background, only for the surfaces of the current map; materials already on screen swap over
const TEX_MATS = {}, TEX_HI = {}, TEX_USED = new Set(); let hiBusy = 0;
const nextFrame = () => new Promise((r) => { const t = setTimeout(r, 120); requestAnimationFrame(() => { clearTimeout(t); r(); }); });
async function hiOne(name) {
  const A = {}, B = {}, C = {}; await texSet(name, '2k/', A, B, C);
  for (const t of [A[name], B[name], C[name]]) if (t && TEX_USED.has(name)) { await nextFrame(); renderer.initTexture(t); } // one upload per frame: no hitch in a fight
  for (const [T, X] of [[TEX, A], [TEXN, B], [TEXR, C]]) if (X[name]) { if (T[name]) T[name].dispose(); T[name] = X[name]; }
  (TEX_MATS[name] || []).forEach((f) => f()); TEX_MATS[name] = [];
}
function hiNext() {
  if (IS_TOUCH || !READY) return;
  while (hiBusy < 2) { const name = Object.keys(TEX_MATS).find((n) => TEX_MATS[n].length && !TEX_HI[n]); if (!name) return; hiBusy++; TEX_HI[name] = 1; hiOne(name).catch(() => {}).then(() => { hiBusy--; hiNext(); }); }
}
// a material with its own repeat needs its own texture object, but not its own copy in video memory: the clone borrows the GPU texture of the original
const TEX_LINKS = [];
function texLink(base, rep) {
  if (!base || !rep) return base || null; const c = base.clone(); c.repeat.set(rep[0], rep[1]); // version stays 0, so three.js never uploads it
  const l = () => { renderer.initTexture(base); renderer.properties.get(c).__webglTexture = renderer.properties.get(base).__webglTexture; }; l(); TEX_LINKS.push(l); return c;
}
canvas.addEventListener('webglcontextrestored', () => setTimeout(() => TEX_LINKS.forEach((l) => l()), 0));
function texTrim() { for (const n in TEX) if (!TEX_USED.has(n)) for (const T of [TEX, TEXN, TEXR]) if (T[n]) T[n].dispose(); } // surfaces of other maps leave video memory; they upload again when needed
// real world size of one texture tile in metres (Poly Haven 'dimensions'); walls and floors tile at that size
const TEX_M = { dirty_carpet: 1.2, plastered_wall: 2.5, smooth_concrete_floor: 3, interior_tiles: 3, metal_plate: 3, corrugated_iron: 2.5, asphalt_02: 3,
  beige_wall_001: 3, white_stucco: 2, marble_01: 1.5, painted_concrete_02: 4, ribbed_block_wall: 1.9, tarred_gravel: 2.2, concrete_wall_006: 2, concrete_floor_worn_001: 3, corrugated_iron_03: 2, garage_floor: 1.9, concrete_wall_008: 2.7, rubber_tiles: 2, concrete_wall_004: 2, sand_03: 2, sandstone_blocks_08: 3, sandstone_cracks: 2 };
let FACADE = null; // city walls: brick, plaster and concrete panels; windows, doors, shutters and dirt are separate geometry (cityDressing)
const cityStyle = (c, r, W, H) => { const side = c <= 9 || c >= W - 10; return r >= 12 && r <= H - 13 && (c <= 10 || c >= W - 11) ? 2 : side ? 0 : 1; };
function facadeMat(style) {
  if (!FACADE) {
    const N = 1024, M = 3, bw = N / 12, bh = N / 40, R = seededRnd(77), cv = () => { const c = document.createElement('canvas'); c.width = c.height = N; return c; }, cc = cv(), cb = cv(), g = cc.getContext('2d'), b = cb.getContext('2d'); // a 3 x 3 m tile: 12 bricks across, 40 courses
    g.fillStyle = '#a39c90'; g.fillRect(0, 0, N, N); b.fillStyle = '#404040'; b.fillRect(0, 0, N, N);
    for (let y = 0; y < 40; y++) for (let x = -1; x < 12; x++) { const px = x * bw + (y % 2 ? bw / 2 : 0), py = y * bh, t = R(), v = .78 + R() * .34, dark = t < .09, pale = t > .93, c = dark ? [86, 58, 50] : pale ? [186, 142, 118] : [158, 92, 70];
      const seedv = v; g.fillStyle = `rgb(${c.map((q) => Math.min(255, q * seedv) | 0).join()})`; b.fillStyle = `rgb(${[0, 0, 0].map(() => 170 + (seedv - .8) * 120 | 0).join()})`;
      for (const ox of x === -1 || x === 11 ? [0, x === 11 ? -N : N] : [0]) { g.fillRect(px + ox + 2, py + 2, bw - 4, bh - 4); b.fillRect(px + ox + 2, py + 2, bw - 4, bh - 4); } }
    for (let k = 0; k < 9000; k++) { g.fillStyle = R() < .5 ? 'rgba(40,26,22,.16)' : 'rgba(230,205,185,.12)'; g.fillRect(R() * N, R() * N, 1 + R() * 4, 1 + R() * 3); }
    for (let k = 0; k < 26; k++) { const x = R() * N, y = R() * N, q = 60 + R() * 150, gr = g.createRadialGradient(x, y, 0, x, y, q); gr.addColorStop(0, R() < .6 ? 'rgba(40,32,30,.2)' : 'rgba(225,215,205,.16)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(x - q, y - q, q * 2, q * 2); }
    const tx = (c, srgb) => { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.encoding = THREE.sRGBEncoding; return t; };
    FACADE = [new THREE.MeshStandardMaterial({ map: tx(cc, true), bumpMap: tx(cb), bumpScale: .012, color: 0xd8cfc8, roughness: .93, metalness: 0, envMapIntensity: .3 }), surfMat('plastered_wall', 0xd6c7a8), surfMat('concrete_wall_008', 0xb9bcc0)]; if (!IS_TOUCH) FACADE[0].onBeforeCompile = surfFx;
  } else if (style) surfUse(FACADE[style]);
  return FACADE[style || 0];
}
let CITY_ATLAS = null;
function cityAtlas() { // 8 windows on top, below: 2 doors, 2 roller shutters, 2 barred windows. Colour, light and gloss
  if (CITY_ATLAS) return CITY_ATLAS; const W = 2048, H = 1024, mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; }, A = mk(), E = mk(), S = mk(), g = A.getContext('2d'), e = E.getContext('2d'), m = S.getContext('2d'), R = seededRnd(31);
  e.fillStyle = '#000'; e.fillRect(0, 0, W, H); m.fillStyle = 'rgb(0,215,0)'; m.fillRect(0, 0, W, H); // green = roughness, blue = metal
  const pane = (x, y, w, h, lit, cur) => { const gr = g.createLinearGradient(x, y, x + w * .5, y + h);
    if (lit) { gr.addColorStop(0, '#e8b56a'); gr.addColorStop(1, '#a8692c'); } else { gr.addColorStop(0, '#6d7f96'); gr.addColorStop(.45, '#2b3644'); gr.addColorStop(1, '#141a22'); }
    g.fillStyle = gr; g.fillRect(x, y, w, h); m.fillStyle = lit ? 'rgb(0,70,40)' : 'rgb(0,22,150)'; m.fillRect(x, y, w, h);
    if (lit) { const q = e.createLinearGradient(x, y, x, y + h); q.addColorStop(0, '#ffd08a'); q.addColorStop(1, '#8a5520'); e.fillStyle = q; e.fillRect(x, y, w, h); }
    if (cur === 1) for (const c of [g, e]) { if (c === e && !lit) continue; for (let k = 0; k < 7; k++) { c.fillStyle = c === e ? `rgba(60,34,16,${.3 + (k % 2) * .25})` : `rgba(${lit ? '214,176,128' : '176,176,172'},${.55 + (k % 2) * .3})`; c.fillRect(x + k * w * .055, y, w * .055, h); } }
    if (cur === 2) for (let k = 0; k < h * .62; k += 7) { g.fillStyle = 'rgba(206,204,196,.85)'; g.fillRect(x, y + k, w, 5); if (lit) { e.fillStyle = 'rgba(70,44,20,.8)'; e.fillRect(x, y + k, w, 5); } }
    g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.fillStyle = 'rgba(210,228,250,.10)'; g.beginPath(); g.moveTo(x + w * .1, y); g.lineTo(x + w * .55, y); g.lineTo(x + w * .05, y + h); g.lineTo(x - w * .4, y + h); g.fill(); g.restore();
    g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(x, y, w, 8); g.fillRect(x, y, 6, h); };
  const CW = 256, CH = 512;
  for (let k = 0; k < 8; k++) { const x = k * CW, fr = ['#e9e6de', '#e2ded4', '#6a4a34', '#e9e6de', '#4b5058', '#e6e2d8', '#6a4a34', '#ece9e2'][k], lit = k === 1 || k === 5, cur = [1, 1, 0, 2, 0, 2, 1, 0][k];
    g.fillStyle = fr; g.fillRect(x, 0, CW, CH); g.fillStyle = 'rgba(0,0,0,.28)'; g.fillRect(x + 14, 14, CW - 28, CH - 28); g.fillStyle = fr; g.fillRect(x + 20, 20, CW - 40, CH - 40); m.fillStyle = 'rgb(0,120,0)'; m.fillRect(x, 0, CW, CH);
    if (k % 3 === 2) { pane(x + 30, 30, CW - 60, 120, lit, 0); pane(x + 30, 166, 92, CH - 196, lit, cur); pane(x + 134, 166, 92, CH - 196, lit, 0); } else { pane(x + 30, 30, 92, CH - 60, lit, cur); pane(x + 134, 30, 92, CH - 60, lit, cur === 1 ? 0 : cur); }
    g.fillStyle = 'rgba(60,50,40,.22)'; g.fillRect(x, CH - 14, CW, 14); }
  for (let k = 0; k < 2; k++) { const x = k * 256, y = 512; g.fillStyle = ['#3c4a3e', '#5a3626'][k]; g.fillRect(x, y, 256, 512); for (const [px, py, w, h] of [[26, 150, 204, 150], [26, 326, 204, 150]]) { g.fillStyle = 'rgba(0,0,0,.32)'; g.fillRect(x + px, y + py, w, h); g.fillStyle = 'rgba(255,255,255,.07)'; g.fillRect(x + px + 6, y + py + 6, w - 12, h - 12); } // front doors
    pane(x + 26, y + 24, 204, 100, k === 0, 0); g.fillStyle = '#c9ccd0'; g.fillRect(x + 222, y + 286, 12, 46); g.fillStyle = '#8c9096'; g.fillRect(x, y + 486, 256, 26); for (let q = 0; q < 90; q++) { g.fillStyle = 'rgba(0,0,0,.14)'; g.fillRect(x + R() * 256, y + R() * 512, 2, 8 + R() * 26); } }
  for (let k = 0; k < 2; k++) { const x = 512 + k * 512, y = 512; g.fillStyle = ['#8d949c', '#55708c'][k]; g.fillRect(x, y, 512, 512); m.fillStyle = 'rgb(0,130,90)'; m.fillRect(x, y, 512, 512); for (let q = 0; q < 512; q += 22) { g.fillStyle = 'rgba(0,0,0,.34)'; g.fillRect(x, y + q, 512, 4); g.fillStyle = 'rgba(255,255,255,.2)'; g.fillRect(x, y + q + 5, 512, 3); } // roller shutters with rust and scuffs
    for (let q = 0; q < 60; q++) { g.fillStyle = R() < .5 ? 'rgba(112,66,34,.22)' : 'rgba(20,20,24,.16)'; g.fillRect(x + R() * 512, y + R() * 512, 3 + R() * 12, 10 + R() * 70); } g.fillStyle = '#3a3d42'; g.fillRect(x, y + 482, 512, 30); g.fillRect(x, y, 10, 512); g.fillRect(x + 502, y, 10, 512); g.fillStyle = '#23262b'; g.fillRect(x + 226, y + 452, 60, 18); }
  for (let k = 0; k < 2; k++) { const x = 1536 + k * 256, y = 512; g.fillStyle = '#d8d4ca'; g.fillRect(x, y, 256, 512); pane(x + 18, y + 18, 220, 476, k === 1, k ? 2 : 1); g.fillStyle = '#25272b'; for (let q = 0; q < 8; q++) g.fillRect(x + 22 + q * 30, y + 8, 7, 496); for (const q of [60, 250, 440]) g.fillRect(x + 8, y + q, 240, 8); }
  const tx = (c, srgb) => { const t = new THREE.CanvasTexture(c); t.anisotropy = 8; if (srgb) t.encoding = THREE.sRGBEncoding; return t; }, sm = tx(S);
  // dirt: left half = rain streaks under a sill, right half = splash zone along the ground
  const D = document.createElement('canvas'); D.width = 512; D.height = 256; const d = D.getContext('2d'); for (let k = 0; k < 70; k++) { const x = R() * 244 + 4, h = 40 + R() * 200, gr = d.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, `rgba(30,26,22,${.1 + R() * .22})`); gr.addColorStop(1, 'rgba(30,26,22,0)'); d.fillStyle = gr; d.fillRect(x, 0, 2 + R() * 8, h); }
  for (let x = 256; x < 512; x += 4) { const h = 120 + Math.sin(x * .049) * 26 + R() * 46, gr = d.createLinearGradient(0, 256, 0, 256 - h); gr.addColorStop(0, 'rgba(34,30,26,.62)'); gr.addColorStop(.35, 'rgba(34,30,26,.26)'); gr.addColorStop(1, 'rgba(34,30,26,0)'); d.fillStyle = gr; d.fillRect(x, 256 - h, 4, h); }
  return (CITY_ATLAS = { open: new THREE.MeshStandardMaterial({ map: tx(A, true), emissiveMap: tx(E, true), emissive: 0xffffff, emissiveIntensity: .75, roughnessMap: sm, metalnessMap: sm, roughness: 1, metalness: 1, envMapIntensity: 1.1 }), dirt: new THREE.MeshBasicMaterial({ map: tx(D, true), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }) });
}
function cityDressing(map, W, H, wallH) { // everything that sits on the house fronts: windows, doors, sills, bands, cornices, balconies, pipes, air conditioners, dirt
  const R = seededRnd(W * 7 + H), solid = (r, c) => r < 0 || c < 0 || r >= H || c >= W || map[r][c] === '#' || map[r][c] === 'w' || map[r][c] === 'E', G = { open: [], dirt: [], stone: [], white: [], metal: [], dark: [], lamp: [] };
  const face = (f, key, u, y, w, h, off, uv) => { const g = new THREE.PlaneGeometry(w, h), a = g.attributes.uv; for (let i = 0; i < a.count; i++) a.setXY(i, uv[0] + a.getX(i) * uv[2], uv[1] + a.getY(i) * uv[3]); g.rotateY(f.rot); g.translate(f.ax ? u : f.p + f.n * off, y + h / 2, f.ax ? f.p + f.n * off : u); G[key].push(g); };
  const box = (f, key, u, y, w, h, d, off) => { const g = boxGeo(f.ax ? w : d, h, f.ax ? d : w, 1.5), o = (off || 0) + d / 2; g.translate(f.ax ? u : f.p + f.n * o, y + h / 2, f.ax ? f.p + f.n * o : u); G[key].push(g); };
  const front = (f, a, b, st) => { const len = b - a, mid = (a + b) / 2;
    face(f, 'dirt', mid, 0, len, 1.5, .006, [.5, 0, .5, 1]);
    box(f, 'stone', mid, 0, len, .35, .05); box(f, 'stone', mid, 3, len, .16, .07); box(f, 'stone', mid, wallH - .42, len, .42, .16); box(f, 'stone', mid, wallH - .56, len, .14, .08); if (st === 0) box(f, 'stone', mid, 9, len, .1, .05);
    if (len < 1.9) return;
    const n = Math.max(1, Math.floor((len - .2) / 2.3)), step = len / n;
    for (let fl = 1; fl < 4; fl++) for (let k = 0; k < n; k++) { if (n > 2 && R() < .06) continue; const u = a + (k + .5) * step; { const wx = f.ax ? u : f.p, wz = Math.abs(f.ax ? f.p : u); if (L.def.lifts && fl > 1 && Math.abs(wx) < 2.1 && wz > 3.4 && wz < 9.6) continue; } /* no house windows inside the lift rooms */ const y = fl * 3 + .95, v = (R() * 8) | 0, w = 1.2, h = 1.6;
      face(f, 'open', u, y, w, h, .02, [v / 8 + .001, .5, .123, .499]);
      box(f, 'stone', u, y - .09, w + .24, .09, .17); for (const sd of [-1, 1]) box(f, st === 1 ? 'white' : 'stone', u + sd * (w / 2 + .06), y, .12, h, .07); box(f, st === 1 ? 'white' : 'stone', u, y + h, w + .24, .16, .09);
      face(f, 'dirt', u, y - 1.1, w + .2, 1, .008, [0, 0, .5, 1]);
      const t = R(); if (fl > 1 && t < .2 && step > 2) { box(f, 'stone', u, y - .95, 2, .12, .75); for (let q = 0; q <= 10; q++) box(f, 'dark', u - .96 + q * .192, y - .83, .025, .85, .025, .7); box(f, 'dark', u, y, 1.98, .05, .05, .69); for (const sd of [-1, 1]) { box(f, 'dark', u + sd * .97, y, .04, .05, .7); for (let q = 1; q < 4; q++) box(f, 'dark', u + sd * .97, y - .83, .025, .85, .025, q * .18); } }
      else if (t > .86 && step > 2) { const x = u + step / 2 - .05; if (x + .4 < b) { box(f, 'white', x, y - .2, .78, .54, .28, .06); box(f, 'dark', x - .1, y - .13, .4, .4, .01, .34); box(f, 'dark', x - .25, y - .28, .05, .08, .3); box(f, 'dark', x + .25, y - .28, .05, .08, .3); } } }
    // ground floor: a door, shutters or barred windows
    let door = false; for (let k = 0; k < n; k++) { const u = a + (k + .5) * step, t = R();
      if (!door && t < .3) { door = true; const v = R() < .5 ? 0 : 1; face(f, 'open', u, .04, 1.1, 2.25, .03, [v / 8 + .001, 0, .123, .499]); for (const sd of [-1, 1]) box(f, 'stone', u + sd * .64, 0, .18, 2.3, .1); box(f, 'stone', u, 2.3, 1.7, .14, .42); box(f, 'lamp', u, 2.12, .22, .1, .12, .1); box(f, 'stone', u, 0, 1.5, .1, .3); }
      else if (t < .55 && step > 2.2) { const v = R() < .5 ? 0 : 1; face(f, 'open', u, .02, 2, 2.35, .025, [.25 + v * .25 + .001, 0, .248, .499]); box(f, 'metal', u, 2.37, 2.16, .26, .2); for (const sd of [-1, 1]) box(f, 'metal', u + sd * 1.04, 0, .08, 2.4, .07); }
      else if (t < .9) { const v = R() < .5 ? 0 : 1; face(f, 'open', u, 1.05, 1.1, 1.3, .02, [.75 + v / 8 + .001, 0, .123, .499]); box(f, 'stone', u, .97, 1.34, .08, .14); box(f, 'stone', u, 2.35, 1.34, .14, .08); } }
    if (len > 3.5) { const u = a + .16; box(f, 'metal', u, .2, .09, wallH - .8, .09, .05); for (const y of [1.2, 4.2, 7.2, 10]) box(f, 'metal', u, y, .15, .05, .13, .02); }
  };
  const inside = (r, c) => L.hf && L.hf[r * W + c] > 0;
  for (const ax of [true, false]) for (const n of [1, -1]) { const I = ax ? H : W, J = ax ? W : H, at = (i, j) => (ax ? [i, j] : [j, i]);
    for (let i = 0; i < I; i++) { let j0 = -1, st = 0; for (let j = 0; j <= J; j++) { let ok = false, s2 = 0; if (j < J) { const [r, c] = at(i, j), [r2, c2] = at(i + n, j); ok = (map[r][c] === '#' || (map[r][c] === 'E' && (ax || n !== (c < W / 2 ? 1 : -1)))) && !solid(r2, c2) && !inside(r2, c2); s2 = cityStyle(c, r, W, H); }
      if (j0 >= 0 && (!ok || s2 !== st)) { front({ ax, n, p: i + .5 + n * .5 - I / 2, rot: ax ? (n > 0 ? 0 : Math.PI) : n * Math.PI / 2 }, j0 - J / 2, j - J / 2, st); j0 = -1; }
      if (ok && j0 < 0) { j0 = j; st = s2; } } } }
  const A = cityAtlas(), mats = { open: A.open, dirt: A.dirt, stone: surfMat('white_stucco', 0xc9c0b0), white: detMat('paint', 0xe9e6df, { roughness: .55 }), metal: detMat('brushed', 0x7c828a, { roughness: .5, metalness: .6 }), dark: new THREE.MeshStandardMaterial({ color: 0x1b1d21, roughness: .5, metalness: .6 }), lamp: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffd9a0).multiplyScalar(1.7), toneMapped: false }) };
  Object.keys(G).forEach((k) => { if (!G[k].length) return; const m = new THREE.Mesh(THREE.BufferGeometryUtils.mergeBufferGeometries(G[k]), mats[k]); m.userData.ownGeo = true; m.receiveShadow = k !== 'dirt' && k !== 'lamp'; m.castShadow = k === 'stone' || k === 'white'; if (k === 'dirt') m.renderOrder = 1; levelGroup.add(m); G[k].forEach((g) => g.dispose()); });
}
function surfMat(name, color, rep, extra) { // PBR surface: colour, normal and roughness maps share one repeat (three.js takes it from the colour map)
  const m = new THREE.MeshStandardMaterial(Object.assign({ color, roughness: 1, metalness: 0, envMapIntensity: .35, normalScale: new THREE.Vector2(1.1, 1.1) }, extra || {}));
  m.userData.surf = [name, rep]; surfUse(m); if (!IS_TOUCH) m.onBeforeCompile = surfFx; return m;
}
function surfUse(m) { // (re)attach the current textures; called again when the 2K set arrives and for materials that outlive a map
  const [name, rep] = m.userData.surf, set = () => { m.map = texLink(TEX[name], rep); m.normalMap = TEXN[name] || null; m.roughnessMap = TEXR[name] || null; };
  set(); TEX_USED.add(name); if (!TEX_HI[name] || (TEX_MATS[name] && TEX_MATS[name].length)) (TEX_MATS[name] || (TEX_MATS[name] = [])).push(set);
}
// what makes a tiled photo look like a real place: large uneven tone and gloss, rain streaks, dirt at the foot of the walls, contact shadow where the floor meets things, fine grain up close
const SURF_U = { sfN: { value: null }, sfAO: { value: null }, sfBox: { value: new THREE.Vector4(1, 1, 0, 0) }, sfRain: { value: 1 } };
{ const n = 128, d = new Uint8Array(n * n * 4), R = seededRnd(913), oct = (cells) => { const g = Float32Array.from({ length: cells * cells }, () => R()); return (x, y) => { const u = x / n * cells, v = y / n * cells, i = u | 0, k = v | 0, f = u - i, h = v - k, a = f * f * (3 - 2 * f), b = h * h * (3 - 2 * h), q = (p, w) => g[(w % cells) * cells + p % cells]; return (q(i, k) * (1 - a) + q(i + 1, k) * a) * (1 - b) + (q(i, k + 1) * (1 - a) + q(i + 1, k + 1) * a) * b; }; };
  const F = [[4, 8, 16, 32], [6, 12, 24, 48], [16, 32, 64, 128], [8, 16, 32, 64]].map((c) => c.map(oct)); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) F.forEach((o, c) => { const v = o[0](x, y) * .5 + o[1](x, y) * .27 + o[2](x, y) * .15 + o[3](x, y) * .08; d[(y * n + x) * 4 + c] = Math.max(0, Math.min(255, ((v - .5) * 1.7 + .5) * 255)); });
  const t = SURF_U.sfN.value = new THREE.DataTexture(d, n, n, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  const w = SURF_U.sfAO.value = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat); w.needsUpdate = true; }
function surfFx(sh) {
  roomFx(sh);
  Object.assign(sh.uniforms, SURF_U);
  sh.vertexShader = 'varying vec3 vSf, vSn;\n' + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
  { mat4 sm = modelMatrix;
  #ifdef USE_INSTANCING
    sm = modelMatrix * instanceMatrix;
  #endif
  vSf = (sm * vec4(transformed, 1.)).xyz; vSn = mat3(sm) * objectNormal; }`);
  sh.fragmentShader = 'varying vec3 vSf, vSn; uniform sampler2D sfN, sfAO; uniform vec4 sfBox; uniform float sfRain;\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
  vec3 sa = abs(vSn); float sfUp = step(max(sa.x, sa.z), sa.y); vec2 sq = sfUp > .5 ? vSf.xz : vec2(sa.x > sa.z ? vSf.z : vSf.x + 31., vSf.y);
  vec4 s1 = texture2D(sfN, sq * .061 + .13), s2 = texture2D(sfN, sq.yx * vec2(.173, -.173) + .41); float sfM = s1.r * .62 + s2.g * .38, sfG = 0.;
  vec3 tone = mix(vec3(1.), mix(vec3(.80, .79, .765), vec3(1.13, 1.135, 1.15), smoothstep(.2, .8, sfM)), mix(.6, 1., sfRain));
  if (sfUp < .5) {
    float str = texture2D(sfN, vec2(sq.x * .52, sq.y * .035 + .2)).a; tone *= 1. - .17 * sfRain * smoothstep(.55, .85, str) * smoothstep(.35, .7, s1.a);
    sfG = vSf.y > -.05 ? smoothstep(.95, 0., vSf.y - (s2.r - .5) * .7) : 0.; tone *= mix(vec3(1.), vec3(.60, .57, .53), sfG * mix(.45, .8, sfRain));
  } else if (vSn.y > 0. && abs(vSf.y) < .06) tone *= mix(.42, 1., texture2D(sfAO, vSf.xz * sfBox.xy + sfBox.zw).r);
  float sfNear = smoothstep(4.5, .8, length(vViewPosition)); tone *= 1. + (texture2D(sfN, sq * 3.7).b - .5) * .20 * sfNear;
  diffuseColor.rgb *= tone;`).replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = clamp(roughnessFactor * mix(mix(sfUp > .5 ? .66 : .84, 1., smoothstep(.72, .9, roughnessFactor)), 1.12, smoothstep(.3, .72, s1.b * .4 + s2.a * .6)) + sfG * .12, .08, 1.);`);
}
function floorAO(W, H) { // soft contact shadows on the ground: everything solid that stands on it, blurred over about 40 cm
  if (IS_TOUCH) return; const K = 8, w = W * K, h = H * K, a = new Float32Array(w * h).fill(0), b = new Float32Array(w * h);
  for (const s of solids) { if (s.y0 > .3 || s.h < .3 || s.fence || s.bars || s.deck || s.door || s.pane) continue; const x0 = Math.max(0, Math.round((s.minx + W / 2) * K)), x1 = Math.min(w, Math.round((s.maxx + W / 2) * K)), z0 = Math.max(0, Math.round((s.minz + H / 2) * K)), z1 = Math.min(h, Math.round((s.maxz + H / 2) * K)), v = Math.min(1, s.h / .9); for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) a[z * w + x] = Math.max(a[z * w + x], v); }
  const blur = (src, dst, n, m, st, sm, r) => { for (let j = 0; j < m; j++) { let q = 0; const o = j * sm; for (let i = -r; i <= r; i++) q += src[o + Math.min(n - 1, Math.max(0, i)) * st]; for (let i = 0; i < n; i++) { dst[o + i * st] = q / (2 * r + 1); q += src[o + Math.min(n - 1, i + r + 1) * st] - src[o + Math.max(0, i - r) * st]; } } };
  for (const r of [3, 2, 2]) { blur(a, b, w, h, 1, w, r); blur(b, a, h, w, w, 1, r); }
  const d = new Uint8Array(w * h * 4); for (let i = 0; i < w * h; i++) { d[i * 4] = 255 * (1 - Math.min(1, a[i] * 1.5)); d[i * 4 + 3] = 255; }
  SURF_U.sfAO.value.dispose(); const t = SURF_U.sfAO.value = new THREE.DataTexture(d, w, h, THREE.RGBAFormat); t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; SURF_U.sfBox.value.set(1 / W, 1 / H, .5, .5);
}
let READY = false; const READY_Q = [];
function whenReady(fn) { if (READY) return fn(); READY_Q.length = 0; READY_Q.push(fn); const el = $('#loading'); el.style.display = ''; ldRender(); } // a map was chosen before the models arrived: show the progress, then go on
const LD = { tasks: [], groups: {}, order: ['tex', 'ppl', 'gun', 'prop', 'snd'] }, LD_G = { tex: 'Текстури поверхонь', ppl: 'Бійці та персонажі', gun: 'Зброя', prop: 'Меблі та предмети', snd: 'Звуки та озвучка' };
const LD_NAME = { smooth_concrete_floor: 'бетонна підлога', interior_tiles: 'плитка', plastered_wall: 'штукатурка', metal_plate: 'металеві плити', corrugated_iron: 'профнастил', asphalt_02: 'асфальт', dirty_carpet: 'ковролін',
  sfw_W_glock: 'Glock 19 у руках', rb_mil01: 'боєць MGROUP SWAT', rb_mil04: 'боєць MGROUP Terrorist', rb_bizf01: 'Мія', suit: 'оператор у костюмі', woman: 'Мія (запасна модель)', fighter: 'боєць (запасна модель)',
  glock: 'пістолет', ak47: 'автомат', fps_akm: 'руки з автоматом', sf_m4: 'руки з M4A1', sf_knife: 'ніж Ka-Bar', sf_frag: 'граната M67', sf_flash: 'світлошумова', sf_smoke: 'димова M18', fps_glock: 'руки з пістолетом', lamp_fluo: 'лампи', lamp_pend: 'світильники', plant_big: 'велика рослина', plant_small: 'мала рослина', sofa: 'диван', cabinet: 'шафа', crate: 'ящики', barrel: 'бочки', ccar: 'машини на паркінгу', desk: 'столи', logo: 'логотипи на стінах' };
function ldGroup(key) { return /^(rb_|suit|woman|fighter)/.test(key) ? 'ppl' : /^(glock|ak47|fps_|sf_|w_)/.test(key) ? 'gun' : 'prop'; }
function ldTask(group, label, start) { // start(t) -> promise; t.f = 0..1 for byte progress
  const t = { group, label, f: 0 }; LD.tasks.push(t); const g = LD.groups[group] || (LD.groups[group] = { n: 0, d: 0 }); g.n++;
  const fin = (v) => { t.f = 1; t.done = true; g.d++; ldRender(); return v; };
  return start(t).then(fin, (e) => { fin(); throw e; });
}
const LD_TIPS = [
  'Перший постріл з місця найточніший. Стріляй короткими чергами по 2-3 патрони.',
  'У русі й у стрибку куля летить куди завгодно. Зупинись перед пострілом.',
  'Кожен автомат має свою віддачу: спочатку вгору, потім убік. Тягни мишу вниз.',
  'Присід зменшує розкид і робить тебе меншою ціллю.',
  'Крок (Shift) беззвучний. Бігом тебе чути через стіну.',
  'Влучання в голову знешкоджує з одного-двох пострілів.',
  'Ніж у руках дає найвищу швидкість бігу.',
  'Броня з шоломом рятує від хедшоту з пістолета.',
  'Сапер із набором знешкоджує бомбу вдвічі швидше.',
  'Tab показує таблицю рахунку, B відкриває закупівлю.'];
let ldTipI = Math.floor(Math.random() * LD_TIPS.length);
function ldTipShow() { const el = document.getElementById('ldTip'); if (!el) return; el.innerHTML = '<b>Порада</b>' + LD_TIPS[ldTipI++ % LD_TIPS.length]; setTimeout(ldTipShow, 4200); }
setTimeout(ldTipShow, 0);
let ldRaf = 0;
function ldRender() {
  if (ldRaf) return; ldRaf = requestAnimationFrame(() => {
    ldRaf = 0; const el = document.getElementById('ldFill'); if (!el) return;
    const n = LD.tasks.length || 1, sum = LD.tasks.reduce((a, t) => a + t.f, 0), pct = Math.min(100, Math.round(sum / n * 100));
    el.style.width = pct + '%'; document.getElementById('ldPct').textContent = pct + '%';
    const cur = LD.tasks.find((t) => !t.done && t.f > 0) || LD.tasks.find((t) => !t.done);
    document.getElementById('ldNow').textContent = cur ? `${LD_G[cur.group]}: ${cur.label}` : 'Будуємо рівень...';
    document.getElementById('ldGroups').innerHTML = LD.order.filter((k) => LD.groups[k]).map((k) => { const g = LD.groups[k], ok = g.d >= g.n;
      return `<li class="${ok ? 'ok' : cur && cur.group === k ? 'on' : ''}"><span>${ok ? '✓ ' : ''}${LD_G[k]}</span><span>${g.d}/${g.n}</span></li>`; }).join('');
  });
}
const gltfLoader = new THREE.GLTFLoader();
const MODELS = {};
// pickups: CC-BY models (first aid pouch by Ruslan Koschey, ammo can by Alexandr Chub), fitted to a fixed size and centred on the pickup point
const PICKUP_FIT = { med: ['pk_med', .42], ammo: ['pk_ammo', .46] }; // longest side, m
function bombModel(len) { // explosive charge by Charlie Tinley (CC-BY), lying on the floor; returns null until loaded
  const src = MODELS.pk_bomb; if (!src) return null; const sc = new THREE.Group(), g = new THREE.Group(); g.add(sc);
  src.scene.updateMatrixWorld(true); src.scene.traverse((o) => { if (!o.isMesh) return; const m = new THREE.Mesh(o.geometry, o.material); m.applyMatrix4(o.matrixWorld); m.castShadow = true; sc.add(m); });
  sc.rotation.z = Math.PI / 2; // the timer display faces up
  sc.updateMatrixWorld(true); const bb = new THREE.Box3().setFromObject(sc), sz = bb.getSize(new V3()), k = len / Math.max(sz.x, sz.y, sz.z), c = bb.getCenter(new V3());
  sc.scale.setScalar(k); sc.position.set(-c.x * k, -bb.min.y * k, -c.z * k); g.userData.top = sz.y * k; return g;
}
function pickupMesh(type) {
  const f = PICKUP_FIT[type], src = f && MODELS[f[0]]; if (!src) return null;
  const sc = new THREE.Group(), g = new THREE.Group(), inner = new THREE.Group(); inner.add(sc); g.add(inner);
  src.scene.updateMatrixWorld(true); src.scene.traverse((o) => { if (!o.isMesh) return; const m = new THREE.Mesh(o.geometry, o.material); m.applyMatrix4(o.matrixWorld); sc.add(m); }); // static copy in the bind pose (the ammo can is rigged for its lid; skinning only hid it)
  sc.updateMatrixWorld(true); const bb = new THREE.Box3().setFromObject(sc), sz = bb.getSize(new V3()), k = f[1] / Math.max(sz.x, sz.y, sz.z);
  inner.scale.setScalar(k); inner.position.copy(bb.getCenter(new V3())).multiplyScalar(-k);
  sc.traverse((o) => { if (!o.isMesh) return; o.castShadow = true; o.frustumCulled = false; o.material = o.material.clone(); const m = o.material; if (m.map) { m.emissiveMap = m.map; m.emissive = new THREE.Color(type === 'med' ? 0x553030 : 0x403a28); m.emissiveIntensity = .55; } m.envMapIntensity = .8; }); // a little self light: readable in the dark garage and the server room
  return g;
}
function loadModel(key, url, label) {
  return ldTask(ldGroup(key), label || LD_NAME[key] || key, (t) => new Promise((res, rej) => gltfLoader.load(url, (g) => { MODELS[key] = g; res(); }, (e) => { if (e && e.total) { t.f = Math.min(.99, e.loaded / e.total); ldRender(); } }, rej)));
}
// surface detail for props that had flat colour: procedural wood, brushed metal, worn paint, plastic, rubber (greyscale except wood,
// multiplied by the material colour; the same canvas drives a light bump so highlights break up like on a real surface)
const DET = {};
function detTex(kind) {
  if (DET[kind]) return DET[kind];
  let sd = 1 + kind.length * 977; const R = () => { sd = (sd * 16807) % 2147483647; return sd / 2147483647; };
  const noise = (g, w, h, n, a, b) => { for (let i = 0; i < n; i++) { const v = a + R() * (b - a) | 0; g.fillStyle = `rgba(${v},${v},${v},${.25 + R() * .4})`; g.fillRect(R() * w, R() * h, 1 + R() * 2, 1 + R() * 2); } };
  const t = canvasTex(256, 256, (g, w, h) => {
    if (kind === 'wood') { g.fillStyle = '#a37a52'; g.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 1) { const k = Math.sin(y * .21 + Math.sin(y * .043) * 3) * .5 + .5, d = 18 + k * 36 + R() * 8; g.fillStyle = `rgba(60,34,16,${(d / 160).toFixed(3)})`; g.fillRect(0, y, w, 1); }
      for (let i = 0; i < 70; i++) { g.strokeStyle = `rgba(${R() < .5 ? '40,22,10' : '210,170,120'},${.08 + R() * .12})`; g.lineWidth = .6 + R(); g.beginPath(); const y = R() * h; g.moveTo(0, y); for (let x = 0; x <= w; x += 16) g.lineTo(x, y + Math.sin(x * .05 + i) * 2.5); g.stroke(); }
      g.fillStyle = 'rgba(70,40,18,.35)'; g.beginPath(); g.ellipse(w * .7, h * .4, 9, 4, 0, 0, 7); g.fill(); }
    else if (kind === 'brushed') { g.fillStyle = '#c9ccd1'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y++) { const v = 170 + R() * 70 | 0; g.fillStyle = `rgba(${v},${v},${v + 4},.55)`; g.fillRect(0, y, w, 1); for (let k = 0; k < 3; k++) { const v2 = 140 + R() * 110 | 0; g.fillStyle = `rgba(${v2},${v2},${v2},.5)`; g.fillRect(R() * w, y, 20 + R() * 90, 1); } } }
    else if (kind === 'paint') { g.fillStyle = '#e8e8e8'; g.fillRect(0, 0, w, h); noise(g, w, h, 2600, 200, 255);
      for (let i = 0; i < 26; i++) { g.strokeStyle = `rgba(${R() < .6 ? '120,120,120' : '255,255,255'},${.25 + R() * .35})`; g.lineWidth = .5 + R() * .8; g.beginPath(); const x = R() * w, y = R() * h; g.moveTo(x, y); g.lineTo(x + (R() - .5) * 40, y + (R() - .5) * 14); g.stroke(); }
      const gr = g.createLinearGradient(0, h * .8, 0, h); gr.addColorStop(0, 'rgba(90,85,80,0)'); gr.addColorStop(1, 'rgba(90,85,80,.35)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); }
    else if (kind === 'plastic') { g.fillStyle = '#dcdcdc'; g.fillRect(0, 0, w, h); noise(g, w, h, 5000, 205, 245); }
    else { g.fillStyle = '#d0d0d0'; g.fillRect(0, 0, w, h); noise(g, w, h, 7000, 150, 230); } // rubber
  });
  return (DET[kind] = t);
}
function detMat(kind, color, o) { const t = detTex(kind); return new THREE.MeshStandardMaterial(Object.assign({ map: t, bumpMap: t, bumpScale: kind === 'brushed' ? .002 : .004, color, roughness: .6, metalness: 0 }, o || {})); }
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); return t;
}
// one metre of rack front, 256 px: rails with square holes, 1U/2U servers with grilles, drive bays, handles, labels; LEDs in the emissive map
const RACK_LAYOUT = (() => { let seed = 7; const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647); const u = []; let y = 0; while (y < 22) { const t = R(), n = t < .5 ? 1 : t < .85 ? 2 : 4; if (y + n > 22) break; u.push({ y, n, kind: R() < .12 ? 'blank' : R() < .5 ? 'drives' : 'grille', seed: R() }); y += n; } return u; })();
const U = 256 / 22.5;
const RACK_TEX = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#0c0e13'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#2a2e37'; g.fillRect(0, 0, 14, h); g.fillRect(w - 14, 0, 14, h);
  g.fillStyle = '#0a0b0e'; for (let y = 2; y < h; y += U / 3) { g.fillRect(4, y, 5, 3); g.fillRect(w - 9, y, 5, 3); }
  for (const s of RACK_LAYOUT) {
    const y0 = s.y * U + 1, hh = s.n * U - 2, x0 = 16, ww = w - 32;
    const gr = g.createLinearGradient(0, y0, 0, y0 + hh); gr.addColorStop(0, '#3a3f4a'); gr.addColorStop(1, '#22262e'); g.fillStyle = s.kind === 'blank' ? '#1a1d23' : gr; g.fillRect(x0, y0, ww, hh);
    g.fillStyle = '#0d0f13'; g.fillRect(x0, y0 + hh - 1, ww, 1);
    if (s.kind === 'grille') { g.fillStyle = '#14171c'; for (let yy = y0 + 3; yy < y0 + hh - 3; yy += 3) for (let xx = x0 + 30; xx < x0 + ww - 60; xx += 3) g.fillRect(xx, yy, 2, 2); }
    if (s.kind === 'drives') { const bays = s.n === 1 ? 8 : 12, bw = (ww - 70) / bays; for (let b = 0; b < bays; b++) { g.fillStyle = '#4a505c'; g.fillRect(x0 + 28 + b * bw, y0 + 2, bw - 2, hh - 4); g.fillStyle = '#1c1f25'; g.fillRect(x0 + 28 + b * bw + 2, y0 + 4, bw - 6, 2); } }
    if (s.kind !== 'blank') { g.fillStyle = '#8d939e'; g.fillRect(x0 + 3, y0 + 2, 4, hh - 4); g.fillRect(x0 + ww - 7, y0 + 2, 4, hh - 4); g.fillStyle = '#d9dde4'; g.fillRect(x0 + ww - 50, y0 + 2, 18, Math.min(5, hh - 4)); }
  }
});
const RACK_EMI = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  for (const s of RACK_LAYOUT) {
    if (s.kind === 'blank') continue; const y0 = s.y * U + 1, x0 = 16, ww = w - 32;
    let seed = Math.floor(s.seed * 1e6) + 1; const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 4; i++) { g.fillStyle = R() < .15 ? '#ffb02e' : R() < .55 ? '#3dff8f' : '#40d0ff'; g.fillRect(x0 + ww - 26 + (i % 2) * 6, y0 + 3 + Math.floor(i / 2) * 4, 3, 2); }
    if (s.kind === 'drives') { const bays = s.n === 1 ? 8 : 12, bw = (ww - 70) / bays; for (let b = 0; b < bays; b++) { g.fillStyle = R() < .1 ? '#ffb02e' : '#3dff8f'; g.fillRect(x0 + 28 + b * bw + bw - 6, y0 + s.n * U - 7, 2, 2); } }
  }
});
const DAY_WIN = canvasTex(128, 256, (g, w, h) => { const R = seededRnd(8); g.fillStyle = '#c9c4ba'; g.fillRect(0, 0, w, h); for (let i = 0; i < 1500; i++) { g.fillStyle = R() < .5 ? 'rgba(90,84,76,.08)' : 'rgba(255,255,255,.07)'; g.fillRect(R() * w, R() * h, 2 + R() * 6, 1 + R() * 9); }
  for (let y = 0; y < 8; y++) { g.fillStyle = 'rgba(70,66,60,.35)'; g.fillRect(0, y * 32 + 30, w, 2); for (let x = 0; x < 4; x++) { const v = 34 + R() * 46 | 0; g.fillStyle = '#eceae4'; g.fillRect(x * 32 + 7, y * 32 + 6, 18, 20); g.fillStyle = `rgb(${v},${v + 14},${v + 28})`; g.fillRect(x * 32 + 8, y * 32 + 7, 16, 18); if (R() < .4) { g.fillStyle = 'rgba(226,220,206,.75)'; g.fillRect(x * 32 + 8, y * 32 + 7, 5 + R() * 8, 18); } g.fillStyle = '#eceae4'; g.fillRect(x * 32 + 15, y * 32 + 7, 1, 18); } } });
const WIN_TEX = canvasTex(512, 512, (g, w, h) => { // 24 x 24 m of a tower at night: glass bands, slabs, a few rooms with people still at work
  const R = seededRnd(4021), X = 14, Y = 8, cw = w / X, ch = h / Y; g.fillStyle = '#23262f'; g.fillRect(0, 0, w, h);
  for (let y = 0; y < Y; y++) { const busy = R() < .22 ? .5 : .1; for (let x = 0; x < X; x++) { const px = x * cw + 2, py = y * ch + 12, ww = cw - 4, hh = ch - 18, gr = g.createLinearGradient(0, py, 0, py + hh), v = 14 + R() * 12 | 0; gr.addColorStop(0, `rgb(${v + 18},${v + 22},${v + 36})`); gr.addColorStop(1, `rgb(${v},${v + 3},${v + 10})`); g.fillStyle = gr; g.fillRect(px, py, ww, hh);
      if (R() < busy) { const k = .35 + R() * .65, c = R() < .7 ? [255, 206, 142] : [206, 226, 255], q = g.createLinearGradient(0, py, 0, py + hh); q.addColorStop(0, `rgba(${c},${k})`); q.addColorStop(1, `rgba(${c},${k * .35})`); g.fillStyle = q; g.fillRect(px, py, ww, hh); if (R() < .5) { g.fillStyle = 'rgba(20,18,20,.6)'; g.fillRect(px + R() * ww * .6, py + hh * .55, ww * .35, hh * .45); } }
      g.fillStyle = 'rgba(8,9,12,.7)'; g.fillRect(px + ww / 2 - .5, py, 1.4, hh); } g.fillStyle = '#2e323c'; g.fillRect(0, y * ch, w, 9); g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(0, y * ch + 9, w, 3); }
});
const SPARK_TEX = canvasTex(64, 64, (g) => {
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.25, 'rgba(255,214,120,.9)'); gr.addColorStop(1, 'rgba(255,140,40,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
});
const SMOKE_TEX = canvasTex(64, 64, (g, w, h) => { const gr = g.createRadialGradient(32, 32, 2, 32, 32, 31); gr.addColorStop(0, 'rgba(235,238,242,.95)'); gr.addColorStop(.55, 'rgba(210,214,220,.55)'); gr.addColorStop(1, 'rgba(200,204,210,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
const FLASH_TEX = canvasTex(64, 64, (g) => {
  g.translate(32, 32);
  for (let i = 0; i < 6; i++) { g.rotate(Math.PI / 3); const gr = g.createLinearGradient(0, 0, 30, 0); gr.addColorStop(0, 'rgba(255,250,220,1)'); gr.addColorStop(1, 'rgba(255,170,60,0)'); g.fillStyle = gr; g.beginPath(); g.moveTo(0, -5); g.lineTo(31, 0); g.lineTo(0, 5); g.fill(); }
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, 14); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,200,90,0)'); g.fillStyle = gr; g.fillRect(-16, -16, 32, 32);
});
const MED_TEX = canvasTex(64, 64, (g) => { g.fillStyle = '#f4f6fb'; g.fillRect(0, 0, 64, 64); g.fillStyle = '#e23b4b'; g.fillRect(24, 10, 16, 44); g.fillRect(10, 24, 44, 16); });
const AMMO_TEX = canvasTex(64, 64, (g) => { g.fillStyle = '#2c3b2a'; g.fillRect(0, 0, 64, 64); g.fillStyle = '#ffc24b'; for (let i = 0; i < 4; i++) g.fillRect(8 + i * 13, 16, 7, 32); g.fillStyle = '#40d0ff'; g.fillRect(0, 56, 64, 8); });
export function setREADY(v) { return (READY = v); }
export { AMMO_TEX, DAY_WIN, FLASH_TEX, LD_NAME, MED_TEX, MODELS, RACK_EMI, RACK_TEX, READY, READY_Q, SMOKE_TEX, SPARK_TEX, SURF_U, TEX, TEX_LINKS, TEX_M, TEX_MATS, TEX_USED, WIN_TEX, bombModel, canvasTex, cityDressing, cityStyle, detMat, facadeMat, floorAO, gltfLoader, hiNext, ldTask, loadModel, loadTex, pickupMesh, surfMat, texTrim, whenReady };
