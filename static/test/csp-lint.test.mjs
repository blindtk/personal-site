// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCsp, splitPolicies, analyzeCsp, gradeFor, gradeTone, withoutToken, withDirective } from '../src/scripts/csp-lint.js';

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

test("bare scheme (https:) in script-src is a serious failure: any host fits", () => {
  const r = analyzeCsp("script-src 'self' https:");
  const f = finding(r, 'script-scheme');
  assert.ok(f);
  assert.equal(f.token, 'https:');
  assert.equal(f.level, 'bad');
  assert.equal(finding(analyzeCsp("script-src 'self' blob:"), 'script-scheme').level, 'warn');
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

// https://csp.withgoogle.com/docs/strict-csp.html: https: and 'unsafe-inline'
// are there only for old browsers, and CSP3 browsers ignore both.
test("the recommended strict CSP gets an A: 'strict-dynamic' voids its fallbacks", () => {
  const r = analyzeCsp("object-src 'none'; script-src 'nonce-r4nd0m' 'unsafe-inline' 'strict-dynamic' https: http:; base-uri 'none'; frame-ancestors 'self'");
  assert.equal(r.counts.bad, 0);
  assert.equal(r.grade, 'A');
  assert.equal(row(r, 'script-src').verdict, 'ok');
});

test("'strict-dynamic' with no nonce or hash is flagged: nothing would load", () => {
  const r = analyzeCsp("script-src 'self' 'strict-dynamic'");
  assert.ok(has(r, 'script-strict-dynamic-alone'));
  assert.ok(!has(r, 'script-strict-dynamic'));
});

test('splitPolicies: the header line, several headers, comma lists and <meta>', () => {
  assert.deepEqual(splitPolicies("Content-Security-Policy: default-src 'self'").policies, ["default-src 'self'"]);
  assert.deepEqual(
    splitPolicies("HTTP/2 200\r\ncontent-security-policy: default-src 'self';\r\n  img-src https://a.example\r\nx-frame-options: DENY\r\n").policies,
    ["default-src 'self';\r\n  img-src https://a.example"],
  );
  assert.equal(splitPolicies("default-src 'self', script-src 'none'").policies.length, 2);
  assert.deepEqual(splitPolicies(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'">`).policies, ["default-src 'none'"]);
  assert.equal(splitPolicies("Content-Security-Policy-Report-Only: default-src 'self'").reportOnly, true);
  assert.deepEqual(splitPolicies(' , ;').policies, []);
});

test('a pasted header line gives the same verdict as its value', () => {
  const v = "default-src 'none'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'";
  assert.deepEqual(analyzeCsp(`Content-Security-Policy: ${v}`), analyzeCsp(v));
});

test('junk gets no grade', () => {
  const r = analyzeCsp('hello world; <b>x</b>');
  assert.equal(r.unrecognised, true);
  assert.equal(r.grade, '—');
});

test('one serious finding caps the grade at D, however good the rest is', () => {
  const r = analyzeCsp("default-src 'none'; script-src 'self' 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
  assert.equal(r.counts.warn, 0);
  assert.equal(r.grade, 'D');
});

test("an inherited or sub-directive 'unsafe-inline' is reported under the directive that has it", () => {
  assert.equal(finding(analyzeCsp("default-src 'unsafe-inline'"), 'script-unsafe-inline').dir, 'default-src');
  assert.equal(finding(analyzeCsp("script-src 'self'; script-src-elem 'unsafe-inline'"), 'script-unsafe-inline').dir, 'script-src-elem');
});

test('base-uri with a wildcard is not reported as safe', () => {
  assert.ok(has(analyzeCsp("default-src 'none'; base-uri *"), 'base-uri-open'));
  assert.ok(!has(analyzeCsp("default-src 'none'; base-uri *"), 'base-uri-ok'));
});

test("an empty source list counts as 'none'", () => {
  const r = analyzeCsp("default-src 'self'; object-src; base-uri 'none'");
  assert.ok(!has(r, 'object-src-open'));
  assert.deepEqual(row(r, 'object-src').tokens, []);
});

test('ui: every finding the analyser can return has a message in both languages', async () => {
  const { ui } = await import('../src/i18n/ui.ts');
  const src = readFileSync(new URL('../src/scripts/csp-lint.js', import.meta.url), 'utf8');
  const used = [...src.matchAll(/add\([^']*(?:'(?:bad|warn|ok|info)'[^']*)+'([a-z-]+)'/g)].map((m) => m[1]);
  assert.ok(used.length > 25);
  for (const lang of ['pt', 'en']) for (const id of used) assert.ok(ui[lang].tools.csp.findings[id], `${lang}: ${id}`);
});

test('withoutToken: takes out one value; a directive left empty says none', () => {
  const csp = "script-src 'self' 'unsafe-inline'; img-src *";
  assert.equal(withoutToken(csp, 'script-src', "'unsafe-inline'"), "script-src 'self'; img-src *");
  assert.equal(withoutToken(csp, 'img-src', '*'), "script-src 'self' 'unsafe-inline'; img-src 'none'");
  assert.equal(withoutToken(csp, 'font-src', '*'), csp, 'no such directive');
});

test('withDirective: adds what is missing, never replaces, and reads a pasted header', () => {
  assert.equal(withDirective("script-src 'self'", 'base-uri', "'none'"), "script-src 'self'; base-uri 'none'");
  assert.equal(withDirective("base-uri 'self'", 'base-uri', "'none'"), "base-uri 'self'");
  assert.equal(withDirective("Content-Security-Policy: script-src 'self'", 'base-uri', "'none'"), "script-src 'self'; base-uri 'none'");
});

test('a repair keeps the other policies, and which of them only report', () => {
  const two = "script-src 'self' 'unsafe-inline', frame-ancestors 'none'";
  assert.equal(withoutToken(two, 'script-src', "'unsafe-inline'"), "script-src 'self', frame-ancestors 'none'");
  assert.equal(withDirective(two, 'base-uri', "'none'"), "script-src 'self' 'unsafe-inline'; base-uri 'none', frame-ancestors 'none'");

  const mixed = "Content-Security-Policy: script-src *\nContent-Security-Policy-Report-Only: img-src 'self'";
  const fixed = withoutToken(mixed, 'script-src', '*');
  assert.equal(fixed, "Content-Security-Policy: script-src 'none'\nContent-Security-Policy-Report-Only: img-src 'self'");

  const reporting = withoutToken("Content-Security-Policy-Report-Only: script-src 'self' *", 'script-src', '*');
  assert.deepEqual(splitPolicies(reporting), { policies: ["script-src 'self'"], reportOnly: true });
});
