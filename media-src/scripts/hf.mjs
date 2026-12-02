// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// node scripts/hf.mjs <command> [args…] — runs the HyperFrames CLI (the
// version pinned in package.json) on each film, with env.mjs's environment.
// E.g.: node scripts/hf.mjs check   ·   node scripts/hf.mjs snapshot --at 10
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FILMS, hfEnv } from './env.mjs';

const bin = fileURLToPath(new URL('../node_modules/.bin/hyperframes', import.meta.url));
let failed = false;
for (const film of FILMS) {
  const cwd = fileURLToPath(new URL(`../films/${film}/`, import.meta.url));
  console.log(`\n== ${film}`);
  const r = spawnSync(bin, process.argv.slice(2), { cwd, env: hfEnv(), stdio: 'inherit' });
  if (r.status !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
