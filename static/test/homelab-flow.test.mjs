// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decideFlow, policyIssues } from '../src/scripts/homelab-flow.js';

const policy = JSON.parse(readFileSync(new URL('../../content/homelab-policy.json', import.meta.url), 'utf8'));

test('policyIssues: the published policy is valid', () => {
  assert.deepEqual(policyIssues(policy), []);
});

test('decideFlow: the bench manages every other segment', () => {
  for (const to of ['vault', 'archive', 'workshop']) {
    const r = decideFlow(policy, 'bench', to);
    assert.equal(r.verdict, 'allow', to);
    assert.equal(r.rule.from, 'bench');
  }
});

test('decideFlow: the rule is directional — the reverse path is denied by default', () => {
  assert.deepEqual(decideFlow(policy, 'vault', 'bench'), { verdict: 'deny', rule: null });
  assert.deepEqual(decideFlow(policy, 'workshop', 'vault'), { verdict: 'deny', rule: null });
});

test('decideFlow: same segment and unknown ids never become "allowed"', () => {
  assert.equal(decideFlow(policy, 'vault', 'vault').verdict, 'same');
  for (const [from, to] of [['*', 'vault'], ['vault', '*'], ['__proto__', 'vault'], ['bench', 'toString'], [undefined, 'vault']]) {
    assert.equal(decideFlow(policy, from, to).verdict, 'invalid', `${from}→${to}`);
  }
});

test('decideFlow: a broken policy fails closed, even if a rule would match', () => {
  const typo = { ...policy, rules: [{ ...policy.rules[0], from: 'bnech' }] };
  assert.deepEqual(policyIssues(typo), ['rule 0: unknown from bnech']);
  assert.equal(decideFlow(typo, 'bench', 'vault').verdict, 'invalid');
  const allowAll = { ...policy, default: 'allow' };
  assert.equal(decideFlow(allowAll, 'workshop', 'vault').verdict, 'invalid');
});

test('policyIssues: repeated and invalid ids and reasons without both languages', () => {
  const bad = {
    default: 'deny',
    segments: [{ id: 'vault' }, { id: 'vault' }, { id: 'Bad Id' }],
    rules: [{ from: 'vault', to: 'nowhere', reason: { pt: 'x' } }],
  };
  assert.deepEqual(policyIssues(bad), [
    'bad segment id: Bad Id',
    'duplicate segment id',
    'rule 0: unknown to nowhere',
    'rule 0: reason needs pt and en',
  ]);
  assert.deepEqual(policyIssues(null), ['policy is not an object']);
});
