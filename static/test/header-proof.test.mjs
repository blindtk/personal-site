// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { headerLines } from '../src/scripts/header-proof.js';
import { protocolLabel } from '../src/scripts/request-path.js';

const repo = (p) => new URL(`../../${p}`, import.meta.url);
const contract = JSON.parse(readFileSync(repo('.github/expected-headers.json'), 'utf8')).headers;
const csp = readFileSync(repo('static/public/_headers'), 'utf8')
  .split('\n').find((l) => l.trim().startsWith('Content-Security-Policy:'))
  .split('Content-Security-Policy:')[1].trim();

// What Headers#entries returns for the page served by Pages with the
// current _headers (lowercase names, in alphabetical order), plus
// Cloudflare's, which are outside the contract.
const production = [
  ['cf-cache-status', 'HIT'],
  ['cf-ray', 'a618fea9afcb844a-ORD'],
  ['content-security-policy', csp],
  ['content-type', 'text/html; charset=utf-8'],
  ['cross-origin-embedder-policy', 'require-corp'],
  ['cross-origin-opener-policy', 'same-origin'],
  ['cross-origin-resource-policy', 'same-origin'],
  ['permissions-policy', 'geolocation=(), camera=(), microphone=(), payment=(), usb=()'],
  ['referrer-policy', 'strict-origin-when-cross-origin'],
  ['server', 'cloudflare'],
  ['strict-transport-security', 'max-age=63072000; includeSubDomains'],
  ['x-content-type-options', 'nosniff'],
  ['x-frame-options', 'DENY'],
];

test('headerLines: production complies with the contract and extra headers stay unmarked', () => {
  const r = headerLines(production, contract);
  assert.equal(r.total, Object.keys(contract).length);
  assert.equal(r.present, r.total);
  assert.equal(r.lines.length, production.length);
  assert.deepEqual(r.lines.find((l) => l.name === 'server'), { name: 'server', value: 'cloudflare', status: null, missing: [] });
  assert.equal(r.lines.find((l) => l.name === 'x-frame-options').status, 'ok');
  assert.ok(r.lines.every((l, i, a) => i === 0 || a[i - 1].name < l.name), 'in name order');
});

test('headerLines: the CORP concatenated by Pages passes the substring, as in the workflow', () => {
  // An invalid value for the browser (the _headers note about the "!"), but
  // the contract only requires the "same-origin" substring — the same as
  // verify-headers would accept. This test pins parity with the workflow.
  const doubled = production.map(([n, v]) => [n, n === 'cross-origin-resource-policy' ? 'same-origin, cross-origin' : v]);
  assert.equal(headerLines(doubled, contract).lines.find((l) => l.name === 'cross-origin-resource-policy').status, 'ok');
});

test('headerLines: a missing requirement marks the line and counts one fewer', () => {
  const weak = production.map(([n, v]) => [n, n === 'content-security-policy' ? v.replace("frame-ancestors 'none'", "frame-ancestors 'self'") : v]);
  const r = headerLines(weak, contract);
  const line = r.lines.find((l) => l.name === 'content-security-policy');
  assert.equal(line.status, 'bad');
  assert.deepEqual(line.missing, ["frame-ancestors 'none'"]);
  assert.equal(r.present, r.total - 1);
});

test('headerLines: a contract header that did not arrive shows at the end as absent', () => {
  const r = headerLines(production.filter(([n]) => n !== 'x-frame-options'), contract);
  const last = r.lines.at(-1);
  assert.deepEqual(last, { name: 'x-frame-options', value: null, status: 'absent', missing: ['DENY'] });
  assert.equal(r.present, r.total - 1);
});

test('headerLines: uppercase names and invalid entries do not break the list', () => {
  const r = headerLines([['X-Frame-Options', 'deny'], ['x-frame-options', 'SAMEORIGIN'], ['bad'], [1, 2], null], contract);
  assert.equal(r.lines[0].name, 'x-frame-options');
  assert.equal(r.lines[0].value, 'deny');
  assert.equal(r.lines[0].status, 'ok');
  assert.equal(headerLines(null, contract).present, 0);
});

test('protocolLabel: real ALPN values and the rest as null', () => {
  assert.equal(protocolLabel('h3'), 'HTTP/3');
  assert.equal(protocolLabel('H2'), 'HTTP/2');
  assert.equal(protocolLabel('http/1.1'), 'HTTP/1.1');
  assert.equal(protocolLabel(''), null);
  assert.equal(protocolLabel(undefined), null);
});
