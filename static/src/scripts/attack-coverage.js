// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Personal ATT&CK matrix (content/attack.json) — pure logic, run at build time.

/**
 * How many distinct techniques the matrix covers. MITRE lists some of them
 * (T1078) under more than one tactic, and a second appearance is not a second
 * technique. One that is in production in any tactic counts as in production.
 * @param {{ techniques: { id: string, level: string }[] }[]} tactics
 * @returns {{ total: number, prod: number, exp: number }}
 */
export function coverageCounts(tactics) {
  const all = new Set();
  const prod = new Set();
  for (const { id, level } of tactics.flatMap((t) => t.techniques)) {
    all.add(id);
    if (level === 'prod') prod.add(id);
  }
  return { total: all.size, prod: prod.size, exp: all.size - prod.size };
}
