// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

/**
 * Summary of the external honeypot (repo honeypot-vps-infra, ADR 0019/0022)
 * for the "What the sensor saw" panel on the Threat Intel project page.
 *
 * Source: `history.json`, which the sensor publishes on every feed run at
 * intel.danielmala.co — one row of AGGREGATES per UTC day, with no
 * indicator at all (the sensor itself guarantees it: it is the archive that
 * outlives the retention window). `feed.json` is never read: it holds the
 * addresses and is ~18 MB.
 *
 * Only the cron fetches (index.js, refreshIntel); the /api/intel route only
 * reads KV. What leaves here are numbers, validated ATT&CK ids and slug
 * campaign names — by construction, no address passes through this module.
 */
import { readCapped } from './radar-feed.js';

// Fixed URLs, in order. Both serve the same file: the sensor publishes to a
// Worker of its own (2026-12-25; it was a Pages project). Its *.workers.dev
// address comes first: it is outside the zone, so
// the zone's WAF never sees the Worker's subrequest. With the custom domain
// first, the WAF blocked every cron's fetch of /history.json (seen in the
// firewall events, 2026-12-04) and each tick paid a wasted request before
// the fallback — and the blocked hits showed up in the public firewall
// panel. The custom domain stays as the fallback.
export const INTEL_SOURCES = [
  'https://honeypot-feed.daniel-malaco.workers.dev/history.json',
  'https://intel.danielmala.co/history.json',
];

// history.json grows one row (~0.7 KB) per day and never shrinks: 1 MiB is
// enough for about four years. Beyond that the JSON arrives cut off and
// fails closed.
export const INTEL_MAX_BYTES = 1024 * 1024;
export const INTEL_WINDOW_DAYS = 7;
export const INTEL_MAX_TECHNIQUES = 8;
export const INTEL_MAX_CAMPAIGNS = 12;
// The archive's last day must be recent: the sensor writes the current day
// on every run, so more than 2 days behind means a stopped sensor.
export const INTEL_MAX_AGE_MS = 2 * 86_400_000;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TECHNIQUE_ID = /^T\d{4}(\.\d{3})?$/;
const CAMPAIGN = /^[a-z0-9][a-z0-9-]{0,31}$/;

const isCount = (n) => typeof n === 'number' && Number.isInteger(n) && n >= 0;
const count = (n) => (isCount(n) ? n : null);

function dayMs(day) {
  if (typeof day !== 'string' || !DAY.test(day)) return NaN;
  const ms = Date.parse(`${day}T00:00:00Z`);
  // Date.parse accepts "2026-02-31" and returns March: only valid if it round-trips.
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day ? ms : NaN;
}

/**
 * Reduces `history.json` to the summary served by /api/intel. Pure.
 *
 * `{ ok: true, day, … }` or `{ ok: false, error }` — never a partial summary
 * with made-up zeros: without the last day's address count, or with the last
 * day stale or in the future, there is no summary.
 *
 * The fields are snapshots of the sensor's publication window (what was
 * published that day), except `sessions7d`, which adds up the sessions
 * started on each of the last 7 days the archive has.
 */
export function summarizeHistory(doc, now = Date.now()) {
  const rows = (Array.isArray(doc?.days) ? doc.days : [])
    .map((row) => ({ row, ms: dayMs(row?.day) }))
    .filter(({ ms }) => Number.isFinite(ms))
    .sort((a, b) => a.ms - b.ms);
  if (rows.length === 0) return { ok: false, error: 'no_days' };

  const { row: last, ms: lastMs } = rows[rows.length - 1];
  // The current day starts at 00:00 UTC, so "in the future" means more than a
  // day ahead of the Worker's clock.
  if (lastMs > now) return { ok: false, error: 'future_day' };
  if (now - lastMs > INTEL_MAX_AGE_MS + 86_400_000) return { ok: false, error: 'stale' };
  if (!isCount(last.addresses)) return { ok: false, error: 'bad_addresses' };

  const techniques = Object.entries(last.techniques && typeof last.techniques === 'object' ? last.techniques : {})
    .filter(([id, n]) => TECHNIQUE_ID.test(id) && isCount(n) && n > 0)
    .map(([id, n]) => ({ id, count: n }))
    .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id))
    .slice(0, INTEL_MAX_TECHNIQUES);

  const campaigns = [...new Set(Array.isArray(last.campaigns) ? last.campaigns : [])]
    .filter((name) => typeof name === 'string' && CAMPAIGN.test(name))
    .sort()
    .slice(0, INTEL_MAX_CAMPAIGNS);

  const window = rows.filter(({ ms }) => lastMs - ms < INTEL_WINDOW_DAYS * 86_400_000);
  const withSessions = window.filter(({ row }) => isCount(row.sessions_started));
  const first = window[0];

  return {
    ok: true,
    day: last.day,
    addresses: last.addresses,
    addressesNotScanners:
      isCount(last.addresses_not_scanners) && last.addresses_not_scanners <= last.addresses
        ? last.addresses_not_scanners
        : null,
    artifacts: count(last.artifacts),
    credentialPairs: count(last.credential_pairs),
    usernames: count(last.usernames),
    sessions7d: withSessions.length > 0 ? withSessions.reduce((sum, { row }) => sum + row.sessions_started, 0) : null,
    sessionDays: withSessions.length,
    // Change in published addresses against the oldest day in the window.
    addressesDelta: first.ms < lastMs && isCount(first.row.addresses) ? last.addresses - first.row.addresses : null,
    deltaDays: Math.round((lastMs - first.ms) / 86_400_000),
    techniques,
    campaigns,
  };
}

/**
 * Fetches `history.json` from the fixed sources, in order, and returns the
 * first valid summary (with `fetched`). Redirects are refused (as in Radar):
 * a file that moved shows up as a failure instead of being followed outside
 * the list. `{ ok: false, error }` if no source yields a summary.
 */
export async function fetchIntelSummary({ now = Date.now(), timeoutMs = 8000, sources = INTEL_SOURCES } = {}) {
  const errors = [];
  for (const url of sources) {
    try {
      const res = await fetch(url, {
        headers: { accept: 'application/json', 'user-agent': 'danielmala.co-intel/1.0 (+https://danielmala.co/)' },
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status !== 200) {
        errors.push(`http_${res.status}`);
        continue;
      }
      const summary = summarizeHistory(JSON.parse(await readCapped(res, INTEL_MAX_BYTES)), now);
      if (summary.ok) return { ...summary, fetched: new Date(now).toISOString() };
      errors.push(summary.error);
    } catch (err) {
      errors.push(err?.name === 'SyntaxError' ? 'bad_json' : 'fetch_failed');
    }
  }
  return { ok: false, error: errors.join(',') };
}
