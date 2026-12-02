// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scopeBlips, nearestBlip, hashUnit } from '../src/scripts/radar-scope.js';

const now = Date.parse('2026-11-28T12:00:00Z');
const day = 86_400_000;
const sources = [
  { name: 'CNCS', type: 'alert' }, { name: 'CERT-EU', type: 'alert' },
  { name: 'NCSC UK', type: 'alert' }, { name: 'CISA KEV', type: 'alert' },
];
const item = (source, ageDays, url = `https://example.org/${source}/${ageDays}`) =>
  ({ title: `t ${source} ${ageDays}`, url, date: new Date(now - ageDays * day), source, type: 'alert' });

test('hashUnit: FNV-1a conhecido e dentro de [0, 1)', () => {
  // FNV-1a 32 de "" é 0x811c9dc5; de "a" é 0xe40c292c
  assert.equal(hashUnit(''), 0x811c9dc5 / 2 ** 32);
  assert.equal(hashUnit('a'), 0xe40c292c / 2 ** 32);
  for (const s of ['x', 'https://www.cisa.gov/kev', 'ç']) { const u = hashUnit(s); assert.ok(u >= 0 && u < 1); }
});

test('scopeBlips: cada item fica no setor da sua fonte, mais longe quanto mais velho', () => {
  const { sectors, blips } = scopeBlips([item('CERT-EU', 1), item('CERT-EU', 20), item('CISA KEV', 0)], sources, now);
  assert.equal(sectors.length, 4);
  for (const b of blips) {
    const s = sectors.find((x) => x.name === b.item.source);
    assert.ok(b.angle > s.start && b.angle < s.end, `${b.item.source} fora do setor`);
    assert.ok(Math.abs(Math.hypot(b.x, b.y) - b.r) < 1e-9);
  }
  const [fresh, old] = blips.filter((b) => b.item.source === 'CERT-EU').sort((a, b) => a.ageDays - b.ageDays);
  assert.ok(fresh.r < old.r);
});

test('scopeBlips: fronteira exata dos 30 dias — 30 entra, 30 e um ms não', () => {
  const at = { ...item('CNCS', 0), date: new Date(now - 30 * day) };
  const past = { ...item('CNCS', 0), url: 'https://example.org/z', date: new Date(now - 30 * day - 1) };
  const r = scopeBlips([at, past], sources, now);
  assert.equal(r.blips.length, 1);
  assert.equal(r.blips[0].r, 0.95);
  assert.equal(r.older, 1);
});

test('scopeBlips: o mesmo item cai sempre no mesmo sítio; fonte desconhecida ou data inválida ficam fora', () => {
  const a = scopeBlips([item('NCSC UK', 3)], sources, now).blips[0];
  const b = scopeBlips([item('NCSC UK', 3)], sources, now).blips[0];
  assert.equal(a.angle, b.angle);
  const r = scopeBlips([item('Desconhecida', 1), { ...item('CNCS', 1), date: new Date(NaN) }, null], sources, now);
  assert.deepEqual([r.blips.length, r.older], [0, 0]);
  assert.equal(scopeBlips([item('CNCS', -2)], sources, now).blips[0].ageDays, 0, 'futuro → centro');
});

test('nearestBlip: o mais perto dentro do raio, ou null', () => {
  const blips = [{ x: 0, y: 0 }, { x: 0.5, y: 0 }];
  assert.equal(nearestBlip(blips, 0.4, 0, 0.2), blips[1]);
  assert.equal(nearestBlip(blips, 0.25, 0.3, 0.1), null);
});
