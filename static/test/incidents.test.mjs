// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  countBy, facet, filterQuery, foldText, isIsoDay, matches, newestFirst, parseFilter, perMonth, registerIssues,
} from '../src/scripts/incidents.js';

const incident = (over = {}) => ({
  id: 'some-entity', date: '2026-03-10', dateKind: 'incident', type: 'ransomware', sector: 'health',
  status: 'unknown', data: 'unknown', confirmedBy: 'entity',
  entity: { pt: 'Entidade', en: 'Entity' }, summary: { pt: 'Resumo.', en: 'Summary.' },
  sources: [{ name: 'RTP', url: 'https://www.rtp.pt/x' }],
  ...over,
});
const register = (...incidents) => ({ year: 2026, reviewed: '2026-12-24', incidents });

test('isIsoDay: only real calendar days', () => {
  assert.ok(isIsoDay('2026-12-24'));
  assert.ok(isIsoDay('2028-02-29'));
  for (const bad of ['2026-02-29', '2026-13-01', '2026-1-1', '24-12-2026', '', null]) assert.equal(isIsoDay(bad), false, String(bad));
});

test('registerIssues: a claim without a usable source never gets published', () => {
  assert.deepEqual(registerIssues(register(incident())), []);
  for (const sources of [[], undefined, [{ name: 'x', url: 'http://a.pt/' }], [{ name: 'x', url: 'javascript:alert(1)' }], [{ url: 'https://a.pt/' }]]) {
    assert.equal(registerIssues(register(incident({ sources }))).length, 1, JSON.stringify(sources));
  }
  const source = { name: 'RTP', url: 'https://www.rtp.pt/x' };
  assert.deepEqual(registerIssues(register(incident({ sources: Array(4).fill(source) }))), []);
  assert.equal(registerIssues(register(incident({ sources: Array(5).fill(source) }))).length, 1);
  assert.equal(registerIssues(register(incident({ confirmedBy: 'press' }))).length, 1, 'the page would claim two outlets');
  assert.deepEqual(registerIssues(register(incident({ confirmedBy: 'press', sources: [source, source] }))), []);
});

test('registerIssues: dates stop exactly at the review day and at the year', () => {
  assert.deepEqual(registerIssues(register(incident({ date: '2026-12-24' }))), []);
  assert.deepEqual(registerIssues(register(incident({ date: '2026-01-01' }))), []);
  for (const date of ['2026-12-25', '2025-12-31', '2026-02-30']) {
    assert.equal(registerIssues(register(incident({ date }))).length, 1, date);
  }
});

test('registerIssues: a typo in a category, a missing language, a long text or a repeated id breaks the build', () => {
  const at = (n) => ({ pt: 'a'.repeat(n), en: 'b' });
  assert.deepEqual(registerIssues(register(incident({ summary: at(320) }))), []);
  for (const over of [
    { type: 'ransomwares' }, { sector: 'saude' }, { status: 'closed' }, { data: 'yes' }, { confirmedBy: 'gang' },
    { dateKind: '' }, { entity: { pt: 'Só PT' } }, { summary: at(321) }, { advice: at(201) }, { id: 'Bad Id' },
  ]) {
    assert.equal(registerIssues(register(incident(over))).length, 1, JSON.stringify(over));
  }
  assert.deepEqual(registerIssues(register(incident(), incident())), ['incident "some-entity": duplicate id']);
  assert.deepEqual(registerIssues(register()), ['incidents: empty']);
});

test('registerIssues: the national context needs a number, a date, a source and both languages', () => {
  const text = { pt: 'a', en: 'b' };
  const sources = [{ name: 'RTP', url: 'https://www.rtp.pt/x' }];
  const stat = { value: 1, label: text, note: text, sources };
  const event = { date: '2026-12-22', title: text, text, sources };
  const lesson = { title: text, text };
  const check = (over) => registerIssues({ ...register(incident()), ...over }).length;
  assert.equal(check({ stats: [stat], events: [event], lessons: [lesson] }), 0);
  for (const over of [
    { stats: [{ ...stat, sources: [] }] }, { stats: [{ ...stat, value: 'abc' }] }, { stats: [{ ...stat, note: { pt: 'a' } }] },
    { events: [{ ...event, date: '2026-12' }] }, { events: [{ ...event, text: { pt: 'a', en: ' ' } }] },
    { lessons: [{ ...lesson, title: { pt: 'a' } }] }, { reviewed: '2025-12-31' },
  ]) assert.ok(check(over) > 0, JSON.stringify(over));
});

test('perMonth: January to the review month, and the whole year once the review is in the next one', () => {
  const list = [incident(), incident({ date: '2026-03-31' }), incident({ date: '2026-04-01' })];
  assert.deepEqual(perMonth(list, 2026, '2026-04-02').map((m) => [m.month, m.count]), [
    ['2026-01', 0], ['2026-02', 0], ['2026-03', 2], ['2026-04', 1],
  ]);
  for (const reviewed of ['2026-12-31', '2027-01-01', '2027-03-10']) {
    const all = perMonth(list, 2026, reviewed);
    assert.equal(all.length, 12, reviewed);
    assert.equal(all.reduce((n, m) => n + m.count, 0), 3, `${reviewed}: no case lost`);
  }
});

test('newestFirst and countBy: stable order, so two builds are identical', () => {
  const list = [incident({ id: 'b' }), incident({ id: 'c', date: '2026-05-01', type: 'ddos' }), incident({ id: 'a' })];
  assert.deepEqual(newestFirst(list).map((x) => x.id), ['c', 'a', 'b']);
  assert.deepEqual(countBy(list, 'type'), [{ id: 'ransomware', count: 2 }, { id: 'ddos', count: 1 }]);
});

test('parseFilter: a crafted link cannot put unknown values in the filter', () => {
  const none = { q: '', type: '', sector: '', status: '', data: '', month: '' };
  assert.deepEqual(parseFilter(''), none);
  assert.deepEqual(parseFilter('?type=constructor&sector=%3Cimg%3E&month=2026-13&data=all&status=toString'), none);
  assert.equal(parseFilter(`?q=${'a'.repeat(200)}`).q.length, 80);
  const f = { q: 'évora x', type: 'ddos', sector: 'local-gov', month: '2026-12', status: 'ongoing', data: 'exposed' };
  assert.deepEqual(parseFilter(filterQuery(f)), f, 'round trip');
  assert.equal(filterQuery(none), '');
});

test('matches: filters add up, and the search ignores accents, case and word order', () => {
  const item = { date: '2026-11-29', type: 'defacement', sector: 'local-gov', data: 'unknown', text: foldText('Câmara Municipal de Évora') };
  const none = parseFilter('');
  assert.ok(matches(item, none));
  assert.ok(matches(item, { ...none, q: '  EVORA camara ' }));
  assert.ok(matches(item, { ...none, month: '2026-11', type: 'defacement' }));
  for (const miss of [{ q: 'evora porto' }, { month: '2026-12' }, { type: 'ddos' }, { sector: 'health' }, { status: 'ongoing' }, { data: 'exposed' }]) {
    assert.equal(matches(item, { ...none, type: 'defacement', ...miss }), false, JSON.stringify(miss));
  }
});

test('facet: a chart counts under the other filters, not under its own', () => {
  const items = [
    { date: '2026-11-02', type: 'ddos', sector: 'health', status: 'resolved', data: 'exposed', text: 'a' },
    { date: '2026-12-01', type: 'ddos', sector: 'health', status: 'resolved', data: 'none', text: 'b' },
    { date: '2026-12-09', type: 'intrusion', sector: 'health', status: 'resolved', data: 'exposed', text: 'c' },
  ];
  const f = { ...parseFilter(''), month: '2026-12', data: 'exposed' };
  assert.deepEqual(facet(items, f, 'month', ['2026-10', '2026-11', '2026-12']), [0, 1, 1]);
  assert.deepEqual(facet(items, f, 'type', ['ddos', 'intrusion']), [0, 1]);
});
