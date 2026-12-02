// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The Cloudflare Pages build runs its own `npm clean-install` before the
// build command; this file is what stops the dependencies' install scripts
// (esbuild) from running there. Deleting it re-enables them without a sign.
test('static/.npmrc disables lifecycle scripts of dependencies', () => {
  const rc = readFileSync(new URL('../.npmrc', import.meta.url), 'utf8');
  const active = rc.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  assert.ok(active.includes('ignore-scripts=true'), active.join(' | '));
});
