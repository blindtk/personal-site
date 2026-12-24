// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Pure logic (no DOM, no network) for the "This Site" section — number/byte
// formatting, relative time, local GROUP BY and bar scaling. It lives here
// (and not inside the components) so it can be tested in Node with known
// vectors, like the rest of the site's tools (see CLAUDE.md). The
// components/pages import these functions and only do the DOM wiring.

/** Formats an integer with thousands separators in the given locale. */
export function formatNumber(n, locale = 'en-GB') {
  const v = Number(n);
  return Number.isFinite(v) ? v.toLocaleString(locale) : '—';
}

/**
 * Like formatNumber, but from `from` upwards in compact notation with three
 * significant digits ("6.91m"), for places a long number does not fit: a
 * stat card on a phone, a label above a chart bar.
 */
export function formatCompact(n, locale = 'en-GB', from = 1_000_000) {
  const v = Number(n);
  if (!Number.isFinite(v) || Math.abs(v) < from) return formatNumber(n, locale);
  return v.toLocaleString(locale, { notation: 'compact', maximumSignificantDigits: 3 });
}

/** Bytes → readable string (B/KB/MB/GB/TB), base 1024, 1 decimal place. */
export function formatBytes(bytes, locale = 'en-GB') {
  const v = Number(bytes);
  if (!Number.isFinite(v) || v <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(v) / Math.log(1024)));
  const scaled = v / 1024 ** i;
  const shown = i === 0 ? scaled : Number(scaled.toFixed(1));
  return `${shown.toLocaleString(locale)} ${units[i]}`;
}

/**
 * Fraction [0,1] → percentage in the locale's own notation, with `digits`
 * places (0.1234 → "12.3%" in en-GB, "12,3%" in pt-PT). A value above zero
 * that would round to zero becomes "<0.1%": "0.0%" next to "7 threats" reads
 * as a contradiction.
 */
export function formatPercent(fraction, locale = 'en-GB', digits = 1) {
  const v = Number(fraction);
  if (!Number.isFinite(v)) return '—';
  const show = (n) => new Intl.NumberFormat(locale, {
    style: 'percent', minimumFractionDigits: n === 0 ? 0 : digits, maximumFractionDigits: digits,
  }).format(n);
  const smallest = 10 ** -(digits + 2);
  return v > 0 && v < smallest / 2 ? `<${show(smallest)}` : show(v);
}

/**
 * p75 of a Web Vital as the Worker sends it → text. The Worker keeps a
 * histogram, so `p75` is the upper edge of a bucket: "≤ 1.5 s", never an
 * exact time. `overflow` means above the last edge ("> 8 s"). CLS has no unit.
 */
export function formatVital(key, metric, locale = 'en-GB') {
  const v = Number(metric?.p75);
  if (metric?.p75 == null || !Number.isFinite(v)) return '—';
  const num = (n) => n.toLocaleString(locale, { maximumFractionDigits: 2 });
  const text = key === 'cls' ? num(v) : v >= 1000 ? `${num(v / 1000)} s` : `${num(v)} ms`;
  return `${metric.overflow ? '>' : '≤'} ${text}`;
}

// The Worker refreshes the Cloudflare numbers every 6 h and the page may add
// its own caches (30 min at the edge, 30 min in the browser). Past this age a
// refresh was missed, and the panel says so instead of passing them as current.
export const DATA_STALE_MS = 8 * 3600_000;

/** Is a reading taken at `fetchedAt` older than it should ever be? Unknown time → false. */
export function isStale(fetchedAt, now = Date.now(), maxAgeMs = DATA_STALE_MS) {
  const t = Number(fetchedAt);
  return Number.isFinite(t) && t > 0 && now - t > maxAgeMs;
}

/**
 * "há 2 horas" / "2 hours ago" from an instant and the page's strings
 * ({ ago, units, unitsOne }).
 */
export function agoText(fromMs, S, locale = 'en-GB', now = Date.now()) {
  const { value, unit } = relativeTime(fromMs, now);
  const label = plural(value, { one: S.unitsOne?.[unit], other: S.units?.[unit] }, locale) || unit;
  return `${S.ago ? `${S.ago} ` : ''}${value} ${label}`;
}

/**
 * Compact, deterministic relative time between two instants (ms epoch),
 * translated through the given units. Always in the past ("há X" / "X ago").
 * Returns { value, unit } for the caller to compose the string in its language.
 */
export function relativeTime(fromMs, nowMs = Date.now()) {
  const secs = Math.max(0, Math.round((nowMs - Number(fromMs)) / 1000));
  const table = [
    ['year', 31536000],
    ['month', 2592000],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
    ['second', 1],
  ];
  for (const [unit, size] of table) {
    if (secs >= size || unit === 'second') {
      return { value: Math.floor(secs / size), unit };
    }
  }
  return { value: 0, unit: 'second' };
}

/**
 * Local GROUP BY: aggregates a list of objects by `keyFn`, summing `valueFn`
 * (by default counts 1 per item). Returns the top `limit` in descending
 * order as [{ key, value }]. It's the piece that satisfies "every GROUP BY
 * done locally" — the API returns rows, the aggregation happens here.
 */
export function groupBy(rows, keyFn, valueFn = () => 1, limit = Infinity) {
  const acc = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const key = keyFn(row);
    if (key === null || key === undefined || key === '') continue;
    acc.set(key, (acc.get(key) ?? 0) + (Number(valueFn(row)) || 0));
  }
  return [...acc.entries()]
    .map(([key, value]) => ({ key, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, limit);
}

/**
 * Attaches to each row the bar width (0–100) relative to the list's maximum
 * value, to draw horizontal bars without depending on a charting library
 * (the CSP forbids external scripts). Maximum 0 → all at 0.
 */
export function withBars(rows, valueKey = 'value') {
  const max = rows.reduce((m, r) => Math.max(m, Number(r?.[valueKey]) || 0), 0);
  return rows.map((r) => ({
    ...r,
    pct: max > 0 ? Math.round(((Number(r?.[valueKey]) || 0) / max) * 100) : 0,
  }));
}

/**
 * SVG paths (line + area) of a sparkline for a series of values, in a fixed
 * viewBox (100×30 by default). Pure and deterministic — the drawing is just
 * SVG, no charting library (the CSP forbids external scripts). The caller
 * uses the line with vector-effect: non-scaling-stroke so the stroke doesn't
 * distort when the viewBox stretches in width. Empty series → empty paths.
 */
export function sparkPath(values, { width = 100, height = 30, pad = 2 } = {}) {
  const arr = (Array.isArray(values) ? values : []).map((v) => Number(v) || 0);
  if (arr.length === 0) return { line: '', area: '', max: 0 };
  // `max` is shown as the peak, so it stays the real one; only the scale is
  // kept off zero, for a window with nothing in it.
  const max = Math.max(...arr);
  const scale = Math.max(max, 1);
  const n = arr.length;
  const innerW = width - pad * 2;
  const innerH = height - pad * 2;
  const x = (i) => pad + (i / (n - 1)) * innerW;
  const y = (v) => pad + innerH - (v / scale) * innerH;
  // One value is a level line: a path with a single point draws nothing.
  const pts = n === 1
    ? [[pad, y(arr[0])], [width - pad, y(arr[0])]]
    : arr.map((v, i) => [x(i), y(v)]);
  const line = pts.map(([px, py], i) => `${i === 0 ? 'M' : 'L'}${px.toFixed(2)} ${py.toFixed(2)}`).join(' ');
  const base = height - pad;
  const area = `${line} L${(width - pad).toFixed(2)} ${base.toFixed(2)} L${pad.toFixed(2)} ${base.toFixed(2)} Z`;
  return { line, area, max };
}

/**
 * Threat rate: fraction of requests classified as a threat. Defensive
 * against zero/negatives/NaN — always returns a number in [0,1].
 */
export function threatRate(threats, requests) {
  const t = Number(threats);
  const r = Number(requests);
  if (!Number.isFinite(t) || !Number.isFinite(r) || r <= 0) return 0;
  return Math.min(1, Math.max(0, t / r));
}

/**
 * Singular/plural form by the language's rules (Intl.PluralRules), not by
 * `n === 1` by hand. The panels show real, low counts — with 1 country or 1
 * hit, the text read "1 países de origem" / "1 toques".
 * `forms` is { one, other }; with no match it returns `other`.
 */
export function plural(n, forms, locale = 'en-GB') {
  const rule = new Intl.PluralRules(locale).select(Number(n) || 0);
  return forms[rule] ?? forms.other ?? '';
}

/**
 * Class of a Cloudflare firewall action, so the panel doesn't paint
 * everything amber as if it were a threat. Three classes:
 *   'blocked'   — the request didn't get through (block, drop);
 *   'challenged'— it was challenged/delayed (managed_challenge, js_challenge,
 *                 and AI Labyrinth's link_maze);
 *   'allowed'   — it got through (skip/allow, and challenges the client
 *                 SOLVED: *_bypassed, *_solved — these are legitimate
 *                 visitors, not blocked attacks).
 * Order matters: 'managed_challenge_bypassed' contains 'challenge', so the
 * resolution suffixes are tested first. Pure and testable.
 */
export function firewallActionClass(action) {
  const a = String(action ?? '').toLowerCase();
  if (/(bypassed|solved|allow|^skip$|^log$)/.test(a)) return 'allowed';
  if (/(block|drop)/.test(a)) return 'blocked';
  if (/(challenge|maze)/.test(a)) return 'challenged';
  return 'allowed';
}

/** Bar tone matching the class (undefined = neutral). */
export function firewallActionTone(action) {
  const cls = firewallActionClass(action);
  if (cls === 'blocked') return 'down';
  if (cls === 'challenged') return 'warn';
  return undefined;
}

/** Sums the {key,count} rows whose class (firewallActionClass) is in `classes`. */
export function sumByActionClass(rows, classes) {
  return (Array.isArray(rows) ? rows : []).reduce((sum, r) => {
    const n = Number(r?.count) || 0;
    return classes.includes(firewallActionClass(r?.key)) ? sum + n : sum;
  }, 0);
}

/**
 * Splits the firewall's raw daily series (`firewall7d.daily`, from the
 * Worker — `[{date, byAction}]`) into blocked/challenged/allowed per day,
 * with the same classification as `firewallActionClass`. Without this, two
 * days of opposite nature (one of a real attack, another of human traffic
 * solving challenges) were indistinguishable when only the week's total was
 * visible — see the "Mitigation per day" dashboard.
 */
export function classifyDaily(daily) {
  return (Array.isArray(daily) ? daily : []).map(({ date, byAction }) => {
    let blocked = 0;
    let challenged = 0;
    let allowed = 0;
    for (const [action, count] of Object.entries(byAction ?? {})) {
      const n = Number(count) || 0;
      const cls = firewallActionClass(action);
      if (cls === 'blocked') blocked += n;
      else if (cls === 'challenged') challenged += n;
      else allowed += n;
    }
    return { date, blocked, challenged, allowed, total: blocked + challenged + allowed };
  });
}

/**
 * Picks, among the certificates returned by /api/ct, the one most likely to
 * be ACTIVE now: valid at the instant `now` (notBefore ≤ now ≤ notAfter),
 * covering the exact domain (not only a wildcard/subdomain) and from an
 * expected issuer. CT doesn't say which certificate Cloudflare is actually
 * serving (several valid ones can coexist, e.g. primary + backup) — the tie
 * is broken by the most recent `notBefore` (the most likely to be the
 * "current" one) and, if still tied, by the furthest `notAfter`. `null` if
 * none matches — in that case, there's no valid certificate for the domain
 * itself from an expected issuer in this window: a signal in itself, not
 * just missing data.
 */
export function currentCertificate(certs, { domain = '', now = Date.now() } = {}) {
  const candidates = (Array.isArray(certs) ? certs : []).filter(
    (c) => c && c.notBefore <= now && c.notAfter >= now
      && Array.isArray(c.names) && c.names.includes(domain) && c.expected,
  );
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.notBefore - a.notBefore || b.notAfter - a.notAfter);
  return candidates[0];
}

/** Whole days until `ms` (rounded up; never negative). */
export function daysUntil(ms, now = Date.now()) {
  return Math.max(0, Math.ceil((Number(ms) - now) / 86400_000));
}

/** Percentage [0,100] of the [notBefore, notAfter] interval already elapsed. */
export function certProgressPct(notBefore, notAfter, now = Date.now()) {
  const span = Number(notAfter) - Number(notBefore);
  if (!(span > 0)) return 0;
  return Math.min(100, Math.max(0, Math.round(((now - notBefore) / span) * 100)));
}
