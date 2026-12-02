// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Orçamento da CSP (página do projeto Este site) — lógica pura.
// Porque é que o site não usa hashes: cada bloco inline precisa do seu
// 'sha256-…' na CSP, e o Cloudflare Pages só aceita linhas de _headers até
// 2000 caracteres.

export const LINE_LIMIT = 2000;
/** "'sha256-" + 44 caracteres de base64 + "'" */
export const HASH_LEN = 53;

/** O token de CSP para um SHA-256 (bytes) — o que o browser compara. */
export function hashToken(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return `'sha256-${btoa(bin)}'`;
}

/**
 * A CSP com `tokens` acrescentados a script-src (os pares) e a style-src (os
 * ímpares), como ficaria com scripts e estilos inline com hash.
 */
export function withHashes(csp, tokens) {
  const scripts = tokens.filter((_, i) => i % 2 === 0);
  const styles = tokens.filter((_, i) => i % 2 === 1);
  return csp.split(';').map((d) => {
    const dir = d.trim().split(/\s+/)[0];
    const add = dir === 'script-src' ? scripts : dir === 'style-src' ? styles : [];
    return add.length ? `${d.trimEnd()} ${add.join(' ')}` : d;
  }).join(';');
}

/** Quantos hashes cabem até ao limite (cada um custa HASH_LEN + 1 espaço). */
export function maxHashes(csp, limit = LINE_LIMIT) {
  return Math.max(0, Math.floor((limit - csp.length) / (HASH_LEN + 1)));
}
