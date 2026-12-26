// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// verify-worker's job gets the Access/WAF secrets and can write Issues. Any app
// with checks:write can create a check run with the right name and branch, so
// the job's `if:` also has to pin the app id. The expression is valid
// JavaScript: it is run here as it is written in the workflow.
const yml = readFileSync(new URL('../../.github/workflows/verify-worker.yml', import.meta.url), 'utf8');
const condition = yml.match(/^ {4}if: >-\n((?: {6}.*\n)+)/m)[1];
const runs = (github) => runInNewContext(condition, { github, startsWith: (s, p) => s.startsWith(p) });

const checkRun = ({ id = 85455, name = 'Workers Builds: personal-site-worker', conclusion = 'success', branch = 'main' } = {}) => ({
  event_name: 'check_run',
  event: { check_run: { app: { id }, name, conclusion, check_suite: { head_branch: branch } } },
});

test('verify-worker: only the Cloudflare app can start it with a check run', () => {
  assert.equal(runs(checkRun()), true);
  assert.equal(runs({ event_name: 'schedule' }), true);
  for (const other of [{ id: 15368 }, { name: 'Cloudflare Pages' }, { conclusion: 'failure' }, { branch: 'feature' }]) {
    assert.equal(runs(checkRun(other)), false, JSON.stringify(other));
  }
});
