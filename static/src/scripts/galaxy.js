// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Galáxia de estrelas (/links/) — lógica pura, sem DOM. Dispõe as
// categorias do catálogo como aglomerados que não se tocam (empacotamento
// em espiral, determinístico) e, dentro de cada um, os repositórios num
// padrão de girassol (filotaxia), os mais estrelados ao centro.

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
    // Espiral de Arquimedes a partir do centro: o primeiro sítio livre.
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
 * Raio (unidades do layout) de um repositório com `stars` estrelas, quando o
 * mais estrelado do catálogo tem `maxStars`. Escala logarítmica (de 2 a
 * 500 mil estrelas não cabe numa linear), com expoente 1,4 para abrir o
 * topo: 100 estrelas ≈ 2, 10 mil ≈ 3,6, o máximo = 5,5. O raio máximo cabe
 * entre vizinhos do girassol (≈ 12 unidades): as estrelas não se tocam.
 */
export function starSize(stars, maxStars) {
  const top = Math.log10(Math.max(1, maxStars) + 1);
  const f = Math.min(1, Math.log10(Math.max(0, stars) + 1) / top);
  return STAR_MIN + (STAR_MAX - STAR_MIN) * f ** 1.4;
}

/** Estrela mais perto de (x, y) até `max` (unidades do layout), ou null. */
export function nearestStar(stars, x, y, max) {
  let best = null;
  let bestD = max * max;
  for (const s of stars) {
    const d = (s.x - x) ** 2 + (s.y - y) ** 2;
    if (d <= bestD) { bestD = d; best = s; }
  }
  return best;
}

/** Aglomerado que contém (x, y), ou -1. */
export function clusterAt(clusters, x, y) {
  // 1e-9: um ponto exatamente na borda conta (a subtração em vírgula
  // flutuante pode pô-lo uns ulps fora).
  return clusters.findIndex((c) => Math.hypot(c.x - x, c.y - y) <= c.r + 1e-9);
}
