// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  navPhases, coloFromRay, cacheState, checkHeaders, caaIssuers, mirrorFacts,
} from '../src/scripts/request-path.js';

const repo = (p) => new URL(`../../${p}`, import.meta.url);
const contract = JSON.parse(readFileSync(repo('.github/expected-headers.json'), 'utf8')).headers;
const caa = JSON.parse(readFileSync(repo('.github/expected-dns.json'), 'utf8')).caa.expected;
// The real CSP, as it is in public/_headers (the line after "/*").
const productionCsp = readFileSync(repo('static/public/_headers'), 'utf8')
  .split('\n')
  .find((l) => l.trim().startsWith('Content-Security-Policy:'))
  .split('Content-Security-Policy:')[1]
  .trim();

// A first-visit navigation in Chrome (PerformanceNavigationTiming values
// copied from a page served by Cloudflare): full DNS, TCP and TLS.
const coldVisit = {
  name: 'https://danielmala.co/este-site/',
  nextHopProtocol: 'h2',
  fetchStart: 3.2,
  domainLookupStart: 5.1,
  domainLookupEnd: 31.7,
  connectStart: 31.7,
  secureConnectionStart: 52.4,
  connectEnd: 88.9,
  requestStart: 89.3,
  responseStart: 142.6,
  activationStart: 0,
  transferSize: 6120,
  decodedBodySize: 24810,
};

test('navPhases: a first visit measures DNS, connection, TLS and TTFB, rounded', () => {
  assert.deepEqual(navPhases(coldVisit), {
    protocol: 'HTTP/2',
    dnsMs: 27,
    dnsCached: false,
    connectMs: 57,
    reused: false,
    tlsMs: 37,
    ttfbMs: 53,
    prerendered: false,
    fromCache: false,
  });
});

test('navPhases: DNS and connection at exactly 0 are "cached" and "reused", not "no data"', () => {
  const warm = {
    ...coldVisit,
    nextHopProtocol: 'h3',
    domainLookupStart: 3.2, domainLookupEnd: 3.2,
    connectStart: 3.2, connectEnd: 3.2,
    // no handshake on this request: the browser sets 0
    secureConnectionStart: 0,
  };
  const p = navPhases(warm);
  assert.equal(p.protocol, 'HTTP/3');
  assert.equal(p.dnsMs, 0);
  assert.equal(p.dnsCached, true);
  assert.equal(p.reused, true);
  assert.equal(p.tlsMs, null);
});

test('navPhases: a prerendered page and a browser-cache response are flagged', () => {
  assert.equal(navPhases({ ...coldVisit, activationStart: 412.5 }).prerendered, true);
  assert.equal(navPhases({ ...coldVisit, transferSize: 0 }).fromCache, true);
  // an empty body with no transfer is not "cache": it is an empty response
  assert.equal(navPhases({ ...coldVisit, transferSize: 0, decodedBodySize: 0 }).fromCache, false);
});

test('navPhases: inconsistent or missing timings claim nothing', () => {
  for (const entry of [
    null,
    'x',
    {},
    { ...coldVisit, domainLookupEnd: 2 }, // end before start
    { ...coldVisit, responseStart: undefined },
    { ...coldVisit, connectEnd: '88.9' },
    { ...coldVisit, requestStart: NaN },
  ]) {
    assert.equal(navPhases(entry), null, JSON.stringify(entry));
  }
});

test('navPhases: an unknown protocol stays null instead of echoing the text', () => {
  assert.equal(navPhases({ ...coldVisit, nextHopProtocol: '' }).protocol, null);
  assert.equal(navPhases({ ...coldVisit, nextHopProtocol: 'spdy/3<script>' }).protocol, null);
});

test('coloFromRay: extracts the data centre from a real cf-ray', () => {
  assert.equal(coloFromRay('a618fea9afcb844a-ORD'), 'ORD');
  assert.equal(coloFromRay(' 8f1c2a3b4d5e6f70-LIS '), 'LIS');
});

test('coloFromRay: formats outside the Cloudflare pattern → null', () => {
  for (const ray of [null, '', 'a618fea9afcb844a', 'a618fea9afcb844-ORD', 'a618fea9afcb844a-ord', 'a618fea9afcb844a-ORDX', 'A618FEA9AFCB844A-ORD']) {
    assert.equal(coloFromRay(ray), null, String(ray));
  }
});

test('cacheState: normalises the documented states and refuses the rest', () => {
  assert.equal(cacheState('HIT'), 'HIT');
  assert.equal(cacheState(' dynamic '), 'DYNAMIC');
  assert.equal(cacheState('HIT, MISS'), null);
  assert.equal(cacheState('<b>HIT</b>'), null);
  assert.equal(cacheState(undefined), null);
});

// Headers#get is case-insensitive; same here.
const getter = (obj) => {
  const lower = Object.fromEntries(Object.entries(obj).map(([k, v]) => [k.toLowerCase(), v]));
  return (name) => lower[name.toLowerCase()] ?? null;
};
const production = {
  'Content-Security-Policy': productionCsp,
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(), camera=(), microphone=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

test('checkHeaders: the _headers headers meet the whole contract', () => {
  const r = checkHeaders(getter(production), contract);
  assert.equal(r.total, Object.keys(contract).length);
  assert.equal(r.present, r.total, JSON.stringify(r.rows.filter((x) => !x.ok)));
});

test('checkHeaders: the comparison ignores case, like the verify-headers workflow', () => {
  const r = checkHeaders(getter({ ...production, 'X-Frame-Options': 'deny' }), contract);
  assert.equal(r.rows.find((x) => x.name === 'x-frame-options').ok, true);
});

test('checkHeaders: a CSP without worker-src none fails and says what is missing', () => {
  const weakened = productionCsp.replace("worker-src 'none'", "worker-src 'self' blob:");
  const r = checkHeaders(getter({ ...production, 'Content-Security-Policy': weakened }), contract);
  const csp = r.rows.find((x) => x.name === 'content-security-policy');
  assert.equal(csp.ok, false);
  assert.equal(csp.absent, false);
  assert.deepEqual(csp.missing, ["worker-src 'none'"]);
  assert.equal(r.present, r.total - 1);
});

test('checkHeaders: an absent header counts as absent, with every requirement missing', () => {
  const { 'Cross-Origin-Embedder-Policy': _drop, ...rest } = production;
  const r = checkHeaders(getter(rest), contract);
  const coep = r.rows.find((x) => x.name === 'cross-origin-embedder-policy');
  assert.equal(coep.ok, false);
  assert.equal(coep.absent, true);
  assert.deepEqual(coep.missing, ['require-corp']);
});

test('checkHeaders: an invalid contract or getter does not invent results', () => {
  assert.deepEqual(checkHeaders(null, contract), { present: 0, total: 0, rows: [] });
  assert.deepEqual(checkHeaders(getter(production), null), { present: 0, total: 0, rows: [] });
});

test('caaIssuers: the authorities in .github/expected-dns.json, without issuewild or iodef', () => {
  assert.deepEqual(caaIssuers(caa), ['letsencrypt.org', 'pki.goog', 'ssl.com']);
  assert.deepEqual(caaIssuers(['0 iodef "mailto:x@y"', '0 issuewild "a.example"', 42, null]), []);
  assert.deepEqual(caaIssuers('nope'), []);
});

test('mirrorFacts: only TLS, protocol and data centre — never the IP', () => {
  const doc = {
    ip: '203.0.113.7', ipVersion: 4, tlsVersion: 'TLSv1.3', tlsCipher: 'AEAD-AES128-GCM-SHA256',
    httpProtocol: 'HTTP/2', country: 'PT', asn: 3243, colo: 'LIS', userAgent: 'Mozilla/5.0',
  };
  const facts = mirrorFacts(doc);
  assert.deepEqual(facts, { tlsVersion: 'TLSv1.3', httpProtocol: 'HTTP/2', colo: 'LIS' });
  assert.ok(!JSON.stringify(facts).includes('203.0.113.7'));
});

test('mirrorFacts: a Worker error, empty fields or fields with markup → null', () => {
  assert.equal(mirrorFacts({ error: 'rate_limited' }), null);
  assert.equal(mirrorFacts({ tlsVersion: null, httpProtocol: null, colo: null }), null);
  assert.equal(mirrorFacts(null), null);
  assert.deepEqual(
    mirrorFacts({ tlsVersion: '<img src=x>', httpProtocol: 'HTTP/2', colo: 'lis' }),
    { tlsVersion: null, httpProtocol: 'HTTP/2', colo: null },
  );
});
