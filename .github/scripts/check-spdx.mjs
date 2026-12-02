// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Every tracked source file must start with the project's copyright and
// license statement (SPDX tags), so a file copied out of the repository
// still says whose it is and under which license:
//
//   SPDX-FileCopyrightText: Copyright the personal-site contributors
//   SPDX-License-Identifier: MIT
//
// Checked in the first 600 characters (room for a shebang, `// @ts-check`
// or an .astro frontmatter fence before it). Fails closed: no source files
// found is an error, not a pass.
//
//   node .github/scripts/check-spdx.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const SOURCE = /\.(js|mjs|cjs|ts|astro|css|sh)$/;
const COPYRIGHT = 'SPDX-FileCopyrightText: Copyright the personal-site contributors';
const LICENSE = 'SPDX-License-Identifier: MIT';

// Kept byte-for-byte identical across the maintainer's repositories (see
// its own header), so it cannot carry a repository-specific notice. Covered
// by the repository's LICENSE file.
const EXEMPT = new Set(['.github/scripts/check-workflow-names.sh']);

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter((f) => SOURCE.test(f) && !f.startsWith('content/') && !EXEMPT.has(f));

if (files.length === 0) {
  console.error('::error::check-spdx: no source files found — run from the repository root.');
  process.exit(1);
}

const missing = files.filter((f) => {
  const head = readFileSync(f, 'utf8').slice(0, 600);
  return !head.includes(COPYRIGHT) || !head.includes(LICENSE);
});

if (missing.length > 0) {
  for (const f of missing) {
    console.error(`::error file=${f}::check-spdx: missing "${COPYRIGHT}" / "${LICENSE}" header.`);
  }
  console.error('Add the two SPDX lines as a comment at the top of the file (see any existing file).');
  process.exit(1);
}
console.log(`check-spdx: ${files.length} source file(s) carry the copyright and license header.`);
