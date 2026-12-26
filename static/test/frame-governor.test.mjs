// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BLOCK, GIVE_UP_MS, SCALES, SLOW_MS, createGovernor } from '../src/scripts/frame-governor.js';

/** One block of frames; returns the answer given on its last one. */
const block = (g, ms) => {
  for (let i = 1; i < BLOCK; i++) assert.equal(g.tick(ms), null, `answered at frame ${i}`);
  return g.tick(ms);
};

test('exactly SLOW_MS keeps full resolution; a hair more lowers it', () => {
  assert.equal(block(createGovernor(), SLOW_MS), null);
  assert.deepEqual(block(createGovernor(), SLOW_MS + 0.01), { scale: SCALES[1] });
});

test('a 30 Hz screen: fewer pixels do not help, so full resolution comes back for good', () => {
  const g = createGovernor();
  assert.deepEqual(block(g, 33.3), { scale: SCALES[1] });
  assert.deepEqual(block(g, 33.3), { scale: 1 });
  for (let i = 0; i < 5; i++) assert.equal(block(g, 33.3), null);
});

test('a slow GPU goes down step by step and stops only when the smallest is still too slow', () => {
  const g = createGovernor();
  assert.deepEqual(block(g, 300), { scale: SCALES[1] });
  assert.deepEqual(block(g, 200), { scale: SCALES[2] });
  assert.deepEqual(block(g, 130), { scale: SCALES[3] });
  assert.deepEqual(block(g, GIVE_UP_MS + 1), { stop: true });
});

test('a machine that gets much slower later (battery, heat) still goes back to the picture', () => {
  const g = createGovernor();
  block(g, 16);
  assert.deepEqual(block(g, GIVE_UP_MS + 1), { stop: true });
});

test('isolated hitches and pauses do not count', () => {
  const g = createGovernor();
  for (let i = 0; i < BLOCK * 3; i++) assert.equal(g.tick(i % 5 === 0 ? 400 : 16), null);
  assert.equal(g.tick(5000), null);
  const h = createGovernor();
  for (let i = 0; i < BLOCK - 1; i++) h.tick(300);
  h.reset();
  assert.equal(h.tick(300), null, 'frames from before the pause were kept');
});
