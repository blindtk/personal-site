// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeResources, chunkBytes, formatBytes, summarizeBlocked, inlineSource } from '../src/scripts/xray.js';

const O = 'https://danielmala.co';
// Entries like the ones the /este-site/ page produces (real names and types).
const entries = [
  { entryType: 'navigation', name: `${O}/este-site/`, initiatorType: 'navigation', transferSize: 8300, encodedBodySize: 8000 },
  { entryType: 'resource', name: `${O}/_astro/BaseLayout.DpYkk3Iu.css`, initiatorType: 'link', transferSize: 12800, encodedBodySize: 12500 },
  { entryType: 'resource', name: `${O}/_astro/RequestPath.astro_astro_type_script_index_0_lang.DF4g_VGG.js`, initiatorType: 'script', transferSize: 2600, encodedBodySize: 2300 },
  { entryType: 'resource', name: `${O}/_astro/request-path-anim.CyDGbwz7.js`, initiatorType: 'script', transferSize: 0, encodedBodySize: 20206 },
  { entryType: 'resource', name: `${O}/api/mirror`, initiatorType: 'fetch', transferSize: 900, encodedBodySize: 600 },
  { entryType: 'resource', name: `${O}/video/ci-pipeline.mp4`, initiatorType: 'video', transferSize: 111400, encodedBodySize: 111119 },
  { entryType: 'resource', name: 'blob:https://danielmala.co/8a1f', initiatorType: 'img', transferSize: 0, encodedBodySize: 0 },
];

test('summarizeResources: sums per type, counts the cache and there are no third parties', () => {
  const r = summarizeResources(entries, O);
  assert.equal(r.count, 6, 'blob: is not a network request');
  assert.equal(r.cachedCount, 1);
  assert.equal(r.bytes, 8300 + 12800 + 2600 + 20206 + 900 + 111400);
  assert.deepEqual(r.byType, { doc: 8300, js: 2600 + 20206, css: 12800, img: 0, media: 111400, data: 900, font: 0, other: 0 });
  assert.deepEqual(r.thirdParty, []);
});

test('summarizeResources: a foreign origin shows up as a third party', () => {
  const r = summarizeResources([...entries, { entryType: 'resource', name: 'https://cdn.jsdelivr.net/npm/gsap@3/dist/gsap.min.js', initiatorType: 'script', transferSize: 30000 }], O);
  assert.deepEqual(r.thirdParty, ['https://cdn.jsdelivr.net']);
});

test('summarizeResources: malformed entries are ignored', () => {
  const r = summarizeResources([null, {}, { name: 'not a url' }, { name: 42 }], O);
  assert.deepEqual([r.count, r.bytes, r.thirdParty], [0, 0, []]);
  assert.equal(summarizeResources(undefined, O).count, 0);
});

test('chunkBytes: matches the chunk name before the hash, not a loose prefix', () => {
  assert.equal(chunkBytes(entries, ['request-path-anim']), 20206);
  // "RequestPath.astro_…" is not the "request-path-anim" chunk, nor "request"
  assert.equal(chunkBytes(entries, ['request']), null);
  assert.equal(chunkBytes(entries, ['site-map-scene', 'three']), null);
  assert.equal(chunkBytes(entries, ['/video/ci-pipeline.mp4']), 111400);
  assert.equal(chunkBytes(entries, ['/video/ci-pipeline']), null);
});

test('summarizeResources: a modulepreload is JS and an icon is an image, though both report "link"', () => {
  const r = summarizeResources([
    { entryType: 'resource', name: `${O}/_astro/three.module.BRW3EwmM.js`, initiatorType: 'link', transferSize: 600000 },
    { entryType: 'resource', name: `${O}/favicon.svg`, initiatorType: 'link', transferSize: 500 },
  ], O);
  assert.deepEqual([r.byType.js, r.byType.img, r.byType.css], [600000, 500, 0]);
});

test('chunkBytes: a 304 counts the file size, not the few bytes that travelled', () => {
  assert.equal(chunkBytes([{ name: `${O}/_astro/three.module.x.js`, transferSize: 300, encodedBodySize: 150000 }], ['three.module']), 150000);
});

test('summarizeBlocked: groups repeats and never shows a full URL', () => {
  assert.deepEqual(summarizeBlocked([
    { directive: 'script-src-elem', blocked: 'inline' },
    { directive: 'connect-src', blocked: 'https://evil.example/c?email=a@b.pt' },
    { directive: 'connect-src', blocked: 'https://evil.example/d' },
    { directive: 'img-src', blocked: 'data:image/png;base64,AAAA' },
    { directive: 'img-src', blocked: 'https://' },
    null,
  ]), [
    { directive: 'connect-src', what: 'evil.example', n: 2 },
    { directive: 'script-src-elem', what: 'inline', n: 1 },
    { directive: 'img-src', what: 'data:', n: 1 },
    { directive: 'img-src', what: '?', n: 1 },
    { directive: '?', what: '?', n: 1 },
  ]);
  assert.deepEqual(summarizeBlocked(undefined), []);
});

test('inlineSource: names Cloudflare only when its script is on the page', () => {
  const inline = [{ directive: 'script-src-elem', what: 'inline', n: 1 }];
  assert.equal(inlineSource(inline, ["a.src='/cdn-cgi/challenge-platform/scripts/jsd/main.js'"]), 'cloudflare');
  assert.equal(inlineSource(inline, ['ext()']), 'unknown');
  assert.equal(inlineSource([{ directive: 'style-src-elem', what: 'inline', n: 1 }], ['/cdn-cgi/']), null);
  assert.equal(inlineSource([], ['/cdn-cgi/']), null);
});

test('formatBytes: KB with one decimal below 10 KB, MB from 1 MiB', () => {
  assert.equal(formatBytes(2600, 'pt-PT'), '2,5 KB');
  assert.equal(formatBytes(20206, 'en-GB'), '20 KB');
  assert.equal(formatBytes(1024 * 1024, 'en-GB'), '1 MB');
  assert.equal(formatBytes(0, 'en-GB'), '0 KB');
});

test('dataRequests: only fetch/XHR/beacon, with the exact path and in order', async () => {
  const { dataRequests } = await import('../src/scripts/xray.js');
  const r = dataRequests([
    { name: `${O}/_astro/PwnedCheck.astro_astro_type_script_index_0_lang.x.js`, initiatorType: 'script', startTime: 10 },
    { name: `${O}/api/pwned-range/5BAA6`, initiatorType: 'fetch', startTime: 900 },
    { name: `${O}/api/vitals`, initiatorType: 'beacon', startTime: 400 },
    { name: 'https://evil.example/x', initiatorType: 'xmlhttprequest', startTime: 950 },
    { name: `${O}/video/ci-pipeline.mp4`, initiatorType: 'video', startTime: 20 },
  ], O);
  assert.deepEqual(r, [
    { path: '/api/vitals', initiator: 'beacon', sameOrigin: true },
    { path: '/api/pwned-range/5BAA6', initiator: 'fetch', sameOrigin: true },
    { path: '/x', initiator: 'xmlhttprequest', sameOrigin: false },
  ]);
  assert.deepEqual(dataRequests(null, O), []);
});
