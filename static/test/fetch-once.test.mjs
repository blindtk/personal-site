// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchJsonOnce } from '../src/scripts/fetch-once.js';

// The module's cache lives as long as this file: each case uses its own URL.
const json = (body, init) => Response.json(body, init);

/** Replaces fetch for one test: call n gets answers[n] (called), the last one repeats. */
function mockFetch(t, ...answers) {
  let n = 0;
  return t.mock.method(globalThis, 'fetch', async () => answers[Math.min(n++, answers.length - 1)]()).mock;
}

test('fetchJsonOnce: two modules asking for the same URL share one request', async (t) => {
  const fetched = mockFetch(t, () => json({ n: 1 }));
  const [a, b] = [fetchJsonOnce('/shared'), fetchJsonOnce('/shared')];
  assert.deepEqual(await Promise.all([a, b]), [{ n: 1 }, { n: 1 }]);
  await fetchJsonOnce('/shared'); // also after it has settled
  assert.equal(fetched.callCount(), 1);
});

test('fetchJsonOnce: another URL is another request', async (t) => {
  mockFetch(t, () => json({ n: 1 }), () => json({ n: 2 }));
  assert.deepEqual(await fetchJsonOnce('/one'), { n: 1 });
  assert.deepEqual(await fetchJsonOnce('/two'), { n: 2 });
});

const failures = {
  'a network error': () => { throw new TypeError('Failed to fetch'); },
  'a 503 with a JSON body': () => json({ error: 'misconfigured' }, { status: 503 }),
  // The bodies parse as JSON, so only the content-type can turn them away.
  'a 200 served as HTML': () => new Response('{}', { headers: { 'content-type': 'text/html' } }),
  'a 200 with no content-type': () => new Response(new Uint8Array([123, 125])),
};
for (const [name, fail] of Object.entries(failures)) {
  test(`fetchJsonOnce: ${name} rejects, and the next call tries again`, async (t) => {
    const fetched = mockFetch(t, fail, () => json({ ok: true }));
    const url = `/fails/${encodeURIComponent(name)}`;
    await assert.rejects(fetchJsonOnce(url));
    assert.deepEqual(await fetchJsonOnce(url), { ok: true });
    assert.equal(fetched.callCount(), 2);
  });
}
