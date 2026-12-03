// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsp, analyzeCsp, gradeFor, gradeTone } from '../src/scripts/csp-lint.js';

const ids = (r) => r.findings.map((f) => f.id);
const has = (r, id) => ids(r).includes(id);
const finding = (r, id) => r.findings.find((f) => f.id === id);
const row = (r, name) => r.rows.find((x) => x.name === name);

test('parseCsp: splits directives, lowercases the name, joins multiple lines', () => {
  const { map, order, count } = parseCsp("default-src 'self';\nSCRIPT-SRC 'self' 'unsafe-inline'");
  assert.equal(count, 2);
  assert.deepEqual(order, ['default-src', 'script-src']);
  assert.deepEqual(map.get('script-src').tokens, ["'self'", "'unsafe-inline'"]);
});

test('parseCsp: the first occurrence wins and the repeat is flagged', () => {
  const { map } = parseCsp("script-src 'self'; script-src 'none'");
  assert.deepEqual(map.get('script-src').tokens, ["'self'"]);
  assert.equal(map.get('script-src').duplicate, true);
});

test('parseCsp: empty or invalid text → zero directives', () => {
  assert.equal(parseCsp('').count, 0);
  assert.equal(parseCsp('   ;;  ').count, 0);
  assert.equal(parseCsp(null).count, 0);
});

test('unsafe-inline without nonce/hash in script-src is a serious failure', () => {
  const r = analyzeCsp("default-src 'self'; script-src 'self' 'unsafe-inline'");
  assert.ok(has(r, 'script-unsafe-inline'));
  assert.equal(finding(r, 'script-unsafe-inline').level, 'bad');
  assert.ok(!has(r, 'script-unsafe-inline-nonce'));
});

test("unsafe-inline with a nonce present is ignored by modern browsers (info, not bad)", () => {
  const r = analyzeCsp("script-src 'self' 'unsafe-inline' 'nonce-abc123=='");
  assert.ok(has(r, 'script-unsafe-inline-nonce'));
  assert.ok(!has(r, 'script-unsafe-inline'));
  assert.ok(has(r, 'script-nonce'));
});

test("strict-dynamic also neutralises unsafe-inline", () => {
  const r = analyzeCsp("script-src 'self' 'unsafe-inline' 'strict-dynamic' 'nonce-x'");
  assert.ok(has(r, 'script-unsafe-inline-nonce'));
  assert.ok(has(r, 'script-strict-dynamic'));
});

test('full wildcard in script-src is a serious failure; host wildcard is a warning with the token', () => {
  const r = analyzeCsp("script-src * https://cdn.exemplo.com *.googleapis.com");
  assert.ok(has(r, 'script-wildcard'));
  assert.equal(finding(r, 'script-wildcard').level, 'bad');
  const host = finding(r, 'script-wildcard-host');
  assert.ok(host);
  assert.equal(host.token, '*.googleapis.com');
});

test("bare scheme (https:) in script-src is a warning", () => {
  const r = analyzeCsp("script-src 'self' https:");
  const f = finding(r, 'script-scheme');
  assert.ok(f);
  assert.equal(f.token, 'https:');
});

test('missing script-src falls back to default-src, with no missing-directive finding', () => {
  const withDefault = analyzeCsp("default-src 'self' 'unsafe-inline'");
  assert.ok(!has(withDefault, 'script-missing'));
  // herda o unsafe-inline do default-src
  assert.ok(has(withDefault, 'script-unsafe-inline'));
  const noDefault = analyzeCsp("img-src 'self'");
  assert.ok(has(noDefault, 'script-missing'));
});

test('missing object-src / base-uri / frame-ancestors are flagged', () => {
  const r = analyzeCsp("default-src 'self'");
  assert.ok(has(r, 'object-src-missing'));
  assert.ok(has(r, 'base-uri-missing'));
  assert.ok(has(r, 'frame-ancestors-missing'));
});

test("default-src 'none' makes a missing object-src harmless", () => {
  const r = analyzeCsp("default-src 'none'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'");
  assert.ok(!has(r, 'object-src-missing'));
  assert.ok(has(r, 'default-src-none'));
});

test('generic wildcard in img-src is a warning with the directive in the finding', () => {
  const r = analyzeCsp("default-src 'self'; img-src *");
  const f = finding(r, 'wildcard');
  assert.ok(f);
  assert.equal(f.dir, 'img-src');
});

test('hardening is recognised as ok/info', () => {
  const r = analyzeCsp("default-src 'none'; script-src 'nonce-x'; base-uri 'none'; frame-ancestors 'none'; upgrade-insecure-requests; require-trusted-types-for 'script'; report-to csp");
  assert.ok(has(r, 'upgrade-insecure'));
  assert.ok(has(r, 'trusted-types'));
  assert.ok(has(r, 'reporting'));
});

test('report-uri without report-to is flagged as legacy', () => {
  const r = analyzeCsp("default-src 'self'; report-uri /csp");
  assert.ok(has(r, 'report-uri-legacy'));
});

test('unknown directive is info', () => {
  const r = analyzeCsp("default-src 'self'; foo-src 'self'");
  const f = finding(r, 'unknown-directive');
  assert.ok(f);
  assert.equal(f.dir, 'foo-src');
});

test('empty text returns the empty state without crashing', () => {
  const r = analyzeCsp('');
  assert.equal(r.empty, true);
  assert.equal(r.grade, '—');
  assert.deepEqual(r.rows, []);
});

test('table: present directives with a verdict and missing recommended ones as miss', () => {
  const r = analyzeCsp("script-src 'self' 'unsafe-inline'; frame-ancestors 'none'");
  const script = row(r, 'script-src');
  assert.equal(script.verdict, 'bad');
  // the unsafe-inline token comes flagged 'bad' for highlighting
  assert.ok(script.tokens.some((t) => t.t === "'unsafe-inline'" && t.flag === 'bad'));
  assert.equal(row(r, 'frame-ancestors').verdict, 'ok');
  const baseUri = row(r, 'base-uri');
  assert.ok(baseUri.missing);
  assert.equal(baseUri.verdict, 'miss');
  assert.equal(baseUri.recommend, "'none'");
});

test('gradeFor: deterministic, monotonic penalty', () => {
  assert.equal(gradeFor({ bad: 0, warn: 0 }), 'A');
  assert.equal(gradeFor({ bad: 0, warn: 1 }), 'A');
  assert.equal(gradeFor({ bad: 0, warn: 2 }), 'B');
  assert.equal(gradeFor({ bad: 1, warn: 0 }), 'B');
  assert.equal(gradeFor({ bad: 1, warn: 2 }), 'C');
  assert.equal(gradeFor({ bad: 2, warn: 2 }), 'D');
  assert.equal(gradeFor({ bad: 3, warn: 1 }), 'F');
});

test('gradeTone maps to the CSS data-grade values', () => {
  assert.equal(gradeTone('A'), 'good');
  assert.equal(gradeTone('C'), 'mid');
  assert.equal(gradeTone('F'), 'bad');
});

test('a strong, complete policy has no serious findings', () => {
  const strong = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; upgrade-insecure-requests";
  const r = analyzeCsp(strong);
  assert.equal(r.counts.bad, 0);
  assert.ok(/^A/.test(r.grade));
});
