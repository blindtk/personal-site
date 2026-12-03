// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Star galaxy (/links/) — pure logic, no DOM. Lays out the catalogue's
// categories as clusters that don't touch (deterministic spiral packing)
// and, inside each one, the repositories in a sunflower pattern
// (phyllotaxis), the most starred at the centre.

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/**
 * @param {{ slug: string, name: string, repos: { name: string, url: string, stars: number }[] }[]} categories
 * @param {{ unit?: number, gap?: number }} [opts]
 * @returns {{ clusters: { slug: string, name: string, count: number, x: number, y: number, r: number }[],
 *             stars: { x: number, y: number, s: number, cluster: number, repo: object }[],
 *             bounds: { minX: number, minY: number, maxX: number, maxY: number } }}
 */
export function layoutGalaxy(categories, { unit = 6, gap = 18 } = {}) {
  const cats = (Array.isArray(categories) ? categories : []).filter((c) => Array.isArray(c?.repos) && c.repos.length > 0);
  const order = cats.map((_, i) => i).sort((a, b) => cats[b].repos.length - cats[a].repos.length || a - b);
  const maxStars = Math.max(1, ...cats.flatMap((c) => c.repos.map((r) => Number(r.stars) || 0)));
  const placed = [];
  for (const i of order) {
    const c = cats[i];
    const r = unit * Math.sqrt(c.repos.length) * 1.15 + 8;
    let x = 0;
    let y = 0;
    // Archimedean spiral from the centre: the first free spot.
    for (let t = 0; placed.length; t += 0.05) {
      x = 6 * t * Math.cos(t);
      y = 6 * t * Math.sin(t);
      if (placed.every((p) => Math.hypot(p.x - x, p.y - y) >= p.r + r + gap)) break;
    }
    placed.push({ i, slug: c.slug, name: c.name, count: c.repos.length, x, y, r });
  }
  const clusters = placed.sort((a, b) => a.i - b.i).map(({ i, ...rest }) => rest);
  const stars = [];
  clusters.forEach((cl, ci) => {
    const repos = [...cats[ci].repos].sort((a, b) => (Number(b.stars) || 0) - (Number(a.stars) || 0));
    repos.forEach((repo, j) => {
      const rr = (cl.r - 6) * Math.sqrt((j + 0.5) / repos.length);
      const a = j * GOLDEN;
      const s = starSize(Number(repo.stars) || 0, maxStars);
      stars.push({ x: cl.x + rr * Math.cos(a), y: cl.y + rr * Math.sin(a), s, cluster: ci, repo });
    });
  });
  const bounds = clusters.reduce((b, c) => ({
    minX: Math.min(b.minX, c.x - c.r), minY: Math.min(b.minY, c.y - c.r),
    maxX: Math.max(b.maxX, c.x + c.r), maxY: Math.max(b.maxY, c.y + c.r),
  }), { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
  return { clusters, stars, bounds };
}

export const STAR_MIN = 0.9;
export const STAR_MAX = 5.5;

/**
 * Radius (layout units) of a repository with `stars` stars, when the most
 * starred in the catalogue has `maxStars`. Logarithmic scale (2 to 500
 * thousand stars doesn't fit a linear one), with exponent 1.4 to open up the
 * top: 100 stars ≈ 2, 10 thousand ≈ 3.6, the maximum = 5.5. The maximum
 * radius fits between sunflower neighbours (≈ 12 units): stars don't touch.
 */
export function starSize(stars, maxStars) {
  const top = Math.log10(Math.max(1, maxStars) + 1);
  const f = Math.min(1, Math.log10(Math.max(0, stars) + 1) / top);
  return STAR_MIN + (STAR_MAX - STAR_MIN) * f ** 1.4;
}

/** Nearest star to (x, y) within `max` (layout units), or null. */
export function nearestStar(stars, x, y, max) {
  let best = null;
  let bestD = max * max;
  for (const s of stars) {
    const d = (s.x - x) ** 2 + (s.y - y) ** 2;
    if (d <= bestD) { bestD = d; best = s; }
  }
  return best;
}

/** Cluster containing (x, y), or -1. */
export function clusterAt(clusters, x, y) {
  // 1e-9: a point exactly on the edge counts (floating-point subtraction
  // can put it a few ulps outside).
  return clusters.findIndex((c) => Math.hypot(c.x - x, c.y - y) <= c.r + 1e-9);
}
