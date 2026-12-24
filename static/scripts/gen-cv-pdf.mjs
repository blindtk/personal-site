#!/usr/bin/env node
// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Renders the CV page to the PDFs in public/cv/ (PT and EN, dark and light)
// and records the content they were made from in src/lib/cv-pdf.json, which
// CvPage.astro compares at build time. Run it after changing the CV:
//
//   npm run build && node scripts/gen-cv-pdf.mjs && npm run build
//
// It is not part of the build: it needs a browser, and Cloudflare Pages has
// none. Playwright is not a dependency of the site either, so it is taken
// from wherever the machine has it (NODE_PATH="$(npm root -g)").
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { preview } from 'astro';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = new URL('..', import.meta.url);
const out = new URL('public/cv/', root);
mkdirSync(out, { recursive: true });

const server = await preview({ root: root.pathname, server: { port: 4399 }, logLevel: 'error' });
const browser = await chromium.launch();
const stamps = {};
try {
  for (const [lang, path] of [['pt', '/cv/'], ['en', '/en/cv/']]) {
    const page = await browser.newPage();
    await page.goto(`http://localhost:${server.port}${path}`, { waitUntil: 'load' });
    stamps[lang] = await page.locator('.cv').getAttribute('data-stamp');
    for (const tone of ['dark', 'light']) {
      await page.evaluate((t) => { document.documentElement.dataset.print = t; }, tone);
      const file = new URL(`daniel-malaco-cv-${lang}${tone === 'light' ? '-light' : ''}.pdf`, out);
      const bytes = await page.pdf({ path: file.pathname, preferCSSPageSize: true, printBackground: true, tagged: true });
      const pages = bytes.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length;
      if (pages !== 1) throw new Error(`${file.pathname}: ${pages} pages, the CV has to fit on one`);
      console.log(file.pathname);
    }
    await page.close();
  }
} finally {
  await browser.close();
  await server.stop();
}
writeFileSync(new URL('src/lib/cv-pdf.json', root), `${JSON.stringify(stamps, null, 2)}\n`);
