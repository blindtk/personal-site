// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Modo raio-X — lógica pura, sem DOM. Resume o que a página carregou, a
// partir das entradas de Resource Timing (e da navegação), para o painel
// "Raio-X desta página" e para as etiquetas de cada componente.

const TYPE = {
  script: 'js', link: 'css', css: 'css', img: 'img', image: 'img', video: 'media', audio: 'media',
  track: 'media', fetch: 'data', xmlhttprequest: 'data', beacon: 'data', font: 'font',
};

/** Bytes de uma entrada: os transferidos, ou o corpo se veio da cache. */
function bytesOf(e) {
  const t = Number(e.transferSize);
  const body = Number(e.encodedBodySize);
  if (t > 0) return { bytes: t, cached: false };
  return { bytes: body > 0 ? body : 0, cached: body > 0 };
}

/**
 * Entradas (PerformanceResourceTiming e a PerformanceNavigationTiming da
 * página) → { count, bytes, cachedCount, byType: {js, css, img, media,
 * data, font, doc, other}, origins, thirdParty }. `origin` é a da página;
 * qualquer outra origem conta como terceiro (num site só same-origin, a
 * lista tem de vir vazia — é isso que o painel mostra). URLs blob:/data:
 * não são origens de rede e ficam de fora.
 */
export function summarizeResources(entries, origin) {
  const byType = { doc: 0, js: 0, css: 0, img: 0, media: 0, data: 0, font: 0, other: 0 };
  const origins = new Set();
  let count = 0;
  let bytes = 0;
  let cachedCount = 0;
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e || typeof e.name !== 'string') continue;
    let url;
    try {
      url = new URL(e.name);
    } catch {
      continue;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
    const type = e.entryType === 'navigation' ? 'doc' : TYPE[e.initiatorType] ?? 'other';
    const b = bytesOf(e);
    count += 1;
    bytes += b.bytes;
    if (b.cached) cachedCount += 1;
    byType[type] += b.bytes;
    origins.add(url.origin);
  }
  const thirdParty = [...origins].filter((o) => o !== origin).sort();
  return { count, bytes, cachedCount, byType, origins: [...origins].sort(), thirdParty };
}

/**
 * Bytes dos ficheiros cujo nome começa por um dos `names` (o nome do chunk
 * antes do hash: "request-path-anim" casa com
 * /_astro/request-path-anim.CyDGbwz7.js; um caminho que começa por "/"
 * casa pelo pathname exato, ex. "/video/ci-pipeline.mp4"). null se nenhum
 * foi carregado — é assim que o painel distingue "carregado" de "ainda não".
 */
export function chunkBytes(entries, names) {
  let found = false;
  let total = 0;
  for (const e of Array.isArray(entries) ? entries : []) {
    let path;
    try {
      path = new URL(e.name).pathname;
    } catch {
      continue;
    }
    const file = path.split('/').pop() ?? '';
    const hit = names.some((n) => (n.startsWith('/') ? path === n : file.startsWith(`${n}.`)));
    if (!hit) continue;
    found = true;
    total += bytesOf(e).bytes;
  }
  return found ? total : null;
}

/** Bytes → "12,3 KB" / "1,2 MB" no idioma da página. */
export function formatBytes(bytes, locale) {
  const nf = (d) => new Intl.NumberFormat(locale, { maximumFractionDigits: d });
  if (bytes >= 1024 * 1024) return `${nf(1).format(bytes / 1024 / 1024)} MB`;
  return `${nf(bytes < 10 * 1024 ? 1 : 0).format(bytes / 1024)} KB`;
}

const DATA_INITIATORS = new Set(['fetch', 'xmlhttprequest', 'beacon']);

/**
 * Os pedidos que podem levar dados de quem visita (fetch, XHR, beacon) —
 * não os ficheiros da página. Para o contador de cada ferramenta: numa
 * ferramenta client-side a lista tem de vir vazia (ou só com o beacon de Web
 * Vitals); nas que usam o servidor mostra exatamente o caminho pedido.
 * → [{ path, initiator, sameOrigin }], por ordem de início.
 */
export function dataRequests(entries, origin) {
  const out = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e || !DATA_INITIATORS.has(e.initiatorType) || typeof e.name !== 'string') continue;
    let url;
    try {
      url = new URL(e.name);
    } catch {
      continue;
    }
    out.push({ path: `${url.pathname}${url.search}`, initiator: e.initiatorType, sameOrigin: url.origin === origin, start: Number(e.startTime) || 0 });
  }
  return out.sort((a, b) => a.start - b.start).map(({ start, ...r }) => r);
}
