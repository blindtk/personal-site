// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

/**
 * The site's central configuration.
 * Everything "about you" changes HERE and is reflected across the site.
 */

// Production domain (Namecheap + DNS on Cloudflare — see
// docs/cloudflare-deploy.md). Used for canonical URLs and Open Graph.
export const SITE_URL = 'https://danielmala.co';

export const SITE = {
  /** Handle shown in the nav and footer (e.g. "danielmalaco"). */
  handle: 'danielmalaco',
  /** Real name, used on "About" and in the metadata. */
  name: 'Daniel Malaco',
  role: {
    pt: 'Information Security Engineer',
    en: 'Information Security Engineer',
  },
  description: {
    pt: 'Site pessoal de Daniel Malaco, Information Security Engineer. Projetos e ferramentas de rede e segurança.',
    en: 'Personal site of Daniel Malaco, Information Security Engineer. Projects and networking/security tools.',
  },
  /** Contacts and socials. Leave empty ('') to hide. */
  email: 'me@danielmala.co',
  github: 'https://github.com/blindtk',
  /** This site's repository — used for verifiable deep links (commit,
   *  workflows) on the Evidence page. Change it if you move the repo. */
  repo: 'https://github.com/blindtk/personal-site',
  linkedin: 'https://www.linkedin.com/in/danielmalaco',
  /** Credly profile — used on the Certifications page and in Contacts for
   *  independent verification of the badges. Leave '' to hide. */
  credly: 'https://www.credly.com/users/daniel-malaco/badges/credly',
  /** Public panel of the external honeypot (repo honeypot-vps-infra): feed,
   *  report and dossiers. Linked from the Honeypot project. */
  honeypotIntel: 'https://intel.danielmala.co/',
  /** Contact page: current status and PGP key. */
  contact: {
    availability: {
      pt: 'Aberto a conversas sobre segurança: oportunidades, projetos ou troca de ideias.',
      en: 'Open to conversations about security: opportunities, projects or trading notes.',
    },
    responseTime: {
      pt: 'normalmente 24–48 h, em dias úteis',
      en: 'usually 24–48 h, on weekdays',
    },
    /** PGP key fingerprint (leave '' until the key is published). */
    pgpFingerprint: '',
  },
} as const;

// Infrastructure facts (not translatable — proper nouns) shown in the "This
// site" section (Overview, status panel). Configurable data lives here, per
// the project rule (see CLAUDE.md, rule 5). Translatable labels stay in i18n;
// these are only the values/proper nouns.
export const INFRA = {
  region: 'Portugal',
  framework: 'Astro',
  hosting: 'Cloudflare Pages',
  edge: 'Cloudflare',
  backend: 'Cloudflare Workers',
  storage: 'Workers KV · Durable Objects',
  ci: 'GitHub Actions · Cloudflare',
  source: 'GitHub',
  environment: 'Production',
} as const;

export type Lang = 'pt' | 'en';

// Base of the dynamic features' API (Block 3's Worker, in dynamic/worker/).
// Empty = same-origin (/api/...): correct when the Worker is on the domain's
// own routes, and it keeps the CSP connect-src 'self'. To test against a
// Worker on *.workers.dev, set PUBLIC_API_BASE at build time (see
// dynamic/worker/README.md, mode 2b) — that also requires opening
// connect-src.
export const API_BASE = import.meta.env.PUBLIC_API_BASE ?? '';
