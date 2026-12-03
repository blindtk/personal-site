// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The CSP analyser demo analyses the CSP this site sends (public/_headers).
// The build runs from static/.
export function siteCsp(): string {
  return readFileSync(join(process.cwd(), 'public', '_headers'), 'utf8')
    .split('\n').find((l) => l.trim().startsWith('Content-Security-Policy:'))
    ?.split('Content-Security-Policy:')[1].trim() ?? '';
}
