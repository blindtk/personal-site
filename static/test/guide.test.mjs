// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guideIssues, linkify, loadDone, parseDone, progress, saveDone } from '../src/scripts/guide.js';

const text = { title: 'T', why: 'W', check: 'C' };
const guide = () => ({
  version: '1.0.0', reviewed: '2026-12-24',
  areas: [{ id: 'accounts', title: 'A', lead: 'L' }, { id: 'money', title: 'M', lead: 'L' }],
  measures: [
    { id: 'hard', ...text, area: 'accounts', level: 2, minutes: 30, steps: ['a'], sources: [] },
    { id: 'first', ...text, area: 'accounts', level: 1, minutes: 10, steps: ['a', 'b'], tool: 'pwned', incidents: ['data-breach'], sources: [{ name: 'A', url: 'https://a.pt/' }] },
    { id: 'second', ...text, area: 'money', level: 1, minutes: 5, steps: ['a'], sources: [] },
  ],
  playbooks: [{ id: 'scammed', title: 'T', when: 'W', steps: ['a'], sources: [] }],
});

test('guideIssues: PT and EN have to be the same guide', () => {
  assert.deepEqual(guideIssues(guide(), guide(), ['pwned']), []);
  const en = guide();
  en.measures[1].steps.pop();
  assert.deepEqual(guideIssues(guide(), en, ['pwned']), ['measures: PT and EN differ']);
  const swapped = guide();
  swapped.areas.reverse();
  assert.deepEqual(guideIssues(guide(), swapped, ['pwned']), ['areas: PT and EN differ']);
});

test('guideIssues: references to a tool, an area or an incident type that do not exist', () => {
  const broken = (edit) => { const g = guide(); edit(g); return guideIssues(g, g, ['pwned']).length; };
  assert.equal(broken((g) => { g.measures[1].tool = 'gone'; }), 2, 'one per language');
  assert.equal(broken((g) => { g.measures[1].area = 'gone'; }), 2);
  assert.equal(broken((g) => { g.measures[1].incidents = ['gone']; }), 2);
  assert.equal(broken((g) => { g.measures[1].level = 4; }), 2);
  assert.equal(broken((g) => { g.measures[1].sources[0].url = 'http://a.pt/'; }), 2);
  assert.equal(broken((g) => { g.playbooks[0].id = 'first'; }), 2, 'ids are anchors: unique across the page');
});

test('guideIssues: a text left empty in one language is reported for that language', () => {
  for (const edit of [
    (g) => { g.measures[0].title = ''; }, (g) => { delete g.measures[0].why; }, (g) => { g.measures[0].check = ' '; },
    (g) => { g.measures[0].steps[0] = ''; }, (g) => { delete g.measures[1].sources[0].name; },
    (g) => { g.playbooks[0].when = ''; }, (g) => { g.areas[0].lead = ''; },
  ]) {
    const en = guide();
    edit(en);
    const issues = guideIssues(guide(), en, ['pwned']);
    assert.equal(issues.length, 1, `${edit}`);
    assert.match(issues[0], /^en /);
  }
});

test('parseDone: junk and measures that left the guide are dropped', () => {
  assert.deepEqual(parseDone('second,gone,first,first', ['first', 'second', 'hard']), ['first', 'second']);
  for (const bad of [null, undefined, '', '{"a":1}', 7]) assert.deepEqual(parseDone(bad, ['first']), [], String(bad));
});

test('loadDone/saveDone: a storage that throws never breaks the page, and clearing leaves nothing behind', () => {
  const mem = new Map();
  const ok = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  assert.equal(saveDone(ok, 'k', ['first', 'hard']), true);
  assert.deepEqual(loadDone(ok, 'k', ['hard', 'first']), ['hard', 'first']);
  assert.equal(saveDone(ok, 'k', []), true);
  assert.equal(mem.has('k'), false);
  const boom = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('QuotaExceeded'); } };
  assert.deepEqual(loadDone(boom, 'k', ['first']), []);
  assert.equal(saveDone(boom, 'k', ['first']), false);
  assert.equal(saveDone(null, 'k', []), false);
});

test('progress: counts only up to the level, and the next step is always the most basic one left', () => {
  const { measures } = guide();
  assert.deepEqual(progress(measures, [], 1), { total: 2, done: 0, minutesLeft: 15, next: 'first' });
  assert.deepEqual(progress(measures, [], 3), { total: 3, done: 0, minutesLeft: 45, next: 'first' });
  assert.deepEqual(progress(measures, ['first', 'hard'], 1), { total: 2, done: 1, minutesLeft: 5, next: 'second' });
  assert.equal(progress(measures, ['first', 'second'], 2).next, 'hard');
  assert.deepEqual(progress(measures, ['first', 'second', 'hard'], 3), { total: 3, done: 3, minutesLeft: 0, next: null });
});

test('linkify: addresses and phone numbers become links, and the text stays the same', () => {
  const links = (text) => {
    const parts = linkify(text);
    assert.equal(parts.map((p) => p.text).join(''), text);
    return parts.filter((p) => p.href).map((p) => p.href);
  };
  assert.deepEqual(links('Abre icloud.com/find (Modo perdido), g.co/recover ou autenticacao.gov.pt.'),
    ['https://icloud.com/find', 'https://g.co/recover', 'https://autenticacao.gov.pt']);
  assert.deepEqual(links('SIBS: 808 201 251, ou +351 217 918 780 do estrangeiro. Linha: 800 21 90 90, até às 22h.'),
    ['tel:808201251', 'tel:+351217918780', 'tel:800219090']);
  assert.deepEqual(links('Escreve a alguem@banco.pt, marca *#06# e guarda 123 456 789 ou 210 990 1112.'), []);
});
