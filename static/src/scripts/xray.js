// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// X-ray mode — pure logic, no DOM. Summarises what the page loaded, from
// the Resource Timing entries (and the navigation), for the "X-ray of this
// page" panel and for each component's labels.

const TYPE = {
  script: 'js', link: 'css', css: 'css', img: 'img', image: 'img', video: 'media', audio: 'media',
  track: 'media', fetch: 'data', xmlhttprequest: 'data', beacon: 'data', font: 'font',
};

/** <link rel=modulepreload> also reports initiatorType "link": the extension decides. */
function typeOf(e, url) {
  if (e.initiatorType === 'link') {
    if (/\.m?js$/.test(url.pathname)) return 'js';
    if (/\.(svg|png|ico|webp|avif|jpe?g)$/.test(url.pathname)) return 'img';
  }
  return TYPE[e.initiatorType] ?? 'other';
}

/** An entry's bytes: those transferred, or the body if it came from cache. */
function bytesOf(e) {
  const t = Number(e.transferSize);
  const body = Number(e.encodedBodySize);
  if (t > 0) return { bytes: t, cached: false };
  return { bytes: body > 0 ? body : 0, cached: body > 0 };
}

/**
 * Entries (PerformanceResourceTiming and the page's
 * PerformanceNavigationTiming) → { count, bytes, cachedCount, byType: {js,
 * css, img, media, data, font, doc, other}, origins, thirdParty }. `origin`
 * is the page's; any other origin counts as third party (on a same-origin
 * only site, the list must come back empty — that's what the panel shows).
 * blob:/data: URLs aren't network origins and are left out.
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
    const type = e.entryType === 'navigation' ? 'doc' : typeOf(e, url);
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
 * Bytes of the files whose name starts with one of `names` (the chunk name
 * before the hash: "request-path-anim" matches
 * /_astro/request-path-anim.CyDGbwz7.js; a path starting with "/" matches
 * the exact pathname, e.g. "/video/ci-pipeline.mp4"). null if none was
 * loaded — that's how the panel tells "loaded" from "not yet". The file's
 * own size, not the transfer: a 304 moves a few hundred bytes, but the
 * component still weighs what it weighs. 0 when the browser gives no size.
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
    total += Math.max(Number(e.encodedBodySize) || 0, Number(e.transferSize) || 0);
  }
  return found ? total : null;
}

/** Bytes → "12,3 KB" / "1,2 MB" in the page's language. */
export function formatBytes(bytes, locale) {
  const nf = (d) => new Intl.NumberFormat(locale, { maximumFractionDigits: d });
  if (bytes >= 1024 * 1024) return `${nf(1).format(bytes / 1024 / 1024)} MB`;
  return `${nf(bytes < 10 * 1024 ? 1 : 0).format(bytes / 1024)} KB`;
}

/**
 * What the CSP blocked, one line per distinct case, most frequent first:
 * [{ directive, what, n }]. `what` is the keyword the browser gives ("inline",
 * "eval", "trusted-types-sink") or, for a URL, its host (scheme only when
 * there is no host) — never the full URL, which can carry a visitor's data.
 */
export function summarizeBlocked(violations) {
  const seen = new Map();
  for (const v of Array.isArray(violations) ? violations : []) {
    const directive = String(v?.directive || '?');
    let what = String(v?.blocked || '?');
    if (what.includes(':')) {
      try {
        const url = new URL(what);
        what = url.host || url.protocol;
      } catch {
        what = '?';
      }
    }
    const key = `${directive} ${what}`;
    const hit = seen.get(key);
    if (hit) hit.n += 1;
    else seen.set(key, { directive, what, n: 1 });
  }
  return [...seen.values()].sort((a, b) => b.n - a.n);
}

/**
 * Who put the blocked inline script there. The site's own JavaScript is always
 * a file, so an inline script came from outside: 'cloudflare' when one of the
 * page's inline scripts loads from /cdn-cgi/ (its bot check), otherwise
 * 'unknown' (an extension, usually). null when no inline script was blocked.
 */
export function inlineSource(blocked, inlineScripts) {
  if (!blocked.some((b) => b.what === 'inline' && b.directive.startsWith('script-src'))) return null;
  return inlineScripts.some((s) => s.includes('/cdn-cgi/')) ? 'cloudflare' : 'unknown';
}

const DATA_INITIATORS = new Set(['fetch', 'xmlhttprequest', 'beacon']);

/**
 * The requests that can carry visitor data (fetch, XHR, beacon) — not the
 * page's files. For each tool's counter: on a client-side tool the list must
 * come back empty (or only with the Web Vitals beacon); on those that use
 * the server it shows exactly the path requested.
 * → [{ path, initiator, sameOrigin }], in start order.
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
