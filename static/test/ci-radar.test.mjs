// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { radarSourcesDownTooLong, RADAR_SOURCE_MAX_DOWN_MS } from '../../.github/scripts/lib/radar.mjs';

// This decides whether verify-worker opens an alert Issue for a dead feed.

const NOW = Date.parse('2026-12-04T12:00:00.000Z');
const since = (ms) => new Date(NOW - ms).toISOString();

test('radarSourcesDownTooLong: reports past 3 days, not at exactly 3 days', () => {
  const body = {
    sources: [
      { id: 'at-limit', ok: false, err: 'http_403', since: since(RADAR_SOURCE_MAX_DOWN_MS) },
      { id: 'past-limit', ok: false, err: 'http_513', since: since(RADAR_SOURCE_MAX_DOWN_MS + 1) },
      // still reported when the reason is missing — the alert must not depend on it
      { id: 'no-reason', ok: false, since: since(RADAR_SOURCE_MAX_DOWN_MS + 1) },
    ],
  };
  assert.deepEqual(radarSourcesDownTooLong(body, NOW), [
    `past-limit (http_513 since ${since(RADAR_SOURCE_MAX_DOWN_MS + 1)})`,
    `no-reason (unknown since ${since(RADAR_SOURCE_MAX_DOWN_MS + 1)})`,
  ]);
});

test('radarSourcesDownTooLong: an up source, or one with no usable since, is never reported', () => {
  const old = since(30 * 86400_000);
  const body = {
    sources: [
      { id: 'up', ok: true, since: old },
      { id: 'legacy', ok: false },
      { id: 'junk', ok: false, since: 'yesterday' },
    ],
  };
  assert.deepEqual(radarSourcesDownTooLong(body, NOW), []);
  for (const bad of [null, {}, { sources: 'x' }]) assert.deepEqual(radarSourcesDownTooLong(bad, NOW), []);
});
