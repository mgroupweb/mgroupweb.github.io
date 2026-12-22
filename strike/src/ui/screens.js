import './hud.js'; // keeps evaluation order
import { $, AUTOTEST, IS_TOUCH, KB, KB_DEF, KB_NAME, SET_DEF, XH_COLORS, applySettings, keyLabel, persist, save } from '../core/config.js';
import { LEVELS, SOLID } from '../data/levels.js';
import { V3, clamp } from '../core/math.js';
import { GFX, camera, setGfx } from '../engine/renderer.js';
import { READY, whenReady } from '../engine/assets.js';
import { SFX, audio, sfxStep, voice } from '../engine/audio.js';
import { L, P, input, mpOn, setLast, setState_, state } from '../core/state.js';
import { knifeMesh } from '../actors/units.js';
import { gunModel } from '../weapons/viewmodel.js';
import { GUNS, LOOT, SPECIAL, WEAPONS, buckshot, rndGive, rndOn } from '../weapons/catalog.js';
import { requestLock, touchUI } from '../core/input.js';
import { buildLevel } from '../level/build.js';
import { NADE_MODEL, mineMesh, nadeModel, tripMesh } from '../weapons/explosives.js';
import { objectiveText } from '../game/objectives.js';
import { GUN_ICON, fmt, toast, updateAmmoHud, updateHpHud } from './hud.js';
import { PRICE, esc, mpClose, mpPause, mpRooms, mpRules, mpScreen } from '../net/client.js';
import { renderOnce } from '../main.js';

const ov = $('#ov'), ovBox = $('#ovBox');
// main menu background: screenshots of our own maps, cross-fading with a slow push-in
const MENU_IMG = ['ph3', 'ph8', 'ph2', 'ph1', 'ph5', 'ph6', 'ph7', 'ph4']; // real tactical photos (US Army / Air Force / USMC public domain, one CC BY 2.0; see CREDITS), the masked close-up first
const MENU_BG = { el: $('#menuBg'), n: MENU_IMG.length, i: -1, t: 0, side: 0, stage: null };
function menuBgShow(k) { const L2 = MENU_BG.el.children, a = L2[MENU_BG.side ^= 1], b = L2[MENU_BG.side ^ 1]; MENU_BG.i = k; a.style.backgroundImage = `url(assets/img/menu/${MENU_IMG[k]}.jpg)`; a.classList.remove('on'); void a.offsetWidth; a.classList.add('on'); b.classList.remove('on'); }
function menuBgSync() { const on = !ov.hidden && (ov.classList.contains('cmd') || ov.classList.contains('mbg')); MENU_BG.el.classList.toggle('on', on); clearTimeout(MENU_BG.t); if (!on) { MENU_BG.i = -1; return; } /* every visit opens on the hero shot */ if (MENU_BG.i < 0) menuBgShow(0); const step = () => { MENU_BG.t = setTimeout(() => { menuBgShow((MENU_BG.i + 1) % MENU_BG.n); step(); }, MENU_BG.i === 0 ? 16000 : 8000); }; step(); } /* the hero shot holds twice as long */
new MutationObserver(menuBgSync).observe(ov, { attributes: true, attributeFilter: ['hidden', 'class'] });
const STAGE_BG = []; // backgrounds are photos now, not stage screenshots: picking a stage no longer swaps them
function ovClose() { // every panel gets a close cross in the corner (it presses the panel's own back / continue / menu button) and a back arrow on its back button
  if (ov.classList.contains('cmd') || ovBox.querySelector('.ovX')) return;
  const bs = [...ovBox.querySelectorAll('button')], t = (b) => b.textContent.trim();
  bs.forEach((b) => { if (/^Назад$/.test(t(b))) b.classList.add('backB', 'ghost'); });
  const tgt = bs.find((b) => /^(Продовжити|Назад|До меню|Меню|Закрити)$/.test(t(b)));
  if (!tgt) return; const x = document.createElement('button'); x.className = 'ovX'; x.type = 'button'; x.setAttribute('aria-label', 'Закрити'); x.innerHTML = '<svg viewBox="0 0 20 20"><path d="M4 4l12 12M16 4L4 16"/></svg>'; x.onclick = () => tgt.click(); ovBox.prepend(x);
}
function gameSelects(root) { // every native select in a menu becomes a game style option cycler (the select stays the source of truth)
  root.querySelectorAll('select:not(.cycd)').forEach((sel) => {
    sel.classList.add('cycd'); const w = document.createElement('div'); w.className = 'cyc';
    w.innerHTML = '<button type="button" aria-label="Попереднє">◀</button><span></span><button type="button" aria-label="Наступне">▶</button>'; sel.after(w);
    const [bl, br] = w.querySelectorAll('button'), sp = w.querySelector('span');
    const draw = () => { const o = sel.options, i = sel.selectedIndex; sp.innerHTML = esc(o[i] ? o[i].text : '') + (o.length <= 12 ? '<i>' + [...o].map((x, k) => `<u class="${k === i ? 'on' : ''}"></u>`).join('') + '</i>' : ''); w.classList.toggle('dis', sel.disabled); };
    const step = (d) => { const n = sel.options.length; if (!n) return; sel.selectedIndex = (sel.selectedIndex + d + n) % n; sel.dispatchEvent(new Event('change', { bubbles: true })); sel.dispatchEvent(new Event('input', { bubbles: true })); draw(); };
    bl.onclick = () => step(-1); br.onclick = () => step(1); sp.onclick = () => step(1);
    w.onwheel = (e) => { e.preventDefault(); step(e.deltaY > 0 ? 1 : -1); };
    draw(); const t = setInterval(() => { if (!w.isConnected) clearInterval(t); else draw(); }, 250); // code may set the value or disable the select later
  });
}
function showOv(html) { ov.classList.remove('cmd', 'wide'); ov.classList.toggle('mbg', state === 'menu' || state === 'mpmenu'); ovBox.innerHTML = html; setTimeout(() => { gameSelects(ovBox); ovClose(); }, 0); ov.hidden = false; $('#hud').classList.remove('on'); touchUI.classList.remove('on'); const b = ovBox.querySelector('.btn'); if (b && !IS_TOUCH) b.focus({ preventScroll: true }); }
function hideOv() { ov.hidden = true; ov.classList.remove('cmd'); $('#hud').classList.add('on'); touchUI.classList.toggle('on', IS_TOUCH); }
function starsHtml(n) { return '★'.repeat(n) + '<s>' + '★'.repeat(3 - n) + '</s>'; }
let setTab = 'ctl';
function settingsScreen(back) {
  const xs = XH_COLORS.map((c) => `<button data-c="${c}" style="background:${c}" class="${save.xh === c ? 'on' : ''}" aria-label="Колір прицілу ${c}"></button>`).join('');
  const rng = (id, lab, out, min, max, step, val) => `<label>${lab} <output id="o${id}">${out}</output><input type="range" id="s${id}" min="${min}" max="${max}" step="${step}" value="${val}"></label>`;
  const chk = (id, lab, on) => `<label class="chk"><input type="checkbox" id="s${id}"${on ? ' checked' : ''}> ${lab}</label>`;
  const kbs = Object.keys(KB_DEF).map((a) => `<div class="kbrow"><span>${KB_NAME[a]}</span><button data-kb="${a}" aria-label="Клавіша: ${KB_NAME[a]}">${keyLabel(KB[a])}</button></div>`).join('');
  const TABS = [['ctl', 'Керування'], ['keys', 'Клавіші'], ['snd', 'Звук'], ['gfx', 'Графіка'], ['hud', 'Інтерфейс'], ['game', 'Гра']];
  showOv(`<div class="eyebrow">Mgroup Strike</div><h2>Налаштування</h2>
  <div class="stabs" role="tablist">${TABS.map(([k, n]) => `<button role="tab" data-t="${k}" class="${setTab === k ? 'on' : ''}" aria-selected="${setTab === k}">${n}</button>`).join('')}</div>
  <div class="setg" data-p="ctl">
    ${rng('Sens', 'Чутливість миші', (+save.sens).toFixed(2), .3, 2.5, .05, save.sens)}
    ${rng('Zsens', 'Чутливість у прицілі снайперки', Math.round(save.zsens * 100) + '%', .1, 1, .05, save.zsens)}
    ${chk('Inv', 'Інвертувати мишу по вертикалі', save.inv)}
    ${chk('CrHold', 'Присід утриманням (не перемикачем)', save.crouchHold)}
  </div>
  <div class="setg" data-p="keys">${kbs}</div>
  <div class="setg" data-p="snd">
    ${rng('Vol', 'Загальна гучність', save.vol + '%', 0, 100, 5, save.vol)}
    ${rng('VVol', 'Голос оголошень', save.vVol + '%', 0, 100, 5, save.vVol)}
    ${rng('StVol', 'Кроки', save.stVol + '%', 0, 150, 5, save.stVol)}
    ${chk('Voice', 'Голосові оголошення (англ.)', save.voice !== false)}
  </div>
  <div class="setg" data-p="gfx">
    <label>Якість <select id="sGfx"><option value="high"${GFX.mode === 'high' ? ' selected' : ''}>Висока</option><option value="normal"${GFX.mode === 'normal' ? ' selected' : ''}>Звичайна</option></select></label>
    ${rng('Fov', 'Поле зору', save.fov + '°', 60, 100, 1, save.fov)}
    ${rng('Bright', 'Яскравість', Math.round(save.bright / 1.12 * 100) + '%', .7, 1.6, .02, save.bright)}
    ${rng('Rs', 'Роздільна здатність', save.rscale + '%', 50, 100, 5, save.rscale)}
    ${chk('Bob', 'Хитання камери при ходьбі й вибухах', save.bob)}
  </div>
  <div class="setg" data-p="hud">
    <label>Колір прицілу <span class="xhsw">${xs}</span></label>
    <label>Вигляд прицілу <span class="xhprev"><span class="xh${save.xhDot ? '' : ' nodot'}" id="xhPrev"><i class="t"></i><i class="b"></i><i class="l"></i><i class="r"></i><i class="dot"></i></span></span></label>
    ${rng('XhS', 'Довжина рисок прицілу', save.xhSize + ' px', 2, 20, 1, save.xhSize)}
    ${rng('XhT', 'Товщина прицілу', save.xhThick + ' px', 1, 5, 1, save.xhThick)}
    ${chk('XhD', 'Точка в центрі прицілу', save.xhDot)}
    ${chk('XhDyn', 'Приціл розходиться від руху й стрільби', save.xhDyn)}
    ${rng('Ui', 'Розмір інтерфейсу', save.ui + '%', 70, 140, 5, save.ui)}
    ${chk('Radar', 'Мінікарта', save.radar)}
    ${rng('RadS', 'Розмір мінікарти', save.radarSize + ' px', 100, 240, 10, save.radarSize)}
    ${chk('Fps', 'Показувати FPS', save.fps)}
  </div>
  <div class="setg" data-p="game">
    ${chk('Loot', `Зброя на карті (${LOOT.length + SPECIAL.length} видів)`, save.loot !== false)}
    ${chk('AutoRel', 'Автоматична перезарядка, коли магазин порожній', save.autoRel)}
  </div>
  <p class="small">Зміни зберігаються одразу в цьому браузері.</p>
  <div class="row"><button class="btn" id="bSetBack">Назад</button><button class="btn ghost" id="bSetReset">Скинути все</button></div>`);
  const showTab = (t) => { setTab = t; ovBox.querySelectorAll('.stabs button').forEach((b) => { b.classList.toggle('on', b.dataset.t === t); b.setAttribute('aria-selected', b.dataset.t === t); }); ovBox.querySelectorAll('.setg').forEach((g) => { g.hidden = g.dataset.p !== t; }); };
  ovBox.querySelectorAll('.stabs button').forEach((b) => { b.onclick = () => showTab(b.dataset.t); }); showTab(setTab);
  const xhPrev = () => { const p = $('#xhPrev'); if (!p) return; const c = p.children; c[0].style.top = (-5 - save.xhSize) + 'px'; c[1].style.top = '5px'; c[2].style.left = (-5 - save.xhSize) + 'px'; c[3].style.left = '5px'; p.style.left = '32px'; p.style.top = '32px'; p.classList.toggle('nodot', !save.xhDot); };
  const save1 = () => { persist(); applySettings(); xhPrev(); };
  const on = (id, ev, f) => { const el = $('#s' + id); if (el) el[ev] = f; };
  const slide = (id, key, fmtOut, after) => on(id, 'oninput', (e) => { save[key] = +e.target.value; $('#o' + id).textContent = fmtOut(save[key]); save1(); if (after) after(); });
  const tick = (id, key, after) => on(id, 'onchange', (e) => { save[key] = !!e.target.checked; save1(); if (after) after(); });
  slide('Sens', 'sens', (v) => v.toFixed(2)); slide('Zsens', 'zsens', (v) => Math.round(v * 100) + '%');
  slide('Vol', 'vol', (v) => v + '%'); on('Vol', 'onchange', () => { audio(); SFX.pick(); });
  slide('VVol', 'vVol', (v) => v + '%'); on('VVol', 'onchange', () => { audio(); voice('fight'); });
  slide('StVol', 'stVol', (v) => v + '%'); on('StVol', 'onchange', () => { audio(); sfxStep('concrete', .9, 0); });
  slide('Fov', 'fov', (v) => v + '°', () => { if (L && !(P.zoom > .05)) { camera.fov = save.fov; camera.updateProjectionMatrix(); renderOnce(); } });
  slide('Bright', 'bright', (v) => Math.round(v / 1.12 * 100) + '%', () => { if (L) renderOnce(); });
  slide('Rs', 'rscale', (v) => v + '%', () => { if (L) renderOnce(); });
  slide('XhS', 'xhSize', (v) => v + ' px'); slide('XhT', 'xhThick', (v) => v + ' px');
  slide('Ui', 'ui', (v) => v + '%'); slide('RadS', 'radarSize', (v) => v + ' px');
  on('Gfx', 'onchange', (e) => { setGfx(e.target.value); save.gfx = GFX.mode; save1(); });
  tick('Inv', 'inv'); tick('CrHold', 'crouchHold', () => { P.crouch = false; }); tick('Loot', 'loot'); tick('Fps', 'fps'); tick('AutoRel', 'autoRel');
  tick('Voice', 'voice', () => { if (save.voice) { audio(); voice('fight'); } });
  tick('Bob', 'bob'); tick('XhD', 'xhDot'); tick('XhDyn', 'xhDyn'); tick('Radar', 'radar');
  ovBox.querySelectorAll('.xhsw button').forEach((b) => { b.onclick = () => { save.xh = b.dataset.c; ovBox.querySelectorAll('.xhsw button').forEach((x) => x.classList.toggle('on', x === b)); save1(); }; });
  // key rebinding: click a key, then press the new one (Esc cancels); a key taken by another action swaps with it
  let waitBtn = null;
  const kbLabels = () => ovBox.querySelectorAll('[data-kb]').forEach((b) => { b.textContent = keyLabel(KB[b.dataset.kb]); b.classList.remove('wait'); });
  const grab = (e) => {
    if (!waitBtn) return; e.preventDefault(); e.stopImmediatePropagation();
    if (e.code !== 'Escape' && !/^(Digit[1-6]|MetaLeft|MetaRight)$/.test(e.code)) {
      const a = waitBtn.dataset.kb, old = KB[a], other = Object.keys(KB).find((k) => k !== a && KB[k] === e.code);
      if (other) KB[other] = old; KB[a] = e.code; persist();
    }
    waitBtn = null; removeEventListener('keydown', grab, true); kbLabels();
  };
  ovBox.querySelectorAll('[data-kb]').forEach((b) => { b.onclick = () => { kbLabels(); waitBtn = b; b.textContent = 'Натисни...'; b.classList.add('wait'); addEventListener('keydown', grab, true); }; });
  const leave = () => { if (waitBtn) { waitBtn = null; removeEventListener('keydown', grab, true); } };
  $('#bSetReset').onclick = () => { leave(); Object.assign(save, SET_DEF); Object.assign(KB, KB_DEF); save.loot = true; setGfx(IS_TOUCH ? 'normal' : 'high'); save.gfx = GFX.mode; save1(); if (L) { camera.fov = save.fov; camera.updateProjectionMatrix(); } settingsScreen(back); };
  $('#bSetBack').onclick = () => { leave(); back(); };
  xhPrev();
}
// map plans for the stage and map cards: drawn from the level grid (walls, cover, team bases)
const MAP_TINT = { office: '#22355c', server: '#173847', lobby: '#2c3a59', roof: '#363e4f', warehouse: '#463a26', parking: '#333a45', dc: '#1b2d44' }, PLAN = {};
function mapPlan(key, rows, theme) {
  if (PLAN[key]) return PLAN[key];
  const h = rows.length, w = Math.max(...rows.map((r) => r.length)), k = Math.max(3, Math.floor(Math.min(320 / w, 200 / h))), c = document.createElement('canvas'); c.width = w * k; c.height = h * k;
  const x = c.getContext('2d'); x.fillStyle = MAP_TINT[theme] || '#22355c'; x.fillRect(0, 0, c.width, c.height);
  rows.forEach((r, j) => { for (let i = 0; i < r.length; i++) { const ch = r[i];
    if (ch === '#' || ch === 'E') { x.fillStyle = '#0a0f1f'; x.fillRect(i * k, j * k, k, k); }
    else if (SOLID[ch]) { x.fillStyle = 'rgba(210,222,245,.38)'; x.fillRect(i * k + 1, j * k + 1, k - 2, k - 2); }
    else if ('TUPSek'.includes(ch)) { x.fillStyle = ch === 'T' || ch === 'P' || ch === 'S' ? '#40d0ff' : '#ff4d5e'; x.beginPath(); x.arc(i * k + k / 2, j * k + k / 2, k * .42, 0, 7); x.fill(); }
    else if ('BHZX'.includes(ch)) { x.fillStyle = '#ffc24b'; x.fillRect(i * k, j * k, k, k); } } });
  return (PLAN[key] = c.toDataURL());
}
// arsenal: every weapon of the game rendered once into a picture, with its numbers
let ARS = null; const ARS_IMG = {};
function gearMesh(k) { // shop pictures for the kit that is not a gun
  if (NADE_MODEL[k]) { const n = nadeModel(k); if (!n) return null; n.scale.multiplyScalar(6); return n; }
  if (k === 'mine') return mineMesh();
  if (k === 'trip') return tripMesh(new V3(-.22, 0, 0), new V3(.22, 0, 0), .006);
  const g = new THREE.Group(), mat = (c, r, m) => { const x = new THREE.MeshStandardMaterial({ roughness: r, metalness: m || 0 }); x.color.setHex(c).convertSRGBToLinear().multiplyScalar(.55); return x; };
  if (k === 'armor' || k === 'helmet') {
    const vest = new THREE.Mesh(new THREE.BoxGeometry(.5, .6, .16), mat(0x3d4a34, .85)); g.add(vest);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(.38, .4, .05), mat(0x2f3a28, .7)); plate.position.set(0, .02, .1); g.add(plate);
    for (let i = 0; i < 3; i++) { const pouch = new THREE.Mesh(new THREE.BoxGeometry(.11, .14, .06), mat(0x4a5840, .9)); pouch.position.set(-.13 + i * .13, -.18, .15); g.add(pouch); }
    [-.17, .17].forEach((x) => { const strap = new THREE.Mesh(new THREE.BoxGeometry(.08, .14, .14), mat(0x2f3a28, .8)); strap.position.set(x, .36, 0); g.add(strap); });
    if (k === 'helmet') { const h = new THREE.Mesh(new THREE.SphereGeometry(.2, 24, 14, 0, Math.PI * 2, 0, Math.PI / 2), mat(0x4b5640, .7)); h.position.set(.42, .05, .08); h.rotation.x = -.2; g.add(h);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(.2, .018, 8, 32), mat(0x3a4432, .7)); rim.rotation.x = Math.PI / 2 - .2; rim.position.set(.42, .05, .08); g.add(rim); }
    return g;
  }
  if (k === 'kit') { const box = new THREE.Mesh(new THREE.BoxGeometry(.5, .14, .32), mat(0x2b2f36, .6, .3)); g.add(box);
    const lid = new THREE.Mesh(new THREE.BoxGeometry(.5, .02, .32), mat(0xd9a520, .5, .2)); lid.position.y = .08; g.add(lid);
    const cut = new THREE.Mesh(new THREE.CylinderGeometry(.02, .02, .36, 8), mat(0xc23a2a, .5)); cut.rotation.z = Math.PI / 2; cut.position.set(0, .13, .05); g.add(cut);
    const jaw = new THREE.Mesh(new THREE.BoxGeometry(.12, .03, .05), mat(0x9aa2ad, .3, .9)); jaw.position.set(.22, .13, .05); g.add(jaw); return g; }
  return null;
}
function arsThumb(key) {
  if (ARS_IMG[key]) return ARS_IMG[key];
  if (!ARS) { const c = document.createElement('canvas'); c.width = 320; c.height = 180; const r = new THREE.WebGLRenderer({ canvas: c, alpha: true, antialias: true, preserveDrawingBuffer: true }); r.outputEncoding = THREE.sRGBEncoding; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.7;
    const sc = new THREE.Scene(); sc.add(new THREE.HemisphereLight(0xdde6ff, 0x2a2e38, 1.2)); const d = new THREE.DirectionalLight(0xffffff, 1.5); d.position.set(1, 2, 3); sc.add(d);
    ARS = { r, sc, cam: new THREE.PerspectiveCamera(22, 16 / 9, .01, 50) }; }
  const { r, sc, cam } = ARS, m = key === 'knife' ? knifeMesh() : GUNS[key] ? gunModel(GUNS[key], 1) : gearMesh(key), g = new THREE.Group(); if (!m) return ''; if (key === 'knife') m.rotation.y = Math.PI / 2;
  g.add(m); g.updateMatrixWorld(true); const bb = new THREE.Box3().setFromObject(g), ctr = bb.getCenter(new V3()), sz = bb.getSize(new V3()); m.position.sub(ctr); g.rotation.set(.08, -.32, .1);
  const R = Math.max(sz.x, sz.y * 1.78) * .5; cam.position.set(0, 0, R / Math.tan(11 * Math.PI / 180) * .8); cam.lookAt(0, 0, 0);
  sc.add(g); r.render(sc, cam); sc.remove(g); return (ARS_IMG[key] = r.domElement.toDataURL());
}
const ARS_TYPE = { rifle: 'Автомат', pistol: 'Пістолет', revolver: 'Револьвер', smg: 'Пістолет-кулемет', shotgun: 'Дробовик', sniper: 'Снайперська гвинтівка', knife: 'Ближній бій', lmg: 'Ручний кулемет', m79: 'Гранатомет', flamer: 'Вогнемет', minigun: 'Кулемет Гатлінга' };
function arsenalScreen(back) {
  if (!READY) return whenReady(() => arsenalScreen(back));
  const keys = ['ak', 'glock', 'knife', ...LOOT, ...SPECIAL], data = (k) => k === 'knife' ? Object.assign({ id: 'knife' }, WEAPONS[2]) : GUNS[k];
  showOv(`<div class="eyebrow">Арсенал · ${keys.length} видів зброї</div><h2>Зброя Mgroup Strike</h2><p class="small">Автомат, пістолет і ніж видають на старті. Решту можна підібрати на карті або купити в режимі «Підрив».</p>
  <div class="ars">${keys.map((k) => `<button class="ac" data-k="${k}"><img alt="" src="${arsThumb(k)}"><b>${esc(data(k).name)}</b><span>${ARS_TYPE[k] || ARS_TYPE[GUN_ICON[k]] || ''}</span></button>`).join('')}</div>
  <div id="arsInfo" class="stat" style="min-height:120px"></div>
  <div class="row"><button class="btn" id="bArsBack">Назад</button></div>`);
  const info = (k) => { const w = data(k), full = w.dmg * (w.pellets || 1), dmg = Math.round(full * (w.boost || 1)), at = (m) => Math.round(full * buckshot(w, m)), rpm = Math.round(60 / w.rate), acc = w.melee ? 1 : clamp(1 - (w.spread || 0) * 9, .05, 1); const eff = w.melee ? 2 : w.flame ? 6.5 : w.gl ? 40 : w.range ? w.range : w.fo ? w.fo[0] : Math.round(clamp(4 / Math.max(.0008, (w.spread || 0) + (w.bloom || 0) * 2), 15, 60));
    const bar = (lab, v, max, txt) => `<span>${lab}</span><i><u style="width:${clamp(v / max, .03, 1) * 100}%"></u></i><em>${txt}</em>`;
    $('#arsInfo').innerHTML = `<div style="font-weight:800;margin-bottom:8px">${esc(w.name)} <span class="small">${ARS_TYPE[k] || ARS_TYPE[GUN_ICON[k]] || ''}${PRICE[k] ? ' · $' + PRICE[k] : ''}</span></div><div class="astat">
      ${bar(w.near ? 'Шкода впритул' : 'Шкода за постріл', dmg, 200, w.melee ? '55 / 65' : dmg)}${w.melee || w.gl || w.flame ? '' : bar('Влучань до вбивства', 1 / Math.max(1, Math.ceil(100 / dmg)), 1, Math.ceil(100 / dmg) + (Math.ceil(100 / (dmg * w.head)) <= 1 ? ', у голову 1' : ', у голову ' + Math.ceil(100 / (dmg * w.head))))}${bar('Темп, пострілів/хв', rpm, 1000, rpm)}${bar('Точність', acc, 1, Math.round(acc * 100) + '%')}${w.melee ? '' : bar('Віддача', w.recoil || 0, .07, (w.recoil || 0) < .015 ? 'слабка' : (w.recoil || 0) < .04 ? 'середня' : 'сильна')}${w.near ? [5, 10, 20].map((m) => bar('Шкода на ' + m + ' м', at(m), 200, at(m))).join('') : ''}${bar('Ефективна дальність', eff, 60, w.gl ? 'до 40 м, вибух 6.5 м' : eff + ' м')}${w.melee ? '' : bar('Магазин', w.mag, 40, w.mag)}${w.zoom ? bar('Приціл', w.zoom, 20, '×' + Math.round(w.zoom / 5)) : ''}</div>`;
    ovBox.querySelectorAll('.ac').forEach((b) => b.classList.toggle('sel', b.dataset.k === k)); };
  ovBox.querySelectorAll('.ac').forEach((b) => { b.onclick = () => info(b.dataset.k); }); info('ak');
  $('#bArsBack').onclick = back;
}
const LV_ART = ['openspace', 'lobby', 'server', 'meeting', 'roof', 'stock', 'garage', 'dc', 'desert', 'yard']; // campaign stage i = online map with lv i (own renders in assets/img/maps)
function menu() {
  mpClose();
  setState_('menu'); if (document.pointerLockElement) document.exitPointerLock();
  const MODE = { elim: 'Зачистка', defuse: 'Знешкодження бомби', rescue: 'Порятунок', hold: 'Утримання точки', final: 'Фінал' };
  let sel = Math.min(save.unlocked, LEVELS.length) - 1;
  const lv = LEVELS.map((l, i) => `<button class="lv" data-lv="${i}" ${i + 1 > save.unlocked ? 'disabled' : ''}><img alt="" src="assets/img/maps/${LV_ART[i] || 'office'}.jpg"><b>Етап ${i + 1}</b><span>${l.name}</span><em>${save.stars[i] ? starsHtml(save.stars[i]) : (i + 1 > save.unlocked ? 'закрито' : '')}</em></button>`).join('');
  const done = Object.keys(save.stars).length, starsAll = Object.values(save.stars).reduce((a, b) => a + b, 0);
  showOv(`<header class="cmdTop">
    <div class="cmdBrand"><img src="assets/img/mgroup-logo-white.svg" alt="Mgroup"><b>STRIKE</b></div>
    <nav class="cmdTabs" aria-label="Меню">
    <button class="cmdNav on" id="bPlay"><i></i>Кампанія<small>${done}/${LEVELS.length}</small></button>
    <button class="cmdNav" id="bOnline"><i></i>Бій онлайн<small id="onN"></small></button>
    <button class="cmdNav" id="bArsenal"><i></i>Арсенал</button>
    <button class="cmdNav" id="bSettings"><i></i>Налаштування</button>
    </nav>
    <div class="cmdStat"><span>★ ${starsAll}/${LEVELS.length * 3}</span></div>
  </header>
  <section class="cmdR" aria-live="polite"><div class="cmdCard"><div class="cmdPlan"><img id="cmdImg" alt=""><em id="cmdStars"></em></div><div class="eyebrow" id="cmdEy"></div><h1 id="cmdName"></h1><p id="cmdBrief"></p><div class="cmdMeta" id="cmdMeta"></div>
    ${IS_TOUCH ? `<p class="small"><p class="small">На телефоні: лівий джойстик рух, права половина екрана огляд, кнопки вогонь, R перезарядка, E дія, присід і зміна зброї. Грати краще горизонтально.</p></p>` : `<details class="cmdKeys"><summary>Керування</summary><div class="keys"><div><kbd>${keyLabel(KB.fwd)}</kbd><kbd>${keyLabel(KB.left)}</kbd><kbd>${keyLabel(KB.back)}</kbd><kbd>${keyLabel(KB.right)}</kbd> рух</div><div>Миша: огляд, <kbd>ЛКМ</kbd> вогонь</div><div><kbd>${keyLabel(KB.reload)}</kbd> перезарядка</div><div><kbd>${keyLabel(KB.use)}</kbd> дія (утримуй)</div><div><kbd>${keyLabel(KB.crouch)}</kbd> присід, <kbd>${keyLabel(KB.walk)}</kbd> тихий крок</div><div><kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> <kbd>${keyLabel(KB.quick)}</kbd> зброя, ніж</div><div><kbd>${keyLabel(KB.nade)}</kbd> граната, <kbd>4</kbd><kbd>5</kbd><kbd>6</kbd> тип, </div><div><kbd>${keyLabel(KB.mine)}</kbd> міна, <kbd>${keyLabel(KB.trip)}</kbd> розтяжка</div><div><kbd>ПКМ</kbd> приціл, удар ножем</div><div><kbd>Esc</kbd> пауза</div></div></details>`}</div>
  </section>
  <aside class="cmdAct" aria-label="Дії"><button class="btn cmdGo" id="cmdGo">У бій</button><button class="cmdA" id="aQuick">Швидка гра онлайн<small>одразу в бій з іншими</small></button><button class="cmdA" id="aRnd">Випадкова зброя<small>онлайн, міняється кожні 45 секунд</small></button><button class="cmdA" id="aScene">Змінити сцену меню</button><button class="cmdA" id="aRules">Правила онлайн-бою</button></aside>
  <div class="cmdStrip">${lv}</div>
  <div class="cmdFoot">MGROUP SWAT проти MGROUP Terrorist · ★ ${starsAll}/${LEVELS.length * 3}<br><br>Моделі: Mateusz Woliński, BarcodeGames, Cransh, Rotuma, DJMaesen, Harri Snellman, FJH, Sean Thomas, Hitansh 3D, Ruslan Koschey, Alexandr Chub, Charlie Tinley, Leoskateman, balaganila, ollitei, ROH3D, Lexyc16, Daniel Zhabotinsky (Sketchfab, CC-BY 4.0). Фото меню: U.S. Army, U.S. Air Force, U.S. Marine Corps (суспільне надбання), U.S. Army Materiel Command (CC BY 2.0), Wikimedia Commons, KolosStudios, J-Toastie, AdamKokrito (CC-BY 3.0), Quaternius, CreativeTrio і Poly Haven (CC0), Microsoft Rocketbox (MIT), деталі в assets/CREDITS.md. Оригінальна гра в жанрі командного шутера.</div>`);
  ov.classList.add('cmd');
  const pick = (i) => { sel = i; const l = LEVELS[i];
    $('#cmdEy').textContent = `Етап ${i + 1} з ${LEVELS.length} · ${MODE[l.mode]}`; $('#cmdName').textContent = l.name; $('#cmdBrief').textContent = l.brief;
    $('#cmdMeta').innerHTML = `<span><b>Завдання</b>${l.goal}</span>${l.par ? `<span><b>На три зірки</b>до ${fmt(l.par)}</span>` : ''}${l.timer ? `<span><b>Таймер</b>${fmt(l.timer)}</span>` : ''}<span><b>Складність</b>${'▮'.repeat(i + 1)}<s>${'▮'.repeat(LEVELS.length - i - 1)}</s></span>`;
    if (STAGE_BG[i] !== undefined && MENU_BG.i >= 0 && MENU_BG.i !== STAGE_BG[i]) { menuBgShow(STAGE_BG[i]); menuBgSync(); } // the picked stage shows behind the menu
    $('#cmdImg').src = mapPlan('lv' + i, l.map, l.theme); $('#cmdStars').innerHTML = `Найкраще<b>${save.stars[i] ? starsHtml(save.stars[i]) : 'ще не пройдено'}</b>`;
    ovBox.querySelectorAll('.cmdStrip .lv').forEach((b) => b.classList.toggle('sel', +b.dataset.lv === i)); };
  pick(sel);
  $('#cmdGo').onclick = () => briefing(sel);
  if (!IS_TOUCH) $('#cmdGo').focus({ preventScroll: true });
  $('#bPlay').onclick = () => briefing(sel);
  $('#bOnline').onclick = () => mpScreen('');
  mpRooms().then((d) => { const e = $('#onN'); if (e && d && d.online) e.textContent = d.online + ' онлайн'; });
  ovBox.querySelectorAll('.cmdStrip .lv').forEach((b) => { b.onclick = () => pick(+b.dataset.lv); b.ondblclick = () => briefing(+b.dataset.lv); });
  $('#bSettings').onclick = () => settingsScreen(() => menu());
  $('#bArsenal').onclick = () => arsenalScreen(() => menu());
  $('#aQuick').onclick = () => { mpScreen(''); $('#bQuick').click(); };
  $('#aRnd').onclick = () => { save.mode = 'rnd'; mpScreen(''); };
  $('#aScene').onclick = () => { menuBgShow((Math.max(0, MENU_BG.i) + 1) % MENU_BG.n); menuBgSync(); };
  $('#aRules').onclick = () => mpRules(() => menu());
}
function briefing(i) {
  if (!READY) return whenReady(() => briefing(i));
  audio(); setState_('brief'); const l = LEVELS[i];
  buildLevel(i);
  const modeTxt = { elim: 'Зачистка', defuse: 'Знешкодження бомби', rescue: 'Порятунок', hold: 'Утримання точки', final: 'Фінал' }[l.mode];
  showOv(`<div class="eyebrow">Етап ${i + 1} з ${LEVELS.length} · ${modeTxt}</div><h2>${l.name}</h2><p>${l.brief}</p>
  <div class="stats"><div class="stat"><div class="lab">Завдання</div><div style="font-weight:700">${l.goal}</div></div><div class="stat"><div class="lab">Ворогів на старті</div><div class="val">${L.bots.length}${l.mode === 'hold' ? '+' : ''}</div></div>${l.timer ? `<div class="stat"><div class="lab">Таймер</div><div class="val">${fmt(l.timer)}</div></div>` : ''}<div class="stat"><div class="lab">Складність</div><div class="val">${'▮'.repeat(i + 1)}<span style="opacity:.25">${'▮'.repeat(LEVELS.length - i - 1)}</span></div></div></div>
  <div class="row"><button class="btn" id="bGo">У бій</button><button class="btn ghost" id="bRnd" aria-pressed="${!!save.rnd}" title="Зброя міняється сама кожні 45 секунд">Випадкова зброя: ${save.rnd ? 'увімкнено' : 'вимкнено'}</button><button class="btn ghost" id="bMenu">Меню</button></div>`);
  $('#bRnd').onclick = () => { save.rnd = !save.rnd; persist(); briefing(i); }; // rebuilt: no guns lie on the map in this mode
  $('#bGo').onclick = () => start();
  $('#bMenu').onclick = () => menu();
  renderOnce();
}
function start() {
  setTimeout(() => voice('fight'), 600);
  setState_('play'); hideOv(); updateHpHud(); updateAmmoHud(); requestLock(); audio();
  if (rndOn()) rndGive(true);
  $('#objTitle').textContent = `Етап ${L.idx + 1} · ${L.def.name}${rndOn() ? ' · випадкова зброя' : ''}`;
  toast(L.def.goal, 2.2); setLast(performance.now());
}
function pause() {
  if (state !== 'play') return;
  if (mpOn()) return mpPause();
  setState_('pause'); input.fire = false;
  showOv(`<div class="eyebrow">Пауза</div><h2>${L.def.name}</h2><p>${objectiveText()}</p>
  <div class="row"><button class="btn" id="bRes">Продовжити</button><button class="btn ghost" id="bRe">Почати етап заново</button><button class="btn ghost" id="bSettings">Налаштування</button><button class="btn ghost" id="bMenu">Меню</button></div>`);
  $('#bSettings').onclick = () => settingsScreen(() => { setState_('play'); pause(); });
  $('#bRes').onclick = () => { setState_('play'); hideOv(); requestLock(); setLast(performance.now()); };
  $('#bRe').onclick = () => briefing(L.idx);
  $('#bMenu').onclick = () => menu();
}
function win() {
  if (L.done) return; L.done = true; SFX.win(); voice('you_win');
  setTimeout(() => results(true), 1200); toast('Етап пройдено', 1.2);
}
function fail(title, text) {
  if (L.done) return; L.done = true; L.failed = true; voice('game_over');
  setTimeout(() => {
    setState_('result'); if (document.pointerLockElement) document.exitPointerLock();
    showOv(`<div class="eyebrow" style="color:var(--red)">Етап ${L.idx + 1} не пройдено</div><h2>${title}</h2><p>${text}</p>
    <div class="stats"><div class="stat"><div class="lab">Знешкоджено ворогів</div><div class="val">${L.kills}</div></div><div class="stat"><div class="lab">Час</div><div class="val">${fmt(L.time)}</div></div></div>
    <div class="row"><button class="btn" id="bRe">Спробувати ще</button><button class="btn ghost" id="bMenu">Меню</button></div>`);
    $('#bRe').onclick = () => briefing(L.idx); $('#bMenu').onclick = () => menu();
    if (AUTOTEST) { console.log('[autotest] FAIL level', L.idx + 1, title); window.__strikeLog.push({ level: L.idx + 1, ok: false, title }); }
  }, 1300);
}
function results(ok) {
  setState_('result'); if (document.pointerLockElement) document.exitPointerLock();
  const acc = L.shots ? Math.round(L.hits / L.shots * 100) : 0;
  const stars = 1 + (acc >= 35 ? 1 : 0) + (L.time <= L.def.par ? 1 : 0);
  const score = L.kills * 100 + L.heads * 50 + Math.ceil(P.hp) * 5 + Math.max(0, Math.round((L.def.par - L.time) * 10));
  save.stars[L.idx] = Math.max(save.stars[L.idx] || 0, stars); save.unlocked = Math.max(save.unlocked, Math.min(LEVELS.length, L.idx + 2)); persist();
  const last = L.idx === LEVELS.length - 1;
  showOv(`<div class="eyebrow">${last ? 'Офіс звільнено' : 'Етап ' + (L.idx + 1) + ' пройдено'}</div>
  <h2>${last ? 'Kernel Panic знешкоджено. Офіс знову наш!' : L.def.name + ': чисто'}</h2>
  <div class="stars" aria-label="${stars} з 3 зірок">${starsHtml(stars)}</div>
  <div class="stats">
   <div class="stat"><div class="lab">Час</div><div class="val">${fmt(L.time)}</div><div class="small">ціль ${fmt(L.def.par)}</div></div>
   <div class="stat"><div class="lab">Знешкоджено ворогів</div><div class="val">${L.kills}</div></div>
   <div class="stat"><div class="lab">Влучність</div><div class="val">${acc}%</div><div class="small">${L.hits} з ${L.shots}</div></div>
   <div class="stat"><div class="lab">У голову</div><div class="val">${L.heads}</div></div>
   <div class="stat"><div class="lab">Здоров'я</div><div class="val">${Math.ceil(P.hp)}</div></div>
   <div class="stat"><div class="lab">Рахунок</div><div class="val">${score}</div></div>
  </div>
  <p class="small">Зірки: 1 за проходження, 1 за влучність від 35%, 1 за час не довше цілі.</p>
  <div class="row">${last ? '<button class="btn" id="bMenu2">До меню</button>' : '<button class="btn" id="bNext">Наступний етап</button>'}<button class="btn ghost" id="bRe">Переграти</button>${last ? '' : '<button class="btn ghost" id="bMenu">Меню</button>'}</div>`);
  if ($('#bNext')) $('#bNext').onclick = () => briefing(L.idx + 1);
  if ($('#bMenu')) $('#bMenu').onclick = () => menu();
  if ($('#bMenu2')) $('#bMenu2').onclick = () => menu();
  $('#bRe').onclick = () => briefing(L.idx);
  if (AUTOTEST) {
    console.log('[autotest] WIN level', L.idx + 1, 'time', L.time.toFixed(1), 'kills', L.kills, 'hp', Math.ceil(P.hp), 'acc', acc);
    window.__strikeLog.push({ level: L.idx + 1, ok: true, time: +L.time.toFixed(1), kills: L.kills, hp: Math.ceil(P.hp), acc });
    if (!last) setTimeout(() => { briefing(L.idx + 1); setTimeout(start, 400); }, 800);
  }
}
export { arsThumb, briefing, fail, hideOv, menu, ov, ovBox, pause, settingsScreen, showOv, start, win };
