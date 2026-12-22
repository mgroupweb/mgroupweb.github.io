// Hits go to the room one message per target at most every 95 ms: the room counts 12 messages a second, a minigun fires 24 rounds. The first hit is sent at once, the next ones are added up.
import { mpSend } from './client.js';
const Q = new Map(), GAP = 95;
const post = (to, q, now) => { mpSend({ t: 'h', to, dmg: Math.round(q.dmg), head: q.head, w: q.w }); q.at = now; q.dmg = 0; q.head = false; };
export function sendHit(to, dmg, head, w, cap) {
  const now = performance.now(); let q = Q.get(to); if (!q) Q.set(to, q = { at: -1e9, dmg: 0, head: false, w });
  dmg = Math.min(cap, dmg); if (q.dmg && (q.w !== w || q.dmg + dmg > cap)) post(to, q, now);
  q.dmg += dmg; q.head = q.head || head; q.w = w; if (now - q.at >= GAP) post(to, q, now);
}
export function flushHits() { const now = performance.now(); for (const [to, q] of Q) { if (q.dmg && now - q.at >= GAP) post(to, q, now); else if (!q.dmg && now - q.at > 5000) Q.delete(to); } }
