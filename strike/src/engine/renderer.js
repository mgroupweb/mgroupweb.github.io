import '../core/math.js'; // keeps evaluation order
import { $, IS_TOUCH, persist, save } from '../core/config.js';
import { L, levelGroup, state } from '../core/state.js';
import { gunLight, vm } from '../weapons/viewmodel.js';
import { toast } from '../ui/hud.js';
import { AOPass, GRADE, depthTex } from './post.js';


/* ================= RENDERER ================= */
const canvas = $('#c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !IS_TOUCH, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, IS_TOUCH ? 1.25 : 1.5));
renderer.outputEncoding = THREE.sRGBEncoding;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.12;
renderer.physicallyCorrectLights = false;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(74, 1, 0.05, 220);
camera.rotation.order = 'YXZ';
scene.add(camera);
// graphics: 'high' = post (bloom, grade, vignette, MSAA target); 'normal' = direct render. Both get tone mapping, env reflections, normal/roughness maps
const GFX = { auto: 1, mode: null, composer: null, bloom: null, slowT: 0 };
function gfxPost() {
  if (GFX.composer) return GFX.composer;
  const w = innerWidth, h = innerHeight, pr = renderer.getPixelRatio(), gl2 = renderer.capabilities.isWebGL2;
  const rt = gl2 && THREE.WebGLMultisampleRenderTarget ? new THREE.WebGLMultisampleRenderTarget(w * pr, h * pr, { format: THREE.RGBAFormat, type: THREE.HalfFloatType, stencilBuffer: true }) : new THREE.WebGLRenderTarget(w * pr, h * pr, { type: THREE.HalfFloatType, stencilBuffer: true }); // depth+stencil = 24-bit depth: a 16-bit one made windows and wall decor shimmer in stripes
  if (rt.samples !== undefined) rt.samples = 4;
  if (gl2) rt.depthTexture = depthTex(); // the world's depth, for ambient occlusion
  const c = new THREE.EffectComposer(renderer, rt); if (gl2) c.renderTarget2.depthTexture = depthTex(); c.setPixelRatio(pr); c.setSize(w, h);
  c.addPass(new THREE.RenderPass(scene, camera)); if (gl2) c.addPass(GFX.ao = new AOPass(camera));
  { const vp = new THREE.RenderPass(scene, camera); vp.clear = false; vp.clearDepth = true; const r0 = vp.render.bind(vp); vp.render = (...a) => { const bg = scene.background; scene.background = null; camera.layers.set(VM_LAYER); r0(...a); camera.layers.set(0); scene.background = bg; }; c.addPass(vp); } // hands on top; no background in that pass (a colour background would clear the world away)
  GFX.bloom = new THREE.UnrealBloomPass(new THREE.Vector2(w / 2, h / 2), .20, .62, 1.05); c.addPass(GFX.bloom);
  GFX.grade = new THREE.ShaderPass(GRADE); c.addPass(GFX.grade);
  GFX.composer = c; return c;
}
function setGfx(mode) {
  GFX.mode = mode === 'normal' ? 'normal' : 'high'; const tm = GFX.mode === 'high' ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping; if (renderer.toneMapping !== tm) { renderer.toneMapping = tm; scene.traverse((o) => { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { m.needsUpdate = true; }); }); } // on 'high' the frame keeps its full light range until the film pass
  if (GFX.mode === 'high') gfxPost();
  GFX.slowT = 0;
}
// hands and weapon are drawn in their own pass on top of the world (layer 1, depth cleared): a wall or a parked car never cuts through the arm
const VM_LAYER = 1; let vmLights = null, vmLightsFor = null;
function vmPrep() {
  if (typeof vm === 'undefined') return false;
  vm.traverse((o) => { if (o.layers.mask !== 2) o.layers.set(VM_LAYER); });
  if (vmLightsFor !== levelGroup) { vmLightsFor = levelGroup; vmLights = []; scene.traverse((o) => { if (o.isLight) vmLights.push(o); }); }
  vmLights.forEach((l) => l.layers.enable(VM_LAYER)); gunLight.layers.enable(VM_LAYER); return true;
}
let frameN = 0, dynOn = null;
function unitShadows(root) { root.traverse((o) => { if (o.userData.unit) o.castShadow = GFX.mode === 'high'; }); }
function drawFrame() {
  const sep = vmPrep(), hi = GFX.mode === 'high'; frameN++;
  if (hi !== dynOn) { dynOn = hi; unitShadows(scene); renderer.shadowMap.needsUpdate = true; } else if (hi && frameN % 2) renderer.shadowMap.needsUpdate = true; // people and everything that moves cast live shadows
  if (GFX.grade) { const u = GFX.grade.uniforms; u.expo.value = renderer.toneMappingExposure; u.time.value = frameN % 1000 * .017; u.px.value.set(1 / canvas.width, 1 / canvas.height); }
  if (GFX.mode === 'high' && GFX.composer) { GFX.composer.render(); return; }
  renderer.render(scene, camera); if (!sep) return;
  const bg = scene.background; scene.background = null; renderer.autoClear = false; renderer.clearDepth(); camera.layers.set(VM_LAYER); renderer.render(scene, camera); camera.layers.set(0); renderer.autoClear = true; scene.background = bg;
}
function gfxWatch(dt, fps) { // drop to normal quality if the machine can't keep up
  if (state !== 'play' || document.hidden || !L || L.time < 6) return;
  const soft = GFX.mode === 'high' && GFX.auto > .7; GFX.slowT = fps < (soft ? 48 : 30) ? GFX.slowT + dt : Math.max(0, GFX.slowT - dt * 2);
  if (GFX.mode !== 'high') { if (GFX.slowT > 5 && GFX.auto > .55) { GFX.auto *= .8; GFX.slowT = 0; applyRender(); } return; } // still slow: draw fewer pixels
  if (soft) { if (GFX.slowT > 4) { GFX.auto *= .85; GFX.slowT = 0; applyRender(); } return; } // first draw fewer pixels, keep the look
  if (GFX.slowT > 8) { setGfx('normal'); save.gfx = 'normal'; persist(); if (typeof toast === 'function') toast('Графіку знижено до звичайної для плавності', 2.5); const el = $('#gfx'); if (el) el.value = 'normal'; }
}
let roomEnv = null;
{ const pm = new THREE.PMREMGenerator(renderer), room = new THREE.RoomEnvironment(); // dimmed studio room: soft reflections, not extra light
  room.traverse((o) => { if (o.isLight) o.intensity *= .3; if (o.material && o.material.isMeshBasicMaterial) o.material.color.multiplyScalar(.3); });
  roomEnv = scene.environment = pm.fromScene(room, .04).texture; pm.dispose(); }
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  if (GFX.composer) { GFX.composer.setSize(w, h); GFX.bloom.resolution.set(w / 2, h / 2); }
  $('#rotate').classList.toggle('need', IS_TOUCH);
}
function applyRender() {
  renderer.toneMappingExposure = save.bright;
  const pr = Math.min(devicePixelRatio || 1, IS_TOUCH ? 1.25 : 1.5) * save.rscale / 100 * GFX.auto;
  if (Math.abs(renderer.getPixelRatio() - pr) > .001) { renderer.setPixelRatio(pr); if (GFX.composer) GFX.composer.setPixelRatio(pr); resize(); }
}
if (!save.gfxV) { save.gfxV = 2; if (!IS_TOUCH) save.gfx = 'high'; persist(); } // once: the new picture lives on the high setting; a slow computer still steps down by itself
addEventListener('resize', resize); resize(); setGfx(save.gfx || (IS_TOUCH ? 'normal' : 'high')); applyRender();
export { GFX, applyRender, camera, canvas, drawFrame, gfxWatch, renderer, roomEnv, scene, setGfx, unitShadows };
