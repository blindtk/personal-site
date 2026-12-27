// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

/**
 * IPv4 subnet calculation — pure logic, no DOM, so it can be tested.
 */

/**
 * Dotted quad → 32-bit integer, or null. Leading zeros are refused: some
 * parsers read «010» as octal (8) and others as decimal (10), so any single
 * answer would be wrong for somebody.
 */
function parseQuad(text) {
  const m = text.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const parts = m.slice(1, 5);
  if (parts.some((o) => Number(o) > 255 || (o.length > 1 && o[0] === '0'))) return null;
  const [a, b, c, d] = parts.map(Number);
  return ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
}

/** Netmask → prefix length; null if the 1 bits aren't contiguous. */
function maskToPrefix(mask) {
  const hosts = ~mask >>> 0;
  if ((hosts & (hosts + 1)) !== 0) return null;
  return 32 - hosts.toString(2).replace(/^0$/, '').length;
}

/** «a.b.c.d/24», or with a netmask: «a.b.c.d/255.255.255.0», «a.b.c.d 255.255.255.0». */
export function parseCidr(input) {
  const m = String(input).trim().match(/^([\d.]+)(?:\s*\/\s*|\s+)([\d.]+)$/);
  if (!m) return null;
  const ip = parseQuad(m[1]);
  if (ip === null) return null;
  if (/^(0|[1-9]\d?)$/.test(m[2])) {
    const prefix = Number(m[2]);
    // «10.0.0.1 24» without the slash is too easily a typo: only a mask may
    // follow a space.
    return prefix <= 32 && m[0].includes('/') ? { ip, prefix } : null;
  }
  const mask = parseQuad(m[2]);
  const prefix = mask === null ? null : maskToPrefix(mask);
  return prefix === null ? null : { ip, prefix };
}

export function intToIp(n) {
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

export function intToBinary(n, prefix) {
  const bits = (n >>> 0).toString(2).padStart(32, '0');
  const grouped = bits.match(/.{8}/g).join('.');
  // position of the network|hosts separator, counting the dots
  const sep = prefix + Math.floor((prefix - 1) / 8);
  return { network: grouped.slice(0, Math.max(sep, 0)), hosts: grouped.slice(Math.max(sep, 0)) };
}

/** [first address, prefix, i18n key]: the IANA IPv4 special-purpose registry (RFC 6890). */
const RANGES = /** @type {const} */ ([
  [0x00000000, 8, 'thisNetwork'],
  [0x0a000000, 8, 'private'],
  [0x64400000, 10, 'cgnat'],
  [0x7f000000, 8, 'loopback'],
  [0xa9fe0000, 16, 'linkLocal'],
  [0xac100000, 12, 'private'],
  [0xc0000200, 24, 'documentation'], // RFC 5737, with the two below
  [0xc0a80000, 16, 'private'],
  [0xc6120000, 15, 'benchmark'],
  [0xc6336400, 24, 'documentation'],
  [0xcb007100, 24, 'documentation'],
  [0xe0000000, 4, 'multicast'],
  [0xf0000000, 4, 'reserved'],
]);

/** The addresses of a block that share its first `prefix` bits, as one number. */
const head = (ip, prefix) => Math.floor(ip / 2 ** (32 - prefix));

/**
 * Classifies a block (one address by default) using i18n keys. A block that
 * is wider than a special range it contains is 'mixed': 10.0.0.0/7 isn't
 * private, although 10.0.0.0 is.
 * @returns {'mixed' | 'loopback' | 'private' | 'linkLocal' | 'cgnat' | 'multicast' | 'thisNetwork' | 'documentation' | 'benchmark' | 'reserved' | 'public'}
 */
export function classify(ip, prefix = 32) {
  const range = RANGES.find(([base, p]) => {
    const common = Math.min(p, prefix);
    return head(base, common) === head(ip, common);
  });
  if (!range) return 'public';
  return prefix >= range[1] ? range[2] : 'mixed';
}

export function calcSubnet(input) {
  const parsed = parseCidr(input);
  if (!parsed) return null;
  const { ip, prefix } = parsed;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const wildcard = ~mask >>> 0;
  const network = (ip & mask) >>> 0;
  const broadcast = (network | wildcard) >>> 0;

  let hosts, firstHost, lastHost;
  /** @type {'single' | 'p2p' | null} */
  let special = null;
  if (prefix === 32) {
    hosts = 1;
    firstHost = lastHost = ip;
    special = 'single';
  } else if (prefix === 31) {
    hosts = 2;
    firstHost = network;
    lastHost = broadcast;
    special = 'p2p';
  } else {
    hosts = 2 ** (32 - prefix) - 2;
    firstHost = network + 1;
    lastHost = broadcast - 1;
  }

  return {
    ip, prefix, mask, wildcard, network, broadcast,
    hosts, firstHost, lastHost,
    kind: classify(ip, prefix),
    special,
    binary: intToBinary(ip, prefix),
  };
}
