import '../net/bots.js'; // keeps evaluation order
import { V3, angDiff, clamp, tmpV } from '../core/math.js';
import { camera } from '../engine/renderer.js';
import { L, P, input } from '../core/state.js';
import { hasLOS } from '../physics/world.js';
import { astar } from '../physics/nav.js';
import { startReload } from '../weapons/fire.js';
import { MOVE, playerPts } from '../bots/body.js';
import { eyeP } from '../bots/ai.js';


/* ================= AUTOPILOT (?autotest) for QA ================= */
const AP = { path: null, pathT: -9, goalKey: '' };
function autopilot(dt) {
  input.fire = false; input.use = false; input.auto = { x: 0, z: 0 };
  if (!P.alive || L.done) return;
  // nearest visible bot
  let tgt = null, bd = 1e9;
  for (const b of L.bots) { if (b.dead) continue; const d = b.pos.distanceTo(P.pos); if (d < 40 && d < bd && hasLOS(eyeP, tmpV.set(b.pos.x, 1.1 * b.s + b.pos.y, b.pos.z))) { bd = d; tgt = b; } }
  if (tgt) {
    const aimY = tgt.boss ? 1.52 * tgt.s : 1.0 * tgt.s;
    const dx = tgt.pos.x - P.pos.x, dz = tgt.pos.z - P.pos.z, dy = aimY - P.pos.y - P.eye;
    const wantYaw = Math.atan2(-dx, -dz), wantPitch = Math.atan2(dy, Math.hypot(dx, dz));
    const dyaw = angDiff(P.yaw + P.punchY, wantYaw); P.yaw += clamp(dyaw, -7 * dt, 7 * dt); P.pitch += clamp(wantPitch - P.punchP - P.pitch, -5 * dt, 5 * dt);
    if (Math.abs(dyaw) < .04 && Math.abs(wantPitch - P.pitch - P.punchP) < .05 && (P.sprayN || 0) < 3) input.fire = true; // short bursts, like a player controlling the spray
    return;
  }
  // goal
  let goal = null, key = '';
  const bomb = L.bombs.find((b) => !b.done);
  if (bomb && (L.def.mode !== 'final' || true)) { goal = bomb; key = 'bomb' + bomb.label; }
  else if (L.hostage && !L.hostage.following) { goal = L.hostage.pos; key = 'hostage'; }
  else if (L.hostage && L.hostage.following) { goal = L.extract; key = 'extract'; }
  else if (L.zone) { goal = L.zone; key = 'zone'; }
  else { let nb = null, nd = 1e9; for (const b of L.bots) if (!b.dead) { const d = b.pos.distanceTo(P.pos); if (d < nd) { nd = d; nb = b; } } if (nb) { goal = nb.pos; key = 'bot' + nb.id; } }
  if (!goal) return;
  const gd = Math.hypot(goal.x - P.pos.x, goal.z - P.pos.z);
  if ((key.startsWith('bomb') && gd < 1.2) || (key === 'hostage' && gd < 1.6)) { input.use = true; return; }
  if (key === 'zone' && gd < 1.5) return;
  if (key === 'extract' && gd < .8) return;
  if (P.ammo[P.w] < 8 && P.reserve[P.w] > 0) startReload();
  if (AP.goalKey !== key || L.time - AP.pathT > .7 || !AP.path) { AP.path = astar(P.pos.x, P.pos.z, goal.x, goal.z); AP.pathI = 0; AP.pathT = L.time; AP.goalKey = key; }
  if (!AP.path) return;
  while (AP.pathI < AP.path.length && Math.hypot(AP.path[AP.pathI].x - P.pos.x, AP.path[AP.pathI].z - P.pos.z) < .3) AP.pathI++;
  const wp = AP.path[Math.min(AP.pathI, AP.path.length - 1)], dx = wp.x - P.pos.x, dz = wp.z - P.pos.z, d = Math.hypot(dx, dz) || 1;
  input.auto = { x: dx / d, z: dz / d };
  P.yaw += clamp(angDiff(P.yaw, Math.atan2(-dx, -dz)), -4 * dt, 4 * dt); P.pitch *= .9;
}

/* bot debug view: route, capsule, field of view, sight rays (green = visible point), last known position, state and why it changed */
let dbgCv = null;
function botDebugDraw() {
  if (!dbgCv) { dbgCv = document.createElement('canvas'); dbgCv.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:5'; document.body.appendChild(dbgCv); }
  const W = innerWidth, H = innerHeight; if (dbgCv.width !== W) { dbgCv.width = W; dbgCv.height = H; } const g = dbgCv.getContext('2d'); g.clearRect(0, 0, W, H);
  if (!L || !L.bots) return; const pv = new V3();
  const pr = (x, y, z) => { pv.set(x, y, z).project(camera); return pv.z < 1 ? [(pv.x + 1) / 2 * W, (1 - pv.y) / 2 * H] : null; };
  const line = (a, b, c) => { if (!a || !b) return; g.strokeStyle = c; g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); };
  g.font = '12px monospace'; g.lineWidth = 1.5;
  for (const b of L.bots) { if (b.dead) continue;
    if (b.path) for (let i = Math.max(1, b.pathI); i < b.path.length; i++) line(pr(b.path[i - 1].x, .05, b.path[i - 1].z), pr(b.path[i].x, .05, b.path[i].z), 'rgba(64,208,255,.8)');
    for (let k = 0; k < 12; k++) { const a0 = k / 12 * 6.28, a1 = (k + 1) / 12 * 6.28, r = MOVE.radius * b.s; line(pr(b.pos.x + Math.sin(a0) * r, .02, b.pos.z + Math.cos(a0) * r), pr(b.pos.x + Math.sin(a1) * r, .02, b.pos.z + Math.cos(a1) * r), 'rgba(255,255,255,.7)'); }
    const ey = (b.crouch ? MOVE.eyeCrouch : MOVE.eyeStand) * b.s, e = pr(b.pos.x, ey, b.pos.z);
    for (const s of [-1.1, 1.1]) line(e, pr(b.pos.x + Math.sin(b.yaw + s) * 3, ey, b.pos.z + Math.cos(b.yaw + s) * 3), 'rgba(255,210,80,.5)');
    if (b.vis !== undefined && Math.hypot(P.pos.x - b.pos.x, P.pos.z - b.pos.z) < L.def.diff.view) playerPts().forEach((p, i) => line(e, pr(p.x, p.y, p.z), (b.vis || []).includes(i) ? 'rgba(61,255,143,.9)' : 'rgba(255,77,94,.35)'));
    if (L.time - b.lastSeenT < 15) { const q = pr(b.lastSeen.x, .1, b.lastSeen.z); if (q) { g.strokeStyle = b.intel ? '#c08bff' : '#ff4d5e'; g.strokeRect(q[0] - 6, q[1] - 6, 12, 12); } }
    const t = pr(b.pos.x, 2.1 * b.s, b.pos.z); if (t) { const txt = `${b.name || ''} · ${b.state}${b.why ? ' · ' + b.why : ''}${b.react > 0 && b.sees ? ' · реакція ' + b.react.toFixed(2) : ''}`; g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(t[0] - 4, t[1] - 13, g.measureText(txt).width + 8, 17); g.fillStyle = '#fff'; g.fillText(txt, t[0], t[1]); } }
}
export { AP, autopilot, botDebugDraw };
