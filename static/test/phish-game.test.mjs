// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  missedKinds,
  LIVES, PER_LEVEL, BASE_TIME_MS, MIN_TIME_MS,
  levelFor, timeLimitMs, createGame, fromText, locate, segments,
} from '../src/scripts/phish-game.js';

const mk = (n, verdict = 'phishing') =>
  Array.from({ length: n }, (_, i) => ({ id: `s${i}`, verdict }));

// Manual clock: the only one the game sees.
function clock(t = 1000) {
  return { now: () => t, set: (v) => (t = v), advance: (d) => (t += d) };
}

test('levelFor: the level changes exactly at the 5th answer', () => {
  assert.equal(levelFor(0), 1);
  assert.equal(levelFor(PER_LEVEL - 1), 1);
  assert.equal(levelFor(PER_LEVEL), 2);
  assert.equal(levelFor(2 * PER_LEVEL - 1), 2);
  assert.equal(levelFor(2 * PER_LEVEL), 3);
});

test('createGame: the 5th answer raises the level and shortens the time; the 4th does not', () => {
  const c = clock();
  const g = createGame({ scenarios: mk(10), now: c.now, rng: () => 0 });
  const results = [];
  for (let i = 0; i < PER_LEVEL; i++) {
    const s = g.next();
    assert.equal(g.limitMs(), BASE_TIME_MS, `question ${i + 1} still at level 1`);
    results.push(g.answer(s.verdict));
  }
  assert.deepEqual(results.map((r) => r.leveledUp), [false, false, false, false, true]);
  g.next();
  assert.equal(g.level(), 2);
  assert.ok(g.limitMs() < BASE_TIME_MS);
});

test('createGame: a paused clock does not run, and expires at the same millisecond of reading', () => {
  const c = clock();
  const g = createGame({ scenarios: mk(3), now: c.now, rng: () => 0 });
  g.next();
  c.advance(5000);
  g.pause();
  c.advance(60_000);
  g.pause(); // hidden twice: the first one counts
  assert.equal(g.tick(), null);
  assert.equal(g.remainingMs(), BASE_TIME_MS - 5000);
  g.resume();
  g.resume();
  c.advance(BASE_TIME_MS - 5001);
  assert.equal(g.tick(), null);
  c.advance(1);
  assert.equal(g.tick()?.timedOut, true);
});

test('createGame: `count` ends the game on that message', () => {
  const g = createGame({ scenarios: mk(10), rng: () => 0, count: 2 });
  assert.equal(g.answer(g.next().verdict).over, null);
  assert.equal(g.answer(g.next().verdict).over, 'deck');
  assert.equal(g.next(), null);
});

test('missedKinds: one count per message, most frequent first', () => {
  const s = (...kinds) => ({ signals: kinds.map((kind) => ({ kind })) });
  assert.deepEqual(missedKinds([s('link', 'link', 'sender'), s('link')]), [{ kind: 'link', count: 2 }, { kind: 'sender', count: 1 }]);
  assert.deepEqual(missedKinds([]), []);
});

test('timeLimitMs: shortens with the level and never goes below the minimum', () => {
  assert.equal(timeLimitMs(1), BASE_TIME_MS);
  assert.ok(timeLimitMs(2) < timeLimitMs(1));
  assert.equal(timeLimitMs(1000), MIN_TIME_MS);
});

test('createGame: lives at 0 ends exactly on that answer', () => {
  const g = createGame({ scenarios: mk(10), rng: () => 0 });
  for (let i = 1; i < LIVES; i++) {
    g.next();
    const r = g.answer('legit'); // errado
    assert.equal(r.over, null, `with ${LIVES - i} life/lives the game goes on`);
    assert.equal(r.lives, LIVES - i);
  }
  g.next();
  const last = g.answer('legit');
  assert.equal(last.lives, 0);
  assert.equal(last.over, 'lives');
  assert.equal(g.next(), null, 'there is no question after the last life');
  assert.equal(g.state.phase, 'over');
});

test('createGame: time running out at the exact ms (limit-1 still counts, limit no longer does)', () => {
  const c = clock(5000);
  const g = createGame({ scenarios: mk(3), now: c.now, rng: () => 0 });
  g.next();
  c.set(5000 + BASE_TIME_MS - 1);
  assert.equal(g.tick(), null);
  assert.equal(g.remainingMs(), 1);
  c.set(5000 + BASE_TIME_MS);
  const r = g.tick();
  assert.equal(r.timedOut, true);
  assert.equal(r.lifeLost, true);
  assert.equal(r.points, 0);
  assert.equal(g.tick(), null, 'a timeout only counts once');
});

test('createGame: answering at the limit ms counts as a timeout, even with the right verdict', () => {
  const c = clock(0);
  const g = createGame({ scenarios: mk(3), now: c.now, rng: () => 0 });
  const s = g.next();
  c.set(BASE_TIME_MS - 1);
  const ok = g.answer(s.verdict);
  assert.equal(ok.correct, true);
  assert.equal(ok.points, 10 + 0, '1 ms left: no seconds bonus');

  const s2 = g.next();
  c.advance(BASE_TIME_MS);
  const late = g.answer(s2.verdict);
  assert.equal(late.correct, false);
  assert.equal(late.timedOut, true);
});

test('createGame: with no time limit it never expires', () => {
  const c = clock(0);
  const g = createGame({ scenarios: mk(2), now: c.now, timed: false });
  g.next();
  c.advance(10 * 60 * 1000);
  assert.equal(g.tick(), null);
});

test('createGame: an exhausted deck ends the game, without repeating cards', () => {
  const g = createGame({ scenarios: mk(3), rng: () => 0.5 });
  const seen = [];
  let r;
  for (let s = g.next(); s; s = g.next()) {
    seen.push(s.id);
    r = g.answer(s.verdict);
    if (r.over) break;
  }
  assert.equal(new Set(seen).size, 3);
  assert.equal(r.over, 'deck');
  assert.equal(g.next(), null);
  assert.equal(g.state.lives, LIVES);
});

test('createGame: losing the last life on the last card is «lives», not «deck»', () => {
  const g = createGame({ scenarios: mk(LIVES), rng: () => 0 });
  let r;
  for (let i = 0; i < LIVES; i++) {
    g.next();
    r = g.answer('legit');
  }
  assert.equal(r.over, 'lives');
});

test('createGame: answering outside a question is ignored', () => {
  const g = createGame({ scenarios: mk(3), rng: () => 0 });
  assert.equal(g.answer('phishing'), null, 'before starting');
  const s = g.next();
  g.answer(s.verdict);
  assert.equal(g.answer(s.verdict), null, 'the same question does not score twice');
});

test('segments/locate: a quote right at the end of the text, and overlap', () => {
  const s = { from: { name: 'A', address: 'a@x.pt' }, subject: '', body: ['vê x.pt/ab'] };
  const loc = locate(s, 'x.pt/ab');
  assert.deepEqual(loc, { field: 'body', para: 0, start: 3, end: 10 });
  assert.deepEqual(segments(s.body[0], [{ ...loc, signal: 0 }]), [
    { text: 'vê ' },
    { text: 'x.pt/ab', signal: 0 },
  ]);
  assert.equal(locate(s, 'inexistente'), null);
  assert.equal(locate(s, ''), null, 'an empty quote marks nothing');
  assert.deepEqual(
    segments('abcdef', [{ start: 0, end: 4, signal: 0 }, { start: 2, end: 6, signal: 1 }]),
    [{ text: 'abcd', signal: 0 }, { text: 'ef' }],
  );
  assert.equal(fromText(s), 'A <a@x.pt>');
});

// ---- Content: what an editing mistake would break only in production ----

const load = (lang) =>
  JSON.parse(readFileSync(new URL(`../../content/phish/${lang}/scenarios.json`, import.meta.url), 'utf8'));
const KINDS = new Set(['sender', 'link', 'urgency', 'data', 'attachment']);

for (const lang of ['pt', 'en']) {
  test(`scenarios ${lang}: ≥30, ~half legitimate, unique ids`, () => {
    const all = load(lang);
    assert.ok(all.length >= 30);
    const legit = all.filter((s) => s.verdict === 'legit').length;
    assert.ok(legit >= all.length * 0.4 && legit <= all.length * 0.6, `legitimate: ${legit}/${all.length}`);
    assert.equal(new Set(all.map((s) => s.id)).size, all.length);
  });

  test(`scenarios ${lang}: each signal marks a real quote, without overlaps`, () => {
    for (const s of load(lang)) {
      assert.ok(['email', 'sms', 'whatsapp'].includes(s.channel), s.id);
      assert.ok(['phishing', 'legit'].includes(s.verdict), s.id);
      if (s.channel === 'email') assert.ok(s.subject, `${s.id}: email without a subject`);
      const bad = s.signals.filter((x) => x.tone === 'bad').length;
      if (s.verdict === 'phishing') assert.ok(bad >= 2, `${s.id}: phishing with too few bad signals`);
      else assert.equal(bad, 0, `${s.id}: legitimate with a «bad» signal`);
      assert.ok(s.signals.length >= 2, s.id);
      const spans = [];
      for (const sig of s.signals) {
        assert.ok(KINDS.has(sig.kind), `${s.id}: kind ${sig.kind}`);
        assert.ok(sig.why, `${s.id}: signal without an explanation`);
        const loc = locate(s, sig.quote);
        assert.ok(loc, `${s.id}: quote not found: ${sig.quote}`);
        for (const o of spans.filter((x) => x.field === loc.field && x.para === loc.para)) {
          assert.ok(loc.end <= o.start || loc.start >= o.end, `${s.id}: sinais sobrepostos`);
        }
        spans.push(loc);
      }
    }
  });
}

test('scenarios: PT and EN have the same ids, verdicts, channels and signals, in the same order', () => {
  const pt = load('pt');
  const en = load('en');
  assert.deepEqual(en.map((s) => s.id), pt.map((s) => s.id));
  pt.forEach((p, i) => {
    const e = en[i];
    assert.equal(e.channel, p.channel, p.id);
    assert.equal(e.verdict, p.verdict, p.id);
    assert.equal(e.body.length, p.body.length, `${p.id}: number of paragraphs`);
    assert.equal(!!e.attachment, !!p.attachment, p.id);
    assert.equal(!!e.context, !!p.context, `${p.id}: context`);
    assert.deepEqual(
      e.signals.map((x) => [x.kind, x.tone]),
      p.signals.map((x) => [x.kind, x.tone]),
      p.id,
    );
  });
});

test('scenarios: having a context does not give the answer away', () => {
  const withContext = load('pt').filter((s) => s.context);
  const legit = withContext.filter((s) => s.verdict === 'legit').length;
  assert.ok(legit >= withContext.length * 0.3 && legit <= withContext.length * 0.7, `${legit}/${withContext.length}`);
});
