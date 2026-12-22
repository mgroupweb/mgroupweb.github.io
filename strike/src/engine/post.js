// Frame finishing on the "high" setting: ambient occlusion from the depth buffer (contact shade in corners, under props and feet) and the final grade
export function depthTex() { const t = new THREE.DepthTexture(1, 1, THREE.UnsignedInt248Type); t.format = THREE.DepthStencilFormat; t.minFilter = t.magFilter = THREE.NearestFilter; return t; }
const VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const LIN = 'uniform highp sampler2D tDepth; uniform vec2 nf; float vz(vec2 uv){ float d = texture2D(tDepth, uv).x; return nf.x * nf.y / (nf.y - d * (nf.y - nf.x)); }';
export class AOPass {
  constructor(camera) {
    this.camera = camera; this.enabled = true; this.needsSwap = true; this.clear = false; this.renderToScreen = false;
    this.rt = new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
    this.ao = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, toneMapped: false, uniforms: { tDepth: { value: null }, nf: { value: new THREE.Vector2() }, px: { value: new THREE.Vector2() }, tn: { value: new THREE.Vector2() } }, vertexShader: VS,
      fragmentShader: `precision highp float; varying vec2 vUv; uniform vec2 px, tn; ${LIN}
        vec3 P(vec2 uv){ float z = vz(uv); return vec3((uv * 2.0 - 1.0) * tn * z, -z); }
        void main(){ vec3 p = P(vUv); float z = -p.z; if (z > 60.0) { gl_FragColor = vec4(1.0); return; }
          vec3 r = P(vUv + vec2(px.x, 0.0)) - p, l = p - P(vUv - vec2(px.x, 0.0)), u = P(vUv + vec2(0.0, px.y)) - p, b = p - P(vUv - vec2(0.0, px.y));
          vec3 N = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(b.z) ? u : b));
          const float R = .75; float ang = 6.2831 * fract(52.9829 * fract(dot(gl_FragCoord.xy, vec2(.06711, .00584)))), occ = 0.0; vec2 sr = min(R / (z * tn), vec2(.22));
          for (int i = 0; i < 14; i++) { float k = (float(i) + .5) / 14.0, a = ang + float(i) * 2.39996; vec3 v = P(vUv + vec2(cos(a), sin(a)) * k * sr * .5) - p; float d2 = dot(v, v), f = max(0.0, 1.0 - d2 / (R * R)); occ += f * f * max(0.0, dot(v, N) - .012 - z * .0012) / (sqrt(d2) + .02); }
          float ao = 1.0 - clamp(occ / 14.0 * 2.7, 0.0, .8); gl_FragColor = vec4(mix(ao, 1.0, smoothstep(34.0, 60.0, z))); }` });
    this.mix = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, toneMapped: false, uniforms: { tDiffuse: { value: null }, tAO: { value: null }, tDepth: { value: null }, nf: { value: new THREE.Vector2() }, px: { value: new THREE.Vector2() } }, vertexShader: VS,
      fragmentShader: `precision highp float; varying vec2 vUv; uniform sampler2D tDiffuse, tAO; uniform vec2 px; ${LIN}
        void main(){ vec4 c = texture2D(tDiffuse, vUv); float z = vz(vUv), s = 0.0, w = 0.0;
          for (int y = -2; y < 3; y++) for (int x = -2; x < 3; x++) { vec2 q = vUv + vec2(float(x), float(y)) * px; float k = max(0.0, 1.0 - abs(vz(q) - z) / (.06 * z + .05)) + .0001; s += texture2D(tAO, q).r * k; w += k; }
          float ao = s / w, l = dot(c.rgb, vec3(.3, .6, .1)); ao = mix(ao, 1.0, smoothstep(.55, 1.6, l) * .7); // lamps and sunlit spots keep their light
          gl_FragColor = vec4(c.rgb * mix(vec3(ao), vec3(1.0), vec3(.03, .0, .0) * (1.0 - ao)), c.a); }` });
    this.q = new (THREE.FullScreenQuad || THREE.Pass.FullScreenQuad)(this.ao);
  }
  setSize(w, h) { this.w = w; this.h = h; this.rt.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1)); }
  render(renderer, writeBuffer, readBuffer) {
    const c = this.camera, d = readBuffer.depthTexture, t = Math.tan(c.fov * Math.PI / 360) / c.zoom;
    for (const m of [this.ao, this.mix]) { m.uniforms.tDepth.value = d; m.uniforms.nf.value.set(c.near, c.far); m.uniforms.px.value.set(1 / this.rt.width, 1 / this.rt.height); }
    this.ao.uniforms.tn.value.set(t * c.aspect, t); this.q.material = this.ao; renderer.setRenderTarget(this.rt); this.q.render(renderer);
    this.mix.uniforms.tDiffuse.value = readBuffer.texture; this.mix.uniforms.tAO.value = this.rt.texture; this.q.material = this.mix; renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer); this.q.render(renderer);
  }
}
export const GRADE = { // linear to sRGB, a little sharpening, filmic contrast, vignette, fine grain
  uniforms: { tDiffuse: { value: null }, px: { value: new THREE.Vector2(1 / 1280, 1 / 720) }, time: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform vec2 px; uniform float time; varying vec2 vUv;
    vec3 T(vec2 o){ vec3 c = max(texture2D(tDiffuse, vUv + o * px).rgb, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - .055, step(.0031308, c)); }
    void main(){ vec3 c = T(vec2(0.0)), b = (T(vec2(1.0, 0.0)) + T(vec2(-1.0, 0.0)) + T(vec2(0.0, 1.0)) + T(vec2(0.0, -1.0))) * .25; c += clamp((c - b) * .45, -.06, .06);
      c = mix(c, c * c * (3.0 - 2.0 * c), .12); float l = dot(c, vec3(.299, .587, .114)); c = mix(vec3(l), c, .96);
      c += vec3(.012, .006, -.008) * smoothstep(.55, 1.0, l) + vec3(-.004, .0, .006) * (1.0 - smoothstep(0.0, .35, l));
      vec2 d = vUv - .5; c *= 1.0 - dot(d, d) * .36;
      c += (fract(sin(dot(vUv + fract(time), vec2(12.9898, 78.233))) * 43758.5453) - .5) * .022 * (1.0 - l * .6);
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0); }`
};
