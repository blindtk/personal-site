// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootLines } from '../src/scripts/boot.js';

const S = {
  dnsLabel: 'dns', tlsLabel: 'tls', headersLabel: 'headers', firewallLabel: 'firewall', deployLabel: 'deploy',
  unavailable: 'indisponível', cached: 'em cache', prerendered: 'pré-carregada',
  firewallValue: '{rate}/h travados · 7 d',
  fmtRate: (r) => new Intl.NumberFormat('pt-PT', { maximumFractionDigits: r < 10 ? 1 : 0 }).format(r),
};
const nav = { protocol: 'HTTP/3', dnsMs: 12, dnsCached: false, prerendered: false, fromCache: false };
const full = {
  nav,
  headers: { present: 9, total: 9 },
  mirror: { tlsVersion: 'TLSv1.3', httpProtocol: 'HTTP/3', colo: 'LIS' },
  stoppedPerHour: 3.363,
  deploy: { commit: 'f7af941', ago: 'há 2 h' },
};

test('bootLines: visita normal — cinco factos verificados, por esta ordem', () => {
  assert.deepEqual(bootLines(full, S).map((l) => [l.key, l.value, l.status]), [
    ['dns', '12 ms', 'ok'],
    ['tls', 'TLS 1.3 · HTTP/3 · LIS', 'ok'],
    ['headers', '9/9 ✓', 'ok'],
    ['firewall', '3,4/h travados · 7 d', 'ok'],
    ['deploy', 'f7af941 · há 2 h', 'ok'],
  ]);
});

test('bootLines: um cabeçalho em falta é "warn", não "ok"', () => {
  const l = bootLines({ ...full, headers: { present: 8, total: 9 } }, S).find((x) => x.key === 'headers');
  assert.deepEqual([l.value, l.status], ['8/9 ✗', 'warn']);
});

test('bootLines: DNS em cache e página pré-carregada dizem-no, sem inventar ms (nem DNSSEC)', () => {
  assert.equal(bootLines({ ...full, nav: { ...nav, dnsMs: 0, dnsCached: true } }, S)[0].value, 'em cache');
  assert.equal(bootLines({ ...full, nav: { ...nav, prerendered: true } }, S)[0].value, 'pré-carregada');
});

test('bootLines: sem Worker — o que não deu para verificar fica "indisponível"', () => {
  const lines = bootLines({ ...full, mirror: null, stoppedPerHour: null, headers: null, nav: null }, S);
  assert.deepEqual(lines.map((l) => [l.key, l.status]), [
    ['dns', 'na'], ['tls', 'na'], ['headers', 'na'], ['firewall', 'na'], ['deploy', 'ok'],
  ]);
  // o protocolo da navegação sozinho ainda é um facto verificado
  assert.equal(bootLines({ ...full, mirror: null }, S)[1].value, 'HTTP/3');
});

test('bootLines: taxa inválida ou contagem total vazia não viram números', () => {
  for (const r of [NaN, -1, Infinity, '3']) {
    assert.equal(bootLines({ ...full, stoppedPerHour: r }, S)[3].status, 'na', String(r));
  }
  assert.equal(bootLines({ ...full, headers: { present: 0, total: 0 } }, S)[2].status, 'na');
});
