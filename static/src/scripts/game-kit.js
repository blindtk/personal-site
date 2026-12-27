// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Pieces shared by the tools' games («O link verdadeiro», «Phishing ou
// legítimo?»): shuffling and best score. No DOM; storage is injected.

/** Fisher-Yates over a copy; `rng` returns [0, 1). */
export function shuffle(items, rng = Math.random) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Correct answers in a row: the one running now, and the longest. */
export function streaks(results) {
  let now = 0;
  let best = 0;
  for (const ok of results) {
    now = ok ? now + 1 : 0;
    best = Math.max(best, now);
  }
  return { now, best };
}

/** Only accepts a decimal integer 0..max; any junk in localStorage becomes null. */
export function parseBest(raw, max = Number.MAX_SAFE_INTEGER) {
  if (typeof raw !== 'string' || !/^\d{1,9}$/.test(raw)) return null;
  const n = Number(raw);
  return n <= max ? n : null;
}

/** localStorage can throw (private mode, blocked) or not exist at all: null. */
export function loadBest(storage, key, max) {
  try {
    return parseBest(storage.getItem(key), max);
  } catch {
    return null;
  }
}

/**
 * Saves `score` if it's a record (or the first). `best` is what was actually
 * stored: if storage fails, the game goes on, but nothing is announced as a
 * record or as the best result.
 */
export function saveBest(storage, key, score, max) {
  const previous = loadBest(storage, key, max);
  if (previous !== null && score <= previous) return { previous, record: false, best: previous };
  try {
    storage.setItem(key, String(score));
  } catch {
    return { previous, record: false, best: previous };
  }
  return { previous, record: true, best: score };
}
