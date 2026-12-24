// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// The register of the year, checked before any page uses it: a malformed
// entry (no source, unknown category, bad date) breaks the build.
import raw from '../../../content/incidents/2026.json';
import { newestFirst, registerIssues } from '../scripts/incidents.js';
import { GUIDES } from './guide';
import type { Lang } from '../config';

type Text = Record<Lang, string>;
export interface Source { name: string; url: string }
export interface Incident {
  id: string;
  date: string;
  dateKind: string;
  entity: Text;
  sector: string;
  type: string;
  status: string;
  data: string;
  confirmedBy: string;
  summary: Text;
  advice?: Text;
  sources: Source[];
}
interface Register {
  year: number;
  reviewed: string;
  incidents: Incident[];
  stats: { id: string; value: number; unit?: string; label: Text; note: Text; sources: Source[] }[];
  events: { date: string; title: Text; text: Text; sources: Source[] }[];
  /** `cases`: ids of the incidents the point rests on; `measures`: ids in the guide. */
  lessons: { id: string; title: Text; text: Text; cases: string[]; measures: string[] }[];
}

const doc = raw as Register;

const issues = registerIssues(doc);
const incidentIds = new Set(doc.incidents.map((it) => it.id));
const measureIds = new Set(GUIDES.pt.measures.map((m) => m.id));
for (const lesson of doc.lessons) {
  for (const id of lesson.cases) if (!incidentIds.has(id)) issues.push(`lesson ${lesson.id}: unknown case ${id}`);
  for (const id of lesson.measures) if (!measureIds.has(id)) issues.push(`lesson ${lesson.id}: unknown measure ${id}`);
}
if (issues.length > 0) throw new Error(`content/incidents/2026.json:\n${issues.join('\n')}`);

export const REGISTER: Register = { ...doc, incidents: newestFirst(doc.incidents) as Incident[] };

/** Path of the downloadable copy (src/pages/data/[file].ts). */
export const REGISTER_FILE = `/data/cyberattacks-portugal-${doc.year}.json`;
