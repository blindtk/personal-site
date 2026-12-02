// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { keywordPattern, scoreSteps, verdict, markTerms } from '../src/scripts/scorer-demo.js';

// Exemplos gerados pelo próprio star_organizer.py (ver o _comment do JSON).
const demo = JSON.parse(readFileSync(new URL('../../content/star-organizer-demo.json', import.meta.url), 'utf8'));

test('scoreSteps: as somas por categoria coincidem com Category.score() do Python', () => {
  for (const repo of demo.repos) {
    const steps = scoreSteps(repo, demo.weights);
    for (const c of repo.categories) {
      const mine = steps.filter((s) => s.slug === c.slug);
      assert.equal(mine.reduce((n, s) => n + s.points, 0), c.score, `${repo.name} · ${c.slug}`);
      assert.equal(mine.at(-1).total, c.score);
    }
  }
});

test('verdict: a mesma primária e as mesmas etiquetas que categorize()', () => {
  for (const repo of demo.repos) {
    const v = verdict(repo.categories, demo.threshold);
    assert.equal(v.primary ?? 'misc-tools', repo.expected.primary, repo.name);
    assert.equal(v.primary === null, repo.expected.fallback);
    assert.deepEqual(v.tags, repo.expected.tags, repo.name);
  }
});

test('verdict: empate desfaz-se pela ordem do YAML; o limiar conta a partir de exatamente 2', () => {
  const tie = [{ slug: 'b', order: 8, score: 5 }, { slug: 'a', order: 5, score: 5 }];
  assert.equal(verdict(tie, 2).primary, 'a');
  assert.equal(verdict(tie.map((c) => ({ ...c, order: -c.order })), 2).primary, 'b');
  assert.equal(verdict([{ slug: 'x', order: 0, score: 2 }], 2).primary, 'x');
  assert.equal(verdict([{ slug: 'x', order: 0, score: 1 }], 2).primary, null);
});

test('keywordPattern: os casos do CLAUDE.md do star-organizer', () => {
  for (const s of ['self-hosted', 'self hosted', 'selfhosted', 'Self-Hosted']) assert.ok(keywordPattern('self-hosted').test(s), s);
  assert.ok(keywordPattern('llm').test('LLMs'));
  assert.ok(!keywordPattern('llm').test('llmops'));
  assert.ok(!keywordPattern('vpn').test('openvpnd'));
  // E cada palavra-chave que o Python registou bate no texto do repositório.
  for (const repo of demo.repos) {
    const hay = [repo.name.split('/')[1], repo.description, repo.topics.join(' ')].join(' ');
    for (const c of repo.categories) for (const kw of c.keywords) assert.ok(keywordPattern(kw).test(hay), `${repo.name}: ${kw}`);
  }
});

test('markTerms: segmentos juntos dão o texto; o realce cai no sítio certo', () => {
  const text = 'E-mails, subdomains and names Harvester - OSINT';
  const segs = markTerms(text, ['osint', 'mail']);
  assert.equal(segs.map((s) => s.text).join(''), text);
  assert.deepEqual(segs.filter((s) => s.hits.length).map((s) => [s.text, s.hits]), [['mails', [1]], ['OSINT', [0]]]);
  assert.deepEqual(markTerms('red team redteam', ['red team']).filter((s) => s.hits.length).map((s) => s.text), ['red team', 'redteam']);
});
