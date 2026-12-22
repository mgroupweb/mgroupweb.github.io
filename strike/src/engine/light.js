// Light of a room as a map seen from above: pools under the lamps that work, dimmer corners behind walls. Every lit material reads it (walls, floor, people, weapons),
// and the picture pass uses the same map for the haze in the air. Open maps keep the sun and use its shadow map instead.
import { armRoom } from '../weapons/arms.js';
export const ROOM = { rmTex: { value: null }, rmBox: { value: new THREE.Vector4(1, 1, 3.4, 0) } }; // 1/W, 1/H, ceiling height, on
export const AIR = { sun: null, mode: 0, tint: new THREE.Color(1, 1, 1), dens: 0, gloss: 0, wet: 0 }; // read by post.js
const blank = ROOM.rmTex.value = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, THREE.RGBAFormat); blank.needsUpdate = true;
export function roomFx(sh) {
  if (sh.fragmentShader.indexOf('#include <aomap_fragment>') < 0 || sh.vertexShader.indexOf('#include <project_vertex>') < 0) return;
  Object.assign(sh.uniforms, ROOM);
  sh.vertexShader = 'varying vec3 vRm;\n' + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
  #ifdef USE_INSTANCING
    vRm = (modelMatrix * instanceMatrix * vec4(transformed, 1.)).xyz;
  #else
    vRm = (modelMatrix * vec4(transformed, 1.)).xyz;
  #endif`);
  sh.fragmentShader = 'varying vec3 vRm; uniform sampler2D rmTex; uniform vec4 rmBox;\n' + sh.fragmentShader.replace('#include <aomap_fragment>', `#include <aomap_fragment>
  if (rmBox.w > .5) { vec3 rn = vec3(0.);
    #if __VERSION__ >= 300
      rn = normalize(cross(dFdx(vRm), dFdy(vRm)));
    #endif
    vec4 rg = texture2D(rmTex, (vRm.xz + rn.xz * .4) * rmBox.xy + .5); float rq = mix(rg.r, rg.g, smoothstep(.25, .85, vRm.y / rmBox.z)); rq = mix(rq, rg.b, step(rn.y, -.6)) * 2.;
    vec3 rc = mix(vec3(.90, .96, 1.08), vec3(1.04, 1., .95), smoothstep(.5, 1.25, rq)) * rq;
    reflectedLight.directDiffuse *= rc; reflectedLight.indirectDiffuse *= rc; reflectedLight.indirectSpecular *= mix(vec3(1.), rc, .8); }`);
}
THREE.Material.prototype.onBeforeCompile = roomFx; armRoom(roomFx);
export function bakeRoom(W, H, lamps, h, open) { // open(col, row): light passes over this cell
  const K = 3, w = Math.ceil(W * K), d = Math.ceil(H * K), A = new Float32Array(w * d), B = new Float32Array(w * d), R = Math.max(7, h * 2.4), ha = h - .8, hb = 1.2; let sum = 0, sb = 0, n = 0;
  for (const [x, z] of lamps) { const cx = (x + W / 2) * K, cz = (z + H / 2) * K, r = R * K;
    for (let j = Math.max(0, cz - r | 0); j < Math.min(d, cz + r); j++) for (let i = Math.max(0, cx - r | 0); i < Math.min(w, cx + r); i++) {
      const dx = (i + .5 - cx) / K, dz = (j + .5 - cz) / K, q = dx * dx + dz * dz; if (q > R * R) continue; const st = Math.ceil(Math.sqrt(q) / .4); let vis = 1;
      for (let s = 1; s < st; s++) if (!open((cx + (i + .5 - cx) * s / st) / K | 0, (cz + (j + .5 - cz) * s / st) / K | 0)) { vis = 0; break; }
      if (!vis) continue; const f = 1 - q / (R * R); A[j * w + i] += Math.pow(ha * ha / (ha * ha + q), 1.6) * f; B[j * w + i] += Math.pow(hb * hb / (hb * hb + q), 1.1) * f; } }
  for (let j = 0; j < d; j++) for (let i = 0; i < w; i++) if (open(i / K | 0, j / K | 0)) { sum += A[j * w + i]; sb += B[j * w + i]; n++; }
  const ma = Math.max(.001, sum / n), mb = Math.max(.001, sb / n), out = new Uint8Array(w * d * 4), C = Float32Array.from(A), t = new Float32Array(w * d);
  const blur = (s, o, n1, m1, st, sm, r) => { for (let j = 0; j < m1; j++) for (let i = 0; i < n1; i++) { let q = 0, c = 0; for (let k = -r; k <= r; k++) { const p = i + k; if (p < 0 || p >= n1) continue; q += s[j * sm + p * st]; c++; } o[j * sm + i * st] = q / c; } };
  for (const r of [1]) for (const S of [A, B]) { blur(S, t, w, d, 1, w, r); blur(t, S, d, w, w, 1, r); } for (let k = 0; k < 2; k++) { blur(C, t, w, d, 1, w, 7); blur(t, C, d, w, w, 1, 7); }
  for (let i = 0; i < w * d; i++) { const bn = C[i] / ma, v = (x) => Math.max(0, Math.min(255, x * 127.5)); out[i * 4] = v(.50 + bn * .22 + A[i] / ma * .42); out[i * 4 + 1] = v(.54 + bn * .2 + B[i] / mb * .34); out[i * 4 + 2] = v(.5 + bn * .5); out[i * 4 + 3] = v(A[i] / ma * .8); }
  if (ROOM.rmTex.value !== blank) ROOM.rmTex.value.dispose(); const x = ROOM.rmTex.value = new THREE.DataTexture(out, w, d, THREE.RGBAFormat); x.magFilter = x.minFilter = THREE.LinearFilter; x.needsUpdate = true; ROOM.rmBox.value.set(1 / W, 1 / H, h, 1);
}
export function noRoom() { ROOM.rmBox.value.w = 0; }
