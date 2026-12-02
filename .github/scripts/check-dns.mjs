// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Checks the production domain's DNS hygiene (SPF, DMARC, CAA, DNSSEC)
// against what is documented in docs/dns-tls.md — source of truth versioned
// in .github/expected-dns.json, same pattern as expected-headers.json. Uses
// `dig` (not Node's dns/ API): it is the only simple way to see the `ad`
// (Authenticated Data) flag of DNSSEC validation — Node's dns/promises
// module talks to the OS resolver and does not expose the response flags,
// only the already-resolved records.
//
// Two classes of finding, by design (see the CAA comment below):
//   - a regression of something already confirmed correct in
//     docs/dns-tls.md (SPF, DMARC, DNSSEC, the 7 CAA records, a CA outside
//     the list) → ::error::, fails the job;
//   - extra CAs that Cloudflare injects and that are already known
//     (caa.allowedExtra) → ::warning::, does not fail the job.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizeForLog } from './lib/log.mjs';

const cfgPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'expected-dns.json');
const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
const { domain } = cfg;

let hardFailures = 0;
let softFailures = 0;

function dig(args) {
  // args never includes outside input — domain/resolvers come only from the
  // JSON versioned in the repo — but execFileSync (an argument array, no
  // shell) is the right way regardless.
  try {
    return execFileSync('dig', args, { encoding: 'utf8', timeout: 10_000 });
  } catch (err) {
    return `DIG_ERROR: ${err?.message ?? String(err)}`;
  }
}

// A TXT value can come split into several quoted strings on the same line
// (RFC 1035's 255-byte limit per string) — join them before looking for
// `v=spf1`/`v=DMARC1`.
function joinQuotedStrings(line) {
  const parts = [...line.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
  return parts.join('');
}

function digTxt(name) {
  const out = dig(['+short', 'TXT', name]);
  if (out.startsWith('DIG_ERROR')) return { error: out };
  return {
    lines: out.split('\n').map((l) => l.trim()).filter(Boolean).map(joinQuotedStrings),
  };
}

console.log(`Checking DNS hygiene for ${domain}\n`);

// --- SPF ---------------------------------------------------------------
{
  const { lines, error } = digTxt(domain);
  if (error) {
    console.error(`::error::SPF: TXT lookup for ${domain} failed — ${sanitizeForLog(error)}`);
    hardFailures += 1;
  } else {
    const spfRecords = lines.filter((l) => l.startsWith('v=spf1'));
    if (spfRecords.length === 0) {
      console.error(`::error::SPF: no v=spf1 TXT record on ${domain} (docs/dns-tls.md confirms -all — this is a regression, it wasn't like this).`);
      hardFailures += 1;
    } else if (spfRecords.length > 1) {
      // RFC 7208: more than one SPF record is invalid by definition; resolvers treat it as PermError.
      console.error(`::error::SPF: ${spfRecords.length} v=spf1 records on ${domain} (RFC 7208 allows only one) — ${JSON.stringify(spfRecords)}`);
      hardFailures += 1;
    } else if (cfg.spf.requireHardFail && !spfRecords[0].endsWith('-all')) {
      console.error(`::error::SPF regressed from -all (hard fail) to something more permissive: "${sanitizeForLog(spfRecords[0])}"`);
      hardFailures += 1;
    } else {
      console.log(`ok  SPF: ${spfRecords[0]}`);
    }
  }
}

// --- DMARC ---------------------------------------------------------------
{
  const dmarcName = `_dmarc.${domain}`;
  const { lines, error } = digTxt(dmarcName);
  if (error) {
    console.error(`::error::DMARC: TXT lookup for ${dmarcName} failed — ${sanitizeForLog(error)}`);
    hardFailures += 1;
  } else {
    const dmarcRecord = lines.find((l) => l.startsWith('v=DMARC1'));
    const policy = /(?:^|;)\s*p=([a-z]+)/i.exec(dmarcRecord ?? '')?.[1]?.toLowerCase();
    if (!dmarcRecord || !policy) {
      console.error(`::error::DMARC: no valid v=DMARC1 record on ${dmarcName} (docs/dns-tls.md confirms p=reject — this is a regression).`);
      hardFailures += 1;
    } else if (!cfg.dmarc.allowedPolicies.includes(policy)) {
      console.error(`::error::DMARC: policy "${policy}" is not one of the expected (${cfg.dmarc.allowedPolicies.join('/')}) — "${sanitizeForLog(dmarcRecord)}"`);
      hardFailures += 1;
    } else {
      console.log(`ok  DMARC: ${dmarcRecord}`);
    }
  }
}

// --- CAA -------------------------------------------------------------
{
  const out = dig(['+short', 'CAA', domain]);
  if (out.startsWith('DIG_ERROR')) {
    console.error(`::error::CAA: lookup for ${domain} failed — ${sanitizeForLog(out)}`);
    hardFailures += 1;
  } else {
    const records = out.split('\n').map((l) => l.trim()).filter(Boolean);
    // Normalise whitespace and the tag's case before comparing — different
    // resolvers can format the same record with different spacing
    // (CodeRabbit finding on PR #155: a cosmetic difference shouldn't fail
    // the job).
    const normalize = (r) => r.replace(/\s+/g, ' ').trim().replace(/^(\d+)\s+(\S+)/, (_, flag, tag) => `${flag} ${tag.toLowerCase()}`);
    const expected = cfg.caa.expected.map(normalize);
    const actual = records.map(normalize);
    const actualSet = new Set(actual);
    const missing = expected.filter((v) => !actualSet.has(v));

    if (records.length === 0) {
      // `dig +short` is silent both for NODATA and for SERVFAIL/timeout —
      // without telling them apart, a real resolution failure passed
      // disguised as a "known gap" (CodeRabbit finding on PR #155). Repeat
      // without +short just to read the `status:`.
      const full = dig(['CAA', domain]);
      const status = /;; ->>HEADER<<-.*status:\s*(\w+)/.exec(full)?.[1];
      if (status !== 'NOERROR') {
        console.error(`::error::CAA: lookup for ${domain} returned status ${status ?? 'unknown'} (not NOERROR) — resolution failure.`);
      } else {
        // NO LONGER the known gap (CodeRabbit finding on PR #156,
        // confirmed): docs/dns-tls.md records the 7 records as created and
        // confirmed in production on 2026-08-02 — "no CAA at all" today is a
        // full regression (someone deleted everything), not the old TODO.
        console.error('::error::CAA: no CAA record in production — the 7 documented in docs/dns-tls.md §1 were confirmed present (2026-08-02); this is a regression, not the old gap.');
      }
      hardFailures += 1;
    } else if (missing.length > 0) {
      console.error(`::error::CAA: ${missing.length} record(s) from the list documented in docs/dns-tls.md §1 missing — ${JSON.stringify(missing)}`);
      hardFailures += 1;
    } else {
      console.log(`ok  CAA: all ${expected.length} documented record(s) present`);
    }

    if (records.length > 0) {
      // Subset, not exact equality: Cloudflare injects CAs of its own
      // (Universal SSL diversification) into the authoritative answer,
      // outside the dashboard's editable list — confirmed in production
      // (2026-08-02, comodoca.com/digicert.com showed up without anyone
      // adding them by hand). But only ALREADY KNOWN extras (allowedExtra in
      // expected-dns.json) are a warning — any other extra is a CA not
      // authorised to issue for the domain, which is exactly what CAA exists
      // to prevent (CodeRabbit finding on PR #156, confirmed: an "extra"
      // without an allowlist let any new CA through without failing the
      // job).
      const expectedSet = new Set(expected);
      const allowedExtraSet = new Set((cfg.caa.allowedExtra ?? []).map(normalize));
      const extra = actual.filter((v) => !expectedSet.has(v));
      const knownExtra = extra.filter((v) => allowedExtraSet.has(v));
      const unexpectedExtra = extra.filter((v) => !allowedExtraSet.has(v));
      if (unexpectedExtra.length > 0) {
        console.error(`::error::CAA: ${unexpectedExtra.length} UNRECOGNISED extra record(s) — outside the documented list and outside Cloudflare's known diversification — ${JSON.stringify(unexpectedExtra)}`);
        hardFailures += 1;
      }
      if (knownExtra.length > 0) {
        console.log(`::warning::CAA: ${knownExtra.length} known extra Cloudflare record(s) (Universal SSL) — ${JSON.stringify(knownExtra)}`);
        softFailures += 1;
      }
    }
  }
}

// --- DNSSEC --------------------------------------------------------------
for (const resolver of cfg.dnssec.resolvers) {
  const out = dig([`@${resolver}`, domain, 'DNSKEY', '+dnssec']);
  if (out.startsWith('DIG_ERROR')) {
    console.error(`::error::DNSSEC (@${resolver}): DNSKEY lookup failed — ${sanitizeForLog(out)}`);
    hardFailures += 1;
    continue;
  }
  const flagsLine = /;; flags:([^;]*);/.exec(out)?.[1] ?? '';
  const hasAd = flagsLine.split(/\s+/).includes('ad');
  // `;; ANSWER:` never appears literally — the count is on the flags line
  // itself (`...; QUERY: 1, ANSWER: 2, ...`); and looking for a bare
  // "DNSKEY" in the output matched the QUESTION SECTION (always present,
  // even with zero answers), which let an authenticated NODATA response pass
  // as "DNSKEY validated" (CodeRabbit finding on PR #155, confirmed — tested
  // with a real NODATA vector). Count from the header and only accept DNSKEY
  // outside comment/question lines (those start with `;`).
  const answerCount = Number(/,\s*ANSWER:\s*(\d+)/.exec(out)?.[1] ?? 0);
  const hasDnskey = answerCount > 0 && out.split('\n').some((l) => !l.startsWith(';') && /\bIN\s+DNSKEY\b/.test(l));
  if (!hasAd || !hasDnskey) {
    console.error(`::error::DNSSEC (@${resolver}): response without the "ad" flag and/or without DNSKEY — chain of trust not validated (docs/dns-tls.md §4 confirms "ad" on both resolvers; this is a regression).`);
    hardFailures += 1;
  } else {
    console.log(`ok  DNSSEC (@${resolver}): "ad" flag present, DNSKEY validated`);
  }
}

console.log('');
if (softFailures > 0) console.log(`${softFailures} warning(s) — already documented gap(s), see above.`);
if (hardFailures > 0) {
  console.error(`::error::${hardFailures} DNS check(s) failed.`);
  process.exit(1);
}
console.log('All DNS checks passed (apart from already documented warnings, if any).');
