// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// What the Mirror can deduce by putting its two panels side by side: the
// country of the IP address (server) and the browser's time zone (local).
// Pure logic, tested in Node.

const canonical = (tz) => {
  try {
    return new Intl.DateTimeFormat('en', { timeZone: tz }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
};

/** The time zones of a country, or [] where the browser can't say. */
export function zonesOf(country) {
  try {
    const loc = new Intl.Locale('und', { region: country });
    return loc.getTimeZones?.() ?? loc.timeZones ?? [];
  } catch {
    return [];
  }
}

/**
 * 'agree' | 'differ' | null. null when there is nothing to compare: unknown
 * country (XX) or Tor (T1), a zone that is nowhere (UTC: privacy browsers and
 * servers), or a browser without the list. Never a guess.
 */
export function crossCheck(country, tz, zones = zonesOf(country)) {
  if (!/^[A-Z]{2}$/.test(country ?? '') || country === 'XX' || zones.length === 0) return null;
  const mine = canonical(tz ?? '');
  if (!mine || !mine.includes('/') || mine.startsWith('Etc/')) return null;
  return zones.some((z) => canonical(z) === mine) ? 'agree' : 'differ';
}
