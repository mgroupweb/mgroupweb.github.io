import '../level/layouts.js'; // keeps evaluation order
import { $, AUTOTEST, IS_TOUCH, KB, save } from './config.js';
import { clamp } from './math.js';
import { canvas } from '../engine/renderer.js';
import { audio } from '../engine/audio.js';
import { ADM, ADM_OPT, L, P, flyAllowed, input, keys, mpOn, state } from './state.js';
import { jump } from '../physics/world.js';
import { WEAPONS } from '../weapons/catalog.js';
import { aimSens, fireWeapon, meleeAttack, startReload, switchWeapon } from '../weapons/fire.js';
import { NADE_ORDER, nadeDown, nadeUp, selectNade, throwNade } from '../weapons/explosives.js';
import { toast } from '../ui/hud.js';
import { pause } from '../ui/screens.js';
import { BUY, buyToggle, mpSend } from '../net/client.js';

function flySet(on) { P.fly = !!on && flyAllowed(); P.vy = 0; admDraw(); }
function admSet(k, on) { if (k === 'fly') return flySet(on); P[k] = !!on && flyAllowed(); admDraw(); }
function admDraw() { const ok = flyAllowed(), on = ADM_OPT.filter(([k]) => P[k]);
  $('#flyTag').hidden = !on.length; $('#flyTag').textContent = on.map(([k]) => ({ fly: 'ПОЛІТ', god: 'БЕЗСМЕРТЯ', inf: '∞ ПАТРОНИ' })[k]).join(' · ');
  for (const [k, id, name] of ADM_OPT) { const b = $('#' + id); b.textContent = name + ': ' + (P[k] ? 'увімкнено' : 'вимкнено'); b.classList.toggle('off', !P[k]); b.disabled = !ok && !P[k]; }
  $('#admNote').textContent = 'Працює всюди: у кампанії та в будь-якій онлайн-кімнаті.'; }
function admOpen() { if (document.pointerLockElement) document.exitPointerLock(); input.fire = false; admDraw(); $('#adm').hidden = false; }
for (const [k, id] of ADM_OPT) $('#' + id).onclick = () => admSet(k, !P[k]); $('#admX').onclick = () => { $('#adm').hidden = true; };
addEventListener('keydown', (e) => {
  if (e.repeat) { if (state === 'play') e.preventDefault(); return; }
  keys[e.code] = true;
  if (e.key === '+' || e.code === 'NumpadAdd' || e.code === 'Equal') { const t = performance.now(); ADM.n = t - ADM.t < 1200 ? ADM.n + 1 : 1; ADM.t = t; if (ADM.n >= 7) { ADM.n = 0; admOpen(); } }
  else if (!e.code.startsWith('Shift')) ADM.n = 0;
  if (!$('#adm').hidden) { if (e.code === 'Escape') $('#adm').hidden = true; return; }
  if (e.code === KB.board && L && L.def.mode === 'mp') e.preventDefault();
  if (state !== 'play') return;
  if (e.code === KB.buy) { buyToggle(); return; }
  if (BUY.open) { if (e.code === 'Escape') buyToggle(false); return; }
  if (e.code === 'Escape' && !locked) { pause(); return; }
  if (e.code === KB.reload) startReload();
  if (e.code === 'Digit1' && P.hasPrim !== false) switchWeapon(0);
  if (e.code === 'Digit2') switchWeapon(1);
  if (e.code === 'Digit3') switchWeapon(2);
  if (e.code === KB.quick) { const t = P.lastW !== undefined && P.lastW !== P.w ? P.lastW : (P.w === 0 ? 1 : 0); switchWeapon(t === 0 && P.hasPrim === false ? (P.w === 1 ? 2 : 1) : t); }
  if (e.code === KB.nade) nadeDown();
  if (e.code === 'Digit4' || e.code === 'Digit5' || e.code === 'Digit6') selectNade(NADE_ORDER[+e.code.slice(-1) - 4]);
  if (e.code === 'Digit7') selectNade('mine'); if (e.code === 'Digit8') selectNade('trip');
  if (e.code === KB.mine || e.code === KB.trip) { const t = e.code === KB.mine ? 'mine' : 'trip'; if (!(P.gren && P.gren[t] > 0)) toast(t === 'mine' ? 'Мін немає' : 'Розтяжок немає', 1.2); else { P.gsel = t; throwNade(); } }
  if (!P.fly && (e.code === KB.crouch || (e.code === 'ControlLeft' && !Object.values(KB).includes('ControlLeft')))) P.crouch = save.crouchHold ? true : !P.crouch;
  if (e.code === KB.jump && !P.fly) jump();
  if (['Space', 'ArrowUp', 'ArrowDown', KB.jump, KB.board].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', (e) => { keys[e.code] = false; if (e.code === KB.nade) nadeUp(); if (save.crouchHold && state === 'play' && (e.code === KB.crouch || (e.code === 'ControlLeft' && !Object.values(KB).includes('ControlLeft')))) P.crouch = false; });
addEventListener('blur', () => { P.cook = 0; for (const k in keys) keys[k] = false; input.fire = false; });
let locked = false, lockedOnce = false;
function requestLock() {
  if (IS_TOUCH || AUTOTEST || !canvas.requestPointerLock) return;
  try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (e) {}
}
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === canvas;
  if (locked) lockedOnce = true;
  else if (state === 'play' && lockedOnce && !BUY.open) pause();
});
document.addEventListener('pointerlockerror', () => {});
let aimT = 0;
canvas.addEventListener('mousedown', (e) => {
  if (state !== 'play' || IS_TOUCH) return;
  audio();
  if (!locked) { requestLock(); }
  if (e.button === 0) { input.fire = true; if (L) fireWeapon(); }
  if (e.button === 2) { const w = L && WEAPONS[P.w]; if (w && w.melee) { if (L.time >= P.nextFire && P.alive && P.switching <= 0) meleeAttack(w, true); } else { input.tzoom = !input.tzoom; aimT = performance.now(); } }
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('mouseup', (e) => { if (e.button === 0) input.fire = false; if (e.button === 2 && performance.now() - aimT > 250) input.tzoom = false; }); // RMB: hold to aim, or a short click to stay in the sights
addEventListener('mousemove', (e) => {
  if (state !== 'play' || IS_TOUCH) return;
  if (!locked && !(e.buttons & 1)) return;
  const s = .0022 * save.sens * (P.zoom > .5 ? save.zsens : aimSens()); P.yaw -= e.movementX * s; P.pitch = clamp(P.pitch - e.movementY * s * (save.inv ? -1 : 1), -1.45, 1.45);
});
let wheelAcc = 0, wheelT = 0; // a trackpad or a smooth wheel sends dozens of small events per flick: add them up, one switch per notch, short cooldown
addEventListener('wheel', (e) => { if (state !== 'play' || BUY.open) return; const d = e.deltaY || e.deltaX; if (!d) return;
  const now = performance.now(); if (now - wheelT > 250) wheelAcc = 0; wheelAcc += e.deltaMode ? d * 40 : d; if (Math.abs(wheelAcc) < 40 || now - wheelT < 160) return;
  const dir = wheelAcc > 0 ? 1 : 2; wheelAcc = 0; wheelT = now; let n = (P.w + dir) % 3; if (n === 0 && P.hasPrim === false) n = (n + dir) % 3; switchWeapon(n); }, { passive: true });
document.addEventListener('visibilitychange', () => { if (mpOn()) mpSend({ t: 'away', on: document.hidden }); });
document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'play' && !AUTOTEST) pause(); });

/* touch controls */
const touchUI = $('#touch');
if (IS_TOUCH) {
  const joy = $('#joy'), knob = $('#knob'); let joyId = null, lookId = null, lx = 0, ly = 0, jcx = 0, jcy = 0;
  const btn = (id, down, up) => { const el = $(id); el.addEventListener('touchstart', (e) => { e.preventDefault(); audio(); el.classList.add('on'); down(); }, { passive: false }); el.addEventListener('touchend', (e) => { e.preventDefault(); el.classList.remove('on'); if (up) up(); }, { passive: false }); el.addEventListener('touchcancel', () => { el.classList.remove('on'); if (up) up(); }); };
  btn('#tFire', () => { input.fire = true; }, () => { input.fire = false; });
  btn('#tUse', () => { input.use = true; }, () => { input.use = false; });
  btn('#tReload', () => startReload());
  btn('#tJump', () => jump());
  btn('#tSwap', () => switchWeapon((P.w + 1) % 3));
  btn('#tGren', () => nadeDown(), () => nadeUp());
  btn('#tGsel', () => selectNade(NADE_ORDER[(NADE_ORDER.indexOf(P.gsel) + 1) % 3]));
  btn('#tCrouch', () => { P.crouch = !P.crouch; });
  btn('#tPause', () => pause());
  joy.addEventListener('touchstart', (e) => { e.preventDefault(); const t = e.changedTouches[0]; joyId = t.identifier; const r = joy.getBoundingClientRect(); jcx = r.left + r.width / 2; jcy = r.top + r.height / 2; }, { passive: false });
  canvas.addEventListener('touchstart', (e) => { e.preventDefault(); audio(); for (const t of e.changedTouches) { if (lookId === null && t.clientX > innerWidth * .35) { lookId = t.identifier; lx = t.clientX; ly = t.clientY; } } }, { passive: false });
  addEventListener('touchmove', (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === joyId) { let dx = t.clientX - jcx, dy = t.clientY - jcy; const d = Math.hypot(dx, dy), m = 50; if (d > m) { dx *= m / d; dy *= m / d; } input.jx = dx / m; input.jy = dy / m; knob.style.transform = `translate(${dx}px,${dy}px)`; }
      if (t.identifier === lookId) { const s = .005 * save.sens * (P.zoom > .5 ? save.zsens : aimSens()); P.yaw -= (t.clientX - lx) * s; P.pitch = clamp(P.pitch - (t.clientY - ly) * s * (save.inv ? -1 : 1), -1.45, 1.45); lx = t.clientX; ly = t.clientY; }
    }
  }, { passive: false });
  const end = (e) => { for (const t of e.changedTouches) { if (t.identifier === joyId) { joyId = null; input.jx = input.jy = 0; knob.style.transform = ''; } if (t.identifier === lookId) lookId = null; } };
  addEventListener('touchend', end); addEventListener('touchcancel', end);
}
export { requestLock, touchUI };
