// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// /data/catalog.json — the whole repository catalogue for /links/, which
// only carries the first cards of each category in its HTML. One file for
// both languages; validated by lib/catalog.ts at build time.
import type { APIRoute } from 'astro';
import { getCatalog } from '../../lib/catalog';

export const GET: APIRoute = () => new Response(JSON.stringify(getCatalog().categories), {
  headers: { 'content-type': 'application/json; charset=utf-8' },
});
