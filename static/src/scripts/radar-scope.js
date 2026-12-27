// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Sweeping radar (/radar/) — pure logic, no DOM. Places each Radar item
// (normalizeRadar) on a disc: one sector per source, the distance from the
// centre is the age (the centre is now, on a square-root scale: most items
// are days old, not weeks) and the angle inside the sector is
// stable (hash of the link), so the same alert stays in the same spot
// between visits.

const DAY = 86_400_000;

/** 32-bit FNV-1a → [0, 1). Deterministic, no dependencies. */
export function hashUnit(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h / 2 ** 32;
}

/** Distance from the centre, on the unit disc, of an item `ageDays` old. */
export function ageRadius(ageDays, days = 30) {
  return 0.1 + 0.85 * Math.sqrt(ageDays / days);
}

/**
 * @param {{ title: string, url: string, date: Date, source: string, type: string }[]} items
 * @param {{ name: string, type: string }[]} sources
 * @param {number} now — epoch ms
 * @param {{ days?: number }} [opts]
 * @returns {{ sectors: { name: string, type: string, start: number, end: number }[],
 *             blips: { x: number, y: number, r: number, angle: number, ageDays: number, item: object }[],
 *             older: number }}
 * Angles in radians from 12 o'clock, clockwise; x/y on the unit disc (y
 * pointing down, as on the canvas). Future items stay at the centre (age 0);
 * those older than `days` count in `older` and are left out.
 */
export function scopeBlips(items, sources, now, { days = 30 } = {}) {
  const list = Array.isArray(sources) ? sources : [];
  const n = list.length;
  const width = n ? (2 * Math.PI) / n : 0;
  const sectors = list.map((s, i) => ({ name: s.name, type: s.type, start: i * width, end: (i + 1) * width }));
  const index = new Map(list.map((s, i) => [s.name, i]));
  const blips = [];
  let older = 0;
  for (const item of Array.isArray(items) ? items : []) {
    const i = index.get(item?.source);
    const t = item?.date instanceof Date ? item.date.getTime() : NaN;
    if (i === undefined || !Number.isFinite(t)) continue;
    const ageDays = Math.max(0, (now - t) / DAY);
    if (ageDays > days) { older += 1; continue; }
    const r = ageRadius(ageDays, days);
    const angle = sectors[i].start + (0.1 + 0.8 * hashUnit(`${item.url}|${item.title}`)) * width;
    blips.push({ x: r * Math.sin(angle), y: -r * Math.cos(angle), r, angle, ageDays, item });
  }
  return { sectors, blips, older };
}

/** The nearest point to (x, y) — disc coordinates — within `max`, or null. */
export function nearestBlip(blips, x, y, max) {
  let best = null;
  let bestD = max * max;
  for (const b of blips) {
    const d = (b.x - x) ** 2 + (b.y - y) ** 2;
    if (d <= bestD) { bestD = d; best = b; }
  }
  return best;
}
