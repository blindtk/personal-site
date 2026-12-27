// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCidr, intToIp, classify, calcSubnet } from '../src/scripts/subnet.js';

test('parseCidr: accepts valid CIDR and rejects malformed/out of range', () => {
  assert.deepEqual(parseCidr('192.168.1.10/24'), { ip: 0xc0a8010a, prefix: 24 });
  assert.equal(parseCidr('256.1.1.1/24'), null); // octeto > 255
  assert.equal(parseCidr('1.2.3.4/33'), null); // prefixo > 32
  assert.equal(parseCidr('1.2.3.4'), null); // no prefix
  assert.equal(parseCidr('not a cidr'), null);
});

test('intToIp: converts a 32-bit integer to dotted-quad', () => {
  assert.equal(intToIp(0xc0a80101), '192.168.1.1');
  assert.equal(intToIp(0), '0.0.0.0');
  assert.equal(intToIp(0xffffffff), '255.255.255.255');
});

test('classify: known RFC 1918/3927/6598/5771 ranges and public', () => {
  assert.equal(classify(parseCidr('127.0.0.1/32').ip), 'loopback');
  assert.equal(classify(parseCidr('10.0.0.1/32').ip), 'private');
  assert.equal(classify(parseCidr('172.16.0.1/32').ip), 'private');
  assert.equal(classify(parseCidr('172.31.255.254/32').ip), 'private');
  assert.equal(classify(parseCidr('172.32.0.1/32').ip), 'public'); // fora da gama 172.16-31
  assert.equal(classify(parseCidr('192.168.1.1/32').ip), 'private');
  assert.equal(classify(parseCidr('169.254.1.1/32').ip), 'linkLocal');
  assert.equal(classify(parseCidr('100.64.0.1/32').ip), 'cgnat');
  assert.equal(classify(parseCidr('100.127.255.254/32').ip), 'cgnat');
  assert.equal(classify(parseCidr('224.0.0.1/32').ip), 'multicast');
  assert.equal(classify(parseCidr('239.255.255.255/32').ip), 'multicast'); // top of 224.0.0.0/4
  assert.equal(classify(parseCidr('240.0.0.1/32').ip), 'reserved'); // just above multicast
  assert.equal(classify(parseCidr('169.1.1.1/32').ip), 'public'); // link-local is only 169.254/16
  assert.equal(classify(parseCidr('8.8.8.8/32').ip), 'public');
});

test('classify: a block wider than a special range is mixed, not the range of its first address', () => {
  const kind = (cidr) => calcSubnet(cidr).kind;
  assert.equal(kind('10.0.0.0/8'), 'private');
  assert.equal(kind('10.0.0.0/7'), 'mixed'); // also covers 11.0.0.0/8, public
  assert.equal(kind('0.0.0.0/0'), 'mixed');
  assert.equal(kind('172.16.0.0/12'), 'private');
  assert.equal(kind('172.0.0.0/8'), 'mixed'); // contains 172.16.0.0/12, starts outside it
  assert.equal(kind('240.0.0.0/4'), 'reserved');
  assert.equal(kind('224.0.0.0/3'), 'mixed'); // multicast and reserved
  assert.equal(kind('8.0.0.0/7'), 'public'); // 8 and 9: stops right before 10.0.0.0/8
});

test('calcSubnet: /24 — network, broadcast and standard host count', () => {
  const r = calcSubnet('192.168.1.10/24');
  assert.equal(intToIp(r.network), '192.168.1.0');
  assert.equal(intToIp(r.broadcast), '192.168.1.255');
  assert.equal(intToIp(r.mask), '255.255.255.0');
  assert.equal(r.hosts, 254);
  assert.equal(intToIp(r.firstHost), '192.168.1.1');
  assert.equal(intToIp(r.lastHost), '192.168.1.254');
  assert.equal(r.special, null);
  assert.equal(r.kind, 'private');
});

test('calcSubnet: /31 — RFC 3021 point-to-point, no reserved network/broadcast', () => {
  const r = calcSubnet('192.0.2.0/31');
  assert.equal(r.special, 'p2p');
  assert.equal(r.hosts, 2);
  assert.equal(intToIp(r.firstHost), '192.0.2.0');
  assert.equal(intToIp(r.lastHost), '192.0.2.1');
});

test('calcSubnet: /32 — single address', () => {
  const r = calcSubnet('203.0.113.5/32');
  assert.equal(r.special, 'single');
  assert.equal(r.hosts, 1);
  assert.equal(intToIp(r.firstHost), '203.0.113.5');
  assert.equal(intToIp(r.lastHost), '203.0.113.5');
});

test('calcSubnet: /0 — the whole IPv4 range', () => {
  const r = calcSubnet('10.20.30.40/0');
  assert.equal(intToIp(r.mask), '0.0.0.0');
  assert.equal(intToIp(r.network), '0.0.0.0');
  assert.equal(intToIp(r.broadcast), '255.255.255.255');
});

test('calcSubnet: invalid input returns null', () => {
  assert.equal(calcSubnet('999.999.999.999/24'), null);
  assert.equal(calcSubnet(''), null);
});

test('classify: special-purpose ranges are not «public» (RFC 6890), at their exact edges', () => {
  const kind = (ip) => classify(parseCidr(`${ip}/32`).ip);
  assert.equal(kind('0.0.0.0'), 'thisNetwork');
  assert.equal(kind('0.255.255.255'), 'thisNetwork');
  assert.equal(kind('1.0.0.0'), 'public');
  assert.equal(kind('255.255.255.255'), 'reserved');
  assert.equal(kind('192.0.2.255'), 'documentation');
  assert.equal(kind('192.0.3.0'), 'public');
  assert.equal(kind('198.51.100.0'), 'documentation');
  assert.equal(kind('203.0.113.7'), 'documentation');
  assert.equal(kind('198.19.255.255'), 'benchmark');
  assert.equal(kind('198.20.0.0'), 'public');
});

test('parseCidr: leading zeros are refused (octal in some parsers, decimal in others)', () => {
  assert.equal(parseCidr('010.0.0.1/8'), null);
  assert.equal(parseCidr('10.0.0.01/8'), null);
  assert.equal(parseCidr('10.0.0.1/08'), null);
  assert.deepEqual(parseCidr('10.0.0.0/0'), { ip: 0x0a000000, prefix: 0 });
});

test('parseCidr: a netmask gives its prefix, a non-contiguous one is refused', () => {
  assert.equal(parseCidr('10.0.0.1/255.255.255.0').prefix, 24);
  assert.equal(parseCidr('10.0.0.1 255.255.255.252').prefix, 30);
  assert.equal(parseCidr('10.0.0.1 0.0.0.0').prefix, 0);
  assert.equal(parseCidr('10.0.0.1 255.255.255.255').prefix, 32);
  assert.equal(parseCidr('10.0.0.1 255.0.255.0'), null);
  assert.equal(parseCidr('10.0.0.1 0.0.0.255'), null); // a wildcard, not a mask
  assert.equal(parseCidr('10.0.0.1 24'), null);
});
