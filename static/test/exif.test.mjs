// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseExif, isJpeg, gpsToDecimal, formatDecimal, formatExposure } from '../src/scripts/exif.js';

// Fixture generated with piexif (see the script that created it): known
// Make/Model/GPS, to check the extraction byte by byte against exact values.
const fixturePath = fileURLToPath(new URL('./fixtures/exif-sample.jpg', import.meta.url));
const sampleBytes = new Uint8Array(readFileSync(fixturePath));

test('parseExif: reads 0th and Exif SubIFD tags from a real JPEG', () => {
  const tags = parseExif(sampleBytes);
  assert.ok(tags);
  assert.equal(tags.make, 'TESTCAM');
  assert.equal(tags.model, 'Model X1');
  assert.equal(tags.software, 'unit-test');
  assert.equal(tags.orientation, 6);
  assert.equal(tags.dateTimeOriginal, '2024:01:02 03:04:05');
  assert.equal(tags.lensModel, 'Lens 50mm');
  assert.equal(tags.fNumber, 2.8);
  assert.equal(tags.exposureTime, 1 / 125);
  assert.equal(tags.iso, 400);
  assert.equal(tags.focalLength, 50);
  assert.equal(tags.focalLengthIn35mm, 50);
  assert.equal(tags.pixelXDimension, 16);
  assert.equal(tags.pixelYDimension, 12);
});

test('parseExif: GPS IFD present with raw lat/lon/alt', () => {
  const tags = parseExif(sampleBytes);
  assert.ok(tags.gps);
  assert.equal(tags.gps.latRef, 'N');
  assert.equal(tags.gps.lonRef, 'W');
  assert.equal(tags.gps.alt, 15);
});

test('gpsToDecimal: converts DMS to decimal and applies the ref sign', () => {
  const tags = parseExif(sampleBytes);
  const dec = gpsToDecimal(tags.gps);
  assert.ok(Math.abs(dec.lat - 37.7749) < 1e-3);
  assert.ok(Math.abs(dec.lon - -122.4194) < 1e-3);
  assert.equal(dec.altitude, 15);
});

test('gpsToDecimal: no GPS IFD returns null', () => {
  assert.equal(gpsToDecimal(null), null);
  assert.equal(gpsToDecimal({}), null);
});

test('gpsToDecimal: non-finite coordinates (rational /0) return null', () => {
  assert.equal(gpsToDecimal({ lat: [NaN, 0, 0], lon: [1, 2, 3] }), null);
  assert.equal(gpsToDecimal({ lat: [1, 2, 3], lon: [Infinity, 0, 0] }), null);
});

test('parseExif: non-JPEG returns null', () => {
  assert.equal(parseExif(new Uint8Array([0, 1, 2, 3])), null);
  assert.equal(parseExif(new Uint8Array()), null);
});

test('parseExif: JPEG without an Exif segment returns null', () => {
  // SOI + APP0 (JFIF, no Exif) + EOI — a valid JPEG, but with no metadata.
  const bytes = new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x10, ...Array(14).fill(0),
    0xff, 0xd9,
  ]);
  assert.equal(parseExif(bytes), null);
});

test('formatExposure: short fractions vs. whole seconds', () => {
  assert.equal(formatExposure(1 / 250), '1/250s');
  assert.equal(formatExposure(2), '2s');
  assert.equal(formatExposure(0), null);
  assert.equal(formatExposure(null), null);
});

/** Big-endian JPEG with an Exif block: each IFD0 entry is [tag, type, count, 4 value bytes or a blob]. */
function jpegWith(entries) {
  const head = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, entries.length];
  let dataAt = 10 + entries.length * 12 + 4;
  const ifd = [];
  const blobs = [];
  const u32 = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  for (const [tag, type, count, value] of entries) {
    ifd.push(tag >> 8, tag & 255, 0, type, ...u32(count));
    if (value.length <= 4) ifd.push(...value, ...Array(4 - value.length).fill(0));
    else { ifd.push(...u32(dataAt)); blobs.push(...value); dataAt += value.length; }
  }
  const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...head, ...ifd, 0, 0, 0, 0, ...blobs];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255, ...body, 0xff, 0xd9]);
}
const text = (s) => [...new TextEncoder().encode(s)];

test('parseExif: UTF-8 text, NUL padding and text with no NUL at the end', () => {
  const tags = parseExif(jpegWith([
    [0x010f, 2, 8, [...text('Câmara'), 0]],
    [0x0110, 2, 10, [...text('X1'), ...Array(8).fill(0)]],
    [0x013b, 2, 5, text('Maria')],
  ]));
  assert.equal(tags.make, 'Câmara');
  assert.equal(tags.model, 'X1');
  assert.equal(tags.artist, 'Maria');
});

test('parseExif: a file cut anywhere never throws, and keeps the tags it still has', () => {
  for (let n = 0; n <= sampleBytes.length; n += 1) parseExif(sampleBytes.slice(0, n));
  const cut = jpegWith([[0x0112, 3, 1, [0, 6]], [0x0110, 2, 6, text('Model\0')]]).slice(0, 36);
  assert.equal(parseExif(cut).orientation, 6);
});

test('parseExif: a huge declared count does not hang nor throw', () => {
  const tags = parseExif(jpegWith([[0x010f, 2, 0xffffffff, [0, 0, 0, 8]], [0x0110, 4, 0xffffffff, [0, 0, 0, 8]], [0x0112, 3, 1, [0, 3]]]));
  assert.equal(tags.orientation, 3);
});

test('gpsToDecimal: a camera with no fix (0/0) or impossible degrees gives no location', () => {
  const zero = [...Array(24).fill(0)];
  assert.ok(Number.isNaN(parseExif(jpegWith([[0x010f, 5, 3, zero]])).make[0]));
  assert.equal(gpsToDecimal({ lat: [91, 0, 0], lon: [0, 0, 0] }), null);
  assert.equal(gpsToDecimal({ lat: [90, 0, 0], lon: [180, 0, 0], lonRef: 'W' }).lon, -180);
});

test('isJpeg: PNG and HEIC are not mistaken for a JPEG without metadata', () => {
  assert.equal(isJpeg(sampleBytes), true);
  assert.equal(isJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), false);
  assert.equal(isJpeg(new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70])), false);
  assert.equal(isJpeg(new Uint8Array()), false);
});

test('formatDecimal and formatExposure: iPhone rationals and slow shutters', () => {
  assert.equal(formatDecimal(1244236 / 699009), '1.78');
  assert.equal(formatDecimal(NaN), null);
  assert.equal(formatExposure(0.8), '0.8s');
  assert.equal(formatExposure(1 / 4), '1/4s');
  assert.equal(formatExposure(Infinity), null);
});
