// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// /video/<film>.<pt|en>.vtt — the videos' captions, served as a static file
// from content/video/{pt,en}/<film>.vtt (editorial text lives in content/,
// not in public/). Generated at build time; validated with parseVtt, so a
// malformed caption breaks the build.
import type { APIRoute } from 'astro';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseVtt } from '../../scripts/vtt.js';

const dir = (lang: string) => fileURLToPath(new URL(`../../../../content/video/${lang}/`, import.meta.url));

export function getStaticPaths() {
  return ['pt', 'en'].flatMap((lang) =>
    readdirSync(dir(lang))
      .filter((f) => f.endsWith('.vtt'))
      .map((f) => {
        const text = readFileSync(`${dir(lang)}${f}`, 'utf8');
        parseVtt(text);
        return { params: { file: `${f.slice(0, -4)}.${lang}.vtt` }, props: { text } };
      }),
  );
}

export const GET: APIRoute = ({ props }) =>
  new Response(props.text as string, { headers: { 'content-type': 'text/vtt; charset=utf-8' } });
