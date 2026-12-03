// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Evaluates the JSON testssl.sh produces (--jsonfile, "flat" format — see
// verify-tls.yml) and classifies each finding by the severity testssl.sh
// itself already assigns (CRITICAL/HIGH/MEDIUM/LOW/WARN/INFO/OK), instead of
// reinventing "what is serious" heuristics: CRITICAL/HIGH (grade F,
// obsolete protocols still accepted, known vulnerabilities such as
// Heartbleed/POODLE/ROBOT, an invalid/expired certificate) become ::error::
// and fail the job; MEDIUM/LOW (cipher preference, details with no direct
// risk) become ::warning::; INFO/OK/DEBUG only show in the log. Same
// hard/soft pattern as check-invariants.mjs, here by severity instead of
// count.
import { readFileSync } from 'node:fs';
import { sanitizeForLog } from './lib/log.mjs';

const jsonPath = process.argv[2];
if (!jsonPath) {
  console.error('::error::check-tls: usage: node check-tls.mjs <path-to-testssl.json>');
  process.exit(1);
}

let findings;
try {
  const raw = readFileSync(jsonPath, 'utf8');
  findings = JSON.parse(raw);
  if (!Array.isArray(findings)) throw new Error('expected an array (--jsonfile "flat" format)');
} catch (err) {
  console.error(`::error::check-tls: could not read/parse ${sanitizeForLog(jsonPath)} — ${sanitizeForLog(err?.message ?? err)}`);
  process.exit(1);
}

// FATAL is the severity testssl.sh uses on the "scanProblem" id when the
// scan itself could not run (e.g. repeated connection failure) — without it
// in HARD, a scan that never tested anything fell into the "unknown
// severity" branch (::warning:: only) and the job passed as if it had
// checked production (CodeRabbit finding on PR #155, confirmed).
const HARD = new Set(['CRITICAL', 'HIGH', 'FATAL']);
const SOFT = new Set(['MEDIUM', 'LOW', 'WARN']);

if (findings.length === 0) {
  // An empty report is not "all OK" — it means the scan didn't run (or the
  // volume mounted in docker run was empty). Without this, a testssl.sh that
  // failed silently before writing findings passed as a clean check
  // (CodeRabbit finding on PR #155, confirmed).
  console.error('::error::check-tls: report has no findings at all — the scan probably did not run.');
  process.exit(1);
}

let hardFailures = 0;
let softFailures = 0;

for (const f of findings) {
  const severity = String(f.severity ?? '').toUpperCase();
  // testssl.sh prints text presented by the server under test: never trust it.
  const label = sanitizeForLog(`${f.id ?? '?'}: ${f.finding ?? ''}${f.cve ? ` (${f.cve})` : ''}`, 500);
  if (HARD.has(severity)) {
    console.error(`::error::[${severity}] ${label}`);
    hardFailures += 1;
  } else if (SOFT.has(severity)) {
    console.log(`::warning::[${severity}] ${label}`);
    softFailures += 1;
  } else if (severity && severity !== 'OK' && severity !== 'INFO' && severity !== 'DEBUG') {
    // a new/unknown testssl.sh severity — don't drop it silently
    console.log(`::warning::[unknown severity "${severity}"] ${label}`);
    softFailures += 1;
  }
}

console.log('');
console.log(`${findings.length} finding(s) in total — ${hardFailures} critical/high, ${softFailures} medium/low.`);
if (hardFailures > 0) {
  console.error(`::error::${hardFailures} CRITICAL/HIGH finding(s) from testssl.sh.`);
  process.exit(1);
}
console.log('No CRITICAL/HIGH findings.');
