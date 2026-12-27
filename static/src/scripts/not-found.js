// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// The 404 page's guess at the page the visitor was looking for. Pure logic:
// no DOM, tested in Node.

/** The path in a form that can be compared: decoded, lower case, no accents, no .html and no slash at the end. */
export function normalizePath(path) {
  let p = String(path).slice(0, 200);
  try {
    p = decodeURIComponent(p);
  } catch {
    // A broken %-escape: compare the text as it came.
  }
  return p.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/(index)?\.html?$/, '').replace(/\/+$/, '').replace(/\/{2,}/g, '/');
}

/** Edit distance: insertions, deletions, replacements and two neighbours swapped (hahses) count 1. */
export function editDistance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  let above = row;
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) next[j] = Math.min(next[j], above[j - 2] + 1);
    }
    above = row;
    row = next;
  }
  return row[b.length];
}

const isEnglish = (p) => p === '/en' || p.startsWith('/en/');
const lastPart = (p) => p.slice(p.lastIndexOf('/') + 1);

/**
 * The route closest to `path`, or null when nothing is close enough: a wrong
 * guess is worse than none. A route whose last part is the one asked for wins
 * (/subnets/ → /ferramentas/subnets/); then the one with the fewest typos, up
 * to a quarter of its length. On a tie, the language of the path wins.
 */
export function closestRoute(path, routes) {
  const wanted = normalizePath(path);
  if (!lastPart(wanted)) return null;
  let best = null;
  for (const route of routes) {
    const r = normalizePath(route);
    if (!r || r === '/en') continue;
    const typos = Math.min(
      editDistance(wanted, r),
      0.5 + editDistance(lastPart(wanted), lastPart(r)),
    );
    if (typos > Math.max(1.5, lastPart(r).length / 4)) continue;
    const score = typos + (isEnglish(wanted) === isEnglish(r) ? 0 : 0.25);
    if (!best || score < best.score) best = { route, score };
  }
  return best?.route ?? null;
}
