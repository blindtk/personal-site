// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { layoutGalaxy, nearestStar, clusterAt, starSize, STAR_MIN, STAR_MAX } from '../src/scripts/galaxy.js';

const catalog = JSON.parse(readFileSync(new URL('../../content/catalog.json', import.meta.url), 'utf8'));
const cats = catalog.categories.map((c) => ({ slug: c.name, name: c.name, repos: c.repos }));
const g = layoutGalaxy(cats);

test('layoutGalaxy: the real catalogue — each repository exactly once', () => {
  assert.equal(g.clusters.length, catalog.categories.length);
  assert.equal(g.stars.length, catalog.totalRepos);
  const urls = new Set(g.stars.map((s) => s.repo.url));
  assert.equal(urls.size, catalog.totalRepos);
});

test('layoutGalaxy: no cluster touches another (with the gap)', () => {
  for (let i = 0; i < g.clusters.length; i++) {
    for (let j = i + 1; j < g.clusters.length; j++) {
      const a = g.clusters[i];
      const b = g.clusters[j];
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= a.r + b.r + 18 - 1e-9, `${a.name} touches ${b.name}`);
    }
  }
});

test('layoutGalaxy: each star inside its cluster, the largest nearer the centre', () => {
  for (const s of g.stars) {
    const c = g.clusters[s.cluster];
    assert.ok(Math.hypot(s.x - c.x, s.y - c.y) <= c.r, s.repo.name);
  }
  const ai = g.stars.filter((s) => s.cluster === 0);
  const top = ai.reduce((m, s) => (s.repo.stars > m.repo.stars ? s : m));
  const c = g.clusters[0];
  const dist = (s) => Math.hypot(s.x - c.x, s.y - c.y);
  assert.ok(ai.every((s) => dist(top) <= dist(s)), 'the most starred sits at the centre');
});

test('starSize: grows with the stars, from STAR_MIN (0) to STAR_MAX (the maximum)', () => {
  const sorted = [...g.stars].sort((a, b) => a.repo.stars - b.repo.stars);
  for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i].s >= sorted[i - 1].s - 1e-12);
  assert.equal(starSize(0, 543954), STAR_MIN);
  assert.equal(starSize(543954, 543954), STAR_MAX);
  assert.equal(starSize(10 ** 7, 543954), STAR_MAX, 'above the maximum it does not exceed the ceiling');
  assert.equal(sorted.at(-1).s, STAR_MAX);
});

test('starSize: the difference shows — 100 thousand stars have more than twice the radius of 100', () => {
  // The old scale (root of the log) gave 3.9 vs 2.9: everything looked the same.
  assert.ok(starSize(100_000, 543954) >= 2 * starSize(100, 543954));
});

test('layoutGalaxy: the stars of a cluster do not overlap', () => {
  for (let ci = 0; ci < g.clusters.length; ci++) {
    const st = g.stars.filter((s) => s.cluster === ci);
    for (let i = 0; i < st.length; i++) {
      for (let j = i + 1; j < st.length; j++) {
        const a = st[i];
        const b = st[j];
        assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= a.s + b.s, `${a.repo.name} / ${b.repo.name}`);
      }
    }
  }
});

test('layoutGalaxy: deterministic; empty categories and junk are left out', () => {
  assert.deepEqual(layoutGalaxy(cats).clusters, g.clusters);
  const r = layoutGalaxy([{ slug: 'x', name: 'x', repos: [] }, null, { slug: 'y', name: 'y', repos: [{ name: 'a', url: 'u', stars: 3 }] }]);
  assert.equal(r.clusters.length, 1);
  assert.deepEqual([r.clusters[0].x, r.clusters[0].y], [0, 0]);
});

test('nearestStar / clusterAt: hit and miss at the boundaries', () => {
  const s = g.stars[0];
  assert.equal(nearestStar(g.stars, s.x, s.y, 0.1), s);
  const c = g.clusters[3];
  assert.equal(clusterAt(g.clusters, c.x + c.r, c.y), 3);
  assert.equal(clusterAt(g.clusters, g.bounds.maxX + 50, g.bounds.maxY + 50), -1);
});
