import { applyRender } from '../engine/renderer.js';
import { master } from '../engine/audio.js';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const AUTOTEST = params.has('autotest');
const GOD = params.has('god'), BOTDBG = params.has('botdbg'); // ?botdbg: draw what the bots think
const TS = Math.max(1, Math.min(6, +params.get('ts') || 1));
const IS_TOUCH = matchMedia('(pointer:coarse)').matches;
const SAVE_KEY = 'mgroup-strike-v1';
const save = (() => { try { return JSON.parse(localStorage.getItem(SAVE_KEY)) || {}; } catch (e) { return {}; } })();
save.unlocked = save.unlocked || 1; save.stars = save.stars || {}; save.sens = save.sens || 1;
const SET_DEF = { sens: 1, vol: 100, fov: 74, inv: false, xh: '#e9fbff', fps: false, voice: true,
  zsens: .3, crouchHold: false, vVol: 100, stVol: 100, bright: 1.12, rscale: 100, bob: true, autoRel: true,
  xhSize: 8, xhThick: 2, xhDot: true, xhDyn: true, radar: true, radarSize: 150, ui: 100 };
const KB_DEF = { fwd: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD', jump: 'Space', crouch: 'KeyC', walk: 'ShiftLeft', reload: 'KeyR', use: 'KeyE', nade: 'KeyG', quick: 'KeyQ', buy: 'KeyB', board: 'Tab', mine: 'KeyM', trip: 'KeyN' };
const KB_NAME = { fwd: 'Вперед', back: 'Назад', left: 'Ліворуч', right: 'Праворуч', jump: 'Стрибок', crouch: 'Присід', walk: 'Тихий крок', reload: 'Перезарядка', use: 'Дія (підняти, бомба)', nade: 'Кинути гранату', mine: 'Поставити міну', trip: 'Натягнути розтяжку', quick: 'Попередня зброя', buy: 'Закупівля (Підрив)', board: 'Рахунок (онлайн)' };
for (const k in SET_DEF) if (save[k] === undefined) save[k] = SET_DEF[k];
save.kb = Object.assign({}, KB_DEF, save.kb || {});
const KB = save.kb;
const keyLabel = (c) => !c ? '...' : c.startsWith('Key') ? c.slice(3) : c.startsWith('Digit') ? c.slice(5) : ({ Space: 'Пробіл', ShiftLeft: 'Shift', ShiftRight: 'Shift пр.', ControlLeft: 'Ctrl', ControlRight: 'Ctrl пр.', AltLeft: 'Alt', AltRight: 'Alt пр.', CapsLock: 'Caps', Tab: 'Tab', Backquote: '`', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Enter: 'Enter', Backspace: 'Backspace' })[c] || c.replace('Numpad', 'Num ');
const XH_COLORS = ['#e9fbff', '#40d0ff', '#3dff8f', '#ffe14b', '#ff4d5e', '#ff6bd6'];
function applySettings() {
  const rs = document.documentElement.style;
  rs.setProperty('--xh', save.xh); rs.setProperty('--xhl', save.xhSize + 'px'); rs.setProperty('--xht', save.xhThick + 'px'); rs.setProperty('--ui', save.ui / 100);
  const xhEl = document.getElementById('xh'); if (xhEl) xhEl.classList.toggle('nodot', !save.xhDot);
  const rd = document.getElementById('radar'); if (rd) { rd.style.display = save.radar ? '' : 'none'; const px = save.radarSize; if (rd.width !== px) { rd.width = rd.height = px; } rd.style.width = rd.style.height = px + 'px'; }
  if (typeof applyRender === 'function') applyRender();
  if (master) master.gain.value = .55 * save.vol / 100;
  const f = document.getElementById('fps'); if (f && !save.fps && !params.has('fps')) f.style.display = 'none';
}
const persist = () => { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) {} };
export { $, AUTOTEST, BOTDBG, GOD, IS_TOUCH, KB, KB_DEF, KB_NAME, SET_DEF, TS, XH_COLORS, applySettings, keyLabel, params, persist, save };
