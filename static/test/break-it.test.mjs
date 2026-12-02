// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classifyOutcome, cspEnforced } from '../src/scripts/break-it.js';

const csp = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8')
  .split('\n').find((l) => l.trim().startsWith('Content-Security-Policy:'))
  .split('Content-Security-Policy:')[1].trim();

// Mensagens reais do Chromium com a CSP deste site.
const ttHtml = new TypeError("Failed to set the 'innerHTML' property on 'Element': This document requires 'TrustedHTML' assignment.");
const ttUrl = new TypeError("Failed to construct 'Worker': This document requires 'TrustedScriptURL' assignment.");
const ttScript = new TypeError("Failed to set the 'text' property on 'HTMLScriptElement': This document requires 'TrustedScript' assignment.");
const evalErr = new EvalError("Refused to evaluate a string as JavaScript because 'unsafe-eval' is not an allowed source of script in the following Content Security Policy directive: \"script-src 'self'\".");

test('classifyOutcome: Trusted Types, com o sink certo', () => {
  assert.deepEqual(classifyOutcome({ error: ttHtml }), { blocked: true, by: 'trusted-types', directive: 'require-trusted-types-for', sink: 'TrustedHTML' });
  assert.equal(classifyOutcome({ error: ttUrl }).sink, 'TrustedScriptURL');
  assert.equal(classifyOutcome({ error: ttScript }).sink, 'TrustedScript');
});

test('classifyOutcome: Trusted Types ganha à violação de CSP que vem junto', () => {
  const r = classifyOutcome({ error: ttUrl, violations: [{ effectiveDirective: 'worker-src' }] });
  assert.equal(r.by, 'trusted-types');
});

test('classifyOutcome: violação de CSP dá a diretiva efetiva', () => {
  assert.deepEqual(classifyOutcome({ error: new TypeError('Failed to fetch'), violations: [{ effectiveDirective: 'connect-src' }] }),
    { blocked: true, by: 'csp', directive: 'connect-src', sink: null });
  assert.equal(classifyOutcome({ violations: [{ effectiveDirective: 'frame-src' }] }).directive, 'frame-src');
  assert.equal(classifyOutcome({ violations: [{ effectiveDirective: 'require-trusted-types-for' }] }).by, 'trusted-types');
});

test('classifyOutcome: eval recusado pela CSP', () => {
  assert.deepEqual(classifyOutcome({ error: evalErr }), { blocked: true, by: 'csp', directive: 'script-src', sink: null });
});

test('classifyOutcome: se o efeito aconteceu, não foi bloqueado — mesmo com violações', () => {
  assert.deepEqual(classifyOutcome({ ran: true, violations: [{ effectiveDirective: 'style-src-attr' }] }),
    { blocked: false, by: 'none', directive: null, sink: null });
});

test('classifyOutcome: sem erro, sem violação e sem efeito — bloqueado, motivo desconhecido', () => {
  assert.deepEqual(classifyOutcome({}), { blocked: true, by: 'none', directive: null, sink: null });
  assert.deepEqual(classifyOutcome(null), { blocked: true, by: 'none', directive: null, sink: null });
});

test('cspEnforced: a CSP de _headers chega; sem CSP, ou com unsafe-*, não', () => {
  assert.equal(cspEnforced(csp), true);
  assert.equal(cspEnforced(null), false);
  assert.equal(cspEnforced(''), false);
  assert.equal(cspEnforced(csp.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")), false);
  assert.equal(cspEnforced(csp.replace("frame-src 'none'", "frame-src https:")), false);
});
