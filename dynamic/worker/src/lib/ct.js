// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// CT watch — monitoring the public Certificate Transparency logs for the
// site's own domain (via crt.sh). Any certificate issued for the domain —
// including one an attacker managed to issue after a DNS/registrar takeover
// — is recorded in the CT logs; here each issuance is compared with the
// allowlist of expected issuers. No visitor input: the domain comes from
// SCAN_TARGET, and the query is always the same. The PARSE functions (pure,
// testable) are separate from the FETCH ones (network).

import { sanitizeText } from './sanitize.js';
import { readCapped } from './radar-feed.js';

// Expected issuers by default: Let's Encrypt + Google Trust Services is the
// pair Cloudflare uses (primary + backup) for the site's certificates.
// Override with the CT_EXPECTED_ISSUERS env var (comma-separated list).
export const DEFAULT_EXPECTED_ISSUERS = ["Let's Encrypt", 'Google Trust Services'];

export const CT_WINDOW_DAYS = 90;
export const MAX_CERTS = 40;
export const MAX_NAMES_PER_CERT = 8;
// Upper bound on one crt.sh response. The %.domain query for a personal
// domain is tens of KB; a body past this is cut, fails to parse and counts
// as a failed query (the result is then flagged `partial`).
export const CT_MAX_BYTES = 4 * 1024 * 1024;
// A result with a failed query is kept for this long instead of the usual
// 6 h, so the next cron tick retries soon.
export const CT_PARTIAL_TTL_SEC = 1800;

const DAY_MS = 86400_000;

/** Allowlist from env (CSV) or the default one. */
export function parseExpectedIssuers(csv) {
  const list = typeof csv === 'string'
    ? csv.split(',').map((s) => sanitizeText(s, 60)).filter(Boolean)
    : [];
  return list.length > 0 ? list : DEFAULT_EXPECTED_ISSUERS;
}

/**
 * Short label for a crt.sh issuer DN
 * ("C=US, O=Let's Encrypt, CN=R11" → "Let's Encrypt R11").
 * Without a recognisable O=/CN=, returns the whole DN, sanitised.
 */
export function issuerLabel(dn) {
  if (typeof dn !== 'string') return '';
  const part = (key) => {
    // value up to the next comma; crt.sh DNs don't carry escaped commas
    // The taint the rule flags comes from the `key` parameter, which is never
    // outside input: `part` is local to this function and only called with
    // the literals 'O' and 'CN' (just below). crt.sh's text comes in as `dn` —
    // the match's *subject*, not the pattern — and the generated pattern is
    // linear (no nested quantifiers), so no ReDoS.
    // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp
    const m = dn.match(new RegExp(`(?:^|, ?)${key}=([^,]+)`));
    return m ? m[1].trim().replace(/^"|"$/g, '') : '';
  };
  const org = part('O');
  const cn = part('CN');
  const label = org && cn && cn !== org ? `${org} ${cn}` : org || cn || dn;
  return sanitizeText(label, 60);
}

/** True if the issuer label matches an expected one (substring, case-insensitive). */
export function isExpectedIssuer(label, expected) {
  const l = String(label).toLowerCase();
  return expected.some((e) => l.includes(String(e).toLowerCase()));
}

// crt.sh dates come without a timezone ("2026-07-02T09:00:00"); in ES that
// parses as LOCAL time, which would make the result depend on the runner's
// timezone (the Worker is UTC, tests not necessarily). UTC is fixed here.
function parseCtDate(s) {
  if (typeof s !== 'string' || s === '') return null;
  const iso = /[zZ]$|[+-]\d\d:\d\d$/.test(s) ? s : `${s}Z`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/** True if the name (SAN) belongs to the domain: apex, subdomain or wildcard. */
function nameBelongsTo(name, domain) {
  const n = name.toLowerCase();
  return n === domain || n.endsWith(`.${domain}`) || n === `*.${domain}`;
}

/**
 * Normalises one entry of crt.sh's JSON. Returns null if it doesn't concern
 * the domain or if essentials are missing. Every field that goes on to the
 * client passes through sanitizeText — the project rule for outside data.
 */
export function normalizeCtEntry(raw, { domain, expectedIssuers }) {
  if (!raw || typeof raw !== 'object') return null;
  const loggedAt = parseCtDate(raw.entry_timestamp) ?? parseCtDate(raw.not_before);
  const notBefore = parseCtDate(raw.not_before);
  const notAfter = parseCtDate(raw.not_after);
  if (loggedAt === null || notBefore === null) return null;

  const names = [];
  for (const line of String(raw.name_value ?? '').split('\n')) {
    // Membership is decided on the whole name (a DNS name is at most 253
    // chars); only the copy kept for display is cut to 80. Cutting first made
    // every name longer than 80 lose its ".<domain>" suffix, and a
    // certificate with only such names vanished from the watch — and from
    // the "unexpected" count (security audit 2026-12-04, not published).
    const full = sanitizeText(line, 253).toLowerCase();
    if (!full || !nameBelongsTo(full, domain)) continue;
    const name = sanitizeText(full, 80);
    if (!names.includes(name)) names.push(name);
    if (names.length >= MAX_NAMES_PER_CERT) break;
  }
  if (names.length === 0) return null;
  names.sort();

  const issuer = issuerLabel(raw.issuer_name);
  return {
    serial: sanitizeText(String(raw.serial_number ?? ''), 40),
    loggedAt,
    notBefore,
    notAfter,
    issuer,
    names,
    expected: isExpectedIssuer(issuer, expectedIssuers),
  };
}

/**
 * The full parse pipeline: normalise, filter to the window, deduplicate
 * (crt.sh lists the precertificate and the leaf certificate as separate
 * entries with the same serial) and sort newest first. Accepts the
 * concatenation of both queries' responses (apex and %.domain), which
 * overlap — deduplication handles that too.
 */
export function parseCtEntries(entries, { limit = MAX_CERTS, ...opts } = {}) {
  // the serial is only for deduplication — it doesn't need to reach the client
  return collectCtEntries(entries, opts).slice(0, limit).map(({ serial, ...cert }) => cert);
}

/**
 * Every issuance in the window, deduplicated and sorted (newest first),
 * WITHOUT the MAX_CERTS cut and still with the serial. The unexpected-issuer
 * count comes from here: computed only over the MAX_CERTS most recent ones,
 * an unexpected certificate pushed out by later expected issuances vanished
 * from the alert.
 */
export function collectCtEntries(entries, {
  domain,
  expectedIssuers = DEFAULT_EXPECTED_ISSUERS,
  now = Date.now(),
  windowDays = CT_WINDOW_DAYS,
} = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const cutoff = now - windowDays * DAY_MS;
  // The window covers issuances logged in the last `windowDays` days AND any
  // certificate still valid now, however long ago it was logged: a rogue
  // one-year certificate logged 100 days ago can still be used today, and
  // used to drop out of the watch (security audit 2026-12-04, not published).
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const cert = normalizeCtEntry(raw, { domain, expectedIssuers });
    if (!cert || cert.loggedAt > now + DAY_MS) continue;
    const stillValid = cert.notAfter !== null && cert.notAfter >= now;
    if (cert.loggedAt < cutoff && !stillValid) continue;
    // dedupe: issuer+serial when there is a serial (a serial is only unique
    // per issuer, so two CAs' certificates sharing one must both count);
    // otherwise issuer+notBefore+names
    const key = cert.serial
      ? `${cert.issuer}|${cert.serial}`
      : `${cert.issuer}|${cert.notBefore}|${cert.names.join(',')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cert);
  }
  out.sort((a, b) => b.loggedAt - a.loggedAt);
  return out;
}

/** Summary for the panel's stats. */
export function ctStats(certs) {
  const issuers = new Set();
  const names = new Set();
  let unexpected = 0;
  for (const c of certs) {
    issuers.add(c.issuer);
    for (const n of c.names) names.add(n);
    if (!c.expected) unexpected += 1;
  }
  return { total: certs.length, issuerCount: issuers.size, nameCount: names.size, unexpected };
}

const CRTSH_URL = 'https://crt.sh/';

/**
 * Fetches and aggregates the domain's CT issuances. Two queries (apex and
 * %.domain) because a certificate issued only for a subdomain would never
 * show up in the apex query — exactly the case worth catching. Degrades to
 * partial results (flagged `partial: true`) if one query fails; throws if both fail (the route returns
 * 502 and the panel shows the fallback — or the last good snapshot is served
 * through the stale-while-revalidate cache).
 */
export async function fetchCtWatch(env, { timeoutMs = 8000, now = Date.now() } = {}) {
  const domain = new URL(env.SCAN_TARGET || 'https://danielmala.co/').hostname.toLowerCase();
  const expectedIssuers = parseExpectedIssuers(env.CT_EXPECTED_ISSUERS);
  const headers = { 'user-agent': 'personal-site-worker (ct-watch)', accept: 'application/json' };

  const queries = [domain, `%.${domain}`];
  const results = await Promise.all(
    queries.map((q) =>
      fetch(`${CRTSH_URL}?q=${encodeURIComponent(q)}&output=json`, {
        headers,
        signal: AbortSignal.timeout(timeoutMs),
        // A 3xx is a failed query, never followed to another host.
        redirect: 'manual',
        cf: { cacheTtl: 3600 },
      })
        .then(async (r) => (r.ok ? JSON.parse(await readCapped(r, CT_MAX_BYTES)) : null))
        .then((body) => (Array.isArray(body) ? body : null))
        .catch(() => null),
    ),
  );
  if (results.every((r) => r === null)) throw new Error('crtsh_unavailable');
  // One query failed: what is shown may be missing certificates (a failed
  // %.domain query hides every subdomain-only one). Say so instead of
  // presenting a partial list as complete.
  const partial = results.some((r) => r === null);

  const merged = results.flatMap((r) => (Array.isArray(r) ? r : []));
  const opts = { domain, expectedIssuers, now };
  const certs = parseCtEntries(merged, opts);
  // `unexpected` counts the whole window; the other numbers, the list shown.
  const unexpected = collectCtEntries(merged, opts).filter((c) => !c.expected).length;
  return {
    domain,
    windowDays: CT_WINDOW_DAYS,
    expectedIssuers,
    certs,
    summary: { ...ctStats(certs), unexpected },
    partial,
    fetchedAt: now,
  };
}
