// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

/**
 * «Phishing ou legítimo?» — game logic, no DOM, injectable clock and RNG.
 */

import { shuffle } from './game-kit.js';

export const LIVES = 3;
export const PER_LEVEL = 5;
/** Messages in one game: enough for three levels, short enough to play again. */
export const GAME_LENGTH = 15;
export const BASE_TIME_MS = 20000;
export const TIME_STEP_MS = 2500;
export const MIN_TIME_MS = 7500;

/** Level of the question that follows `answered` answers: goes up at the 5th, 10th, … */
export function levelFor(answered) {
  return Math.floor(answered / PER_LEVEL) + 1;
}

export function timeLimitMs(level) {
  return Math.max(MIN_TIME_MS, BASE_TIME_MS - (level - 1) * TIME_STEP_MS);
}

/**
 * State of one game. The deck is shuffled once and walked through without
 * repeats, up to `count` messages. `timed: false` turns off the limit (accessibility).
 */
export function createGame({ scenarios, rng = Math.random, now = Date.now, timed = true, count = Infinity }) {
  const deck = shuffle(scenarios, rng).slice(0, count);
  let index = -1;
  let lives = LIVES;
  let score = 0;
  let correct = 0;
  let answered = 0;
  let startedAt = 0;
  let pausedAt = null;
  let phase = 'idle'; // idle | question | feedback | over
  let over = null; // null | 'lives' | 'deck'

  const level = () => levelFor(answered);
  const limit = () => timeLimitMs(level());
  const elapsed = () => (pausedAt ?? now()) - startedAt;
  const expired = () => timed && phase === 'question' && elapsed() >= limit();

  function next() {
    if (over || index + 1 >= deck.length) {
      phase = 'over';
      return null;
    }
    index++;
    phase = 'question';
    pausedAt = null;
    startedAt = now();
    return deck[index];
  }

  /** `verdict`: 'phishing' | 'legit' | null (null = time ran out). */
  function answer(verdict) {
    if (phase !== 'question') return null;
    const scenario = deck[index];
    const timedOut = verdict === null || expired();
    const wasLevel = level();
    const remaining = timed ? Math.max(0, limit() - elapsed()) : 0;
    const ok = !timedOut && verdict === scenario.verdict;
    const points = ok ? 10 * wasLevel + Math.floor(remaining / 1000) : 0;
    answered++;
    score += points;
    if (ok) correct++;
    else lives--;
    if (lives === 0) over = 'lives';
    else if (index + 1 >= deck.length) over = 'deck';
    phase = 'feedback';
    return {
      scenario,
      correct: ok,
      timedOut,
      points,
      lifeLost: !ok,
      lives,
      score,
      leveledUp: levelFor(answered) > wasLevel,
      level: levelFor(answered),
      over,
    };
  }

  /** Call from a timer: returns the result if time just ran out. */
  function tick() {
    return expired() ? answer(null) : null;
  }

  /** The clock stops while the message can't be seen (the tab is hidden). */
  function pause() {
    if (phase === 'question') pausedAt ??= now();
  }

  function resume() {
    if (pausedAt === null) return;
    startedAt += now() - pausedAt;
    pausedAt = null;
  }

  return {
    pause,
    resume,
    next,
    answer,
    tick,
    level,
    remainingMs: () => (phase === 'question' && timed ? Math.max(0, limit() - elapsed()) : 0),
    limitMs: limit,
    get state() {
      return { lives, score, correct, answered, phase, over, total: deck.length, number: index + 1 };
    },
  };
}

/** Kinds of sign in the messages that got the better of the player, most frequent first. */
export function missedKinds(scenarios) {
  const n = new Map();
  for (const s of scenarios) for (const kind of new Set(s.signals.map((g) => g.kind))) n.set(kind, (n.get(kind) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).map(([kind, count]) => ({ kind, count }));
}

/** Sender text as shown on the card. */
export function fromText(s) {
  return s.from.address ? `${s.from.name} <${s.from.address}>` : s.from.name;
}

/**
 * Looks for a signal's quote in the sender, subject, body paragraphs or
 * attachment (in that order). Returns null if it isn't anywhere.
 */
export function locate(scenario, quote) {
  const fields = [
    ['from', fromText(scenario)],
    ['subject', scenario.subject || ''],
    ...scenario.body.map((p, para) => ['body', p, para]),
    ['attachment', scenario.attachment || ''],
  ];
  for (const [field, text, para] of fields) {
    const start = quote ? text.indexOf(quote) : -1;
    if (start !== -1) return { field, para, start, end: start + quote.length };
  }
  return null;
}

/** Splits `text` into segments; those belonging to a signal carry its index. */
export function segments(text, marks) {
  const sorted = [...marks].sort((a, b) => a.start - b.start);
  const out = [];
  let pos = 0;
  for (const m of sorted) {
    if (m.start < pos) continue; // overlapping: the first one wins
    if (m.start > pos) out.push({ text: text.slice(pos, m.start) });
    out.push({ text: text.slice(m.start, m.end), signal: m.signal });
    pos = m.end;
  }
  if (pos < text.length) out.push({ text: text.slice(pos) });
  return out;
}
