// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base64Encode, base64Decode, urlEncode, urlDecode, hexEncode, hexDecode, codecs } from '../src/scripts/encoding.js';

// Official RFC 4648 test vectors, section 10 ("foobar" family).
test('base64: RFC 4648 test vectors', () => {
  assert.equal(base64Encode(''), '');
  assert.equal(base64Encode('f'), 'Zg==');
  assert.equal(base64Encode('fo'), 'Zm8=');
  assert.equal(base64Encode('foo'), 'Zm9v');
  assert.equal(base64Encode('foob'), 'Zm9vYg==');
  assert.equal(base64Encode('fooba'), 'Zm9vYmE=');
  assert.equal(base64Encode('foobar'), 'Zm9vYmFy');
});

test('base64: UTF-8 round-trip (accents and multi-byte emoji)', () => {
  assert.equal(base64Encode('café'), 'Y2Fmw6k=');
  assert.equal(base64Decode('Y2Fmw6k='), 'café');
  const emoji = 'round trip ok 🎉';
  assert.equal(base64Decode(base64Encode(emoji)), emoji);
});

test('base64Decode: invalid UTF-8 rejected (fatal: true)', () => {
  // 0xFF alone is not a valid UTF-8 sequence
  assert.throws(() => base64Decode(btoa('\xFF')));
});

test('url: encode/decode via encodeURIComponent, decode treats "+" as a space', () => {
  assert.equal(urlEncode('a b/c?d=1'), 'a%20b%2Fc%3Fd%3D1');
  assert.equal(urlDecode('a%20b%2Fc%3Fd%3D1'), 'a b/c?d=1');
  // "+" as a space (application/x-www-form-urlencoded), not produced by
  // encodeURIComponent but accepted when decoding — a real use case of
  // pasting a URL copied from a form.
  assert.equal(urlDecode('a+b'), 'a b');
});

test('hex: encode/decode ASCII and UTF-8, accepts separators and uppercase', () => {
  assert.equal(hexEncode('abc'), '616263');
  assert.equal(hexDecode('616263'), 'abc');
  assert.equal(hexEncode('café'), '636166c3a9');
  assert.equal(hexDecode('636166C3A9'), 'café'); // uppercase
  assert.equal(hexDecode('61 62 63'), 'abc'); // spaces
  assert.equal(hexDecode('61:62:63'), 'abc'); // dois-pontos
});

test('hexDecode: invalid or odd-length hex throws', () => {
  assert.throws(() => hexDecode('zz'));
  assert.throws(() => hexDecode('abc'));
});

test('codecs: the map exposes the 3 formats with encode/decode', () => {
  assert.deepEqual(Object.keys(codecs), ['base64', 'url', 'hex']);
  for (const c of Object.values(codecs)) {
    assert.equal(typeof c.encode, 'function');
    assert.equal(typeof c.decode, 'function');
  }
});
