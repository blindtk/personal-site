// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

/**
 * Forensic analysis of email headers — pure logic, no DOM.
 *
 * Tolerant parsing by nature: Received headers have no strict grammar
 * (each MTA writes them its own way), so nothing here throws on arbitrary
 * input — whatever can't be structured is kept raw and the analysis goes on.
 *
 * Important: this *interprets* the verdicts already present in the header
 * (Authentication-Results, Received-SPF). It doesn't check SPF/DKIM itself —
 * that would need DNS and cryptographic validation on the receiving server.
 */

/** Unfolds continuation lines (RFC 5322 folding) and returns [{name, value}] in the original order. */
export function unfoldHeaders(raw) {
  if (typeof raw !== 'string') return [];
  const text = raw.replace(/\r\n?/g, '\n');
  // The header block ends at the first blank line — the rest is body.
  // Blank lines before the first header come from the copy and paste.
  const block = text.replace(/^(?:[ \t]*\n)+/, '').split(/\n[ \t]*\n/)[0] ?? '';
  const headers = [];
  for (const line of block.split('\n')) {
    if (/^[ \t]/.test(line) && headers.length) {
      headers[headers.length - 1].value += ' ' + line.trim();
    } else {
      const m = line.match(/^([!-9;-~]+):[ \t]?(.*)$/);
      if (m) headers.push({ name: m[1], value: m[2].trim() });
      // Lines without a colon outside folding (e.g. mbox's "From ") are ignored.
    }
  }
  return headers;
}

/**
 * Index of the quote that closes the quoted-string opened at `start`, or -1
 * if it doesn't close. An unpaired quote is treated by callers as a literal
 * character — otherwise a malformed value would swallow the rest of the
 * header (and, with it, the provider's real results).
 */
function quotedEnd(value, start) {
  for (let i = start + 1; i < value.length; i++) {
    if (value[i] === '\\') { i++; continue; }
    if (value[i] === '"') return i;
  }
  return -1;
}

/**
 * Removes RFC 5322 comments (…), with nesting support. Inside a
 * quoted-string ("…") parentheses are text, not a comment: the sender's
 * local-part is chosen by whoever sends (`"x("@domain` is a valid address)
 * and the provider copies it into Authentication-Results.
 */
export function stripComments(value) {
  let out = '';
  let depth = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (depth > 0) {
      if (c === '\\') i++;
      else if (c === '(') depth++;
      else if (c === ')') depth--;
      continue;
    }
    if (c === '"') {
      const end = quotedEnd(value, i);
      if (end !== -1) { out += value.slice(i, end + 1); i = end; continue; }
    }
    if (c === '(') { depth++; continue; }
    out += c;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** Splits on `sep`, ignoring those inside a quoted-string. */
function splitOutsideQuotes(value, sep) {
  const parts = [];
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '"') {
      const end = quotedEnd(value, i);
      if (end !== -1) { i = end; continue; }
    } else if (value[i] === sep) {
      parts.push(value.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(value.slice(start));
  return parts;
}

/** Replaces the content of each quoted-string with `_` (same length). */
function maskQuoted(value) {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '"') {
      const end = quotedEnd(value, i);
      if (end !== -1) { out += `"${'_'.repeat(end - i - 1)}"`; i = end; continue; }
    }
    out += value[i];
  }
  return out;
}

/**
 * Decodes RFC 2047 encoded-words («=?UTF-8?B?…?=», «=?iso-8859-1?Q?…?=»),
 * which is how any subject or name with an accent travels. A word that can't
 * be decoded stays as it is.
 */
export function decodeWords(value) {
  if (!value) return value;
  const word = /=\?([^?\s*]+)(?:\*[^?\s]*)?\?([bq])\?([^?\s]*)\?=/gi;
  // White space between two encoded-words isn't part of the text. A character
  // can be cut between words with the same charset: decode the bytes together.
  return value.replace(/(?:=\?[^?\s]+\?[bq]\?[^?\s]*\?=)(?:\s+(?:=\?[^?\s]+\?[bq]\?[^?\s]*\?=))*/gi, (run) => {
    const parts = [];
    try {
      for (const [, charset, enc, data] of run.matchAll(word)) {
        const cs = charset.toLowerCase();
        const bin = enc.toLowerCase() === 'b'
          ? atob(data)
          : data.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
        const last = parts.at(-1);
        if (last?.cs === cs) last.bin += bin;
        else parts.push({ cs, bin });
      }
      return parts.map((p) => new TextDecoder(p.cs).decode(Uint8Array.from(p.bin, (c) => c.charCodeAt(0)))).join('');
    } catch {
      return run;
    }
  });
}

/** Extracts the addr-spec from "Name <a@b>" / "a@b (Name)" / "a@b". */
export function extractAddress(value) {
  if (!value) return null;
  const angled = value.match(/<([^<>\s]+@[^<>\s]+)>/);
  if (angled) return angled[1].toLowerCase();
  const bare = stripComments(value).match(/([^\s"<>,;]+@[^\s"<>,;]+)/);
  return bare ? bare[1].toLowerCase() : null;
}

export function domainOf(addr) {
  if (!addr) return null;
  const at = addr.lastIndexOf('@');
  if (at < 0) return null;
  return addr.slice(at + 1).toLowerCase().replace(/\.$/, '') || null;
}

/**
 * The domain somebody registered («bounce.shop.example.com» → «example.com»).
 * Without the whole Public Suffix List: the second levels that registries
 * really sell under («co.uk», «com.pt», «gov.pt») count as part of the suffix.
 */
const SECOND_LEVEL = /^(ac|co|com|edu|go|gob|gouv|gov|gv|int|ltd|mil|ne|net|nom|nome|or|org|plc|publ|sch)$/;
function orgDomain(domain) {
  const labels = domain.split('.');
  const n = labels.length;
  const twoLevel = n >= 2 && labels[n - 1].length === 2 && SECOND_LEVEL.test(labels[n - 2]);
  return labels.slice(-(twoLevel ? 3 : 2)).join('.');
}

/**
 * Relaxed alignment between two domains (RFC 7489 §3.1): the same
 * organisational domain. An approximation, see orgDomain().
 */
export function domainsAligned(a, b) {
  if (!a || !b) return false;
  const x = a.toLowerCase().replace(/\.$/, '');
  const y = b.toLowerCase().replace(/\.$/, '');
  return x === y || x.endsWith('.' + y) || y.endsWith('.' + x) || orgDomain(x) === orgDomain(y);
}

const IPV4_RE = /\b(\d{1,3}(?:\.\d{1,3}){3})\b/g;

function isPrivateIp(ip) {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => n > 255)) return false;
  return (
    p[0] === 10 ||
    p[0] === 127 ||
    (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 192 && p[1] === 168) ||
    (p[0] === 169 && p[1] === 254)
  );
}

function parseDate(str) {
  if (!str) return null;
  const d = new Date(stripComments(str));
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Tolerant parsing of a Received header.
 * Typical form: "from <helo> (<dns> [<ip>]) by <server> with <proto> id <id> for <dest>; <date>"
 * — but any clause can be missing (the first hop rarely has "from").
 */
export function parseReceived(value) {
  const semi = value.lastIndexOf(';');
  const clauses = semi >= 0 ? value.slice(0, semi) : value;
  const date = semi >= 0 ? parseDate(value.slice(semi + 1)) : null;

  // "from" runs up to "by" (outside comments); the IPs often live inside
  // the comment, so they're captured before comments are removed.
  const clean = stripComments(clauses);
  const fromRaw = (() => {
    const m = clauses.match(/(?:^|\s)from\s+([\s\S]*?)(?=\s+by\s+|$)/i);
    return m ? m[1].trim() : null;
  })();
  const fromMatch = clean.match(/(?:^|\s)from\s+(\S+)/i);
  const byMatch = clean.match(/(?:^|\s)by\s+(\S+)/i);
  const withMatch = clean.match(/(?:^|\s)with\s+([A-Za-z0-9_-]+)/i);
  const forMatch = clean.match(/(?:^|\s)for\s+<?([^\s<>;]+@[^\s<>;]+)>?/i);

  const ips = [];
  if (fromRaw) {
    for (const m of fromRaw.matchAll(IPV4_RE)) {
      if (!ips.includes(m[1]) && m[1].split('.').every((o) => Number(o) <= 255)) ips.push(m[1]);
    }
    // «[IPv6:2001:db8::1]» (RFC 5321), «[2001:db8::1]» (Gmail), «(2001:db8::1)» (Exchange)
    for (const m of fromRaw.matchAll(/[[(](?:IPv6:)?((?=[0-9a-f]*:[0-9a-f.]*:)[0-9a-f:.]+)[\])]/gi)) {
      if (!ips.includes(m[1])) ips.push(m[1]);
    }
  }

  // «with Microsoft SMTP Server (version=TLS1_2, …)»: the protocol is SMTP.
  const proto = withMatch ? withMatch[1].toUpperCase().replace(/^MICROSOFT$/, 'SMTP') : null;
  // ESMTPS/ESMTPSA/UTF8SMTPS… = SMTP session over TLS; HTTPS = web submission.
  // Some servers write plain ESMTP and put the TLS version in a comment.
  const tls = proto ? /SMTPSA?$/.test(proto) || proto === 'HTTPS' || /\b(?:version=|using )TLS/i.test(clauses) : null;

  return {
    raw: value,
    from: fromMatch ? fromMatch[1].replace(/^\[|\]$/g, '') : null,
    fromIps: ips,
    hasPrivateIp: ips.some(isPrivateIp),
    by: byMatch ? byMatch[1] : null,
    proto,
    tls,
    for: forMatch ? forMatch[1].toLowerCase() : null,
    date,
  };
}

/**
 * Authentication-Results parsing (RFC 8601):
 * "<authserv-id>; spf=pass smtp.mailfrom=…; dkim=pass header.d=…; dmarc=…"
 */
export function parseAuthResults(value) {
  const clean = stripComments(value);
  const parts = splitOutsideQuotes(clean, ';').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return { authserv: null, results: [] };
  const authserv = parts[0].split(/\s/)[0] || null;
  const results = [];
  for (const part of parts.slice(1)) {
    const m = part.match(/^([a-z0-9-]+)\s*=\s*([a-z0-9]+)/i);
    if (!m) continue;
    const props = {};
    // Properties are looked up in the copy with the quoted-strings masked:
    // a value like smtp.mailfrom="x header.d=evil.example"@y can't add a
    // `header.d` property of its own.
    for (const pm of maskQuoted(part).matchAll(/([a-z]+)\.([a-z]+)\s*=\s*("[^"]*"|[^\s;]+)/gi)) {
      const valueStart = pm.index + pm[0].length - pm[3].length;
      props[`${pm[1].toLowerCase()}.${pm[2].toLowerCase()}`] = part
        .slice(valueStart, valueStart + pm[3].length)
        .replace(/^"|"$/g, '');
    }
    results.push({ method: m[1].toLowerCase(), result: m[2].toLowerCase(), props });
  }
  return { authserv, results };
}

function findAll(headers, name) {
  const n = name.toLowerCase();
  return headers.filter((h) => h.name.toLowerCase() === n);
}

function findFirst(headers, name) {
  return findAll(headers, name)[0] ?? null;
}

const FAIL_RESULTS = ['fail', 'permerror'];
const SOFT_RESULTS = ['softfail', 'temperror', 'neutral', 'policy'];

/** 'pass' | 'soft' | 'fail' | 'none' — so the UI can colour without knowing each token. */
export function verdictClass(result) {
  if (!result || result === 'none') return 'none';
  if (result === 'pass' || result === 'bestguesspass') return 'pass';
  if (FAIL_RESULTS.includes(result)) return 'fail';
  if (SOFT_RESULTS.includes(result)) return 'soft';
  return 'soft';
}

const HOUR = 3600;
// Tolerance for out-of-sync clocks between MTAs before flagging
// timestamps going backwards.
const CLOCK_SKEW_S = 60;

/**
 * Full analysis: returns null if the text has no headers.
 * flags: [{id, level: 'bad'|'warn'|'info', params}] — the UI translates each id.
 */
export function analyze(raw) {
  const headers = unfoldHeaders(raw);
  if (!headers.length) return null;

  const val = (name) => findFirst(headers, name)?.value ?? null;

  const fromAddr = extractAddress(val('From'));
  const returnPath = extractAddress(val('Return-Path'));
  const replyTo = extractAddress(val('Reply-To'));
  const fromDomain = domainOf(fromAddr);

  const summary = {
    from: fromAddr,
    fromRaw: decodeWords(val('From')),
    to: extractAddress(val('To')),
    subject: decodeWords(val('Subject')),
    date: parseDate(val('Date')),
    messageId: val('Message-ID') ?? val('Message-Id'),
    returnPath,
    replyTo,
  };

  // --- Received chain: in the header the top is the last hop; the
  // chronological order is the reverse. delaySeconds = time since the previous hop.
  const received = findAll(headers, 'Received').map((h) => parseReceived(h.value));
  const hops = received.slice().reverse();
  for (let i = 0; i < hops.length; i++) {
    const prev = i > 0 ? hops[i - 1].date : null;
    hops[i].delaySeconds =
      prev && hops[i].date ? Math.round((hops[i].date - prev) / 1000) : null;
  }

  // --- Authentication: only the top Authentication-Results (written by the
  // receiving provider) deserves trust — the ones below may be forged.
  const arHeaders = findAll(headers, 'Authentication-Results');
  const ar = arHeaders.length ? parseAuthResults(arHeaders[0].value) : null;
  const method = (m) => ar?.results.find((r) => r.method === m) ?? null;

  const spf = method('spf');
  // Mail sent through a provider often carries two signatures, the provider's
  // and the sender's. DMARC needs only one that passes and aligns with From.
  const dkims = (ar?.results ?? []).filter((r) => r.method === 'dkim');
  const signer = (r) => {
    const i = r.props['header.i'];
    return r.props['header.d']?.toLowerCase() ?? (i ? domainOf(i) ?? i.replace(/^@/, '') : null);
  };
  const dkim =
    dkims.find((r) => r.result === 'pass' && domainsAligned(signer(r), fromDomain)) ??
    dkims.find((r) => r.result === 'pass') ??
    dkims[0] ?? null;
  const dmarc = method('dmarc');

  let spfResult = spf?.result ?? null;
  let spfSource = spf ? 'authentication-results' : null;
  const receivedSpf = val('Received-SPF');
  if (!spfResult && receivedSpf) {
    const m = stripComments(receivedSpf).match(/^(\w+)/);
    if (m) {
      spfResult = m[1].toLowerCase();
      spfSource = 'received-spf';
    }
  }

  // DKIM domain: from Authentication-Results, or from the signature's own d=.
  let dkimDomain = dkim ? signer(dkim) : null;
  const dkimSig = val('DKIM-Signature');
  if (!dkimDomain && dkimSig) {
    const m = dkimSig.match(/(?:^|;)\s*d\s*=\s*([^;\s]+)/);
    if (m) dkimDomain = m[1].toLowerCase();
  }

  const auth = {
    source: ar ? arHeaders[0].value : null,
    authserv: ar?.authserv ?? null,
    count: arHeaders.length,
    spf: { result: spfResult, class: verdictClass(spfResult), source: spfSource },
    dkim: { result: dkim?.result ?? null, class: verdictClass(dkim?.result ?? null), domain: dkimDomain },
    dmarc: { result: dmarc?.result ?? null, class: verdictClass(dmarc?.result ?? null) },
  };

  // The one question a reader has: did it really come from that domain? DMARC
  // answers it; without a DMARC result, an aligned DKIM pass does too.
  const sender = auth.dmarc.class === 'fail'
    ? 'failed'
    : auth.dmarc.class === 'pass' || (auth.dkim.class === 'pass' && domainsAligned(dkimDomain, fromDomain))
      ? 'confirmed'
      : 'unknown';

  // --- Red flags, from the most serious to the informational.
  const flags = [];
  const flag = (id, level, params = {}) => flags.push({ id, level, params });

  for (const [name, m] of [['SPF', auth.spf], ['DKIM', auth.dkim], ['DMARC', auth.dmarc]]) {
    if (m.result && FAIL_RESULTS.includes(m.result)) {
      flag('authFail', 'bad', { method: name, result: m.result });
    } else if (m.result && SOFT_RESULTS.includes(m.result)) {
      flag('authSoft', 'warn', { method: name, result: m.result });
    }
  }

  // «"apoio@banco.example" <x@evil.example>»: many mail apps show only the name.
  const shown = summary.fromRaw?.match(/^([^<]*)</)?.[1].match(/[^\s"'<>(),;:]+@[^\s"'<>(),;:]+\.[^\s"'<>(),;:]+/)?.[0].toLowerCase();
  if (shown && fromDomain && !domainsAligned(domainOf(shown), fromDomain)) {
    flag('displayNameAddress', 'bad', { shown, from: fromAddr });
  }

  if (arHeaders.length > 1) flag('multipleAuth', 'warn', { count: arHeaders.length });

  const retDomain = domainOf(returnPath);
  if (fromDomain && retDomain && !domainsAligned(fromDomain, retDomain)) {
    flag('fromReturnMismatch', 'warn', { from: fromDomain, ret: retDomain });
  }
  const replyDomain = domainOf(replyTo);
  if (fromDomain && replyDomain && !domainsAligned(fromDomain, replyDomain)) {
    flag('replyToDivergent', 'warn', { reply: replyDomain, from: fromDomain });
  }
  if (auth.dkim.class === 'pass' && dkimDomain && fromDomain && !domainsAligned(dkimDomain, fromDomain)) {
    flag('dkimMisaligned', 'warn', { dkim: dkimDomain, from: fromDomain });
  }

  hops.forEach((hop, i) => {
    if (hop.delaySeconds !== null && hop.delaySeconds < -CLOCK_SKEW_S) {
      flag('hopBackwards', 'warn', { hop: i + 1 });
    } else if (hop.delaySeconds !== null && hop.delaySeconds > HOUR) {
      flag('bigGap', 'info', { hop: i + 1, delay: formatDelay(hop.delaySeconds) });
    }
  });

  for (const [name, m] of [['SPF', auth.spf], ['DKIM', auth.dkim], ['DMARC', auth.dmarc]]) {
    if (m.result === 'none') flag('authNone', 'info', { method: name });
  }
  if (!ar && !receivedSpf) flag('authMissing', 'info');
  if (!summary.messageId) flag('noMessageId', 'warn');
  if (!hops.length) flag('noHops', 'info');

  return { headers, summary, hops, auth, sender: { state: fromDomain ? sender : 'unknown', domain: fromDomain }, flags };
}

/** 42 → "42s", 3700 → "1h 1m" — for the UI and for the flags' params. */
export function formatDelay(seconds) {
  if (seconds === null || seconds === undefined) return '—';
  const sign = seconds < 0 ? '-' : '+';
  let s = Math.abs(Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  s = s % 60;
  if (h) return `${sign}${h}h ${m}m`;
  if (m) return `${sign}${m}m ${s}s`;
  return `${sign}${s}s`;
}
