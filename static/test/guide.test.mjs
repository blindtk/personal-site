// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectDevices, guideIssues, linkify, loadDone, parseDevices, parseDone, progress, saveDone, showsStep } from '../src/scripts/guide.js';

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

test('guideIssues: steps for one device match across languages, and nobody is left without steps', () => {
  const withSteps = (steps) => { const g = guide(); g.measures[0].steps = steps; return g; };
  const phone = [{ on: 'iphone', text: 'a' }, 'b'];
  assert.deepEqual(guideIssues(withSteps(phone), withSteps(phone), ['pwned']), []);
  assert.deepEqual(guideIssues(withSteps(phone), withSteps([{ on: 'android', text: 'a' }, 'b']), ['pwned']), ['measures: PT and EN differ']);
  for (const bad of [[{ on: 'nokia', text: 'a' }, 'b'], [{ on: 'iphone', text: 'a' }], [{ on: 'iphone', text: ' ' }, 'b'], [{ on: 'iphone' }, 'b']]) {
    assert.equal(guideIssues(withSteps(bad), withSteps(bad), ['pwned']).length, 2, JSON.stringify(bad));
  }
});

test('devices: junk shows everything, and a choice hides only the other device of its kind', () => {
  for (const bad of [null, '', 'nokia', 7]) assert.deepEqual(parseDevices(bad), { phone: null, computer: null }, String(bad));
  assert.deepEqual(parseDevices('mac,iphone'), { phone: 'iphone', computer: 'mac' });
  const mine = parseDevices('iphone');
  assert.deepEqual(['iphone', 'android', 'windows', 'mac', undefined].map((on) => showsStep(on, mine)), [true, false, true, true, true]);
});

test('detectDevices: real user agents, and an unknown one guesses nothing', () => {
  const of = (ua) => { const d = detectDevices(ua); return d.phone ?? d.computer; };
  assert.equal(of('Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15'), 'iphone');
  assert.equal(of('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36'), 'android');
  assert.equal(of('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'), 'windows');
  assert.equal(of('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15'), 'mac');
  assert.equal(of('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0'), null);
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
