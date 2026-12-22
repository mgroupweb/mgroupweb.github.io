import './viewmodel.js'; // keeps evaluation order
import { $, save } from '../core/config.js';
import { MP_MAPS } from '../data/levels.js';
import { seededRnd } from '../core/math.js';
import { L, N, P, mpOn } from '../core/state.js';
import { gunModel, gunVM, sfwLoad } from './viewmodel.js';
import { setWeapon } from './fire.js';
import { feed, updateAmmoHud } from '../ui/hud.js';
import { SITE } from '../net/client.js';


const WEAPONS = [
  { id: 'rifle', name: 'M4A1', vm: null, mag: 30, reserveStart: 90, reserveMax: 180, rate: .075, dmg: 30, head: 4, fo: [30, .75], auto: true, spread: .006, moveSpread: .03, bloom: .004, recoil: .012, reload: 2.0, sfx: 'rifle' },
  { id: 'pistol', name: 'Glock 19', vm: null, mag: 15, reserveStart: Infinity, reserveMax: Infinity, rate: .17, dmg: 25, head: 3.2, fo: [25, .8], auto: false, spread: .004, moveSpread: .02, bloom: .01, recoil: .02, reload: 1.3, sfx: 'pistol' },
  { id: 'knife', name: 'Ніж', vm: null, melee: true, mag: Infinity, reserveStart: Infinity, reserveMax: Infinity, rate: .42, dmg: 55, head: 1.6, auto: true, spread: 0, moveSpread: 0, bloom: 0, recoil: 0, reload: 1, sfx: 'knife' }
];

// weapons found on the map: primary slot ('p') or pistol slot ('s'). axis = where the muzzle of the source model points
// models: Quaternius (CC0), J-Toastie and AdamKokrito (CC-BY 3.0), see assets/CREDITS.md
const GUNS = {
  ak: { name: 'M4A1', cls: 'p', model: 'g3_m4', axis: '+z', len: .88, grip: .36, mag: 30, reserveStart: 90, reserveMax: 180, rate: .075, dmg: 30, head: 4, fo: [30, 0.75], auto: true, spread: .006, moveSpread: .03, bloom: .004, recoil: .012, reload: 2.0, sfx: 'rifle' },
  glock: { name: 'Glock 19', cls: 's', model: 'g3_glock', axis: '+z', len: .19, grip: .25, mag: 15, reserveStart: Infinity, reserveMax: Infinity, rate: .17, dmg: 25, head: 3.2, fo: [25, .8], auto: false, spread: .004, moveSpread: .02, bloom: .01, recoil: .02, reload: 1.3, sfx: 'pistol' },
  shotgun: { name: 'Помповий дробовик', cls: 'p', model: 'g3_shotgun', axis: '+z', len: 1.0, grip: .3, top: .01, pellets: 9, near: 4, boost: 1.7, range: 16, mag: 6, reserveStart: 24, reserveMax: 48, rate: .85, dmg: 15, head: 1.6, auto: false, spread: .028, moveSpread: .02, bloom: 0, recoil: .05, reload: 2.6, sfx: 'shotgun' },
  sawedoff: { name: 'Обріз', cls: 'p', model: 'g3_sawed', axis: '+z', len: .62, grip: .3, pellets: 12, near: 3, boost: 1.8, range: 9, mag: 2, reserveStart: 20, reserveMax: 40, rate: .3, dmg: 22, head: 1.5, auto: false, spread: .055, moveSpread: .02, bloom: 0, recoil: .07, reload: 1.9, sfx: 'shotgun' },
  double: { name: 'Двостволка', cls: 'p', model: 'w_double', axis: '-z', roll: Math.PI / 2, len: 1.05, grip: .28, pellets: 9, near: 4.5, boost: 1.7, range: 15, mag: 2, reserveStart: 20, reserveMax: 40, rate: .28, dmg: 16, head: 1.6, auto: false, spread: .03, moveSpread: .02, bloom: 0, recoil: .07, reload: 2.2, sfx: 'shotgun' },
  pump590: { name: 'Дробовик 500', cls: 'p', model: 'w_m500', axis: '-z', len: 1.0, grip: .3, pellets: 9, near: 4.5, boost: 1.7, range: 18, mag: 8, reserveStart: 32, reserveMax: 56, rate: .6, dmg: 13, head: 1.6, auto: false, spread: .026, moveSpread: .02, bloom: 0, recoil: .045, reload: 2.8, sfx: 'shotgun' },
  autoshot: { name: 'Автоматичний дробовик', cls: 'p', model: 'g3_autoshot', axis: '+z', len: .85, grip: .32, pellets: 9, near: 3.5, boost: 1.6, range: 16, mag: 8, reserveStart: 32, reserveMax: 56, rate: .28, dmg: 8, head: 1.5, auto: true, spread: .036, moveSpread: .025, bloom: .006, recoil: .035, reload: 2.5, sfx: 'shotgun' },
  sniper: { name: 'Снайперська гвинтівка', cls: 'p', model: 'g3_sniper', axis: '+z', len: 1.15, grip: .32, zoom: 20, mag: 5, reserveStart: 20, reserveMax: 30, rate: 1.25, dmg: 110, head: 3, auto: false, spread: .0004, moveSpread: .06, bloom: .03, recoil: .06, reload: 2.9, sfx: 'sniper' },
  smg: { name: 'ПП «Оса»', cls: 'p', model: 'g3_smg', axis: '+z', len: .58, grip: .5, mag: 32, reserveStart: 128, reserveMax: 224, rate: .062, dmg: 17, head: 3, fo: [12, 0.5], auto: true, spread: .012, moveSpread: .012, bloom: .003, recoil: .008, reload: 1.8, sfx: 'smg' },
  smg2: { name: 'ПП «Шершень»', cls: 'p', model: 'g3_smg2', axis: '+z', len: .62, grip: .45, mag: 30, reserveStart: 120, reserveMax: 210, rate: .075, dmg: 21, head: 3, fo: [14, 0.55], auto: true, spread: .01, moveSpread: .014, bloom: .003, recoil: .009, reload: 1.9, sfx: 'smg' },
  m79: { name: 'Гранатомет', cls: 'p', model: 'g3_m79', axis: '+x', len: .74, grip: .3, mag: 1, reserveStart: 4, reserveMax: 4, rate: .9, dmg: 0, head: 1, auto: false, spread: .002, moveSpread: .012, bloom: 0, recoil: .06, reload: 2.3, sfx: 'gl', gl: true, special: true },
  flamer: { name: 'Вогнемет', cls: 'p', model: 'g3_flamer', axis: '+z', len: .95, grip: .35, mag: 100, reserveStart: 100, reserveMax: 100, rate: .05, dmg: 11, head: 1, auto: true, spread: 0, moveSpread: 0, bloom: 0, recoil: .0015, reload: 3.4, sfx: 'flame', flame: true, special: true },
  ak74: { name: 'АК-74', cls: 'p', model: 'g3_ak74', axis: '+z', len: .94, grip: .37, mag: 30, reserveStart: 90, reserveMax: 180, rate: .092, dmg: 32, head: 4, fo: [28, 0.72], auto: true, spread: .0075, moveSpread: .034, bloom: .005, recoil: .013, reload: 2.4, sfx: 'rifle' },
  minigun: { name: 'Мінімган', cls: 'p', model: 'g3_minigun', axis: '+z', len: 1.05, grip: .45, mag: 200, reserveStart: 200, reserveMax: 400, rate: .042, dmg: 16, head: 2, fo: [18, 0.6], auto: true, spread: .02, moveSpread: .055, bloom: .002, recoil: .005, reload: 4.4, sfx: 'smg', spd: 3.3, spin: .6, pen: 1.1 },
  makarov: { name: 'ПМ (Макаров)', cls: 's', model: 'g3_makarov', axis: '+z', len: .2, grip: .05, mag: 8, reserveStart: 32, reserveMax: 64, rate: .16, dmg: 22, head: 3.2, fo: [20, .75], auto: false, spread: .005, moveSpread: .022, bloom: .012, recoil: .022, reload: 1.6, sfx: 'pistol' },
  lmg: { name: 'Кулемет', cls: 'p', model: 'g3_lmg', axis: '+z', len: 1.1, grip: .38, mag: 100, reserveStart: 200, reserveMax: 300, rate: .075, dmg: 34, head: 3, fo: [30, 0.75], auto: true, spread: .012, moveSpread: .045, bloom: .004, recoil: .011, reload: 5.1, sfx: 'rifle', spd: 3.9 },
  mp5: { name: 'MP5', cls: 'p', model: 'g3_mp5', axis: '+z', len: .68, grip: .42, mag: 30, reserveStart: 120, reserveMax: 210, rate: .075, dmg: 24, head: 3, fo: [16, 0.6], auto: true, spread: .008, moveSpread: .014, bloom: .0025, recoil: .009, reload: 2.0, sfx: 'smg', spd: 4.85 },
  revolver: { name: 'Револьвер .357', cls: 's', model: 'g3_revolver', axis: '+z', len: .3, grip: .18, top: .02, mag: 6, reserveStart: 36, reserveMax: 60, rate: .45, dmg: 52, head: 2.5, fo: [25, 0.7], auto: false, spread: .003, moveSpread: .025, bloom: .02, recoil: .06, reload: 2.4, sfx: 'revolver' }
};
// buckshot: brutal at arm's length, normal in a room, weak across the hall. near = full power up to here (m), boost = its multiplier
function buckshot(w, d) { const n = w.near, r = w.range; return d <= n ? w.boost : d <= r * .6 ? w.boost + (1 - w.boost) * (d - n) / (r * .6 - n) : d <= r ? 1 - .55 * (d - r * .6) / (r * .4) : Math.max(.08, .45 - .37 * (d - r) / (r * .7)); }
const LOOT = ['shotgun', 'sawedoff', 'double', 'pump590', 'autoshot', 'sniper', 'smg', 'smg2', 'mp5', 'revolver', 'lmg', 'ak74', 'minigun', 'makarov'];
const LOOT_NEW = ['ak74', 'minigun', 'makarov']; // codes after the specials
const SPECIAL = ['m79', 'flamer']; // one of each per map, back on its spot a while after the holder loses it
const GUN_CODES = ['ak', 'glock', 'knife', ...LOOT.filter((k) => !LOOT_NEW.includes(k)), ...SPECIAL, ...LOOT_NEW]; // network weapon id (state v[6]); 2 = knife; old ids never move
// a shot's 'f' message: ids 13+ mean grenades / flame there, so a gun from 13 up sends the first lower id with the same sound
const shotCode = () => { const c = wCode(); if (c < 13) return c; const sx = WEAPONS[P.w].sfx, j = GUN_CODES.findIndex((k, i) => i < 13 && i !== 2 && GUNS[k] && GUNS[k].sfx === sx); return j >= 0 ? j : 0; };
Object.keys(GUNS).forEach((k) => { GUNS[k].id = k; });
const calibre = (w) => w.pen || (w.pellets ? .35 : w.zoom ? 1.6 : w.sfx === 'smg' ? .6 : w.sfx === 'revolver' ? .75 : w.sfx === 'pistol' ? .5 : 1); // how deep the bullet goes, 1 = rifle
const chambers = (w) => !w.gl && !w.flame && !w.melee && !/^(double|sawedoff|revolver|lmg|minigun)$/.test(w.id || ''); // keeps a round in the chamber when the magazine is changed
function equipGun(key, keepAmmo) { // put a catalogue weapon into its slot
  const g = GUNS[key], slot = g.cls === 's' ? 1 : 0, w = WEAPONS[slot];
  if (w.vm && w.vm !== gunVM(key)) w.vm.visible = false;
  const vmNew = gunVM(key); Object.keys(GUNS.ak).forEach((f) => { delete w[f]; }); Object.values(GUNS).forEach((d) => Object.keys(d).forEach((f) => { if (f !== 'id') delete w[f]; })); // every catalogue field, so a flamer / launcher flag never sticks to the next gun in the slot
  Object.assign(w, g, { vm: vmNew });
  P.ammo[slot] = keepAmmo ? keepAmmo[0] : g.mag; P.reserve[slot] = keepAmmo ? keepAmmo[1] : g.reserveStart;
  return slot;
}
function resetLoadout() { P.punchP = 0; P.punchY = 0; P.sprayN = 0; P.lastShotT = -9;
  P.ammo = [30, 12, Infinity]; P.reserve = [90, Infinity, Infinity];
  if (WEAPONS[0].id !== 'ak') equipGun('ak'); if (WEAPONS[1].id !== 'glock') equipGun('glock');
  P.ammo = [30, 12, Infinity]; P.reserve = [90, Infinity, Infinity]; P.zoom = 0; P.ads = 0;
  P.burnT = 0; P.burnRoll = 0; P.reloading = 0;
  P.hasPrim = true; P.armor = 0; P.helmet = false; P.gren = { frag: 2, smoke: 1, flash: 2, ext: 0, mine: 1, trip: 1 }; P.gsel = 'frag'; P.blind = 0; P.throwT = 0; P.lastW = undefined; const fo = $('#flashOv'); if (fo) fo.style.opacity = '0';
}
// random weapon mode: a new gun every RND_SEC seconds and after every respawn. Online the room code says it (RND...), so everyone in the room plays by the same rules and the server needs no new mode
const RND_ROOM = /^RND/, RND_GUNS = ['ak', ...LOOT];
const rndOn = () => (mpOn() ? RND_ROOM.test(N.room) && N.mode !== 'bomb' : !!save.rnd);
const RND_SEC = 45; let rndBag = [], rndLeft = RND_SEC, rndShown = 0;
function rndGun(not) { // a shuffled bag: every gun comes up once before any repeats
  if (!rndBag.length) { rndBag = RND_GUNS.slice(); for (let i = rndBag.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [rndBag[i], rndBag[j]] = [rndBag[j], rndBag[i]]; } }
  const i = rndBag.findIndex((k) => k !== not); return i < 0 ? (rndBag = [], rndGun(not)) : rndBag.splice(i, 1)[0];
}
function rndGive(instant) {
  rndLeft = RND_SEC;
  const k = rndGun(P.hasPrim === false ? WEAPONS[1].id : WEAPONS[0].id), slot = GUNS[k].cls === 's' ? 1 : 0;
  if (slot === 0) { if (WEAPONS[1].id !== 'glock') equipGun('glock'); P.ammo[1] = GUNS.glock.mag; }
  equipGun(k); P.hasPrim = slot === 0; P.triggerUsed = true; setWeapon(slot, instant); feed(`Випадкова зброя: ${GUNS[k].name}`); updateAmmoHud();
}
function rndTick(dt) { // the gun lasts RND_SEC seconds, then the game hands over the next one; the last seconds are counted down over the ammo
  const el = $('#rndHud'), on = rndOn() && P.alive && !L.done; if (!on) { if (!el.hidden) el.hidden = true; return; }
  if (!mpOn() || N.phase === 'play') rndLeft -= dt; if (rndLeft <= 0) rndGive();
  const t = Math.max(1, Math.ceil(rndLeft)); if (el.hidden || rndShown !== t) { rndShown = t; el.hidden = false; el.textContent = `Нова зброя за ${t} с`; el.classList.toggle('soon', t <= 3); }
}
const wCode = () => Math.max(0, GUN_CODES.indexOf(P.w === 2 ? 'knife' : WEAPONS[P.w].id));
function lootMesh(key) {
  const g = new THREE.Group(), m = gunModel(GUNS[key], GUNS[key].len); m.rotation.y = -Math.PI / 2; m.position.set(0, m.userData.h / 2, -GUNS[key].len / 2); g.add(m);
  const ring = new THREE.Mesh(new THREE.RingGeometry(.42, .5, 32), new THREE.MeshBasicMaterial({ color: 0x40d0ff, transparent: true, opacity: .55, side: THREE.DoubleSide, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = -.42; g.add(ring); g.userData.ring = ring; return g;
}
function scatterLoot(map, W, H, seed) { // weapons lying around the level, same layout for everyone in a room
  const R = seededRnd(seed), cells = [], mp = L.def.mode === 'mp', n = mp ? LOOT.length : Math.min(12, Math.max(6, Math.round(W * H / 75))); // online: every gun lies on the map
  for (let r = 1; r < H - 1; r++) for (let c = 1; c < W - 1; c++) {
    if (map[r][c] !== '.') continue; let open = 0; for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (map[r + dr][c + dc] === '.') open++;
    if (open < 8) continue; const x = c - W / 2 + .5, z = r - H / 2 + .5; if (L.tramp && Math.hypot(x, z) < 2.4) continue;
    if (mp && N.mode === 'bomb') { const st = (MP_MAPS[N.map] || MP_MAPS.office).site, sites = Array.isArray(st.A) ? [st.A, st.B] : [[st.x, st.A], [st.x, st.B], [-st.x, st.A], [-st.x, st.B]]; if (sites.some((q) => Math.hypot(q[0] - x, q[1] - z) < SITE.r + 1.5)) continue; } // [E] on a bomb site is for the bomb, not for a gun
    cells.push([x, z]);
  }
  const order = LOOT.slice(); for (let i = order.length - 1; i > 0; i--) { const j = (R() * (i + 1)) | 0; [order[i], order[j]] = [order[j], order[i]]; } // every gun type gets a chance, not only the first n of the list
  if (!order.slice(0, n).includes('lmg')) order.splice(Math.min(n - 1, (R() * n) | 0), 0, 'lmg'); // the machine gun lies on every map
  const picked = [], gap = (x, z) => picked.reduce((m, p) => Math.min(m, Math.hypot(p.x - x, p.z - z)), 99);
  const spread = () => { let best = null, bd = -1; for (let k = 0; k < 14; k++) { const q = cells[(R() * cells.length) | 0], d = gap(q[0], q[1]); if (d > bd) { bd = d; best = q; } } return best; }; // the candidate farthest from the guns already placed: even over the whole map
  if (mp && cells.length) while (picked.length < n) { const [x, z] = spread(); picked.push({ x, z, type: 'gun', gun: order[picked.length % order.length] }); }
  for (let tries = 0; tries < 400 && picked.length < n && cells.length; tries++) {
    const [x, z] = cells[(R() * cells.length) | 0];
    if (Math.hypot(x - P.pos.x, z - P.pos.z) < 5 && L.def.mode !== 'mp') continue;
    if (picked.some((p) => Math.hypot(p.x - x, p.z - z) < 4)) continue;
    picked.push({ x, z, type: 'gun', gun: order[picked.length % order.length] });
  }
  for (let i = picked.length - 1; i > 0; i--) { const j = (R() * (i + 1)) | 0; const t = picked[i].gun; picked[i].gun = picked[j].gun; picked[j].gun = t; }
  if (mp && cells.length) for (const g of SPECIAL) { const [x, z] = spread(); picked.push({ x, z, type: 'gun', gun: g, special: true }); } // must not depend on where this player stands: one layout for the whole room
  else for (const g of SPECIAL) for (let tries = 0; tries < 300 && cells.length; tries++) {
    const [x, z] = cells[(R() * cells.length) | 0];
    if (picked.some((p) => Math.hypot(p.x - x, p.z - z) < 4) || Math.hypot(x - P.pos.x, z - P.pos.z) < 6) continue;
    picked.push({ x, z, type: 'gun', gun: g, special: true }); break;
  }
  L.pickups.push(...picked); picked.forEach((p) => sfwLoad(p.gun)); // animated arms for the guns on this map load in the background
}
export { GUNS, GUN_CODES, LOOT, RND_ROOM, RND_SEC, SPECIAL, WEAPONS, buckshot, calibre, chambers, equipGun, lootMesh, resetLoadout, rndGive, rndOn, rndTick, scatterLoot, shotCode, wCode };
