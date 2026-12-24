// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// The home page's "Verified boot" — pure logic, no DOM. Turns what the
// browser measured (request-path.js, header-proof via checkHeaders, mirror,
// firewall) into the boot lines. Each line is a fact verified on this
// visit, or "unavailable" — never a made-up value.
//
// States: 'ok' (verified), 'warn' (verified and not as expected, e.g.
// missing headers), 'na' (couldn't be verified).

/**
 * @param {object} m
 *   nav       — navPhases(...) or null
 *   headers   — { present, total } from checkHeaders, or null
 *   mirror    — mirrorFacts(...) or null
 *   stoppedPerHour — number (7-day average) or null
 *   deploy    — { commit, ago } (text already formatted) or null
 * @param {Record<string,string>} S — texts (ui.ts → home.boot)
 */
export function bootLines(m, S) {
  const na = (key) => ({ key, label: S[`${key}Label`], value: S.unavailable, status: 'na' });
  const lines = [];

  // dns
  const nav = m?.nav;
  // Only what the browser measured just now (DNSSEC is checked by the
  // verify-dns workflow, not by the visitor, so it doesn't show up here).
  if (nav && !nav.prerendered && !nav.fromCache) {
    lines.push({ key: 'dns', label: S.dnsLabel, value: nav.dnsCached ? S.cached : `${nav.dnsMs} ms`, status: 'ok' });
  } else if (nav) {
    lines.push({ key: 'dns', label: S.dnsLabel, value: nav.prerendered ? S.prerendered : S.cached, status: 'ok' });
  } else lines.push(na('dns'));

  // tls: version and data centre come from the Worker; protocol from the navigation
  const mir = m?.mirror;
  const tlsParts = [mir?.tlsVersion?.replace(/^TLSv/, 'TLS '), nav?.protocol, mir?.colo].filter(Boolean);
  lines.push(tlsParts.length ? { key: 'tls', label: S.tlsLabel, value: tlsParts.join(' · '), status: 'ok' } : na('tls'));

  // headers against the contract
  const h = m?.headers;
  if (h && h.total > 0) {
    lines.push({ key: 'headers', label: S.headersLabel, value: `${h.present}/${h.total} ${h.present === h.total ? '✓' : '✗'}`, status: h.present === h.total ? 'ok' : 'warn' });
  } else lines.push(na('headers'));

  // firewall
  const r = m?.stoppedPerHour;
  if (typeof r === 'number' && Number.isFinite(r) && r >= 0) {
    lines.push({ key: 'firewall', label: S.firewallLabel, value: S.firewallValue.replace('{rate}', S.fmtRate(r)), status: 'ok' });
  } else lines.push(na('firewall'));

  // deploy (a build fact: always present)
  const d = m?.deploy;
  lines.push(d?.commit ? { key: 'deploy', label: S.deployLabel, value: `${d.commit} · ${d.ago}`, status: 'ok' } : na('deploy'));

  return lines;
}

/**
 * The boot's last word, from its lines: 'ok' only when every line was
 * verified, 'warn' when one was verified and is not as expected, 'partial'
 * when something could not be checked. "Verified" under a failed or missing
 * check would be a false security claim.
 */
export function bootVerdict(lines) {
  if (lines.some((l) => l.status === 'warn')) return 'warn';
  return lines.length > 0 && lines.every((l) => l.status === 'ok') ? 'ok' : 'partial';
}
