// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Radar em varrimento (/radar/) — lógica pura, sem DOM. Posiciona cada item
// do Radar (normalizeRadar) num disco: um setor por fonte, a distância ao
// centro é a idade (o centro é agora) e o ângulo dentro do setor é estável
// (hash do link), para que o mesmo alerta fique no mesmo sítio entre visitas.

const DAY = 86_400_000;

/** FNV-1a de 32 bits → [0, 1). Determinístico, sem dependências. */
export function hashUnit(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h / 2 ** 32;
}

/**
 * @param {{ title: string, url: string, date: Date, source: string, type: string }[]} items
 * @param {{ name: string, type: string }[]} sources
 * @param {number} now — epoch ms
 * @param {{ days?: number }} [opts]
 * @returns {{ sectors: { name: string, type: string, start: number, end: number }[],
 *             blips: { x: number, y: number, r: number, angle: number, ageDays: number, item: object }[],
 *             older: number }}
 * Ângulos em radianos a partir das 12h, no sentido dos ponteiros; x/y no
 * disco unitário (y para baixo, como no canvas). Itens futuros ficam no
 * centro (idade 0); mais velhos que `days` contam em `older` e ficam fora.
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
    const r = 0.1 + 0.85 * (ageDays / days);
    const angle = sectors[i].start + (0.1 + 0.8 * hashUnit(`${item.url}|${item.title}`)) * width;
    blips.push({ x: r * Math.sin(angle), y: -r * Math.cos(angle), r, angle, ageDays, item });
  }
  return { sectors, blips, older };
}

/** O ponto mais perto de (x, y) — coordenadas do disco — até `max`, ou null. */
export function nearestBlip(blips, x, y, max) {
  let best = null;
  let bestD = max * max;
  for (const b of blips) {
    const d = (b.x - x) ** 2 + (b.y - y) ** 2;
    if (d <= bestD) { bestD = d; best = b; }
  }
  return best;
}
