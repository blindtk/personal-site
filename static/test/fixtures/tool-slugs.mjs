// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Read from src/lib/tools.ts (TypeScript, which node --test does not import).
import { readFileSync } from 'node:fs';
export const TOOLS_SLUGS = [...readFileSync(new URL('../../src/lib/tools.ts', import.meta.url), 'utf8').matchAll(/slug: '([a-z-]+)'/g)].map((m) => m[1]);
