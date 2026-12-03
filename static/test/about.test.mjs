// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  aboutIssues, yearsWorking, countriesWorked, splitLink, lineProgress, stationsReached, initials, monogram,
  landCells, project, mapPoints,
} from '../src/scripts/about.js';

const about = JSON.parse(readFileSync(new URL('../../content/about.json', import.meta.url), 'utf8'));
const clone = () => structuredClone(about);

test('aboutIssues: the published data is valid', () => {
  assert.deepEqual(aboutIssues(about), []);
});

test('aboutIssues: the career line never goes back (defense → rail)', () => {
  const d = clone();
  d.stations.push({ ...d.stations[1], id: 'late-rail', start: '2030-01' });
  assert.deepEqual(aboutIssues(d), ['station 7 (late-rail): line goes backwards']);
});

test('aboutIssues: stations must be in chronological order', () => {
  const d = clone();
  d.stations[2].start = '2016-12';
  assert.deepEqual(aboutIssues(d), ['station 2 (santos): stations out of order']);
});

test('aboutIssues: a month 13 or a missing zero is not a start', () => {
  for (const start of ['2017-13', '2017-1', '2017-00']) {
    const d = clone();
    d.stations[1].start = start;
    assert.deepEqual(aboutIssues(d), ['station 1 (doha): start must be YYYY-MM'], start);
  }
});

test('aboutIssues: a {link} marker and its link must come together, once per language, over https', () => {
  const ascendi = 6;
  const linked = about.stations[ascendi].details.findIndex((x) => x.link);
  const at = `station ${ascendi} (ascendi) detail ${linked}`;

  let d = clone();
  delete d.stations[ascendi].details[linked].link;
  assert.deepEqual(aboutIssues(d), [`${at}: {link} without a link`]);

  d = clone();
  d.stations[ascendi].details[linked].text.en = 'no marker here';
  assert.deepEqual(aboutIssues(d), [`${at}: link needs exactly one {link} per language`]);

  d = clone();
  d.stations[ascendi].details[linked].text.pt += ' {link}';
  assert.deepEqual(aboutIssues(d), [`${at}: link needs exactly one {link} per language`]);

  for (const href of ['http://www.fortinet.com/customers/ascendi', 'javascript:alert(1)']) {
    d = clone();
    d.stations[ascendi].details[linked].link.href = href;
    assert.deepEqual(aboutIssues(d), [`${at}: link must be https`], href);
  }
});

test('aboutIssues: a missing translation is caught, not rendered empty', () => {
  const d = clone();
  d.stations[3].summary.en = '';
  d.frameworks[0].where = { pt: 'só PT' };
  assert.deepEqual(aboutIssues(d), ['station 3 (odense): summary needs pt and en', 'framework 0: where needs pt and en']);
});

test('aboutIssues: the four defence rings, once each, outermost first', () => {
  let d = clone();
  [d.skills[0], d.skills[1]] = [d.skills[1], d.skills[0]];
  assert.match(aboutIssues(d)[0], /^skills: layers must be/);
  d = clone();
  d.skills[4].layer = 'perimeter';
  assert.match(aboutIssues(d)[0], /^skills: layers must be/);
  d = clone();
  d.frameworks[5].depth = 'certified';
  assert.deepEqual(aboutIssues(d), ['framework 5: unknown depth certified']);
});

test('aboutIssues: not an object fails closed', () => {
  assert.deepEqual(aboutIssues(null), ['about data is not an object']);
  assert.equal(aboutIssues({})[0], 'no stations');
});

test('yearsWorking: counts from the first job, not school, and only complete years', () => {
  const st = [{ line: 'school', start: '2009-09' }, { line: 'rail', start: '2017-01' }];
  assert.equal(yearsWorking(st, new Date('2025-12-31T23:59:59Z')), 8);
  assert.equal(yearsWorking(st, new Date('2026-01-01T00:00:00Z')), 9);
  assert.equal(yearsWorking([{ line: 'school', start: '2009-09' }], new Date('2026-01-01T00:00:00Z')), 0);
});

test('countriesWorked: distinct countries, school excluded', () => {
  assert.equal(countriesWorked([
    { line: 'school', country: 'ES' }, { line: 'rail', country: 'QA' }, { line: 'rail', country: 'QA' }, { line: 'defense', country: 'PT' },
  ]), 2);
  assert.equal(countriesWorked(about.stations), 5);
});

test('splitLink: text around the marker; null without one', () => {
  assert.deepEqual(splitLink('a {link} b'), ['a ', ' b']);
  assert.deepEqual(splitLink('{link}'), ['', '']);
  assert.equal(splitLink('{lin} k'), null);
});

test('lineProgress: 0 before the list reaches the reading line, 1 once it is past, linear between', () => {
  // viewport 1000 → reading line at 600.
  assert.equal(lineProgress(600, 2000, 1000), 0);
  assert.equal(lineProgress(-1400, 2000, 1000), 1);
  assert.equal(lineProgress(-400, 2000, 1000), 0.5);
  assert.equal(lineProgress(5000, 2000, 1000), 0);
  assert.equal(lineProgress(-9000, 2000, 1000), 1);
  assert.equal(lineProgress(0, 0, 1000), 0);
});

test('stationsReached: a station lights the moment the train reaches its dot', () => {
  const offsets = [0, 300, 600];
  assert.equal(stationsReached(0, 1000, offsets), 1);
  assert.equal(stationsReached(0.299, 1000, offsets), 1);
  assert.equal(stationsReached(0.3, 1000, offsets), 2);
  assert.equal(stationsReached(1, 1000, offsets), 3);
});

test('initials: first and last name, accents stripped', () => {
  assert.equal(initials('Daniel Malaco'), 'DM');
  assert.equal(initials('Álvaro de Sá Óscar'), 'AO');
  assert.equal(initials('Daniel'), 'D');
  assert.equal(initials(''), '');
});

test('monogram: 7 rows of equal width, two chars per cell, unknown letters skipped', () => {
  const rows = monogram('D?M');
  assert.equal(rows.length, 7);
  assert.equal(new Set(rows.map((r) => r.length)).size, 1);
  assert.equal(rows[0].length, 5 * 2 + 2 + 5 * 2);
  // The D's top row is ink-ink-ink-ink-blank.
  assert.match(rows[0].slice(0, 10), /^[01]{8} {2}$/);
  assert.deepEqual(monogram('??'), []);
});

test('aboutIssues: map coordinates must be [lat, lon] in range', () => {
  for (const bad of [[51.53, 25.29, 0], [95, 10], [10, -181], ['25', 51], [Number.NaN, 0]]) {
    const d = clone();
    d.stations[1].at = bad;
    assert.deepEqual(aboutIssues(d), ['station 1 (doha): at must be [lat, lon] in degrees'], String(bad));
  }
  const d = clone();
  d.stations[1].company = '';
  assert.deepEqual(aboutIssues(d), ['station 1 (doha): company must be a non-empty string']);
});

const geo = JSON.parse(readFileSync(new URL('../src/data/attack-map-geo.json', import.meta.url), 'utf8'));
const box = { west: -62, east: 66, north: 72, south: -34 };

test('landCells: real land, real sea, and nothing outside the box', () => {
  const cells = landCells(geo, box);
  const has = (lat, lon) => cells.some(([a, o]) => a === lat && o === lon);
  // Cell centres sit on odd degrees (2° grid): Portugal and Qatar are land,
  // the mid-Atlantic and the Mediterranean off Sicily are not.
  assert.ok(has(41, -7), 'northern Portugal');
  assert.ok(has(25, 51), 'Qatar');
  assert.ok(!has(41, -31), 'Atlantic');
  assert.ok(!has(35, 17), 'Ionian Sea');
  assert.ok(cells.every(([lat, lon]) => lat <= 72 && lat >= -34 && lon >= -62 && lon <= 66));
});

test('project: box corners map to the canvas corners', () => {
  assert.deepEqual(project([72, -62], box, 640, 530), [0, 0]);
  assert.deepEqual(project([-34, 66], box, 640, 530), [640, 530]);
  assert.deepEqual(project([19, 2], box, 640, 530), [320, 265]);
});

test('mapPoints: one label per company cluster, school and unplaceable stations left out', () => {
  const pts = mapPoints(about.stations, geo.centroids);
  assert.deepEqual(pts.map((p) => [p.company, p.label]), [
    ['Thales', true], ['Thales', true], ['Efacec', true], ['Efacec', false], ['Hardsecure', true], ['Ascendi', true],
  ]);
  // Hardsecure has no `at`: it falls back to Portugal's centroid.
  assert.deepEqual(pts[4].at, geo.centroids.PT);
  assert.deepEqual(pts.map((p) => p.index), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(mapPoints([{ line: 'rail', company: 'X', country: 'ZZ' }], geo.centroids), []);
});
