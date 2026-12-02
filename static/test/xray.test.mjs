// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeResources, chunkBytes, formatBytes } from '../src/scripts/xray.js';

const O = 'https://danielmala.co';
// Entradas como as que a página /este-site/ produz (nomes e tipos reais).
const entries = [
  { entryType: 'navigation', name: `${O}/este-site/`, initiatorType: 'navigation', transferSize: 8300, encodedBodySize: 8000 },
  { entryType: 'resource', name: `${O}/_astro/BaseLayout.DpYkk3Iu.css`, initiatorType: 'link', transferSize: 12800, encodedBodySize: 12500 },
  { entryType: 'resource', name: `${O}/_astro/RequestPath.astro_astro_type_script_index_0_lang.DF4g_VGG.js`, initiatorType: 'script', transferSize: 2600, encodedBodySize: 2300 },
  { entryType: 'resource', name: `${O}/_astro/request-path-anim.CyDGbwz7.js`, initiatorType: 'script', transferSize: 0, encodedBodySize: 20206 },
  { entryType: 'resource', name: `${O}/api/mirror`, initiatorType: 'fetch', transferSize: 900, encodedBodySize: 600 },
  { entryType: 'resource', name: `${O}/video/ci-pipeline.mp4`, initiatorType: 'video', transferSize: 111400, encodedBodySize: 111119 },
  { entryType: 'resource', name: 'blob:https://danielmala.co/8a1f', initiatorType: 'img', transferSize: 0, encodedBodySize: 0 },
];

test('summarizeResources: soma por tipo, conta a cache e não há terceiros', () => {
  const r = summarizeResources(entries, O);
  assert.equal(r.count, 6, 'blob: não é um pedido de rede');
  assert.equal(r.cachedCount, 1);
  assert.equal(r.bytes, 8300 + 12800 + 2600 + 20206 + 900 + 111400);
  assert.deepEqual(r.byType, { doc: 8300, js: 2600 + 20206, css: 12800, img: 0, media: 111400, data: 900, font: 0, other: 0 });
  assert.deepEqual(r.thirdParty, []);
});

test('summarizeResources: uma origem estranha aparece como terceiro', () => {
  const r = summarizeResources([...entries, { entryType: 'resource', name: 'https://cdn.jsdelivr.net/npm/gsap@3/dist/gsap.min.js', initiatorType: 'script', transferSize: 30000 }], O);
  assert.deepEqual(r.thirdParty, ['https://cdn.jsdelivr.net']);
});

test('summarizeResources: entradas malformadas são ignoradas', () => {
  const r = summarizeResources([null, {}, { name: 'not a url' }, { name: 42 }], O);
  assert.deepEqual([r.count, r.bytes, r.thirdParty], [0, 0, []]);
  assert.equal(summarizeResources(undefined, O).count, 0);
});

test('chunkBytes: casa pelo nome do chunk antes do hash, não por prefixo solto', () => {
  assert.equal(chunkBytes(entries, ['request-path-anim']), 20206);
  // "RequestPath.astro_…" não é o chunk "request-path-anim", nem "request"
  assert.equal(chunkBytes(entries, ['request']), null);
  assert.equal(chunkBytes(entries, ['site-map-scene', 'three']), null);
  assert.equal(chunkBytes(entries, ['/video/ci-pipeline.mp4']), 111400);
  assert.equal(chunkBytes(entries, ['/video/ci-pipeline']), null);
});

test('formatBytes: KB com uma casa abaixo de 10 KB, MB a partir de 1 MiB', () => {
  assert.equal(formatBytes(2600, 'pt-PT'), '2,5 KB');
  assert.equal(formatBytes(20206, 'en-GB'), '20 KB');
  assert.equal(formatBytes(1024 * 1024, 'en-GB'), '1 MB');
  assert.equal(formatBytes(0, 'en-GB'), '0 KB');
});

test('dataRequests: só fetch/XHR/beacon, com o caminho exato e por ordem', async () => {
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
