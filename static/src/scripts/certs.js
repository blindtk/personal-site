// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Certifications (content/certs.json) — pure logic, run at build time by the
// Certifications page and the CV, so both agree on what is still in force.

/**
 * Status of a certification: `valid` or `expired` when it has an expiry
 * date, `issued` when it only has an issue date, null when it has neither.
 * The expiry date is its last valid day (UTC).
 * @returns {{ kind: 'valid' | 'expired' | 'issued', date: string } | null}
 */
export function certStatus(item, now) {
  if (item.expires) {
    const end = Date.parse(`${item.expires}T00:00:00Z`) + 86_400_000;
    // A date that does not parse must not pass for a certification in force.
    return { kind: now.getTime() < end ? 'valid' : 'expired', date: item.expires };
  }
  return item.issued ? { kind: 'issued', date: item.issued } : null;
}

/**
 * Splits the list in four, keeping its order: badges in force, expired
 * badges, certifications without a badge, and training (courses and events,
 * by group: never presented as a certification).
 * @param {{ items: any[], training?: string[] }} certs
 * @param {Date} now
 * @returns {{ current: any[], expired: any[], others: any[], training: any[] }}
 */
export function splitCerts({ items, training = [] }, now) {
  /** @type {{ current: any[], expired: any[], others: any[], training: any[] }} */
  const out = { current: [], expired: [], others: [], training: [] };
  for (const it of items) {
    if (training.includes(it.group)) out.training.push(it);
    else if (it.verified === false) out.others.push(it);
    else out[certStatus(it, now)?.kind === 'expired' ? 'expired' : 'current'].push(it);
  }
  return out;
}
