// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// /data/cyberattacks-portugal-<year>.json — the register as a download, both
// languages in one file. Generated at build time from the validated data.
import type { APIRoute } from 'astro';
import { SITE_URL } from '../../config';
import { routes } from '../../i18n/routes';
import { REGISTER, REGISTER_FILE } from '../../lib/incidents';

export function getStaticPaths() {
  return [{ params: { file: REGISTER_FILE.split('/').pop() } }];
}

export const GET: APIRoute = () => {
  const { year, reviewed, incidents } = REGISTER;
  const doc = { source: new URL(routes.incidents.en, SITE_URL).href, year, reviewed, incidents };
  return new Response(`${JSON.stringify(doc, null, 2)}\n`, { headers: { 'content-type': 'application/json; charset=utf-8' } });
};
