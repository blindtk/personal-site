// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { servedCommit, servesCommit } from '../../.github/scripts/lib/deploy.mjs';

// After a push, verify-headers checks production only once this says the new
// build is live: a wrong "yes" checks the previous deploy and calls it green.

const SHA = 'e342733eba11fce756fb1e361c382d68fa00c3e3';
const page = (commit) => `<div class="boot" data-lang="pt" data-commit="${commit}" data-built="x">`;

test('servesCommit: the abbreviated commit of the same build, at any length git picks', () => {
  assert.equal(servesCommit(page(SHA.slice(0, 7)), SHA), true);
  assert.equal(servesCommit(page(SHA.slice(0, 9)), SHA), true);
  assert.equal(servesCommit(page(SHA), SHA), true);
});

test('servesCommit: the previous deploy, a build without git or a block page is not the new build', () => {
  assert.equal(servesCommit(page('43eb5ad'), SHA), false);
  assert.equal(servesCommit(page('unknown'), SHA), false);
  assert.equal(servesCommit(page(''), SHA), false); // '' is a prefix of every SHA
  assert.equal(servesCommit(page(SHA.slice(0, 6)), SHA), false); // shorter than git ever prints
  assert.equal(servesCommit('<title>Just a moment...</title>', SHA), false);
});

test('servesCommit: an expected value that is not a full SHA never matches', () => {
  assert.equal(servesCommit(page('e342733'), ''), false);
  assert.equal(servesCommit(page('e342733'), 'e342733'), false);
});

test('the home page still carries the attribute servedCommit reads', () => {
  const src = readFileSync(new URL('../src/components/site/BootSequence.astro', import.meta.url), 'utf8');
  assert.match(src, /\sdata-commit=\{BUILD_INFO\.commit\}/);
  assert.equal(servedCommit(page('e342733')), 'e342733');
});
