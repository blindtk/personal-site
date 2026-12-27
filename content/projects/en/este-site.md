---
title: 'This site'
description: 'Static site on Cloudflare Pages, secure by design: strict CSP and no trackers.'
tags: ['astro', 'typescript', 'cloudflare']
order: 1
---

### Astro, with no framework in the browser

Pages are generated at build time and can be read without JavaScript. They all
load four small scripts, for the menu, the motion, the metrics and the X-ray,
and the interactive pages have their own (the 3D scenes use three.js), with no
React, Vue or other hydration runtime.

Performance was not the only reason. With no framework injecting inline styles
or scripts, the Content-Security-Policy can stay at `script-src 'self'` and
`style-src 'self'`, with no `'unsafe-inline'` and a single hash, for the
JSON-LD data block. I tried the opposite first, with a SHA-256 hash for every inline script and style, but
the number of hashes grew with the number of pages, and after a few dozen the
CSP was over the 2000 characters Cloudflare Pages allows per header line.
Removing the inline code fixed the problem at its source.

### Content kept apart from code, in both languages

The text lives in Markdown and JSON, outside the code, and the Portuguese and
English pages come out of the same components. No logic is written twice, and
a page never exists in only one of the languages.
