// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Lido de src/lib/tools.ts (TypeScript, que o node --test não importa).
import { readFileSync } from 'node:fs';
export const TOOLS_SLUGS = [...readFileSync(new URL('../../src/lib/tools.ts', import.meta.url), 'utf8').matchAll(/slug: '([a-z-]+)'/g)].map((m) => m[1]);
