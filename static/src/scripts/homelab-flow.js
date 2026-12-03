// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// "Try the rule" (Homelab project) — pure logic, no DOM.
// Decides what the firewall does to a request between two segments, from
// the policy published in content/homelab-policy.json: only what has an
// explicit rule passes; the rest is denied by default. The 3D scene and the
// interface live in src/components/homelab/.

const own = (o, k) => o !== null && typeof o === 'object' && Object.hasOwn(o, k);

/**
 * Shape problems in the policy (empty list = valid): repeated or invalid
 * ids, rules pointing to segments that don't exist, a `default` that isn't
 * "deny". Used in the build and in the tests, so that a mistake in the JSON
 * fails loudly instead of showing a wrong "allowed".
 */
export function policyIssues(policy) {
  const issues = [];
  if (!policy || typeof policy !== 'object') return ['policy is not an object'];
  if (policy.default !== 'deny') issues.push('default must be "deny"');
  const ids = Array.isArray(policy.segments) ? policy.segments.map((s) => s?.id) : [];
  if (ids.length < 2) issues.push('need at least two segments');
  for (const id of ids) {
    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,23}$/.test(id)) issues.push(`bad segment id: ${String(id)}`);
  }
  if (new Set(ids).size !== ids.length) issues.push('duplicate segment id');
  for (const [i, r] of (Array.isArray(policy.rules) ? policy.rules : []).entries()) {
    if (!ids.includes(r?.from)) issues.push(`rule ${i}: unknown from ${String(r?.from)}`);
    if (r?.to !== '*' && !ids.includes(r?.to)) issues.push(`rule ${i}: unknown to ${String(r?.to)}`);
    if (!own(r?.reason, 'pt') || !own(r?.reason, 'en')) issues.push(`rule ${i}: reason needs pt and en`);
  }
  return issues;
}

/**
 * Request from `from` to `to` →
 *   { verdict: 'allow', rule }  — there's an explicit rule (the first that matches);
 *   { verdict: 'deny', rule: null } — there isn't: deny all by default;
 *   { verdict: 'same' }   — the same segment (not a path between segments);
 *   { verdict: 'invalid' } — unknown segment or invalid policy.
 * A rule with `to: "*"` covers any destination; `from` is never a wildcard.
 *
 * @returns {{ verdict: 'allow' | 'deny' | 'same' | 'invalid', rule: object | null }}
 */
export function decideFlow(policy, from, to) {
  if (policyIssues(policy).length > 0) return { verdict: 'invalid', rule: null };
  const ids = policy.segments.map((s) => s.id);
  if (!ids.includes(from) || !ids.includes(to)) return { verdict: 'invalid', rule: null };
  if (from === to) return { verdict: 'same', rule: null };
  const rule = (policy.rules ?? []).find((r) => r.from === from && (r.to === '*' || r.to === to)) ?? null;
  return rule ? { verdict: 'allow', rule } : { verdict: 'deny', rule: null };
}
