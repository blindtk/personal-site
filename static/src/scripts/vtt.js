// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// WebVTT captions for the videos (content/video/{pt,en}/*.vtt) — pure logic.
// The same file serves three things: the video's <track>, the text
// transcript on the page and the tests that make sure PT and EN are in
// sync.

const TIME = /^(?:(\d{2,}):)?(\d{2}):(\d{2})\.(\d{3})$/;

/** "00:01:02.500" or "01:02.500" → seconds; invalid format → null. */
export function vttTime(s) {
  const m = TIME.exec(typeof s === 'string' ? s.trim() : '');
  if (!m) return null;
  const [, h = '0', mi, se, ms] = m;
  if (Number(mi) > 59 || Number(se) > 59) return null;
  return Number(h) * 3600 + Number(mi) * 60 + Number(se) + Number(ms) / 1000;
}

/**
 * WebVTT text → [{ start, end, text }]. Only what these files need: WEBVTT
 * header, blocks separated by a blank line, an optional identifier, the
 * timing line (position settings after the timings are ignored) and the
 * text (lines joined by a space). Throws an error instead of returning
 * truncated cues: a malformed file should break the build, not show up
 * half-empty on the site.
 */
export function parseVtt(text) {
  if (typeof text !== 'string') throw new Error('vtt: not a string');
  const blocks = text.replace(/\r\n?/g, '\n').trim().split(/\n{2,}/);
  if (!/^WEBVTT(?:[ \t].*)?$/.test(blocks[0].split('\n')[0])) throw new Error('vtt: missing WEBVTT header');
  const cues = [];
  for (const block of blocks.slice(1)) {
    const lines = block.split('\n');
    if (/^NOTE(?:\s|$)/.test(lines[0])) continue;
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0 || i > 1) throw new Error(`vtt: cue without timing: ${lines[0]}`);
    const [a, rest] = lines[i].split('-->');
    const start = vttTime(a);
    const end = vttTime(rest.trim().split(/\s+/)[0]);
    if (start === null || end === null || end <= start) throw new Error(`vtt: bad timing: ${lines[i]}`);
    if (cues.length && start < cues[cues.length - 1].end) throw new Error(`vtt: overlapping cue at ${lines[i]}`);
    const body = lines.slice(i + 1).join(' ').trim();
    if (!body) throw new Error(`vtt: empty cue at ${lines[i]}`);
    cues.push({ start, end, text: body });
  }
  if (cues.length === 0) throw new Error('vtt: no cues');
  return cues;
}

/** Seconds → "0:07" / "1:02" for the transcript. */
export function clock(seconds) {
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
