// One body model for every hit test in the game: a head sphere on top of a body cylinder. Bots, the player and network players only differ in size.
export const LEG = .47;
export const LEG_MUL = .7; // the lowest 47% of a body is legs: a hit there does 70% of the damage
export function rayBody(o, d, x, y, z, R, top, hc, hr, maxT) { // R radius, top / hc heights of the shoulders and of the head centre above the feet, hr head radius -> {t, head, leg} or null
  const ox = o.x - x, oy = o.y - y, oz = o.z - z; let best = maxT, head = false;
  { const cy = oy - hc, B = ox * d.x + cy * d.y + oz * d.z, C = ox * ox + cy * cy + oz * oz - hr * hr, q = B * B - C; if (q >= 0) { const t = -B - Math.sqrt(q); if (t > 0 && t < best) { best = t; head = true; } } }
  const a = d.x * d.x + d.z * d.z;
  if (a > 1e-9) { const b = ox * d.x + oz * d.z, q = b * b - a * (ox * ox + oz * oz - R * R);
    if (q >= 0) { // the whole stretch of the ray inside the cylinder counts, clipped to the body's height: close up, aiming down into the chest enters the cylinder above the shoulders
      const s = Math.sqrt(q); let t0 = (-b - s) / a, t1 = (-b + s) / a;
      if (Math.abs(d.y) > 1e-6) { let ya = (.05 - oy) / d.y, yb = (top - oy) / d.y; if (ya > yb) [ya, yb] = [yb, ya]; t0 = Math.max(t0, ya); t1 = Math.min(t1, yb); } else if (oy <= .05 || oy >= top) t1 = -1;
      t0 = Math.max(t0, .01); if (t1 >= t0 && t0 < best) { best = t0; head = false; } } }
  return best < maxT ? { t: best, head, leg: !head && oy + d.y * best < top * LEG } : null;
}
