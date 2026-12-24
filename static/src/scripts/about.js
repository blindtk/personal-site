// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// About page — pure logic, no DOM. Validates content/about.json, derives
// the hero counters from the data (never hand-typed numbers), splits a
// detail text around its link, draws the ASCII monogram and maps the scroll
// position to the career line's progress. The DOM wiring lives in
// src/components/about/.

export const LINES = ['school', 'rail', 'offense', 'defense'];
export const LAYERS = ['perimeter', 'identity', 'endpoint', 'detection'];
export const DEPTHS = ['applied', 'reference', 'context'];
const LINK = '{link}';

const bilingual = (v) => v !== null && typeof v === 'object' && typeof v.pt === 'string' && typeof v.en === 'string' && v.pt !== '' && v.en !== '';
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const count = (s, sub) => s.split(sub).length - 1;

/**
 * Shape problems in content/about.json (empty list = valid). Runs at build
 * time so that a typo fails the build instead of drawing a broken line,
 * a wrong counter or a dead link.
 */
export function aboutIssues(data) {
  if (!data || typeof data !== 'object') return ['about data is not an object'];
  const issues = [];
  const stations = Array.isArray(data.stations) ? data.stations : [];
  if (stations.length === 0) issues.push('no stations');
  const ids = new Set();
  let lastLine = -1;
  let lastStart = '';
  for (const [i, s] of stations.entries()) {
    const at = `station ${i} (${s?.id ?? '?'})`;
    if (typeof s?.id !== 'string' || !/^[a-z][a-z0-9-]{0,23}$/.test(s.id)) issues.push(`${at}: bad id`);
    else if (ids.has(s.id)) issues.push(`${at}: duplicate id`);
    else ids.add(s.id);
    const line = LINES.indexOf(s?.line);
    if (line === -1) issues.push(`${at}: unknown line ${String(s?.line)}`);
    // The line only moves forward (school → rail → offense → defense): the
    // colour legend and the "change of line" labels assume it.
    else if (line < lastLine) issues.push(`${at}: line goes backwards`);
    else lastLine = line;
    if (typeof s?.start !== 'string' || !MONTH.test(s.start)) issues.push(`${at}: start must be YYYY-MM`);
    else if (s.start < lastStart) issues.push(`${at}: stations out of order`);
    else lastStart = s.start;
    if (typeof s?.country !== 'string' || !/^[A-Z]{2}$/.test(s.country)) issues.push(`${at}: country must be ISO alpha-2`);
    for (const k of ['period', 'place', 'summary']) if (!bilingual(s?.[k])) issues.push(`${at}: ${k} needs pt and en`);
    if (s?.role !== undefined && !bilingual(s.role)) issues.push(`${at}: role needs pt and en`);
    if (typeof s?.org !== 'string' || s.org === '') issues.push(`${at}: missing org`);
    for (const [j, d] of (Array.isArray(s?.details) ? s.details : []).entries()) {
      if (!bilingual(d?.label) || !bilingual(d?.text)) { issues.push(`${at} detail ${j}: label and text need pt and en`); continue; }
      const marks = [count(d.text.pt, LINK), count(d.text.en, LINK)];
      if (d.link === undefined) {
        if (marks[0] + marks[1] > 0) issues.push(`${at} detail ${j}: {link} without a link`);
        continue;
      }
      if (marks[0] !== 1 || marks[1] !== 1) issues.push(`${at} detail ${j}: link needs exactly one {link} per language`);
      if (typeof d.link.href !== 'string' || !d.link.href.startsWith('https://')) issues.push(`${at} detail ${j}: link must be https`);
      if (!bilingual(d.link.text)) issues.push(`${at} detail ${j}: link text needs pt and en`);
    }
  }
  const layers = [];
  for (const [i, k] of (Array.isArray(data.skills) ? data.skills : []).entries()) {
    if (!bilingual(k?.area) || !bilingual(k?.detail)) issues.push(`skill ${i}: area and detail need pt and en`);
    if (k?.ring !== undefined && !bilingual(k.ring)) issues.push(`skill ${i}: ring needs pt and en`);
    if (k?.layer === undefined) continue;
    if (!LAYERS.includes(k.layer)) issues.push(`skill ${i}: unknown layer ${String(k.layer)}`);
    else layers.push(k.layer);
  }
  // One ring per layer, outermost first: the rings are drawn in this order.
  if (layers.join() !== LAYERS.join()) issues.push(`skills: layers must be ${LAYERS.join(', ')}, once each, in that order`);
  for (const k of ['where', 'path', 'focus']) if (!bilingual(data.whoami?.[k])) issues.push(`whoami: ${k} needs pt and en`);
  for (const k of ['intro', 'note']) if (!bilingual(data.frameworksText?.[k])) issues.push(`frameworksText: ${k} needs pt and en`);
  for (const [i, f] of (Array.isArray(data.frameworks) ? data.frameworks : []).entries()) {
    if (typeof f?.name !== 'string' || f.name === '') issues.push(`framework ${i}: missing name`);
    if (!DEPTHS.includes(f?.depth)) issues.push(`framework ${i}: unknown depth ${String(f?.depth)}`);
    if (!bilingual(f?.where)) issues.push(`framework ${i}: where needs pt and en`);
  }
  return issues;
}

/**
 * Whole years from the first working station (not school) to `now`. A
 * year only counts once its month is complete: from 2017-01, December 2025
 * is still 8 and January 2026 is 9.
 */
export function yearsWorking(stations, now) {
  const first = stations.find((s) => s.line !== 'school');
  const m = first && MONTH.exec(first.start);
  if (!m) return 0;
  const months = (now.getUTCFullYear() - Number(m[1])) * 12 + now.getUTCMonth() + 1 - Number(m[2]);
  return Math.max(0, Math.floor(months / 12));
}

/** Anchor of an award's card, from its image: "/awards/flag-the-hack.jpg" → "ctf-flag-the-hack". */
export const awardId = (award) => `ctf-${award.image.replace(/^.*\/|\.\w+$/g, '')}`;

/** Distinct countries of the working stations (school excluded). */
export function countriesWorked(stations) {
  return new Set(stations.filter((s) => s.line !== 'school').map((s) => s.country)).size;
}

/**
 * Splits a detail text around `{link}`: [before, after], or null if the
 * text has no marker (render it whole). Only the first marker counts;
 * aboutIssues already rejects texts with more than one.
 */
export function splitLink(text) {
  const i = text.indexOf(LINK);
  return i === -1 ? null : [text.slice(0, i), text.slice(i + LINK.length)];
}

/**
 * Career line progress, 0..1, from the list's box and the viewport: the
 * train sits on a reading line at `anchor` of the viewport height and the
 * line has been travelled as far as that line has gone into the list.
 */
export function lineProgress(top, height, viewport, anchor = 0.6) {
  if (!(height > 0)) return 0;
  return Math.min(1, Math.max(0, (viewport * anchor - top) / height));
}

/** How many stations (dot offsets from the list top, ascending) the train has reached. */
export function stationsReached(progress, height, offsets) {
  const tip = progress * height;
  let n = 0;
  while (n < offsets.length && offsets[n] <= tip) n++;
  return n;
}

// 5×7 bitmap glyphs for the monogram (rows top to bottom, 1 = ink).
const GLYPHS = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10011', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '10101', '01010'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
};

/** Initials of a name, at most two: "Daniel Malaco" → "DM". */
export function initials(name) {
  const words = String(name).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().match(/[A-Z]+/g) ?? [];
  if (words.length === 0) return '';
  return words.length === 1 ? words[0][0] : words[0][0] + words[words.length - 1][0];
}

/**
 * The monogram as ASCII art: each ink cell becomes two binary digits, each
 * blank cell two spaces, one blank column between letters. Letters outside
 * A–Z are skipped. Returns the rows (all the same length).
 */
export function monogram(text) {
  const glyphs = [...String(text).toUpperCase()].map((c) => GLYPHS[c]).filter(Boolean);
  if (glyphs.length === 0) return [];
  return GLYPHS.A.map((_, r) => glyphs
    .map((g, gi) => [...g[r]].map((bit, c) => (bit === '1' ? ((r + c + gi) % 2 ? '10' : '01') : '  ')).join(''))
    .join('  '));
}
