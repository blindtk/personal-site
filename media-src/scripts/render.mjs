// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Renders the films and writes the final files into static/public/video/:
//   <film>.mp4  — H.264, yuv420p, no audio, faststart (every browser)
//   <film>.webp — poster: the frame that already sums up the diagram
//                 (POSTER_AT)
// No WebM/AV1: for this content (flat shapes on a dark background) AV1 came
// out the same size as H.264 (~200 KB per minute), so one MP4 is enough.
// Needs Node 22+, FFmpeg with libx264 and libwebp, and Chrome.
// Never runs in the site's CI (see README.md).
import { spawnSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FILMS, hfEnv } from './env.mjs';

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const bin = at('node_modules/.bin/hyperframes');
const outDir = at('../static/public/video');
mkdirSync(at('out'), { recursive: true });
mkdirSync(outDir, { recursive: true });

// Second of the frame used as poster: the full diagram, readable when still.
const POSTER_AT = { 'honeypot-pipeline': 46, 'ci-pipeline': 14.5 };

const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} → ${r.status}`);
};
const only = process.argv.slice(2);
for (const film of FILMS.filter((f) => only.length === 0 || only.includes(f))) {
  const master = at(`out/${film}.mp4`);
  run(bin, ['render', '-q', 'delivery', '--crf', '12', '-o', master], { cwd: at(`films/${film}`), env: hfEnv() });
  run('ffmpeg', ['-y', '-v', 'error', '-i', master, '-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', '27',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${outDir}/${film}.mp4`]);
  run('ffmpeg', ['-y', '-v', 'error', '-ss', String(POSTER_AT[film]), '-i', master, '-frames:v', '1',
    '-c:v', 'libwebp', '-quality', '80', `${outDir}/${film}.webp`]);
  for (const ext of ['mp4', 'webp']) {
    console.log(`${film}.${ext}: ${(statSync(`${outDir}/${film}.${ext}`).size / 1024).toFixed(0)} KB`);
  }
}
