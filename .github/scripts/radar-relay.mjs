// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Fetches the Radar feeds that block datacenter networks (sources with a
// `relay` in dynamic/worker/src/lib/radar-feed.js — today only CNCS, which
// answers Workers with a non-standard 513 and resets connections from
// GitHub-hosted runners), cuts each down with trimFeed and writes it to
// <out-dir>/<file>, the file the Worker reads from the radar-relay branch.
// Run by the `ops-radar-relay` workflow of the owner's private homelab repo,
// on its self-hosted runner (residential line), which checks out this
// repo's `main` and pushes the result with a deploy key. Nothing in this
// repo runs it on a schedule. The parsing and the trim are the Worker's own
// functions, tested in dynamic/worker/test/.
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

const describe = (err) => `${err?.message ?? String(err)}${err?.cause ? ` (cause: ${err.cause.code ?? ''} ${err.cause.message ?? String(err.cause)})` : ''}`;

// CNCS's anti-DDoS layer resets the first connection from an address it
// hasn't seen (seen from the homelab runner on 2026-12-05: the first fetch got
// ECONNRESET, the next ones 200). Network errors get two more tries, a few
// seconds apart; an HTTP status or a timeout does not — those are answers.
const ATTEMPTS = 3;
async function fetchRetrying(url, init) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(60_000) });
    } catch (err) {
      if (attempt >= ATTEMPTS || err?.name === 'TimeoutError') throw err;
      console.log(`radar-relay: attempt ${attempt} failed — ${sanitizeForLog(describe(err), 400)}; retrying`);
      await new Promise((r) => setTimeout(r, 5000 * attempt));
    }
  }
}

let failed = 0;
for (const src of RADAR_SOURCES.filter((s) => s.relay)) {
  try {
    if (!src.url.startsWith(RELAY_BASE)) throw new Error('relayed source must read from RELAY_BASE');
    const res = await fetchRetrying(src.relay.url, {
      headers: {
        'user-agent': 'personal-site-radar-relay (+https://danielmala.co/radar/)',
        accept: 'application/rss+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.5',
      },
      redirect: 'manual',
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
    // "fetch failed"; the reason (ECONNRESET, a TLS code…) is in `cause`.
    console.error(`::error::radar-relay: ${src.id} — ${sanitizeForLog(describe(err), 400)}`);
  }
}
process.exit(failed ? 1 : 0);
