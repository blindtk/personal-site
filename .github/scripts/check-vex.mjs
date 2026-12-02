// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Keeps the VEX document honest: every vulnerability the OSV-Scanner gate is
// told to ignore (osv-scanner.toml, [[IgnoredVulns]]) must be declared
// `not_affected`, with a justification, in .github/vex.openvex.json. An
// ignore without a VEX statement is a suppression nobody outside this repo
// can see or audit — the case OSPS-VM-04.02 exists for.
//
// Also rejects a VEX document that is malformed in the ways that matter to a
// consumer (wrong @context, a statement with no vulnerability name, an
// unknown status, `not_affected` without justification or impact
// statement). Fails closed: a missing or unparsable file is an error.
//
//   node .github/scripts/check-vex.mjs [osv-scanner.toml] [vex.openvex.json]
import { readFileSync } from 'node:fs';

const tomlPath = process.argv[2] ?? 'osv-scanner.toml';
const vexPath = process.argv[3] ?? '.github/vex.openvex.json';

const STATUSES = new Set(['not_affected', 'affected', 'fixed', 'under_investigation']);
const JUSTIFICATIONS = new Set([
  'component_not_present',
  'vulnerable_code_not_present',
  'vulnerable_code_not_in_execute_path',
  'vulnerable_code_cannot_be_controlled_by_adversary',
  'inline_mitigations_already_exist',
]);

const errors = [];

// Minimal TOML reading, enough for osv-scanner's format: the `id` key of
// each [[IgnoredVulns]] table. Any other table ends the current block.
function ignoredIds(toml) {
  const ids = [];
  let inBlock = false;
  for (const raw of toml.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('[')) {
      inBlock = line === '[[IgnoredVulns]]';
      continue;
    }
    if (!inBlock) continue;
    const m = line.match(/^id\s*=\s*["']([^"']+)["']/);
    if (m) ids.push(m[1]);
  }
  return ids;
}

let toml;
let vex;
try {
  toml = readFileSync(tomlPath, 'utf8');
} catch (e) {
  console.error(`::error::check-vex: cannot read ${tomlPath}: ${e.message}`);
  process.exit(1);
}
try {
  vex = JSON.parse(readFileSync(vexPath, 'utf8'));
} catch (e) {
  console.error(`::error::check-vex: cannot read/parse ${vexPath}: ${e.message}`);
  process.exit(1);
}

if (typeof vex['@context'] !== 'string' || !vex['@context'].startsWith('https://openvex.dev/ns/')) {
  errors.push(`${vexPath}: @context is not an OpenVEX namespace`);
}
for (const key of ['@id', 'author', 'timestamp']) {
  if (typeof vex[key] !== 'string' || vex[key] === '') errors.push(`${vexPath}: missing ${key}`);
}
if (!Array.isArray(vex.statements)) {
  errors.push(`${vexPath}: statements must be an array`);
  vex.statements = [];
}

const notAffected = new Set();
vex.statements.forEach((s, i) => {
  const name = s?.vulnerability?.name;
  if (typeof name !== 'string' || name === '') {
    errors.push(`statement ${i}: vulnerability.name is missing`);
    return;
  }
  if (!STATUSES.has(s.status)) {
    errors.push(`${name}: unknown status ${JSON.stringify(s.status)}`);
    return;
  }
  if (!Array.isArray(s.products) || s.products.length === 0) {
    errors.push(`${name}: no products`);
  }
  if (s.status === 'not_affected') {
    if (s.justification !== undefined && !JUSTIFICATIONS.has(s.justification)) {
      errors.push(`${name}: unknown justification ${JSON.stringify(s.justification)}`);
    }
    if (!s.justification && !s.impact_statement) {
      errors.push(`${name}: not_affected needs a justification or an impact_statement`);
    }
    notAffected.add(name);
  }
});

const ids = ignoredIds(toml);
for (const id of ids) {
  if (!notAffected.has(id)) {
    errors.push(`${id} is ignored in ${tomlPath} but has no not_affected statement in ${vexPath}`);
  }
}

if (errors.length > 0) {
  for (const e of errors) console.error(`::error::check-vex: ${e}`);
  process.exit(1);
}
console.log(`check-vex: ${ids.length} ignored vulnerabilit${ids.length === 1 ? 'y' : 'ies'}, all declared in VEX (${vex.statements.length} statement(s)).`);
