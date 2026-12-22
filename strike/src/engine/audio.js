import './assets.js'; // keeps evaluation order
import { AUTOTEST, applySettings, save } from '../core/config.js';
import { clamp } from '../core/math.js';
import { L, P, solids } from '../core/state.js';
import { hasLOS } from '../physics/world.js';
import { GUNS, GUN_CODES } from '../weapons/catalog.js';
import { eyeP } from '../bots/ai.js';


/* ================= AUDIO (synthesized, original) ================= */
let AC = null, noiseBuf = null, master = null;
applySettings(); // after master exists (crosshair colour, fps counter)
function audio() {
  if (!AC) {
    try {
      AC = new (window.AudioContext || window.webkitAudioContext)();
      master = AC.createGain(); master.gain.value = .55 * save.vol / 100; master.connect(AC.destination);
      noiseBuf = AC.createBuffer(1, AC.sampleRate * .5, AC.sampleRate);
      const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    } catch (e) { AC = null; }
    loadSounds();
  }
  if (AC && AC.state === 'suspended') AC.resume().catch(() => {});
  return AC;
}
function sfxNoise(vol, freq, dur, pan) {
  if (!AC || AUTOTEST) return;
  const t = AC.currentTime, s = AC.createBufferSource(); s.buffer = noiseBuf;
  const f = AC.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq;
  const g = AC.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + dur);
  let node = g;
  if (AC.createStereoPanner) { const p = AC.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan || 0)); g.connect(p); node = p; }
  s.connect(f); f.connect(g); node.connect(master); s.start(t); s.stop(t + dur + .02);
}
// footsteps: band-passed noise + a short body tone per surface; pan and distance from the listener
const STEP_SURF = {
  carpet: { f: 700, q: .7, v: .16, d: .07, t: 0 }, tile: { f: 3200, q: 2.5, v: .22, d: .05, t: 1900 }, concrete: { f: 1500, q: 1.2, v: .24, d: .07, t: 0 },
  asphalt: { f: 1100, q: .9, v: .26, d: .09, t: 0 }, metal: { f: 2600, q: 4, v: .22, d: .12, t: 640 }, wood: { f: 420, q: 1.4, v: .3, d: .09, t: 180 }
};
const FLOOR_SURF = { dirty_carpet: 'carpet', interior_tiles: 'tile', smooth_concrete_floor: 'concrete', asphalt_02: 'asphalt', metal_plate: 'metal', sand_03: 'sand', tarred_gravel: 'gravel' };
const STEP_REC = { carpet: ['boots', 2600, .55], tile: ['tile', 0, .8], concrete: ['boots', 0, .85], asphalt: ['gravel', 0, .7], metal: ['metal', 0, .75], wood: ['wood', 0, .85] }; // recording, low-pass, volume
function sfxStep(surf, vol, pan) {
  vol *= save.stVol / 100; if (!AC || AUTOTEST || vol < .01) return;
  { const r = STEP_REC[surf] || STEP_REC.concrete; if (sfxPlay('st_' + r[0] + '_' + ((Math.random() * 4) | 0), r[2] * vol * 1.6, pan, .92 + Math.random() * .16, r[1])) return; }
  const c = STEP_SURF[surf] || STEP_SURF.concrete, t = AC.currentTime, s = AC.createBufferSource(); s.buffer = noiseBuf; s.playbackRate.value = .85 + Math.random() * .3;
  const f = AC.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = c.f * (.9 + Math.random() * .2); f.Q.value = c.q;
  const g = AC.createGain(), v = c.v * vol; g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(v, t + .006); g.gain.exponentialRampToValueAtTime(.0008, t + c.d);
  let out = g; if (AC.createStereoPanner) { const p = AC.createStereoPanner(); p.pan.value = clamp(pan || 0, -1, 1); g.connect(p); out = p; }
  s.connect(f); f.connect(g); out.connect(master); s.start(t); s.stop(t + c.d + .03);
  if (c.t) { const o = AC.createOscillator(), og = AC.createGain(); o.type = 'triangle'; o.frequency.setValueAtTime(c.t * (.95 + Math.random() * .1), t); o.frequency.exponentialRampToValueAtTime(c.t * .7, t + c.d);
    og.gain.setValueAtTime(v * .35, t); og.gain.exponentialRampToValueAtTime(.0005, t + c.d * 1.2); o.connect(og); og.connect(g.numberOfOutputs ? out : master); o.start(t); o.stop(t + c.d * 1.3); }
}
function surfaceAt(x, z, y) {
  if (y > .05) for (const b of solids) if (Math.abs(b.h - y) < .08 && x > b.minx - .3 && x < b.maxx + .3 && z > b.minz - .3 && z < b.maxz + .3) return b.mat || 'metal';
  return FLOOR_SURF[L.theme.floor] || 'concrete';
}
const stepTmp = new THREE.Vector3();
function stepAt(pos, vol) { // a footstep somewhere in the world, heard from the camera
  const dx = pos.x - P.pos.x, dz = pos.z - P.pos.z, d = Math.hypot(dx, dz); if (d > 24) return;
  const rx = Math.cos(P.yaw), rz = -Math.sin(P.yaw), pan = d > .1 ? (dx * rx + dz * rz) / d * .85 : 0;
  let k = Math.pow(1 - d / 24, 1.6) * vol; if (!hasLOS(eyeP, stepTmp.set(pos.x, (pos.y || 0) + .4, pos.z))) k *= .55;
  sfxStep(surfaceAt(pos.x, pos.z, pos.y || 0), k, pan);
}
function sfxTone(freq, dur, vol, type, slide) {
  if (!AC || AUTOTEST) return;
  const t = AC.currentTime, o = AC.createOscillator(), g = AC.createGain();
  o.type = type || 'square'; o.frequency.setValueAtTime(freq, t); if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + dur);
  o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + .02);
}
// recorded sounds (CC0, see assets/CREDITS.md): gun shots + announcer lines; the synth below stays as the fallback
const SND = {}, SNDRAW = {}, SND_KEYS = ['rifle', 'pistol', 'smg', 'shotgun', 'sniper', 'revolver',
  'st_boots_0', 'st_boots_1', 'st_boots_2', 'st_boots_3', 'st_tile_0', 'st_tile_1', 'st_tile_2', 'st_tile_3', 'st_metal_0', 'st_metal_1', 'st_metal_2', 'st_metal_3',
  'st_wood_0', 'st_wood_1', 'st_wood_2', 'st_wood_3', 'st_gravel_0', 'st_gravel_1', 'st_gravel_2', 'st_gravel_3', 'boom_big', 'boom_frag',
  'v_round_1', 'v_round_2', 'v_round_3', 'v_round_4', 'v_round_5', 'v_final_round', 'v_fight', 'v_you_win', 'v_you_lose', 'v_tie', 'v_multi_kill', 'v_game_over', 'v_winner', 'v_prepare'];
function loadSounds() {
  if (!AC || AUTOTEST) return;
  for (const k of SND_KEYS) if (SND[k] === undefined) {
    SND[k] = 0; (SNDRAW[k] ? Promise.resolve(SNDRAW[k]) : fetch('assets/sfx/' + k + '.m4a').then((r) => r.ok ? r.arrayBuffer() : Promise.reject(r.status))).then((b) => new Promise((ok, no) => AC.decodeAudioData(b, ok, no))).then((buf) => { SND[k] = buf; }).catch(() => { SND[k] = null; });
  }
}
function sfxPlay(k, vol, pan, rate, lp) {
  const b = SND[k]; if (!AC || AUTOTEST || !b || !b.duration) return false;
  const src = AC.createBufferSource(); src.buffer = b; src.playbackRate.value = rate || .95 + Math.random() * .1;
  let node = src; if (lp && lp < 20000) { const f = AC.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lp; node.connect(f); node = f; }
  if (pan && AC.createStereoPanner) { const pn = AC.createStereoPanner(); pn.pan.value = clamp(pan, -1, 1); node.connect(pn); node = pn; }
  const g = AC.createGain(); g.gain.value = vol; node.connect(g); g.connect(master); src.start(); return true;
}
let voiceT = 0;
function voice(k) { // announcer: one line at a time, can be switched off in the settings
  if (save.voice === false || performance.now() < voiceT) return; if (save.vVol > 0 && sfxPlay('v_' + k, save.vVol / 100, 0, 1)) voiceT = performance.now() + SND['v_' + k].duration * 1000 + 150;
}
const GUN_SFX = (code) => { const g = GUNS[GUN_CODES[code]]; return g && g.sfx && g.sfx !== 'knife' ? g.sfx : 'rifle'; };
const SFX = {
  rifle() { if (sfxPlay('rifle', .75)) return; sfxNoise(.5, 2600, .16); sfxTone(140, .09, .35, 'sine', 45); },
  pistol() { if (sfxPlay('pistol', .7)) return; sfxNoise(.45, 3200, .12); sfxTone(220, .07, .25, 'sine', 70); },
  knife() { sfxNoise(.22, 5200, .08); sfxTone(900, .05, .07, 'triangle', 380); },
  stab() { sfxNoise(.3, 900, .1); sfxTone(160, .06, .2, 'sine', 80); },
  toss() { sfxNoise(.14, 1400, .12); },
  gl() { sfxTone(95, .12, .5, 'sine', 40); sfxNoise(.35, 900, .12); },
  flame() { const t = performance.now(); if (t - (SFX.flameT || 0) < 140) return; SFX.flameT = t; sfxNoise(.3, 650, .22); sfxNoise(.12, 2400, .15); },
  ric() { sfxTone(3400 + Math.random() * 1200, .22, .05, 'triangle', 900); },
  clink() { sfxTone(2300, .04, .1, 'triangle', 1700); },
  glass(p) { const k = p ? clamp(1 - p.distanceTo(P.pos) / 30, .15, 1) : 1; sfxNoise(.55 * k, 9000, .32); sfxNoise(.3 * k, 3500, .12); for (let i = 0; i < 6; i++) setTimeout(() => sfxTone(2600 + Math.random() * 3200, .05 + Math.random() * .08, .12 * k, 'triangle', 1800 + Math.random() * 2000), 40 + i * (30 + Math.random() * 60)); },
  frag(d) { const v = clamp(1 - d / 60, .15, 1); if (sfxPlay('boom_frag', 1.1 * v, 0, .95 + Math.random() * .1, clamp(18000 - d * 300, 1800, 18000))) { sfxTone(52, .45, .45 * v, 'sine', 22); return; } sfxNoise(.95 * v, 700, .8); sfxTone(52, .55, .75 * v, 'sine', 22); },
  bang(d) { const v = clamp(1 - d / 50, .15, 1); sfxNoise(.85 * v, 3200, .3); },
  ring(k) { sfxTone(3300, 1.2 + k, .05 + k * .03, 'sine', 3150); },
  smoke() { sfxNoise(.22, 4200, 1.4); },
  shotgun() { if (sfxPlay('shotgun', .85)) { setTimeout(() => sfxNoise(.12, 2200, .06), 380); return; } sfxNoise(.75, 1500, .32); sfxTone(85, .16, .5, 'sine', 35); setTimeout(() => sfxNoise(.12, 2200, .06), 380); },
  sniper() { if (sfxPlay('sniper', .9)) return; sfxNoise(.8, 2000, .45); sfxTone(70, .22, .55, 'sine', 30); },
  smg() { if (sfxPlay('smg', .6)) return; sfxNoise(.38, 3400, .09); sfxTone(180, .05, .22, 'sine', 70); },
  revolver() { if (sfxPlay('revolver', .8)) return; sfxNoise(.6, 2400, .22); sfxTone(120, .1, .4, 'sine', 40); },
  bot(dist, pan, code) { // someone else's shot: quieter and duller with distance
    if (sfxPlay(GUN_SFX(code | 0), clamp(.62 - dist / 70, .05, .62), pan, 0, clamp(16000 - dist * 420, 1400, 16000))) return;
    const v = Math.max(.04, .32 - dist / 120); sfxNoise(v, 1500, .14, pan); sfxTone(520, .05, v * .4, 'square', 260); },
  empty() { sfxTone(1800, .03, .15, 'square'); },
  jump() { sfxNoise(.12, 900, .06); },
  boing() { sfxTone(140, .22, .14, 'triangle', 420); sfxNoise(.14, 700, .06); },
  land() { sfxNoise(.22, 500, .09); sfxTone(90, .06, .18, 'sine', 50); },
  chip() { sfxNoise(.1, 4200, .05); },
  reload() { sfxTone(900, .04, .15, 'square'); setTimeout(() => sfxTone(600, .05, .15, 'square'), 380); },
  hit() { sfxTone(1500, .05, .12, 'triangle', 900); },
  head() { sfxTone(2200, .08, .18, 'triangle', 1400); },
  hurt() { sfxNoise(.3, 600, .2); },
  kill() { sfxTone(300, .25, .2, 'sawtooth', 60); },
  beep() { sfxTone(1250, .07, .14, 'sine'); },
  pick() { sfxTone(660, .08, .18, 'triangle', 1320); },
  win() { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => sfxTone(f, .2, .2, 'triangle'), i * 120)); },
  boom() { if (sfxPlay('boom_big', 1.3, 0, .85)) { sfxTone(45, 1.1, .55, 'sine', 20); return; } sfxNoise(.9, 400, 1.4); sfxTone(80, 1, .5, 'sine', 25); }
};
export { SFX, SNDRAW, SND_KEYS, audio, master, sfxNoise, sfxStep, sfxTone, stepAt, surfaceAt, voice };
