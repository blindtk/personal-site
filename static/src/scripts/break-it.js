// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// "Tenta partir isto" (Provas) — lógica pura, sem DOM. Cada tentativa de
// ataque corre no browser de quem visita; aqui só se interpreta o que
// aconteceu: o erro lançado (Trusted Types, eval) e/ou as violações de CSP
// observadas durante a tentativa, mais se o efeito chegou a acontecer.

const TT = /Trusted(HTML|ScriptURL|Script)\b/;

/**
 * @param {{ error?: unknown, violations?: { effectiveDirective?: string }[], ran?: boolean }} o
 * @returns {{ blocked: boolean, by: 'trusted-types' | 'csp' | 'none', directive: string | null, sink: string | null }}
 *
 * Ordem: se o efeito aconteceu (`ran`), não foi bloqueado, diga o resto o
 * que disser. Senão, Trusted Types ganha a uma violação de CSP (é o
 * primeiro a atuar: a atribuição nem chega a acontecer); depois a violação
 * com a diretiva efetiva; depois um EvalError (eval bloqueado pela CSP).
 * Sem nada disto e sem efeito: bloqueado, mas por motivo desconhecido —
 * não se inventa a diretiva.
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

/** A CSP que a página recebeu tem o mínimo para as tentativas serem seguras? */
export function cspEnforced(csp) {
  if (typeof csp !== 'string') return false;
  const c = csp.toLowerCase();
  return c.includes("script-src 'self'") && c.includes("connect-src 'self'") && c.includes("frame-src 'none'")
    && !c.includes("'unsafe-inline'") && !c.includes("'unsafe-eval'");
}
