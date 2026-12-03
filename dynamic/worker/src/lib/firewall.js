// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Aggregation of the Cloudflare zone firewall (daily fw:<day> snapshots →
// 7-day window). Pure and testable — it takes the snapshots already read
// from KV and returns the shape the Cloudflare and Overview pages consume.
// It never sees IPs: the snapshots only hold counts per action, source,
// country and ASN.
//
// This file used to be the internal honeypot's `aggregate.js`; the honeypot
// part left with it (ADR 0022) and only the firewall remains.

/** Adds a source key→count map onto the destination one (in place). */
function mergeInto(dst, src) {
  for (const [k, v] of Object.entries(src ?? {})) dst[k] = (dst[k] ?? 0) + (Number(v) || 0);
}

/** Sorts a key→count map into descending [{key,count}], top `limit`. */
function topPairs(m, limit = 10) {
  return Object.entries(m).map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count).slice(0, limit);
}

/**
 * Merges the daily firewall snapshots (`fw:<day>`, already read from KV) into
 * a 7-day window: the tops per action/source/network/country that already fed
 * /api/threat-intel, PLUS a raw daily series (`daily`) — day by day, not just
 * the week's total. Without `daily`, two days of opposite nature (one of a
 * real attack, another of human traffic solving challenges) became
 * indistinguishable once summed (see the "Mitigation per day" dashboard).
 *
 * Pure and testable: it takes `entries` already read from KV by the caller
 * (no I/O), an array of `{ date, snap }` with `date` in ISO (YYYY-MM-DD) and
 * `snap` the raw snapshot or `null` if the day has no snapshot — in any
 * order; the function sorts `daily` itself from oldest to newest. Classifying
 * each action as blocked/challenged/passed is done by the frontend
 * (`firewallActionClass`, scripts/observability.js) — here only the raw
 * per-day `byAction` is returned, so that logic isn't duplicated in two
 * languages.
 */
export function mergeFirewall7d(entries) {
  // Prototype-less objects: the keys (action/source/country) come from KV,
  // which in turn got them from the Cloudflare API — a key such as `toString`
  // or `constructor` must not resolve to Object.prototype.
  const byAction = Object.create(null);
  const bySource = Object.create(null);
  const byAsn = Object.create(null);
  const byCountry = Object.create(null); // country -> { action -> count }
  for (const { snap } of entries) {
    if (!snap) continue;
    mergeInto(byAction, snap.byAction);
    mergeInto(bySource, snap.bySource);
    mergeInto(byAsn, snap.byAsn);
    for (const [country, entry] of Object.entries(snap.byCountry ?? {})) {
      const action = entry?.action;
      const count = Number(entry?.count) || 0;
      if (!action || count <= 0) continue;
      byCountry[country] ??= Object.create(null);
      byCountry[country][action] = (byCountry[country][action] ?? 0) + count;
    }
  }
  const topCountry = Object.entries(byCountry)
    .map(([country, actions]) => {
      let bestAction = null;
      let bestCount = -1;
      let total = 0;
      for (const [action, count] of Object.entries(actions)) {
        total += count;
        if (count > bestCount) { bestAction = action; bestCount = count; }
      }
      return { country, action: bestAction, count: bestCount, total };
    })
    .sort((a, b) => b.total - a.total)
    .slice(0, 10)
    // `total` (2026-10, attack globe): every event from the country in the
    // window, for the bubble size. An underestimate — each daily snapshot
    // only keeps that day's dominant action, not the others.
    .map(({ country, action, count, total }) => ({ country, action, count, total }));
  const daily = entries
    .map(({ date, snap }) => ({ date, byAction: { ...(snap?.byAction ?? {}) } }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  return {
    byAction: topPairs(byAction),
    bySource: topPairs(bySource),
    byAsn: topPairs(byAsn),
    byCountry: topCountry,
    daily,
  };
}
