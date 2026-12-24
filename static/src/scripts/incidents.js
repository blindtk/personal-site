// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// The register of cyberattacks in Portugal (content/incidents/<year>.json):
// validation at build time, counts and filters. No DOM, so it runs in Node.
//
// The register names real organisations, so a malformed entry must break the
// build instead of reaching the page (editorial rules: docs/incidents.md).

import { isHttpsUrl } from './safe-url.js';

export const TYPES = ['ransomware', 'data-breach', 'intrusion', 'defacement', 'ddos', 'supply-chain', 'account-compromise', 'unspecified'];
export const SECTORS = [
  'public-admin', 'local-gov', 'health', 'education', 'finance', 'energy-water',
  'transport', 'tech-telecom', 'retail', 'industry', 'other',
];
export const STATUSES = ['ongoing', 'investigating', 'resolved', 'unknown'];
export const DATA = ['exposed', 'not-found', 'unknown'];
export const CONFIRMED_BY = ['entity', 'authority', 'press'];
const DATE_KINDS = ['incident', 'disclosed'];

const SUMMARY_MAX = 320;
const ADVICE_MAX = 200;
const SOURCES_MAX = 4;

/** true only for a real calendar day written YYYY-MM-DD (2026-02-30 is not one). */
export function isIsoDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

const isText = (v, max = Infinity) => typeof v === 'string' && v.trim() !== '' && v.length <= max;
const isBilingual = (v, max) => isText(v?.pt, max) && isText(v?.en, max);

function sourceIssues(sources, where) {
  if (!Array.isArray(sources) || sources.length === 0) return [`${where}: no sources`];
  if (sources.length > SOURCES_MAX) return [`${where}: more than ${SOURCES_MAX} sources`];
  return sources
    .filter((s) => !isText(s?.name) || !isHttpsUrl(s?.url))
    .map((s) => `${where}: bad source ${JSON.stringify(s)}`);
}

/** Everything wrong with a register, as readable lines; [] means it can be published. */
export function registerIssues(doc) {
  const issues = [];
  if (!Number.isInteger(doc?.year)) issues.push('year: not an integer');
  if (!isIsoDay(doc?.reviewed)) issues.push('reviewed: not a date');
  else if (doc.reviewed < `${doc.year}-01-01`) issues.push('reviewed: before the year of the register');
  if (!Array.isArray(doc?.incidents) || doc.incidents.length === 0) return [...issues, 'incidents: empty'];

  const seen = new Set();
  for (const it of doc.incidents) {
    const id = it?.id;
    const where = `incident ${JSON.stringify(id)}`;
    if (typeof id !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) issues.push(`${where}: bad id`);
    if (seen.has(id)) issues.push(`${where}: duplicate id`);
    seen.add(id);
    if (!isIsoDay(it.date) || !it.date.startsWith(`${doc.year}-`)) issues.push(`${where}: date outside ${doc.year}`);
    else if (it.date > doc.reviewed) issues.push(`${where}: date after the review date`);
    for (const [key, allowed] of [
      ['type', TYPES], ['sector', SECTORS], ['status', STATUSES], ['data', DATA],
      ['confirmedBy', CONFIRMED_BY], ['dateKind', DATE_KINDS],
    ]) {
      if (!allowed.includes(it[key])) issues.push(`${where}: ${key} ${JSON.stringify(it[key])}`);
    }
    if (!isBilingual(it.entity)) issues.push(`${where}: entity needs pt and en`);
    if (!isBilingual(it.summary, SUMMARY_MAX)) issues.push(`${where}: summary needs pt and en, up to ${SUMMARY_MAX} characters`);
    if (it.advice !== undefined && !isBilingual(it.advice, ADVICE_MAX)) issues.push(`${where}: advice needs pt and en, up to ${ADVICE_MAX} characters`);
    issues.push(...sourceIssues(it.sources, where));
    // The page then says "reported by two independent outlets".
    if (it.confirmedBy === 'press' && it.sources?.length === 1) issues.push(`${where}: press alone needs two sources`);
  }
  (doc.stats ?? []).forEach((x, i) => {
    if (!Number.isFinite(x.value)) issues.push(`stats[${i}]: value is not a number`);
    if (!isBilingual(x.label) || !isBilingual(x.note)) issues.push(`stats[${i}]: label and note need pt and en`);
    issues.push(...sourceIssues(x.sources, `stats[${i}]`));
  });
  (doc.events ?? []).forEach((x, i) => {
    if (!isIsoDay(x.date)) issues.push(`events[${i}]: not a date`);
    if (!isBilingual(x.title) || !isBilingual(x.text)) issues.push(`events[${i}]: title and text need pt and en`);
    issues.push(...sourceIssues(x.sources, `events[${i}]`));
  });
  (doc.lessons ?? []).forEach((x, i) => {
    if (!isBilingual(x.title) || !isBilingual(x.text)) issues.push(`lessons[${i}]: title and text need pt and en`);
  });
  return issues;
}

/** Newest first; same day in id order, so the build is reproducible. */
export function newestFirst(incidents) {
  return [...incidents].sort((a, b) => (a.date === b.date ? (a.id < b.id ? -1 : 1) : a.date < b.date ? 1 : -1));
}

/** [{ id, count }] of the values of `key`, largest first; values with no case are left out. */
export function countBy(incidents, key) {
  const counts = new Map();
  for (const it of incidents) counts.set(it[key], (counts.get(it[key]) ?? 0) + 1);
  return [...counts].map(([id, count]) => ({ id, count }))
    .sort((a, b) => b.count - a.count || (a.id < b.id ? -1 : 1));
}

/**
 * One { month: 'YYYY-MM', count } per month of `year`, zeros included: up to
 * the review's month, or all twelve when the review is from a later year.
 */
export function perMonth(incidents, year, reviewed) {
  const months = reviewed >= `${year + 1}-01-01` ? 12 : Number(reviewed.slice(5, 7));
  return Array.from({ length: months }, (_, i) => {
    const month = `${year}-${String(i + 1).padStart(2, '0')}`;
    return { month, count: incidents.filter((it) => it.date.startsWith(month)).length };
  });
}

/** Lower case, no accents: «Évora» is found by typing "evora". */
export function foldText(text) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/**
 * Filter from the page's query string. The values come from a link anyone can
 * write, so only known ones survive.
 */
export function parseFilter(search) {
  const p = new URLSearchParams(search);
  const known = (key, allowed) => (allowed.includes(p.get(key)) ? p.get(key) : '');
  const month = p.get('month') ?? '';
  return {
    q: (p.get('q') ?? '').slice(0, 80),
    type: known('type', TYPES),
    sector: known('sector', SECTORS),
    status: known('status', STATUSES),
    data: known('data', DATA),
    month: /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : '',
  };
}

/** The inverse of parseFilter: '' when nothing is filtered. */
export function filterQuery(f) {
  const p = new URLSearchParams();
  for (const key of ['q', 'type', 'sector', 'status', 'data', 'month']) if (f[key]) p.set(key, f[key]);
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** `item`: { date, type, sector, status, data, text } with `text` already through foldText. */
export function matches(item, f) {
  return (!f.type || item.type === f.type)
    && (!f.sector || item.sector === f.sector)
    && (!f.month || item.date.startsWith(f.month))
    && (!f.status || item.status === f.status)
    && (!f.data || item.data === f.data)
    && foldText(f.q).split(/\s+/).every((word) => item.text.includes(word));
}

/**
 * How many cases each value of `key` would show with the other filters on:
 * what a chart's bars count while a filter is active.
 */
export function facet(items, f, key, values) {
  return values.map((value) => items.filter((it) => matches(it, { ...f, [key]: value })).length);
}
