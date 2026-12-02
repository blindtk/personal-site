// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeForLog } from '../../.github/scripts/lib/log.mjs';

// The check-*.mjs scripts print outside data (headers, the Observatory API,
// DNS, testssl.sh) on a `::error::…` line. A line break followed by `::` in
// a forged value would start a new workflow command (::add-mask::,
// ::stop-commands::, …).

test('sanitizeForLog: line breaks and control characters cannot start a new line', () => {
  for (const nl of ['\n', '\r', '\r\n', '\x85', '\u2028', '\u2029', '\x1b[31m', '\x00']) {
    const out = sanitizeForLog(`ok${nl}::add-mask::segredo`);
    // eslint-disable-next-line no-control-regex -- the test looks for control characters
    assert.ok(!/[\n\r\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(out), JSON.stringify(nl));
    assert.ok(!out.includes('::'), JSON.stringify(nl));
  }
});

test('sanitizeForLog: "::" in the middle of a line is also defused; normal text passes unchanged', () => {
  assert.equal(sanitizeForLog('a::b'), 'a: :b');
  assert.equal(sanitizeForLog('HTTP/2 200 OK'), 'HTTP/2 200 OK');
  assert.equal(sanitizeForLog(null), 'null');
});

test('sanitizeForLog: truncates at exactly maxLen', () => {
  assert.equal(sanitizeForLog('a'.repeat(200)).length, 200);
  assert.equal(sanitizeForLog('a'.repeat(201)).length, 200);
  assert.equal(sanitizeForLog('a'.repeat(300), 300).length, 300);
});
