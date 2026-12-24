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

/**
 * Classifies the address (private, public, loopback, …) using i18n keys.
 * Ranges: the IANA IPv4 special-purpose registry (RFC 6890).
 * @returns {'loopback' | 'private' | 'linkLocal' | 'cgnat' | 'multicast' | 'thisNetwork' | 'documentation' | 'benchmark' | 'reserved' | 'public'}
 */
export function classify(ip) {
  const a = ip >>> 24;
  const b = (ip >>> 16) & 255;
  if (a === 0) return 'thisNetwork';
  if (a === 127) return 'loopback';
  if (a === 10) return 'private';
  if (a === 172 && b >= 16 && b <= 31) return 'private';
  if (a === 192 && b === 168) return 'private';
  if (a === 169 && b === 254) return 'linkLocal';
  if (a === 100 && b >= 64 && b <= 127) return 'cgnat';
  if (a >= 224 && a <= 239) return 'multicast';
  if (a >= 240) return 'reserved';
  if (a === 198 && (b === 18 || b === 19)) return 'benchmark';
  // 192.0.2.0/24, 198.51.100.0/24 and 203.0.113.0/24 (RFC 5737)
  if ([0xc00002, 0xc63364, 0xcb0071].includes(ip >>> 8)) return 'documentation';
  return 'public';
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
    kind: classify(ip),
    special,
    binary: intToBinary(ip, prefix),
  };
}
