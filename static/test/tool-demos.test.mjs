// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { demoLines } from '../src/scripts/tool-demos.js';
import { TOOLS_SLUGS } from './fixtures/tool-slugs.mjs';

const csp = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8')
  .split('\n').find((l) => l.trim().startsWith('Content-Security-Policy:'))
  .split('Content-Security-Policy:')[1].trim();
const text = (lines) => lines.map((l) => l.text).join(' | ');

test('demoLines: vetores conhecidos (RFC 1321, HIBP, /26, IDN)', async () => {
  assert.equal(text(await demoLines('hashes')), 'md5("abc") | 90015098…7f72');
  assert.equal(text(await demoLines('pwned', { words: { sends: 'envia', keeps: 'guarda' } })), 'sha1("password") | envia 5BAA6 · guarda 35');
  assert.equal(text(await demoLines('subnets')), '192.168.10.0/26 | 62 hosts · 192.168.10.1–.62');
  assert.equal(text(await demoLines('link-game', { words: { homograph: 'homógrafo' } })), 'xn--pypal-4ve.com | pаypal.com · homógrafo');
  assert.equal(text(await demoLines('exif')), 'GPS 41°9′28″N 8°37′45″W | 41.1579, -8.6291');
});

test('demoLines: a CSP deste site analisada pela ferramenta tem nota A', async () => {
  const lines = await demoLines('csp', { csp });
  assert.match(lines[1].text, /^A · 0 bad · 0 warn$/);
  assert.equal(lines[1].tone, 'ok');
  assert.equal(await demoLines('csp', {}), null);
});

test('demoLines: autenticação falhada é marcada como má, não como ok', async () => {
  const lines = await demoLines('email-headers');
  assert.equal(lines[1].text, 'spf=pass dkim=fail dmarc=fail');
  assert.equal(lines[1].tone, 'bad');
});

test('demoLines: o gerador dá 16 caracteres do conjunto completo e 104 bits', async () => {
  const [pw, bits] = await demoLines('passwords');
  assert.equal(pw.text.length, 16);
  assert.equal(bits.text, '104 bits');
});

test('demoLines: línguas anunciadas filtradas; sem dados não há demo', async () => {
  assert.equal(text(await demoLines('mirror', { languages: ['pt-PT', 'en-GB', '<x>', 'en', 'fr'] })), 'accept-language | pt-PT, en-GB, en');
  assert.equal(await demoLines('mirror', { languages: [] }), null);
  assert.equal(await demoLines('nope'), null);
});

test('demoLines: cada ferramenta do índice tem demo', async () => {
  for (const slug of TOOLS_SLUGS) {
    const lines = await demoLines(slug, { csp, languages: ['pt-PT'] });
    assert.ok(Array.isArray(lines) && lines.length === 2, slug);
  }
});
