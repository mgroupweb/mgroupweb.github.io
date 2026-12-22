// Frame finishing on the "high" setting: ambient occlusion and light in the air from the depth buffer, reflections on polished and wet floors, then the film grade
import { AIR, ROOM } from './light.js';
export function depthTex() { const t = new THREE.DepthTexture(1, 1, THREE.UnsignedInt248Type); t.format = THREE.DepthStencilFormat; t.minFilter = t.magFilter = THREE.NearestFilter; return t; }
const VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const LIN = 'uniform highp sampler2D tDepth; uniform vec2 nf; float vz(vec2 uv){ float d = texture2D(tDepth, uv).x; return nf.x * nf.y / (nf.y - d * (nf.y - nf.x)); }';
const V2 = () => ({ value: new THREE.Vector2() });
// half-size passes sample exactly between two depth texels, so positions are always taken at a texel centre (fs = full size): otherwise whole rows flip
const PASS = (uniforms, fragmentShader) => new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, toneMapped: false, uniforms: Object.assign({ tDepth: { value: null }, nf: V2(), px: V2(), tn: V2(), cw: { value: new THREE.Matrix4() }, fs: V2() }, uniforms), vertexShader: VS, fragmentShader });
const POS = 'uniform vec2 fs; vec3 P(vec2 uv){ uv = (floor(uv * fs + .25) + .5) / fs; float z = vz(uv); return vec3((uv * 2.0 - 1.0) * tn * z, -z); } float ign(vec2 p){ return fract(52.9829 * fract(dot(p, vec2(.06711, .00584)))); }';
export class AOPass {
  constructor(camera) {
    this.camera = camera; this.enabled = true; this.needsSwap = true; this.clear = false; this.renderToScreen = false;
    const rt = () => new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, type: THREE.HalfFloatType }); this.rt = rt(); this.rr = rt();
    this.ao = PASS({ rmTex: ROOM.rmTex, rmBox: ROOM.rmBox, air: { value: 0 }, tSh: { value: null }, sm: { value: new THREE.Matrix4() }, sd: { value: new THREE.Vector3() } }, `#include <packing>
        varying vec2 vUv; uniform vec2 px, tn; uniform mat4 cw, sm; uniform sampler2D rmTex, tSh; uniform vec4 rmBox; uniform float air; uniform vec3 sd; ${LIN} ${POS}
        float haze(vec3 p, float j){ vec3 O = cw[3].xyz, d = (cw * vec4(p, 1.0)).xyz - O; float len = length(d), L = min(len, air > 1.5 ? 34.0 : 22.0), s = 0.0; d /= max(len, .001);
          for (int i = 0; i < 11; i++) { vec3 q = O + d * L * (float(i) + j) / 11.0;
            if (air > 1.5) { vec3 c = (sm * vec4(q, 1.0)).xyz; s += (c.x < .0 || c.x > 1. || c.y < .0 || c.y > 1.) ? 1.0 : step(c.z - .002, unpackRGBAToDepth(texture2D(tSh, c.xy))); }
            else { float a = texture2D(rmTex, q.xz * rmBox.xy + .5).a * 2.0; s += a * a * smoothstep(-.1, rmBox.z, q.y); } }
          s *= L / 11.0; if (air > 1.5) s *= .25 + 2.4 * pow(max(dot(d, sd), 0.0), 8.0); return s; }
        void main(){ vec3 p = P(vUv); float z = -p.z, j = ign(gl_FragCoord.xy), hz = air > .5 ? haze(p, j) : 0.0; if (z > 60.0) { gl_FragColor = vec4(1.0, hz, 0.0, 1.0); return; }
          vec3 r = P(vUv + vec2(px.x, 0.0)) - p, l = p - P(vUv - vec2(px.x, 0.0)), u = P(vUv + vec2(0.0, px.y)) - p, b = p - P(vUv - vec2(0.0, px.y));
          vec3 N = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(b.z) ? u : b));
          const float R = .75; float ang = 6.2831 * j, occ = 0.0; vec2 sr = min(R / (z * tn), vec2(.22));
          for (int i = 0; i < 11; i++) { float k = (float(i) + .5) / 11.0, a = ang + float(i) * 2.39996; vec3 v = P(vUv + vec2(cos(a), sin(a)) * k * sr * .5) - p; float d2 = dot(v, v), f = max(0.0, 1.0 - d2 / (R * R)); occ += f * f * max(0.0, dot(v, N) - .012 - z * .0012) / (sqrt(d2) + .02); }
          float ao = 1.0 - clamp(occ / 11.0 * 2.7, 0.0, .8); gl_FragColor = vec4(mix(ao, 1.0, smoothstep(34.0, 60.0, z)), hz, 0.0, 1.0); }`);
    // the picture mirrored in the floor: a ray marched through the depth buffer, for flat ground only
    this.rf = PASS({ tDiffuse: { value: null }, gl: { value: 0 }, wet: { value: 0 }, vm: { value: new THREE.Matrix4() } }, `varying vec2 vUv; uniform vec2 px, tn; uniform mat4 cw, vm; uniform sampler2D tDiffuse; uniform float gl, wet; ${LIN} ${POS}
        float h(vec2 p){ p = fract(p * vec2(.1031, .1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
        float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1,0)), f.x), mix(h(i + vec2(0,1)), h(i + vec2(1,1)), f.x), f.y); }
        void main(){ gl_FragColor = vec4(0.0); vec3 p = P(vUv); float z = -p.z; if (z > 40.0) return; vec3 w = (cw * vec4(p, 1.0)).xyz; if (abs(w.y) > .05) return;
          vec3 r = P(vUv + vec2(px.x, 0.0)) - p, l = p - P(vUv - vec2(px.x, 0.0)), u = P(vUv + vec2(0.0, px.y)) - p, b = p - P(vUv - vec2(0.0, px.y));
          vec3 N = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(b.z) ? u : b)), up = (vm * vec4(0.0, 1.0, 0.0, 0.0)).xyz; if (dot(N, up) < .97) return;
          float a = n(w.xz * .42 + 7.3) * .62 + n(w.xz * 1.3) * .26 + n(w.xz * 4.1) * .12, pud = wet * smoothstep(.60, .67, a), g = max(gl * (.55 + .7 * n(w.xz * .9)), pud); if (g < .01) return;
          vec3 V = normalize(p); float rough = (1.0 - pud) * .02; vec3 nn = normalize(up + (vec3(ign(gl_FragCoord.xy), ign(gl_FragCoord.yx + 17.0), ign(gl_FragCoord.xy + 41.0)) - .5) * rough), R = reflect(V, nn); float F = .07 + .75 * pow(1.0 - max(dot(-V, up), 0.0), 3.0), t = .14 * pow(1.15, ign(gl_FragCoord.xy + 5.0) * 2.0), pt = 0.0, was = -1.0; vec2 q = vUv; float hit = 0.0;
          for (int i = 0; i < 34; i++) { vec3 s = p + R * t; if (s.z > -.05) break; q = s.xy / (-s.z) / tn * .5 + .5; if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) break; float sz = vz(q), dz = -s.z - sz;
            if (dz > 0.0 && was <= 0.0) { float lo = pt, hi = t; vec2 g2 = q; for (int k = 0; k < 6; k++) { float m = (lo + hi) * .5; vec3 e = p + R * m; vec2 c = e.xy / (-e.z) / tn * .5 + .5; if (-e.z > vz(c)) { hi = m; g2 = c; } else lo = m; } vec3 e = p + R * hi; if (-e.z - vz(g2) < .12 + hi * .05) { hit = 1.0 - smoothstep(6.0, 16.0, hi) * .6; q = g2; break; } } // crossed a surface: close in on the exact point, and drop it if that was only the edge of something nearer
            was = dz;
            if (i > 28 && sz > 90.0) { hit = .85; break; } pt = t; t *= 1.15; }
          vec2 e = smoothstep(vec2(0.0), vec2(.1), q) * smoothstep(vec2(0.0), vec2(.1), 1.0 - q); gl_FragColor = vec4(min(texture2D(tDiffuse, q).rgb, vec3(6.0)), hit * e.x * e.y * clamp(F * g * 1.5, 0.0, .85) * smoothstep(40.0, 22.0, z)); }`);
    this.mix = PASS({ tDiffuse: { value: null }, tAO: { value: null }, tR: { value: null }, hc: { value: new THREE.Color() }, dn: { value: 0 } }, `varying vec2 vUv; uniform float dn; uniform sampler2D tDiffuse, tAO, tR; uniform vec2 px; uniform vec3 hc; ${LIN}
        void main(){ vec4 c = texture2D(tDiffuse, vUv); float z = vz(vUv), w = 0.0; vec2 s = vec2(0.0); vec4 rf = vec4(0.0);
          for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) { vec2 q = vUv + (vec2(float(x), float(y)) - 1.5) * px; float k = max(0.0, 1.0 - abs(vz(q) - z) / (.06 * z + .05)) + .0001; s += texture2D(tAO, q).rg * k; vec4 r = texture2D(tR, q); rf += vec4(r.rgb * r.a, r.a) * k; w += k; }
          s /= w; rf /= w; float l = dot(c.rgb, vec3(.3, .6, .1)), ao = mix(s.x, 1.0, smoothstep(.55, 1.6, l) * .7); // lamps and sunlit spots keep their light
          c.rgb *= mix(vec3(ao), vec3(1.0), vec3(.03, .0, .0) * (1.0 - ao)); c.rgb = c.rgb * (1.0 - rf.a) + rf.rgb; float h = 1.0 - exp(-s.y * dn); gl_FragColor = vec4(c.rgb * (1.0 - h * .6) + hc * h, c.a); }`);
    this.q = new (THREE.FullScreenQuad || THREE.Pass.FullScreenQuad)(this.ao);
  }
  setSize(w, h) { this.w = w; this.h = h; for (const t of [this.rt, this.rr]) t.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1)); }
  render(renderer, writeBuffer, readBuffer) {
    const c = this.camera, d = readBuffer.depthTexture, t = Math.tan(c.fov * Math.PI / 360) / c.zoom, S = AIR.sun, sh = S && S.shadow.map ? S.shadow : null, a = this.ao.uniforms, r = this.rf.uniforms, x = this.mix.uniforms;
    for (const m of [this.ao, this.rf, this.mix]) { const u = m.uniforms; u.tDepth.value = d; u.nf.value.set(c.near, c.far); u.fs.value.set(this.w, this.h); u.px.value.set(1 / this.rt.width, 1 / this.rt.height); u.tn.value.set(t * c.aspect, t); u.cw.value.copy(c.matrixWorld); }
    a.air.value = AIR.mode === 2 && !sh ? 0 : AIR.mode; if (sh) { a.tSh.value = sh.map.texture; a.sm.value.copy(sh.matrix); a.sd.value.copy(S.position).normalize(); }
    this.q.material = this.ao; renderer.setRenderTarget(this.rt); this.q.render(renderer);
    const on = AIR.gloss > 0 || AIR.wet > 0; if (on || this.rOn !== false) { r.tDiffuse.value = readBuffer.texture; r.gl.value = AIR.gloss; r.wet.value = AIR.wet; r.vm.value.copy(c.matrixWorldInverse); this.q.material = this.rf; renderer.setRenderTarget(this.rr); this.q.render(renderer); this.rOn = on; }
    x.tDiffuse.value = readBuffer.texture; x.tAO.value = this.rt.texture; x.tR.value = this.rr.texture; x.hc.value.copy(AIR.tint).multiplyScalar(AIR.mode === 2 ? .8 : .42); x.dn.value = AIR.dens; this.q.material = this.mix; renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer); this.q.render(renderer);
  }
}
// the film: wide light range folded by the ACES curve, sharpening, colour fringe at the edges, split tone, vignette, grain
export const GRADE = {
  uniforms: { tDiffuse: { value: null }, px: { value: new THREE.Vector2(1 / 1280, 1 / 720) }, time: { value: 0 }, expo: { value: 1.12 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform vec2 px; uniform float time, expo; varying vec2 vUv;
    vec3 film(vec3 c){ c *= expo / .6; c = mat3(.59719, .07600, .02840, .35458, .90834, .13383, .04823, .01566, .83777) * c; c = (c * (c + .0245786) - .000090537) / (c * (.983729 * c + .4329510) + .238081);
      c = clamp(mat3(1.60475, -.10208, -.00327, -.53108, 1.10813, -.07276, -.07367, -.00605, 1.07602) * c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - .055, step(.0031308, c)); }
    vec3 S(vec2 o){ return max(texture2D(tDiffuse, vUv + o * px).rgb, 0.0); } vec3 T(vec2 o){ return film(S(o)); }
    void main(){ vec2 d = vUv - .5; float r2 = dot(d, d); vec2 ca = d * r2 * 5.0; vec3 c = film(vec3(S(ca).r, S(vec2(0.0)).g, S(-ca).b)), b = (T(vec2(1.0, 0.0)) + T(vec2(-1.0, 0.0)) + T(vec2(0.0, 1.0)) + T(vec2(0.0, -1.0))) * .25; c += clamp((c - b) * .4, -.05, .05);
      c = mix(c, c * c * (3.0 - 2.0 * c), .16); float l = dot(c, vec3(.299, .587, .114)); c = mix(vec3(l), c, .90);
      c += vec3(.020, .008, -.016) * smoothstep(.45, .95, l) + vec3(-.010, .001, .012) * (1.0 - smoothstep(0.0, .42, l)) * smoothstep(0.0, .06, l);
      c *= 1.0 - r2 * .46;
      c += (fract(sin(dot(vUv + fract(time), vec2(12.9898, 78.233))) * 43758.5453) - .5) * .026 * (1.0 - l * .6);
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0); }`
};
