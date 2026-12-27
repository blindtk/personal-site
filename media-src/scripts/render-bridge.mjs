// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Renders the posters of the home's bridge scene from the scene itself
// (static/src/components/bridge/) in Chrome:
//
//   node scripts/render-bridge.mjs                the posters → static/public/img/
//   node scripts/render-bridge.mjs --attack 6,9   PNGs in out/, seconds into the attack
//
// Needs `npm ci` here and in static/ (its Vite bundles the scene), FFmpeg and
// Chrome (HF_BROWSER). Without a GPU: HF_SOFTWARE_GL=1.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const attack = process.argv.indexOf('--attack');
const moments = attack < 0 ? null : process.argv[attack + 1].split(',').map(Number);

const need = createRequire(at('../static/package.json'));
const { build } = await import(pathToFileURL(createRequire(need.resolve('astro/package.json')).resolve('vite')));
const dist = at(`out/bridge-web-${process.pid}`);
await build({
  root: at('films/bridge-posters'), configFile: false, logLevel: 'warn',
  resolve: { alias: { three: need.resolve('three').replace(/three\.cjs$/, 'three.module.js') } },
  build: { outDir: dist, emptyOutDir: true, chunkSizeWarningLimit: 2000 },
});
// Only the files just built, looked up by name: a request never becomes a path.
const TYPES = { '.html': 'text/html', '.js': 'text/javascript' };
const files = new Map(readdirSync(dist, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => {
  const file = join(e.parentPath, e.name);
  return [`/${relative(dist, file).replaceAll('\\', '/')}`, { type: TYPES[extname(file)] ?? 'application/octet-stream', body: readFileSync(file) }];
}));
const server = createServer((q, s) => {
  const file = files.get(q.url === '/' ? '/index.html' : q.url);
  if (!file) { s.writeHead(404); s.end(); return; }
  s.writeHead(200, { 'content-type': file.type });
  s.end(file.body);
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
  await page.waitForFunction('window.posters');
  const draw = async (name, w, h, when) => {
    await page.reload();
    await page.waitForFunction('window.posters');
    await page.evaluate((n, a, b) => window.posters.start(n, a, b), name, w, h);
    const url = await page.evaluate((t) => window.posters.draw(t), when);
    return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  };
  mkdirSync(at('out'), { recursive: true });
  if (moments) {
    for (const t of moments) writeFileSync(at(`out/attack-${t}.png`), await draw('wide', 1920, 1080, t));
  } else {
    mkdirSync(at('../static/public/img'), { recursive: true });
    for (const [name, w, h] of [['wide', 1920, 1080], ['tall', 900, 900]]) {
      const out = at(`../static/public/img/bridge-${name}.webp`);
      const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'image2pipe', '-i', '-', '-c:v', 'libwebp', '-quality', '80', '-compression_level', '6', out], { input: await draw(name, w, h, null), stdio: ['pipe', 'inherit', 'inherit'] });
      if (r.status !== 0) throw new Error('ffmpeg failed');
      console.log(`bridge-${name}.webp: ${(statSync(out).size / 1024).toFixed(0)} KB`);
    }
  }
} finally {
  await browser.close();
  server.close();
}
