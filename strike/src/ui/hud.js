import '../game/player.js'; // keeps evaluation order
import { $, KB, keyLabel, params, save } from '../core/config.js';
import { L, N, P, TEAM_NAME, bombOn, foe, fpsAvg, isFfa, keys, mpOn, solids } from '../core/state.js';
import { GUN_CODES, WEAPONS } from '../weapons/catalog.js';
import { curSpread } from '../weapons/fire.js';
import { NADES, NADE_KEY, NADE_ORDER } from '../weapons/explosives.js';
import { objectiveText, promptTxt, setPromptTxt } from '../game/objectives.js';
import { DEFUSE_S, KIT_S, PLANT_S, SITE, cash, esc, mpBoardHtml, serverNow, sitePos } from '../net/client.js';


/* ================= HUD ================= */
const radar = $('#radar'), rctx = radar.getContext('2d');
// weapon silhouettes for the slot list and the scoreboard (drawn for this game, viewBox 100x32)
const ICON = {
  rifle: 'M2 12L22 9h4V8h44v2h26v3H70l-2 2H56l-4 11h-6l2-10h-8l-3 6h-5l1-6h-7L6 22l-4-2z',
  pistol: 'M30 6h58v8H54l-2 2h-6l-2 12H32l4-14h-6zM46 16h6l-1 5h-6z',
  knife: 'M14 15q0-3 4-3l22 1V9h3v4l27-1q16-1 27-5-6 11-25 12H43v4h-3v-4l-22 1q-4 0-4-2z',
  shotgun: 'M2 13l22-3h6V9h66v3H62v3H44v-2h-8l-2 4h-6L6 21l-4-2z',
  sniper: 'M2 13l22-3h4V9h46v2h24v2H74l-2 2H46l-2 4h-6v-4H28L6 22l-4-2zM36 3h28v4H36zM42 7h3v2h-3zM55 7h3v2h-3z',
  smg: 'M14 11l6-2h54v2h14v3H70l-4 2h-8l-2 12h-6l2-12h-8l-2 6h-6l2-6H20l-6-2z',
  revolver: 'M28 7h62v5H56v5H46l-4 11H30l6-14h-8zM44 9h12v7H44z',
  frag: 'M45 8h10v4H45zM50 12c-10 0-12 8-10 13 2 5 18 5 20 0 2-5 0-13-10-13zM56 9l8-4 1 2-7 4z',
  smoke: 'M42 9h16v21H42zM45 5h10v4H45z',
  flash: 'M43 11h14v19H43zM46 6h8v5h-8zM57 12l7-4 1 2-7 4z',
  ext: 'M44 11q0-5 6-5t6 5v19H44zM48 2h6v4h-6zM54 3l10 3-1 2-9-3z',
  mine: 'M30 20h40v6H30zM34 16h32v4H34zM47 11h6v5h-6z',
  trip: 'M14 8h4v20h-4zM82 8h4v20h-4zM18 17h64v1H18zM20 14h8v8h-8z'
};
const GUN_ICON = { ak: 'rifle', glock: 'pistol', knife: 'knife', shotgun: 'shotgun', sawedoff: 'shotgun', double: 'shotgun', pump590: 'shotgun', autoshot: 'shotgun', sniper: 'sniper', smg: 'smg', smg2: 'smg', mp5: 'smg', revolver: 'revolver', lmg: 'rifle', m79: 'shotgun', flamer: 'rifle', ak74: 'rifle', minigun: 'rifle', makarov: 'pistol' };
const icon = (k) => `<svg viewBox="0 0 100 32" aria-hidden="true"><path d="${ICON[k] || ICON.rifle}"/></svg>`;
const wIcon = (w) => icon(w.melee ? 'knife' : GUN_ICON[w.id] || (w.cls === 's' ? 'pistol' : 'rifle'));
let slotsT = 0;
function showSlots(t) { slotsT = t || 2.6; const el = $('#slots'); if (!el || !L) return; el.classList.add('on');
  const row = (key, ic, cur, nm, cnt) => `<div class="sl${cur ? ' cur' : ''}">${ic}${cnt ? `<span class="cnt">×${cnt}</span>` : ''}<i>${key}</i></div>${cur && nm ? `<div class="nm">${esc(nm)}</div>` : ''}`;
  let h = '';
  if (P.hasPrim !== false) h += row(1, wIcon(WEAPONS[0]), P.w === 0, WEAPONS[0].name);
  h += row(2, wIcon(WEAPONS[1]), P.w === 1, WEAPONS[1].name) + row(3, icon('knife'), P.w === 2, WEAPONS[2].name);
  if (P.gren) NADE_ORDER.forEach((k, i) => { if (P.gren[k] > 0) h += row(KB[k] ? keyLabel(KB[k]) : NADE_KEY[k], icon(k), false, '', P.gren[k] > 1 ? P.gren[k] : 0); });
  el.innerHTML = h;
}
const MG_TEAM = ['Anzhela B.', 'Bohdan P.', 'Dmitriy R.', 'Iryna M.', 'Oleh S.', 'Oleksandr N.', 'Olha L.', 'Roman K.', 'Tetiana S.', 'Vita R.', 'Vitalii M.', 'Vladyslav H.', 'Yevhenii K.']; // Mgroup team: online bots carry their names
const NC_NAMES = ['Kernel', 'Patch', 'Cache', 'Daemon', 'Glitch', 'Proxy', 'Spoof', 'Hash', 'Byte', 'Script', 'Packet', 'Latch', 'Socket', 'Cookie', 'Buffer', 'Thread'];
function spBoardHtml() { // campaign scoreboard: you against Null Crew, kills / deaths / K/D and what each one carries
  const kd = (k, d) => (d ? k / d : k).toFixed(1), alive = L.bots.filter((b) => !b.dead).length;
  const me = `<tr class="me"><td class="x"></td><td>${esc(save.nick || 'Ти')} (ти)</td><td class="eq">${P.hasPrim !== false ? wIcon(WEAPONS[0]) : ''}${wIcon(WEAPONS[1])}</td><td class="n">${L.kills}</td><td class="n">${P.alive ? 0 : 1}</td><td class="kd">${kd(L.kills, P.alive ? 0 : 1)}</td></tr>`;
  const bots = L.bots.slice().sort((a, b) => (a.dead - b.dead) || (b.k || 0) - (a.k || 0)).map((b) => { const d = b.dead ? 1 : 0, g = b.r.wi >= 0 ? GUN_CODES[b.r.wi] : (b.r.wcls === 's' ? 'glock' : 'ak');
    return `<tr class="${b.dead ? 'dead' : ''}"><td class="x">${b.dead ? '✕' : ''}</td><td>${esc(b.name || 'MGROUP Terrorist')}</td><td class="eq">${b.dead ? '' : icon(GUN_ICON[g] || 'rifle')}</td><td class="n">${b.k || 0}</td><td class="n">${d}</td><td class="kd">${kd(b.k || 0, d)}</td></tr>`; }).join('');
  const th = (t, cls) => `<tr><th></th><th class="${cls}">${t}</th><th>Спорядження</th><th class="n">Вбивства</th><th class="n">Смерті</th><th class="kd">K/D</th></tr>`;
  return `<div class="bhead"><div class="lab">Етап ${L.idx + 1} · ${esc(L.def.name)}</div><b>${L.timer > 0 ? fmt(L.timer) : fmt(L.time)}</b></div>
  <table style="margin-top:8px">${th('MGROUP SWAT · живих 1/1', 'tq')}${me}<tr><td colspan="6" style="height:10px"></td></tr>${th(`MGROUP Terrorist · живих ${alive}/${L.bots.length}`, 'tn')}${bots}</table>`;
}
function updateAmmoHud() {
  const w = WEAPONS[P.w];
  $('#wName').textContent = w.name + (P.reloading > 0 ? ' · перезарядка' : '');
  $('#ammoVal').innerHTML = w.melee ? '<small>ближній бій</small>' : `${P.ammo[P.w]}<i></i><small>${P.reserve[P.w] === Infinity ? '∞' : P.reserve[P.w]}</small><svg viewBox="0 0 8 24"><path d="M4 0q4 3 4 8v14H0V8q0-5 4-8z"/></svg>`;
  if (P.gren) $('#grenHud').innerHTML = NADE_ORDER.filter((k) => k === 'frag' || k === 'smoke' || k === 'flash' || P.gren[k] > 0 || P.gsel === k).map((k) => `<span class="${P.gsel === k ? 'sel' : ''}">${NADES[k].short} <b>${P.gren[k]}</b></span>`).join(' · ');
  $('#pAmmo').classList.toggle('empty', P.ammo[P.w] === 0);
}
function updateHpHud() {
  $('#hpVal').textContent = Math.ceil(P.hp); $('#hpFill').style.width = P.hp + '%'; $('#pHp').classList.toggle('low', P.hp <= 30);
}
function hitMarker(head) { const h = $('#hitm'); h.classList.toggle('hs', !!head); h.classList.add('on'); clearTimeout(h._t); h._t = setTimeout(() => h.classList.remove('on'), 90); }
const PNAME = () => (mpOn() && N.name) || save.nick || 'Ти';
const HS_SVG = '<svg class="hs" viewBox="0 0 24 24"><path d="M12 2C7 2 4 5.5 4 10c0 2.6 1.2 4.4 3 5.6V20h3v-2h1v2h2v-2h1v2h3v-4.4c1.8-1.2 3-3 3-5.6 0-4.5-3-8-8-8zM8.5 9a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm7 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4z"/></svg>';
function feedKill(k, kt, gun, v, vt, head, me) { // killer, killer team (q/n), weapon icon key, victim, victim team
  const f = $('#feed'), d = document.createElement('div'); d.className = 'kf' + (me ? ' me' : '');
  d.innerHTML = `<span class="${kt}">${esc(k)}</span>${icon(gun)}${head ? HS_SVG : ''}<span class="${vt}">${esc(v)}</span>`;
  f.prepend(d); setTimeout(() => d.remove(), 6000); while (f.children.length > 5) f.lastChild.remove();
}
function feed(t) { const f = $('#feed'), d = document.createElement('div'); d.textContent = t; f.prepend(d); setTimeout(() => d.remove(), 4000); while (f.children.length > 5) f.lastChild.remove(); }
let toastTimer = 0; function toast(t, s) { const el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('on'), (s || 1.6) * 1000); }
const fmt = (t) => { t = Math.max(0, Math.ceil(t)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
let hudT = 0;
function updateTeamTag() { // top right: which side you are on (campaign: always SWAT)
  const el = $('#teamTag'); if (!el || !L) return;
  const ffa = L.def.mode === 'mp' && isFfa(), t = L.def.mode === 'mp' ? N.team : 'q', key = ffa ? 'ffa' : t;
  if (el.dataset.k === key) return; el.dataset.k = key;
  el.style.setProperty('--tc', ffa ? '#ffd166' : t === 'q' ? '#40d0ff' : '#ff6b78');
  el.querySelector('b').textContent = ffa ? 'сам за себе' : t === 'q' ? 'SWAT' : 'терорист';
  el.title = ffa ? 'Кожен сам за себе' : 'Твоя сторона: ' + TEAM_NAME[t];
}
function updateHud(dt) {
  hudT -= dt; updateTeamTag();
  // crosshair spread
  const w = WEAPONS[P.w], gap = save.xhDyn ? Math.min(60, 5 + (w.melee ? 0 : curSpread(w)) * 520) : 5;
  const xh = $('#xh').children; xh[0].style.top = (-gap - save.xhSize) + 'px'; xh[1].style.top = gap + 'px'; xh[2].style.left = (-gap - save.xhSize) + 'px'; xh[3].style.left = gap + 'px';
  // prompt / progress
  const pr = $('#prompt'); if (promptTxt) { pr.textContent = promptTxt; pr.classList.add('on'); } else pr.classList.remove('on'); setPromptTxt('');
  const pg = $('#prog');
  if (mpOn() && N.act) { pg.classList.add('on'); $('#progLab').textContent = N.act === 'plant' ? 'Закладання бомби...' : 'Знешкодження...'; $('#progBar').style.width = Math.min(100, N.actP / (N.act === 'plant' ? PLANT_S : N.kit ? KIT_S : DEFUSE_S) * 100) + '%'; }
  else if (L.freeing) { pg.classList.add('on'); $('#progLab').textContent = 'Звільнення заручниці...'; $('#progBar').style.width = Math.min(100, L.freeP / 2.2 * 100) + '%'; }
  else if (L.defusing) { pg.classList.add('on'); $('#progLab').textContent = 'Знешкодження...'; $('#progBar').style.width = (L.defuseP / 5 * 100) + '%'; }
  else if (!mpOn() && L.def.mode === 'hold') { pg.classList.add('on'); $('#progLab').textContent = L.holdState === 'ok' ? 'Передача патчу' : L.holdState === 'contested' ? 'Зону атакують: передача на паузі' : 'Повернись у зону антени'; $('#progBar').style.width = (L.holdT / L.def.hold * 100) + '%'; }
  else pg.classList.remove('on');
  pg.classList.toggle('txt', !mpOn() && L.def.mode === 'hold' && !L.freeing && !L.defusing && L.holdState !== 'ok' && L.holdState !== 'contested'); // outside the zone: the hint alone, an empty bar looks like a stray grey line
  if (hudT > 0) return; hudT = .1;
  $('#objText').textContent = objectiveText();
  const bd = $('#board'), showB = mpOn() ? (keys[KB.board] || !P.alive || N.phase !== 'play') : !!keys[KB.board]; bd.classList.toggle('on', showB); if (showB) bd.innerHTML = mpOn() ? mpBoardHtml() : spBoardHtml();
  if (slotsT > 0) { slotsT -= .1; if (slotsT <= 0) $('#slots').classList.remove('on'); } if (keys[KB.board] && slotsT < .2) showSlots(.3);
  const ch = $('#cashHud'), mh = $('#moneyHud'), ar = mpOn() ? (N.armor || 0) : (P.armor || 0), hel = mpOn() ? N.helmet : P.helmet;
  { const mo = cash(); ch.innerHTML = bombOn() && N.kit ? 'набір сапера' : ''; if (mh._v !== mo) { if (mh._v != null && mo > mh._v) { mh.classList.remove('up'); void mh.offsetWidth; mh.classList.add('up'); } mh._v = mo; mh.textContent = '$ ' + mo; } mh.classList.add('on'); }
  $('#arVal').textContent = Math.ceil(ar); $('#arHud').classList.toggle('none', !ar); $('#arHud').style.display = mpOn() && !bombOn() ? 'none' : ''; // team / free for all: no armor on sale, no armor counter $('#arHud').title = hel ? 'броня + шолом' : 'броня';
  const tm = $('#timer'); if (bombOn()) { const left = (N.round.endsAt - serverNow()) / 1000; tm.textContent = (N.round.phase === 'buy' ? 'закупівля ' : '') + fmt(left) + (N.ping ? ` · ${N.ping} мс` : ''); tm.classList.toggle('urgent', N.round.phase === 'planted' || (N.round.phase === 'live' && left < 20)); }
  else if (mpOn() && N.mode === 'bomb') { tm.textContent = 'розминка' + (N.ping ? ` · ${N.ping} мс` : ''); tm.classList.remove('urgent'); }
  else if (mpOn()) { const left = (N.endsAt - serverNow()) / 1000; tm.textContent = fmt(left) + (N.ping ? ` · ${N.ping} мс` : ''); tm.classList.toggle('urgent', left < 30); }
  else if (L.def.timer) { tm.textContent = fmt(L.timer); tm.classList.toggle('urgent', L.timer < 20); } else tm.textContent = fmt(L.time);
  $('#wName').textContent = w.name + (P.reloading > 0 ? ' · перезарядка' : '');
  drawRadar();
  if (params.has('fps') || save.fps) { const f = $('#fps'); f.style.display = 'block'; f.textContent = fpsAvg.toFixed(0) + ' fps'; }
}
function drawRadar() {
  const s = radar.width, c = s / 2, k = s / 150 * 3.6; rctx.clearRect(0, 0, s, s);
  rctx.save(); rctx.beginPath(); rctx.arc(c, c, c - 1, 0, Math.PI * 2); rctx.clip();
  rctx.translate(c, c); rctx.rotate(P.yaw); rctx.scale(k, k); rctx.translate(-P.pos.x, -P.pos.z);
  rctx.fillStyle = 'rgba(160,180,230,.38)';
  for (const b of solids) if (b.h > 1 && !b.roof && !b.floor) rctx.fillRect(b.minx, b.minz, b.maxx - b.minx, b.maxz - b.minz);
  rctx.fillStyle = 'rgba(160,180,230,.18)';
  for (const b of solids) if (b.h <= 1 || b.floor) rctx.fillRect(b.minx, b.minz, b.maxx - b.minx, b.maxz - b.minz);
  const dot = (x, z, r, col) => { rctx.fillStyle = col; rctx.beginPath(); rctx.arc(x, z, r, 0, Math.PI * 2); rctx.fill(); };
  for (const b of L.bombs) if (!b.done) { dot(b.x, b.z, 1.1, '#ffc24b'); }
  if (L.zone) { rctx.strokeStyle = '#40d0ff'; rctx.lineWidth = .4; rctx.beginPath(); rctx.arc(L.zone.x, L.zone.z, L.zone.r, 0, Math.PI * 2); rctx.stroke(); }
  if (L.extract && L.hostage && L.hostage.following) { rctx.strokeStyle = '#40d0ff'; rctx.lineWidth = .4; rctx.beginPath(); rctx.arc(L.extract.x, L.extract.z, L.extract.r, 0, Math.PI * 2); rctx.stroke(); }
  if (L.hostage && !L.hostage.rescued) dot(L.hostage.pos.x, L.hostage.pos.z, .8, '#3dff8f');
  for (const b of L.bots) if (!b.dead && L.time - b.spotted < 2.5) dot(b.pos.x, b.pos.z, b.boss ? 1 : .7, '#ff4d5e');
  if (bombOn()) {
    rctx.strokeStyle = 'rgba(255,194,75,.8)'; rctx.lineWidth = .35; rctx.fillStyle = 'rgba(255,194,75,.9)'; rctx.font = '800 2.4px system-ui,sans-serif'; rctx.textAlign = 'center'; rctx.textBaseline = 'middle';
    for (const nm of ['A', 'B']) { const p = sitePos(nm); rctx.beginPath(); rctx.arc(p.x, p.z, SITE.r, 0, Math.PI * 2); rctx.stroke(); rctx.save(); rctx.translate(p.x, p.z); rctx.rotate(-P.yaw); rctx.fillText(nm, 0, 0); rctx.restore(); }
    const b = N.bomb || {}, atk = N.team === N.round.atk;
    if (b.state === 'planted' || (b.state === 'dropped' && atk)) dot(b.x, b.z, 1, (L.time * 3) % 1 < .5 ? '#ff4d5e' : '#ffc24b');
  }
  if (mpOn()) for (const rp of N.players.values()) { if (!rp.alive || !rp.unit || !rp.unit.o.visible) continue; if (!foe(rp)) { dot(rp.pos.x, rp.pos.z, .7, '#40d0ff'); if (bombOn() && N.bomb && N.bomb.carrier === rp.id) dot(rp.pos.x, rp.pos.z, .38, '#ffc24b'); } else if (L.time - (rp.seenT || -99) < 2) dot(rp.pos.x, rp.pos.z, .7, '#ff4d5e'); }
  rctx.restore();
  // player arrow
  rctx.fillStyle = '#e9fbff'; rctx.beginPath(); rctx.moveTo(c, c - 6); rctx.lineTo(c - 4, c + 4); rctx.lineTo(c + 4, c + 4); rctx.fill();
  // off-radar objective arrow
  let tgt = null;
  if (L.bombs.some((b) => !b.done)) tgt = L.bombs.find((b) => !b.done);
  else if (L.hostage && !L.hostage.following) tgt = L.hostage.pos; else if (L.hostage && L.extract) tgt = L.extract; else if (L.zone) tgt = L.zone;
  if (tgt) { const dx = tgt.x - P.pos.x, dz = tgt.z - P.pos.z, d = Math.hypot(dx, dz); if (d * k > c - 6) { const a = Math.atan2(dz, dx) + P.yaw; const x = c + Math.cos(a) * (c - 7), y = c + Math.sin(a) * (c - 7); rctx.fillStyle = '#ffc24b'; rctx.beginPath(); rctx.arc(x, y, 4, 0, Math.PI * 2); rctx.fill(); } }
}
export { GUN_ICON, MG_TEAM, NC_NAMES, PNAME, feed, feedKill, fmt, hitMarker, icon, showSlots, toast, updateAmmoHud, updateHpHud, updateHud, wIcon };
