// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Radar tests (lib/radar-feed.js + the /api/radar route + the cron), with no
// network: only fetch, KV and the clock are mocked. The samples in
// fixtures/radar/ are excerpts of real feeds (2026-10-29), not hand-written
// feeds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  parseFeed, parseKev, buildRadar, collectRadar, fetchSource, readCapped, safeHttpsUrl,
  decodeEntities, parseRfc822, parseFeedDate, RADAR_SOURCES, RELAY_BASE, RELAY_MAX_AGE_MS, trimFeed,
  MAX_ITEMS, MAX_ITEMS_PER_SOURCE, MAX_TITLE_LEN, FUTURE_SKEW_MS,
} from '../src/lib/radar-feed.js';
import worker from '../src/index.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/radar/${name}`, import.meta.url), 'utf8');
const NOW = Date.parse('2026-10-30T00:00:00Z');
const iso = (items) => items.map((it) => ({ ...it, d: new Date(it.d).toISOString() }));

/** Minimal RSS with the given items (raw title and link, already escaped as XML). */
function rss(items) {
  const body = items
    .map(({ title, link, date = 'Thu, 29 Oct 2026 12:00:00 +0000' }) =>
      `<item><title>${title}</title><link>${link}</link><pubDate>${date}</pubDate></item>`)
    .join('');
  return `<?xml version="1.0"?><rss version="2.0"><channel><title>x</title>${body}</channel></rss>`;
}

async function withFetch(impl, fn) {
  const orig = globalThis.fetch;
  globalThis.fetch = impl;
  try {
    return await fn();
  } finally {
    globalThis.fetch = orig;
  }
}

// ---------- formatos reais ----------

test('CERT-EU RSS: date in "CEST" (which Date.parse turns into NaN) and a link with surrounding spaces', () => {
  const items = parseFeed(fixture('cert-eu.xml'), NOW);
  assert.equal(items.length, 10);
  assert.deepEqual(iso(items)[0], {
    t: '2026-018: Critical Vulnerabilities in PHP',
    u: 'https://cert.europa.eu/publications/security-advisories/2026-018/',
    d: '2026-10-23T14:36:26.000Z', // 16:36:26 CEST = UTC+2
  });
});

// Served by Feedburner, linking to thehackernews.com: without the source's
// linkHost every item fails the link check and the source shows as down.
test('The Hacker News via Feedburner: items kept thanks to linkHost, +0530 converted to UTC', async () => {
  const thn = RADAR_SOURCES.find((s) => s.id === 'thehackernews');
  const items = await withFetch(async () => new Response(fixture('thehackernews.xml')), () => fetchSource(thn, { now: Date.parse('2026-12-05T00:00:00Z') }));
  assert.equal(items.length, 2);
  assert.ok(items.every((it) => new URL(it.u).hostname === 'thehackernews.com'));
  assert.equal(new Date(items[0].d).toISOString(), '2026-12-04T16:16:11.000Z'); // 21:46:11 +0530
});

test('CNCS RSS: comes oldest first — Radar keeps the new ones', () => {
  const items = parseFeed(fixture('cncs.xml'), NOW, 2);
  assert.deepEqual(iso(items).map((it) => it.d), ['2026-10-21T00:00:00.000Z', '2026-10-21T00:00:00.000Z']);
  assert.ok(items.every((it) => it.u.startsWith('https://dyn.cncs.gov.pt/pt/alerta-detalhe/')));
  // the 2016 alert (first in the document) only gets in when it fits
  assert.equal(new Date(parseFeed(fixture('cncs.xml'), NOW, 50).at(-1).d).getUTCFullYear(), 2016);
});

test('Dark Reading RSS: title and link in CDATA, with a double-encoded &amp;', () => {
  const [first] = parseFeed(fixture('darkreading.xml'), NOW);
  assert.equal(first.t, 'Claude Model Builds Exploits Across Major Browsers & OSes');
  assert.equal(first.u, 'https://www.darkreading.com/application-security/claude-model-exploits-major-browsers-oses');
});

test('BleepingComputer RSS: numeric offset (-0400) converted to UTC', () => {
  const [first] = iso(parseFeed(fixture('bleepingcomputer.xml'), NOW));
  assert.equal(first.d, '2026-10-29T19:23:41.000Z'); // 15:23:41 -0400
});

test('Atom (Schneier): link rel="alternate" and <published>', () => {
  const items = iso(parseFeed(fixture('schneier-atom.xml'), NOW));
  assert.equal(items.length, 3);
  assert.deepEqual(items[0], {
    t: 'Studying Fraudulent North Korean IT Workers',
    u: 'https://www.schneier.com/blog/archives/2026/10/studying-fraudulent-north-korean-it-workers.html',
    d: '2026-10-28T11:05:00.000Z',
  });
});

test('Atom: a <link rel="self"> before the alternate one is not the item link', () => {
  const xml = '<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>A</title>'
    + '<link rel="self" href="https://example.org/self"/><link rel="alternate" href="https://example.org/post"/>'
    + '<updated>2026-10-29T10:00:00Z</updated></entry></feed>';
  assert.equal(parseFeed(xml, NOW)[0].u, 'https://example.org/post');
});

test('CISA KEV: each CVE becomes an item with an NVD link and the catalogue entry date', () => {
  const items = iso(parseKev(fixture('cisa-kev.json'), NOW));
  assert.deepEqual(items.map((it) => it.u), [
    'https://nvd.nist.gov/vuln/detail/CVE-2026-97229',
    'https://nvd.nist.gov/vuln/detail/CVE-2026-76418',
    'https://nvd.nist.gov/vuln/detail/CVE-2026-41709',
  ]);
  assert.equal(items[2].t, 'CVE-2026-41709: Broadcom VMWare ESX Insufficient Logging Vulnerability');
  assert.equal(items[2].d, '2026-10-28T00:00:00.000Z');
});

test('KEV cut by the byte ceiling: complete entries stay, the cut one is dropped', () => {
  const text = fixture('cisa-kev.json');
  const cut = text.slice(0, text.indexOf('CVE-2026-41709') + 20);
  assert.deepEqual(parseKev(cut, NOW).map((it) => it.u.slice(-14)), ['CVE-2026-97229', 'CVE-2026-76418']);
});

test('KEV: a malformed cveID never gets to build a link', () => {
  const text = '{"vulnerabilities":[{"cveID":"CVE-2026-1234/../../x","vulnerabilityName":"a","dateAdded":"2026-10-01"},'
    + '{"cveID":"CVE-2026-1234","vulnerabilityName":"b","dateAdded":"2026-10-01"}]}';
  assert.deepEqual(parseKev(text, NOW).map((it) => it.u), ['https://nvd.nist.gov/vuln/detail/CVE-2026-1234']);
});

// ---------- malicious vectors, one per failure mode ----------

test('XSS in the title: tags (escaped or in CDATA) are removed, only text remains', () => {
  const items = parseFeed(rss([
    { title: '&lt;img src=x onerror=alert(1)&gt;Patch now', link: 'https://a.example/1' },
    { title: '<![CDATA[<svg onload=alert(1)>Zero-day <b>in</b> X]]>', link: 'https://a.example/2' },
    { title: '&amp;lt;script&amp;gt;', link: 'https://a.example/3' }, // double escape: becomes text, no <>
    { title: 'RLO‮txt.exe\u0007', link: 'https://a.example/4' },
  ]), NOW);
  const byUrl = Object.fromEntries(items.map((it) => [it.u, it.t]));
  assert.equal(byUrl['https://a.example/1'], 'Patch now');
  assert.equal(byUrl['https://a.example/2'], 'Zero-day in X');
  assert.equal(byUrl['https://a.example/3'], 'script');
  assert.equal(byUrl['https://a.example/4'], 'RLOtxt.exe');
});

// Security audit 2026-12-04 (not published): three regexes ran in O(n²) on
// one oversized field — a hostile or compromised feed made a single item cost
// seconds of CPU, killing the whole Radar collection (all 8 sources) before
// its KV write. Each case below took 0.6–2 s before the fix; linear parsing
// takes a few ms. The 150 ms budget leaves room for a slow CI runner while
// still failing on the quadratic version. It counts this process's CPU time,
// not the wall clock: on a busy machine the wall clock also counts the time
// other processes run, and the test failed with nothing wrong in the parser.
test('hostile feed: an oversized tag head or title parses in linear time', () => {
  const link = 'https://a.example/1';
  const date = 'Thu, 29 Oct 2026 12:00:00 +0000';
  const cases = {
    'tag head with no "="': `<rss><channel><item ${'a'.repeat(65536)}><title>x</title><link>${link}</link><pubDate>${date}</pubDate></item></channel></rss>`,
    'title of unclosed tags': rss([{ title: `<![CDATA[${'<a'.repeat(32768)}]]>`, link }]),
    'title of unclosed comments': rss([{ title: `<![CDATA[${'<!--'.repeat(32768)}]]>`, link }]),
    'many 2 KB heads under the byte cap': `<rss><channel>${`<item ${'a'.repeat(2000)}><title>x</title><link>${link}</link><pubDate>${date}</pubDate></item>`.repeat(500)}</channel></rss>`,
  };
  for (const [name, xml] of Object.entries(cases)) {
    const start = process.cpuUsage();
    const items = parseFeed(xml, NOW);
    const { user, system } = process.cpuUsage(start);
    const ms = (user + system) / 1000;
    assert.ok(items.length >= 1, `${name}: the item is still parsed`);
    assert.ok(ms < 150, `${name}: took ${ms.toFixed(1)} ms`);
  }
});

test('title markup: comments and tags become spaces; an unclosed comment stays as text', () => {
  const items = parseFeed(rss([
    { title: '<![CDATA[Zero<!-- hidden -->day <b>in</b> X]]>', link: 'https://a.example/1' },
    { title: '<![CDATA[Patch <!-- never closed]]>', link: 'https://a.example/2' },
  ]), NOW);
  const byUrl = Object.fromEntries(items.map((it) => [it.u, it.t]));
  assert.equal(byUrl['https://a.example/1'], 'Zero day in X');
  assert.equal(byUrl['https://a.example/2'], 'Patch !-- never closed');
});

test('Atom link: a valueless attribute before rel/href does not hide them', () => {
  const xml = '<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>t</title>'
    + '<link hreflang rel="alternate" href="https://a.example/post"/>'
    + '<published>2026-10-29T12:00:00Z</published></entry></feed>';
  const [item] = parseFeed(xml, NOW);
  assert.equal(item.u, 'https://a.example/post');
});

test('title: truncated at MAX_TITLE_LEN; markup only (empty once cleaned) → item dropped', () => {
  const items = parseFeed(rss([
    { title: 'a'.repeat(MAX_TITLE_LEN), link: 'https://a.example/exact' },
    { title: 'a'.repeat(MAX_TITLE_LEN + 1), link: 'https://a.example/over' },
    { title: '&lt;b&gt;&lt;/b&gt;', link: 'https://a.example/empty' },
  ]), NOW);
  const byUrl = Object.fromEntries(items.map((it) => [it.u, it.t]));
  assert.equal(byUrl['https://a.example/exact'], 'a'.repeat(MAX_TITLE_LEN));
  assert.equal(byUrl['https://a.example/over'], `${'a'.repeat(MAX_TITLE_LEN - 1)}…`);
  assert.ok(!('https://a.example/empty' in byUrl));
});

test('links: https: only — javascript:, data:, http:, relative and with credentials are dropped', () => {
  const bad = [
    'javascript:alert(1)',
    ' JaVaScRiPt:alert(1)',
    'java&#x73;cript:alert(1)', // the entity is decoded before validating
    '<![CDATA[javascript:alert(document.domain)]]>',
    'data:text/html,&lt;script&gt;alert(1)&lt;/script&gt;',
    'http://insecure.example/post',
    '/relative/post',
    'https://user:pass@a.example/post',
  ];
  const items = parseFeed(rss([...bad.map((link) => ({ title: 'x', link })), { title: 'ok', link: 'https://a.example/ok' }]), NOW);
  assert.deepEqual(items.map((it) => it.u), ['https://a.example/ok']);
});

test('links outside the source domain are dropped (a compromised feed pointing at phishing)', () => {
  const links = [
    'https://a.example/ok',
    'https://dyn.a.example/sub', // subdomain, like CNCS's dyn.cncs.gov.pt
    'https://evil.example/post',
    'https://a.example.evil.example/post', // the source domain as a prefix
    'https://xa.example/post', // ends in "a.example" but is not a subdomain
  ];
  const xml = rss(links.map((link) => ({ title: 'x', link })));
  assert.deepEqual(parseFeed(xml, NOW, 10, 'a.example').map((it) => it.u).sort(),
    ['https://a.example/ok', 'https://dyn.a.example/sub']);
});

test('fetchSource: CNCS (feed on www., links on dyn.) passes; a link on another domain is dropped', async () => {
  const cncs = RADAR_SOURCES.find((s) => s.id === 'cncs');
  const items = await withFetch(async () => new Response(trimFeed(fixture('cncs.xml'), NOW)), () => fetchSource(cncs, { now: NOW }));
  assert.ok(items.length > 0 && items.every((it) => new URL(it.u).hostname === 'dyn.cncs.gov.pt'));
  const xml = rss([{ title: 'ok', link: 'https://www.ncsc.gov.uk/news/x' }, { title: 'bad', link: 'https://ncsc-gov.example/x' }]);
  const ncsc = RADAR_SOURCES.find((s) => s.id === 'ncsc-uk');
  const out = await withFetch(async () => new Response(xml), () => fetchSource(ncsc, { now: NOW }));
  assert.deepEqual(out.map((it) => it.t), ['ok']);
});

test('safeHttpsUrl: length at the exact limit (2048) passes, 2049 does not', () => {
  const base = 'https://a.example/';
  assert.equal(safeHttpsUrl(base + 'x'.repeat(2048 - base.length)), base + 'x'.repeat(2048 - base.length));
  assert.equal(safeHttpsUrl(base + 'x'.repeat(2049 - base.length)), null);
});

test('truncated XML: complete items stay, the cut one is dropped, nothing throws', () => {
  const full = rss([
    { title: 'one', link: 'https://a.example/1' },
    { title: 'two', link: 'https://a.example/2' },
    { title: '<![CDATA[three]]>', link: 'https://a.example/3' },
  ]);
  const cutInItem = full.slice(0, full.indexOf('https://a.example/3'));
  assert.deepEqual(parseFeed(cutInItem, NOW).map((it) => it.t).sort(), ['one', 'two']);
  const cutInCdata = full.slice(0, full.indexOf('three') + 2);
  assert.deepEqual(parseFeed(cutInCdata, NOW).map((it) => it.t).sort(), ['one', 'two']);
  assert.deepEqual(parseFeed('<rss><channel><item><title>x', NOW), []);
  assert.deepEqual(parseFeed('', NOW), []);
  assert.deepEqual(parseFeed(null, NOW), []);
});

test('an <item> inside CDATA (description) is not an item', () => {
  const xml = '<rss><channel><item><title>real</title><link>https://a.example/r</link>'
    + '<description><![CDATA[<item><title>fake</title><link>https://evil.example/</link></item></item>]]></description>'
    + '<pubDate>Thu, 29 Oct 2026 12:00:00 GMT</pubDate></item></channel></rss>';
  assert.deepEqual(parseFeed(xml, NOW).map((it) => it.u), ['https://a.example/r']);
});

test('huge feed: reading stops at the byte ceiling and cancels the rest of the body', async () => {
  const chunk = new TextEncoder().encode('x'.repeat(64 * 1024));
  let pulled = 0;
  let cancelled = false;
  const body = new ReadableStream({
    pull(controller) {
      pulled++;
      controller.enqueue(chunk); // endless body
    },
    cancel() { cancelled = true; },
  });
  const text = await readCapped(new Response(body), 1024 * 1024);
  assert.equal(text.length, 1024 * 1024);
  assert.ok(cancelled);
  assert.ok(pulled <= 1024 * 1024 / chunk.length + 2, `pulled ${pulled} chunks`);
});

test('huge feed: thousands of valid items → only the `limit` most recent', () => {
  const items = Array.from({ length: 5000 }, (_, i) => ({
    title: `n${i}`,
    link: `https://a.example/${i}`,
    date: new Date(Date.parse('2026-01-01T00:00:00Z') + i * 60_000).toUTCString(),
  }));
  const out = parseFeed(rss(items), NOW);
  assert.equal(out.length, MAX_ITEMS_PER_SOURCE);
  // MAX_PARSE_ITEMS (2000) read: the most recent one seen is n1999
  assert.equal(out[0].t, 'n1999');
});

test('future date: accepted up to FUTURE_SKEW_MS, 1 s later the item is dropped', () => {
  const at = (ms) => new Date(ms).toUTCString();
  const items = parseFeed(rss([
    { title: 'edge', link: 'https://a.example/edge', date: at(NOW + FUTURE_SKEW_MS) },
    { title: 'future', link: 'https://a.example/future', date: at(NOW + FUTURE_SKEW_MS + 1000) },
    { title: 'far', link: 'https://a.example/far', date: 'Fri, 01 Jan 2100 00:00:00 GMT' },
  ]), NOW);
  assert.deepEqual(items.map((it) => it.t), ['edge']);
  assert.equal(parseFeedDate('2100-01-01T00:00:00Z', NOW), null);
});

test('invalid dates are dropped: junk, 31 February, unknown zone, hour 24', () => {
  for (const s of ['yesterday', '', '31 Feb 2026 10:00:00 GMT', 'Thu, 29 Oct 2026 10:00:00 XYZ', 'Thu, 29 Oct 2026 24:00:00 GMT', '2026-02-30T00:00:00Z']) {
    assert.equal(parseFeedDate(s, NOW), null, s);
  }
  assert.equal(parseRfc822('29 Oct 2026 10:00 GMT'), Date.parse('2026-10-29T10:00:00Z')); // no weekday and no seconds
  assert.equal(parseFeed(rss([{ title: 'x', link: 'https://a.example/', date: 'soon' }]), NOW).length, 0);
});

test('decodeEntities: CNCS accents, numeric ones, and invalid code points → U+FFFD', () => {
  assert.equal(decodeEntities('Eleva&ccedil;&atilde;o &#233;&#xE9; &bogus;'), 'Elevação éé &bogus;');
  assert.equal(decodeEntities('&#0;&#xD800;&#x110000;'), '���');
});

// ---------- aggregation ----------

test('buildRadar: the source that publishes least keeps its items when every source is full', () => {
  const results = RADAR_SOURCES.map((src, i) => Array.from({ length: MAX_ITEMS_PER_SOURCE }, (_, j) => ({
    t: 'x', u: `https://a.example/${src.id}/${j}`, d: NOW - i * 86400_000 - j,
  })));
  const doc = buildRadar(RADAR_SOURCES, results, NOW);
  const last = RADAR_SOURCES.at(-1).id;
  assert.equal(doc.items.filter((it) => it.s === last).length, MAX_ITEMS_PER_SOURCE);
});

test('buildRadar: sorts, deduplicates by URL across sources and cuts per source and overall', () => {
  const sources = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, name: `S${i}`, type: i < 5 ? 'alert' : 'news', lang: 'en' }));
  const results = sources.map((src, i) => Array.from({ length: 15 }, (_, j) => ({
    t: `${src.id}-${j}`, u: `https://a.example/${src.id}/${j}`, d: NOW - (j * 10 + i) * 60_000,
  })));
  results[1][0] = { t: 'dup', u: 'https://a.example/s0/0', d: NOW - 1 }; // same URL as s0, older
  results[2] = null;
  const doc = buildRadar(sources, results, NOW);
  assert.equal(doc.generated, new Date(NOW).toISOString());
  assert.equal(doc.items.length, MAX_ITEMS);
  assert.ok(doc.items.every((it, i, a) => i === 0 || a[i - 1].d >= it.d));
  assert.equal(doc.items.filter((it) => it.u === 'https://a.example/s0/0').length, 1);
  assert.equal(doc.items.find((it) => it.u === 'https://a.example/s0/0').s, 's0'); // ficou a mais recente
  for (const src of sources) assert.ok(doc.items.filter((it) => it.s === src.id).length <= MAX_ITEMS_PER_SOURCE);
  assert.deepEqual(doc.sources[2], { id: 's2', name: 'S2', type: 'alert', lang: 'en', ok: false, err: 'fetch_failed', since: new Date(NOW).toISOString() });
  assert.equal(doc.sources[0].ok, true);
});

test('buildRadar: a source that is down keeps its previous items (revalidated) with ok:false', () => {
  const sources = [{ id: 'a', name: 'A', type: 'alert', lang: 'pt' }, { id: 'b', name: 'B', type: 'news', lang: 'en' }];
  const prev = {
    items: [
      { t: 'old a', u: 'https://a.example/old', s: 'a', d: '2026-10-28T00:00:00.000Z' },
      { t: 'tampered', u: 'javascript:alert(1)', s: 'a', d: '2026-10-28T00:00:00.000Z' },
      { t: 'old b', u: 'https://b.example/old', s: 'b', d: '2026-10-28T00:00:00.000Z' },
    ],
  };
  const doc = buildRadar(sources, [null, [{ t: 'new b', u: 'https://b.example/new', d: NOW - 1000 }]], NOW, prev);
  assert.deepEqual(doc.items.map((it) => it.t), ['new b', 'old a']);
  assert.deepEqual(doc.sources.map((s) => s.ok), [false, true]);
});

test('collectRadar: one source erroring, another with a 500 and another hanging do not take down the rest', async () => {
  const sources = [
    { id: 'ok', name: 'OK', type: 'news', lang: 'en', format: 'xml', url: 'https://ok.example/feed' },
    { id: 'boom', name: 'Boom', type: 'news', lang: 'en', format: 'xml', url: 'https://boom.example/feed' },
    { id: 'err', name: 'Err', type: 'alert', lang: 'en', format: 'xml', url: 'https://err.example/feed' },
    { id: 'hang', name: 'Hang', type: 'alert', lang: 'en', format: 'xml', url: 'https://hang.example/feed' },
  ];
  const doc = await withFetch(async (url, init) => {
    const host = new URL(url).hostname;
    if (host === 'ok.example') return new Response(rss([{ title: 'fine', link: 'https://ok.example/1' }]));
    if (host === 'boom.example') throw new TypeError('network down');
    if (host === 'err.example') return new Response('nope', { status: 500 });
    // hangs until the source's timeout aborts the request (AbortSignal.timeout's
    // timer doesn't hold Node's event loop open — this one does)
    return new Promise((_, reject) => {
      const keepAlive = setTimeout(() => {}, 5000);
      init.signal.addEventListener('abort', () => { clearTimeout(keepAlive); reject(init.signal.reason); });
    });
  }, () => collectRadar(sources, { now: NOW, timeoutMs: 20 }));
  assert.deepEqual(doc.sources.map((s) => [s.id, s.ok, s.err]),
    [['ok', true, undefined], ['boom', false, 'fetch_failed'], ['err', false, 'http_500'], ['hang', false, 'timeout']]);
  assert.deepEqual(doc.items.map((it) => [it.s, it.t]), [['ok', 'fine']]);
});

// The public document says why a source is down, from a fixed vocabulary:
// the raw error message never reaches it.
test('collectRadar: the down reason is a fixed code, never the raw message', async () => {
  const sources = [
    { id: 'blocked', name: 'B', type: 'alert', lang: 'pt', format: 'xml', url: 'https://blocked.example/feed' },
    { id: 'moved', name: 'M', type: 'news', lang: 'en', format: 'xml', url: 'https://moved.example/feed' },
    { id: 'odd', name: 'O', type: 'news', lang: 'en', format: 'xml', url: 'https://odd.example/feed' },
    { id: 'empty', name: 'E', type: 'news', lang: 'en', format: 'xml', url: 'https://empty.example/feed' },
  ];
  const doc = await withFetch(async (url) => {
    const host = new URL(url).hostname;
    if (host === 'blocked.example') return new Response('', { status: 513 });
    if (host === 'moved.example') return new Response(null, { status: 301, headers: { location: 'https://x.example/' } });
    if (host === 'odd.example') throw new Error('radar_status_4033 <script>');
    return new Response(rss([]));
  }, () => collectRadar(sources, { now: NOW }));
  assert.deepEqual(doc.sources.map((s) => s.err), ['http_513', 'http_301', 'fetch_failed', 'no_items']);
});

test('buildRadar: `since` is kept while a source stays down and dropped once it is back', () => {
  const sources = [
    { id: 'still', name: 'S', type: 'alert', lang: 'pt' },
    { id: 'fresh', name: 'F', type: 'alert', lang: 'pt' },
    { id: 'back', name: 'B', type: 'news', lang: 'en' },
    { id: 'clock', name: 'C', type: 'news', lang: 'en' },
  ];
  const before = new Date(NOW - 5 * 86400_000).toISOString();
  const prev = {
    sources: [
      { id: 'still', ok: false, err: 'http_513', since: before },
      { id: 'fresh', ok: true },
      { id: 'back', ok: false, err: 'http_403', since: before },
      { id: 'clock', ok: false, err: 'timeout', since: new Date(NOW + 1).toISOString() }, // from the future: not trusted
    ],
    items: [],
  };
  const up = [{ t: 'x', u: 'https://b.example/1', d: NOW - 1000 }];
  const doc = buildRadar(sources, [null, null, up, null], NOW, prev);
  const nowIso = new Date(NOW).toISOString();
  assert.deepEqual(doc.sources.map((s) => [s.id, s.ok, s.since]),
    [['still', false, before], ['fresh', false, nowIso], ['back', true, undefined], ['clock', false, nowIso]]);
  assert.equal(doc.sources[2].err, undefined);
});

test('fetchSource: does not follow redirects (3xx = source down) and sends an honest UA', async () => {
  let init;
  await withFetch(async (_url, i) => { init = i; return new Response(rss([])); },
    () => fetchSource(RADAR_SOURCES[1], { now: NOW }));
  // 'manual', not 'error': workerd rejects 'error', which took down every source.
  assert.equal(init.redirect, 'manual');
  await withFetch(async () => new Response(null, { status: 301, headers: { location: 'https://evil.example/feed' } }),
    () => assert.rejects(fetchSource(RADAR_SOURCES[1], { now: NOW }), /radar_status_301/));
  assert.match(init.headers['user-agent'], /^personal-site-worker \(radar/);
});

test('RADAR_SOURCES: https only, unique ids, alert/news types, relayed sources read the relay branch', () => {
  assert.equal(new Set(RADAR_SOURCES.map((s) => s.id)).size, RADAR_SOURCES.length);
  for (const s of RADAR_SOURCES) {
    assert.equal(safeHttpsUrl(s.url), s.url);
    assert.ok(s.type === 'alert' || s.type === 'news');
    // A relayed source must pin its links: the relay host is not the publisher.
    if (s.relay) {
      assert.equal(safeHttpsUrl(s.relay.url), s.relay.url);
      assert.ok(s.url.startsWith(RELAY_BASE) && s.linkHost);
    }
  }
});

// ---------- relay (ops-radar-relay.yml) ----------

test('trimFeed: the real CNCS feed (oldest first) comes out as its newest items, same title/link/date', () => {
  const full = fixture('cncs.xml');
  const out = trimFeed(full, NOW, 3);
  assert.deepEqual(parseFeed(out, NOW, 50), parseFeed(full, NOW, 3));
  assert.equal(parseFeed(out, NOW, 50).length, 3);
  assert.ok(out.length < full.length / 2);
});

test('trimFeed: drops items without a valid date, title or link; null when none is left or not a string', () => {
  const xml = `<rss><channel>
    <item><title>no date</title><link>https://a.example/1</link></item>
    <item><title>future</title><link>https://a.example/2</link><pubDate>Fri, 30 Oct 2026 02:00:00 +0000</pubDate></item>
    <item><link>https://a.example/3</link><pubDate>Thu, 29 Oct 2026 12:00:00 +0000</pubDate></item>
    <item><title>no link</title><pubDate>Thu, 29 Oct 2026 12:00:00 +0000</pubDate></item>
    <item><title>dc</title><link>https://a.example/5</link><dc:date>2026-10-29T10:00:00Z</dc:date></item>
  </channel></rss>`;
  assert.deepEqual(parseFeed(trimFeed(xml, NOW), NOW).map((it) => it.t), ['dc']);
  assert.equal(trimFeed(rss([]), NOW), null);
  assert.equal(trimFeed('<html>blocked</html>', NOW), null);
  assert.equal(trimFeed(undefined, NOW), null);
});

test('trimFeed: a link hidden in a CDATA title stays text, it does not become the item link', () => {
  const xml = rss([{ title: '<![CDATA[x</title><link>https://evil.example/</link><title>]]>', link: 'https://a.example/1' }]);
  assert.deepEqual(parseFeed(trimFeed(xml, NOW), NOW).map((it) => it.u), ['https://a.example/1']);
});

// A stopped relay leaves its last copy on the branch: it has to show as down.
test('fetchSource: a relayed copy is down past RELAY_MAX_AGE_MS, or without a stamp', async () => {
  const cncs = RADAR_SOURCES.find((s) => s.relay);
  const read = (body, now) => withFetch(async () => new Response(body), () => fetchSource(cncs, { now }));
  const copy = trimFeed(fixture('cncs.xml'), NOW, 3); // NOW is midnight UTC: the stamp is NOW itself
  assert.equal((await read(copy, NOW + RELAY_MAX_AGE_MS)).length, 3);
  await assert.rejects(read(copy, NOW + RELAY_MAX_AGE_MS + 1), /radar_relay_stale/);
  await assert.rejects(read(copy.replace(/<lastBuildDate>.*\n/, ''), NOW), /radar_relay_stale/);
  const doc = await withFetch(async () => new Response(copy), () => collectRadar([cncs], { now: NOW + 3 * RELAY_MAX_AGE_MS }));
  assert.deepEqual([doc.sources[0].ok, doc.sources[0].err], [false, 'stale']);
});

// ---------- route and cron ----------

function fakeKV() {
  const store = new Map();
  const opts = new Map();
  return {
    store,
    opts,
    async get(key, type) {
      const v = store.get(key);
      if (v === undefined) return null;
      return type === 'json' ? JSON.parse(v) : v;
    },
    async put(key, value, o) { store.set(key, value); opts.set(key, o); },
    async delete(key) { store.delete(key); },
  };
}

function fakeRequest(path) {
  return { url: `https://danielmala.co${path}`, method: 'GET', headers: { get: () => null }, cf: {} };
}

async function run(fn) {
  const tasks = [];
  const ctx = { waitUntil: (p) => tasks.push(p) };
  const out = await fn(ctx);
  await Promise.allSettled(tasks);
  return out;
}

test('/api/radar: serves the KV document without ever fetching feeds', async () => {
  const env = { KV: fakeKV() };
  const doc = { generated: '2026-10-29T23:30:00.000Z', sources: [], items: [{ t: 'x', u: 'https://a.example/', s: 'cncs', d: '2026-10-29T00:00:00.000Z' }] };
  env.KV.store.set('radar:feed', JSON.stringify(doc));
  let fetched = 0;
  const res = await withFetch(async () => { fetched++; throw new Error('no network'); },
    () => run((ctx) => worker.fetch(fakeRequest('/api/radar'), env, ctx)));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), doc);
  assert.equal(res.headers.get('cache-control'), 'public, max-age=1800');
  assert.equal(fetched, 0);
});

test('/api/radar: no document in KV (the cron has not run yet) → empty shape, not 502', async () => {
  const res = await run((ctx) => worker.fetch(fakeRequest('/api/radar'), { KV: fakeKV() }, ctx));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { generated: null, sources: [], items: [] });
});

// Radar's cron, exactly as in wrangler.toml: this exact string is how
// scheduled() tells Radar's collection apart from the caches' */30 tick.
const CRONS = JSON.parse(readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8').match(/^crons = (\[.*\])$/m)[1]);
const RADAR_TICK = { cron: CRONS.find((c) => c !== '*/30 * * * *') };

const RADAR_HOSTS = new Set(RADAR_SOURCES.map((s) => new URL(s.url).hostname));
const BY_HOST = {
  'cert.europa.eu': fixture('cert-eu.xml'),
  'www.darkreading.com': fixture('darkreading.xml'),
  'www.cisa.gov': fixture('cisa-kev.json'),
};
async function feedsFetch(url) {
  const body = BY_HOST[new URL(url).hostname];
  return body ? new Response(body) : new Response('gone', { status: 404 });
}

test('Radar cron: collects the sources and stores a normalised radar:feed, with expiry', async () => {
  const env = { KV: fakeKV() };
  env.KV.store.set('radar:feed', JSON.stringify({ generated: '2026-10-01T00:00:00.000Z', sources: [], items: [] }));
  await withFetch(feedsFetch, () => run((ctx) => worker.scheduled(RADAR_TICK, env, ctx)));
  const doc = JSON.parse(env.KV.store.get('radar:feed'));
  assert.equal(env.KV.opts.get('radar:feed').expirationTtl, 7 * 86400);
  assert.deepEqual(Object.keys(doc).sort(), ['generated', 'items', 'sources']);
  assert.deepEqual(doc.sources.filter((s) => s.ok).map((s) => s.id).sort(), ['cert-eu', 'cisa-kev', 'darkreading']);
  assert.equal(doc.sources.length, RADAR_SOURCES.length);
  assert.ok(doc.items.length > 0 && doc.items.every((it) => it.u.startsWith('https://') && typeof it.t === 'string'));
  assert.ok(doc.items.every((it, i, a) => i === 0 || a[i - 1].d >= it.d));
});

// Also without a document: collecting here would add CNCS's parse to the
// */30 warm-ups in the same invocation (10 ms of CPU on the Free plan).
for (const [label, stored] of [
  ['with Radar already collected', JSON.stringify({ generated: '2026-10-29T18:13:00.000Z', sources: [], items: [] })],
  ['without a Radar document', undefined],
]) {
  test(`*/30 tick ${label}: fetches no feed and does not write radar:feed`, async () => {
    const env = { KV: fakeKV() };
    if (stored) env.KV.store.set('radar:feed', stored);
    const hosts = [];
    await withFetch(async (url) => { hosts.push(new URL(url).hostname); return feedsFetch(url); },
      () => run((ctx) => worker.scheduled({ cron: '*/30 * * * *' }, env, ctx)));
    assert.deepEqual(hosts.filter((h) => RADAR_HOSTS.has(h)), []);
    assert.equal(env.KV.store.get('radar:feed'), stored);
  });
}

test('Radar cron: does not run the */30 work (CPU in a separate invocation)', async () => {
  const env = { KV: fakeKV() };
  env.KV.store.set('radar:feed', JSON.stringify({ generated: null, sources: [], items: [] }));
  const hosts = [];
  await withFetch(async (url) => { hosts.push(new URL(url).hostname); return feedsFetch(url); },
    () => run((ctx) => worker.scheduled(RADAR_TICK, env, ctx)));
  assert.deepEqual(hosts.filter((h) => !RADAR_HOSTS.has(h)), []); // no crt.sh and no GraphQL
});
