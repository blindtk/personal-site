// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// The "attacks in the last hour" globe — GLOBAL Cloudflare Radar data (not
// attacks on this site). Endpoint: GET /radar/attacks/layer7/top/attacks,
// which returns origin-country → target-country pairs of layer 7 attacks
// mitigated by Cloudflare, as a percentage of the total (by billing
// country).
//
// Window: Radar's `dateRange` only accepts `<n>d`/`<n>w` (the minimum is 1d),
// so the "last hour" is requested with dateStart/dateEnd — Radar rounds both
// down to the quarter hour, so the request is already aligned to 15 min
// (otherwise a "misaligned" hour could be refused).
//
// Layer 3 (`/radar/attacks/layer3/top/attacks`) was evaluated and left out:
// it only returns the ORIGIN country (no target), so it can't draw arcs — it
// would be a separate ranking, not worth another request and more KV writes.
//
// As in ct.js/cf-analytics.js: normalisation (pure, testable) is separate
// from the fetch (network). Nothing from the response reaches the client
// without going through `normalizeRadarAttacks`: assigned ISO-3166-1 alpha-2
// codes, a finite percentage in [0, 100], duplicate pairs dropped, a ceiling
// on pairs.

export const RADAR_ATTACKS_WINDOW = '1h';
export const RADAR_ATTACKS_MAX_PAIRS = 30;
const WINDOW_MS = 3600_000;
const QUARTER_MS = 15 * 60_000;

// Officially assigned ISO 3166-1 alpha-2 codes (249) + XK (Kosovo, a
// user-assigned code Cloudflare uses). A pair with "XX", "T1", "EU" or "ZZ"
// is not a country and has no centroid — it's dropped.
const ISO_ALPHA2 = new Set(`
AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL
BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV
CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD
GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM
IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK
LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW
MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR
PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS
ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY
UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW XK
`.trim().split(/\s+/));

/** Assigned alpha-2 code, upper case, or null. */
export function normalizeAlpha2(input) {
  if (typeof input !== 'string') return null;
  const code = input.trim().toUpperCase();
  return ISO_ALPHA2.has(code) ? code : null;
}

/**
 * Radar percentage (comes as a string, e.g. "4.323214") → a finite number in
 * [0, 100], rounded to 4 decimal places, or null. `Number('')` is 0 and so is
 * `Number(' ')` — so a string has to be a written-out decimal.
 */
export function normalizePct(input) {
  let value = input;
  if (typeof value === 'string') {
    if (!/^\d+(\.\d+)?([eE][-+]?\d+)?$/.test(value.trim())) return null;
    value = Number(value);
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value < 0 || value > 100) return null;
  return Math.round(value * 1e4) / 1e4;
}

/** Window requested from Radar: the last full hour, aligned to 15 min. */
export function radarWindow(now) {
  const end = Math.floor(now / QUARTER_MS) * QUARTER_MS;
  return { start: end - WINDOW_MS, end };
}

/** URL of the Radar request for `radarWindow(now)`'s window. */
export function radarAttacksUrl(now, limit = RADAR_ATTACKS_MAX_PAIRS) {
  const { start, end } = radarWindow(now);
  const params = new URLSearchParams({
    dateStart: new Date(start).toISOString(),
    dateEnd: new Date(end).toISOString(),
    limit: String(limit),
    format: 'JSON',
  });
  return `https://api.cloudflare.com/client/v4/radar/attacks/layer7/top/attacks?${params}`;
}

const isoOr = (value, fallbackMs) => {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN;
  return new Date(Number.isFinite(ms) ? ms : fallbackMs).toISOString();
};

/**
 * Raw Radar response → what gets stored in KV and served by the endpoint:
 *   { ok: true, window, start, end, fetched, pairs: [[origin, target, pct], …] }
 * or { ok: false, error } when the response is unusable (success:false, no
 * valid pairs). `start`/`end` are the response's (meta.dateRange, already
 * adjusted by Radar); without them, the requested window's.
 */
export function normalizeRadarAttacks(raw, { now = Date.now(), max = RADAR_ATTACKS_MAX_PAIRS } = {}) {
  if (raw?.success !== true) return { ok: false, error: 'upstream_unsuccessful' };
  const rows = raw?.result?.top_0;
  if (!Array.isArray(rows)) return { ok: false, error: 'bad_shape' };
  const seen = new Set();
  const pairs = [];
  for (const row of rows) {
    const origin = normalizeAlpha2(row?.originCountryAlpha2);
    const target = normalizeAlpha2(row?.targetCountryAlpha2);
    const pct = normalizePct(row?.value);
    if (!origin || !target || pct === null) continue;
    const key = `${origin}>${target}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push([origin, target, pct]);
  }
  if (pairs.length === 0) return { ok: false, error: 'empty' };
  pairs.sort((a, b) => b[2] - a[2]);
  const requested = radarWindow(now);
  const range = Array.isArray(raw.result.meta?.dateRange) ? raw.result.meta.dateRange[0] : null;
  return {
    ok: true,
    window: RADAR_ATTACKS_WINDOW,
    start: isoOr(range?.startTime, requested.start),
    end: isoOr(range?.endTime, requested.end),
    fetched: new Date(now).toISOString(),
    pairs: pairs.slice(0, Math.max(0, max)),
  };
}

/**
 * Asks Radar for the last hour and normalises it. Never throws because of
 * the API response: returns `{ ok: false, error }` — `forbidden` when the
 * token lacks Account → Radar → Read (401/403), `http_<status>` otherwise.
 * Only a network error/timeout throws. The cron decides what to store (see
 * index.js).
 */
export async function fetchRadarAttacks(env, { now = Date.now(), timeoutMs = 8000 } = {}) {
  if (!env.CF_API_TOKEN) return { ok: false, error: 'not_configured' };
  const res = await fetch(radarAttacksUrl(now), {
    headers: { authorization: `Bearer ${env.CF_API_TOKEN}`, accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
    // The request carries the account's API token: never follow a redirect
    // with it. 'manual' hands a 3xx back as a non-ok response (http_30x).
    redirect: 'manual',
  });
  if (res.status === 401 || res.status === 403) return { ok: false, error: 'forbidden' };
  if (!res.ok) return { ok: false, error: `http_${res.status}` };
  let raw;
  try {
    raw = await res.json();
  } catch {
    return { ok: false, error: 'bad_json' };
  }
  return normalizeRadarAttacks(raw, { now });
}
