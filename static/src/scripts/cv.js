// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// CV page — pure logic. The CV has no text of its own beyond the profile: it
// is the About page's career line (content/about.json) grouped by employer.

/**
 * The career line as a CV: one entry per employer, most recent first. Two
 * stations of the same employer, role and period are one job with two
 * projects; anything else (a promotion, a return years later) stays apart.
 * School stations go to `education`.
 */
export function cvFrom(stations) {
  const jobs = [];
  const education = [];
  for (const s of stations) {
    if (s.line === 'school') { education.unshift(s); continue; }
    const top = jobs[0];
    if (top && top.org === s.org && top.role.en === s.role.en && top.period.en === s.period.en) top.stations.push(s);
    else jobs.unshift({ org: s.org, client: s.client, role: s.role, period: s.period, stations: [s] });
  }
  return { jobs, education };
}

/** A label's text as a sentence of its own: first letter in upper case. */
export const sentence = (text) => text.charAt(0).toUpperCase() + text.slice(1);
