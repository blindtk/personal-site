// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Attack globe (/este-site/mapa-de-ataques/) — pure maths, no DOM: land mask,
// orthographic projection, great-circle arcs (Radar, world) and bubbles per
// origin country (this site's firewall), sized by value.
// The drawing (2D canvas) lives in src/components/attack-map/globe-canvas.ts.
//
// Why our own globe and not cobe/globe.gl: cobe 2.0.1 loads the map texture
// from a `data:` URI (blocked by img-src 'self' blob:) and injects an inline
// <style> (blocked by style-src 'self'), and only has one arc thickness for
// all; globe.gl drags in three.js (well above the ~150 KB gz). This is
// ~3 KB gz + ~3 KB gz of data, without touching the CSP.

import { firewallActionClass } from './observability.js';

const DEG = Math.PI / 180;

/**
 * Land mask (bitmap of `cols`×`rows` cells, rows from north to south, see
 * scripts/gen-attack-map-geo.mjs) → [lat, lon] points at the centre of each
 * land cell. Near the poles the cells shrink, so only one in every
 * round(1/cos(lat)) is kept — the density stays uniform on the sphere.
 */
export function landDots({ land, cols, rows, step }) {
  const bytes = Uint8Array.from(atob(land), (ch) => ch.charCodeAt(0));
  const dots = [];
  for (let r = 0; r < rows; r++) {
    const lat = 90 - step / 2 - r * step;
    const every = Math.max(1, Math.round(1 / Math.cos(lat * DEG)));
    for (let c = 0; c < cols; c += every) {
      const i = r * cols + c;
      if ((bytes[i >> 3] >> (i & 7)) & 1) dots.push([lat, -180 + step / 2 + c * step]);
    }
  }
  return dots;
}

/** [lat, lon] in degrees → unit vector: y is the polar axis, z points to (0°, 0°), x to (0°, 90°E). */
export function toVec(lat, lon) {
  const la = lat * DEG;
  const lo = lon * DEG;
  return [Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)];
}

/**
 * Rotates a vector: `phi` around the polar axis (the globe spinning) and then
 * `theta` around the horizontal axis (tilt). z > 0 = facing us.
 */
export function rotate([x, y, z], phi, theta) {
  const cp = Math.cos(phi);
  const sp = Math.sin(phi);
  const x1 = x * cp + z * sp;
  const z1 = -x * sp + z * cp;
  const ct = Math.cos(theta);
  const st = Math.sin(theta);
  return [x1, y * ct - z1 * st, y * st + z1 * ct];
}

/**
 * A point (already rotated, radius ≥ 1) is hidden if it's behind the image
 * plane AND inside the globe's disc — a high arc can pass behind and stay
 * visible outside the outline.
 */
export function isHidden([x, y, z]) {
  return z < 0 && x * x + y * y < 1;
}

/**
 * Great-circle arc from `from` to `to` ([lat, lon]) in `n` segments, lifted
 * off the surface: maximum height proportional to the angular distance
 * (neighbouring pairs stay flat, intercontinental ones rise). Returns n+1
 * vectors (radius 1 at the ends).
 */
export function arcPoints(from, to, n = 32) {
  const a = toVec(...from);
  const b = toVec(...to);
  const dot = Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  const omega = Math.acos(dot);
  // Coincident, or antipodal (infinitely many great circles — sin(ω) = 0
  // gave NaN): there's no arc to draw, the pair stays only in the table.
  if (omega < 1e-6 || Math.PI - omega < 1e-6) return [];
  const lift = 0.08 + 0.32 * (omega / Math.PI);
  const so = Math.sin(omega);
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const ka = Math.sin((1 - t) * omega) / so;
    const kb = Math.sin(t * omega) / so;
    const h = 1 + lift * Math.sin(Math.PI * t);
    pts.push([(a[0] * ka + b[0] * kb) * h, (a[1] * ka + b[1] * kb) * h, (a[2] * ka + b[2] * kb) * h]);
  }
  return pts;
}

/**
 * Visual size (CSS px) of a value — an arc's thickness, a bubble's radius:
 * square root (perceived area grows with the value, not the width), from
 * `min` (value 0) to `max` (the largest value, `top`). A value above `top`
 * stays at `max`; value ≤ 0, NaN or top ≤ 0 → min.
 */
export function sqrtScale(value, top, { min, max }) {
  if (!(value > 0) || !(top > 0)) return min;
  return min + (max - min) * Math.sqrt(Math.min(1, value / top));
}

/**
 * [origin, target, pct] pairs from the API → what the globe draws: arcs
 * (different countries, both with a centroid) and "rings" for domestic
 * attacks (origin = target). Pairs without a centroid stay only in the table.
 */
export function globeShapes(pairs, centroids) {
  const arcs = [];
  const rings = [];
  for (const [origin, target, pct] of Array.isArray(pairs) ? pairs : []) {
    const from = centroids[origin];
    const to = centroids[target];
    if (!from || !to) continue;
    if (origin === target) rings.push({ at: from, pct, code: origin });
    else arcs.push({ from, to, pct, origin, target });
  }
  return { arcs, rings };
}

/**
 * Rows of `firewall7d.byCountry` (/api/threat-intel — this site's firewall
 * events, by origin country) → bubbles at each country's centroid, with the
 * total of events (`total`; `count` in older responses without it) and the
 * class of the most common action (blocked/challenged/let through).
 * There's no target: the site is served by anycast, it has no place on the map.
 * Countries without a centroid (Tor, XX) and counts ≤ 0 are left out.
 */
export function bubbleShapes(rows, centroids) {
  const out = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const code = typeof row?.country === 'string' ? row.country.toUpperCase() : '';
    const at = Object.hasOwn(centroids, code) ? centroids[code] : null;
    const count = Number(row?.total ?? row?.count);
    if (!at || !(count > 0)) continue;
    out.push({ at, count, code, cls: firewallActionClass(row.action) });
  }
  return out;
}
