// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// "Try to break this" (Proofs) — pure logic, no DOM. Each attack attempt
// runs in the visitor's browser; here we only interpret what happened: the
// error thrown (Trusted Types, eval) and/or the CSP violations observed
// during the attempt, plus whether the effect actually happened.

const TT = /Trusted(HTML|ScriptURL|Script)\b/;

/**
 * @param {{ error?: unknown, violations?: { effectiveDirective?: string }[], ran?: boolean }} o
 * @returns {{ blocked: boolean, by: 'trusted-types' | 'csp' | 'none', directive: string | null, sink: string | null }}
 *
 * Order: if the effect happened (`ran`), it wasn't blocked, whatever the
 * rest says. Otherwise, Trusted Types wins over a CSP violation (it acts
 * first: the assignment never even happens); then the violation with the
 * effective directive; then an EvalError (eval blocked by the CSP).
 * With none of these and no effect: blocked, but for an unknown reason —
 * the directive isn't made up.
 */
export function classifyOutcome(o) {
  const violations = Array.isArray(o?.violations) ? o.violations : [];
  if (o?.ran === true) return { blocked: false, by: 'none', directive: null, sink: null };
  const err = o?.error;
  const msg = err && typeof err === 'object' && typeof err.message === 'string' ? err.message : '';
  const name = err && typeof err === 'object' && typeof err.name === 'string' ? err.name : '';
  const tt = TT.exec(msg);
  const ttViolation = violations.find((v) => v?.effectiveDirective === 'require-trusted-types-for');
  if (tt || ttViolation) {
    return { blocked: true, by: 'trusted-types', directive: 'require-trusted-types-for', sink: tt ? `Trusted${tt[1]}` : null };
  }
  const v = violations.find((x) => typeof x?.effectiveDirective === 'string' && x.effectiveDirective);
  if (v) return { blocked: true, by: 'csp', directive: v.effectiveDirective, sink: null };
  if (name === 'EvalError' || /unsafe-eval|Content Security Policy/i.test(msg)) {
    return { blocked: true, by: 'csp', directive: 'script-src', sink: null };
  }
  return { blocked: true, by: 'none', directive: null, sink: null };
}

/** Does the CSP the page received have the minimum for the attempts to be safe? */
export function cspEnforced(csp) {
  if (typeof csp !== 'string') return false;
  const c = csp.toLowerCase();
  return c.includes("script-src 'self'") && c.includes("connect-src 'self'") && c.includes("frame-src 'none'")
    && !c.includes("'unsafe-inline'") && !c.includes("'unsafe-eval'");
}
