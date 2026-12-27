// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// The protection guide in both languages, checked before any page uses it:
// PT and EN that drifted apart break the build.
import pt from '../../../content/guide/pt/guide.json';
import en from '../../../content/guide/en/guide.json';
import { guideIssues } from '../scripts/guide.js';
import { TOOLS } from './tools';
import type { Lang } from '../config';

export type Step = string | { on: 'iphone' | 'android' | 'windows' | 'mac'; text: string };
interface Source { name: string; url: string }
export interface Measure {
  id: string;
  area: string;
  level: number;
  minutes: number;
  title: string;
  why: string;
  steps: Step[];
  check: string;
  tool?: (typeof TOOLS)[number]['slug'];
  incidents?: string[];
  sources: Source[];
}
interface Guide {
  version: string;
  reviewed: string;
  areas: { id: string; title: string; lead: string }[];
  measures: Measure[];
  playbooks: { id: string; title: string; when: string; steps: string[]; sources: Source[] }[];
}

export const GUIDES = { pt, en } as unknown as Record<Lang, Guide>;

const issues = guideIssues(GUIDES.pt, GUIDES.en, TOOLS.map((x) => x.slug));
if (issues.length > 0) throw new Error(`content/guide:\n${issues.join('\n')}`);
