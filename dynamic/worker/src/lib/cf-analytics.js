// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Live Cloudflare zone status — the Evidence page panel with real metrics
// for this zone and this Worker, through Cloudflare's GraphQL Analytics API
// (api.cloudflare.com/client/v4/graphql).
//
// This is NOT Cloudflare Radar: Radar is a global, anonymous aggregate over
// all Cloudflare customers — it knows nothing about this domain in
// particular. The GraphQL Analytics API, by contrast, only returns data for
// the zone/account authenticated with CF_API_TOKEN — the same API that feeds
// the Cloudflare dashboard when you log in. Daily aggregates only (requests,
// bytes, threats, Worker invocations); never IPs or individual visitor data.
//
// NOTE on the "detail per threat type" (important — there was confusion
// here): there are TWO firewall event datasets and only one is available on
// Free.
//   · firewallEventsAdaptive**Groups** (aggregated) → Pro+; on Free it
//     answers "does not have access to the path".
//   · firewallEventsAdaptive (RAW, individual events) → **available on
//     Free** (24 h retention), with the token holding Firewall/Logs Read.
// So the panel uses the RAW one and aggregates by action/source here in the
// Worker (see CF_FIREWALL_QUERY + firewallBreakdown), best-effort. Two
// complementary sources:
//   · blockedByStatus — HTTP status of the edge's responses
//     (responseStatusMap, 7 d, from httpRequests1dGroups): what the edge
//     returned (403, 429…).
//   · firewallByAction/Source — firewall rule events (24 h):
//     managed_challenge, block… from firewallCustom, ratelimit… 7 d would
//     need collecting/accumulating (phase 2). See dynamic/PLAN.md for the
//     history.
//
// CORRECTION (2026-07): the RAW dataset already gives detail per URL,
// user-agent and ASN for all traffic — Pro+ isn't needed for that, contrary
// to what an earlier version of the panel text said. Only the AGGREGATE
// (firewallEventsAdaptiveGroups) is Pro+; the `clientIP` field is also
// available in the raw one, but the site never requests or shows it
// (zero-PII, see CF_FIREWALL_DETAIL_QUERY below — deliberately without
// clientIP). A request SEPARATE from CF_FIREWALL_QUERY (the fields aren't
// merged into the same query) to isolate the risk: if a field name drifts
// from the schema, only this best-effort table goes empty, never the
// action/source/country panel that already works in production.
//
// As in ct.js: parse (pure, testable) separate from fetch (network).

import { normalizeCountry, normalizeAsn, sanitizeText } from './sanitize.js';

const DAY_MS = 86400_000;
export const CF_STATS_WINDOW_DAYS = 7;
export const CF_STATS_TOP_COUNTRIES = 10;
// How many status-code rows to show in the panel (in practice there are few;
// this ceiling only prevents an endless list).
export const CF_STATS_TOP_STATUSES = 10;

// NOTE: the field names below (httpRequests1dGroups,
// workersInvocationsAdaptive, etc.) follow the documented schema of
// Cloudflare's GraphQL Analytics API at the time of writing. Worth checking
// against the GraphQL schema explorer
// (developers.cloudflare.com/analytics/graphql-api/) when turning on
// CF_API_TOKEN for the first time — parseCfStats degrades to 0 for any
// missing field, so a small schema drift doesn't break the panel, it just
// shows zeros until the query is fixed.
const CF_STATS_QUERY = `
  query CfStats($zoneTag: String!, $accountTag: String!, $scriptName: String!, $since: Date!, $until: Date!, $sinceDt: Time!, $untilDt: Time!) {
    viewer {
      zones(filter: { zoneTag: $zoneTag }) {
        httpRequests1dGroups(limit: 8, filter: { date_geq: $since, date_leq: $until }) {
          dimensions { date }
          uniq { uniques }
          sum {
            requests cachedRequests bytes threats
            countryMap { clientCountryName requests threats }
            responseStatusMap { edgeResponseStatus requests }
          }
        }
      }
      accounts(filter: { accountTag: $accountTag }) {
        workersInvocationsAdaptive(limit: 8, filter: { scriptName: $scriptName, datetime_geq: $sinceDt, datetime_leq: $untilDt }) {
          sum { requests errors }
        }
      }
    }
  }
`;

// Firewall events (last 24 h) — a SEPARATE, best-effort request. Uses the
// RAW `firewallEventsAdaptive` dataset (individual events), NOT
// `firewallEventsAdaptiveGroups` (aggregated), because on the Free plan only
// the raw one is available — the aggregate is Pro+ ("does not have access to
// the path"). So the aggregation by action/source happens here in the Worker,
// not in the API. Retention on Free: 24 h; 7 d would need
// collecting/accumulating (phase 2). It asks for `action` + `source` +
// `clientCountryName` (country, not IP — the same level of detail already
// used by CF_STATS_QUERY's `countryMap`) to cross country with the kind of
// action Cloudflare took — NEVER the IP or individual visitor data.
const CF_FIREWALL_QUERY = `
  query CfFirewall($zoneTag: String!, $since24hDt: Time!, $untilDt: Time!) {
    viewer {
      zones(filter: { zoneTag: $zoneTag }) {
        firewallEventsAdaptive(limit: 10000, filter: { datetime_geq: $since24hDt, datetime_leq: $untilDt }, orderBy: [datetime_DESC]) {
          action source sampleInterval clientCountryName
        }
      }
    }
  }
`;

// Detail per URL, user-agent and ASN of all traffic seen by the firewall
// (last 24 h) — a request SEPARATE from CF_FIREWALL_QUERY (see the note at
// the top of the file: it isolates the schema-drift risk). The same RAW
// `firewallEventsAdaptive` dataset, different fields. `clientIP` is available
// in this dataset but is NEVER requested — zero-PII is the site's choice, not
// a Free plan limitation.
const CF_FIREWALL_DETAIL_QUERY = `
  query CfFirewallDetail($zoneTag: String!, $since24hDt: Time!, $untilDt: Time!) {
    viewer {
      zones(filter: { zoneTag: $zoneTag }) {
        firewallEventsAdaptive(limit: 10000, filter: { datetime_geq: $since24hDt, datetime_leq: $untilDt }, orderBy: [datetime_DESC]) {
          sampleInterval clientRequestPath userAgent clientAsn
        }
      }
    }
  }
`;

// Names of the ASNs seen by the firewall (last 24 h) — an ISOLATED request:
// if the description field doesn't exist in the account's schema, only the
// names are lost and the panel keeps showing "AS<number>".
const CF_FIREWALL_ASN_NAME_QUERY = `
  query CfFirewallAsnNames($zoneTag: String!, $since24hDt: Time!, $untilDt: Time!) {
    viewer {
      zones(filter: { zoneTag: $zoneTag }) {
        firewallEventsAdaptive(limit: 10000, filter: { datetime_geq: $since24hDt, datetime_leq: $untilDt }, orderBy: [datetime_DESC]) {
          clientAsn clientASNDescription
        }
      }
    }
  }
`;

const CF_ASN_NAME_MAXLEN = 60;

/**
 * Map `AS<number>` → ASN description (e.g. "AS16509" → "AMAZON-02"), from the
 * CF_FIREWALL_ASN_NAME_QUERY request. An empty description or invalid ASN is
 * ignored; the text goes through sanitizeText. Pure and defensive: never
 * throws.
 */
export function asnNames(raw) {
  const zones = raw?.data?.viewer?.zones;
  const events = (Array.isArray(zones) ? zones[0] : null)?.firewallEventsAdaptive ?? [];
  const names = new Map();
  for (const e of Array.isArray(events) ? events : []) {
    const asn = normalizeAsn(e?.clientAsn);
    const name = sanitizeText(e?.clientASNDescription, CF_ASN_NAME_MAXLEN);
    if (asn && name && !names.has(`AS${asn}`)) names.set(`AS${asn}`, name);
  }
  return names;
}

/** Attaches the name (when known) to each `firewallByAsn` entry. */
export function withAsnNames(entries, names) {
  return (Array.isArray(entries) ? entries : []).map((e) =>
    names.has(e.key) ? { ...e, name: names.get(e.key) } : e,
  );
}

function isoDate(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Sums a `sum` field across several daily rows. Missing → 0. */
function sumField(groups, field) {
  if (!Array.isArray(groups)) return 0;
  return groups.reduce((acc, g) => acc + (Number(g?.sum?.[field]) || 0), 0);
}

/**
 * Sums blocked threats per country across several daily rows (each day
 * carries its own `countryMap`) and returns the `limit` countries with the
 * most threats, largest first. An invalid country (not ISO-3166-1 alpha-2)
 * becomes 'XX' via normalizeCountry — but 'XX' and countries with no threats
 * at all stay out of the ranking (not of interest to the panel).
 */
function topCountriesByThreats(groups, limit = CF_STATS_TOP_COUNTRIES) {
  const byCountry = new Map();
  for (const g of Array.isArray(groups) ? groups : []) {
    for (const row of Array.isArray(g?.sum?.countryMap) ? g.sum.countryMap : []) {
      const country = normalizeCountry(row?.clientCountryName);
      const threats = Number(row?.threats) || 0;
      if (country === 'XX' || threats <= 0) continue;
      byCountry.set(country, (byCountry.get(country) ?? 0) + threats);
    }
  }
  return [...byCountry.entries()]
    .map(([country, threats]) => ({ country, threats }))
    .sort((a, b) => b.threats - a.threats)
    .slice(0, limit);
}

// Below this number of requests, a country's threat rate is statistical
// noise (1 threat in 3 requests = 33% says nothing). It no longer excludes
// the country from the Risk Score (2026-07: the repo owner asked to see more
// countries, not fewer) — it only sets `lowSample: true`, so the panel shows
// the raw sample next to the percentage instead of hiding the country
// entirely.
export const CF_STATS_RISK_MIN_REQUESTS = 100;

/**
 * Time series per day (for the Requests/Threats/Visitors timelines and the
 * weekly trend). Each `httpRequests1dGroups` already carries one day
 * (`dimensions.date`); it's sorted oldest to newest. A day without a date is
 * dropped (it can't be placed on the timeline).
 */
function dailySeries(groups) {
  return (Array.isArray(groups) ? groups : [])
    .map((g) => ({
      date: g?.dimensions?.date ?? null,
      requests: Number(g?.sum?.requests) || 0,
      threats: Number(g?.sum?.threats) || 0,
      visitors: Number(g?.uniq?.uniques) || 0,
    }))
    .filter((d) => typeof d.date === 'string' && d.date.length > 0)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
}

/**
 * Per-country "Risk Score" — the project's OWN metric that Cloudflare doesn't
 * show: the fraction of each country's requests that are threats
 * (threats/requests). Shows EVERY country with at least 1 threat — none is
 * hidden. Those below `minRequests` requests in the window are flagged
 * `lowSample: true` (the ratio is unreliable with a small sample: 1 threat in
 * 1 request gave "100%" while saying nothing) and sorted AFTER those with
 * enough sample — so a small-sample fluke doesn't jump ahead of a country
 * with real volume by luck. Within each group, sorted by descending rate.
 * The caller decides how to show `lowSample` (e.g. a quieter tone, the raw
 * count next to the percentage). Returns rate ∈ [0,1] + the raw numbers.
 */
function riskByCountry(groups, limit = CF_STATS_TOP_COUNTRIES, minRequests = CF_STATS_RISK_MIN_REQUESTS) {
  const acc = new Map(); // country -> { requests, threats }
  for (const g of Array.isArray(groups) ? groups : []) {
    for (const row of Array.isArray(g?.sum?.countryMap) ? g.sum.countryMap : []) {
      const country = normalizeCountry(row?.clientCountryName);
      if (country === 'XX') continue;
      const cur = acc.get(country) ?? { requests: 0, threats: 0 };
      cur.requests += Number(row?.requests) || 0;
      cur.threats += Number(row?.threats) || 0;
      acc.set(country, cur);
    }
  }
  return [...acc.entries()]
    .filter(([, v]) => v.threats > 0)
    .map(([country, v]) => ({
      country,
      requests: v.requests,
      threats: v.threats,
      rate: v.threats / v.requests,
      lowSample: v.requests < minRequests,
    }))
    .sort((a, b) => Number(a.lowSample) - Number(b.lowSample) || b.rate - a.rate)
    .slice(0, limit);
}

/**
 * Sums requests per HTTP status of the edge's responses (`responseStatusMap`),
 * keeping only REJECTIONS/ERRORS (>= 400) across the daily rows. It is the
 * "protection/errors in action" signal Free gives with real numbers (e.g.
 * 403 = blocked, 429 = rate limited) — firewall events with action/source
 * are Pro+ (see the note at the top). Returns the `limit` codes with the most
 * requests, largest first; the key is the code as a string.
 */
function blockedByStatus(groups, limit = CF_STATS_TOP_STATUSES) {
  const byStatus = new Map();
  for (const g of Array.isArray(groups) ? groups : []) {
    for (const row of Array.isArray(g?.sum?.responseStatusMap) ? g.sum.responseStatusMap : []) {
      const status = Number(row?.edgeResponseStatus) || 0;
      const requests = Number(row?.requests) || 0;
      if (status < 400 || requests <= 0) continue;
      byStatus.set(status, (byStatus.get(status) ?? 0) + requests);
    }
  }
  return [...byStatus.entries()]
    .map(([status, count]) => ({ key: String(status), count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

/**
 * Sorts a Map<key,count> into descending [{key,count}], top `limit`.
 * `minCount` drops entries whose count is below the threshold.
 */
function topEntries(map, limit, minCount = 0) {
  return [...map.entries()]
    .filter(([, count]) => count >= minCount)
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

/**
 * Sorts a nested country→(action→count) map into a [{country, action,
 * count}] list — each country's `action` is the most frequent one in that
 * country (the "specific threat" dominating it), `count` is that pair's
 * weight. Sorted by the country's total (sum of all actions), largest first.
 */
function topCountryAction(byCountryAction, limit) {
  return [...byCountryAction.entries()]
    .map(([country, actions]) => {
      let bestAction = null;
      let bestCount = -1;
      let total = 0;
      for (const [action, count] of actions) {
        total += count;
        if (count > bestCount) { bestAction = action; bestCount = count; }
      }
      return { country, action: bestAction, count: bestCount, total };
    })
    .sort((a, b) => b.total - a.total)
    .slice(0, limit)
    .map(({ country, action, count }) => ({ country, action, count }));
}

// `action` and `source` are Cloudflare enums, but they go through the same
// sanitizeText as everything else from outside (nothing external reaches the
// client without it) — the ceiling is generous for the largest real value.
const CF_FIREWALL_ENUM_MAXLEN = 40;

/**
 * Aggregates the raw `firewallEventsAdaptive` events (CF_FIREWALL_QUERY) by
 * **action** (what Cloudflare did: managed_challenge, block, js_challenge…),
 * by **source** (which system fired: firewallCustom, ratelimit, bic…) and by
 * **country × action** (the most common action coming from each country —
 * the answer to "which specific threat comes from each country", which
 * `topCountries` alone doesn't give).
 *
 * IMPORTANT — sampling: the dataset is SAMPLED ("Sampled logs" in the
 * dashboard). Each event carries a `sampleInterval` = how many real events
 * that row represents. We add up that weight (not 1 per row), so the totals
 * approximate the dashboard's (e.g. 143 rows × ~5 ≈ 758 real events).
 * Missing/zero → 1.
 *
 * Pure and defensive: an unexpected shape, `errors` or a missing field become
 * empty lists, never a throw. Returns the block that is pasted into
 * `stats.zone`.
 */
export function firewallBreakdown(raw, limit = CF_STATS_TOP_STATUSES) {
  const zones = raw?.data?.viewer?.zones;
  const events = (Array.isArray(zones) ? zones[0] : null)?.firewallEventsAdaptive ?? [];
  const byAction = new Map();
  const bySource = new Map();
  const byCountryAction = new Map(); // country -> Map<action, weight>
  for (const e of Array.isArray(events) ? events : []) {
    const action = sanitizeText(e?.action, CF_FIREWALL_ENUM_MAXLEN) || 'unknown';
    const source = sanitizeText(e?.source, CF_FIREWALL_ENUM_MAXLEN) || 'unknown';
    const weight = Math.max(1, Number(e?.sampleInterval) || 1);
    byAction.set(action, (byAction.get(action) ?? 0) + weight);
    bySource.set(source, (bySource.get(source) ?? 0) + weight);
    const country = normalizeCountry(e?.clientCountryName);
    if (country !== 'XX') {
      const inner = byCountryAction.get(country) ?? new Map();
      inner.set(action, (inner.get(action) ?? 0) + weight);
      byCountryAction.set(country, inner);
    }
  }
  return {
    firewallByAction: topEntries(byAction, limit),
    firewallBySource: topEntries(bySource, limit),
    firewallByCountry: topCountryAction(byCountryAction, limit),
  };
}

// How much of the raw path/user-agent is kept per row before aggregating —
// only to contain absurd entries (huge paths, forged UAs); it isn't PII, but
// it still goes through sanitizeText (removes controls/tags, truncates).
const CF_FIREWALL_PATH_MAXLEN = 120;
const CF_FIREWALL_UA_MAXLEN = 140;

// k threshold for the URL and user-agent tables: an entry seen fewer times
// than this isn't published. A rare path or UA can identify a single visitor
// (a UA with an exact version, a URL with a token in the path), and the panel
// is public — with k = 5, every row shown describes at least 5 events
// (weighted by sampleInterval) AND at least 5 sampled rows. The weighted sum
// alone was not enough: one sampled row with sampleInterval ≥ 5 published a
// value only one client ever sent (security audit 2026-12-04, not
// published; latent while the zone's sampleInterval stays 1). Only path/UA: action, source, country and ASN
// are coarse aggregates without this risk. The cut is inclusive: an entry
// with weight exactly k appears.
export const CF_FIREWALL_MIN_COUNT = 5;

/**
 * Aggregates the raw `firewallEventsAdaptive` events
 * (CF_FIREWALL_DETAIL_QUERY) by **URL** (`clientRequestPath`), **user-agent**
 * and **ASN** (`clientAsn`) — the detail the panel text (wrongly) said needed
 * Pro+; it comes from the same RAW dataset `firewallBreakdown` already uses,
 * only with different fields. Same weighted sampling (`sampleInterval`) as
 * `firewallBreakdown`. `clientIP` is neither requested nor processed here — a
 * product decision (zero-PII), not an API limitation. URL and user-agent only
 * come out with at least CF_FIREWALL_MIN_COUNT events (the k threshold, see
 * above). Pure and defensive: never throws.
 */
export function firewallDetailBreakdown(raw, limit = CF_STATS_TOP_STATUSES) {
  const zones = raw?.data?.viewer?.zones;
  const events = (Array.isArray(zones) ? zones[0] : null)?.firewallEventsAdaptive ?? [];
  const byPath = new Map();
  const byUserAgent = new Map();
  const byAsn = new Map();
  // Unweighted row counts for the k threshold (see CF_FIREWALL_MIN_COUNT).
  const rowsByPath = new Map();
  const rowsByUserAgent = new Map();
  for (const e of Array.isArray(events) ? events : []) {
    const weight = Math.max(1, Number(e?.sampleInterval) || 1);
    const path = sanitizeText(e?.clientRequestPath, CF_FIREWALL_PATH_MAXLEN);
    if (path) {
      byPath.set(path, (byPath.get(path) ?? 0) + weight);
      rowsByPath.set(path, (rowsByPath.get(path) ?? 0) + 1);
    }
    const ua = sanitizeText(e?.userAgent, CF_FIREWALL_UA_MAXLEN);
    if (ua) {
      byUserAgent.set(ua, (byUserAgent.get(ua) ?? 0) + weight);
      rowsByUserAgent.set(ua, (rowsByUserAgent.get(ua) ?? 0) + 1);
    }
    const asn = normalizeAsn(e?.clientAsn);
    if (asn) {
      const key = `AS${asn}`;
      byAsn.set(key, (byAsn.get(key) ?? 0) + weight);
    }
  }
  for (const [map, rows] of [[byPath, rowsByPath], [byUserAgent, rowsByUserAgent]]) {
    for (const [key, n] of rows) if (n < CF_FIREWALL_MIN_COUNT) map.delete(key);
  }
  return {
    firewallByPath: topEntries(byPath, limit, CF_FIREWALL_MIN_COUNT),
    firewallByUserAgent: topEntries(byUserAgent, limit, CF_FIREWALL_MIN_COUNT),
    firewallByAsn: topEntries(byAsn, limit),
  };
}

/**
 * Normalises the raw GraphQL Analytics API response into a stable summary for
 * the panel. Anything that doesn't match the expected shape becomes 0 — it
 * never throws, so the Worker can answer even if Cloudflare changes the
 * schema in the meantime (the same "degrade silently" principle as the rest
 * of the project).
 */
export function parseCfStats(raw, { now = Date.now(), windowDays = CF_STATS_WINDOW_DAYS } = {}) {
  const zones = raw?.data?.viewer?.zones;
  const accounts = raw?.data?.viewer?.accounts;
  const zoneGroups = (Array.isArray(zones) ? zones[0] : null)?.httpRequests1dGroups ?? [];
  const workerGroups = (Array.isArray(accounts) ? accounts[0] : null)?.workersInvocationsAdaptive ?? [];

  const requests = sumField(zoneGroups, 'requests');
  const cachedRequests = sumField(zoneGroups, 'cachedRequests');
  const bytes = sumField(zoneGroups, 'bytes');
  const threats = sumField(zoneGroups, 'threats');
  // Unique visitors (Cloudflare's estimate): sums the daily uniques. Like the
  // official dashboard, it's a per-day sum (a visitor on 2 days counts 2) —
  // it's what 1dGroups' `uniq.uniques` gives on Free.
  const visitors = (Array.isArray(zoneGroups) ? zoneGroups : []).reduce(
    (acc, g) => acc + (Number(g?.uniq?.uniques) || 0), 0,
  );
  const workerRequests = sumField(workerGroups, 'requests');
  const workerErrors = sumField(workerGroups, 'errors');

  return {
    windowDays,
    zone: {
      requests,
      visitors,
      cachedRequests,
      cacheRatio: requests > 0 ? cachedRequests / requests : 0,
      bytes,
      threats,
      topCountries: topCountriesByThreats(zoneGroups),
      riskByCountry: riskByCountry(zoneGroups),
      blockedByStatus: blockedByStatus(zoneGroups),
      // Per-day series for the timelines (Requests/Threats/Visitors) and the trend.
      series: dailySeries(zoneGroups),
      // Filled in separately by fetchCfStats (CF_FIREWALL_QUERY, best-effort).
      firewallByAction: [],
      firewallBySource: [],
      firewallByCountry: [],
      // Filled in separately by fetchCfStats (CF_FIREWALL_DETAIL_QUERY,
      // best-effort, a separate request — see the note at the top of the file).
      firewallByPath: [],
      firewallByUserAgent: [],
      firewallByAsn: [],
    },
    worker: {
      requests: workerRequests,
      errors: workerErrors,
      errorRatio: workerRequests > 0 ? workerErrors / workerRequests : 0,
    },
    fetchedAt: now,
  };
}

/**
 * Fetches the metrics for the last `windowDays` days: the zone's
 * requests/cache/threats (+ breakdown by country and HTTP status) and this
 * Worker's invocations/errors. Needs CF_API_TOKEN (secret, Analytics:Read
 * scope on the zone and the account) and CF_ZONE_TAG / CF_ACCOUNT_ID /
 * CF_WORKER_SCRIPT (vars, see wrangler.toml). Without any of these it throws
 * — the route returns 502 and the panel shows the fallback, just like the CT
 * watch without SCAN_TARGET configured.
 */
export async function fetchCfStats(env, { timeoutMs = 8000, now = Date.now(), windowDays = CF_STATS_WINDOW_DAYS } = {}) {
  if (!env.CF_API_TOKEN || !env.CF_ZONE_TAG || !env.CF_ACCOUNT_ID || !env.CF_WORKER_SCRIPT) {
    throw new Error('cf_stats_not_configured');
  }
  const until = now;
  const since = now - windowDays * DAY_MS;
  const variables = {
    zoneTag: env.CF_ZONE_TAG,
    accountTag: env.CF_ACCOUNT_ID,
    scriptName: env.CF_WORKER_SCRIPT,
    since: isoDate(since),
    until: isoDate(until),
    sinceDt: new Date(since).toISOString(),
    untilDt: new Date(until).toISOString(),
    // 23 h window (adaptive datasets are limited to 24 h on Free).
    since24hDt: new Date(now - 23 * 3600_000).toISOString(),
  };

  const post = (query) => fetch('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.CF_API_TOKEN}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(timeoutMs),
    // Carries the API token: a redirect is never followed with it ('manual'
    // returns the 3xx as a non-ok response, handled like any other failure).
    redirect: 'manual',
  });

  const res = await post(CF_STATS_QUERY);
  if (!res.ok) throw new Error('cf_graphql_unavailable');
  const raw = await res.json();
  if (Array.isArray(raw?.errors) && raw.errors.length > 0) throw new Error('cf_graphql_error');
  const stats = parseCfStats(raw, { now, windowDays });

  // Firewall events for the last 24 h (by action/source) — best-effort and
  // isolated from the core: if the dataset fails (missing firewall
  // permission, schema drift), the error is swallowed and the tables stay
  // empty, but the core panel (requests/cache/threats/HTTP status) is always
  // kept.
  try {
    const fwRes = await post(CF_FIREWALL_QUERY);
    if (fwRes.ok) {
      const fwRaw = await fwRes.json();
      if (Array.isArray(fwRaw?.errors) && fwRaw.errors.length > 0) {
        // "Best-effort" can't mean "invisible": an empty table in the panel
        // was indistinguishable from "there were no events". With wrangler.toml's
        // [observability], this is retained and says why.
        console.error('cf_firewall_query_errors', JSON.stringify(fwRaw.errors).slice(0, 300));
      } else {
        Object.assign(stats.zone, firewallBreakdown(fwRaw));
      }
    } else {
      console.error('cf_firewall_query_http', fwRes.status);
    }
  } catch (err) {
    console.error('cf_firewall_query_failed', err?.message ?? String(err));
  }

  // Detail per URL/user-agent/ASN for the last 24 h — a request SEPARATE from
  // the one above (same principle: a schema drift here must never wipe the
  // action/source/country tables that already work). Also best-effort.
  try {
    const fwDetailRes = await post(CF_FIREWALL_DETAIL_QUERY);
    if (fwDetailRes.ok) {
      const fwDetailRaw = await fwDetailRes.json();
      if (Array.isArray(fwDetailRaw?.errors) && fwDetailRaw.errors.length > 0) {
        console.error('cf_firewall_detail_query_errors', JSON.stringify(fwDetailRaw.errors).slice(0, 300));
      } else {
        Object.assign(stats.zone, firewallDetailBreakdown(fwDetailRaw));
      }
    } else {
      console.error('cf_firewall_detail_query_http', fwDetailRes.status);
    }
  } catch (err) {
    console.error('cf_firewall_detail_query_failed', err?.message ?? String(err));
  }

  // ASN names — best-effort and isolated (see CF_FIREWALL_ASN_NAME_QUERY).
  if (Array.isArray(stats.zone.firewallByAsn) && stats.zone.firewallByAsn.length > 0) {
    try {
      const nameRes = await post(CF_FIREWALL_ASN_NAME_QUERY);
      if (nameRes.ok) {
        const nameRaw = await nameRes.json();
        if (Array.isArray(nameRaw?.errors) && nameRaw.errors.length > 0) {
          console.error('cf_firewall_asn_name_query_errors', JSON.stringify(nameRaw.errors).slice(0, 300));
        } else {
          stats.zone.firewallByAsn = withAsnNames(stats.zone.firewallByAsn, asnNames(nameRaw));
        }
      } else {
        console.error('cf_firewall_asn_name_query_http', nameRes.status);
      }
    } catch (err) {
      console.error('cf_firewall_asn_name_query_failed', err?.message ?? String(err));
    }
  }

  return stats;
}
