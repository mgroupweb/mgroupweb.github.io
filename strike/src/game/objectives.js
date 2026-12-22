import '../bots/ai.js'; // keeps evaluation order
import { $, IS_TOUCH, KB, keyLabel, save } from '../core/config.js';
import { clamp } from '../core/math.js';
import { camera } from '../engine/renderer.js';
import { SFX } from '../engine/audio.js';
import { L, N, P, bombOn, input, isFfa, keys, levelGroup, mpOn, state } from '../core/state.js';
import { hAt } from '../physics/world.js';
import { adsFov, adsPose, vm } from '../weapons/viewmodel.js';
import { GUNS, SPECIAL, WEAPONS, equipGun, lootMesh } from '../weapons/catalog.js';
import { liftUse, spawnBot } from '../level/build.js';
import { setWeapon } from '../weapons/fire.js';
import { feed, toast, updateAmmoHud, updateHpHud } from '../ui/hud.js';
import { fail, win } from '../ui/screens.js';
import { esc, mpSend } from '../net/client.js';


/* ================= OBJECTIVES ================= */
let promptTxt = '';
function showPrompt(t) { promptTxt = KB.use === 'KeyE' ? t : t.replace(/\[E\]/g, '[' + keyLabel(KB.use) + ']'); }
function objectiveText() {
  if (L.def.mode === 'mp') { if (isFfa()) { const top = [...N.players.values()].reduce((a, r) => (r.k || 0) > a.k ? { k: r.k || 0, n: r.name } : a, { k: -1, n: '' }); return `Ти: ${N.k} · лідер: ${top.k > N.k ? esc(top.n) + ' ' + top.k : 'ти'} · до ${N.goal}`; } if (bombOn()) { const r = N.round, b = N.bomb || {}, ph = r.phase === 'buy' ? 'закупівля' : r.phase === 'planted' ? `бомба на ${b.site}` : r.phase === 'over' ? 'кінець раунду' : N.team === r.atk ? (b.carrier === N.id ? 'бомба в тебе' : 'атака') : 'захист A і B'; return `Раунд ${r.n} · MGROUP SWAT ${r.wins.q} : ${r.wins.n} MGROUP Terrorist · ${ph}`; } if (N.mode === 'bomb') return 'Розминка: чекаємо гравців в обох командах'; return `MGROUP SWAT ${N.score.q} : ${N.score.n} MGROUP Terrorist · до ${N.goal}`; }
  const m = L.def.mode, alive = L.bots.filter((b) => !b.dead).length;
  if (m === 'elim') return `${L.def.goal}: ${L.totalBots - alive} / ${L.totalBots}`;
  if (m === 'defuse') return L.bombs[0].done ? 'Бомбу знешкоджено' : `${L.def.goal} (позначка на радарі)`;
  if (m === 'rescue') return L.hostage.following ? 'Доведи Mia до зони евакуації (блакитне коло)' : (L.def.yard ? 'Знайди Mia в південно-західному куті складу' : 'Знайди Mia в дальній переговорці');
  if (m === 'hold') return `${L.def.goal}: ${Math.floor(L.holdT)} / ${L.def.hold} с`;
  if (m === 'final') { const left = L.bombs.filter((b) => !b.done).map((b) => b.label); return (left.length ? 'Бомби: ' + left.join(', ') : 'Бомби знешкоджено') + ' · ' + (L.boss && !L.boss.dead ? 'Kernel Panic активний' : 'Kernel Panic знешкоджено'); }
  return '';
}
function updateObjective(dt) {
  const m = L.def.mode; if (m === 'mp') return;
  if (L.timer) {
    if (!L.done) L.timer -= dt;
    if (L.timer <= 0 && !L.done) { L.timer = 0; SFX.boom(); $('#vig').style.boxShadow = 'inset 0 0 400px 200px rgba(255,180,80,.95)'; $('#vig').style.opacity = '1'; setTimeout(() => { $('#vig').style.opacity = '0'; $('#vig').style.boxShadow = ''; }, 700); fail('Бомба спрацювала', 'Час вийшов. Наступного разу йди до бомби одразу і знешкоджуй, коли поруч немає ворогів.'); return; }
  }
  // bombs
  L.defusing = false;
  let near = null;
  for (const b of L.bombs) {
    if (b.done) continue;
    b.led.visible = (L.time * (L.timer < 20 ? 4 : 1.5)) % 1 < .5;
    if (Math.hypot(P.pos.x - b.x, P.pos.z - b.z) < 1.6) near = b;
  }
  if (L.timer && L.bombs.some((b) => !b.done)) { L.beepT = (L.beepT || 0) - dt; if (L.beepT <= 0) { L.beepT = L.timer < 15 ? .35 : L.timer < 40 ? .8 : 1.6; const nb = L.bombs.find((b) => !b.done); if (Math.hypot(P.pos.x - nb.x, P.pos.z - nb.z) < 18) SFX.beep(); } }
  if (near && P.alive) {
    if (input.use || keys[KB.use]) {
      L.defusing = true; L.defuseP += dt;
      if (L.defuseP >= 5) { near.done = true; L.defuseP = 0; near.led.material.color.setHex(0x3dff8f); near.scr.material.color.setHex(0x3dff8f); near.ring.visible = false; near.led.visible = true; SFX.pick(); toast(`Бомбу ${L.def.mode === 'final' ? near.label + ' ' : ''}знешкоджено`, 1.8); }
    } else { L.defuseP = 0; showPrompt(IS_TOUCH ? 'Утримуй E, щоб знешкодити' : 'Утримуй [E], щоб знешкодити'); }
  } else L.defuseP = 0;
  // hold
  if (m === 'hold' && L.zone && !L.done) {
    const z = L.zone, inside = Math.hypot(P.pos.x - z.x, P.pos.z - z.z) < z.r;
    const contested = L.bots.some((b) => !b.dead && Math.hypot(b.pos.x - z.x, b.pos.z - z.z) < z.r);
    if (inside && !contested && P.alive) L.holdT += dt;
    z.ring.material.color.setHex(contested ? 0xff4d5e : inside ? 0x3dff8f : 0x40d0ff); z.disc.material.color.copy(z.ring.material.color);
    z.tip.visible = L.time % 1 < .5;
    L.holdState = inside ? (contested ? 'contested' : 'ok') : 'out';
    // waves
    L.waveT -= dt; const alive = L.bots.filter((b) => !b.dead).length;
    if (L.waveT <= 0 && alive < L.def.waveMax) {
      L.waveT = L.def.waveEvery; const s = L.spawns[(Math.random() * L.spawns.length) | 0];
      const nb = spawnBot(s.x, s.z, false); nb.state = 'hunt'; nb.lastSeen.set(z.x, 0, z.z); nb.lastSeenT = L.time;
    }
    if (L.holdT >= L.def.hold) win();
  }
  if (m === 'elim' && !L.done && L.bots.every((b) => b.dead)) win();
  if (m === 'defuse' && !L.done && L.bombs.every((b) => b.done)) win();
  if (m === 'final' && !L.done && L.bombs.every((b) => b.done) && L.boss && L.boss.dead) win();
}
function updateZoom(dt) {
  const w = WEAPONS[P.w], aim = state === 'play' && P.alive && w && !w.melee && !L.defusing && (input.zoom || input.tzoom) && P.reloading <= 0 && P.switching <= 0, want = aim && w.zoom ? 1 : 0, ads = aim && !w.zoom ? 1 : 0;
  P.zoom = (P.zoom || 0) + (want - (P.zoom || 0)) * Math.min(1, dt * 14);
  P.ads = clamp((P.ads || 0) + (ads ? dt : -dt) / (w && w.cls === 's' ? .14 : .19), 0, 1);
  const base = save.fov || 74, k = P.ads * P.ads * (3 - 2 * P.ads), fov = (base + ((w && w.zoom || 20) - base) * P.zoom) * (1 - k * (1 - (w ? adsFov(w) : 1)));
  if (Math.abs(camera.fov - fov) > .05) { camera.fov = fov; camera.updateProjectionMatrix(); }
  $('#xh').classList.toggle('ads', P.ads > .5 && !!adsPose(w));
  vm.visible = P.zoom < .6; $('#scope').classList.toggle('on', P.zoom > .6);
  // the hands are built for 74 deg: stretch them across the screen in x/y so a wider view never shows the cut sleeve
  const vk = Math.tan(base * Math.PI / 360) / Math.tan(74 * Math.PI / 360); if (Math.abs(vm.scale.x - vk) > .001) vm.scale.set(vk, vk, 1);
}
function updatePickups(dt) {
  if (!(input.use || keys[KB.use])) P.useLatch = false;
  if (L.lifts) liftUse();
  for (const p of L.pickups) {
    if (p.special && p.mine && (!P.alive || P.hasPrim === false || WEAPONS[0].id !== p.gun)) { p.mine = false; p.back = L.time + 20; if (mpOn() && P.alive) mpSend({ t: 'f', a: [p.x, 121, p.z], b: [0, 0, 0], w: 16 }); }
    if (p.special && p.holder && mpOn() && !(N.players.get(p.holder) || {}).alive) { p.holder = 0; p.back = Math.min(p.back || 1e9, L.time + 20); }
    if (p.taken) { if (!(p.back && L.time > p.back) || p.mine) continue; p.holder = 0; p.taken = false; p.mesh.visible = true; }
    if (!p.still) { p.mesh.rotation.y += dt * 1.5; p.mesh.position.y = .5 + hAt(p.x, p.z) + Math.sin(L.time * 3 + p.x) * .08; }
    if (p.type === 'gun') {
      if (!P.alive || Math.hypot(P.pos.x - p.x, P.pos.z - p.z) > 1.4) continue;
      const g = GUNS[p.gun], slot = g.cls === 's' ? 1 : 0;
      showPrompt(`${IS_TOUCH ? 'E' : '[E]'}: взяти ${g.name}${WEAPONS[slot].id !== p.gun ? '' : ' (набої)'}`);
      if (!((input.use || keys[KB.use]) && !P.useLatch)) continue;
      P.useLatch = true;
      if (WEAPONS[slot].id === p.gun && !(slot === 0 && P.hasPrim === false)) { const n = p.ammo ? p.ammo[0] + p.ammo[1] : g.mag * 2; P.reserve[slot] = Math.min(g.reserveMax, P.reserve[slot] + n); feed(`+${n} набоїв`); }
      else {
        const old = WEAPONS[slot].id, oldAmmo = [P.ammo[slot], P.reserve[slot]];
        equipGun(p.gun, p.ammo); setWeapon(slot); feed(`Підібрано: ${g.name}`);
        const hadPrim = slot === 1 || P.hasPrim !== false; if (slot === 0) P.hasPrim = true;
        if (g.special) { p.mine = true; feed(g.gl ? 'Гранатомет: один постріл, потім перезарядка' : 'Вогнемет: тримай вогонь, підпалює ціль на 10 с'); if (mpOn()) mpSend({ t: 'f', a: [p.x, 120, p.z], b: [0, 0, 0], w: 16 }); }
        if (old !== 'glock' && hadPrim && !SPECIAL.includes(old)) { const d = { x: P.pos.x + Math.sin(P.yaw) * -.6, z: P.pos.z + Math.cos(P.yaw) * -.6, type: 'gun', gun: old, dropped: true, ammo: oldAmmo }; const m = lootMesh(old); m.position.set(d.x, .5, d.z); levelGroup.add(m); d.mesh = m; L.pickups.push(d); }
      }
      p.taken = true; p.mesh.visible = false; SFX.pick(); updateAmmoHud(); if (L.def.mode === 'mp' && !p.dropped && !p.special) p.back = L.time + 30;
      continue;
    }
    if (Math.hypot(P.pos.x - p.x, P.pos.z - p.z) < 1) {
      if (p.type === 'ammo' && (P.reserve[0] < WEAPONS[0].reserveMax || P.gren.frag < 3)) { const add = Math.max(10, WEAPONS[0].mag * 2); P.reserve[0] = Math.min(WEAPONS[0].reserveMax, P.reserve[0] + add); if (P.gren.frag < 3) P.gren.frag++; p.taken = true; feed(`+${add} набоїв, +1 граната`); }
      if (p.type === 'ext' && (P.gren.ext || 0) < 2) { P.gren.ext = (P.gren.ext || 0) + 1; P.gsel = 'ext'; p.taken = true; feed('Вогнегасник: клавіша ' + keyLabel(KB.nade) + ', обдає білою хмарою'); if (L.def.mode !== 'mp') p.back = L.time + 30; }
      if (p.type === 'med' && P.hp < 100) { P.hp = Math.min(100, P.hp + 45); p.taken = true; feed('+45 здоров\'я'); updateHpHud(); }
      if (p.taken) { p.mesh.visible = false; SFX.pick(); updateAmmoHud(); if (L.def.mode === 'mp') p.back = L.time + 25; }
    }
  }
}
export function setPromptTxt(v) { return (promptTxt = v); }
export { objectiveText, promptTxt, showPrompt, updateObjective, updatePickups, updateZoom };
