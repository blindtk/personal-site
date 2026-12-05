// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Fetches the Radar feeds that block Cloudflare's network (sources with a
// `relay` in dynamic/worker/src/lib/radar-feed.js — today only CNCS, which
// answers Workers with a non-standard 513), cuts each down with trimFeed and
// writes it to <out-dir>/<file>, the file the Worker reads from the
// radar-relay branch. Run by ops-radar-relay.yml; the parsing and the trim
// are the Worker's own functions, tested in dynamic/worker/test/.
//
// Fails closed: a status other than 2xx, a redirect, a body that hits the
// byte cap (the feed is oldest first, so a cut body would lose exactly the
// newest items) or a document with no valid item exits 1 and writes nothing
// for that source — the copy already on the branch stays as it is.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  RADAR_SOURCES, RELAY_BASE, readCapped, trimFeed, parseFeed,
} from '../../dynamic/worker/src/lib/radar-feed.js';
import { sanitizeForLog } from './lib/log.mjs';

const outDir = process.argv[2];
if (!outDir) {
  console.error('::error::radar-relay: usage: node radar-relay.mjs <out-dir>');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

let failed = 0;
for (const src of RADAR_SOURCES.filter((s) => s.relay)) {
  try {
    if (!src.url.startsWith(RELAY_BASE)) throw new Error('relayed source must read from RELAY_BASE');
    const res = await fetch(src.relay.url, {
      headers: {
        'user-agent': 'personal-site-radar-relay (+https://danielmala.co/radar/)',
        accept: 'application/rss+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.5',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await readCapped(res, src.relay.maxBytes);
    if (Buffer.byteLength(text) >= src.relay.maxBytes) throw new Error(`body reached the ${src.relay.maxBytes}-byte cap`);
    const now = Date.now();
    const out = trimFeed(text, now);
    if (!out || parseFeed(out, now, 1, src.linkHost).length === 0) throw new Error('no valid item in the feed');
    writeFileSync(join(outDir, src.url.slice(RELAY_BASE.length)), out);
    console.log(`${src.id}: ${Buffer.byteLength(text)} bytes in, ${Buffer.byteLength(out)} bytes out`);
  } catch (err) {
    failed++;
    // Node's fetch reports every network or protocol failure as a bare
    // "fetch failed"; the reason (ECONNRESET, a TLS code, a malformed
    // response from an anti-DDoS layer…) is in `cause`.
    const cause = err?.cause ? ` (cause: ${err.cause.code ?? ''} ${err.cause.message ?? String(err.cause)})` : '';
    console.error(`::error::radar-relay: ${src.id} — ${sanitizeForLog(`${err?.message ?? String(err)}${cause}`, 400)}`);
  }
}
process.exit(failed ? 1 : 0);
