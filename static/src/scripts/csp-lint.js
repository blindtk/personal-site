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

const write = (map) => [...map.values()].map((d) => [d.name, ...d.tokens].join(' ')).join('; ');

/**
 * The input with its first policy rewritten. The others, and the Report-Only
 * mode of each, are kept: a repair must not take a protection away, nor turn
 * a policy that only reports into one that blocks.
 */
function rewrite(text, map) {
  const list = policyList(text).map((p, i) => ({ ...p, text: i === 0 ? write(map) : p.text }));
  if (list.length === 0) return write(map);
  if (!list.some((p) => p.reportOnly)) return list.map((p) => p.text).join(', ');
  return list.map((p) => `Content-Security-Policy${p.reportOnly ? '-Report-Only' : ''}: ${p.text}`).join('\n');
}

/** The policy without one value of one directive. Emptied, it says 'none', which is what empty means. */
export function withoutToken(text, name, token) {
  const { map } = parseCsp(splitPolicies(text).policies[0]);
  const dir = map.get(name);
  if (dir) {
    dir.tokens = dir.tokens.filter((t) => t !== token);
    if (dir.tokens.length === 0) dir.tokens = ["'none'"];
  }
  return rewrite(text, map);
}

/** The policy with a directive it doesn't have yet; one that is there is left alone. */
export function withDirective(text, name, value) {
  const { map } = parseCsp(splitPolicies(text).policies[0]);
  if (!map.has(name)) map.set(name, { name, tokens: [value] });
  return rewrite(text, map);
}

/**
 * What people really paste → the policies in it. Accepts the bare value, the
 * whole header line («Content-Security-Policy: …», one or several, as copied
 * from DevTools or curl) and a <meta http-equiv> tag. A comma separates
 * policies in the header (RFC 9110 lists): it can't appear inside a value.
 * @returns {{ policies: string[], reportOnly: boolean }} reportOnly: the
 *   first policy came from a …-Report-Only header.
 */
export function splitPolicies(text) {
  const list = policyList(text);
  return { policies: list.map((f) => f.text), reportOnly: list[0]?.reportOnly ?? false };
}

function policyList(text) {
  if (typeof text !== 'string') return [];
  const meta = /<meta\b/i.test(text) ? text.match(/\bcontent\s*=\s*("([^"]*)"|'([^']*)')/i) : null;
  const src = meta ? (meta[2] ?? meta[3]).replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"') : text;
  const parts = src.split(/(?:^|\n)[ \t]*content-security-policy(-report-only)?[ \t]*:/i);
  // split() with a group: [before, group1, value1, group2, value2, …]
  const found = [];
  for (let i = 0; i < parts.length; i += 2) {
    // After a header line, other headers can follow: keep the value only up to
    // the next line that looks like «Name: value».
    const value = i === 0 ? parts[0] : parts[i].split(/\n(?=[A-Za-z][A-Za-z0-9-]*:(?!\/\/)\s)/)[0];
    for (const p of value.split(',')) {
      if (p.replace(/[;\s]/g, '')) found.push({ text: p.trim(), reportOnly: i > 0 && !!parts[i - 1], header: i > 0 });
    }
  }
  // Text before the first header line («HTTP/2 200», other headers) isn't a policy.
  return found.some((f) => f.header) ? found.filter((f) => f.header) : found;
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
// An empty source list («object-src;») matches nothing: the same as 'none'.
const isNone = (dir) => !!dir && (dir.tokens.length === 0 || (dir.tokens.length === 1 && dir.tokens[0].toLowerCase() === "'none'"));
// These schemes let anyone's script in: any host, or the script in the URL itself.
const isOpenScheme = (t) => /^(https?|data):$/i.test(t);

/**
 * Classifies each token of a script directive as dangerous ('bad'),
 * doubtful ('warn') or neutral (null). Used for highlighting in the table.
 */
function flagScriptToken(tok, dir) {
  const low = tok.toLowerCase();
  const strict = hasToken(dir, "'strict-dynamic'");
  // Nonce, hash and 'strict-dynamic' make the browser ignore 'unsafe-inline';
  // 'strict-dynamic' also makes it ignore hosts, schemes and wildcards.
  if (low === "'unsafe-inline'") return strict || dir.tokens.some((t) => isNonce(t) || isHash(t)) ? null : 'bad';
  if (strict && !low.startsWith("'")) return null;
  if (low === '*' || isOpenScheme(tok)) return 'bad';
  if (low === "'unsafe-eval'") return 'warn';
  if (low.startsWith('*.')) return 'warn';
  if (isSchemeSource(tok)) return 'warn';
  return null;
}

function flagGenericToken(tok, dir) {
  if (tok === '*') return 'warn';
  if (tok.toLowerCase() === "'unsafe-inline'") return dir.tokens.some((t) => isNonce(t) || isHash(t)) ? null : 'warn';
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
 *   unrecognised?: boolean,
 * }}
 */
export function analyzeCsp(text) {
  const { policies, reportOnly } = splitPolicies(text);
  const { map, count } = parseCsp(policies[0]);
  const findings = [];
  const add = (level, id, extra = {}) => findings.push({ level, id, ...extra });

  if (count === 0) {
    return { grade: '—', counts: { bad: 0, warn: 0, ok: 0, info: 0, directives: 0 }, findings: [], rows: [], empty: true };
  }

  // Not one known directive: it isn't a CSP, and a grade would be made up.
  if (![...map.keys()].some((name) => KNOWN_DIRECTIVES.has(name))) {
    return { grade: '—', counts: { bad: 0, warn: 0, ok: 0, info: 0, directives: count }, findings: [], rows: [], empty: true, unrecognised: true };
  }

  if (reportOnly) add('warn', 'report-only');
  if (policies.length > 1) add('info', 'multiple-policies', { token: String(policies.length) });

  const defaultSrc = map.get('default-src') ?? null;
  const defaultIsNone = isNone(defaultSrc);

  // ---- script-src (with fallback to default-src), and its two sub-directives ----
  const script = effective(map, 'script-src');
  if (!script) add('bad', 'script-missing');
  for (const src of [script, map.get('script-src-elem'), map.get('script-src-attr')]) {
    if (!src) continue;
    const dir = src.name;
    const nonceOrHash = src.tokens.some((t) => isNonce(t) || isHash(t));
    const strictDynamic = hasToken(src, "'strict-dynamic'");
    if (hasToken(src, "'unsafe-inline'")) {
      if (nonceOrHash || strictDynamic) add('info', 'script-unsafe-inline-nonce', { dir });
      else add('bad', 'script-unsafe-inline', { dir });
    }
    if (hasToken(src, "'unsafe-eval'")) add('warn', 'script-unsafe-eval', { dir });
    if (!strictDynamic) {
      if (hasToken(src, '*')) add('bad', 'script-wildcard', { dir });
      for (const t of src.tokens) {
        if (t.toLowerCase().startsWith('*.')) add('warn', 'script-wildcard-host', { dir, token: t });
        else if (isSchemeSource(t)) add(isOpenScheme(t) ? 'bad' : 'warn', 'script-scheme', { dir, token: t });
      }
    }
    if (strictDynamic && nonceOrHash) add('ok', 'script-strict-dynamic', { dir });
    else if (strictDynamic) add('warn', 'script-strict-dynamic-alone', { dir });
    else if (src.tokens.some(isNonce)) add('ok', 'script-nonce', { dir });
    else if (nonceOrHash) add('ok', 'script-hash', { dir });
  }

  // ---- default-src ----
  if (!defaultSrc) add('warn', 'default-src-missing');
  else if (defaultIsNone) add('ok', 'default-src-none');

  // ---- object-src ----
  const object = map.get('object-src') ?? null;
  if (object) {
    if (!isNone(object)) add('warn', 'object-src-open');
  } else if (!defaultSrc) {
    add('warn', 'object-src-no-policy');
  } else if (!defaultIsNone) {
    add('warn', 'object-src-missing');
  }

  // ---- base-uri ----
  const baseUri = map.get('base-uri');
  if (!baseUri) add('warn', 'base-uri-missing');
  else if (isNone(baseUri) || (baseUri.tokens.length === 1 && hasToken(baseUri, "'self'"))) add('ok', 'base-uri-ok');
  else if (baseUri.tokens.some((t) => t === '*' || isSchemeSource(t))) add('warn', 'base-uri-open');

  // ---- form-action ----
  if (!map.has('form-action')) add('info', 'form-action-missing');

  // ---- frame-ancestors ----
  const frameAnc = map.get('frame-ancestors') ?? null;
  if (!frameAnc) add('warn', 'frame-ancestors-missing');
  else if (isNone(frameAnc) || (frameAnc.tokens.length === 1 && frameAnc.tokens[0].toLowerCase() === "'self'")) add('ok', 'frame-ancestors-ok');
  else if (hasToken(frameAnc, '*')) add('warn', 'frame-ancestors-open');

  // ---- style-src ----
  const style = effective(map, 'style-src');
  if (style && hasToken(style, "'unsafe-inline'")) {
    const ignored = style.tokens.some((t) => isNonce(t) || isHash(t));
    if (!ignored) add('warn', 'style-unsafe-inline', { dir: style.name });
  }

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
  // A serious finding means injected script runs: whatever else is right, the
  // policy doesn't do its main job, so it can't get better than a D.
  const base = gradeFor(counts);
  const grade = counts.bad > 0 && base < 'D' ? 'D' : base;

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
  const flags = dir.tokens.map((t) => flagTok(t, dir));
  if (flags.includes('bad')) return 'bad';
  if (isNone(dir)) return 'ok';
  if (name === 'frame-ancestors' && (isNone(dir) || dir.tokens.some((t) => t.toLowerCase() === "'self'"))) return 'ok';
  if (flags.includes('warn')) return 'warn';
  if (name === 'object-src') return 'warn';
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
      ? dir.tokens.map((t) => ({ t, flag: flagTok(t, dir) }))
      : []; // the UI says «no value», in its language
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
