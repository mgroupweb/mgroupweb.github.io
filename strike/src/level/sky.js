// Sky dome with clouds and a sun, and the light it reflects on every surface of an open map
import { V3 } from '../core/math.js';
import { camera, renderer, roomEnv, scene } from '../engine/renderer.js';
const U = { top: { value: new THREE.Color() }, mid: { value: new THREE.Color() }, hor: { value: new THREE.Color() }, sun: { value: new V3(0, 1, 0) }, sunC: { value: new THREE.Color() }, cloud: { value: .5 }, night: { value: 0 }, time: { value: 0 } };
const mat = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: U,
  vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform vec3 top, mid, hor, sun, sunC; uniform float cloud, night, time; varying vec3 vD;
    float h(vec2 p){ p = fract(p * vec2(.1031, .1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
    float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1,0)), f.x), mix(h(i + vec2(0,1)), h(i + vec2(1,1)), f.x), f.y); }
    float fbm(vec2 p){ float a = .5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * n(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.1; a *= .5; } return s; }
    void main(){ vec3 d = normalize(vD); float y = max(d.y, 0.0);
      vec3 c = mix(hor, mid, smoothstep(0.0, .22, y)); c = mix(c, top, smoothstep(.16, .85, y));
      float s = max(dot(d, sun), 0.0); c += sunC * (pow(s, 7.0) * .16 + pow(s, 90.0) * .4);
      if (d.y > .015) { vec2 p = d.xz / (d.y + .16) * 1.35 + time * .004; float q = fbm(p), cov = smoothstep(1.02 - cloud, 1.28 - cloud, q + .28 * n(p * .35));
        float lit = clamp(.62 + (q - fbm(p + sun.xz * .22)) * 2.6, 0.0, 1.15); vec3 cl = mix(mix(mid, top, .35) * .72 + hor * mix(.14, .03, night), mix(mix(vec3(1.0), sunC, .35), hor * .55 + sunC * .06, night), lit); cl += sunC * pow(s, 10.0) * .3 * (1.0 - cov);
        c = mix(c, cl, cov * .93 * smoothstep(.015, .16, d.y)); }
      c += sunC * smoothstep(.99955, .9998, s) * 6.0 * (1.0 - night);
      if (d.y < 0.0) c = mix(hor, hor * .45, smoothstep(0.0, -.25, d.y));
      gl_FragColor = vec4(c, 1.0);
      #include <tonemapping_fragment>
      #include <encodings_fragment>
    }` });
const geo = new THREE.SphereGeometry(190, 40, 20); let env = null, dome = null, probe = null;
export function buildSky(cols, sunPos, sunColor, fog, group, cloud) { // cols: top, upper, lower, horizon
  const c = (x) => new THREE.Color(x).convertSRGBToLinear(), t = c(cols[0]), lum = t.r * .3 + t.g * .6 + t.b * .1;
  U.top.value.copy(t); U.mid.value.copy(c(cols[1])); U.hor.value.copy(c(cols[3])).lerp(c(cols[2]), .35); U.sun.value.copy(sunPos).normalize(); U.sunC.value.set(sunColor); U.night.value = lum < .03 ? 1 : 0; U.cloud.value = cloud == null ? .5 : cloud;
  if (fog) fog.color.copy(U.hor.value).convertLinearToSRGB(); // the haze far away has the colour of the horizon
  dome = new THREE.Mesh(geo, mat); dome.frustumCulled = false; dome.renderOrder = -10; dome.onBeforeRender = () => { U.time.value = performance.now() / 1000; }; group.add(dome);
  if (!probe) { probe = new THREE.Scene(); probe.add(new THREE.Mesh(geo, mat)); }
  const pm = new THREE.PMREMGenerator(renderer), old = env, tm = renderer.toneMapping; renderer.toneMapping = THREE.NoToneMapping; env = pm.fromScene(probe, .02, 1, 400); renderer.toneMapping = tm; pm.dispose(); if (old) old.dispose(); scene.environment = env.texture;
}
export function noSky() { dome = null; scene.environment = roomEnv; if (env) { env.dispose(); env = null; } }
export function skyTick() { if (dome) dome.position.copy(camera.position); }
