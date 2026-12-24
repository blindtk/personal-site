// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseExpectedHash } from '../src/scripts/hash-verify.js';

// FIPS 180-4, SHA-256("abc")
const SHA256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
// RFC 1321, MD5("abc")
const MD5 = '900150983cd24fb0d6963f7d28e17f72';

test('parseExpectedHash: the forms sha256sum, BSD and registries print', () => {
  assert.equal(parseExpectedHash(`  ${SHA256.toUpperCase()}\n`), SHA256);
  assert.equal(parseExpectedHash(`${SHA256}  debian.iso`), SHA256);
  assert.equal(parseExpectedHash(`${SHA256} *${MD5}.iso`), SHA256);
  assert.equal(parseExpectedHash(`SHA256 (${MD5}.iso) = ${SHA256}`), SHA256);
  assert.equal(parseExpectedHash(`sha256:${SHA256}`), SHA256);
  assert.equal(parseExpectedHash(MD5), MD5);
});

test('parseExpectedHash: a truncated or overlong hash is not trimmed into a valid one', () => {
  assert.equal(parseExpectedHash(SHA256.slice(1)), SHA256.slice(1));
  assert.equal(parseExpectedHash(`${SHA256}0`), `${SHA256}0`);
  assert.equal(parseExpectedHash('not a hash'), 'not a hash');
  assert.equal(parseExpectedHash(''), '');
});
