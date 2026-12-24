// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cvFrom } from '../src/scripts/cv.js';

const st = (id, org, role, period, line = 'rail') => ({ id, org, line, role: { en: role }, period: { en: period } });
const shape = (list) => cvFrom(list).jobs.map((j) => `${j.org}/${j.role.en}: ${j.stations.map((s) => s.id).join('+')}`);

test('cvFrom: most recent job first, two projects of one job together', () => {
  assert.deepEqual(shape([
    st('a', 'X', 'Eng', '2017'), st('b', 'X', 'Eng', '2017'), st('c', 'Y', 'Eng', '2019'),
  ]), ['Y/Eng: c', 'X/Eng: a+b']);
});

test('cvFrom: a promotion or a return to the same employer is a separate job', () => {
  assert.deepEqual(shape([
    st('a', 'X', 'Eng', '2017'), st('b', 'X', 'Lead', '2018'), st('c', 'Y', 'Eng', '2019'), st('d', 'X', 'Lead', '2018'),
  ]), ['X/Lead: d', 'Y/Eng: c', 'X/Lead: b', 'X/Eng: a']);
});

test('cvFrom: a degree is education, never a job', () => {
  const { jobs, education } = cvFrom([{ id: 'u', org: 'U', line: 'school', period: { en: '2009' } }, st('a', 'X', 'Eng', '2017')]);
  assert.equal(jobs.length, 1);
  assert.deepEqual(education.map((e) => e.id), ['u']);
});
