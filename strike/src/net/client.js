import '../ui/screens.js'; // keeps evaluation order
import { flushHits } from './hits.js';
import { $, IS_TOUCH, KB, keyLabel, persist, save } from '../core/config.js';
import { MP_MAPS, MP_MAP_IDS, mpFixed, mpLevel } from '../data/levels.js';
import { V3, angDiff, clamp, tmpV } from '../core/math.js';
import { READY, bombModel, canvasTex, whenReady } from '../engine/assets.js';
import { SFX, audio, stepAt, voice } from '../engine/audio.js';
import { CLIENT_VER, L, N, NET_URL, P, TEAM_NAME, bombOn, foe, input, isFfa, keys, levelGroup, mpOn, setLast, setState_, state } from '../core/state.js';
import { glassAlong, glaze, hAt, hasLOS } from '../physics/world.js';
import { deathFrom } from '../physics/ragdoll.js';
import { makeUnit, playAnim, setUnitWeapon } from '../actors/units.js';
import { tracer } from '../fx/pools.js';
import { GUNS, GUN_CODES, LOOT, RND_ROOM, SPECIAL, WEAPONS, equipGun, resetLoadout, rndGive, rndOn, wCode } from '../weapons/catalog.js';
import { requestLock } from '../core/input.js';
import { buildLevel, liftGo, liftY, netY, pitBase } from '../level/build.js';
import { setWeapon } from '../weapons/fire.js';
import { NADE_ORDER, addTrap, blastFx, blastPush, boomLight, boomSprite, detonate, dropGhost, flameJet, netThrow, sprayExt, trapClear, trapRemove, trapShare } from '../weapons/explosives.js';
import { eyeP } from '../bots/ai.js';
import { showPrompt } from '../game/objectives.js';
import { GUN_ICON, MG_TEAM, PNAME, feed, feedKill, fmt, icon, toast, updateAmmoHud, updateHpHud, wIcon } from '../ui/hud.js';
import { arsThumb, hideOv, menu, ov, ovBox, settingsScreen, showOv } from '../ui/screens.js';
import { NB, isHost, mpSpawnPoint, nbAdoptAll, nbBrain, nbHear, nbHotSpots, nbLearn, nbSpawn, nbUpdate } from './bots.js';

const SITE = { r: 2.6 }, PLANT_S = 3, DEFUSE_S = 6, KIT_S = 3.5;
const BUY_LIST = [
  ['Пістолети', ['makarov', 'revolver']], ['Пістолети-кулемети', ['smg2', 'smg', 'mp5']], ['Дробовики', ['sawedoff', 'double', 'shotgun', 'pump590', 'autoshot']],
  ['Гвинтівки', ['ak', 'ak74', 'lmg', 'minigun', 'sniper']], ['Спорядження', ['armor', 'helmet', 'kit', 'frag', 'flash', 'smoke', 'mine', 'trip']]];
const PRICE = { makarov: 400, ak74: 2500, minigun: 6400, revolver: 600, smg2: 1050, smg: 1250, mp5: 1500, sawedoff: 1100, double: 1050, shotgun: 1200, pump590: 1300, autoshot: 2000, ak: 2700, lmg: 5200, sniper: 4750, armor: 650, helmet: 1000, frag: 300, flash: 200, smoke: 300, kit: 400, mine: 400, trip: 350 };
const GEAR = { armor: 'Бронежилет', helmet: 'Бронежилет і шолом', kit: 'Набір сапера', frag: 'Осколкова граната', flash: 'Світлошумова', smoke: 'Димова', mine: 'Міна', trip: 'Розтяжка' };
const NADE_MAX = { frag: 1, flash: 2, smoke: 1, mine: 2, trip: 2 };
const BUY = { open: false };
const defTeam = () => (N.round && N.round.atk === 'n' ? 'q' : 'n');
function sitePos(name) { const st = (MP_MAPS[N.map] || MP_MAPS.office).site; if (mpFixed()) return { x: st[name][0], z: st[name][1] }; return { x: defTeam() === 'q' ? -st.x : st.x, z: st[name] }; }
const buyLocal = () => !bombOn(); // campaign and online team/free-for-all: own wallet from kills, buy any time
const cash = () => buyLocal() ? (L ? L.money : 0) : N.money;
function canBuyNow() { if (buyLocal()) return state === 'play' && P.alive; const r = N.round; return !!r && P.alive && (r.phase === 'buy' || (r.phase === 'live' && serverNow() < (r.buyUntil || 0))); }
const myArmor = () => buyLocal() ? (P.armor || 0) : N.armor, myHelmet = () => buyLocal() ? P.helmet : N.helmet;
function buyCost(k) { return k === 'helmet' && myArmor() >= 100 ? 350 : PRICE[k]; }
function buyOwned(k) { if (k === 'armor') return myArmor() >= 100; if (k === 'helmet') return myArmor() >= 100 && myHelmet(); if (k === 'kit') return N.kit || N.team !== defTeam(); if (NADE_MAX[k]) return (P.gren[k] || 0) >= NADE_MAX[k]; return GUNS[k] && WEAPONS[GUNS[k].cls === 's' ? 1 : 0].id === k && (GUNS[k].cls === 's' || P.hasPrim !== false); }
function buyRender() {
  const el = $('#buyMenu'); if (!BUY.open) { el.classList.remove('on'); return; }
  const can = canBuyNow();
  el.innerHTML = `<div class="bm-top"><h3>Закупівля</h3><span class="bm-cash">$${cash()}</span></div>
  <div class="small">${can ? `Клікни, щоб купити. ${esc(KB.buy.replace(/^Key|^Digit/, ''))} або Esc: закрити.${buyLocal() ? ' Гроші: $300 за кожного ворога.' + (rndOn() ? ' Зброя в цьому режимі випадкова.' : '') : ''}` : 'Зараз купувати не можна: лише на початку раунду.'}</div>
  <div class="bm-grid">${BUY_LIST.filter(([, ks]) => !rndOn() || ks.some((k) => !GUNS[k])).map(([cat, ks]) => `<div class="bm-cat">${cat}</div>` + ks.filter((k) => k === 'kit' ? bombOn() && N.team === defTeam() : (k === 'armor' || k === 'helmet') ? !mpOn() || bombOn() : !(GUNS[k] && rndOn())).map((k) => {
    const nm = GUNS[k] ? GUNS[k].name : GEAR[k], c = buyCost(k), own = buyOwned(k), off = !can || c > cash() || own;
    const tag = own ? (NADE_MAX[k] ? 'макс' : 'є') : '$' + c, why = own ? (NADE_MAX[k] ? 'Більше не влізе' : 'Вже є') : c > cash() ? 'Не вистачає грошей' : '';
    const img = arsThumb(k);
    return `<button data-k="${k}"${off ? ' disabled' : ''}${why ? ` title="${why}"` : ''}>${img ? `<img alt="" src="${img}">` : '<i class="bm-noimg"></i>'}<span>${esc(nm)}</span><b>${tag}</b></button>`;
  }).join('')).join('')}</div>`;
  el.classList.add('on');
  el.querySelectorAll('button[data-k]').forEach((b) => { b.onclick = () => { if (buyLocal()) buyLocalDo(b.dataset.k); else mpSend({ t: 'buy', item: b.dataset.k }); }; });
}
function buyLocalDo(k) {
  const c = buyCost(k); if (!canBuyNow() || buyOwned(k) || (GUNS[k] && rndOn())) return; if (c > L.money) { toast('Не вистачає грошей', 1.4); return; }
  L.money -= c; SFX.pick();
  if (GUNS[k]) { const slot = equipGun(k); if (slot === 0) P.hasPrim = true; setWeapon(slot); feed(`Куплено: ${GUNS[k].name}`); }
  else if (NADE_MAX[k]) { P.gren[k] = (P.gren[k] || 0) + 1; P.gsel = k; feed(`Куплено: ${GEAR[k]}`); }
  else { P.armor = 100; if (k === 'helmet') P.helmet = true; feed(`Куплено: ${GEAR[k]}`); }
  updateAmmoHud(); updateHpHud(); buyRender();
}
{ const bb = document.getElementById('buyBtn'); ['mousedown', 'pointerdown', 'touchstart'].forEach((t) => bb.addEventListener(t, (e) => e.stopPropagation(), { passive: true })); bb.addEventListener('click', (e) => { e.stopPropagation(); if (state === 'play') buyToggle(); bb.blur(); }); }
function buyToggle(open) {
  BUY.open = open === undefined ? !BUY.open : open;
  if (BUY.open) { input.fire = false; if (document.pointerLockElement) document.exitPointerLock(); }
  else requestLock();
  buyRender();
}
function buyApply(m) {
  N.money = m.money;
  if (!m.ok) { toast(m.why === 'money' ? 'Не вистачає грошей' : m.why === 'time' ? 'Час закупівлі минув' : 'Це вже є', 1.4); buyRender(); return; }
  const k = m.item; SFX.pick();
  if (GUNS[k]) { const slot = equipGun(k); if (slot === 0) P.hasPrim = true; setWeapon(slot); feed(`Куплено: ${GUNS[k].name}`); }
  else if (NADE_MAX[k]) { P.gren[k] = (P.gren[k] || 0) + 1; P.gsel = k; feed(`Куплено: ${GEAR[k]}`); }
  else { N.armor = m.armor; N.helmet = m.helmet; N.kit = m.kit; feed(`Куплено: ${GEAR[k]}`); }
  updateAmmoHud(); buyRender();
}
function bombMesh() {
  const g = new THREE.Group();
  const bm = bombModel(.55); if (bm) { bm.rotation.y = Math.PI / 2; g.add(bm); }
  else { const body = new THREE.Mesh(new THREE.BoxGeometry(.5, .26, .34), new THREE.MeshStandardMaterial({ color: 0x2a2d36, roughness: .5, metalness: .5 })); body.position.y = .13; g.add(body);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(.28, .11), new THREE.MeshBasicMaterial({ color: 0xff2a3d })); scr.rotation.x = -Math.PI / 2; scr.position.set(0, .265, -.03); g.add(scr); }
  const led = new THREE.Mesh(new THREE.SphereGeometry(bm ? .02 : .035, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2a3d })); if (bm) led.position.set(0, bm.userData.top + .013, 0); else led.position.set(.17, .29, .11); g.add(led);
  g.userData.led = led; g.visible = false; return g;
}
function siteMarks() { // rings and letters on the two bomb sites of the defending half
  if (N.siteG) levelGroup.remove(N.siteG);
  const g = new THREE.Group(); N.siteG = g; levelGroup.add(g);
  for (const name of ['A', 'B']) {
    const p = sitePos(name);
    const ring = new THREE.Mesh(new THREE.RingGeometry(SITE.r - .14, SITE.r, 56), new THREE.MeshBasicMaterial({ color: 0xffc24b, transparent: true, opacity: .5, side: THREE.DoubleSide, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.set(p.x, .025 + hAt(p.x, p.z), p.z); g.add(ring);
    const tex = canvasTex(128, 128, (c, w, h) => { c.fillStyle = 'rgba(13,17,36,.75)'; c.beginPath(); c.arc(64, 64, 54, 0, 7); c.fill(); c.strokeStyle = '#ffc24b'; c.lineWidth = 6; c.stroke(); c.fillStyle = '#ffc24b'; c.font = '800 70px system-ui,sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(name, 64, 68); });
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: .85 })); sp.scale.set(.7, .7, 1); sp.position.set(p.x, 2.5 + hAt(p.x, p.z), p.z); g.add(sp);
  }
  N.siteAtk = N.round.atk;
}
function bombSet(b) {
  N.bomb = b || { state: 'none' };
  if (!N.bombG) return;
  const show = N.bomb.state === 'dropped' || N.bomb.state === 'planted' || N.bomb.state === 'defused';
  N.bombG.visible = show; if (show) N.bombG.position.set(N.bomb.x, hAt(N.bomb.x, N.bomb.z), N.bomb.z);
  N.bombG.userData.led.material.color.setHex(N.bomb.state === 'defused' ? 0x3dff8f : 0xff2a3d);
}
function bombBoom() {
  const fy = hAt(N.bomb.x, N.bomb.z), pos = new V3(N.bomb.x, fy + .4, N.bomb.z), d = Math.hypot(P.pos.x - pos.x, P.pos.z - pos.z);
  SFX.boom(); blastFx(new V3(pos.x, fy + .3, pos.z), 2.2); boomSprite(pos, 9, 0xffb060, .4); boomLight.position.set(pos.x, fy + 1.4, pos.z); boomLight.intensity = 14;
  if (d < 30) { P.shake = Math.max(P.shake, 1 - d / 30); const v = $('#vig'); v.style.boxShadow = 'inset 0 0 400px 200px rgba(255,180,80,.9)'; v.style.opacity = String(clamp(1.1 - d / 30, .2, 1)); setTimeout(() => { v.style.opacity = '0'; v.style.boxShadow = ''; }, 600); }
  if (N.bombG) N.bombG.visible = false;
}
function roundUpdate(dt) { // plant / defuse with E, bomb beeps, pick up a dropped bomb
  if (!bombOn()) { N.act = ''; return; } // team / free for all: the shop stays open (own wallet, buy any time)
  if (BUY.open && !canBuyNow()) { buyToggle(false); toast('Час закупівлі минув', 1.4); }
  const r = N.round, b = N.bomb || {}, mine = b.state === 'carried' && b.carrier === N.id, atk = N.team === r.atk;
  if (N.siteAtk !== r.atk) siteMarks();
  if (b.state === 'planted' && N.bombG) {
    const left = (r.endsAt - serverNow()) / 1000;
    N.bombG.userData.led.visible = (L.time * (left < 10 ? 5 : left < 20 ? 2.5 : 1.2)) % 1 < .5;
    N.beepT = (N.beepT || 0) - dt; if (N.beepT <= 0) { N.beepT = left < 5 ? .18 : left < 10 ? .4 : left < 20 ? .75 : 1.2; if (Math.hypot(P.pos.x - b.x, P.pos.z - b.z) < 22) SFX.beep(); }
  }
  if (!P.alive || state !== 'play') { if (N.act) { mpSend({ t: 'act', a: 'stop' }); N.act = ''; } return; }
  const hold = input.use || keys[KB.use];
  let can = '', site = '';
  if (r.phase === 'live' && mine) for (const nm of ['A', 'B']) { const p = sitePos(nm); if (Math.hypot(P.pos.x - p.x, P.pos.z - p.z) < SITE.r) { can = 'plant'; site = nm; } }
  if (r.phase === 'planted' && !atk && Math.hypot(P.pos.x - b.x, P.pos.z - b.z) < 1.8) can = 'defuse';
  if (r.phase === 'live' && atk && b.state === 'dropped' && Math.hypot(P.pos.x - b.x, P.pos.z - b.z) < 1.4 && L.time > (N.pickT || 0)) { N.pickT = L.time + .5; mpSendState(); mpSend({ t: 'bpick' }); }
  if (N.act && (!hold || N.act !== can)) { mpSend({ t: 'act', a: 'stop' }); N.act = ''; N.actP = 0; }
  if (can && hold && !N.act) { N.act = can; N.actP = 0; N.actSent = false; mpSendState(); mpSend({ t: 'act', a: can, site }); if (can === 'defuse') SFX.pick(); }
  if (N.act) {
    N.actP += dt; const need = N.act === 'plant' ? PLANT_S : N.kit ? KIT_S : DEFUSE_S;
    if (N.act === 'plant') { N.beepT = (N.beepT || 0) - dt; if (N.beepT <= 0) { N.beepT = .45; SFX.beep(); } }
    if (N.actP >= need && !N.actSent) { N.actSent = true; mpSendState(); mpSend({ t: 'done' }); }
  } else if (can) showPrompt(can === 'plant' ? `Утримуй ${IS_TOUCH ? 'E' : '[E]'}, щоб закласти бомбу на точці ${site}` : `Утримуй ${IS_TOUCH ? 'E' : '[E]'}, щоб знешкодити${N.kit ? ' (є набір сапера)' : ''}`);
}
function roundMsg(m) {
  const prev = N.round, r = m.r; N.round = r; if (!r) return;
  N.skew = r.now - Date.now(); N.score = r.wins; N.money = r.money; N.armor = r.armor; N.helmet = r.helmet; N.kit = r.kit;
  bombSet(r.bomb); N.act = '';
  if (m.sp !== undefined) { // a new round: everybody alive again, back to the base
    BUY.open = false; buyRender(); trapClear();
    mpSpawnMe(m.sp, N.team, m.keep);
    glaze();
    L.pickups.forEach((p) => { if (p.type !== 'gun' || p.special) return; p.taken = !!p.dropped; p.back = 0; p.mesh.visible = !p.taken; }); // the guns are back on their spots, dropped ones are gone
    if (!m.keep) { P.hasPrim = false; P.gren = { frag: 0, smoke: 0, flash: 0, ext: 0, mine: 0, trip: 0 }; setWeapon(1, true); updateAmmoHud(); }
    const atk = N.team === r.atk, half = r.n === 8, last = r.wins && (r.wins.q === 7 || r.wins.n === 7 || r.n === 15);
    voice(last ? 'final_round' : r.n <= 5 ? 'round_' + r.n : 'prepare');
    toast(`Раунд ${r.n}${half ? ' · зміна сторін' : ''}: ${atk ? 'атака, заклади бомбу на A або B' : 'захист точок A і B'}`, 3);
    feed(`Закупівля: клавіша ${keyLabel(KB.buy)} · $${N.money}`);
    if (r.bomb && r.bomb.carrier === N.id) setTimeout(() => toast('Бомба в тебе: неси її на точку A або B', 2.6), 3100);
    siteMarks();
  } else if (m.win) {
    const why = { elim: 'суперників знешкоджено', time: 'час вийшов', boom: 'бомба вибухнула', defuse: 'бомбу знешкоджено' }[m.why] || '';
    toast(`${m.win === N.team ? 'Раунд виграно' : 'Раунд програно'}: ${TEAM_NAME[m.win]}, ${why}`, 3.2);
    feed(`MGROUP SWAT ${r.wins.q} : ${r.wins.n} MGROUP Terrorist`);
    if (m.win === N.team) SFX.kill();
    voice(m.win === N.team ? 'winner' : 'you_lose');
  } else if (r.phase === 'live' && prev && prev.phase === 'buy') { toast('Вперед!', 1.2); voice('fight'); if (BUY.open) buyRender(); }
  else if (r.phase === 'planted') { toast(`Бомбу закладено на точці ${r.bomb.site}`, 2.4); feed(`Бомба на ${r.bomb.site}: ${Math.round((r.endsAt - serverNow()) / 1000)} с до вибуху`); }
  else if (r.phase === 'warm') toast('Чекаємо гравців в обох командах', 2.4);
}
const serverNow = () => Date.now() + N.skew;
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function mpSend(o) { if (o.t === 'h' && o.to === N.id && P.god) return; // immortal: own bots and own grenades do not count against you
  if (N.ws && N.ws.readyState === 1) N.ws.send(JSON.stringify(o)); }
function nameTag(text, team) {
  const tex = canvasTex(256, 64, (g, w, h) => {
    g.font = '700 30px system-ui,sans-serif'; const tw = Math.min(236, g.measureText(text).width + 28);
    g.fillStyle = 'rgba(13,17,36,.72)'; g.beginPath(); if (g.roundRect) g.roundRect((w - tw) / 2, 8, tw, 46, 12); else g.rect((w - tw) / 2, 8, tw, 46); g.fill();
    g.fillStyle = team === 'q' ? '#40d0ff' : '#ff6b78'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, w / 2, 32, 220);
  });
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false })); sp.scale.set(1.3, .325, 1); return sp;
}
function mpSkin(rp) { // build (or rebuild after a team change) the 3D figure of a remote player
  if (rp.unit && rp.unitTeam === rp.team) return;
  if (rp.unit) { rp.unit.o.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.dispose(); }); levelGroup.remove(rp.unit.o); levelGroup.remove(rp.tag); }
  rp.unit = makeUnit(rp.team === 'q' ? 'swat' : 'mpn'); rp.unitTeam = rp.team; rp.r = rp.unit; rp.s = 1; rp.pos = rp.unit.o.position;
  rp.tag = nameTag(rp.name, isFfa() ? 'n' : rp.team);
  levelGroup.add(rp.unit.o); levelGroup.add(rp.tag); playAnim(rp.unit, 'Idle', 0);
  rp.unit.o.visible = false; rp.tag.visible = false;
}
function mpAdd(info) {
  if (info.id === N.id) { N.k = info.k; N.d = info.d; return null; }
  let rp = N.players.get(info.id);
  if (!rp) { rp = { id: info.id, buf: [], seenT: -99, firedT: -99, deadT: 0 }; N.players.set(info.id, rp); }
  if (info.bot) info.name = 'БОТ ' + MG_TEAM[info.id % MG_TEAM.length]; // bots are always marked, never mistaken for people
  Object.assign(rp, { name: info.name, team: info.team, hp: info.hp, alive: info.alive, k: info.k, d: info.d, ver: info.ver || '', bot: !!info.bot, ping: info.ping || 0 });
  if (!rp.bot && rp.ver !== CLIENT_VER && !N.verWarned) {
    N.verWarned = true; const older = !rp.ver || rp.ver < CLIENT_VER;
    const t = older ? `У гравця ${rp.name} стара версія гри, тому моделі й зброя в нього інші. Хай оновить сторінку (Ctrl+Shift+R)` : 'У тебе стара версія гри. Онови сторінку (Ctrl+Shift+R), щоб бачити те саме, що й інші';
    setTimeout(() => { feed(t); toast(t, 4.5); }, 1200);
  }
  mpSkin(rp);
  if (info.v) mpPush(rp, info.v, true);
  return rp;
}
function mpRemove(id) {
  const rp = N.players.get(id); if (!rp) return;
  if (rp.unit) { rp.unit.o.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.dispose(); }); levelGroup.remove(rp.unit.o); levelGroup.remove(rp.tag); }
  N.players.delete(id);
}
function mpPush(rp, v, snap) {
  const now = performance.now();
  if (snap) rp.buf.length = 0;
  rp.buf.push({ t: now, v });
  while (rp.buf.length > 2 && now - rp.buf[1].t > 1000) rp.buf.shift();
}
function mpSendState() { N.sendT = 1 / 15; mpSend({ t: 's', v: [+P.pos.x.toFixed(2), +P.pos.z.toFixed(2), +P.yaw.toFixed(3), +P.pitch.toFixed(2), P.crouch ? 1 : 0, +P.speed.toFixed(2), wCode(), netY(P.pos)] }); }
function mpUpdate(dt) {
  roundUpdate(dt); flushHits();
  // send own state ~15 Hz, ping every 4 s
  N.sendT -= dt; N.pingT -= dt;
  if (N.sendT <= 0 && P.alive) mpSendState(); // dead: nothing to send, a late packet from the body would show you there again after the respawn
  if (N.pingT <= 0) { N.pingT = N.ping ? 4 : 1; mpSend({ t: 'ping', c: performance.now(), p: N.ping || undefined }); }
  if (N.godWs !== N.ws || N.godSent !== !!P.god) { N.godWs = N.ws; N.godSent = !!P.god; mpSend({ t: 'adm', god: N.godSent }); } // the room has to know: it counts every hit
  if (NB.size && isHost()) nbUpdate(dt);
  const rt = performance.now() - 110; // render remote players 110 ms in the past for smooth interpolation
  N.losT -= dt; const doLos = N.losT <= 0; if (doLos) N.losT = .2;
  for (const rp of N.players.values()) {
    if (!rp.unit) continue;
    rp.unit.mixer.update(dt);
    if (!rp.alive) { if (L.time - rp.deadT > 2.6) { rp.unit.o.visible = false; } rp.tag.visible = false; continue; }
    if (!rp.buf.length) continue;
    let a = rp.buf[0], b = null;
    for (let i = rp.buf.length - 1; i >= 0; i--) if (rp.buf[i].t <= rt) { a = rp.buf[i]; b = rp.buf[i + 1] || null; break; }
    let x = a.v[0], z = a.v[1], yaw = a.v[2], y = a.v[7] || 0;
    if (b) { const k = clamp((rt - a.t) / Math.max(1, b.t - a.t), 0, 1); x += (b.v[0] - x) * k; z += (b.v[1] - z) * k; yaw += angDiff(yaw, b.v[2]) * k; y += ((b.v[7] || 0) - y) * k; }
    y = liftY(x, y, z) + pitBase(x);
    const cur = b || a;
    rp.pos.set(x, y, z); rp.unit.o.rotation.y = yaw + Math.PI; rp.crouch = !!cur.v[4];
    rp.unit.crouchOn = rp.crouch; rp.unit.aimPitch = cur.v[3] || 0; setUnitWeapon(rp.unit, cur.v[6] | 0);
    rp.unit.o.visible = true;
    const spd = cur.v[5];
    if (spd > 3.2 && !rp.crouch) { rp.stepAcc = (rp.stepAcc || 0) + spd * dt; if (rp.stepAcc > 2.1) { rp.stepAcc = 0; stepAt(rp.pos, 1); } }
    playAnim(rp.unit, spd > 3.4 ? 'Running' : spd > .4 ? 'Walking' : L.time - rp.firedT < .5 ? 'Shoot' : 'Idle', .15);
    if (doLos) rp.vis = hasLOS(eyeP, tmpV.set(x, y + (rp.crouch ? 1.1 : 1.55), z));
    if (rp.vis && foe(rp)) rp.seenT = L.time;
    rp.tag.position.set(x, y + (rp.crouch ? 1.55 : 2.12), z);
    rp.tag.visible = !foe(rp) || !!rp.vis;
  }
}
function mpHurt(hp, by) {
  const dmg = P.hp - hp; P.hp = hp; updateHpHud();
  if (dmg <= 0) return;
  P.shake = .25; P.tag = Math.max(P.tag || 0, clamp(dmg / 40, .25, .6)); SFX.hurt();
  $('#vig').style.opacity = String(clamp(.35 + dmg / 25, 0, 1)); setTimeout(() => { $('#vig').style.opacity = '0'; }, 120);
  const rp = N.players.get(by);
  if (rp) {
    const a = Math.atan2(-(rp.pos.x - P.pos.x), -(rp.pos.z - P.pos.z)), rel = angDiff(P.yaw, a), arc = $('#dmgArc');
    arc.parentElement.style.transform = `rotate(${-rel}rad)`; arc.style.transition = 'none'; arc.style.opacity = '1';
    requestAnimationFrame(() => { arc.style.transition = 'opacity .8s'; arc.style.opacity = '0'; });
    rp.seenT = L.time;
  }
}
function mpSpawnMe(sp, team, keep) {
  N.team = team || N.team;
  P.alive = false; const s = mpSpawnPoint(N.team, sp, N.id), s0 = s.base;
  P.pos.set(s.x, hAt(s.x, s.z), s.z); P.yaw = mpFixed() ? Math.atan2(s0.x, s0.z) : s0.z < 0 ? Math.PI : 0; P.pitch = 0; // look out of the base, toward the middle row
  if (N.mode !== 'bomb') { toast('Захист після появи: 2,5 с (зникає, щойно стріляєш)', 1.6); }
  P.hp = 100; P.alive = true; P.crouch = false; P.reloading = 0; P.nextFire = 0; P.eye = 1.62; P.vy = 0; P.onGround = true; P.hv = { x: 0, z: 0 };
  if (keep) { P.punchP = 0; P.punchY = 0; P.sprayN = 0; P.blind = 0; setWeapon(P.hasPrim === false ? 1 : 0, true); }
  else { resetLoadout(); if (rndOn()) rndGive(true); else setWeapon(0, true); }
  updateHpHud(); updateAmmoHud(); N.sendT = 0;
}
function mpEnter(sp) {
  buildLevel(mpLevel(N.map)); N.players.clear(); NB.clear(); N.siteG = null; N.siteAtk = ''; N.act = ''; BUY.open = false; buyRender();
  N.bombG = N.mode === 'bomb' ? bombMesh() : null; if (N.bombG) levelGroup.add(N.bombG);
  mpSpawnMe(sp, N.team);
  setState_('play'); hideOv(); requestLock(); audio(); setLast(performance.now());
  $('#objTitle').textContent = `${rndOn() ? 'Випадкова зброя' : isFfa() ? 'Кожен сам за себе' : N.mode === 'bomb' ? 'Підрив' : 'Командний бій'} · ${(MP_MAPS[N.map] || MP_MAPS.office).name} · кімната ${N.room}`;
  updateHpHud(); updateAmmoHud();
  if (N.mode === 'bomb') { feed('Підрив: раунди до 8 перемог. B: закупівля, E: закласти або знешкодити бомбу'); return; }
  toast(rndOn() ? `Випадкова зброя: міняється кожні 45 секунд. Перемога за ${N.goal}` : isFfa() ? `Кожен сам за себе: перемагає той, хто першим набере ${N.goal}` : `Ти в команді ${TEAM_NAME[N.team]}`, 2.6);
  feed(`Кімната ${N.room}. Tab: таблиця рахунку`);
}
function mpMsg(m) {
  const rp = m.id != null ? N.players.get(m.id) : null;
  switch (m.t) {
    case 'hello':
      N.lifts = [0, 0]; N.lastKillT = -9;
      N.id = m.id; N.team = m.team; N.mode = m.mode === 'ffa' ? 'ffa' : 'team'; N.verWarned = false; N.score = m.score; N.goal = m.goal; N.endsAt = m.endsAt; N.skew = m.now - Date.now(); N.phase = m.phase; N.k = 0; N.d = 0;
      try { history.replaceState(null, '', location.pathname + '?room=' + N.room); } catch (e) {}
      N.round = null; N.bomb = null; N.money = 0; N.armor = 0; N.helmet = false; N.kit = false; N.mode = m.mode === 'ffa' || m.mode === 'bomb' ? m.mode : 'team'; N.map = MP_MAPS[m.map] ? m.map : 'office';
      N.host = m.host || 0; N.bots = m.bots || 0;
      if (m.players.length && (m.map !== N.wantMap || m.mode !== N.wantMode)) setTimeout(() => toast(`Кімната вже грає: ${MP_MAPS[N.map].name}, ${N.mode === 'bomb' ? 'закладка бомби' : N.mode === 'ffa' ? (rndOn() ? 'випадкова зброя' : 'кожен сам за себе') : 'команда на команду'}`, 3.5), 600); // joined a running room: its own map and mode
      mpEnter(m.sp); m.players.forEach(mpAdd); if (isHost()) nbAdoptAll();
      if (m.round) { roundMsg({ r: m.round }); if (m.round.phase !== 'warm') { const me = m.players.find((p) => p.id === N.id); if (me && !me.alive) { P.alive = false; P.hp = 0; updateHpHud(); toast('Раунд уже триває: ти зайдеш у наступному', 3); } else siteMarks(); } else toast('Розминка: раунди почнуться, щойно в обох командах буде хоча б по гравцю', 3.2); }
      if (N.players.size === 0) setTimeout(() => { if (mpOn() && N.players.size === 0) toast('Поки ти сам. Надішли друзям посилання на цю кімнату', 3.5); }, 2500);
      break;
    case 'join': mpAdd(m.p); if (!m.p.bot) setTimeout(trapShare, 900); if (!m.p.bot && isHost()) N.liftSay = true; if (m.p.bot && isHost() && m.p.alive) nbSpawn(m.p.id, (Math.random() * 4) | 0, m.p.team); feed(isFfa() ? `${m.p.name} увійшов у бій` : `${m.p.name} грає за ${TEAM_NAME[m.p.team]}`); break;
    case 'leave': if (rp) feed(`${rp.name} вийшов`); mpRemove(m.id); NB.delete(m.id); trapClear(m.id); break;
    case 'host': N.host = m.id; if (isHost()) { nbAdoptAll(); toast('Тепер ботами керує твій браузер', 2.4); } else NB.clear(); break;
    case 'bots': N.bots = m.n; break;
    case 's': if (rp) { if (rp.deathP && performance.now() - rp.spawnT < 1200 && Math.hypot(m.v[0] - rp.deathP.x, m.v[1] - rp.deathP.z) < 1.2) break; mpPush(rp, m.v); } break; // a late packet from where they died, sent before the respawn
    case 'f':
      if (rp && isHost() && !NB.has(rp.id) && m.a && m.w < 13) nbHear(m.a[0], m.a[2], rp.id);
      if (rp && m.w === 16 && m.a[1] === 122) { if (m.a[0] === 0 || m.a[0] === 1) liftGo(m.a[0], m.a[2] ? 1 : 0, false, !!m.b[0]); break; }
      if (rp && m.w === 16 && m.a[1] >= 130) { netThrow(rp.id, m.a, m.b); break; }
      if (rp && m.w === 16 && m.a[1] >= 119) { const pk = L.pickups.find((q) => q.special && Math.hypot(q.x - m.a[0], q.z - m.a[2]) < .6); if (pk) { if (m.a[1] < 120.5) { pk.taken = true; pk.mine = false; pk.holder = rp.id; pk.back = L.time + 90; if (pk.mesh) pk.mesh.visible = false; } else { pk.holder = 0; pk.back = Math.min(pk.back || 1e9, L.time + 20); } } break; }
      if (rp && m.w === 16 && m.a[1] >= 40) { flameJet(new V3(m.a[0], m.a[1] - 50, m.a[2]), new V3(m.b[0], m.b[1], m.b[2]), rp); break; }
      if (rp && m.w === 16) { sprayExt(new V3(m.a[0], m.a[1], m.a[2]), new V3(m.b[0], m.b[1], m.b[2]), false); break; }
      if (rp && (m.w === 17 || m.w === 18)) { addTrap(m.w === 17 ? 'mine' : 'trip', new V3(m.a[0], m.a[1], m.a[2]), new V3(m.b[0], m.b[1], m.b[2]), false, rp.id, rp.team); break; }
      if (m.w === 19) { const j = (L.traps || []).findIndex((q) => !q.own && q.owner === m.id && Math.hypot(q.a.x - m.a[0], q.a.z - m.a[2]) < .3); if (j >= 0) trapRemove(j); detonate('frag', new V3(m.b[0], m.b[1], m.b[2]), false); break; }
      if (rp && m.w >= 13) { dropGhost(rp.id); detonate(NADE_ORDER[m.w - 13] || 'frag', new V3(m.b[0], m.b[1], m.b[2]), false); break; }
      if (rp) {
        rp.firedT = L.time; if (foe(rp)) rp.seenT = L.time;
        const a = new V3(m.a[0], m.a[1], m.a[2]), b = new V3(m.b[0], m.b[1], m.b[2]); tracer(a, b); { const dl = b.distanceTo(a); if (dl > .01) glassAlong(a, b.clone().sub(a).divideScalar(dl), dl); }
        const dx = a.x - P.pos.x, dz = a.z - P.pos.z, dist = Math.hypot(dx, dz), pan = Math.sin(angDiff(P.yaw, Math.atan2(-dx, -dz)) * -1);
        SFX.bot(dist, pan, m.w);
      }
      break;
    case 'hp': if (m.id === N.id) { if (m.ar !== undefined) N.armor = m.ar; mpHurt(m.hp, m.by); } else if (rp) { rp.hp = m.hp; rp.lastBy = m.by; } break;
    case 'kill': {
      N.score = m.score;
      const kn = m.by === N.id ? 'Ти' : m.by === 0 ? 'Бомба' : (N.players.get(m.by) || {}).name || '?', vn = m.id === N.id ? 'тебе' : (rp || {}).name || '?';
      const killer = N.players.get(m.by); if (killer) killer.k = m.k;
      { const kp2 = N.players.get(m.by), vp2 = N.players.get(m.id), tq = (p, mine) => (mine ? N.team : p && p.team) === 'n' ? 'n' : 'q';
        const gk = m.by === N.id ? (WEAPONS[P.w].melee ? 'knife' : GUN_ICON[WEAPONS[P.w].id] || 'rifle') : m.by === 0 ? 'frag' : kp2 && kp2.w != null ? GUN_ICON[GUN_CODES[kp2.w]] || 'rifle' : 'rifle';
        feedKill(m.by === N.id ? PNAME() : kn, tq(kp2, m.by === N.id), gk, m.id === N.id ? PNAME() : vn, tq(vp2, m.id === N.id), m.head, m.by === N.id || m.id === N.id); }
      if (m.by === N.id) { N.k = m.k; L.kills++; if (!bombOn()) L.money += 300; if (m.head) L.heads++; SFX.kill(); N.streak = L.time - (N.lastKillT || -9) < 4 ? (N.streak || 1) + 1 : 1; N.lastKillT = L.time; if (N.streak === 2) voice('multi_kill'); }
      if (m.id === N.id) { N.d = m.d; P.alive = false; P.hp = 0; input.fire = false; N.armor = 0; N.helmet = false; N.kit = false; P.hasPrim = false; if (BUY.open) buyToggle(false); updateHpHud(); toast(bombOn() ? `${m.by === 0 ? 'Тебе накрило вибухом' : 'Тебе знешкодив ' + kn}. Чекай наступного раунду` : `Тебе знешкодив ${kn}. Відродження через 3 с`, 2.6); }
      else if (rp) { rp.alive = false; rp.d = m.d; rp.deadT = L.time; rp.deathP = rp.pos.clone(); playAnim(rp.unit, 'Death', .1); const bm = L.boom && L.time - L.boom.t < .6 && L.boom.pos.distanceTo(rp.pos) < 6.6 ? L.boom.pos : null, bp = bm && blastPush(bm, bm.distanceTo(rp.pos), 6.5), kp = bm || (m.by === N.id ? P.pos : killer && killer.pos); rp.unit.dieHead = !!m.head; rp.unit.diePush = bp ? bp.push : 0; rp.unit.dieUp = bp ? bp.up : 0; if (rp.unit.o) deathFrom(rp.unit, kp ? kp.x : null, kp ? kp.z : null); }
      if (isHost() && (NB.get(m.id) || NB.get(m.by))) nbLearn(m);
      { const nb = NB.get(m.id); if (nb) { nb.alive = false; nb.act = ''; } }
      break;
    }
    case 'spawn':
      if (m.id === N.id) mpSpawnMe(m.sp, m.team);
      else if (rp) { rp.alive = true; rp.hp = 100; rp.team = m.team; mpSkin(rp); rp.buf.length = 0; rp.spawnT = performance.now(); rp.unit.o.visible = false; playAnim(rp.unit, 'Idle', 0); if (rp.bot && isHost()) nbSpawn(m.id, m.sp, m.team); }
      break;
    case 'team':
      if (m.id === N.id) { N.team = m.team; P.alive = false; toast(`Перехід у команду ${TEAM_NAME[m.team]}`, 2); }
      else if (rp) { rp.team = m.team; rp.alive = false; mpSkin(rp); feed(`${rp.name} перейшов у ${TEAM_NAME[m.team]}`); const nb = NB.get(m.id); if (nb) { nb.alive = false; nb.team = m.team; } }
      break;
    case 'end': N.phase = 'end'; N.score = m.score; m.board.forEach((p) => { if (p.id === N.id) { N.k = p.k; N.d = p.d; } else { const r = N.players.get(p.id); if (r) { r.k = p.k; r.d = p.d; } } }); mpEndScreen(m.winner); break;
    case 'start':
      N.phase = 'play'; N.score = m.score; N.endsAt = m.endsAt; N.skew = m.now - Date.now(); N.k = 0; N.d = 0;
      m.players.forEach((p) => { const r = N.players.get(p.id); if (r) { r.k = 0; r.d = 0; r.alive = true; } });
      L.kills = 0; L.heads = 0; L.shots = 0; L.hits = 0;
      if (state === 'mpend') { setState_('play'); hideOv(); requestLock(); setLast(performance.now()); }
      mpSpawnMe(m.sp, N.team); toast('Новий бій!', 1.8);
      if (m.round) { N.round = m.round; N.money = m.round.money; bombSet(m.round.bomb); }
      break;
    case 'round': roundMsg(m); break;
    case 'rlist': m.players.forEach((p) => { if (p.id === N.id) return; const r = N.players.get(p.id); if (!r) return mpAdd(p); r.alive = p.alive; r.hp = p.hp; r.k = p.k; r.d = p.d; if (r.alive && r.unit) { r.buf.length = 0; r.unit.o.visible = false; playAnim(r.unit, 'Idle', 0); } }); break;
    case 'buy': buyApply(m); break;
    case 'money': N.money = m.money; if (BUY.open) buyRender(); break;
    case 'bomb': {
      const old = N.bomb || {}; bombSet(m.b);
      if (m.b.state === 'exploded') bombBoom();
      else if (m.b.state === 'defused') { SFX.pick(); feed(`${m.by === N.id ? 'Ти' : (N.players.get(m.by) || {}).name || '?'} знешкодив бомбу`); }
      else if (m.b.state === 'dropped' && old.state === 'carried') { if (N.round && N.team === N.round.atk) feed('Бомбу впущено: підбери її'); }
      else if (m.b.state === 'carried' && m.b.carrier === N.id) toast('Ти підібрав бомбу', 1.6);
      break;
    }
    case 'act': { const nb = NB.get(m.id); if (nb && m.a !== 'stop' && nb.act === m.a) nb.actOk = true; }
      if (rp && m.a !== 'stop') feed(`${rp.name} ${m.a === 'plant' ? 'закладає бомбу' : 'знешкоджує бомбу'}`); break;
    case 'pong': N.ping = Math.max(1, Math.round(performance.now() - m.c)); break;
    case 'pg': { const r = N.players.get(m.id); if (r) r.ping = m.p; break; }
    case 'msg': toast(m.text, 2.4); break;
    case 'full': N.full = true; break;
  }
}
const plural = (n, one, few, many) => { const m = n % 100, k = n % 10; return m > 10 && m < 20 ? many : k === 1 ? one : k > 1 && k < 5 ? few : many; };
function mpRooms() { // public room list from the server (null when the server is older or unreachable)
  return fetch(NET_URL.replace(/^ws/, 'http') + '/rooms', { cache: 'no-store' }).then((r) => r.ok ? r.json() : null).then((d) => d && Array.isArray(d.rooms) ? d : null).catch(() => null);
}
const quickRoom = (n) => N.wantRnd ? 'RND' + String(Math.max(0, MP_MAP_IDS.indexOf(N.wantMap))).padStart(2, '0') + n : 'MG' + ({ ffa: 'F', bomb: 'B' }[N.wantMode] || 'T') + String(Math.max(0, MP_MAP_IDS.indexOf(N.wantMap))).padStart(2, '0') + n; // quick play: one line of rooms per mode and map, so the chosen map is always the one that loads
function mpConnect(room, quick) {
  if (!READY) return whenReady(() => mpConnect(room, quick));
  mpClose(); if (RND_ROOM.test(room)) N.wantMode = 'ffa';
  N.room = room; N.closing = false; N.full = false; N.quick = quick || 0; N.phase = 'play';
  const st = $('#mpStatus'); if (st) st.textContent = `Підключення до кімнати ${room}...`;
  let ws;
  try { ws = new WebSocket(`${NET_URL}/room/${room}?name=${encodeURIComponent(N.name)}&team=${N.want}&mode=${N.wantMode}&map=${N.wantMap}&bots=${N.wantBots}&ver=${CLIENT_VER}`); }
  catch (e) { if (st) st.textContent = 'Не вдалося підключитися до сервера'; return; }
  N.ws = ws;
  ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch (_) { return; } mpMsg(m); };
  ws.onclose = () => {
    if (N.ws !== ws) return; N.ws = null;
    if (N.full) { if (N.quick && N.quick < 6) return mpConnect(quickRoom(N.quick + 1), N.quick + 1); const s2 = $('#mpStatus'); if (s2) s2.textContent = `Кімната ${room} заповнена (10 гравців). Спробуй іншу.`; return; }
    if (!N.closing) mpLost();
  };
  ws.onerror = () => { const s2 = $('#mpStatus'); if (s2 && state === 'mpmenu') s2.textContent = 'Сервер не відповідає. Перевір інтернет і спробуй ще раз.'; };
}
function mpClose() {
  BUY.open = false; const bm = $('#buyMenu'); if (bm) bm.classList.remove('on');
  if (N.ws) { N.closing = true; try { N.ws.close(); } catch (e) {} }
  N.ws = null; N.players.clear();
}
function mpLost() {
  setState_('result'); if (document.pointerLockElement) document.exitPointerLock();
  showOv(`<div class="eyebrow" style="color:var(--red)">Онлайн</div><h2>З'єднання втрачено</h2><p>Сервер або інтернет перестав відповідати. Можна підключитися до тієї ж кімнати ще раз.</p>
  <div class="row"><button class="btn" id="bRecon">Підключитися знову</button><button class="btn ghost" id="bMenu">Меню</button></div>`);
  $('#bRecon').onclick = () => mpConnect(N.room); $('#bMenu').onclick = () => menu();
}
function mpBoardHtml() {
  const rows = [{ id: N.id, name: N.name, team: N.team, k: N.k, d: N.d, ping: N.ping, me: true, eq: P.alive ? wIcon(WEAPONS[P.w]) : '', dead: !P.alive }, ...[...N.players.values()].map((r) => ({ id: r.id, name: r.name, team: r.team, k: r.k, d: r.d, ping: r.ping, bot: r.bot, dead: r.alive === false, eq: r.alive !== false && r.unit && r.unit.wi >= 0 ? icon(GUN_ICON[GUN_CODES[r.unit.wi]] || 'rifle') : '' }))];
  const kd = (r) => ((r.d ? r.k / r.d : r.k) || 0).toFixed(1), tr = (r, pre) => `<tr class="${r.me ? 'me' : ''}${r.dead ? ' dead' : ''}"><td class="x">${r.dead ? '✕' : ''}</td><td>${pre || ''}${esc(r.name)}${r.me ? ' (ти)' : ''}</td><td class="eq">${r.eq || ''}</td><td class="n">${r.k}</td><td class="n">${r.d}</td><td class="kd">${kd(r)}</td><td class="pg">${r.bot ? '<span class="off">бот</span>' : r.ping ? `<b class="${r.ping < 80 ? 'g' : r.ping < 160 ? 'm' : 'b'}">${r.ping}</b> мс` : '<span class="off">…</span>'}</td></tr>`, hd = (t, c, pad) => `<tr><th></th><th class="${c}"${pad}>${t}</th><th${pad}>Спорядження</th><th class="n"${pad}>Вбивства</th><th class="n"${pad}>Смерті</th><th class="kd"${pad}>K/D</th><th class="pg"${pad}>Пінг</th></tr>`;
  if (isFfa()) {
    const all = rows.sort((a, b) => b.k - a.k || a.d - b.d).map((r, i) => tr(r, `${i + 1}. `)).join('');
    return `<div class="lab">Кімната ${esc(N.room)} · кожен сам за себе · до ${N.goal} · ${fmt((N.endsAt - serverNow()) / 1000)}</div>
  <table style="margin-top:8px">${hd('Гравець', 'tn', '')}${all}</table>`;
  }
  const tbl = (t) => rows.filter((r) => r.team === t).sort((a, b) => b.k - a.k || a.d - b.d).map((r) => tr(r)).join('') || '<tr><td></td><td class="small" colspan="6">нікого</td></tr>', alive = (t) => rows.filter((r) => r.team === t && !r.dead).length + '/' + rows.filter((r) => r.team === t).length;
  return `<div class="lab">Кімната ${esc(N.room)} · ${N.mode === 'bomb' ? `підрив · раунд ${N.round ? N.round.n : 0} · до 8 перемог` : `бій до ${N.goal} · ${fmt((N.endsAt - serverNow()) / 1000)}`}</div>
  <div id="score"><span class="tq">MGROUP SWAT ${N.score.q}</span> : <span class="tn">${N.score.n} MGROUP Terrorist</span></div>
  <table style="margin-top:8px">${hd(`MGROUP SWAT · живих ${alive('q')}`, 'tq', '')}${tbl('q')}
  ${hd(`MGROUP Terrorist · живих ${alive('n')}`, 'tn', ' style="padding-top:12px"')}${tbl('n')}</table>`;
}
function mpEndScreen(winner) {
  voice(winner === 'draw' ? 'tie' : (isFfa() ? winner === N.id : winner === N.team) ? 'you_win' : 'you_lose');
  setState_('mpend'); input.fire = false; if (document.pointerLockElement) document.exitPointerLock();
  const wn = isFfa() && winner !== 'draw' ? (winner === N.id ? null : (N.players.get(winner) || {}).name || 'Суперник') : '';
  const title = isFfa() ? (winner === 'draw' ? 'Нічия' : wn === null ? 'Перемога! Ти найкращий у цьому бою' : `${esc(wn)} виграв цей бій`) : winner === 'draw' ? 'Нічия' : winner === N.team ? `Перемога! ${TEAM_NAME[winner]} виграли бій` : `${TEAM_NAME[winner]} виграли цей бій`;
  showOv(`<div class="eyebrow">Бій завершено</div><h2>${title}</h2>${mpBoardHtml()}
  <p class="small" style="margin-top:12px">Наступний бій почнеться автоматично через 10 секунд.</p>
  <div class="row"><button class="btn ghost" id="bLeave">Вийти з бою</button></div>`);
  $('#bLeave').onclick = () => menu();
}
function mpPause() {
  setState_('pause'); input.fire = false;
  const link = location.origin + location.pathname + '?room=' + N.room, other = N.team === 'q' ? 'n' : 'q';
  showOv(`<div class="eyebrow">Онлайн · бій триває</div><h2>Кімната ${esc(N.room)}</h2>
  <p>${isFfa() ? (rndOn() ? 'Режим: випадкова зброя, кожен сам за себе.' : 'Режим: кожен сам за себе.') : `Ти в команді <b class="${N.team === 'q' ? 'tq' : 'tn'}">${TEAM_NAME[N.team]}</b>.`} Поки це меню відкрите, твій боєць стоїть на місці, тож краще повернутися швидко.</p>
  ${mpBoardHtml()}
  ${isHost() && N.bots ? (() => { const B = nbBrain(), r = B.roles, f = (k) => `${r[k][0]}/${r[k][1]}`; return `<p class="small" style="margin-top:10px">Досвід ботів на цій карті: вбивств ${B.bk}, втрат ${B.hk}; автомат ${f('rifle')}, снайпер ${f('sniper')}, ніж ${f('knife')} (вбивства/смерті). Запам'ятали небезпечних точок: ${nbHotSpots().length}. Влучність зараз ${Math.round(B.acc * 100)}%.</p>`; })() : ''}
  ${isHost() ? `<label class="fld" style="margin-top:12px">Боти в кімнаті (керує твій браузер)<select id="pBots"><option value="0">Вимкнено</option>${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<option value="${n}"${N.bots === n ? ' selected' : ''}>${n}</option>`).join('')}</select></label>` : ''}
  <label class="fld" style="margin-top:12px">Посилання для друзів<input id="mpLink" readonly value="${esc(link)}"></label>
  <div class="row"><button class="btn" id="bRes">Продовжити</button><button class="btn ghost" id="bCopy">Копіювати посилання</button>${isFfa() ? '' : `<button class="btn ghost" id="bTeam">Перейти в ${TEAM_NAME[other]}</button>`}<button class="btn ghost" id="bSettings">Налаштування</button>${N.mode === 'bomb' ? '<button class="btn ghost" id="bRules">Правила</button>' : ''}<button class="btn ghost" id="bLeave">Вийти з бою</button></div>`);
  if ($('#bRules')) $('#bRules').onclick = () => mpRules(() => mpPause());
  $('#bSettings').onclick = () => settingsScreen(() => mpPause());
  if ($('#pBots')) $('#pBots').onchange = (e) => { const n = clamp(+e.target.value || 0, 0, 9); N.bots = n; save.bots = n; persist(); mpSend({ t: 'bots', n }); };
  $('#bRes').onclick = () => { setState_('play'); hideOv(); requestLock(); setLast(performance.now()); };
  $('#bCopy').onclick = () => { const i = $('#mpLink'); i.select(); try { navigator.clipboard.writeText(link); } catch (e) { document.execCommand('copy'); } $('#bCopy').textContent = 'Скопійовано'; };
  if ($('#bTeam')) $('#bTeam').onclick = () => { mpSend({ t: 'team', team: other }); setState_('play'); hideOv(); requestLock(); setLast(performance.now()); };
  $('#bLeave').onclick = () => menu();
}
function mpRulesHtml() {
  return `<div class="eyebrow">Онлайн · Підрив</div><h2>Правила</h2><div class="rules">
  <h3>Команди й мета</h3><ul>
  <li><b class="tn">MGROUP Terrorist</b> атакують: несуть бомбу й закладають її на точці <b>A</b> або <b>B</b> (жовті кільця й літери в половині карти MGROUP SWAT, позначені на радарі).</li>
  <li><b class="tq">MGROUP SWAT</b> захищають: не дають закласти бомбу або знешкоджують її.</li>
  <li>Бомбу на старті раунду отримує випадковий атакувальник. Якщо його вбили, бомба падає, і її може підібрати інший атакувальник, просто підійшовши.</li></ul>
  <h3>Хто виграє раунд</h3><ul>
  <li>Атака: усіх захисників знешкоджено або бомба вибухнула (вибух ранить усіх у радіусі 14 м).</li>
  <li>Захист: усіх атакувальників знешкоджено до закладки, час раунду вийшов без закладки або бомбу знешкоджено.</li>
  <li>Якщо бомбу заклали, вбивство всіх атакувальників раунд не завершує: її треба знешкодити.</li></ul>
  <h3>Час</h3><ul>
  <li>Закупівля: 12 с на старті раунду, рухатися й стріляти не можна.</li>
  <li>Раунд: 1:55. Бомба після закладки: 40 с до вибуху.</li>
  <li>Закласти: утримуй <b>E</b> на точці 3 с. Знешкодити: утримуй <b>E</b> біля бомби 6 с, з набором сапера 3,5 с. Відпустиш E, і прогрес скинеться.</li></ul>
  <h3>Матч</h3><ul>
  <li>Відродження в раунді немає: загиблий чекає наступного раунду.</li>
  <li>Після 7 раундів команди міняються сторонами, гроші й спорядження обнуляються.</li>
  <li>Перемагає команда, що першою виграє 8 раундів. Рівний рахунок після 15 раундів дає нічию.</li>
  <li>Поки в одній із команд немає гравців, триває розминка з відродженням.</li></ul>
  <h3>Гроші</h3><ul>
  <li>Старт і зміна сторін: $800. Перемога в раунді: $3250.</li>
  <li>Програш: $1400, і на $500 більше за кожен наступний програш поспіль, до $3400. Якщо атака програла, але заклала бомбу: ще +$800 кожному.</li>
  <li>Вбивство: $300; ножем $1500; з дробовика $900; з пістолета-кулемета $600; зі снайперської гвинтівки $100.</li>
  <li>Закласти або знешкодити бомбу: +$300. Максимум на рахунку $16000.</li></ul>
  <h3>Закупівля (клавіша B)</h3><ul>
  <li>Під час закупівлі й ще 15 с після старту раунду.</li>
  <li>Револьвер $600, пістолети-кулемети $1050–1500, дробовики $1050–2000, M4A1 $2700, кулемет $5200, снайперська гвинтівка $4750.</li>
  <li>Бронежилет $650, з шоломом $1000 (шолом до наявного бронежилета $350), набір сапера $400 (лише захист).</li>
  <li>Гранати: осколкова $300 (до 1), світлошумова $200 (до 2), димова $300 (до 1). Міна $400 і розтяжка $350 (до 2 кожної).</li>
  <li>Бронежилет поглинає половину шкоди в тулуб, у голову захищає лише з шоломом.</li>
  <li>Хто вижив, зберігає зброю, набої й гранати. Загиблий починає з пістолетом і ножем, без броні.</li></ul>
  </div>`;
}
function mpRules(back) {
  showOv(mpRulesHtml() + '<div class="row"><button class="btn" id="bRulesBack">Назад</button></div>');
  $('#bRulesBack').onclick = back;
}
function mpScreen(room) {
  mpClose(); setState_('mpmenu'); if (document.pointerLockElement) document.exitPointerLock();
  const nm = save.nick || ('MG-' + (100 + Math.random() * 900 | 0));
  const EMB = ['#40D0FF', '#ffc24b', '#ff6b7a', '#7dffb0', '#b59bff', '#ff9b5a'];
  showOv(`<div class="lbHead"><div><div class="eyebrow">Онлайн · до 10 гравців у кімнаті</div><h2>Бій онлайн</h2></div><div class="lbOn" id="rmOnline"></div></div>
  <div class="modeTabs" role="tablist">${[['team', 'Командний бій'], ['ffa', 'Кожен сам за себе'], ['rnd', 'Випадкова зброя'], ['bomb', 'Підрив']].map(([k, t]) => `<button role="tab" data-m="${k}">${t}</button>`).join('')}</div>
  <p class="modeTip" id="modeTip"></p>
  <div class="maps tall" id="mapCards">${MP_MAP_IDS.map((k, i) => { const m = MP_MAPS[k]; return `<button class="mc" data-k="${k}" style="--emb:${EMB[i % EMB.length]}"><img alt="" loading="lazy" src="assets/img/maps/${k}.jpg"><i class="emb"><u>${esc(m.code || k[0].toUpperCase())}</u></i><b>${esc(m.name.replace(/ \(етап \d+\)/, ''))}</b><span>${m.lv != null ? 'карта кампанії' : m.fresh ? 'нова карта' : 'онлайн-карта'}</span></button>`; }).join('')}</div>
  <div class="lbGrid">
    <section><div class="lab">Відкриті кімнати</div><div class="rooms" id="rmList"><div class="none">Шукаю кімнати...</div></div></section>
    <section class="lbSet"><div class="lab">Твій бій</div><div class="grid2">
      <label class="fld">Нікнейм<input id="mpName" maxlength="16" value="${esc(nm)}" autocomplete="nickname"></label>
      <label class="fld">Команда<select id="mpTeam"><option value="auto">За балансом</option><option value="q">MGROUP SWAT</option><option value="n">MGROUP Terrorist</option></select></label>
      <label class="fld">Боти<select id="mpBots"><option value="0">Без ботів</option>${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<option value="${n}">${n}</option>`).join('')}</select></label>
      <label class="fld">Зброя на карті<select id="mpLoot"><option value="1">${LOOT.length + SPECIAL.length} видів</option><option value="0">Без зброї</option></select></label>
      <label class="fld">Код кімнати<input id="mpRoom" maxlength="8" placeholder="MG42" value="${esc(room || '')}" autocapitalize="characters"></label>
      <div class="fld">&nbsp;<button class="btn ghost" id="bJoin">Увійти за кодом</button></div>
      <select id="mpMap" hidden class="cycd">${MP_MAP_IDS.map((k) => `<option value="${k}">${MP_MAPS[k].name}</option>`).join('')}</select>
      <select id="mpMode" hidden class="cycd"><option value="team">Командний бій</option><option value="ffa">Кожен сам за себе</option><option value="rnd">Випадкова зброя</option><option value="bomb">Підрив</option></select>
    </div></section>
  </div>
  <div class="status" id="mpStatus" role="status" aria-live="polite"></div>
  <div class="lbFoot"><button class="btn ghost" id="bBack">Назад</button><button class="btn ghost" id="bRules">Правила</button><button class="btn ghost" id="bNew">Нова кімната для друзів</button><button class="btn lbGo" id="bQuick">${room ? 'Увійти в ' + esc(room) : 'Грати'}</button></div>`);
  ov.classList.add('wide');
  const TIP = { team: '<b class="tq">MGROUP SWAT</b> проти <b class="tn">MGROUP Terrorist</b>. Перемагає команда, що першою набере 50 знешкоджень; бій до 15 хвилин, відродження через 3 с.', ffa: 'Усі проти всіх. Перемагає той, хто першим набере 30 знешкоджень; бій до 15 хвилин, відродження через 3 с.', rnd: 'Усі проти всіх, а зброю обирає гра: вона міняється кожні 45 секунд і після кожного відродження. На карті зброї немає. Перемагає той, хто першим набере 30 знешкоджень.', bomb: 'Раунди без відродження й закупівля (клавіша B). <b class="tn">MGROUP Terrorist</b> закладають бомбу на A або B, <b class="tq">MGROUP SWAT</b> захищають; після 7 раундів зміна сторін, до 8 перемог.' };
  $('#mpTeam').value = save.team || 'auto'; $('#mpMode').value = save.mode || 'team'; $('#mpMap').value = MP_MAPS[save.map] ? save.map : 'office'; const selMap = () => ovBox.querySelectorAll('.mc').forEach((b) => b.classList.toggle('sel', b.dataset.k === $('#mpMap').value)); ovBox.querySelectorAll('.mc').forEach((b) => { b.onclick = () => { $('#mpMap').value = b.dataset.k; selMap(); if (room) { room = ''; $('#mpRoom').value = ''; $('#bQuick').textContent = 'Грати'; } /* another map means another room, not the one from the link */ }; }); selMap(); { const sc = ovBox.querySelector('.mc.sel'); if (sc) setTimeout(() => sc.scrollIntoView({ block: 'nearest', inline: 'center' }), 50); } $('#mpBots').value = String(save.bots || 0); $('#mpLoot').value = save.loot === false ? '0' : '1';
  const syncMode = () => { const m = $('#mpMode').value; $('#mpTeam').disabled = m === 'ffa' || m === 'rnd'; $('#mpLoot').disabled = m === 'rnd'; $('#modeTip').innerHTML = TIP[m] + ' Карту, режим і ботів задає той, хто відкриває кімнату.'; ovBox.querySelectorAll('.modeTabs button').forEach((b) => { b.classList.toggle('on', b.dataset.m === m); b.setAttribute('aria-selected', b.dataset.m === m); }); }; $('#mpMode').onchange = syncMode; ovBox.querySelectorAll('.modeTabs button').forEach((b) => { b.onclick = () => { $('#mpMode').value = b.dataset.m; syncMode(); }; }); syncMode();
  const read = () => { N.name = ($('#mpName').value || '').replace(/[<>&"'`]/g, '').trim().slice(0, 16) || nm; N.want = $('#mpTeam').value; N.wantRnd = $('#mpMode').value === 'rnd'; N.wantMode = N.wantRnd ? 'ffa' : ['ffa', 'bomb'].includes($('#mpMode').value) ? $('#mpMode').value : 'team'; N.wantMap = MP_MAPS[$('#mpMap').value] ? $('#mpMap').value : 'office'; save.map = N.wantMap; N.wantBots = clamp(+$('#mpBots').value || 0, 0, 9); save.bots = N.wantBots; save.mode = N.wantRnd ? 'rnd' : N.wantMode; save.loot = $('#mpLoot').value === '1'; save.nick = N.name; save.team = N.want; persist(); audio(); };
  const code = () => ($('#mpRoom').value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  $('#bQuick').onclick = () => { read(); if (room) mpConnect(room); else mpConnect(quickRoom(1), 1); };
  $('#bJoin').onclick = () => { read(); const c = code(); if (c.length < 3) { $('#mpStatus').textContent = 'Введи код кімнати: від 3 до 8 латинських літер або цифр'; return; } mpConnect(c); };
  $('#bNew').onclick = () => { read(); const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let c = N.wantRnd ? 'RND' : 'M'; for (let i = 0; i < 4; i++) c += A[Math.random() * A.length | 0]; mpConnect(c); };
  $('#bRules').onclick = () => { read(); mpRules(() => mpScreen(room)); };
  const draw = (d) => { const box = $('#rmList'); if (!box) return;
    $('#rmOnline').innerHTML = d ? `<i></i>${d.online} онлайн · ${d.rooms.length} ${plural(d.rooms.length, 'кімната', 'кімнати', 'кімнат')}` : '';
    if (!d) { box.innerHTML = '<div class="none">Список кімнат недоступний. Можна зайти за кодом або почати швидку гру.</div>'; return; }
    if (!d.rooms.length) { box.innerHTML = '<div class="none">Зараз відкритих кімнат немає. Натисни «Грати» або створи свою, і вона з\'явиться тут для всіх.</div>'; return; }
    box.innerHTML = d.rooms.map((r) => { const left = Math.max(0, (r.endsAt || 0) - (r.now || d.now)) / 1000 | 0, mp = MP_MAPS[r.map];
      const st = r.mode === 'bomb' ? `раунд ${r.rn || 0} · ${r.wins ? r.wins.q + ':' + r.wins.n : '0:0'}` : r.mode === 'ffa' ? `до ${r.goal} · ${left / 60 | 0}:${String(left % 60).padStart(2, '0')}` : `${r.score.q}:${r.score.n} до ${r.goal} · ${left / 60 | 0}:${String(left % 60).padStart(2, '0')}`;
      const pl = (r.players || []).filter((p) => !p.b).map((p) => `<em class="${r.mode === 'ffa' ? '' : p.t === 'q' ? 'tq' : 'tn'}">${esc(p.n)}</em> ${p.k}/${p.d}`).join(' · ');
      return `<div class="rm"><b class="code">${esc(r.code)}</b><div class="mi">${esc(mp ? mp.name.replace(/ \(етап \d+\)/, '') : r.map)} · ${r.mode === 'bomb' ? 'Підрив' : r.mode === 'ffa' ? (RND_ROOM.test(r.code) ? 'Випадкова зброя' : 'Кожен сам за себе') : 'Командний бій'}<br><span>${r.phase === 'end' ? 'перерва між боями' : st}</span></div>
        <div class="cnt">${r.humans}/${r.max}<small>${r.bots ? '+ ботів ' + r.bots : 'гравців'}</small></div><button class="btn${r.humans >= r.max ? ' ghost' : ''}" data-c="${esc(r.code)}"${r.humans >= r.max ? ' disabled' : ''}>${r.humans >= r.max ? 'Повна' : 'Увійти'}</button>
        <div class="pl">${pl || 'гравці: лише боти'}</div></div>`; }).join('');
    box.querySelectorAll('button[data-c]').forEach((b) => { b.onclick = () => { read(); mpConnect(b.dataset.c); }; }); };
  const poll = () => { if (state !== 'mpmenu' || !$('#rmList')) return; mpRooms().then(draw); setTimeout(poll, 5000); }; poll();
  $('#bBack').onclick = () => { try { history.replaceState(null, '', location.pathname); } catch (e) {} menu(); };
}
export { BUY, DEFUSE_S, KIT_S, PLANT_S, PRICE, SITE, buyToggle, cash, defTeam, esc, mpBoardHtml, mpClose, mpPause, mpRooms, mpRules, mpScreen, mpSend, mpUpdate, serverNow, sitePos };
