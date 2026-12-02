// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

/**
 * "What the sensor saw" panel (Threat Intel project page) — pure reading of
 * the /api/intel response, no DOM, testable in Node.
 *
 * The Worker already reduces the honeypot's history.json to aggregates
 * (dynamic/worker/src/lib/intel.js). Here what goes to the page is validated
 * again: technique ids go into an href and campaign names into text, so they
 * only pass with the exact format. Any document that isn't a valid summary
 * gives `null` and the panel keeps the build-time text.
 */

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TECHNIQUE_ID = /^T\d{4}(\.\d{3})?$/;
const CAMPAIGN = /^[a-z0-9][a-z0-9-]{0,31}$/;
// The Worker stops serving a day older than 3 days; the cache in front of it
// (30 min) and the KV TTL don't change that. An older day here is an error.
export const INTEL_MAX_AGE_MS = 4 * 86_400_000;

const isCount = (n) => typeof n === 'number' && Number.isInteger(n) && n >= 0;
const countOrNull = (n) => (isCount(n) ? n : null);

export function normalizeIntel(doc, now = Date.now()) {
  if (doc?.ok !== true || typeof doc.day !== 'string' || !DAY.test(doc.day) || !isCount(doc.addresses)) return null;
  const dayMs = Date.parse(`${doc.day}T00:00:00Z`);
  if (!Number.isFinite(dayMs) || dayMs > now || now - dayMs > INTEL_MAX_AGE_MS) return null;
  const techniques = (Array.isArray(doc.techniques) ? doc.techniques : [])
    .filter((t) => typeof t?.id === 'string' && TECHNIQUE_ID.test(t.id) && isCount(t.count) && t.count > 0)
    .map((t) => ({ id: t.id, count: t.count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);
  const campaigns = (Array.isArray(doc.campaigns) ? doc.campaigns : [])
    .filter((name) => typeof name === 'string' && CAMPAIGN.test(name))
    .slice(0, 12);
  const delta = Number.isInteger(doc.addressesDelta) && isCount(doc.deltaDays) && doc.deltaDays > 0
    ? { value: doc.addressesDelta, days: doc.deltaDays }
    : null;
  return {
    day: doc.day,
    addresses: doc.addresses,
    delta,
    sessions7d: countOrNull(doc.sessions7d),
    credentialPairs: countOrNull(doc.credentialPairs),
    artifacts: countOrNull(doc.artifacts),
    techniques,
    campaigns,
  };
}

/** The technique's URL on MITRE's site (id already validated: Txxxx or Txxxx.xxx). */
export function techniqueUrl(id) {
  const [base, sub] = id.split('.');
  return `https://attack.mitre.org/techniques/${base}/${sub ? `${sub}/` : ''}`;
}
