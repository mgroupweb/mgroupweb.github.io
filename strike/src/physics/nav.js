import './world.js'; // keeps evaluation order
import { V3 } from '../core/math.js';
import { L } from '../core/state.js';
import { stepOk } from './world.js';


/* ================= NAV GRID (A*) ================= */
function cellOf(x, z) { return { c: Math.floor(x + L.W / 2), r: Math.floor(z + L.H / 2) }; }
function cellCenter(i) { const c = i % L.W, r = (i / L.W) | 0; return new V3(c - L.W / 2 + .5, 0, r - L.H / 2 + .5); }
function walkAt(x, z) { const c = Math.floor(x + L.W / 2), r = Math.floor(z + L.H / 2); if (c < 0 || r < 0 || c >= L.W || r >= L.H) return false; return L.walk[r * L.W + c] === 1; }
function nearestWalk(x, z) {
  const { c, r } = cellOf(x, z);
  for (let rad = 0; rad < 6; rad++) for (let dr = -rad; dr <= rad; dr++) for (let dc = -rad; dc <= rad; dc++) {
    const cc = c + dc, rr = r + dr; if (cc < 0 || rr < 0 || cc >= L.W || rr >= L.H) continue;
    if (L.walk[rr * L.W + cc]) return rr * L.W + cc;
  }
  return -1;
}
function astar(fromX, fromZ, toX, toZ) {
  const W = L.W, N = W * L.H, s = nearestWalk(fromX, fromZ), g = nearestWalk(toX, toZ);
  if (s < 0 || g < 0) return null;
  if (s === g) return [cellCenter(g)];
  const gs = L.gScore, came = L.came, closed = L.closed; gs.fill(1e9); came.fill(-1); closed.fill(0);
  const heap = [], gc = g % W, gr = (g / W) | 0;
  const h = (i) => { const dx = Math.abs(i % W - gc), dz = Math.abs(((i / W) | 0) - gr); return dx + dz - .59 * Math.min(dx, dz); };
  const push = (i, f) => { heap.push([f, i]); let k = heap.length - 1; while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; const t = heap[p]; heap[p] = heap[k]; heap[k] = t; k = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { const a = 2 * k + 1, b = a + 1; let m = k; if (a < heap.length && heap[a][0] < heap[m][0]) m = a; if (b < heap.length && heap[b][0] < heap[m][0]) m = b; if (m === k) break; const t = heap[m]; heap[m] = heap[k]; heap[k] = t; k = m; } } return top; };
  gs[s] = 0; push(s, h(s));
  let iter = 0;
  while (heap.length && iter++ < N * 2) {
    const [, cur] = pop(); if (closed[cur]) continue; closed[cur] = 1;
    if (cur === g) break;
    const cc = cur % W, cr = (cur / W) | 0;
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      if (!dr && !dc) continue; const nc = cc + dc, nr = cr + dr; if (nc < 0 || nr < 0 || nc >= W || nr >= L.H) continue;
      const ni = nr * W + nc; if (!L.walk[ni] || closed[ni]) continue;
      if (L.hf && Math.abs(L.hf[ni] - L.hf[cur]) > .6) continue;
      if (L.stair && dr && !L.stair[ni] !== !L.stair[cur]) continue; // stairs are entered from the ends only
      if (dr && dc && (!L.walk[cr * W + nc] || !L.walk[nr * W + cc])) continue;
      const ng = gs[cur] + (dr && dc ? 1.414 : 1); if (ng < gs[ni]) { gs[ni] = ng; came[ni] = cur; push(ni, ng + h(ni)); }
    }
  }
  if (came[g] < 0) return null;
  const cells = []; for (let i = g; i !== s && i >= 0; i = came[i]) cells.push(i); cells.reverse();
  // string pulling
  const pts = cells.map(cellCenter), out = []; let from = new V3(fromX, 0, fromZ), i = 0;
  while (i < pts.length) { let j = pts.length - 1; while (j > i && !walkLine(from, pts[j])) j--; out.push(pts[j]); from = pts[j]; i = j + 1; }
  return out;
}
function walkLine(a, b) {
  const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz); if (len < .01) return true;
  const nx = -dz / len * .36, nz = dx / len * .36, steps = Math.ceil(len / .25);
  for (let k = 0; k <= steps; k++) { const t = k / steps, x = a.x + dx * t, z = a.z + dz * t; if (!walkAt(x, z) || !walkAt(x + nx, z + nz) || !walkAt(x - nx, z - nz)) return false;
    if (L.hf && k) { const u = (k - 1) / steps, px = a.x + dx * u, pz = a.z + dz * u; if (!stepOk(px, pz, x, z) || !stepOk(px + nx, pz + nz, x + nx, z + nz) || !stepOk(px - nx, pz - nz, x - nx, z - nz)) return false; } }
  return true;
}
export { astar, cellCenter, cellOf, nearestWalk, walkAt };
