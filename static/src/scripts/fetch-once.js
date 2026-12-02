// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// One request per URL and per page: several modules on the same page (e.g.
// the Verified boot and the home page's proof strip) ask the Worker for the
// same JSON, but only one request goes out. The module is shared by the
// bundler, so the cache lives as long as the page does. Failures aren't cached.
const cache = new Map();

export function fetchJsonOnce(url) {
  if (!cache.has(url)) {
    const p = fetch(url, { headers: { accept: 'application/json' } }).then((res) => {
      if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) {
        throw new Error(`HTTP ${res.status}`);
      }
      return res.json();
    });
    p.catch(() => cache.delete(url));
    cache.set(url, p);
  }
  return cache.get(url);
}
