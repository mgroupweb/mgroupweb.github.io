import '../core/math.js'; // keeps evaluation order
import { $, IS_TOUCH, persist, save } from '../core/config.js';
import { L, levelGroup, state } from '../core/state.js';
import { gunLight, vm } from '../weapons/viewmodel.js';
import { toast } from '../ui/hud.js';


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
  const c = new THREE.EffectComposer(renderer, rt); c.setPixelRatio(pr); c.setSize(w, h);
  c.addPass(new THREE.RenderPass(scene, camera));
  { const vp = new THREE.RenderPass(scene, camera); vp.clear = false; vp.clearDepth = true; const r0 = vp.render.bind(vp); vp.render = (...a) => { const bg = scene.background; scene.background = null; camera.layers.set(VM_LAYER); r0(...a); camera.layers.set(0); scene.background = bg; }; c.addPass(vp); } // hands on top; no background in that pass (a colour background would clear the world away)
  GFX.bloom = new THREE.UnrealBloomPass(new THREE.Vector2(w / 2, h / 2), .32, .45, .88); c.addPass(GFX.bloom);
  c.addPass(new THREE.ShaderPass({ // linear to sRGB, gentle contrast, a touch of warmth in highlights, vignette
    uniforms: { tDiffuse: { value: null } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
      vec3 toSRGB(vec3 c){ return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - .055, step(.0031308, c)); }
      void main(){ vec3 c = toSRGB(max(texture2D(tDiffuse, vUv).rgb, 0.0));
        c = mix(vec3(.5), c, 1.06); float l = dot(c, vec3(.299, .587, .114)); c = mix(vec3(l), c, 1.08);
        c += vec3(.012, .006, -.008) * smoothstep(.55, 1.0, l);
        vec2 d = vUv - .5; c *= 1.0 - dot(d, d) * .55; gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0); }`
  }));
  GFX.composer = c; return c;
}
function setGfx(mode) {
  GFX.mode = mode === 'normal' ? 'normal' : 'high';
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
function drawFrame() {
  const sep = vmPrep();
  if (GFX.mode === 'high' && GFX.composer) { GFX.composer.render(); return; }
  renderer.render(scene, camera); if (!sep) return;
  const bg = scene.background; scene.background = null; renderer.autoClear = false; renderer.clearDepth(); camera.layers.set(VM_LAYER); renderer.render(scene, camera); camera.layers.set(0); renderer.autoClear = true; scene.background = bg;
}
function gfxWatch(dt, fps) { // drop to normal quality if the machine can't keep up
  if (state !== 'play' || document.hidden || !L || L.time < 6) return;
  GFX.slowT = fps < 30 ? GFX.slowT + dt : Math.max(0, GFX.slowT - dt * 2);
  if (GFX.mode !== 'high') { if (GFX.slowT > 5 && GFX.auto > .55) { GFX.auto *= .8; GFX.slowT = 0; applyRender(); } return; } // still slow: draw fewer pixels
  if (GFX.slowT > 8) { setGfx('normal'); save.gfx = 'normal'; persist(); if (typeof toast === 'function') toast('Графіку знижено до звичайної для плавності', 2.5); const el = $('#gfx'); if (el) el.value = 'normal'; }
}
{ const pm = new THREE.PMREMGenerator(renderer), room = new THREE.RoomEnvironment(); // dimmed studio room: soft reflections, not extra light
  room.traverse((o) => { if (o.isLight) o.intensity *= .3; if (o.material && o.material.isMeshBasicMaterial) o.material.color.multiplyScalar(.3); });
  scene.environment = pm.fromScene(room, .04).texture; pm.dispose(); }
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
addEventListener('resize', resize); resize(); setGfx(save.gfx || (IS_TOUCH ? 'normal' : 'high')); applyRender();
export { GFX, applyRender, camera, canvas, drawFrame, gfxWatch, renderer, scene, setGfx };
