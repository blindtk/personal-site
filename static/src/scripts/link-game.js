// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// «O link verdadeiro» — pure logic (no DOM, no network), testable in Node.
//
// Core: given a URL and the domain the service really uses, say whether the
// link is legitimate or, if not, WHICH trick it uses. The parsing is the
// browser's own (WHATWG URL): it decides where the link goes, so any regex
// over the raw text (the naive approach) would disagree with it in cases
// like «https://cgd.pt\@evil.com» or «https://ｃｇｄ.pt».

import { shuffle } from './game-kit.js';

export const ROUNDS = 10;

/** Tricks a fake link can use (the order is the UI's). */
export const TRICKS = [
  'homograph',
  'subdomain',
  'userinfo',
  'typosquat',
  'tld',
  'http',
  'path',
  'shortener',
  'ip',
];

// Public suffixes of MORE than one label. Not the whole Public Suffix List
// (≈10 thousand entries): it's the subset that matters for this game —
// Portuguese suffixes, a few common ones and platforms where anyone gets a
// subdomain (name.github.io belongs to «name», not to github.io). Outside
// this list, the suffix is just the last label.
const MULTI_LABEL_SUFFIXES = new Set([
  'com.pt', 'org.pt', 'edu.pt', 'gov.pt', 'net.pt', 'int.pt', 'nome.pt', 'publ.pt',
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.br', 'com.au', 'co.jp',
  'github.io', 'gitlab.io', 'pages.dev', 'web.app', 'netlify.app', 'vercel.app',
  'herokuapp.com', 'blogspot.com', 'workers.dev',
]);

// Shorteners: they hide the destination, so they never prove anything.
const SHORTENERS = new Set([
  'bit.ly', 'tinyurl.com', 't.co', 'is.gd', 'cutt.ly', 'rb.gy', 'ow.ly',
  'buff.ly', 'lnkd.in', 'tiny.cc', 'shorturl.at', 'goo.gl', 'rebrand.ly',
]);

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

function suffixLength(labels) {
  if (labels.length >= 2 && MULTI_LABEL_SUFFIXES.has(labels.slice(-2).join('.'))) return 2;
  return 1;
}

/**
 * Parses like a browser and returns what matters to decide the real
 * destination. Returns null (fail closed) for anything that isn't a complete
 * http(s) URL with a well-formed host name.
 */
export function parseUrl(raw) {
  if (typeof raw !== 'string') return null;
  let u;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  // «cgd.pt:443/x» is read as scheme «cgd.pt:»; javascript:, data:, ftp:…
  // aren't web links either. Only http(s) is accepted.
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;

  // A single trailing dot is the absolute domain («cgd.pt.» == «cgd.pt»).
  const hostname = u.hostname.endsWith('.') ? u.hostname.slice(0, -1) : u.hostname;
  if (!hostname) return null;

  const isIp = IPV4.test(hostname) || hostname.startsWith('[');
  const labels = hostname.split('.');
  if (!isIp && labels.some((l) => l === '')) return null; // «a..b»

  let registrable = hostname;
  let suffix = hostname;
  let brand = '';
  let subLabels = [];
  if (!isIp) {
    const sl = suffixLength(labels);
    suffix = labels.slice(-sl).join('.');
    if (labels.length > sl) {
      registrable = labels.slice(-(sl + 1)).join('.');
      brand = labels[labels.length - sl - 1];
      subLabels = labels.slice(0, -(sl + 1));
    }
  }

  return {
    scheme: u.protocol.slice(0, -1),
    hasUserinfo: u.username !== '' || u.password !== '',
    hostname,
    isIp,
    labels,
    subLabels,
    registrable,
    suffix,
    brand,
    rest: decodeSafe(u.pathname + u.search + u.hash).toLowerCase(),
  };
}

function decodeSafe(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

// ---------- Punycode (RFC 3492) ----------
// WHATWG URL only converts Unicode → ASCII (xn--…). Showing the player what
// the label «says» needs the reverse path, and `domainToUnicode` only exists
// in Node.

const BASE = 36;
const T_MIN = 1;
const T_MAX = 26;
const SKEW = 38;
const DAMP = 700;

function adapt(delta, numPoints, first) {
  let d = first ? Math.floor(delta / DAMP) : delta >> 1;
  d += Math.floor(d / numPoints);
  let k = 0;
  while (d > ((BASE - T_MIN) * T_MAX) >> 1) {
    d = Math.floor(d / (BASE - T_MIN));
    k += BASE;
  }
  return k + Math.floor(((BASE - T_MIN + 1) * d) / (d + SKEW));
}

function digitValue(code) {
  if (code >= 48 && code <= 57) return code - 22; // 0-9 → 26-35
  if (code >= 65 && code <= 90) return code - 65; // A-Z
  if (code >= 97 && code <= 122) return code - 97; // a-z
  return -1;
}

/** Decodes a punycode label (without the «xn--» prefix). null if malformed. */
export function punycodeDecode(input) {
  const out = [];
  let basic = input.lastIndexOf('-');
  if (basic < 0) basic = 0;
  for (let j = 0; j < basic; j++) {
    const c = input.charCodeAt(j);
    if (c >= 0x80) return null;
    out.push(c);
  }
  let n = 128;
  let i = 0;
  let bias = 72;
  for (let idx = basic > 0 ? basic + 1 : 0; idx < input.length; ) {
    const oldi = i;
    let w = 1;
    for (let k = BASE; ; k += BASE) {
      if (idx >= input.length) return null;
      const digit = digitValue(input.charCodeAt(idx++));
      if (digit < 0) return null;
      i += digit * w;
      if (i > 0x7fffffff) return null;
      const t = k <= bias ? T_MIN : k >= bias + T_MAX ? T_MAX : k - bias;
      if (digit < t) break;
      w *= BASE - t;
    }
    const len = out.length + 1;
    bias = adapt(i - oldi, len, oldi === 0);
    n += Math.floor(i / len);
    if (n > 0x10ffff) return null;
    i %= len;
    out.splice(i++, 0, n);
  }
  return String.fromCodePoint(...out);
}

/** «xn--pple-43d.com» → «аpple.com». Invalid labels stay as they are. */
export function toUnicodeHost(hostname) {
  return hostname
    .split('.')
    .map((l) => (l.startsWith('xn--') ? (punycodeDecode(l.slice(4)) ?? l) : l))
    .join('.');
}

const SCRIPTS = [
  { name: 'cyrillic', re: /\p{Script=Cyrillic}/u },
  { name: 'greek', re: /\p{Script=Greek}/u },
  { name: 'latin', re: /\p{Script=Latin}/u },
];

/** A text's non-ASCII characters, with the code point and the script. */
export function nonAsciiChars(text) {
  const seen = new Set();
  const out = [];
  for (const ch of text) {
    if (ch.charCodeAt(0) < 0x80 || seen.has(ch)) continue;
    seen.add(ch);
    const cp = ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
    const script = SCRIPTS.find((sc) => sc.re.test(ch))?.name ?? 'other';
    out.push({ char: ch, code: `U+${cp}`, script });
  }
  return out;
}

// ---------- Classification ----------

// Swaps the eye confuses: 0↔o, 1↔l, 5↔s, «rn»↔m, «vv»↔w.
function fold(s) {
  return s.replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/0/g, 'o').replace(/1/g, 'l').replace(/5/g, 's');
}

function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

// «cgd-pt», «seguro-cgd», «cgdonline», «cgb», «paypa1», «rnicrosoft»…
function looksLikeBrand(label, brand) {
  if (brand.length < 3 || label === brand) return false;
  if (label.split('-').includes(brand)) return true;
  if (label.includes(brand)) return true;
  if (fold(label) === fold(brand)) return true;
  return editDistance(label, brand) <= (brand.length >= 8 ? 2 : 1);
}

function brandInSubdomain(subLabels, brand) {
  if (brand.length < 3) return false;
  return subLabels.some((l) => l === brand || l.split('-').includes(brand));
}

/**
 * Which trick does `raw` use, given that the service's real domain is
 * `expectedDomain` (e.g. «cgd.pt»)? Returns 'legit' or one of TRICKS; 'other'
 * (unrelated domain) or 'invalid' (not a web URL).
 */
export function classify(raw, expectedDomain) {
  const p = parseUrl(raw);
  if (!p) return 'invalid';
  const want = parseUrl(`https://${expectedDomain}/`);
  if (!want || want.isIp) throw new RangeError(`invalid expected domain: ${expectedDomain}`);

  if (p.isIp) return 'ip';
  // No legitimate service needs credentials in the link; and the part before
  // the @ is exactly where the attacker writes the name you want to see.
  if (p.hasUserinfo) return 'userinfo';
  if (p.registrable === want.registrable) return p.scheme === 'https' ? 'legit' : 'http';
  if (SHORTENERS.has(p.registrable)) return 'shortener';
  if (p.labels.some((l) => l.startsWith('xn--'))) return 'homograph';
  if (brandInSubdomain(p.subLabels, want.brand)) return 'subdomain';
  if (p.brand === want.brand && p.suffix !== want.suffix) return 'tld';
  if (looksLikeBrand(p.brand, want.brand)) return 'typosquat';
  if (want.brand.length >= 3 && p.rest.includes(want.brand)) return 'path';
  return 'other';
}

// ---------- Rounds ----------

/**
 * A round from a scenario {id, prompt, domain, note, legit, decoys}.
 * Fails (instead of serving a round with no answer or with two) if the data
 * doesn't have exactly ONE legitimate link.
 */
export function buildRound(scenario, rng = Math.random) {
  const urls = [scenario.legit, ...scenario.decoys.map((d) => (typeof d === 'string' ? d : d.url))];
  const options = shuffle(urls, rng).map((url) => ({ url, trick: classify(url, scenario.domain) }));
  const answers = options.flatMap((o, i) => (o.trick === 'legit' ? [i] : []));
  if (answers.length !== 1) {
    throw new Error(`scenario ${scenario.id}: ${answers.length} legitimate links (expected 1)`);
  }
  return {
    id: scenario.id,
    prompt: scenario.prompt,
    note: scenario.note,
    domain: scenario.domain,
    options,
    answer: answers[0],
  };
}

// How hard each trick is to see: an IP jumps out, a Cyrillic «а» does not.
const HARDNESS = ['ip', 'http', 'shortener', 'path', 'tld', 'typosquat', 'subdomain', 'userinfo', 'homograph'];

/** Rounds from the easiest to the hardest, by the average of their tricks. */
export function byDifficulty(rounds) {
  const weigh = (r) => {
    const w = r.options.filter((o) => o.trick !== 'legit').map((o) => HARDNESS.indexOf(o.trick));
    return w.reduce((a, b) => a + b, 0) / w.length;
  };
  return [...rounds].sort((a, b) => weigh(a) - weigh(b));
}

/** `count` distinct scenarios, drawn at random, each already turned into a round. */
export function pickRounds(scenarios, count = ROUNDS, rng = Math.random) {
  if (count > scenarios.length) {
    throw new RangeError(`${count} rounds requested, there are only ${scenarios.length} scenarios`);
  }
  return shuffle(scenarios, rng)
    .slice(0, count)
    .map((s) => buildRound(s, rng));
}

// ---------- Scoring ----------

/** 'perfect' | 'good' | 'ok' | 'low' — the UI translates. */
export function rate(score, total = ROUNDS) {
  if (score >= total) return 'perfect';
  if (score >= total * 0.8) return 'good';
  if (score >= total * 0.5) return 'ok';
  return 'low';
}
