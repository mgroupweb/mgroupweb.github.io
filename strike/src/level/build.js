import './dressing.js'; // keeps evaluation order
import { buildSky, noSky } from './sky.js';
import { AIR, bakeRoom, noRoom } from '../engine/light.js';
import { IS_TOUCH, KB, save } from '../core/config.js';
import { LEVELS, SOLID, THEMES } from '../data/levels.js';
import { V3, boxGeo, clamp, rnd, seededRnd, tmpM, tmpQ, tmpV, tmpV2 } from '../core/math.js';
import { renderer, scene } from '../engine/renderer.js';
import { AMMO_TEX, DAY_WIN, MED_TEX, RACK_EMI, RACK_TEX, SURF_U, TEX, TEX_M, WIN_TEX, bombModel, canvasTex, cityDressing, cityStyle, detMat, facadeMat, floorAO, hiNext, pickupMesh, surfMat, texTrim } from '../engine/assets.js';
import { SFX, sfxNoise, sfxTone } from '../engine/audio.js';
import { L, N, P, input, keys, levelGroup, mpOn, setL, solids } from '../core/state.js';
import { GRAVITY, hAt, hasLOS } from '../physics/world.js';
import { walkAt } from '../physics/nav.js';
import { makeUnit, playAnim } from '../actors/units.js';
import { lootMesh, resetLoadout, rndOn, scatterLoot } from '../weapons/catalog.js';
import { desertBuild, desertHeights, yardBuild, yardHeights } from './layouts.js';
import { CEIL_TEX, LOGO_TEX, SPORT_H, SPORT_LEN, clearLevel, decorInterior, dimsBy, industrialProps, instances, meshMapBuild, placeLogos, rects, roofDressing, sportCars, tubeKit, workstations } from './dressing.js';
import { setWeapon } from '../weapons/fire.js';
import { extMesh } from '../weapons/explosives.js';
import { showPrompt } from '../game/objectives.js';
import { NC_NAMES } from '../ui/hud.js';
import { mpSend } from '../net/client.js';
import { AP } from '../debug/qa.js';

const steelRail = () => detMat('brushed', 0x9aa2aa, { roughness: .34, metalness: .85 });
const HOUSE = { rise: .28, floor: 3.08, sill: 3.68, top: 5.7, roof: 6.2, corners: [[0, 0], [1, 0], [0, 1], [1, 1]] }; // metres; corners: mirrored columns, mirrored rows
function buildWindows(map, W, H, wallLow, frames) { // wall cells with a glazed opening on the second floor
  const gm = new THREE.MeshStandardMaterial({ color: 0xbfe2ff, transparent: true, opacity: .34, roughness: .04, metalness: .5, depthWrite: false });
  rects(map, 'w').forEach((q) => { const b = { minx: q.c - W / 2, maxx: q.c + q.w - W / 2, minz: q.r - H / 2, maxz: q.r + q.h - H / 2 }, low = Object.assign({}, b, { h: HOUSE.sill, mat: 'sill' }), up = Object.assign({}, b, { y0: HOUSE.top, h: L.theme.wallH, mat: 'wall' });
    solids.push(low, up); wallLow.push(low, up);
    const ax = q.w > q.h, cx = (b.minx + b.maxx) / 2, cz = (b.minz + b.maxz) / 2, p = { minx: ax ? b.minx : cx - .03, maxx: ax ? b.maxx : cx + .03, minz: ax ? cz - .03 : b.minz, maxz: ax ? cz + .03 : b.maxz, y0: HOUSE.sill, h: HOUSE.top, glass: true };
    const m = new THREE.Mesh(new THREE.BoxGeometry(p.maxx - p.minx, p.h - p.y0, p.maxz - p.minz), gm); m.position.set(cx, (p.y0 + p.h) / 2, cz); m.userData.ownGeo = true; m.renderOrder = 1; levelGroup.add(m); p.mesh = m; solids.push(p); L.panes.push(p);
    const e = ax ? [0, .05] : [.05, 0]; for (const y of [HOUSE.sill, HOUSE.top - .07]) frames.push({ minx: p.minx - e[0], maxx: p.maxx + e[0], minz: p.minz - e[1], maxz: p.maxz + e[1], y0: y, h: y + .07 });
    for (const sd of [0, 1]) frames.push(ax ? { minx: sd ? b.maxx - .07 : b.minx, maxx: sd ? b.maxx : b.minx + .07, minz: cz - .08, maxz: cz + .08, y0: HOUSE.sill, h: HOUSE.top } : { minx: cx - .08, maxx: cx + .08, minz: sd ? b.maxz - .07 : b.minz, maxz: sd ? b.maxz : b.minz + .07, y0: HOUSE.sill, h: HOUSE.top }); });
}
function buildMezz(map, W, HH, mergeBoxes, crates, th, pad) { // second floor galleries inside a hall (the floor is solid down to the ground)
  const walls = [], frames = [], steps = [], floors = [], edges = [], kit = tubeKit(); buildWindows(map, W, HH, walls, frames); const H = HH - 2 * pad; // the hall itself, centred on the map
  for (const mr of [0, 1]) {
    const z0 = mr ? H / 2 - 4 : 1 - H / 2, z1 = z0 + 3, add = (list, x0, x1, o) => { const q = Object.assign({ minx: Math.min(x0, x1), maxx: Math.max(x0, x1), minz: z0, maxz: z1, floor: true }, o); solids.push(q); list.push(q); return q; };
    for (const sg of [1, -1]) for (let k = 0; k < 10; k++) { const x0 = sg * (10 + k * .5 - W / 2), q = add(steps, x0, x0 + sg * .5, { h: HOUSE.rise * (k + 1), mat: 'concrete' }); edges.push({ minx: sg > 0 ? q.minx - .004 : q.maxx - .05, maxx: sg > 0 ? q.minx + .05 : q.maxx + .004, minz: z0, maxz: z1, y0: q.h - .05, h: q.h + .004 }); }
    add(floors, 15 - W / 2, W / 2 - 15, { h: HOUSE.floor, mat: 'concrete' });
    const zr = (a, b) => (mr ? { minz: H / 2 - b, maxz: H / 2 - a } : { minz: a - H / 2, maxz: b - H / 2 }); // rows from this wall
    for (const sg of [1, -1]) { const X = (a, b) => ({ minx: Math.min(sg * (a - W / 2), sg * (b - W / 2)), maxx: Math.max(sg * (a - W / 2), sg * (b - W / 2)) }), put = (list, x, z, o) => { const q = Object.assign({}, x, z, o); solids.push(q); list.push(q); return q; };
      for (let k = 0; k < 10; k++) { const a = 10 + k * .5, h = HOUSE.rise * (k + 1); put(steps, X(a, a + .5), zr(5, 6), { h, mat: 'concrete', floor: true }); edges.push(Object.assign({}, X(a - .004, a + .05), zr(5, 6), { y0: h - .05, h: h + .004 }));
        solids.push(Object.assign({}, X(a, a + .5), zr(5.95, 6), { h: h + .9, mat: 'thin', floor: true, bars: true })); }
      put(floors, X(15, 16), zr(4, 6), { h: HOUSE.floor, mat: 'concrete', floor: true });
      put(walls, X(15, 16), zr(4, 5), { y0: 5.45, h: th.wallH, mat: 'wall' });
      for (const [x, z] of [[X(15, 16), zr(5.95, 6)], [X(15.95, 16), zr(5, 6)]]) { solids.push(Object.assign({}, x, z, { h: HOUSE.floor + .95, mat: 'thin', floor: true, bars: true })); }
      const px = (a) => sg * (a - W / 2), pz = (a) => (mr ? H / 2 - a : a - H / 2), n = mr ? -1 : 1; // one line: up the flight, along the landing, round its corner
      kit.run([[px(10.06), HOUSE.rise * 1.12, pz(5.96)], [px(15), HOUSE.floor, pz(5.96)], [px(15.96), HOUSE.floor, pz(5.96)], [px(15.96), HOUSE.floor, pz(5.03)]], (x, z, y) => { const a = Math.abs(x) > 0 ? W / 2 - Math.abs(x) : 0; return a < 14.99 ? HOUSE.rise * (Math.max(0, Math.floor((a - 10) / .5 + 1e-6)) + 1) : y; });
      kit.wallRail([px(10.05), HOUSE.rise * 1.1, pz(5)], [px(15), HOUSE.floor, pz(5)], [0, n]); kit.wallRail([px(10.05), HOUSE.rise * 1.1, pz(1)], [px(15), HOUSE.floor, pz(1)], [0, n]); }
    for (const [c, rr] of [[18, 1], [W - 19, 1]]) { const r = mr ? H - 1 - rr : rr, x = c - W / 2 + .5, z = r - H / 2 + .5; L.walk[(r + pad) * W + c] = 0; crates.push({ x, z, w: .96, h: 1, d: .96, rot: 0, y: HOUSE.floor }); solids.push({ minx: x - .48, maxx: x + .48, minz: z - .48, maxz: z + .48, h: HOUSE.floor + 1, mat: 'wood' }); } // cover by the back wall
  }
  mergeBoxes(walls, surfMat(th.wall, th.wallTint), TEX_M[th.wall] || 2.5); mergeBoxes(steps, surfMat('concrete_floor_worn_001', 0xe0ddd4, null), 3); mergeBoxes(floors, surfMat('painted_concrete_02', 0xb8bcc4, null), 2.5);
  kit.done(steelRail()); mergeBoxes(frames, detMat('paint', 0x2c5aa8, { roughness: .45, metalness: .3 }), 1); mergeBoxes(edges, new THREE.MeshStandardMaterial({ color: 0xe8b020, roughness: .7 }), 1); // yellow step edges, as in a real car park
}
/* lifts on Квартал: a shaft inside a pillar, called with [E]; on top a glazed room hangs over the lane. The cabin floor is a moving box, so the usual body rules carry the player.
   The second lift is the first one turned by 180 degrees. Online a call travels as an 'f' message (weapon 16, height 122), like the launcher pickups, so the server needs no change. */
const LIFT = { x0: -4, x1: -2, z0: -9.5, z1: -7.5, low: .05, top: 6.2, door: 2.2, d0: -9.1, d1: -7.9, sp: 2.3, room: { x0: -2, x1: 2, z0: -9.5, z1: -3.5, ceil: 8.9 } };
function buildLifts(mergeBoxes) {
  const walls = [], slabs = [], frames = [], glass = new THREE.MeshStandardMaterial({ color: 0xbfe2ff, transparent: true, opacity: .3, roughness: .04, metalness: .5, depthWrite: false });
  const steel = detMat('brushed', 0xaab0b8, { roughness: .38, metalness: .75 }), dark = detMat('brushed', 0x3b4048, { roughness: .5, metalness: .6 }), lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff1d6).multiplyScalar(1.5), toneMapped: false }), btn = new THREE.MeshBasicMaterial({ color: 0x40d0ff });
  const sign = new THREE.MeshBasicMaterial({ map: canvasTex(256, 80, (g, w, h) => { g.fillStyle = '#101725'; g.fillRect(0, 0, w, h); g.fillStyle = '#40d0ff'; g.font = '800 50px Montserrat, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('ЛІФТ', w * .42, h * .54); for (const [y, d] of [[30, -1], [50, 1]]) { g.beginPath(); g.moveTo(w * .78, y); g.lineTo(w * .9, y); g.lineTo(w * .84, y + d * 18); g.fill(); } }) });
  return [1, -1].map((sg, i) => {
    const B = (x0, x1, z0, z1, y0, h, o) => Object.assign({ minx: Math.min(sg * x0, sg * x1), maxx: Math.max(sg * x0, sg * x1), minz: Math.min(sg * z0, sg * z1), maxz: Math.max(sg * z0, sg * z1), y0, h }, o), S = (list, b) => { solids.push(b); if (list) list.push(b); return b; };
    const mesh = (b, mat, par) => { const m = new THREE.Mesh(boxGeo(b.maxx - b.minx, b.h - b.y0, b.maxz - b.minz, 1), mat); m.position.set((b.minx + b.maxx) / 2, (b.y0 + b.h) / 2, (b.minz + b.maxz) / 2); m.userData.ownGeo = true; m.castShadow = m.receiveShadow = mat !== glass && mat !== lamp; (par || levelGroup).add(m); return m; };
    const F = LIFT, wt = L.theme.wallH, t = .1, W_ = { mat: 'wall' };
    for (const q of [[F.x0, F.x0 + t, F.z0, F.z1], [F.x0, F.x1, F.z0, F.z0 + t], [F.x0, F.x1, F.z1 - t, F.z1], [F.x1 - t, F.x1, F.z0, F.d0], [F.x1 - t, F.x1, F.d1, F.z1]]) S(walls, B(...q, 0, wt, W_));
    S(walls, B(F.x1 - t, F.x1, F.d0, F.d1, F.door, F.top, W_)); S(walls, B(F.x1 - t, F.x1, F.d0, F.d1, F.top + F.door, wt, W_)); S(walls, B(F.x0, F.x1, F.z0, F.z1, wt - .3, wt, { mat: 'wall', roof: true }));
    // the room on top: floor, ceiling, parapet with windows that break like the others
    const R = F.room; S(slabs, B(R.x0, R.x1, R.z0, R.z1, F.top - .28, F.top, { mat: 'sill', floor: true, roof: true })); S(slabs, B(R.x0, R.x1, R.z0, R.z1, R.ceil, R.ceil + .25, { mat: 'concrete', roof: true }));
    for (const [x0, x1, z0, z1] of [[-2, -1.86, -7.5, -5.5], [1.86, 2, -7.5, -5.5], [-2, 0, -3.64, -3.5], [0, 2, -3.64, -3.5], [-2, -1, -9.5, -9.36], [1, 2, -9.5, -9.36]]) {
      S(walls, B(x0, x1, z0, z1, F.top, F.top + .6, { mat: 'sill' })); S(walls, B(x0, x1, z0, z1, F.top + 2.45, R.ceil, W_));
      const ax = x1 - x0 > z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, p = ax ? B(x0, x1, cz - .03, cz + .03, F.top + .6, F.top + 2.45, { glass: true }) : B(cx - .03, cx + .03, z0, z1, F.top + .6, F.top + 2.45, { glass: true }); p.mesh = mesh(p, glass); p.mesh.renderOrder = 1; S(null, p); L.panes.push(p);
      for (const y of [F.top + .6, F.top + 2.38]) frames.push(ax ? B(x0, x1, cz - .08, cz + .08, y, y + .07) : B(cx - .08, cx + .08, z0, z1, y, y + .07));
      for (const e of [0, 1]) frames.push(ax ? B(e ? x1 - .03 : x0, e ? x1 : x0 + .03, cz - .05, cz + .05, F.top + .6, F.top + 2.45) : B(cx - .05, cx + .05, e ? z1 - .03 : z0, e ? z1 : z0 + .03, F.top + .6, F.top + 2.45)); }
    mesh(B(-.6, .6, -6.6, -6.45, R.ceil - .06, R.ceil), lamp);
    // door frames, signs and call buttons on both floors
    const doors = [];
    for (const y of [0, F.top]) { for (const z of [F.d0 - .07, F.d1]) mesh(B(F.x1 - .02, F.x1 + .04, z, z + .07, y, y + F.door + .07), steel); mesh(B(F.x1 - .02, F.x1 + .04, F.d0, F.d1, y + F.door, y + F.door + .07), steel);
      const sn = new THREE.Mesh(new THREE.PlaneGeometry(.8, .25), sign); sn.position.set(sg * (F.x1 + .012), y + F.door + .23, sg * (F.d0 + F.d1) / 2); sn.rotation.y = sg * Math.PI / 2; sn.userData.ownGeo = true; levelGroup.add(sn);
      mesh(B(F.x1, F.x1 + .03, F.d1 + .14, F.d1 + .26, y + 1.02, y + 1.28), dark); mesh(B(F.x1 + .03, F.x1 + .04, F.d1 + .17, F.d1 + .23, y + 1.12, y + 1.18), btn);
      const mid = (F.d0 + F.d1) / 2, d = S(null, B(F.x1 - t, F.x1, F.d0, F.d1, y, y + F.door, { mat: 'wall' })); d.bx = [d.minx, d.maxx];
      doors.push({ d, y, k: 0, leaf: [[F.d0, mid, -1], [mid, F.d1, 1]].map(([a, b, dir]) => { const m = mesh(B(F.x1 - .07, F.x1 - .03, a, b, y, y + F.door), steel); m.userData.z = m.position.z; m.userData.dir = sg * dir * .56; return m; }) }); }
    // cabin
    const cab = new THREE.Group(); levelGroup.add(cab); const a = .13, c = [F.x0 + a, F.x1 - a, F.z0 + a, F.z1 - a];
    mesh(B(c[0], c[1], c[2], c[3], -.1, 0), dark, cab); mesh(B(c[0], c[1], c[2], c[3], 2.4, 2.46), steel, cab); mesh(B(c[0] + .4, c[1] - .4, c[2] + .4, c[3] - .4, 2.38, 2.4), lamp, cab);
    mesh(B(c[0], c[0] + .02, c[2], c[3], 0, 2.4), steel, cab); mesh(B(c[0], c[1], c[2], c[2] + .02, 0, 2.4), steel, cab); mesh(B(c[0], c[1], c[3] - .02, c[3], 0, 2.4), steel, cab); for (const y of [.95]) { mesh(B(c[0] + .05, c[0] + .09, c[2] + .1, c[3] - .1, y, y + .04), dark, cab); }
    const plate = S(null, B(F.x0 + t, F.x1, F.z0 + t, F.z1 - t, 0, F.low, { mat: 'concrete', floor: true }));
    const T = { i, sg, y: F.low, to: 0, cab, plate, doors, go: false }; T.to = mpOn() && N.lifts ? N.lifts[i] : 0; T.y = T.to ? F.top : F.low; if (i) { mergeBoxes(walls, facadeMat(1), 2.5); mergeBoxes(slabs, surfMat('plastered_wall', 0xd9d4ca, null), 2.5); mergeBoxes(frames, detMat('paint', 0x2c5aa8, { roughness: .45, metalness: .3 }), 1); }
    liftPose(T, 1); return T; });
}
const inShaft = (T, x, z) => x * T.sg > LIFT.x0 && x * T.sg < LIFT.x1 && z * T.sg > LIFT.z0 && z * T.sg < LIFT.z1;
function liftPose(T, dt) { const at = Math.abs(T.y - (T.to ? LIFT.top : LIFT.low)) < .001; T.cab.position.y = T.y; T.plate.y0 = T.y - .1; T.plate.h = T.y;
  T.doors.forEach((D, n) => { const open = at && n === T.to; D.k = clamp(D.k + (open ? dt : -dt) * 2.4, 0, 1); D.leaf.forEach((m) => { m.position.z = m.userData.z + m.userData.dir * D.k; }); const pass = open && D.k > .45; D.d.minx = pass ? 9999 : D.d.bx[0]; D.d.maxx = pass ? 9999 : D.d.bx[1]; }); return at; }
function liftStep(dt) { // before the player moves: the cabin carries whoever stands in it
  for (const T of L.lifts) { const ty = T.to ? LIFT.top : LIFT.low, was = T.y, ride = P.alive && inShaft(T, P.pos.x, P.pos.z) && Math.abs(P.pos.y - was) < .35 && P.vy <= 0;
    if (T.y !== ty && T.doors.every((D) => D.k === 0)) T.y = Math.abs(ty - T.y) <= LIFT.sp * dt ? ty : T.y + Math.sign(ty - T.y) * LIFT.sp * dt;
    if (ride) { P.pos.y = T.y; P.vy = 0; P.onGround = true; } if (T.y === ty && was !== ty) { T.at = L.time; liftSound(T, true); }
    if (T.q != null && T.y === ty && L.time - (T.at || -9) >= 2.5) { const q = T.q; T.q = null; liftGo(T.i, q, false, true); } liftPose(T, dt); }
  if (N.liftSay && mpOn() && P.alive) { N.liftSay = false; L.lifts.forEach((T) => { if (T.to) mpSend({ t: 'f', a: [T.i, 122, 1], b: [1, 0, 0], w: 16 }); }); } // somebody joined: tell which cabins are up
}
function liftSound(T, ding) { const d = Math.hypot(P.pos.x - T.sg * -3, P.pos.z - T.sg * -8.5), v = clamp(1 - d / 18, 0, 1); if (v < .05) return; if (ding) { sfxTone(1180, .35, .09 * v, 'sine', 1170); setTimeout(() => sfxTone(880, .5, .08 * v, 'sine', 870), 160); } else { sfxTone(70, 2.6, .06 * v, 'sawtooth', 78); sfxNoise(.08 * v, 500, .3); } }
function liftGo(i, to, mine, ins) { // ins: pressed inside the cabin. A call from a landing never turns a moving cabin around: it waits until the passenger has arrived and had time to step out
  const T = L && L.lifts && L.lifts[i]; if (!T) { if (N.lifts) N.lifts[i] = to; return; } if (T.to === to || T.q === to) return;
  if (!ins && (T.y !== (T.to ? LIFT.top : LIFT.low) || L.time - (T.at || -9) < 2.5)) T.q = to; else { T.q = null; T.to = to; if (N.lifts) N.lifts[i] = to; liftSound(T, false); }
  if (mine && mpOn()) mpSend({ t: 'f', a: [i, 122, to], b: [ins ? 1 : 0, 0, 0], w: 16 }); }
function liftUse() { if (!P.alive) return; const E = IS_TOUCH ? 'E' : '[E]';
  for (const T of L.lifts) { const still = T.y === (T.to ? LIFT.top : LIFT.low), ins = inShaft(T, P.pos.x, P.pos.z), fl = Math.abs(P.pos.y) < 1 ? 0 : Math.abs(P.pos.y - LIFT.top) < 1 ? 1 : -1; let to = -1;
    if (ins) { if (!still) return; to = 1 - T.to; showPrompt(to ? `${E}: нагору` : `${E}: вниз`); }
    else { if (fl < 0 || Math.hypot(P.pos.x * T.sg + 1.4, P.pos.z * T.sg + 8.5) > 1.5) continue; if (T.to === fl) { showPrompt(still ? `Заходь у ліфт, всередині ${E}` : 'Ліфт їде'); return; } to = fl; if (T.q === fl) { showPrompt('Ліфт викликано, він приїде, щойно звільниться'); return; } showPrompt(`${E}: викликати ліфт`); }
    if ((input.use || keys[KB.use]) && !P.useLatch) { P.useLatch = true; liftGo(T.i, to, true, ins); } return; } }
const pitBase = (x) => (L && L.def.pit ? (x >= PIT.x1 ? PIT.d : clamp((x - PIT.x0) * HOUSE.rise * 2, 0, PIT.d)) : 0); // the server passes heights 0..4 m: on this map they travel as height above the local floor
const netY = (p) => +Math.max(0, p.y - pitBase(p.x)).toFixed(2);
function liftY(x, y, z) { // the server passes heights up to 4 m: above that a body is in a cabin or in a lift room
  if (!L || !L.lifts) return y; for (const T of L.lifts) { if (inShaft(T, x, z)) return y > 3.98 || Math.abs(y - T.y) < .7 ? T.y : y; const a = x * T.sg, b = z * T.sg, R = LIFT.room; if (y > 3.98 && a > R.x0 - .1 && a < R.x1 + .1 && b > R.z0 - .1 && b < R.z1 + .1) return LIFT.top; } return y; }
const TRAMP = { r: 1.28, y: .3, top: 3.95 }; // a trampoline in the middle of the map: step on it and it throws you up; 3.95 m is the highest point the server passes on to other players
function buildTramp(W, H) { // bots walk around it
  for (let r = H / 2 - 1.5; r < H / 2 + 1.5; r++) for (let c = W / 2 - 1; c < W / 2 + 1; c++) L.walk[Math.floor(r) * W + c] = 0;
  const g = new THREE.Group(), add = (geo, mat, y, rx) => { const m = new THREE.Mesh(geo, mat); m.position.y = y; if (rx) m.rotation.x = rx; m.castShadow = m.receiveShadow = true; m.userData.ownGeo = true; g.add(m); return m; };
  const c = document.createElement('canvas'); c.width = c.height = 512; const q = c.getContext('2d'); q.fillStyle = '#15181f'; q.fillRect(0, 0, 512, 512); for (let i = 0; i < 512; i += 6) { q.fillStyle = 'rgba(255,255,255,.045)'; q.fillRect(i, 0, 2, 512); q.fillRect(0, i, 512, 2); }
  q.strokeStyle = '#40d0ff'; q.lineWidth = 12; q.beginPath(); q.arc(256, 256, 150, 0, 7); q.stroke(); q.fillStyle = '#40d0ff'; for (const y of [0, 62]) { q.beginPath(); q.moveTo(256, 160 + y); q.lineTo(326, 236 + y); q.lineTo(326, 276 + y); q.lineTo(256, 206 + y); q.lineTo(186, 276 + y); q.lineTo(186, 236 + y); q.fill(); }
  const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.anisotropy = 8;
  const steel = detMat('brushed', 0x9aa2ab, { roughness: .4, metalness: .8 }), pad = detMat('paint', 0x0f2f86, { roughness: .6, envMapIntensity: .4 });
  const mat = add(new THREE.CircleGeometry(1.06, 48), new THREE.MeshStandardMaterial({ map: t, roughness: .75, side: THREE.DoubleSide }), TRAMP.y, -Math.PI / 2); mat.castShadow = false;
  add(new THREE.RingGeometry(1.14, 1.42, 48), pad, TRAMP.y + .035, -Math.PI / 2); add(new THREE.CylinderGeometry(1.42, 1.42, .07, 48, 1, true), pad, TRAMP.y); add(new THREE.TorusGeometry(1.38, .035, 10, 48), steel, TRAMP.y - .06, Math.PI / 2);
  for (let i = 0; i < 36; i++) { const a = i / 36 * Math.PI * 2, m = add(new THREE.CylinderGeometry(.009, .009, .12, 6), steel, TRAMP.y + .005); m.rotation.set(0, -a, Math.PI / 2); m.position.x = Math.cos(a) * 1.1; m.position.z = Math.sin(a) * 1.1; m.castShadow = false; } // springs
  for (let i = 0; i < 6; i++) { const a = (i + .5) / 6 * Math.PI * 2, m = add(new THREE.CylinderGeometry(.03, .03, TRAMP.y - .05, 10), steel, (TRAMP.y - .05) / 2); m.position.x = Math.cos(a) * 1.36; m.position.z = Math.sin(a) * 1.36; }
  levelGroup.add(g); return { mat, k: 0 };
}
/* basement of the showroom: level 0 is the basement and the whole showroom is lifted by PIT.d, so bodies, bots, bullets and grenades use the same raised floor rules as in the houses */
const PIT = { d: 3.08, x0: -21, x1: -16, slab: 2.88, wells: [[-6, -4], [4, 6]] }; // the stairs climb from x0 to x1
const pitMask = (map) => map.map((row) => row.replace(/[^_]/g, 'f').replace(/_/g, ' '));
function buildPit(map, W, H, mergeBoxes, th) {
  const D = PIT.d; for (const c of levelGroup.children) c.position.y += D;
  for (const b of solids) { b.h += D; if (b.y0) b.y0 += D; else if (b.glass) b.y0 = D; }
  L.theme = Object.assign({}, L.theme, { wallH: th.wallH + D });
  L.hf = new Float32Array(W * H).fill(D); L.stair = new Int8Array(W * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) { if (map[r][c] !== '_') continue; const i = r * W + c, k = c - W / 2 - PIT.x0, z = r - H / 2; L.walk[i] = 1; L.hf[i] = 0;
    if (k >= 0 && PIT.wells.some((w) => z >= w[0] && z < w[1])) { L.hf[i] = HOUSE.rise * 2 * (k + 1); L.stair[i] = 1; } }
  rects(pitMask(map), 'f').forEach((q) => solids.push({ minx: q.c - W / 2, maxx: q.c + q.w - W / 2, minz: q.r - H / 2, maxz: q.r + q.h - H / 2, h: D, mat: 'concrete', floor: true }));
  const R = (q) => ({ minx: q.c - W / 2, maxx: q.c + q.w - W / 2, minz: q.r - H / 2, maxz: q.r + q.h - H / 2 }), put = (list, x0, x1, z0, z1, o) => { const b = Object.assign({ minx: x0, maxx: x1, minz: z0, maxz: z1 }, o); solids.push(b); if (list) list.push(b); return b; };
  const block = (b) => { for (let z = Math.floor(b.minz + .05); z < b.maxz - .05; z++) for (let x = Math.floor(b.minx + .05); x < b.maxx - .05; x++) L.walk[(z + H / 2) * W + x + W / 2] = 0; };
  const walls = [], slab = [], steps = [], edges = [], lids = [], band = [], steel = [], paint = [], dark = [], crates = [], barrels = [], cars = [], kit = tubeKit();
  rects(map.map((row) => [...row].map((ch, c) => (c < W / 2 + PIT.x1 && ch === '#' ? '#' : ' ')).join('')), '#').forEach((q) => { const b = Object.assign(R(q), { h: D }); walls.push(b); band.push({ minx: b.minx - .006, maxx: Math.min(b.maxx + .006, PIT.x1 - .02), minz: b.minz - .006, maxz: b.maxz + .006, y0: 1.06, h: 1.16 }); });
  rects(map, '_').forEach((q) => { const b = R(q); if (b.minx >= PIT.x0 && PIT.wells.some((w) => b.minz < w[1] && b.maxz > w[0])) return; solids.push(Object.assign(b, { y0: PIT.slab, h: D, mat: 'concrete' })); slab.push(b); }); // the basement ceiling; the stairs have their own
  for (const [z0, z1] of PIT.wells) { for (let k = 0; k < 10; k++) { const x = PIT.x0 + k * .5, h = HOUSE.rise * (k + 1);
      put(steps, x, x + .5, z0, z1, { h, mat: 'concrete', floor: true }); edges.push({ minx: x - .004, maxx: x + .05, minz: z0, maxz: z1, y0: h - .05, h: h + .004 });
      put(lids, x, x + .5, z0, z1, { y0: h + 2.6, h: L.theme.wallH, mat: 'wall' }); }
    for (const [z, n] of [[z0, 1], [z1, -1]]) kit.wallRail([PIT.x0 + .05, HOUSE.rise * 1.1, z], [PIT.x1 - .1, D - .1 * 2 * HOUSE.rise, z], [0, n]); // handrails
    for (const z of [z0 - .08, z1]) paint.push({ minx: PIT.x1 - .02, maxx: PIT.x1 + .03, minz: z, maxz: z + .08, y0: D, h: 5.48 }); paint.push({ minx: PIT.x1 - .02, maxx: PIT.x1 + .03, minz: z0 - .08, maxz: z1 + .08, y0: 5.4, h: 5.48 }); }
  kit.done(steelRail());
  // a service bay: a car on a two-post lift that you can walk under, two cars in storage, a workbench, tyres
  const car = (x, z, i, y) => { cars.push({ x, z, y, len: SPORT_LEN, rot: y ? Math.PI : 0, i }); const b = put(null, x - .95, x + .95, z - 2.1, z + 2.1, y ? { y0: y + .1, h: y + SPORT_H, mat: 'car' } : { h: SPORT_H, mat: 'car' }); block(b); };
  car(-26, 0, 0, 1.7); car(-29.2, -8.2, 2, 0); car(-29.2, 8.2, 3, 0);
  for (const x of [-27.45, -24.55]) { put(paint, x - .14, x + .14, -.2, .2, { h: 2.7, mat: 'thin' }); dark.push({ minx: x - .3, maxx: x + .3, minz: -.4, maxz: .4, y0: 0, h: .03 }); const s = x < -26 ? 1 : -1; for (const z of [-1.1, 1.1]) dark.push({ minx: Math.min(x, x + s * .85), maxx: Math.max(x, x + s * .85), minz: z * .55 - .05, maxz: z * .55 + .05, y0: 1.62, h: 1.7 }); }
  dark.push({ minx: -27.45, maxx: -24.55, minz: -.05, maxz: .05, y0: 2.7, h: 2.78 });
  for (const z of [-8.5, 8.5]) { const b = put(walls, -24.3, -23.7, z - .3, z + .3, { h: PIT.slab, mat: 'wall' }); block(b); band.push({ minx: -24.31, maxx: -23.69, minz: z - .31, maxz: z + .31, y0: 1.06, h: 1.16 }); }
  { const b = put(null, -17.9, -17.05, -2.2, 2.2, { h: .95, mat: 'thin' }); block(b); paint.push({ minx: -17.85, maxx: -17.05, minz: -2.2, maxz: 2.2, y0: 0, h: .88 }); steel.push({ minx: -17.9, maxx: -17.05, minz: -2.25, maxz: 2.25, y0: .88, h: .95 });
    for (let k = 0; k < 7; k++) dark.push({ minx: -17.862, maxx: -17.84, minz: -2.1 + k * .62, maxz: -1.62 + k * .62, y0: .12 + k % 2 * .02, h: .78 }); dark.push({ minx: -17.06, maxx: -17.01, minz: -2, maxz: 2, y0: 1.25, h: 2.25 }); for (let k = 0; k < 12; k++) steel.push({ minx: -17.09, maxx: -17.06, minz: -1.8 + k * .31, maxz: -1.74 + k * .31, y0: 1.5 + k % 3 * .08, h: 2.05 }); } // tool wall
  for (const [x, z] of [[-21.5, -10.5], [-21.5, 10.5], [-22.5, 10.5], [-30.5, 3.5]]) { crates.push({ x, z, w: .96, h: 1, d: .96, rot: 0 }); block(put(null, x - .48, x + .48, z - .48, z + .48, { h: 1, mat: 'wood' })); }
  for (const [x, z] of [[-30.5, -3.5], [-30.5, -2.5], [-22.5, -10.5]]) { barrels.push({ x, z, w: .7, h: 1.05, d: .7, rot: x }); block(put(null, x - .35, x + .35, z - .35, z + .35, { h: 1.05, mat: 'thin' })); }
  const tyre = new THREE.TorusGeometry(.25, .11, 10, 24), ty = []; tyre.rotateX(Math.PI / 2); for (const [x, z, n] of [[-20.5, -2.5, 4], [-20.5, 2.5, 3], [-30.5, 0.5, 4]]) { for (let k = 0; k < n; k++) { const g = tyre.clone(); g.translate(x + k % 2 * .03, .11 + k * .21, z); ty.push(g); } block(put(null, x - .36, x + .36, z - .36, z + .36, { h: n * .21 + .02, mat: 'fabric' })); }
  { const m = new THREE.Mesh(THREE.BufferGeometryUtils.mergeBufferGeometries(ty), detMat('rubber', 0x0b0b0d, { roughness: .95, envMapIntensity: .2 })); m.castShadow = m.receiveShadow = true; m.userData.ownGeo = true; levelGroup.add(m); }
  // looks
  const fl = new THREE.Mesh(new THREE.PlaneGeometry(16, H), surfMat('painted_concrete_02', 0xaab0ba, [16 / 3, H / 3], { envMapIntensity: .35 })); fl.rotation.x = -Math.PI / 2; fl.position.set(-24, 0, 0); fl.receiveShadow = true; fl.userData.ownGeo = true; levelGroup.add(fl);
  mergeBoxes(walls, surfMat('concrete_wall_008', 0xd6d8da, null, { emissive: 0x14161a }), 2.5); mergeBoxes(slab, surfMat('smooth_concrete_floor', 0xa8a8a6, null, { emissive: 0x24262a }), 3); mergeBoxes(steps, surfMat('concrete_wall_006', 0xc8c6c0, null), 2);
  mergeBoxes(lids, surfMat(th.wall, th.wallTint), TEX_M[th.wall] || 2.5); mergeBoxes(edges, new THREE.MeshStandardMaterial({ color: 0xe8b020, roughness: .7 }), 1); mergeBoxes(band, new THREE.MeshStandardMaterial({ color: 0x40d0ff, roughness: .6, emissive: 0x0c3a4a }), 1);
  mergeBoxes(steel, detMat('brushed', 0xa8b0b8, { roughness: .35, metalness: .8 }), 1); mergeBoxes(paint, detMat('paint', 0x123a86, { roughness: .5, metalness: .2, envMapIntensity: .5 }), 1); mergeBoxes(dark, detMat('paint', 0x23262c, { roughness: .6, metalness: .4 }), 1);
  instances('crate', crates); instances('barrel', barrels); sportCars(cars, true);
  const lamps = [[-28.5, -5.5], [-28.5, 5.5], [-23.5, -5], [-23.5, 5], [-23, 0], [-28.8, 0], [-26, -9.5], [-26, 9.5], [-18.8, 0]], fd = dimsBy('lamp_fluo', 'x', 1.3); instances('lamp_fluo', lamps.map(([x, z]) => ({ x, z, y: PIT.slab - fd.h, w: fd.w, h: fd.h, d: fd.d, rot: 0 })));
  const gm = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xeaf6ff).multiplyScalar(2.2), toneMapped: false }), gg = lamps.map(([x, z]) => { const g = new THREE.PlaneGeometry(fd.w * .92, fd.d * .55); g.rotateX(Math.PI / 2); g.translate(x, PIT.slab - fd.h - .004, z); return g; }), gl = new THREE.Mesh(THREE.BufferGeometryUtils.mergeBufferGeometries(gg), gm); gl.userData.ownGeo = true; levelGroup.add(gl);
  for (const z of [-6, 6]) { const l = new THREE.PointLight(0xe8f4ff, 1.1, 17, 1.4); l.position.set(-25.2, 2.5, z); levelGroup.add(l); }
  const sign = (t, w, x, y, z, ry) => { const tex = canvasTex(512, 96, (g, a, b) => { g.fillStyle = '#0d1124'; g.fillRect(0, 0, a, b); g.fillStyle = '#40d0ff'; g.fillRect(0, b - 8, a, 8); g.fillStyle = '#fff'; g.font = '800 50px system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, a / 2, b / 2 - 3); }); tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; const m = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 96 / 512), new THREE.MeshBasicMaterial({ map: tex })); m.position.set(x, y, z); m.rotation.y = ry; m.userData.ownGeo = true; levelGroup.add(m); };
  for (const z of [-5, 5]) { sign('ПІДВАЛ · СЕРВІС', 1.9, PIT.x1 + .02, 5.78, z, Math.PI / 2); sign('ВИХІД В САЛОН', 1.3, PIT.x0 - .02, PIT.slab - .14, z, -Math.PI / 2); }
  L.pickups.push({ x: -26, z: 0, type: 'ammo' }, { x: -19.5, z: 0, type: 'med' });
}
function trampStep(dt) { const T = L.tramp; T.k *= Math.exp(-7 * dt); T.ph = (T.ph || 0) + dt * 26; T.mat.position.y = TRAMP.y - T.k * .16 * Math.cos(T.ph);
  if (!P.alive || P.vy > 0 || P.pos.y > TRAMP.y || Math.hypot(P.pos.x, P.pos.z) > TRAMP.r) return false;
  P.pos.y = TRAMP.y; P.vy = Math.sqrt(2 * GRAVITY * (TRAMP.top - TRAMP.y)); P.onGround = false; T.k = 1; T.ph = 0; SFX.boing(); return true; }
function buildHouses(map, W, H, mergeBoxes, crates) {
  const wallLow = [], steps = [], floors = [], roofs = [], kit = tubeKit(), lining = [], frames = [], lamps = [], signs = [];
  buildWindows(map, W, H, wallLow, frames);
  for (const [mc, mr] of HOUSE.corners) {
    const X = (x) => (mc ? W - x : x) - W / 2, Z = (z) => (mr ? H - z : z) - H / 2;
    const box = (x0, x1, z0, z1, o) => Object.assign({ minx: Math.min(X(x0), X(x1)), maxx: Math.max(X(x0), X(x1)), minz: Math.min(Z(z0), Z(z1)), maxz: Math.max(Z(z0), Z(z1)) }, o);
    const add = (list, b) => { solids.push(b); list.push(b); return b; };
    for (let k = 0; k < 10; k++) add(steps, box(7 - (k + 1) * .5, 7 - k * .5, 4, 6, { h: HOUSE.rise * (k + 1), mat: 'concrete', floor: true }));
    [[1, 7, 1, 4], [1, 2, 4, 6], [1, 6, 6, 9]].forEach((q) => add(floors, box(...q, { h: HOUSE.floor, mat: 'wood', floor: true })));
    for (const q of [[2, 7, 3.9, 4], [2, 6, 6, 6.1]]) { solids.push(box(...q, { h: HOUSE.floor + .95, mat: 'thin', floor: true, bars: true })); const z = Z((q[2] + q[3]) / 2); kit.run([[X(q[0] + .05), HOUSE.floor, z], [X(q[1]), HOUSE.floor, z]]); }
    [[1, 7, 1, 6], [1, 6, 6, 9]].forEach((q) => add(roofs, box(...q, { y0: HOUSE.roof, h: HOUSE.roof + .16, mat: 'concrete', roof: true })));
    add(wallLow, box(7, 8, 5, 6, { y0: 2.5, h: L.theme.wallH, mat: 'wall' })); // the wall over the door
    frames.push(box(7.9, 8.08, 5, 5.08, { h: 2.5 }), box(7.9, 8.08, 5.92, 6, { h: 2.5 }), box(7.9, 8.08, 5, 6, { y0: 2.42, h: 2.58 })); signs.push([X(8.1), Z(5.5), mc ? -Math.PI / 2 : Math.PI / 2]);
    const cr = box(1, 2, 8, 9, {}), ci = Math.floor(cr.minz + H / 2 + .5) * W + Math.floor(cr.minx + W / 2 + .5); L.walk[ci] = 0; crates.push({ x: cr.minx + .5, z: cr.minz + .5, w: .96, h: 1, d: .96, rot: 0, y: HOUSE.floor }); solids.push({ minx: cr.minx + .02, maxx: cr.maxx - .02, minz: cr.minz + .02, maxz: cr.maxz - .02, h: HOUSE.floor + 1, mat: 'wood' });
    lamps.push([X(3.5), Z(2.5)], [X(3.5), Z(7.5)], [X(4.5), Z(5)]);
    // plaster on the inside of the facade walls
    for (let r = 1; r < 9; r++) for (let c = 1; c < 7; c++) { const rr = mr ? H - 1 - r : r, cc = mc ? W - 1 - c : c; if (map[rr][cc] === '#' || map[rr][cc] === 'w') continue;
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const ch = map[rr + dr][cc + dc], door = ch === '.' && !L.hf[(rr + dr) * W + cc + dc]; if (ch !== '#' && ch !== 'w' && !door) continue;
        for (const [a, b] of ch === 'w' ? [[0, HOUSE.sill], [HOUSE.top, HOUSE.roof]] : door ? [[2.5, HOUSE.roof]] : [[0, HOUSE.roof]]) { const g = new THREE.PlaneGeometry(1, b - a), uv = g.attributes.uv, t = dc ? rr : cc; for (let i = 0; i < uv.count; i++) uv.setXY(i, (t + uv.getX(i)) / 2.5, (a + uv.getY(i) * (b - a)) / 2.5);
          g.rotateY(Math.atan2(-dc, -dr)); g.translate(cc - W / 2 + .5 + dc * .488, (a + b) / 2, rr - H / 2 + .5 + dr * .488); lining.push(g); } } }
  }
  mergeBoxes(wallLow, facadeMat(0), 3); mergeBoxes(steps, surfMat('concrete_wall_006', 0xb8b4ac, null), 2); mergeBoxes(floors, surfMat('smooth_concrete_floor', 0xd8bc98, null), 2.5);
  mergeBoxes(roofs, new THREE.MeshStandardMaterial({ color: 0xb9b6b0, roughness: .95, emissive: 0x24221e }), 2); kit.done(detMat('paint', 0x2c3138, { roughness: .45, metalness: .5 })); mergeBoxes(frames, detMat('paint', 0xe8e6e0, { roughness: .45 }), 1);
  const lm = new THREE.Mesh(THREE.BufferGeometryUtils.mergeBufferGeometries(lining), surfMat('plastered_wall', 0xd8cdb8, null, { emissive: 0x1c1813 })); lm.receiveShadow = true; lm.userData.ownGeo = true; levelGroup.add(lm); lining.forEach((g) => g.dispose());
  const lg = new THREE.InstancedMesh(new THREE.BoxGeometry(1.1, .06, .22), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff0d8).multiplyScalar(1.6), toneMapped: false }), lamps.length); lamps.forEach((p, i) => { tmpM.makeTranslation(p[0], HOUSE.roof - .03, p[1]); lg.setMatrixAt(i, tmpM); }); levelGroup.add(lg);
  const sg = new THREE.InstancedMesh(new THREE.BoxGeometry(.7, .1, .1), new THREE.MeshBasicMaterial({ color: new THREE.Color(0x40d0ff).multiplyScalar(1.5), toneMapped: false }), signs.length); signs.forEach((p, i) => { tmpM.compose(tmpV.set(p[0], 2.75, p[1]), tmpQ.setFromAxisAngle(tmpV2.set(0, 1, 0), p[2]), new V3(1, 1, 1)); sg.setMatrixAt(i, tmpM); }); levelGroup.add(sg); // a lit strip over the door: this house can be entered
}
function buildLevel(idx) {
  clearLevel();
  const def = typeof idx === 'object' ? idx : LEVELS[idx];
  if (typeof idx === 'object') idx = -1;
  const map = def.map, H = map.length, W = map[0].length, th = def.wallH ? Object.assign({}, THEMES[def.theme], { wallH: def.wallH }) : THEMES[def.theme];
  map.forEach((row, i) => { if (row.length !== W) console.warn('map row width', idx, i, row.length); });
  setL({ idx, def, theme: th, W, H, wins: [], panes: [], walk: new Uint8Array(W * H), gScore: new Float32Array(W * H), came: new Int32Array(W * H), closed: new Uint8Array(W * H),
    money: 1500, bots: [], bombs: [], pickups: [], nades: [], smokes: [], booms: [], spawns: [], hostage: null, extract: null, zone: null, time: 0, timer: def.timer || 0, kills: 0, shots: 0, hits: 0, heads: 0, holdT: 0, waveT: 3, done: false, failed: false, boss: null, defuseP: 0, totalBots: 0 });
  P.flameHitT = P.flameNetT = P.burnTickT = P.burnT = P.throwT = 0; P.lastShotT = -9; if (typeof N !== 'undefined' && N.players) for (const rp of N.players.values()) rp.burnT = rp.burnTick = 0; // level time starts again at 0: timers from the last map would lock the flamer and grenades
  const wx = (c) => c - W / 2 + .5, wz = (r) => r - H / 2 + .5;
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) L.walk[r * W + c] = SOLID[map[r][c]] ? 0 : 1;
  const MM = def.mesh && window.MESH_MAPS && MESH_MAPS[def.mesh];
  if (MM) { L.hf = new Float32Array(W * H); MM.h.forEach((row, r) => row.split(',').forEach((v, c) => { if (v) L.hf[r * W + c] = parseInt(v, 36) / 20; })); }
  if (def.mezz) { // galleries: five stair cells up from a landing, then the second floor; the mirrored half climbs the other way
    L.hf = new Float32Array(W * H); L.stair = new Int8Array(W * H);
    const pd = def.pad || 0; for (let r = pd + 1; r < H - pd - 1; r++) { if (r > pd + 3 && r < H - pd - 4) continue; for (let c = 10; c < W - 10; c++) { const i = r * W + c, k = Math.min(c, W - 1 - c); if (k < 15) { L.hf[i] = HOUSE.rise * 2 * (k - 9); L.stair[i] = c < W / 2 ? 1 : -1; } else L.hf[i] = HOUSE.floor; } }
    for (const r of [pd + 5, H - pd - 6]) for (let c = 10; c < W - 10; c++) { const k = Math.min(c, W - 1 - c), i = r * W + c; if (k < 15) { L.hf[i] = HOUSE.rise * 2 * (k - 9); L.stair[i] = c < W / 2 ? 1 : -1; } else if (k === 15) L.hf[i] = L.hf[(r === pd + 5 ? r - 1 : r + 1) * W + c] = HOUSE.floor; } // open stairs in the hall, a landing and a doorway into the gallery
  }
  if (def.yard) yardHeights(W, H);
  if (def.theme === 'desert') desertHeights(W, H);
  if (def.houses) { // corner houses: the door opens on a staircase, the second floor is a raised part of the height field, so bots, bodies and grenades use it like any other floor
    L.hf = new Float32Array(W * H); L.stair = new Int8Array(W * H);
    for (const [mc, mr] of HOUSE.corners) for (let r = 1; r < 9; r++) for (let c = 1; c < 7; c++) { const i = (mr ? H - 1 - r : r) * W + (mc ? W - 1 - c : c); if (SOLID[map[(i / W) | 0][i % W]]) continue;
      if (map[(i / W) | 0][i % W] === '^') { L.hf[i] = HOUSE.rise * 2 * (7 - c); L.stair[i] = mc ? 1 : -1; } else L.hf[i] = HOUSE.floor; }
  }

  // scene look
  scene.background = new THREE.Color(th.bg);
  if (th.ceil) { const fc = new THREE.Color(th.wallTint).multiplyScalar(.35).lerp(new THREE.Color(th.bg), .45); scene.fog = new THREE.Fog(fc, 34, 110); } // indoors: haze far back in the room's tone, not a navy wall at 18 m
  else scene.fog = new THREE.Fog(th.fog[0], th.fog[1], th.fog[2]);
  const hemi = new THREE.HemisphereLight(th.hemi[0], th.hemi[1], th.hemi[2] * (th.ceil ? 1.02 : 1) + (th.ceil ? th.sun[1] * .35 : 0)); levelGroup.add(hemi);
  const sun = new THREE.DirectionalLight(th.sun[0], th.sun[1] * (th.ceil ? .6 : 1)); if (th.ceil) sun.position.set(W * .03, 30, H * .02); else sun.position.set(W * .3, 30, H * .2); sun.target.position.set(0, 0, 0); // under a roof the key light comes from the ceiling: soft contact shadows, no slanted sunbeams
  sun.shadow.normalBias = .02; sun.shadow.radius = 4;
  sun.castShadow = true; sun.shadow.mapSize.set(IS_TOUCH ? 1024 : 2048, IS_TOUCH ? 1024 : 2048);
  const sc = sun.shadow.camera, ext = Math.max(W, H) * .6; sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext; sc.near = 1; sc.far = 80; sun.shadow.bias = -.0008;
  levelGroup.add(sun); levelGroup.add(sun.target);
  if (!th.ceil) { hemi.intensity *= .62; sun.intensity *= 1.4; sun.position.set(W * .42, 26, H * .26); } // open air: one strong sun and a weaker sky, so shadows read
  { const f = th.floor, wetT = { asphalt_02: .85, tarred_gravel: .8, garage_floor: .7, concrete_floor_worn_001: .45 }; AIR.gloss = { marble_01: .6, painted_concrete_02: .5, rubber_tiles: .4, garage_floor: .22, concrete_floor_worn_001: .2, interior_tiles: .5, smooth_concrete_floor: .25 }[f] || 0; AIR.wet = def.theme === 'yard' ? .75 : wetT[f] || 0;
    AIR.sun = th.ceil ? null : sun; AIR.mode = th.ceil ? 1 : 2; AIR.tint.set(th.ceil ? 0xfff1dc : th.sun[0]).convertSRGBToLinear(); AIR.dens = th.ceil ? .014 : .0065; if (!th.ceil) noRoom(); }
  if (th.sky) buildSky(th.skyCols || ['#0e1230', '#3a2f6a', '#c46a6a', '#ffb27a'], sun.position, th.sun[0], scene.fog, levelGroup, th.clouds); else noSky();

  // floor
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, H), surfMat(th.floor, th.floorTint, [W / (TEX_M[th.floor] || 3), H / (TEX_M[th.floor] || 3)], { metalness: th.floor === 'metal_plate' ? .45 : 0, envMapIntensity: th.floor === 'marble_01' || th.floor === 'rubber_tiles' || th.floor === 'painted_concrete_02' ? .6 : .3 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; floor.userData.ownGeo = true; if (!MM) levelGroup.add(floor);
  if (def.pit) { // no floor over the basement and its stairs
    const gs = rects(pitMask(map), 'f').map((q) => { const g = new THREE.PlaneGeometry(q.w, q.h); g.translate(q.c + q.w / 2 - W / 2, H / 2 - q.r - q.h / 2, 0); const ps = g.attributes.position, uv = g.attributes.uv; for (let i = 0; i < ps.count; i++) uv.setXY(i, ps.getX(i) / W + .5, ps.getY(i) / H + .5); return g; });
    floor.geometry.dispose(); floor.geometry = THREE.BufferGeometryUtils.mergeBufferGeometries(gs); }
  if (MM) meshMapBuild(def, MM, W, H);
  if (MM) { // raised floor (street above the square, kerbs, ramps): one box per run of equal height, so feet, bullets and bodies stand on it
    const lv = [...new Set(Array.from(L.hf).filter((v) => v > .02))];
    lv.forEach((v) => { const m2 = map.map((row, r) => { let t = ''; for (let c = 0; c < W; c++) t += L.walk[r * W + c] && L.hf[r * W + c] === v ? 'h' : ' '; return t; });
      rects(m2, 'h').forEach((q) => { const b = { minx: q.c - W / 2, maxx: q.c + q.w - W / 2, minz: q.r - H / 2, maxz: q.r + q.h - H / 2, h: v, mat: 'concrete', hide: true }; solids.push(b); }); });
  }
  if (th.ceil) {
    const ct = CEIL_TEX.clone(); ct.needsUpdate = true; ct.repeat.set(W / 1.2, H / 1.2);
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(W, H), th.ceilPlain ? surfMat(def.theme === 'warehouse' ? 'corrugated_iron' : 'smooth_concrete_floor', def.theme === 'warehouse' ? 0x8c9096 : 0x8a8a86, [W / 3, H / 3], { envMapIntensity: .15, emissive: 0x262624 }) /* the slab is lit by bounce from the floor, which the hemisphere ground colour alone leaves black */ : new THREE.MeshStandardMaterial({ map: ct, color: def.theme === 'office' || def.theme === 'lobby' ? 0xffffff : 0x5a6070, roughness: .9, envMapIntensity: .2 }));
    ceil.rotation.x = Math.PI / 2; ceil.position.y = th.wallH; ceil.receiveShadow = true; levelGroup.add(ceil);
    if (th.ceilPlain || def.theme === 'dc') { // structure under the roof: beams every 6 m, a duct run along the long side
      const bm = def.theme === 'parking' ? surfMat('smooth_concrete_floor', 0x9a9a98, [W / 3, 1]) : new THREE.MeshStandardMaterial({ map: TEX.metal_plate, color: def.theme === 'dc' ? 0x30343c : 0x5a5f66, roughness: .55, metalness: .6 }), geos = [];
      const bh = def.theme === 'parking' ? .45 : .35; for (let z = -H / 2 + 3; z < H / 2 - 1; z += 6) { const g = new THREE.BoxGeometry(W, bh, .3); g.translate(0, th.wallH - bh / 2, z); geos.push(g); }
      if (def.theme !== 'parking') for (const x of [-W / 4, W / 4]) { const g = new THREE.CylinderGeometry(.28, .28, H, 16); g.rotateX(Math.PI / 2); g.translate(x, th.wallH - bh - .4, 0); geos.push(g); }
      if (geos.length) { const m = new THREE.Mesh(THREE.BufferGeometryUtils.mergeBufferGeometries(geos.map((g) => g.toNonIndexed ? g.toNonIndexed() : g)), bm); m.castShadow = true; m.userData.ownGeo = true; levelGroup.add(m); } }
    const panels = []; for (let r = 2; r < H - 1; r += 4) for (let c = 2; c < W - 1; c += 5) if (L.walk[r * W + c]) panels.push([wx(c), wz(r)]);
    const dead = { dc: .34, parking: .34, warehouse: .24, server: .26, office: .18 }[def.theme] || .06, LR = seededRnd(W * 31 + H * 7), lit = panels.filter(() => LR() >= dead); // some tubes are dead: light pools with dim stretches between them
    bakeRoom(W, H, lit, th.wallH, (c, r) => map[r] && map[r][c] !== '#' && map[r][c] !== undefined);
    const fd = dimsBy('lamp_fluo', 'x', 1.3);
    instances('lamp_fluo', panels.map((p) => ({ x: p[0], z: p[1], y: th.wallH - fd.h, w: fd.w, h: fd.h, d: fd.d, rot: 0 })));
    const glow = new THREE.InstancedMesh(new THREE.PlaneGeometry(fd.w * .92, fd.d * .55), new THREE.MeshBasicMaterial({ color: new THREE.Color(def.theme === 'dc' ? 0xcfeaff : 0xfff4e6).multiplyScalar(3.2), toneMapped: false }), lit.length);
    lit.forEach((p, i) => { tmpM.compose(tmpV.set(p[0], th.wallH - fd.h + .012, p[1]), tmpQ.setFromAxisAngle(tmpV2.set(1, 0, 0), Math.PI / 2), new V3(1, 1, 1)); glow.setMatrixAt(i, tmpM); }); levelGroup.add(glow);
    if (!MM) { const k = 8, lc = document.createElement('canvas'); lc.width = W * k; lc.height = H * k; const x = lc.getContext('2d'); x.fillStyle = '#6a6a6a'; x.fillRect(0, 0, lc.width, lc.height);
      const R = Math.min(th.wallH * 1.25, 4.6) * k; lit.forEach((p) => { const cx = (p[0] + W / 2) * k, cy = (p[1] + H / 2) * k, gr = x.createRadialGradient(cx, cy, 0, cx, cy, R); gr.addColorStop(0, 'rgba(255,250,240,.62)'); gr.addColorStop(.55, 'rgba(255,250,240,.2)'); gr.addColorStop(1, 'rgba(255,250,240,0)'); x.fillStyle = gr; x.fillRect(cx - R, cy - R, R * 2, R * 2); });
      // walls take light away from the floor next to them (contact darkening)
      x.fillStyle = 'rgba(0,0,0,.22)'; for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) if (!L.walk[r * W + c]) { x.fillRect(c * k - 3, r * k - 3, k + 6, k + 6); }
      const lt = new THREE.CanvasTexture(lc); lt.flipY = false; lt.encoding = THREE.LinearEncoding; floor.geometry.setAttribute('uv2', floor.geometry.attributes.uv.clone());
      const fuv = floor.geometry.attributes.uv2; for (let i = 0; i < fuv.count; i++) fuv.setY(i, 1 - fuv.getY(i));
      floor.material.lightMap = lt; floor.material.lightMapIntensity = 1.35; floor.material.needsUpdate = true; }
  }

  // merged box geometry per material
  const addSolid = (c, r, w, h, height, inset) => { const b = { minx: c - W / 2 + inset, maxx: c + w - W / 2 - inset, minz: r - H / 2 + inset, maxz: r + h - H / 2 - inset, h: height }; solids.push(b); return b; };
  const mergeBoxes = (list, mat, scale) => {
    if (!list.length) return; const geos = list.map((b) => { const y0 = b.y0 || 0, g = boxGeo(b.maxx - b.minx, b.h - y0, b.maxz - b.minz, scale); g.translate((b.minx + b.maxx) / 2, (y0 + b.h) / 2, (b.minz + b.maxz) / 2);
      const ps = g.attributes.position, ns = g.attributes.normal, uv = g.attributes.uv; for (let i = 0; i < ps.count; i++) { const x = ps.getX(i), y = ps.getY(i), z = ps.getZ(i), nx = Math.abs(ns.getX(i)), nz = Math.abs(ns.getZ(i)); if (nx > .5) uv.setXY(i, z / scale, y / scale); else if (nz > .5) uv.setXY(i, x / scale, y / scale); else uv.setXY(i, x / scale, z / scale); } // world UVs: no seams where boxes meet
      return g; });
    const m = new THREE.Mesh(THREE.BufferGeometryUtils.mergeBufferGeometries(geos), mat); m.castShadow = true; m.receiveShadow = true; m.userData.ownGeo = true; levelGroup.add(m); geos.forEach((g) => g.dispose());
  };
  if (def.theme === 'city') { for (const st of [0, 1, 2]) mergeBoxes(rects(map.map((row, r) => [...row].map((ch, c) => (ch === '#' && cityStyle(c, r, W, H) === st ? '#' : ' ')).join('')), '#').map((q) => { const b = addSolid(q.c, q.r, q.w, q.h, th.wallH, 0); b.mat = 'wall'; return b; }), facadeMat(st), [3, 2.5, 3][st]); cityDressing(map, W, H, th.wallH); }
  else if (def.theme === 'desert') desertBuild(map, W, H, mergeBoxes, addSolid, th);
  else if (def.yard) yardBuild(map, W, H, mergeBoxes, addSolid, th);
  else (MM ? () => {} : mergeBoxes)(rects(map, '#').map((q) => { const b = addSolid(q.c, q.r, q.w, q.h, th.wallH, 0); b.mat = 'wall'; if (MM) b.hide = true; return b; }), surfMat(th.wall, th.wallTint, null, { metalness: /corrugated/.test(th.wall) ? .35 : 0 }), TEX_M[th.wall] || 2.5);
  { const rf = new THREE.MeshStandardMaterial({ map: RACK_TEX, emissiveMap: RACK_EMI, emissive: 0xffffff, emissiveIntensity: 1.4, roughness: .55, metalness: .45, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }), rs = new THREE.MeshStandardMaterial({ map: TEX.metal_plate, color: 0x2a2f3a, roughness: .5, metalness: .6 });
    const list = rects(map, 'r').map((q) => addSolid(q.c, q.r, q.w, q.h, 2.2, .06));
    mergeBoxes(list, rs, 1);
    // server fronts on both long faces of every rack row
    const fronts = []; list.forEach((b) => { const w = b.maxx - b.minx, d = b.maxz - b.minz, along = Math.max(w, d), cx = (b.minx + b.maxx) / 2, cz = (b.minz + b.maxz) / 2;
      [1, -1].forEach((sg) => { const g = new THREE.PlaneGeometry(along, b.h - .1); const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * along, uv.getY(i) * (b.h - .1));
        if (d > w) { g.rotateY(sg * Math.PI / 2); g.translate(sg > 0 ? b.maxx + .004 : b.minx - .004, (b.h - .1) / 2 + .05, cz); } else { if (sg < 0) g.rotateY(Math.PI); g.translate(cx, (b.h - .1) / 2 + .05, sg > 0 ? b.maxz + .004 : b.minz - .004); }
        fronts.push(g); }); });
    if (fronts.length) { const fm = new THREE.Mesh(THREE.BufferGeometryUtils.mergeBufferGeometries(fronts), rf); fm.receiveShadow = true; fm.userData.ownGeo = true; levelGroup.add(fm); fronts.forEach((g) => g.dispose()); } }
  const metalT = TEX.metal_plate;
  { const gl = rects(map, 'g').map((q) => { const b = addSolid(q.c, q.r, q.w, q.h, th.wallH, .42); b.glass = true; return b; });
    if (gl.length) { const gm = new THREE.MeshStandardMaterial({ color: 0xbfe2ff, transparent: true, opacity: .16, roughness: .05, metalness: .2, depthWrite: false });
      gl.forEach((b) => { const m = new THREE.Mesh(new THREE.BoxGeometry(b.maxx - b.minx, b.h, b.maxz - b.minz), gm); m.position.set((b.minx + b.maxx) / 2, b.h / 2, (b.minz + b.maxz) / 2); m.userData.ownGeo = true; m.renderOrder = 1; levelGroup.add(m); b.mesh = m; L.panes.push(b); });
      const fr = []; gl.forEach((b) => { [0, 1.05, th.wallH - .06].forEach((y) => fr.push({ minx: b.minx - .02, maxx: b.maxx + .02, minz: b.minz - .02, maxz: b.maxz + .02, h: .06, y })); });
      const geos = fr.map((b) => { const g = new THREE.BoxGeometry(b.maxx - b.minx, b.h, b.maxz - b.minz); g.translate((b.minx + b.maxx) / 2, b.y + b.h / 2, (b.minz + b.maxz) / 2); return g; });
      const m = new THREE.Mesh(THREE.BufferGeometryUtils.mergeBufferGeometries(geos), new THREE.MeshStandardMaterial({ color: 0x3a3f48, roughness: .35, metalness: .8 })); m.userData.ownGeo = true; levelGroup.add(m); geos.forEach((g) => g.dispose()); } }
  if (th.ceil) decorInterior(def.mezz ? map.map((row, r) => [...row].map((ch, c) => (L.hf[r * W + c] ? 'q' : ch)).join('')) : map, W, H, wx, wz, th, def); // no skirting or door frames inside the raised floor
  mergeBoxes(rects(map, 'l').map((q) => { const b = addSolid(q.c, q.r, q.w, q.h, 1.1, .1); b.mat = 'thin'; return b; }), (def.theme === 'desert' ? surfMat(th.wall, th.wallTint, null) : ['parking', 'warehouse', 'roof'].includes(def.theme) ? surfMat('concrete_wall_006', 0xc8c6c0, null) : new THREE.MeshStandardMaterial({ map: metalT, color: 0x9aa6c0, roughness: .55, metalness: .25 })), 1.5); // low cover: concrete barriers outside and in garages, painted steel counters inside
  { const vr = rects(map, 'v'), vb = vr.map((q) => addSolid(q.c, q.r, q.w, q.h, 1.6, .05));
    if (def.theme === 'roof') roofDressing(vb, map, W, H, wx, wz, th); // rooftop air handlers, railing and deck lights
    else mergeBoxes(vb, new THREE.MeshStandardMaterial({ map: metalT, color: 0xc0c6d4, roughness: .5, metalness: .6 }), 1); }
  industrialProps(map, addSolid, th);
  // models
  const crates = [], crates2 = [], barrels = [], desks = [];
  L.tramp = def.tramp ? buildTramp(W, H) : null; L.lifts = def.lifts ? buildLifts(mergeBoxes) : null;
  if (def.houses) buildHouses(map, W, H, mergeBoxes, crates); if (def.mezz) buildMezz(map, W, H, mergeBoxes, crates, th, def.pad || 0);
  rects(map, 'd').forEach((q) => { const b = addSolid(q.c, q.r, q.w, q.h, .78, .05); b.mat = 'wood'; const rot = q.h > q.w ? Math.PI / 2 : 0; const lw = Math.max(q.w, q.h), ld = Math.min(q.w, q.h); const n = Math.max(1, Math.round(lw / 1.6)); for (let k = 0; k < n; k++) { const t = (k + .5) / n - .5; desks.push({ x: (b.minx + b.maxx) / 2 + (rot ? 0 : t * lw), z: (b.minz + b.maxz) / 2 + (rot ? t * lw : 0), w: lw / n - .08, h: .78, d: ld - .1, rot }); } });
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const ch = map[r][c], x = wx(c), z = wz(r);
    if (ch === 'c') { addSolid(c, r, 1, 1, 1, .02).mat = 'wood'; (((r * 7 + c) & 1) ? crates2 : crates).push({ x, z, w: .96, h: 1, d: .96, rot: (r * 7 + c) % 4 * Math.PI / 2 }); }
    else if (ch === 'C') { addSolid(c, r, 1, 1, 2, .02).mat = 'wood'; crates.push({ x, z, w: .96, h: 1, d: .96, rot: 0 }); crates2.push({ x, z, w: .9, h: .95, d: .9, rot: Math.PI / 2, y: 1 }); }
    else if (ch === 'b') { addSolid(c, r, 1, 1, 1.05, .15).mat = 'thin'; barrels.push({ x, z, w: .7, h: 1.05, d: .7, rot: c }); }
    else if (ch === 'P') { P.pos.set(x, 0, z); }
    else if (ch === 'T' || ch === 'U') { L.tsp = L.tsp || { q: [], n: [] }; L.tsp[ch === 'T' ? 'q' : 'n'].push({ x, z }); }
    else if (ch === 'e' || ch === 'k') { L.botSpawns = L.botSpawns || []; L.botSpawns.push({ x, z, boss: ch === 'k' }); }
    else if (ch === 'B') L.bombs.push({ x, z, label: L.bombs.length ? 'B' : 'A', done: false });
    else if (ch === 'H') L.hostageAt = { x, z };
    else if (ch === 'X') { L.xs = L.xs || []; L.xs.push({ x, z }); }
    else if (ch === 'Z') L.zone = { x, z, r: 3.6 };
    else if (ch === 'S') L.spawns.push({ x, z });
    else if (ch === 'a' || ch === 'm') L.pickups.push({ x, z, type: ch === 'a' ? 'ammo' : 'med' });
  }
  instances('crate', crates); instances('crate2', crates2); instances('barrel', barrels); instances('desk', desks);
  if (LOGO_TEX && !MM) { const off = def.theme === 'office' || def.theme === 'lobby'; placeLogos(map, W, H, wx, wz, th.wallH, off, !off && def.theme !== 'server' && def.theme !== 'dc', !!th.windows); } // Mgroup branding and team portraits on every map; furniture only indoors
  // workstations on desks (office look): monitor on a stand with a live screen, keyboard, PC tower, a few plants
  if (def.theme === 'office' && desks.length) workstations(desks);
  // rooftop: skyline + antenna
  if (th.sky && def.theme !== 'desert') {
    const geos = []; for (let i = 0; i < 46; i++) { const a = i / 46 * Math.PI * 2 + rnd(-.05, .05), d = rnd(48, 80), w = rnd(6, 14), h = rnd(10, 45); const g = boxGeo(w, h, w, th.dayCity ? 26 : 24); g.translate(Math.cos(a) * d, h / 2 - 22, Math.sin(a) * d); geos.push(g); }
    const city = new THREE.Mesh(THREE.BufferGeometryUtils.mergeBufferGeometries(geos), (th.dayCity ? new THREE.MeshLambertMaterial({ color: th.dayCity, map: DAY_WIN, emissive: th.dayCity, emissiveIntensity: .12 }) : new THREE.MeshBasicMaterial({ map: WIN_TEX, color: 0xffffff }))); city.userData.ownGeo = true; // daytime maps: hazy towers, no lit windows
    levelGroup.add(city);
  }
  if (def.pit) buildPit(map, W, H, mergeBoxes, th);
  // pickups
  if (save.loot !== false && !rndOn()) scatterLoot(map, W, H, (idx + 1) * 7919 + (def.mode === 'mp' ? [...(N.room || '')].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) : 0));
  { const R = seededRnd((idx + 3) * 104729 + (def.mode === 'mp' ? [...(N.room || '')].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 11) : 0)), cells = [];
    for (let r = 1; r < H - 1; r++) for (let c = 1; c < W - 1; c++) if (map[r][c] === '.' && (map[r - 1][c] === '#' || map[r + 1][c] === '#' || map[r][c - 1] === '#' || map[r][c + 1] === '#')) cells.push([c - W / 2 + .5, r - H / 2 + .5]);
    const got = []; for (let k = 0; k < 300 && got.length < 3 && cells.length; k++) { const [x, z] = cells[(R() * cells.length) | 0]; if (got.some((p) => Math.hypot(p.x - x, p.z - z) < 8) || L.pickups.some((p) => Math.hypot(p.x - x, p.z - z) < 2)) continue; got.push({ x, z, type: 'ext' }); }
    L.pickups.push(...got); }
  L.pickups.forEach((p) => {
    if (p.type === 'ext') { const g = extMesh(); g.position.set(p.x, hAt(p.x, p.z), p.z); levelGroup.add(g); p.mesh = g; p.still = true; return; }
    if (p.type === 'gun') { const g = lootMesh(p.gun); g.position.set(p.x, .5 + hAt(p.x, p.z), p.z); levelGroup.add(g); p.mesh = g; return; }
    const m = pickupMesh(p.type) || new THREE.Mesh(new THREE.BoxGeometry(.45, .3, .3), new THREE.MeshStandardMaterial({ map: p.type === 'ammo' ? AMMO_TEX : MED_TEX, emissive: p.type === 'ammo' ? 0x332200 : 0x330808, roughness: .6 }));
    m.position.set(p.x, .5 + hAt(p.x, p.z), p.z); levelGroup.add(m); p.mesh = m;
  });
  // objective visuals
  L.bombs.forEach((b) => {
    const g = new THREE.Group(); g.position.set(b.x, 0, b.z);
    const bm = bombModel(.62); if (bm) { bm.rotation.y = Math.PI / 2; g.add(bm); }
    const body = new THREE.Mesh(new THREE.BoxGeometry(.6, .32, .42), new THREE.MeshStandardMaterial({ color: 0x2a2d36, roughness: .5, metalness: .5 })); body.position.y = .16; if (!bm) g.add(body);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(.34, .14), new THREE.MeshBasicMaterial({ color: 0xff2a3d })); scr.rotation.x = -Math.PI / 2; scr.position.set(0, .325, -.04); if (!bm) g.add(scr);
    const led = new THREE.Mesh(new THREE.SphereGeometry(bm ? .022 : .04, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2a3d })); if (bm) led.position.set(0, bm.userData.top + .015, 0); else led.position.set(.2, .35, .13); g.add(led);
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.5, 1.62, 40), new THREE.MeshBasicMaterial({ color: 0xffc24b, transparent: true, opacity: .55, side: THREE.DoubleSide })); ring.rotation.x = -Math.PI / 2; ring.position.y = .02; g.add(ring);
    levelGroup.add(g); b.g = g; b.led = led; b.scr = scr; b.ring = ring;
  });
  if (L.xs) {
    const x = L.xs.reduce((s, p) => s + p.x, 0) / L.xs.length, z = L.xs.reduce((s, p) => s + p.z, 0) / L.xs.length; L.extract = { x, z, r: 2.4 };
    const ring = new THREE.Mesh(new THREE.RingGeometry(2.25, 2.4, 48), new THREE.MeshBasicMaterial({ color: 0x40d0ff, transparent: true, opacity: .7, side: THREE.DoubleSide })); ring.rotation.x = -Math.PI / 2; ring.position.set(x, .02, z); levelGroup.add(ring);
    const col = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 2.2, 40, 1, true), new THREE.MeshBasicMaterial({ color: 0x40d0ff, transparent: true, opacity: .08, side: THREE.DoubleSide, depthWrite: false })); col.position.set(x, 1.1, z); levelGroup.add(col);
  }
  if (L.zone) {
    const z = L.zone, ring = new THREE.Mesh(new THREE.RingGeometry(z.r - .15, z.r, 56), new THREE.MeshBasicMaterial({ color: 0x40d0ff, transparent: true, opacity: .8, side: THREE.DoubleSide })); ring.rotation.x = -Math.PI / 2; ring.position.set(z.x, .03, z.z); levelGroup.add(ring); z.ring = ring;
    const disc = new THREE.Mesh(new THREE.CircleGeometry(z.r, 56), new THREE.MeshBasicMaterial({ color: 0x40d0ff, transparent: true, opacity: .12, depthWrite: false })); disc.rotation.x = -Math.PI / 2; disc.position.set(z.x, .025, z.z); levelGroup.add(disc); z.disc = disc;
    const ant = new THREE.Group(); const mm = new THREE.MeshStandardMaterial({ color: 0xb8c2d8, metalness: .7, roughness: .4 });
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(.05, .09, 5, 8), mm); mast.position.y = 2.5; ant.add(mast);
    const dish = new THREE.Mesh(new THREE.SphereGeometry(.6, 16, 8, 0, Math.PI * 2, 0, Math.PI / 3), mm); dish.position.y = 3.6; dish.rotation.x = -Math.PI / 2.4; ant.add(dish);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(.12, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff4d5e })); tip.position.y = 5.05; ant.add(tip); z.tip = tip;
    ant.position.set(z.x + .2, 0, z.z + .2); levelGroup.add(ant);
    solids.push({ minx: z.x + .05, maxx: z.x + .35, minz: z.z + .05, maxz: z.z + .35, h: 5 });
  }
  // bots
  const d = def.diff;
  { // bots do not stand on the same marks every run: each mark is a zone, the bot takes a random free cell of it (out of the player's first view), now and then a random far corner of the map
    const R = Math.random, used = [], p0 = { x: P.pos.x, z: P.pos.z }, free = (x, z) => walkAt(x, z) && walkAt(x + .45, z) && walkAt(x - .45, z) && walkAt(x, z + .45) && walkAt(x, z - .45);
    const hidden = (x, z) => !hasLOS(tmpV.set(p0.x, 1.6, p0.z), tmpV2.set(x, 1.4, z));
    const pick = (s) => { if (s.boss) return s; const far = R() < .3;
      for (let k = 0; k < 90; k++) { const x = far ? (((R() * W) | 0) - W / 2 + .5) : s.x + Math.round((R() * 2 - 1) * 6), z = far ? (((R() * H) | 0) - H / 2 + .5) : s.z + Math.round((R() * 2 - 1) * 6);
        if (!free(x, z) || Math.hypot(x - p0.x, z - p0.z) < 13 || used.some((u) => Math.hypot(u.x - x, u.z - z) < 4) || (k < 60 && !hidden(x, z))) continue; return { x, z }; }
      return s; };
    (L.botSpawns || []).forEach((s) => { const q = pick(s); used.push(q); spawnBot(q.x, q.z, s.boss); });
  }
  if (L.hostageAt) {
    const r = makeUnit('hostage'); r.o.position.set(L.hostageAt.x, 0, L.hostageAt.z); levelGroup.add(r.o); playAnim(r, 'Idle', 0);
    L.hostage = { r, following: false, path: null, pathT: 0, rescued: false, pos: r.o.position };
  }
  // player
  P.hp = 100; P.alive = true; P.crouch = false; P.nextFire = 0; P.triggerUsed = false; P.shake = 0; input.fire = false; input.use = false; L.defusing = false; AP.path = null; AP.goalKey = ''; P.eye = 1.62; P.vy = 0; P.onGround = true; P.hv = { x: 0, z: 0 }; P.land = 0; P.pitch = 0; P.bloom = 0; P.kick = 0; P.reloading = 0; P.switching = 0;
  resetLoadout();
  // face toward map center
  P.yaw = Math.atan2(-(0 - P.pos.x), -(0 - P.pos.z));
  setWeapon(0, true);
  renderer.shadowMap.needsUpdate = true;
  L.totalBots = L.bots.length;
  SURF_U.sfRain.value = th.ceil ? .15 : 1; floorAO(W, H); texTrim(); hiNext();
}
function spawnBot(x, z, boss) {
  const d = L.def.diff, r = makeUnit(boss ? 'boss' : (L.bots.length % 3 === 2 ? 'enemy' : 'merc'));
  r.o.position.set(x, hAt(x, z), z); r.o.rotation.y = Math.random() * Math.PI * 2; levelGroup.add(r.o); // bots placed on a catwalk or a roof stand on it
  const bot = { r, pos: r.o.position, boss: !!boss, hp: boss ? 900 : 100, maxHp: boss ? 900 : 100, /* same health as the player */ state: 'patrol', home: new V3(x, 0, z), path: null, pathI: 0, pathT: 0, goal: null,
    yaw: r.o.rotation.y, seeT: 0, lastSeen: new V3(), lastSeenT: -99, react: 0, fireCd: rnd(.5, 1.5), burst: 0, burstT: 0, coverT: 0, coverUntil: 0, strafe: 0, strafeT: 0, dead: false, deadT: 0, losT: Math.random() * .15, sees: false, spotted: -99, waitT: rnd(0, 2), id: L.bots.length + 1, s: r.scale, human: !!r.human };
  bot.name = boss ? 'Kernel Panic' : NC_NAMES[L.bots.length % NC_NAMES.length]; bot.k = 0; playAnim(r, 'Idle', 0); L.bots.push(bot); if (boss) L.boss = bot;
  return bot;
}
export { HOUSE, LIFT, PIT, buildLevel, inShaft, liftGo, liftStep, liftUse, liftY, netY, pitBase, spawnBot, steelRail, trampStep };
