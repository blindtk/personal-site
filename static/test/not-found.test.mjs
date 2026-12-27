// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { closestRoute, editDistance, normalizePath } from '../src/scripts/not-found.js';

const ROUTES = ['/', '/en/', '/ferramentas/', '/en/tools/', '/ferramentas/subnets/', '/en/tools/subnets/',
  '/cv/', '/en/cv/', '/guia/', '/en/guide/', '/certificacoes/', '/lab/', '/en/lab/'];

test('editDistance: known vectors', () => {
  assert.equal(editDistance('kitten', 'sitting'), 3);
  assert.equal(editDistance('', 'abc'), 3);
  assert.equal(editDistance('radar', 'radar'), 0);
  assert.equal(editDistance('hahses', 'hashes'), 1, 'two letters swapped');
  assert.equal(editDistance('ab', 'ba'), 1);
});

test('closestRoute: a typo, a missing section and an accent reach the page', () => {
  assert.equal(closestRoute('/feramentas/', ROUTES), '/ferramentas/');
  assert.equal(closestRoute('/ferramentas/subntes/', ROUTES), '/ferramentas/subnets/');
  assert.equal(closestRoute('/subnets', ROUTES), '/ferramentas/subnets/');
  assert.equal(closestRoute('/certifica%C3%A7%C3%B5es/', ROUTES), '/certificacoes/');
  assert.equal(closestRoute('/guia.html', ROUTES), '/guia/');
});

test('closestRoute: keeps the language of the path', () => {
  assert.equal(closestRoute('/en/subnets/', ROUTES), '/en/tools/subnets/');
  assert.equal(closestRoute('/en/labs/', ROUTES), '/en/lab/');
});

test('closestRoute: no guess when nothing is close, and never the home', () => {
  assert.equal(closestRoute('/wp-login.php', ROUTES), null);
  assert.equal(closestRoute('/.env', ROUTES), null);
  assert.equal(closestRoute('/', ROUTES), null);
  assert.equal(closestRoute('/x/', ROUTES), null);
});

test('normalizePath: a broken %-escape does not throw, a huge path is cut', () => {
  assert.equal(normalizePath('/%E0%A4%A/'), '/%e0%a4%a');
  assert.equal(normalizePath(`/${'a'.repeat(5000)}`).length, 200);
});
