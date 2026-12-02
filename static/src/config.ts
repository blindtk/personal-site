// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

/**
 * Configuração central do site.
 * Tudo o que é "sobre ti" muda AQUI e reflete-se em todo o site.
 */

// Domínio em produção (Namecheap + DNS na Cloudflare — ver
// docs/cloudflare-deploy.md). Usado para URLs canónicos e Open Graph.
export const SITE_URL = 'https://danielmala.co';

export const SITE = {
  /** Handle mostrado na nav e no rodapé (ex.: "danielmalaco"). */
  handle: 'danielmalaco',
  /** Nome real, usado no "Sobre" e nos metadados. */
  name: 'Daniel Malaco',
  role: {
    pt: 'Information Security Engineer',
    en: 'Information Security Engineer',
  },
  description: {
    pt: 'Site pessoal de Daniel Malaco, Information Security Engineer. Blog, projetos e ferramentas de rede e segurança.',
    en: 'Personal site of Daniel Malaco, Information Security Engineer. Blog, projects, and networking/security tools.',
  },
  /** Contactos e redes. Deixa vazio ('') para esconder. */
  email: 'me@danielmala.co',
  github: 'https://github.com/blindtk',
  /** Repositório deste site — usado para deep-links verificáveis (commit,
   *  workflows) na página Provas. Troca se moveres o repo. */
  repo: 'https://github.com/blindtk/personal-site',
  linkedin: 'https://www.linkedin.com/in/danielmalaco',
  /** Perfil Credly — usado na página Certificações e nos Contactos para
   *  verificação independente dos badges. Deixa '' para esconder. */
  credly: 'https://www.credly.com/users/daniel-malaco/badges/credly',
  /** Painel público do honeypot externo (repo honeypot-vps-infra): feed,
   *  relatório e dossiês. Linkado a partir do projeto Honeypot. */
  honeypotIntel: 'https://intel.danielmala.co/',
  /** Página de contactos: estado atual e chave PGP. */
  contact: {
    availability: {
      pt: 'Aberto a conversas sobre segurança: oportunidades, projetos ou troca de ideias.',
      en: 'Open to conversations about security: opportunities, projects or trading notes.',
    },
    responseTime: {
      pt: 'normalmente 24–48 h, em dias úteis',
      en: 'usually 24–48 h, on weekdays',
    },
    /** Fingerprint da chave PGP (deixa '' até publicares a chave). */
    pgpFingerprint: '',
  },
} as const;

// Factos de infraestrutura (não traduzíveis — nomes próprios) mostrados na
// secção "Este Site" (Visão Geral, painel de estado). Dados configuráveis
// vivem aqui, por regra do projeto (ver CLAUDE.md, regra 5). As etiquetas
// traduzíveis ficam no i18n; isto são só os valores/proper nouns.
export const INFRA = {
  region: 'Portugal',
  framework: 'Astro',
  hosting: 'Cloudflare Pages',
  edge: 'Cloudflare',
  backend: 'Cloudflare Workers',
  storage: 'Workers KV',
  ci: 'GitHub Actions',
  source: 'GitHub',
  environment: 'Production',
} as const;

export type Lang = 'pt' | 'en';

// Base da API das features dinâmicas (Worker do Bloco 3, em dynamic/worker/).
// Vazio = same-origin (/api/...): correto quando o Worker está nas rotas do
// próprio domínio, e mantém a CSP connect-src 'self'. Para testar contra um
// Worker em *.workers.dev, define PUBLIC_API_BASE no build (ver
// dynamic/worker/README.md, modo 2b) — exige também abrir o connect-src.
export const API_BASE = import.meta.env.PUBLIC_API_BASE ?? '';
