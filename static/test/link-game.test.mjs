// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { domainToUnicode } from 'node:url';
import {
  ROUNDS,
  TRICKS,
  parseUrl,
  classify,
  punycodeDecode,
  toUnicodeHost,
  nonAsciiChars,
  buildRound,
  pickRounds,
  byDifficulty,
  rate,
} from '../src/scripts/link-game.js';
import { ui } from '../src/i18n/ui.ts';

const require = createRequire(import.meta.url);

// Deterministic PRNG (mulberry32) so the rounds are reproducible.
function seeded(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- Parser: real destination ----------

test('parseUrl: the destination is what comes after the @, not the name before it', () => {
  const p = parseUrl('https://cgd.pt@evil.example/');
  assert.equal(p.hostname, 'evil.example');
  assert.equal(p.hasUserinfo, true);
  // user:password, with a fake «port» in the user
  const q = parseUrl('https://cgd.pt:443@evil.example:8443/a');
  assert.equal(q.hostname, 'evil.example');
  assert.equal(q.hasUserinfo, true);
  assert.equal(classify('https://cgd.pt@evil.example/', 'cgd.pt'), 'userinfo');
  assert.equal(classify('https://cgd.pt:443@evil.example:8443/a', 'cgd.pt'), 'userinfo');
});

test('classify: «\\» before the @ is NOT userinfo (the browser treats it as «/», the destination is cgd.pt)', () => {
  // Splitting the raw text on «@» would flag a link that really goes to cgd.pt.
  assert.equal(parseUrl('https://cgd.pt\\@evil.example/').hostname, 'cgd.pt');
  assert.equal(classify('https://cgd.pt\\@evil.example/', 'cgd.pt'), 'legit');
});

test('classify: userinfo is refused even with the right host', () => {
  assert.equal(classify('https://utilizador@www.cgd.pt/', 'cgd.pt'), 'userinfo');
});

test('parseUrl: uppercase, trailing dot, port and equivalent unicode forms normalise to the same host', () => {
  for (const url of [
    'HTTPS://WWW.CGD.PT./entrar',
    'https://www.cgd.pt:8443/entrar',
    'https://www.cgd.pt:443/entrar',
    'https://ｗｗｗ.ｃｇｄ.pt/entrar', // full width: the browser normalises to ascii
    'https://www.cgd。pt/entrar', // ideographic full stop
    'https://www.%63gd.pt/entrar',
  ]) {
    const p = parseUrl(url);
    assert.equal(p.hostname, 'www.cgd.pt', url);
    assert.equal(classify(url, 'cgd.pt'), 'legit', url);
  }
});

test('classify: «%2e» in the host is a real dot (cgd.pt%2eevil.example goes to evil.example)', () => {
  const url = 'https://cgd.pt%2eevil.example/';
  assert.equal(parseUrl(url).hostname, 'cgd.pt.evil.example');
  assert.equal(classify(url, 'cgd.pt'), 'subdomain');
});

test('parseUrl: IPs in any notation are IP, not a name', () => {
  assert.equal(classify('http://203.0.113.45/ctt', 'ctt.pt'), 'ip');
  assert.equal(classify('https://0x7f.1/', 'ctt.pt'), 'ip'); // → 127.0.0.1
  assert.equal(classify('https://3395723527/', 'ctt.pt'), 'ip'); // decimal → 202.102.161.7
  assert.equal(classify('http://[2001:db8::1]/', 'ctt.pt'), 'ip');
  assert.equal(parseUrl('https://3395723527/').hostname, '202.102.161.7');
});

test('parseUrl: anything that is not a complete web URL fails closed (null / invalid)', () => {
  for (const bad of [
    'javascript:alert(1)',
    'data:text/html,x',
    'ftp://cgd.pt/',
    'cgd.pt:443/x', // read as scheme «cgd.pt:»
    'www.cgd.pt', // no scheme
    '//www.cgd.pt/',
    'https://a..b/',
    'https://exa mple.pt/',
    'https:///',
    '',
    null,
    undefined,
    42,
  ]) {
    assert.equal(parseUrl(bad), null, String(bad));
    assert.equal(classify(bad, 'cgd.pt'), 'invalid', String(bad));
  }
});

test('classify: an invalid expected domain is a programming error, not «unrelated»', () => {
  assert.throws(() => classify('https://cgd.pt/', 'not a domain'), RangeError);
  assert.throws(() => classify('https://cgd.pt/', '203.0.113.1'), RangeError);
});

// ---------- Registrable domain ----------

test('registrable: multi-label suffixes (gov.pt) do not let any *.gov.pt pass for Finanças', () => {
  const finan = 'portaldasfinancas.gov.pt';
  assert.equal(parseUrl('https://www.portaldasfinancas.gov.pt/').registrable, finan);
  assert.equal(classify('https://sitfiscal.portaldasfinancas.gov.pt/', finan), 'legit');
  // With «last two labels» the registrable domain of both would be gov.pt.
  assert.notEqual(classify('https://outro-organismo.gov.pt/', finan), 'legit');
  assert.notEqual(classify('https://www.gov.pt/', finan), 'legit');
});

test('registrable: name.github.io belongs to «name» (cgd.pt.github.io belongs neither to CGD nor to github.io)', () => {
  const p = parseUrl('https://cgd.pt.github.io/');
  assert.equal(p.registrable, 'pt.github.io');
  assert.deepEqual(p.subLabels, ['cgd']);
  assert.equal(classify('https://cgd.pt.github.io/', 'cgd.pt'), 'subdomain');
});

test('classify: the end of the domain is compared by labels, not by text (notcgd.pt != cgd.pt)', () => {
  for (const url of ['https://notcgd.pt/', 'https://xcgd.pt/', 'https://cgd.pt.example/', 'https://www.cgd.ptx/']) {
    assert.notEqual(classify(url, 'cgd.pt'), 'legit', url);
  }
});

// ---------- Trick classification ----------

test('classify: one vector per trick, with the real examples', () => {
  const vectors = [
    ['https://www.cgd.pt/', 'cgd.pt', 'legit'],
    ['https://cgd.pt.login-seguro.example/', 'cgd.pt', 'subdomain'],
    ['https://cgd.login-seguro.example/', 'cgd.pt', 'subdomain'],
    ['https://cgd-pt.example/', 'cgd.pt', 'typosquat'],
    ['https://seguro-cgd.example/', 'cgd.pt', 'typosquat'],
    ['https://www.paypa1.com/', 'paypal.com', 'typosquat'], // 1 instead of l
    ['https://www.paypall.com/', 'paypal.com', 'typosquat'], // an extra letter
    ['https://rnicrosoftonline.com/', 'microsoftonline.com', 'typosquat'], // rn → m
    ['https://www.cgd.top/', 'cgd.pt', 'tld'],
    ['https://www.portaldasfinancas.top/', 'portaldasfinancas.gov.pt', 'tld'],
    ['http://www.cgd.pt/', 'cgd.pt', 'http'],
    ['https://reembolsos.example/portaldasfinancas.gov.pt/entrar', 'portaldasfinancas.gov.pt', 'path'],
    ['https://reembolsos.example/entrar?next=https://www.cgd.pt', 'cgd.pt', 'path'],
    ['https://bit.ly/4kQz9Tm', 'cgd.pt', 'shortener'],
    ['https://xn--pple-43d.com/', 'apple.com', 'homograph'],
    ['https://www.sapo.pt/', 'cgd.pt', 'other'],
  ];
  for (const [url, domain, expected] of vectors) {
    assert.equal(classify(url, domain), expected, `${url} vs ${domain}`);
  }
});

test('classify: precedence — the most serious trick wins when there are several', () => {
  // a shortener whose path mentions the brand: it is the shortener that hides the destination
  assert.equal(classify('https://bit.ly/cgd', 'cgd.pt'), 'shortener');
  // IP with the brand in the path
  assert.equal(classify('https://203.0.113.9/cgd.pt', 'cgd.pt'), 'ip');
  // @ with the right brand before and punycode after
  assert.equal(classify('https://cgd.pt@xn--pple-43d.com/', 'cgd.pt'), 'userinfo');
});

test('classify: an unrelated domain is not flagged as typosquatting', () => {
  // 'sapo' vs 'cgd', 'cinema' vs 'ctt': distance and substrings must not fire on distinct names
  assert.equal(classify('https://www.sapo.pt/', 'cgd.pt'), 'other');
  assert.equal(classify('https://www.cinema.pt/', 'ctt.pt'), 'other');
});

// ---------- Punycode ----------

test('punycodeDecode: RFC 3492 vectors and real IDNs', () => {
  assert.equal(punycodeDecode('egbpdaj6bu4bxfgehfvwxn'), 'ليهمابتكلموشعربي؟'); // RFC 3492 (A)
  assert.equal(punycodeDecode('pple-43d'), 'аpple'); // Cyrillic «а»
  assert.equal(punycodeDecode('bcher-kva'), 'bücher');
  assert.equal(toUnicodeHost('xn--pple-43d.com'), 'аpple.com');
  assert.equal(toUnicodeHost('www.xn--bcher-kva.example'), 'www.bücher.example');
});

test('punycodeDecode: agrees with domainToUnicode from Node on real IDNs', () => {
  for (const host of ['münchen.de', 'portaldasfinanças.com', 'пример.рф', '日本語.jp', 'xn--pple-43d.com']) {
    const ascii = new URL(`https://${host}/`).hostname;
    assert.equal(toUnicodeHost(ascii), domainToUnicode(ascii), host);
  }
});

test('punycodeDecode: malformed input fails closed, with no exception nor infinite loop', () => {
  for (const bad of ['!!', 'zzzzzzzzzzzzzzzzzzzz', 'abé-cd', '9999999999999999']) {
    assert.equal(punycodeDecode(bad), null, bad);
  }
  // the invalid label stays as it is instead of disappearing
  assert.equal(toUnicodeHost('xn--!!.example'), 'xn--!!.example');
});

test('nonAsciiChars: points out the code and the script of the misleading character', () => {
  assert.deepEqual(nonAsciiChars('аpple.com'), [{ char: 'а', code: 'U+0430', script: 'cyrillic' }]);
  assert.deepEqual(nonAsciiChars('gіthub.com'), [{ char: 'і', code: 'U+0456', script: 'cyrillic' }]);
  assert.deepEqual(nonAsciiChars('portaldasfinanças'), [{ char: 'ç', code: 'U+00E7', script: 'latin' }]);
  assert.deepEqual(nonAsciiChars('ααα'), [{ char: 'α', code: 'U+03B1', script: 'greek' }]); // no repeats
  assert.deepEqual(nonAsciiChars('apple.com'), []);
});

test('end to end: аpple.com (Cyrillic a) becomes xn--pple-43d.com and reads back', () => {
  const raw = 'https://аpple.com/';
  assert.notEqual(raw, 'https://apple.com/');
  const p = parseUrl(raw);
  assert.equal(p.hostname, 'xn--pple-43d.com');
  assert.equal(classify(raw, 'apple.com'), 'homograph');
  assert.equal(toUnicodeHost(p.hostname), 'аpple.com');
});

// ---------- Rounds ----------

const scenario = {
  id: 't',
  prompt: 'p',
  note: 'n',
  domain: 'cgd.pt',
  legit: 'https://www.cgd.pt/',
  decoys: ['https://cgd.pt.evil.example/', 'https://www.cgd-pt.example/', 'https://www.cgd.top/'],
};

test('buildRound: the answer index points to the legitimate link after shuffling', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const r = buildRound(scenario, seeded(seed));
    assert.equal(r.options.length, 4);
    assert.equal(r.options[r.answer].url, scenario.legit, `seed ${seed}`);
    assert.equal(r.options.filter((o) => o.trick === 'legit').length, 1);
  }
});

test('buildRound: the order varies (does not always serve the same position)', () => {
  const positions = new Set();
  for (let seed = 1; seed <= 200; seed++) positions.add(buildRound(scenario, seeded(seed)).answer);
  assert.deepEqual([...positions].sort(), [0, 1, 2, 3]);
});

test('buildRound: refuses scenarios with zero or two legitimate links', () => {
  // a decoy that turns out to be a subdomain of the real domain → two right answers
  const two = { ...scenario, decoys: ['https://app.cgd.pt/', ...scenario.decoys.slice(1)] };
  assert.throws(() => buildRound(two), /2 legitimate links/);
  // legitimate with a typo → no right answer
  const none = { ...scenario, legit: 'http://www.cgd.pt/' };
  assert.throws(() => buildRound(none), /0 legitimate links/);
});

test('pickRounds: distinct scenarios, all used when count == bank size', () => {
  const pool = Array.from({ length: 12 }, (_, i) => ({ ...scenario, id: `s${i}` }));
  for (const seed of [1, 2, 3]) {
    const rounds = pickRounds(pool, 12, seeded(seed));
    assert.deepEqual(rounds.map((r) => r.id).sort(), pool.map((s) => s.id).sort());
  }
  const ten = pickRounds(pool, ROUNDS, seeded(9));
  assert.equal(new Set(ten.map((r) => r.id)).size, ROUNDS);
});

test('pickRounds: random generator extremes (0 and almost 1) do not produce missing rounds', () => {
  const pool = Array.from({ length: 12 }, (_, i) => ({ ...scenario, id: `s${i}` }));
  for (const rng of [() => 0, () => 0.9999999999]) {
    const rounds = pickRounds(pool, 12, rng);
    assert.equal(new Set(rounds.map((r) => r.id)).size, 12);
    for (const r of rounds) assert.equal(r.options[r.answer].trick, 'legit');
  }
});

test('pickRounds: asking for more rounds than scenarios is an error (does not repeat scenarios)', () => {
  const pool = Array.from({ length: 5 }, (_, i) => ({ ...scenario, id: `s${i}` }));
  assert.equal(pickRounds(pool, 5, seeded(1)).length, 5);
  assert.throws(() => pickRounds(pool, 6, seeded(1)), RangeError);
});

// ---------- Scoring and storage ----------

test('rate: exact tier boundaries (10, 8, 5)', () => {
  assert.equal(rate(10, 10), 'perfect');
  assert.equal(rate(9, 10), 'good');
  assert.equal(rate(8, 10), 'good');
  assert.equal(rate(7, 10), 'ok');
  assert.equal(rate(5, 10), 'ok');
  assert.equal(rate(4, 10), 'low');
  assert.equal(rate(0, 10), 'low');
});

// ---------- Real content (content/link-game) ----------

const pt = require('../../content/link-game/pt/scenarios.json');
const en = require('../../content/link-game/en/scenarios.json');

test('content: PT and EN have the same scenarios, URLs and tricks (only the text changes)', () => {
  assert.deepEqual(en.map((s) => s.id), pt.map((s) => s.id));
  for (const [i, p] of pt.entries()) {
    const e = en[i];
    assert.equal(e.domain, p.domain, p.id);
    assert.equal(e.legit, p.legit, p.id);
    assert.deepEqual(e.decoys, p.decoys, p.id);
    assert.notEqual(e.prompt, p.prompt, `${p.id}: EN prompt equal to PT (untranslated?)`);
    assert.notEqual(e.note, p.note, `${p.id}: EN note equal to PT (untranslated?)`);
  }
});

test('content: there are enough scenarios for a game and the ids are unique', () => {
  assert.ok(pt.length >= ROUNDS, `${pt.length} scenarios < ${ROUNDS} rounds`);
  assert.equal(new Set(pt.map((s) => s.id)).size, pt.length);
});

test('content: each scenario has 1 legitimate link + 3 decoys, and each decoy uses the declared trick', () => {
  for (const s of pt) {
    assert.equal(classify(s.legit, s.domain), 'legit', `${s.id}: the legitimate one is not legitimate`);
    assert.equal(s.decoys.length, 3, s.id);
    for (const d of s.decoys) {
      assert.equal(classify(d.url, s.domain), d.trick, `${s.id}: ${d.url}`);
      assert.ok(TRICKS.includes(d.trick), `${s.id}: truque desconhecido ${d.trick}`);
    }
    const hrefs = [s.legit, ...s.decoys.map((d) => d.url)].map((u) => new URL(u).href);
    assert.equal(new Set(hrefs).size, 4, `${s.id}: links repetidos`);
    assert.doesNotThrow(() => buildRound(s), s.id);
    assert.ok(s.prompt.length > 0 && s.note.length > 0, s.id);
  }
});

test('content: decoys are ASCII (punycode already applied) and homographs decode to Unicode', () => {
  // If the displayed text carried the raw Cyrillic character, the decoy would
  // look identical to the legitimate one and the round would be impossible to decide.
  for (const s of pt) {
    for (const u of [s.legit, ...s.decoys.map((d) => d.url)]) {
      assert.match(u, /^[\x20-\x7e]+$/, `${s.id}: ${u}`);
    }
    for (const d of s.decoys.filter((x) => x.trick === 'homograph')) {
      const host = parseUrl(d.url).hostname;
      assert.ok(nonAsciiChars(toUnicodeHost(host)).length > 0, `${s.id}: invalid punycode in ${host}`);
    }
  }
});

test('content: every announced trick appears in several scenarios', () => {
  const count = Object.fromEntries(TRICKS.map((t) => [t, 0]));
  for (const s of pt) for (const d of s.decoys) count[d.trick]++;
  for (const t of TRICKS) assert.ok(count[t] >= 3, `${t}: only ${count[t]} scenario(s)`);
});

test('ui: PT and EN have text for every trick and the same keys', () => {
  const keys = (o) => Object.keys(o).sort();
  for (const lang of ['pt', 'en']) {
    const g = ui[lang].tools['link-game'];
    for (const t of [...TRICKS, 'legit', 'other']) {
      assert.ok(g.tricks[t]?.name && g.tricks[t]?.text, `${lang}: trick ${t} is missing`);
    }
    assert.equal(g.rules.length, 3, `${lang}: there are 3 rules`);
    for (const r of ['perfect', 'good', 'ok', 'low']) assert.ok(g.rating[r], `${lang}: rating ${r}`);
  }
  assert.deepEqual(keys(ui.en.tools['link-game']), keys(ui.pt.tools['link-game']));
  assert.deepEqual(keys(ui.en.tools['link-game'].tricks), keys(ui.pt.tools['link-game'].tricks));
});

test('byDifficulty: the obvious tricks first, the invisible ones last', () => {
  const round = (id, ...tricks) => ({ id, options: ['legit', ...tricks].map((trick) => ({ trick })) });
  const rounds = [round('c', 'homograph', 'userinfo'), round('a', 'ip', 'http'), round('b', 'tld', 'typosquat')];
  assert.deepEqual(byDifficulty(rounds).map((r) => r.id), ['a', 'b', 'c']);
  assert.equal(rounds[0].id, 'c', 'the original order is left alone');
  // A trick the order doesn't know would sort as easier than an IP.
  for (const trick of TRICKS.filter((x) => x !== 'ip')) assert.equal(byDifficulty([round('x', trick), round('ip', 'ip')])[0].id, 'ip', trick);
});
