// One pair of arms for every weapon. The packs come from different authors, each with its own sleeves and gloves; here they all get the uniform of the player's own team,
// the same cloth and gloves the others see on the fighter. Glove and sleeve are told apart by the bones, so no pack texture is needed.
const ARM = /^(arms|Hand_D|Glove_D|sleeve_.*|glove_.*|lambert1|material|Shirt|Skin|Glove)$/, SLEEVE = /elbow|arm|twist|shoulder|clavicle/i, WRIST = /wrist|(^|_)hand(_|\d*$)|(left|right)hand\d*(_\d+)?$|handr|handl/i;
const SIDE = /^L_|_L(\d|_|$)|\d+L_|left|ArmL|HandL|^palm_016/i;
const TEAM = { n: { tex: 'camo_n', glove: 0x3d4234, k: .70 }, q: { tex: 'camo_q', glove: 0x2a2b2e, k: .80 } }, loader = new THREE.TextureLoader(), tex = {};
const U = { arC: { value: null }, arG: { value: new THREE.Color() }, arK: { value: .85 } }; let now = '';
function camo(n) { if (!tex[n]) { const t = tex[n] = loader.load('assets/tex/' + n + '.webp'); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.encoding = THREE.sRGBEncoding; t.anisotropy = 8; } return tex[n]; }
export function armTeam(t) { t = t === 'n' ? 'n' : 'q'; if (t === now) return; now = t; const c = TEAM[t]; U.arC.value = camo(c.tex); U.arG.value.setHex(c.glove).convertSRGBToLinear(); U.arK.value = c.k; }
camo('camo_n'); armTeam('q');
let roomHook = null;
export function armRoom(f) { roomHook = f; } // the room light patch, shared with every other material
function armFx(sh) {
  if (roomHook) roomHook(sh); Object.assign(sh.uniforms, U);
  sh.vertexShader = 'attribute vec4 armP; varying vec4 vAr; varying vec3 vArN;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vAr = armP; vArN = normal;');
  sh.fragmentShader = `varying vec4 vAr; varying vec3 vArN; uniform sampler2D arC; uniform vec3 arG; uniform float arK;
    float aH(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
    float aN(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(mix(aH(i), aH(i + vec3(1,0,0)), f.x), mix(aH(i + vec3(0,1,0)), aH(i + vec3(1,1,0)), f.x), f.y), mix(mix(aH(i + vec3(0,0,1)), aH(i + vec3(1,0,1)), f.x), mix(aH(i + vec3(0,1,1)), aH(i + vec3(1,1,1)), f.x), f.y), f.z); }
  ` + sh.fragmentShader.replace('#include <map_fragment>', `
    vec3 aw = pow(abs(normalize(vArN)), vec3(6.)); aw /= aw.x + aw.y + aw.z; vec3 ap = vAr.xyz * 3.6;
    vec3 cloth = (texture2D(arC, ap.zy).rgb * aw.x + texture2D(arC, ap.xz).rgb * aw.y + texture2D(arC, ap.xy).rgb * aw.z); cloth = pow(cloth, vec3(2.2)) * arK; // the engine decodes only its own maps
    float gw = smoothstep(.46, .54, vAr.w), edge = 1. - smoothstep(.0, .16, abs(vAr.w - .5)), grain = aN(vAr.xyz * 900.) * .5 + aN(vAr.xyz * 260.) * .5, wear = aN(vAr.xyz * 42.);
    vec3 glove = arG * (.72 + grain * .42) * (.86 + wear * .3); cloth *= .86 + aN(vAr.xyz * 60.) * .26;
    diffuseColor.rgb = mix(cloth, glove, gw) * (1. - edge * .45);`).replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(.93, .66 + grain * .16, gw);').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = 0.;');
}
const share = (b, wr) => (WRIST.test(b) || !SLEEVE.test(b) ? 1 : 0);
function armGeo(m) { // rest position in metres and glove share for every vertex; kept with the geometry, which all copies of a pack share
  const g = m.geometry; if (g.attributes.armP) return; const P = g.attributes.position, A = g.attributes.skinIndex, W = g.attributes.skinWeight, n = P.count, out = new Float32Array(n * 4), v = new THREE.Vector3(), B = m.skeleton.bones.map((b) => share(b.name));
  const bb = new THREE.Box3(); let any = 0; const C = { l: [], r: [] };
  for (let i = 0; i < n; i++) { let s = 0, big = 0, bw = -1; for (const c of ['X', 'Y', 'Z', 'W']) { const w = W['get' + c](i), k = A['get' + c](i); s += w * B[k]; if (w > bw) { bw = w; big = k; } } out[i * 4 + 3] = s; v.fromBufferAttribute(P, i); out[i * 4] = v.x; out[i * 4 + 1] = v.y; out[i * 4 + 2] = v.z; if (s > .9) { any++; const nm = m.skeleton.bones[big].name; C[SIDE.test(nm) ? 'l' : 'r'].push(i); } }
  // size: a gloved hand is about 21 cm from the wrist to the fingertips
  const side = C.r.length > 40 ? C.r : C.l; let len = 1; if (side.length > 20) { bb.makeEmpty(); for (const i of side) bb.expandByPoint(v.fromBufferAttribute(P, i)); len = bb.getSize(new THREE.Vector3()).length(); } else { g.computeBoundingBox(); len = g.boundingBox.getSize(new THREE.Vector3()).length() * .16; }
  const k = .25 / len; for (let i = 0; i < n; i++) { out[i * 4] *= k; out[i * 4 + 1] *= k; out[i * 4 + 2] *= k; } 
  // the cuff sits at the same place on every weapon: 6 cm behind the wrist on the elbow-wrist line, whatever the pack painted there
  const at = (i) => new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().copy(m.skeleton.boneInverses[i]).invert()), bones = m.skeleton.bones, H = [];
  bones.forEach((b, i) => { if (!WRIST.test(b.name) || /^IK_|Cntrl/i.test(b.name) || H.some((h) => h.s === SIDE.test(b.name))) return; const w = at(i); let e = null; for (let q = b.parent; q && !e; q = q.parent) { const k = bones.indexOf(q); if (k >= 0 && /elbow|fore|lower/i.test(q.name) && !/twist/i.test(q.name)) e = at(k); } if (!e) { const k = bones.findIndex((q) => /twist/i.test(q.name) && SIDE.test(q.name) === SIDE.test(b.name)); if (k >= 0) e = at(k); } if (!e) return; /* some packs hang the hand on its own root */ const d = w.clone().sub(e), L = d.length(); if (L > 1e-6) H.push({ s: SIDE.test(b.name), w, d: d.multiplyScalar(1 / L), k: .26 / L }); });
  if (H.length) for (let i = 0; i < n; i++) { v.fromBufferAttribute(P, i).applyMatrix4(m.bindMatrix); const h = H.length > 1 && v.distanceToSquared(H[1].w) < v.distanceToSquared(H[0].w) ? H[1] : H[0], t = v.sub(h.w).dot(h.d) * h.k; out[i * 4 + 3] = Math.max(0, Math.min(1, (t + .09) / .06)); }
  g.userData.cuff = H.length;
  g.setAttribute('armP', new THREE.BufferAttribute(out, 4));
}
function dropShoulders(m) { // the upper arm bends back past the lens in some packs and showed as a loose piece of cloth in the corner of the screen
  const g = m.geometry; if (g.userData.noUp || !g.index) return; g.userData.noUp = true; const up = m.skeleton.bones.map((b) => (/^up(per)?arm/i.test(b.name) ? 1 : 0)); if (!up.includes(1)) return; const A = g.attributes.skinIndex, W = g.attributes.skinWeight, ix = g.index, keep = [];
  const w = (i) => W.getX(i) * up[A.getX(i)] + W.getY(i) * up[A.getY(i)] + W.getZ(i) * up[A.getZ(i)] + W.getW(i) * up[A.getW(i)]; for (let i = 0; i < ix.count; i += 3) { const a = ix.getX(i), b = ix.getX(i + 1), c = ix.getX(i + 2); if (w(a) + w(b) + w(c) < 1.5) keep.push(a, b, c); } if (keep.length > ix.count * .4) g.setIndex(keep);
}
const isArmMat = (x) => ARM.test(x.name);
export function dressArms(root, only) { // only: which material names are arms in this pack
  const done = new Map(); root.traverse((m) => { if (!m.isSkinnedMesh) return; const l = Array.isArray(m.material) ? m.material : [m.material]; if (!l.some((x) => (only ? only.test(x.name) : isArmMat(x)))) return;
    armGeo(m); dropShoulders(m); const mk = (x) => { if (!done.has(x)) { const y = new THREE.MeshStandardMaterial({ skinning: true, normalMap: x.normalMap || null, envMapIntensity: .35, side: x.side }); if (x.normalScale && y.normalMap) y.normalScale.copy(x.normalScale); y.name = x.name; y.onBeforeCompile = armFx; done.set(x, y); } return done.get(x); };
    m.material = Array.isArray(m.material) ? l.map(mk) : mk(l[0]); });
}
