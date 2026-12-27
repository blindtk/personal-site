// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// The protection guide (content/guide/{pt,en}/guide.json): checks at build
// time that both languages are the same guide, and the visitor's progress.
// No DOM; storage is injected, and what it holds is only measure ids.

import { TYPES } from './incidents.js';
import { isHttpsUrl } from './safe-url.js';

export const LEVELS = [1, 2, 3];
/** What a step can be about: { on, text } instead of plain text. */
export const DEVICES = { phone: ['iphone', 'android'], computer: ['windows', 'mac'] };
const ALL_DEVICES = Object.values(DEVICES).flat();

/** A step as { on, text }; `on` is null when it is for everyone. */
export const stepOf = (s) => (typeof s === 'string' ? { on: null, text: s } : { on: s?.on ?? null, text: s?.text });

const isText = (v) => typeof v === 'string' && v.trim() !== '';

/** The part of a guide that must not change between languages. */
const shape = (g) => ({
  version: g.version,
  reviewed: g.reviewed,
  areas: g.areas.map((a) => a.id),
  measures: g.measures.map((m) => [m.id, m.area, m.level, m.minutes, m.tool ?? null, m.incidents ?? [], m.steps.map((s) => stepOf(s).on)]),
  playbooks: g.playbooks.map((p) => [p.id, p.steps.length]),
});

/** Everything wrong with the pair of guides; [] means it can be published. */
export function guideIssues(pt, en, tools) {
  const issues = [];
  const [a, b] = [shape(pt), shape(en)];
  for (const key of Object.keys(a)) {
    if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) issues.push(`${key}: PT and EN differ`);
  }
  for (const [lang, g] of [['pt', pt], ['en', en]]) {
    const ids = [...g.measures, ...g.playbooks].map((x) => x.id);
    for (const id of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) issues.push(`${lang} ${id}: duplicate id`);
    for (const m of g.measures) {
      if (!g.areas.some((x) => x.id === m.area)) issues.push(`${lang} ${m.id}: unknown area ${m.area}`);
      if (!LEVELS.includes(m.level)) issues.push(`${lang} ${m.id}: unknown level ${m.level}`);
      if (m.tool && !tools.includes(m.tool)) issues.push(`${lang} ${m.id}: unknown tool ${m.tool}`);
      const on = m.steps.map((s) => stepOf(s).on);
      for (const d of new Set(on)) if (d !== null && !ALL_DEVICES.includes(d)) issues.push(`${lang} ${m.id}: unknown device ${d}`);
      if (!on.includes(null)) issues.push(`${lang} ${m.id}: no step for every device`);
      for (const type of m.incidents ?? []) if (!TYPES.includes(type)) issues.push(`${lang} ${m.id}: unknown incident type ${type}`);
    }
    for (const x of [...g.measures, ...g.playbooks]) {
      for (const s of x.sources ?? []) if (!isText(s.name) || !isHttpsUrl(s.url)) issues.push(`${lang} ${x.id}: bad source ${s.url}`);
    }
    for (const [list, keys] of [[g.areas, ['title', 'lead']], [g.measures, ['title', 'why', 'check']], [g.playbooks, ['title', 'when']]]) {
      for (const x of list) {
        for (const key of keys) if (!isText(x[key])) issues.push(`${lang} ${x.id}: no ${key}`);
        if (x.steps && !x.steps.every((s) => isText(stepOf(s).text))) issues.push(`${lang} ${x.id}: empty step`);
      }
    }
  }
  return issues;
}

/** Stored value → the ids that still exist in the guide; any junk becomes []. */
export function parseDone(raw, validIds) {
  if (typeof raw !== 'string') return [];
  const stored = new Set(raw.split(','));
  return validIds.filter((id) => stored.has(id));
}

/** localStorage can throw (private mode, blocked) or not exist at all: []. */
export function loadDone(storage, key, validIds) {
  try {
    return parseDone(storage.getItem(key), validIds);
  } catch {
    return [];
  }
}

/** false when it could not be stored, so the page can say so. With nothing done, leaves nothing behind. */
export function saveDone(storage, key, ids) {
  try {
    if (ids.length === 0) storage.removeItem(key);
    else storage.setItem(key, ids.join(','));
    return true;
  } catch {
    return false;
  }
}

/** Stored value → the visitor's devices, { phone, computer }; null = show both. */
export function parseDevices(raw) {
  const stored = typeof raw === 'string' ? raw.split(',') : [];
  return Object.fromEntries(Object.entries(DEVICES).map(([kind, list]) => [kind, list.find((d) => stored.includes(d)) ?? null]));
}

/** A first guess from the browser itself: only the device being used is known. */
export function detectDevices(ua) {
  if (/iPhone/.test(ua)) return { phone: 'iphone', computer: null };
  if (/Android/.test(ua)) return { phone: 'android', computer: null };
  if (/Windows NT/.test(ua)) return { phone: null, computer: 'windows' };
  if (/Macintosh/.test(ua)) return { phone: null, computer: 'mac' };
  return { phone: null, computer: null };
}

/** Whether a step about `on` is for someone with these devices. */
export function showsStep(on, devices) {
  const kind = Object.keys(DEVICES).find((k) => DEVICES[k].includes(on));
  return !kind || devices[kind] === null || devices[kind] === on;
}

/**
 * Progress over the measures up to `level`. `next` is the first one left in
 * the lowest level: a visitor who picks level 3 still starts by the basics.
 */
export function progress(measures, done, level) {
  const inScope = measures.filter((m) => m.level <= level);
  const left = inScope.filter((m) => !done.includes(m.id));
  return {
    total: inScope.length,
    done: inScope.length - left.length,
    minutesLeft: left.reduce((sum, m) => sum + m.minutes, 0),
    next: LEVELS.map((l) => left.find((m) => m.level === l)).find(Boolean)?.id ?? null,
  };
}

// An address as the guide writes it (no scheme), or a Portuguese phone number.
const TARGET = /(?<![\w@./-])(?:[a-z0-9-]+\.)+(?:com|pt|co)(?:\/[a-z0-9/-]*[a-z0-9])?(?![\w@-])|(?<![\d+])(?:\+351 )?[289]\d{2}(?: \d{2,3}){2,3}(?!\d)/g;

/**
 * Splits a step into plain and linked parts, so whoever has just been robbed
 * taps the address or the number instead of copying it.
 */
export function linkify(text) {
  const parts = [];
  let end = 0;
  for (const m of text.matchAll(TARGET)) {
    const digits = m[0].replace(/ /g, '');
    const phone = /^\+?\d+$/.test(digits);
    // Nine digits, or it is not a phone number.
    if (phone && digits.replace('+351', '').length !== 9) continue;
    if (m.index > end) parts.push({ text: text.slice(end, m.index) });
    parts.push({ text: m[0], href: phone ? `tel:${digits}` : `https://${m[0]}` });
    end = m.index + m[0].length;
  }
  if (end < text.length) parts.push({ text: text.slice(end) });
  return parts;
}
