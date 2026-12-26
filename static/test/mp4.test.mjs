// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mp4Seconds } from '../src/scripts/mp4.js';

const video = (name) => readFileSync(new URL(`../public/video/${name}.mp4`, import.meta.url));

// Lengths as ffprobe gives them.
test('mp4Seconds: the real videos', () => {
  assert.equal(mp4Seconds(video('ci-pipeline')), 18);
  assert.equal(mp4Seconds(video('honeypot-pipeline')), 48);
  assert.equal(mp4Seconds(video('porto-bridge')), 28);
});

test('mp4Seconds: a version 1 header has 64-bit dates and duration', () => {
  const b = Buffer.alloc(40);
  b.write('mvhd');
  b[4] = 1;
  b.writeUInt32BE(1000, 24);
  b.writeBigUInt64BE(90_000n, 28);
  assert.equal(mp4Seconds(b), 90);
});

test('mp4Seconds: a file with no movie header fails the build', () => {
  assert.throws(() => mp4Seconds(Buffer.from('not a video')), /mvhd/);
});
