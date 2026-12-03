// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseExif, gpsToDecimal, formatExposure } from '../src/scripts/exif.js';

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
