// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

/**
 * Content-Security-Policy analyser — pure logic, no DOM or network, so it can
 * be tested in Node. The CspLint.astro component only does the DOM wiring;
 * all the critical reading of the policy lives here.
 *
 * What it does: takes the text of a CSP (header value, one or more lines, or
 * the content of a <meta http-equiv>) and returns, per directive, what it
 * protects, what it only pretends to protect (unsafe-inline, bypassable
 * wildcards) and what's missing (base-uri, object-src, frame-ancestors…). The
 * heuristics follow CSP Level 3 and the well-known public bypasses — it
 * doesn't aim to be a complete normative validator, and the covered subset is
 * declared in the tests.
 *
 * Messages are returned as stable IDs (+ dir/token parameters); the PT/EN
 * translation lives in i18n and is applied in the component. That keeps the
 * logic free of UI strings and deterministically testable.
 */

// Directives that fetch subresources and that, when absent, inherit from
// default-src (this is what makes default-src 'none' so strong).
const FETCH_DIRECTIVES = new Set([
  'child-src', 'connect-src', 'default-src', 'font-src', 'frame-src',
  'img-src', 'manifest-src', 'media-src', 'object-src', 'prefetch-src',
  'script-src', 'script-src-elem', 'script-src-attr', 'style-src',
  'style-src-elem', 'style-src-attr', 'worker-src',
]);

// Document/navigation directives (they don't inherit from default-src).
const OTHER_DIRECTIVES = new Set([
  'base-uri', 'sandbox', 'form-action', 'frame-ancestors',
  'report-uri', 'report-to', 'upgrade-insecure-requests',
  'block-all-mixed-content', 'require-trusted-types-for', 'trusted-types',
]);

const KNOWN_DIRECTIVES = new Set([...FETCH_DIRECTIVES, ...OTHER_DIRECTIVES]);

const LEVEL_RANK = { bad: 0, warn: 1, ok: 2, info: 3 };

const isNonce = (t) => /^'nonce-[A-Za-z0-9+/\-_=]+'$/.test(t);
const isHash = (t) => /^'sha(256|384|512)-[A-Za-z0-9+/\-_=]+'$/.test(t);
// A bare scheme-source (https:, http:, data:, blob:, ws:, …) with no host.
const isSchemeSource = (t) => /^[a-z][a-z0-9+.-]*:$/i.test(t);

/**
 * Splits the text of a CSP into directives. Joins multiple lines, splits on
 * ';', lowercases the directive name. Per the spec, the FIRST occurrence of a
 * directive wins and repeats are ignored — we return that information
 * (duplicate) so it can be flagged.
 * @returns {{ order: string[], map: Map<string, {name, tokens, raw, duplicate}>, count }}
 */
export function parseCsp(text) {
  const order = [];
  const map = new Map();
  if (typeof text !== 'string') return { order, map, count: 0 };

  const segments = text
    .replace(/[\r\n]+/g, ' ')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);

  for (const seg of segments) {
    const parts = seg.split(/\s+/);
    const name = parts[0].toLowerCase();
    if (!name) continue;
    const tokens = parts.slice(1);
    if (map.has(name)) {
      // Repeated directive: the spec says ignore it; the first one is marked.
      map.get(name).duplicate = true;
      continue;
    }
    map.set(name, { name, tokens, raw: seg, duplicate: false });
    order.push(name);
  }
  return { order, map, count: order.length };
}

/** Effective value of a fetch directive, with the fallback to default-src. */
function effective(map, name) {
  if (map.has(name)) return map.get(name);
  if (FETCH_DIRECTIVES.has(name) && name !== 'default-src' && map.has('default-src')) {
    return { ...map.get('default-src'), inherited: true };
  }
  return null;
}

const hasToken = (dir, tok) => !!dir && dir.tokens.some((t) => t.toLowerCase() === tok);
const isNone = (dir) => !!dir && dir.tokens.length === 1 && dir.tokens[0].toLowerCase() === "'none'";

/**
 * Classifies each token of a script directive as dangerous ('bad'),
 * doubtful ('warn') or neutral (null). Used for highlighting in the table.
 */
function flagScriptToken(tok) {
  const low = tok.toLowerCase();
  if (low === "'unsafe-inline'") return 'bad';
  if (low === '*') return 'bad';
  if (low === "'unsafe-eval'") return 'warn';
  if (low.startsWith('*.')) return 'warn';
  if (isSchemeSource(tok)) return 'warn';
  return null;
}

function flagGenericToken(tok) {
  if (tok === '*') return 'warn';
  if (tok.toLowerCase() === "'unsafe-inline'") return 'warn';
  return null;
}

/**
 * Analyses a CSP and returns the full verdict:
 *  { grade, counts, findings, rows, empty }
 * - findings: sorted findings (bad → warn → ok → info), each
 *   { level, id, dir?, token? } — id is the message key in i18n.
 * - rows: the "directive by directive" table rows, with tokens already
 *   flagged and the missing recommended directives (verdict 'miss').
 * @returns {{
 *   grade: string,
 *   counts: { bad: number, warn: number, ok: number, info: number, directives: number },
 *   findings: { level: string, id: string, dir?: string, token?: string }[],
 *   rows: {
 *     name: string,
 *     verdict: 'bad' | 'ok' | 'warn' | 'miss',
 *     tokens: { t: string, flag: 'bad' | 'warn' | null }[],
 *     missing: boolean,
 *     recommend?: string,
 *   }[],
 *   empty: boolean,
 * }}
 */
export function analyzeCsp(text) {
  const { map, count } = parseCsp(text);
  const findings = [];
  const add = (level, id, extra = {}) => findings.push({ level, id, ...extra });

  if (count === 0) {
    return { grade: '—', counts: { bad: 0, warn: 0, ok: 0, info: 0, directives: 0 }, findings: [], rows: [], empty: true };
  }

  const defaultSrc = map.get('default-src') ?? null;
  const defaultIsNone = isNone(defaultSrc);

  // ---- script-src (with fallback to default-src) ----
  const script = effective(map, 'script-src');
  if (script) {
    const nonce = script.tokens.some(isNonce);
    const hash = script.tokens.some(isHash);
    const strictDynamic = hasToken(script, "'strict-dynamic'");
    if (hasToken(script, "'unsafe-inline'")) {
      if (nonce || hash || strictDynamic) add('info', 'script-unsafe-inline-nonce');
      else add('bad', 'script-unsafe-inline');
    }
    if (hasToken(script, "'unsafe-eval'")) add('warn', 'script-unsafe-eval');
    if (hasToken(script, '*')) add('bad', 'script-wildcard');
    for (const t of script.tokens) {
      if (t.toLowerCase().startsWith('*.')) add('warn', 'script-wildcard-host', { token: t });
      else if (isSchemeSource(t)) add('warn', 'script-scheme', { token: t });
    }
    if (strictDynamic) add('ok', 'script-strict-dynamic');
    else if (nonce) add('ok', 'script-nonce');
    else if (hash) add('ok', 'script-hash');
  } else {
    add('warn', 'script-missing');
  }

  // ---- default-src ----
  if (!defaultSrc) add('warn', 'default-src-missing');
  else if (defaultIsNone) add('ok', 'default-src-none');

  // ---- object-src ----
  const object = map.get('object-src') ?? null;
  if (object) {
    if (!isNone(object)) add('warn', 'object-src-open');
  } else if (!defaultIsNone) {
    add('warn', 'object-src-missing');
  }

  // ---- base-uri ----
  if (!map.has('base-uri')) add('warn', 'base-uri-missing');
  else add('ok', 'base-uri-ok');

  // ---- form-action ----
  if (!map.has('form-action')) add('info', 'form-action-missing');

  // ---- frame-ancestors ----
  const frameAnc = map.get('frame-ancestors') ?? null;
  if (!frameAnc) add('warn', 'frame-ancestors-missing');
  else if (isNone(frameAnc) || (frameAnc.tokens.length === 1 && frameAnc.tokens[0].toLowerCase() === "'self'")) add('ok', 'frame-ancestors-ok');
  else if (hasToken(frameAnc, '*')) add('warn', 'frame-ancestors-open');

  // ---- style-src ----
  const style = effective(map, 'style-src');
  if (style && hasToken(style, "'unsafe-inline'")) add('warn', 'style-unsafe-inline');

  // ---- generic wildcards in other fetch directives ----
  for (const name of ['img-src', 'connect-src', 'font-src', 'media-src', 'frame-src']) {
    const d = map.get(name);
    if (d && hasToken(d, '*')) add('warn', 'wildcard', { dir: name });
  }

  // ---- hardening present ----
  if (map.has('upgrade-insecure-requests')) add('ok', 'upgrade-insecure');
  const rtt = map.get('require-trusted-types-for');
  if (rtt && hasToken(rtt, "'script'")) add('ok', 'trusted-types');
  if (map.has('report-uri') || map.has('report-to')) add('info', 'reporting');
  if (map.has('report-uri') && !map.has('report-to')) add('info', 'report-uri-legacy');

  // ---- unknown / repeated directives ----
  for (const [name, d] of map) {
    if (!KNOWN_DIRECTIVES.has(name)) add('info', 'unknown-directive', { dir: name });
    if (d.duplicate) add('info', 'duplicate-directive', { dir: name });
  }

  // ---- stable ordering of findings ----
  findings.sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level]);

  // ---- table rows ----
  const rows = buildRows(map);

  // ---- counts and grade ----
  const counts = { bad: 0, warn: 0, ok: 0, info: 0, directives: count };
  for (const f of findings) counts[f.level] += 1;
  const grade = gradeFor(counts);

  return { grade, counts, findings, rows, empty: false };
}

// Recommended directives that, if absent, show up in the table as 'miss'
// with the recommended token (a CSP literal, not translatable text).
const RECOMMENDED = [
  { name: 'default-src', recommend: "'self'" },
  { name: 'script-src', recommend: "'self'" },
  { name: 'object-src', recommend: "'none'" },
  { name: 'base-uri', recommend: "'none'" },
  { name: 'form-action', recommend: "'self'" },
  { name: 'frame-ancestors', recommend: "'none'" },
];

/** Verdict per present directive, for the table's right-hand column. */
function verdictFor(name, dir) {
  const flagTok = name.startsWith('script-src') ? flagScriptToken : flagGenericToken;
  const flags = dir.tokens.map((t) => flagTok(t));
  if (flags.includes('bad')) return 'bad';
  if (isNone(dir)) return 'ok';
  if (name === 'frame-ancestors' && (isNone(dir) || dir.tokens.some((t) => t.toLowerCase() === "'self'"))) return 'ok';
  if (flags.includes('warn')) return 'warn';
  if (name === 'object-src' && !isNone(dir)) return 'warn';
  return 'ok';
}

function buildRows(map) {
  const rows = [];
  const seen = new Set();
  for (const [name, dir] of map) {
    const flagTok = name.startsWith('script-src') ? flagScriptToken
      : name === 'default-src' || FETCH_DIRECTIVES.has(name) || name === 'frame-ancestors' || name === 'form-action' || name === 'base-uri'
        ? flagGenericToken
        : () => null;
    const tokens = dir.tokens.length
      ? dir.tokens.map((t) => ({ t, flag: flagTok(t) }))
      : [{ t: '(sem valor)', flag: null }];
    rows.push({ name, verdict: verdictFor(name, dir), tokens, missing: false });
    seen.add(name);
  }
  for (const { name, recommend } of RECOMMENDED) {
    if (!seen.has(name)) rows.push({ name, verdict: 'miss', tokens: [], missing: true, recommend });
  }
  return rows;
}

/**
 * Letter grade from the counts. Penalty = 2×serious + 1×warnings; the
 * letters are derived from that penalty (deterministic and testable). The
 * tone (good/mid/bad) for the CSS derives from it in gradeTone().
 */
export function gradeFor(counts) {
  const penalty = counts.bad * 2 + counts.warn;
  if (counts.bad === 0 && counts.warn === 0) return 'A';
  if (penalty <= 1) return 'A';
  if (penalty <= 2) return 'B';
  if (penalty <= 4) return 'C';
  if (penalty <= 6) return 'D';
  return 'F';
}

/**
 * Fills a finding's message with its parameters ({dir}, {token}). Shared
 * between the build render (Astro) and the client render, so the
 * translation logic lives in one place. `messages` is the i18n dictionary
 * id→template; if the key is missing, it falls back to the id itself
 * (visible in dev).
 */
export function fillMessage(finding, messages) {
  const tmpl = (messages && messages[finding.id]) || finding.id;
  return tmpl.replace(/\{(\w+)\}/g, (_, k) => (finding[k] != null ? String(finding[k]) : ''));
}

/** Tone for the CSS of the grade badge (same data-grade as the shared .grade-badge). */
export function gradeTone(grade) {
  if (/^A/.test(grade)) return 'good';
  if (/^[BC]/.test(grade)) return 'mid';
  return 'bad';
}
