// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Radar — pure logic (no DOM) for the /radar/ page: validates the document
// the Worker serves at /api/radar and splits it across the All/Alerts/News
// tabs. The Worker already sanitises everything; this is the second layer, on
// the rendering side: an item with no title, no https: link or no valid date
// doesn't reach the DOM (which, in any case, only uses textContent).

import { isHttpsUrl } from './safe-url.js';

// Why a source is down: the Worker's fixed vocabulary (failureCode and
// buildRadar, dynamic/worker/src/lib/radar-feed.js). Anything else is dropped.
const ERR = /^(?:http_\d{3}|timeout|fetch_failed|no_items|stale)$/;

const toDate = (v) => {
  const ms = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(ms) ? new Date(ms) : null;
};

/**
 * /api/radar document → { generated, sources, items }, with each item already
 * linked to its source (`type`, `name`, `lang`). Any unexpected shape (an
 * `{ error }` from a 429/502, null, junk) gives empty lists instead of throwing.
 *   generated — Date | null
 *   sources   — [{ id, name, type, lang, ok }], plus on a source that is down
 *               `err` (a code from ERR, or null) and `since` (Date | null)
 *   items     — [{ title, url, date: Date, source, type, lang }]
 */
export function normalizeRadar(doc) {
  const sources = (Array.isArray(doc?.sources) ? doc.sources : [])
    .filter((s) => typeof s?.id === 'string' && typeof s.name === 'string' && (s.type === 'alert' || s.type === 'news'))
    .map((s) => {
      const src = { id: s.id, name: s.name, type: s.type, lang: typeof s.lang === 'string' ? s.lang : '', ok: s.ok === true };
      if (src.ok) return src;
      return { ...src, err: typeof s.err === 'string' && ERR.test(s.err) ? s.err : null, since: toDate(s.since) };
    });
  const byId = new Map(sources.map((s) => [s.id, s]));
  const items = [];
  for (const it of Array.isArray(doc?.items) ? doc.items : []) {
    const src = byId.get(it?.s);
    const date = toDate(it?.d);
    if (!src || typeof it.t !== 'string' || it.t === '' || !isHttpsUrl(it.u) || !date) continue;
    items.push({ title: it.t, url: it.u, date, source: src.name, type: src.type, lang: src.lang });
  }
  items.sort((a, b) => b.date - a.date);
  return { generated: toDate(doc?.generated), sources, items };
}

/** Items for a tab: 'all', 'alert' or 'news'. */
export function itemsFor(items, tab) {
  return tab === 'all' ? items : items.filter((it) => it.type === tab);
}
