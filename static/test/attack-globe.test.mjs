// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  landDots, toVec, rotate, isHidden, arcPoints, sqrtScale, globeShapes, bubbleShapes,
} from '../src/scripts/attack-globe.js';

const DEG = Math.PI / 180;
const close = (a, b, eps = 1e-9) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < eps, `${a} ≉ ${b}`));
const norm = ([x, y, z]) => Math.hypot(x, y, z);

test('toVec: (0°,0°) facing us, north pole on top, 90°E to the right', () => {
  close(toVec(0, 0), [0, 0, 1]);
  close(toVec(90, 0), [0, 1, 0]);
  close(toVec(0, 90), [1, 0, 0]);
});

test('rotate: phi = −lon and theta = lat put that point at the centre of the disc', () => {
  // Lisbon (38.7°N, 9.1°W): a flipped sign in phi or theta would turn the globe over
  close(rotate(toVec(38.7, -9.1), 9.1 * DEG, 38.7 * DEG), [0, 0, 1]);
  close(rotate(toVec(0, 90), -90 * DEG, 0), [0, 0, 1]);
});

test('isHidden: only behind the plane AND inside the disc', () => {
  assert.equal(isHidden([0.5, 0, -0.1]), true);
  assert.equal(isHidden([0.5, 0, 0.1]), false); // in front
  assert.equal(isHidden([1.1, 0, -0.1]), false); // behind, but outside the outline (high arc)
  assert.equal(isHidden([1, 0, -0.1]), false); // exactly on the outline: visible
});

test('arcPoints: ends at the centroids (radius 1), middle lifted, no NaN', () => {
  const lisbon = [38.7, -9.1];
  const nyc = [40.7, -74];
  const pts = arcPoints(lisbon, nyc, 32);
  assert.equal(pts.length, 33);
  close(pts[0], toVec(...lisbon));
  close(pts[32], toVec(...nyc));
  assert.ok(norm(pts[16]) > 1.08);
  assert.ok(pts.every((p) => p.every(Number.isFinite)));
});

test('arcPoints: coincident or antipodal points → [] (not NaN)', () => {
  assert.deepEqual(arcPoints([10, 20], [10, 20]), []);
  assert.deepEqual(arcPoints([10, 20], [-10, -160]), []);
});

test('sqrtScale: min at 0, max at the largest value, clamped above; NaN → min', () => {
  const r = { min: 1, max: 5 };
  assert.equal(sqrtScale(0, 10, r), 1);
  assert.equal(sqrtScale(10, 10, r), 5);
  assert.equal(sqrtScale(20, 10, r), 5);
  assert.equal(sqrtScale(2.5, 10, r), 3); // raiz: 1/4 do valor → metade do caminho
  assert.equal(sqrtScale(NaN, 10, r), 1);
  assert.equal(sqrtScale(5, 0, r), 1);
});

test('landDots: bit order (LSB first, rows from north to south) and thinning at the poles', () => {
  const geo = (bytes) => ({ land: Buffer.from(bytes).toString('base64'), cols: 18, rows: 9, step: 20 });
  // only bit 1 (row 0, column 1): 80°N, −180 + 10 + 20 = −150°
  assert.deepEqual(landDots(geo([0b10, ...new Array(20).fill(0)])), []); // column 1 is skipped at 80° (1 in every 6)
  const one = new Array(21).fill(0);
  one[(4 * 18 + 1) >> 3] |= 1 << ((4 * 18 + 1) & 7); // row 4 (equator), column 1
  assert.deepEqual(landDots(geo(one)), [[0, -150]]);
  // all land: at 80° 1 in every round(1/cos 80°) = 6 stays → 3 points; at the equator 18
  const all = landDots(geo(new Array(21).fill(0xff)));
  assert.equal(all.filter(([lat]) => lat === 80).length, 3);
  assert.equal(all.filter(([lat]) => lat === 0).length, 18);
});

test('globeShapes: domestic becomes a ring, no centroid is left out', () => {
  const c = { US: [39.9, -98.8], CN: [36.6, 103.8], PT: [39.7, -8] };
  const { arcs, rings } = globeShapes([['CN', 'US', 6], ['US', 'US', 9], ['XK', 'US', 1]], c);
  assert.deepEqual(arcs, [{ from: c.CN, to: c.US, pct: 6, origin: 'CN', target: 'US' }]);
  assert.deepEqual(rings, [{ at: c.US, pct: 9, code: 'US' }]);
  assert.deepEqual(globeShapes(null, c), { arcs: [], rings: [] });
});

test('bubbleShapes: total (or count, without it), action class; Tor/XX, prototype and ≤ 0 are dropped', () => {
  const c = { US: [39.9, -98.8], SG: [1.4, 103.8], DE: [51.1, 10.4] };
  const out = bubbleShapes([
    { country: 'US', action: 'managed_challenge', count: 500, total: 812 },
    { country: 'sg', action: 'block', count: 240 }, // older response, without total
    { country: 'DE', action: 'skip', count: 0, total: 0 },
    { country: 'T1', action: 'block', count: 9, total: 9 },
    { country: 'constructor', action: 'block', count: 9, total: 9 },
  ], c);
  assert.deepEqual(out, [
    { at: c.US, count: 812, code: 'US', cls: 'challenged' },
    { at: c.SG, count: 240, code: 'SG', cls: 'blocked' },
  ]);
  assert.deepEqual(bubbleShapes(undefined, c), []);
});
