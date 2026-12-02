// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// "Arranque verificado" da home — lógica pura, sem DOM. Transforma o que o
// browser mediu (request-path.js, header-proof via checkHeaders, mirror,
// firewall) nas linhas do arranque. Cada linha é um facto verificado nesta
// visita, ou "indisponível" — nunca um valor inventado.
//
// Estados: 'ok' (verificado), 'warn' (verificado e fora do esperado, ex.:
// cabeçalhos em falta), 'na' (não deu para verificar).

/**
 * @param {object} m
 *   nav       — navPhases(...) ou null
 *   headers   — { present, total } de checkHeaders, ou null
 *   mirror    — mirrorFacts(...) ou null
 *   stoppedPerHour — número (média 7 d) ou null
 *   deploy    — { commit, ago } (texto já formatado) ou null
 * @param {Record<string,string>} S — textos (ui.ts → home.boot)
 */
export function bootLines(m, S) {
  const na = (key) => ({ key, label: S[`${key}Label`], value: S.unavailable, status: 'na' });
  const lines = [];

  // dns
  const nav = m?.nav;
  // Só o que o browser mediu agora (o DNSSEC é verificado pelo workflow
  // verify-dns, não por quem visita, por isso não aparece aqui).
  if (nav && !nav.prerendered && !nav.fromCache) {
    lines.push({ key: 'dns', label: S.dnsLabel, value: nav.dnsCached ? S.cached : `${nav.dnsMs} ms`, status: 'ok' });
  } else if (nav) {
    lines.push({ key: 'dns', label: S.dnsLabel, value: nav.prerendered ? S.prerendered : S.cached, status: 'ok' });
  } else lines.push(na('dns'));

  // tls: versão e data center vêm do Worker; protocolo da navegação
  const mir = m?.mirror;
  const tlsParts = [mir?.tlsVersion?.replace(/^TLSv/, 'TLS '), nav?.protocol, mir?.colo].filter(Boolean);
  lines.push(tlsParts.length ? { key: 'tls', label: S.tlsLabel, value: tlsParts.join(' · '), status: 'ok' } : na('tls'));

  // cabeçalhos contra o contrato
  const h = m?.headers;
  if (h && h.total > 0) {
    lines.push({ key: 'headers', label: S.headersLabel, value: `${h.present}/${h.total} ${h.present === h.total ? '✓' : '✗'}`, status: h.present === h.total ? 'ok' : 'warn' });
  } else lines.push(na('headers'));

  // firewall
  const r = m?.stoppedPerHour;
  if (typeof r === 'number' && Number.isFinite(r) && r >= 0) {
    lines.push({ key: 'firewall', label: S.firewallLabel, value: S.firewallValue.replace('{rate}', S.fmtRate(r)), status: 'ok' });
  } else lines.push(na('firewall'));

  // deploy (facto de build: sempre presente)
  const d = m?.deploy;
  lines.push(d?.commit ? { key: 'deploy', label: S.deployLabel, value: `${d.commit} · ${d.ago}`, status: 'ok' } : na('deploy'));

  return lines;
}
