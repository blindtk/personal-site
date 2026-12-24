// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { viewCatalog, catSlug, parseView, viewQuery, CAP, QUERY_MAX } from '../src/scripts/catalog-view.js';

const repo = (name, stars, extra = {}) => ({ name, stars, url: `https://github.com/${name}`, description: null, language: null, tags: [], ...extra });
const many = (n) => Array.from({ length: n }, (_, i) => repo(`o/r${i}`, i));
const names = (s) => s.shown.map((r) => r.name);

test('viewCatalog: a category of exactly CAP has nothing left to show; one more leaves one', () => {
  const [exact, over] = viewCatalog([{ name: 'A', repos: many(CAP) }, { name: 'B', repos: many(CAP + 1) }]).sections;
  assert.deepEqual([exact.shown.length, exact.remaining], [CAP, 0]);
  assert.deepEqual([over.shown.length, over.remaining], [CAP, 1]);
  // The one left out is the least starred, not the last in the file.
  assert.ok(!names(over).includes('o/r0'));
});

test('viewCatalog: "see all" opens only its own category', () => {
  const { sections } = viewCatalog([{ name: 'A', repos: many(9) }, { name: 'B', repos: many(9) }], { expanded: new Set(['b']) });
  assert.deepEqual(sections.map((s) => s.remaining), [3, 0]);
});

test('viewCatalog: a search looks in name, description, language and tags, and is not capped', () => {
  const repos = [
    ...many(8),
    repo('x/Suricata', 1), repo('x/b', 1, { description: 'Rules for SURICATA' }),
    repo('x/c', 1, { language: 'Suricata' }), repo('x/d', 1, { tags: ['suricata'] }),
  ];
  const { total, sections } = viewCatalog([{ name: 'A', repos }], { query: '  suriCATA ' });
  assert.equal(total, 4);
  assert.deepEqual(names(sections[0]).sort(), ['x/Suricata', 'x/b', 'x/c', 'x/d']);
  assert.equal(viewCatalog([{ name: 'A', repos }], { query: 'o/r' }).sections[0].shown.length, 8);
});

test('viewCatalog: the category filter empties the others and the total counts only it', () => {
  const { total, sections } = viewCatalog([{ name: 'Security · Web', repos: many(2) }, { name: 'AI', repos: many(3) }], { cat: catSlug('Security · Web') });
  assert.equal(total, 2);
  assert.deepEqual(sections.map((s) => s.matched), [2, 0]);
});

test('viewCatalog: sorting never reorders the data it was given', () => {
  const repos = [repo('b/b', 1), repo('A/a', 2), repo('c/c', 3)];
  assert.deepEqual(names(viewCatalog([{ name: 'A', repos }], { sort: 'alpha' }).sections[0]), ['A/a', 'b/b', 'c/c']);
  assert.deepEqual(names(viewCatalog([{ name: 'A', repos }]).sections[0]), ['c/c', 'A/a', 'b/b']);
  assert.deepEqual(repos.map((r) => r.name), ['b/b', 'A/a', 'c/c']);
});

test('viewCatalog: a search ignores accents and word order, and every word has to match', () => {
  const repos = [repo('x/a', 1, { description: 'Café resumé parser' }), repo('x/b', 1, { description: 'A parser' })];
  const found = (query) => names(viewCatalog([{ name: 'A', repos }], { query }).sections[0]);
  assert.deepEqual(found('parser cafe'), ['x/a']);
  assert.deepEqual(found('PÁRSER').sort(), ['x/a', 'x/b']);
  assert.deepEqual(found('parser tea'), []);
});

test('parseView: only a known category and sort survive a link anyone can write', () => {
  assert.deepEqual(parseView('?q=a+b&cat=ai&sort=alpha', ['*', 'ai']), { query: 'a b', cat: 'ai', sort: 'alpha' });
  assert.deepEqual(parseView('?cat="]&sort=toString', ['*', 'ai']), { query: '', cat: '*', sort: 'stars' });
  assert.equal(parseView(`?q=${'x'.repeat(QUERY_MAX + 1)}`, []).query.length, QUERY_MAX);
});

test('viewQuery: undoes parseView, and is empty for the opening view', () => {
  const view = { query: 'c++ & go', cat: 'security-dfir', sort: 'alpha' };
  assert.deepEqual(parseView(viewQuery(view), ['security-dfir']), view);
  assert.equal(viewQuery({ query: '  ', cat: '*', sort: 'stars' }), '');
});
