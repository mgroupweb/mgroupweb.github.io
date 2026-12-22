// Thrown and launched things: real gravity, fixed 1/120 s steps (the same bounce at 30 and at 144 fps), a bounce that depends on the surface, swept tests against bodies.
import { V3 } from '../core/math.js';
import { L } from '../core/state.js';
import { surfaceAt } from '../engine/audio.js';
import { rayWorld } from './world.js';
import { rayBody } from './hitbox.js';
export const G = 9.81, STEP = 1 / 120;
// share of the speed kept across and along the surface
const BOUNCE = { concrete: [.38, .76], wall: [.38, .76], sill: [.38, .76], metal: [.45, .8], car: [.42, .8], rack: [.45, .8], thin: [.4, .8], wood: [.3, .66], fabric: [.12, .42], plant: [.12, .4], carpet: [.16, .5], sand: [.12, .42], gravel: [.2, .5] };
const dir = new V3(), nor = new V3(), at = new V3();
function faceNormal(p, b, out) { const e = .04; if (Math.abs(p.x - b.minx) < e) return out.set(-1, 0, 0); if (Math.abs(p.x - b.maxx) < e) return out.set(1, 0, 0); if (Math.abs(p.z - b.minz) < e) return out.set(0, 0, -1); if (Math.abs(p.z - b.maxz) < e) return out.set(0, 0, 1); return out.set(0, p.y > ((b.y0 || 0) + b.h) / 2 ? 1 : -1, 0); }
// moves n = {pos, vel, impact, rest} by dt. bodies: units {pos, s, crouch} that stop an impact round. Returns 'hit' when an impact round touched something; onBounce(speed) for the sound
export function flyStep(n, dt, bodies, onBounce) {
  n.acc = Math.min((n.acc || 0) + dt, .1);
  while (n.acc >= STEP) {
    n.acc -= STEP; if (n.rest) continue;
    n.vel.y -= G * STEP; const sp = n.vel.length(), step = sp * STEP; if (step < 1e-5) continue;
    dir.copy(n.vel).multiplyScalar(1 / sp); const r = rayWorld(n.pos, dir, step + .06, true);
    if (n.impact) {
      let t = r.hit ? r.t : step; let hit = !!r.hit;
      for (const b of bodies) { const s = b.s || 1, k = s * (b.crouch ? .7 : 1), h = rayBody(n.pos, dir, b.pos.x, b.pos.y, b.pos.z, .36 * s, 1.5 * k, 1.66 * k, .18 * s, t); if (h) { t = h.t; hit = true; } }
      if (hit) { n.pos.addScaledVector(dir, Math.max(0, t - .08)); return 'hit'; }
    } else if (r.hit) {
      n.pos.addScaledVector(dir, Math.max(0, r.t - .06));
      if (r.hit === 'floor') nor.set(0, 1, 0); else if (r.hit === 'ceil') nor.set(0, -1, 0); else faceNormal(at.copy(n.pos).addScaledVector(dir, .06), r.hit, nor);
      const k = BOUNCE[typeof r.hit === 'object' ? r.hit.mat : r.hit === 'floor' ? surfaceAt(n.pos.x, n.pos.z, 0) : 'concrete'] || BOUNCE.concrete, vn = n.vel.dot(nor);
      n.vel.addScaledVector(nor, -vn).multiplyScalar(k[1]).addScaledVector(nor, -vn * k[0]);
      if (nor.y > .5 && Math.abs(vn) < .9) { n.vel.y = 0; n.vel.multiplyScalar(.9); if (n.vel.lengthSq() < .04) n.rest = true; } // rolls out and lies still
      if (Math.abs(vn) > 1.6 && onBounce) onBounce(Math.abs(vn));
      continue;
    }
    n.pos.addScaledVector(n.vel, STEP);
    if (n.pos.y < .05 && Math.abs(n.pos.x) <= L.W / 2 && Math.abs(n.pos.z) <= L.H / 2) n.pos.y = .05;
  }
  return null;
}
