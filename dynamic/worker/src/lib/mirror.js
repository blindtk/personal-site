// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Mirror (/api/mirror) — builds the "server's view" of a request: what any
// server learns about a visitor during the handshake, before cookies or
// JavaScript. It is the honeypot's counterpart (which shows what the site
// sees of attackers); here the visitors are shown what they themselves
// reveal.
//
// Privacy rules, strong by construction:
//   · The IP is returned ONLY to whoever made the request — it is theirs,
//     and they already know it (ADR 0023). It is never stored or logged, and
//     the response is `no-store` (no shared cache can serve it to anyone
//     else).
//   · Nothing is persisted: the endpoint writes no state at all (only the
//     rate limit touches KV, with a hash-derived key). The response dies on
//     the visitor's screen.
//   · There is no visitor input (no query params) — it can't be reused as a
//     proxy or amplifier.
//
// Pure logic (no `Request`/network) so it can be tested in Node: it takes a
// header getter and Cloudflare's `cf` object, and returns the sanitised
// object.

import { normalizeCountry, normalizeAsn, sanitizeText } from './sanitize.js';

const IPV4_RE = /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/;
const HEX_GROUP_RE = /^[0-9a-f]{1,4}$/;

function isIpv4(s) {
  return IPV4_RE.test(s) && s.split('.').every((o) => Number(o) <= 255);
}

/**
 * Validates the client IP (`cf-connecting-ip`) before echoing it.
 * Fail-closed: only an IPv4 in canonical decimal notation (no leading zeros,
 * which some parsers read as octal) or an IPv6 (RFC 4291, with `::` and
 * embedded IPv4) gets through; lists, ports, zone IDs (`%eth0`) and any junk
 * become null. Cloudflare already delivers a clean IP — this is defence in
 * depth for the case of a forged header (only possible outside Cloudflare).
 * @returns {{ ip: string, version: 4|6 } | null}
 */
export function normalizeIp(input) {
  if (typeof input !== 'string' || input.length === 0 || input.length > 45) return null;
  if (isIpv4(input)) return { ip: input, version: 4 };

  const s = input.toLowerCase();
  if (!/^[0-9a-f:.]+$/.test(s)) return null;
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const parts = halves.map((h) => (h === '' ? [] : h.split(':')));
  const all = parts.flat();
  // Embedded IPv4 only in the address's last group (worth 2 16-bit groups).
  let count = all.length;
  const last = all[all.length - 1];
  if (last !== undefined && last.includes('.')) {
    const lastHalf = parts[parts.length - 1];
    if (lastHalf[lastHalf.length - 1] !== last || !isIpv4(last)) return null;
    all.pop();
    count += 1;
  }
  if (!all.every((g) => HEX_GROUP_RE.test(g))) return null;
  if (halves.length === 2 ? count > 7 : count !== 8) return null;
  return { ip: s, version: 6 };
}

/**
 * @param {(name: string) => (string|null)} get  case-insensitive header getter
 * @param {object} cf  Cloudflare's request.cf (may be empty in dev)
 * @returns sanitised object, ready to serialise as JSON
 */
export function serverView(get, cf = {}) {
  const g = typeof get === 'function' ? get : () => null;
  const str = (v, max) => {
    const cleaned = sanitizeText(typeof v === 'string' ? v : '', max);
    return cleaned.length ? cleaned : null;
  };
  const c = cf && typeof cf === 'object' ? cf : {};
  const addr = normalizeIp(g('cf-connecting-ip'));

  return {
    // The requester's IP — for them only (see the top of the file).
    ip: addr ? addr.ip : null,
    ipVersion: addr ? addr.version : null,
    // Connection (only Cloudflare, which terminated TLS, knows this).
    tlsVersion: str(c.tlsVersion, 24),
    tlsCipher: str(c.tlsCipher, 48),
    httpProtocol: str(c.httpProtocol, 16),
    // Geography derived from the IP — without the IP.
    country: normalizeCountry(c.country || g('cf-ipcountry')),
    asn: normalizeAsn(c.asn),
    asOrganization: str(c.asOrganization, 60),
    colo: str(c.colo, 8),
    // Headers the browser announces on every request.
    userAgent: str(g('user-agent'), 200),
    acceptLanguage: str(g('accept-language'), 120),
    acceptEncoding: str(g('accept-encoding'), 80),
    // Privacy signals and client hints (only present if the site asks for them).
    dnt: g('dnt') === '1' ? 'dnt' : g('sec-gpc') === '1' ? 'gpc' : 'unset',
    secChUaPlatform: str(g('sec-ch-ua-platform'), 24),
    // Whether a referer is present (not its value: that's the visitor's previous navigation).
    refererPresent: typeof g('referer') === 'string' && g('referer').length > 0,
  };
}
