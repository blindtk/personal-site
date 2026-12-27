// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Renders the porto-bridge film and the home hero's posters from the site's
// own scene (static/src/components/hero/), frame by frame in Chrome:
//
//   node scripts/render-bridge.mjs                 the film → static/public/video/
//   node scripts/render-bridge.mjs --posters       the posters → static/public/img/
//   node scripts/render-bridge.mjs --stills 3,9    PNGs in out/, to look at
//   node scripts/render-bridge.mjs --draft         quarter size, only out/bridge-1.mkv
//   … --part 1/3                                   one part of the film (then --join 3)
//
// Not HyperFrames: this film is WebGL and needs a clock that waits for each
// frame. Needs `npm ci` here and in static/ (its Vite bundles the scene),
// FFmpeg and Chrome (HF_BROWSER). Works without a GPU, in about half an hour.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const arg = (name) => { const i = process.argv.indexOf(name); return i < 0 ? null : (process.argv[i + 1] ?? ''); };
const FPS = 30;
const [W, H] = process.argv.includes('--draft') ? [960, 540] : [1920, 1080];
const video = at('../static/public/video/porto-bridge');
const ffmpeg = (args, input) => {
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', ...args], { input, stdio: [input ? 'pipe' : 'ignore', 'inherit', 'inherit'] });
  if (r.status !== 0) throw new Error(`ffmpeg ${args.join(' ')}`);
};
mkdirSync(at('out'), { recursive: true });

/** From the lossless parts to the files the site serves. */
function finish(parts, length) {
  writeFileSync(at('out/bridge.txt'), Array.from({ length: parts }, (_, i) => `file 'bridge-${i + 1}.mkv'`).join('\n'));
  // The grain that hides banding on a canvas only costs bits in a file.
  const fade = `fade=t=in:d=0.8,fade=t=out:st=${length - 1.1}:d=1.1`;
  const input = ['-f', 'concat', '-safe', '0', '-i', at('out/bridge.txt'), '-an', '-vf', `${fade},hqdn3d=1.2:1.2:3:3,scale=1600:-2:flags=lanczos`];
  // AV1 for the browsers that play it (a third smaller and closer to the
  // original, above all in the dark parts), H.264 for the rest.
  ffmpeg([...input, '-c:v', 'libsvtav1', '-preset', '4', '-crf', '48', '-pix_fmt', 'yuv420p10le', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-movflags', '+faststart', `${video}.av1.mp4`]);
  ffmpeg([...input, '-c:v', 'libx264', '-preset', 'veryslow', '-crf', '29', '-aq-mode', '3', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-movflags', '+faststart', `${video}.mp4`]);
  ffmpeg(['-f', 'concat', '-safe', '0', '-i', at('out/bridge.txt'), '-ss', '25', '-frames:v', '1', '-vf', 'scale=1280:-2', '-c:v', 'libwebp', '-quality', '78', `${video}.webp`]);
  for (const ext of ['av1.mp4', 'mp4', 'webp']) console.log(`porto-bridge.${ext}: ${(statSync(`${video}.${ext}`).size / 1024).toFixed(0)} KB`);
}

const LENGTH = Number(/LENGTH = (\d+)/.exec(readFileSync(at('films/porto-bridge/film.ts'), 'utf8'))[1]);
if (arg('--join')) {
  finish(Number(arg('--join')), LENGTH);
  process.exit(0);
}

const need = createRequire(at('../static/package.json'));
const { build } = await import(pathToFileURL(createRequire(need.resolve('astro/package.json')).resolve('vite')));
const dist = at(`out/bridge-web-${process.pid}`);
await build({
  root: at('films/porto-bridge'), configFile: false, logLevel: 'warn',
  resolve: { alias: { three: need.resolve('three').replace(/three\.cjs$/, 'three.module.js') } },
  build: { outDir: dist, emptyOutDir: true, chunkSizeWarningLimit: 2000 },
});
const server = createServer((q, s) => {
  const f = q.url === '/' ? '/index.html' : q.url;
  try {
    const body = readFileSync(dist + f);
    s.writeHead(200, { 'content-type': { '.html': 'text/html', '.js': 'text/javascript' }[extname(f)] ?? 'application/octet-stream' });
    s.end(body);
  } catch { s.writeHead(404); s.end(); }
});
await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
const browser = await puppeteer.launch({
  executablePath: process.env.HF_BROWSER ?? '/usr/bin/google-chrome', headless: true, protocolTimeout: 600_000,
  args: ['--no-sandbox', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', ...(process.env.HF_SOFTWARE_GL ? ['--use-gl=angle', '--use-angle=swiftshader'] : [])],
});
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => { console.error(e); process.exitCode = 1; });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction('window.film');
  const png = (url) => Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  const start = (w, h) => page.evaluate((a, b) => window.film.start(a, b), w, h);

  if (process.argv.includes('--posters')) {
    mkdirSync(at('../static/public/img'), { recursive: true });
    for (const [name, w, h] of [['wide', 1920, 1080], ['tall', 900, 900]]) {
      await page.reload();
      await page.waitForFunction('window.film');
      await start(w, h);
      const out = at(`../static/public/img/bridge-${name}.webp`);
      ffmpeg(['-f', 'image2pipe', '-i', '-', '-c:v', 'libwebp', '-quality', '80', '-compression_level', '6', out], png(await page.evaluate((n) => window.film.poster(n), name)));
      console.log(`bridge-${name}.webp: ${(statSync(out).size / 1024).toFixed(0)} KB`);
    }
  } else if (arg('--stills')) {
    await start(W, H);
    for (const s of arg('--stills').split(',')) writeFileSync(at(`out/still-${s}.png`), png(await page.evaluate((t, d) => window.film.frameAt(t, d), Number(s), 1 / FPS)));
  } else {
    await start(W, H);
    const [n, of] = (arg('--part') ?? '1/1').split('/').map(Number);
    const total = LENGTH * FPS;
    const from = Math.round((total * (n - 1)) / of);
    const to = Math.round((total * n) / of);
    const enc = spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'image2pipe', '-c:v', 'png', '-framerate', String(FPS), '-i', '-', '-c:v', 'libx264', '-preset', 'veryfast', '-qp', '8', '-pix_fmt', 'yuv444p', at(`out/bridge-${n}.mkv`)], { stdio: ['pipe', 'inherit', 'inherit'] });
    for (let i = from; i < to; i++) {
      const buf = png(await page.evaluate((t, d) => window.film.frameAt(t, d), (i + 1) / FPS, 1 / FPS));
      if (!enc.stdin.write(buf)) await new Promise((r) => { enc.stdin.once('drain', r); });
      if (i % 30 === 0) console.log(`${i - from}/${to - from}`);
    }
    enc.stdin.end();
    await new Promise((r, x) => { enc.on('close', (c) => (c === 0 ? r() : x(new Error(`ffmpeg ${c}`)))); });
    if (of === 1 && !process.argv.includes('--draft')) finish(1, LENGTH);
  }
} finally {
  await browser.close();
  server.close();
}
