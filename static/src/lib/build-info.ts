// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

/**
 * Metadados de build/deploy — resolvidos UMA vez no build (SSG), a partir do
 * git e do package.json. Alimenta o painel "Estado" da Visão Geral (versão,
 * commit, branch, quando foi feito o deploy). Tudo degrada para valores
 * seguros: se o git não existir no ambiente de build (ex.: tarball sem .git),
 * cai para 'unknown' em vez de rebentar o build.
 *
 * Só corre no servidor/build — NUNCA é enviado lógica de git para o cliente;
 * o resultado é um objeto estático embebido no HTML.
 */
import { execSync } from 'node:child_process';
// Vite resolve o import de JSON no build (mesmo padrão dos imports de
// content/*.json noutras páginas) — robusto ao contexto de bundling, ao
// contrário de ler o ficheiro por import.meta.url.
import pkg from '../../package.json';

function git(args: string, fallback = 'unknown'): string {
  try {
    return execSync(`git ${args}`, { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim() || fallback;
  } catch {
    return fallback;
  }
}

export interface BuildInfo {
  version: string;
  commit: string;
  branch: string;
  /** ISO 8601 do último commit (proxy da fonte do deploy). */
  commitDate: string;
  /** ISO 8601 do momento do build (proxy do deploy). */
  builtAt: string;
}

// A versão é a última tag `v*` (as releases são tags manuais, ver
// release.yml); o package.json fica de fallback para builds sem git ou sem
// acesso às tags. O `v` inicial é acrescentado na página. Lista-se por
// ordem de versão em vez de `git describe`: o clone do deploy é superficial
// e não alcança a tag pelo histórico, nem sequer a traz — daí o fetch.
function latestTag(): string {
  const list = () => git(`tag -l "v*" --sort=-v:refname`, '').split('\n')[0];
  let tag = list();
  if (!tag) {
    git('fetch --tags --depth=1 --quiet origin', '');
    tag = list();
  }
  return tag.replace(/^v/, '');
}

// SOURCE_DATE_EPOCH (https://reproducible-builds.org/specs/source-date-epoch/):
// quando definido (release.yml usa a data do commit), o build usa essa data
// em vez do relógio — dois builds do mesmo commit dão o mesmo dist/, byte a
// byte. Sem ele (dev, deploy da Cloudflare) fica a hora real do build.
function buildDate(): Date {
  const epoch = process.env.SOURCE_DATE_EPOCH;
  return epoch && /^\d+$/.test(epoch) ? new Date(Number(epoch) * 1000) : new Date();
}

export const BUILD_INFO: BuildInfo = {
  version: latestTag() || (pkg as { version?: string }).version || '0.0.0',
  commit: git('rev-parse --short HEAD'),
  branch: git('rev-parse --abbrev-ref HEAD'),
  commitDate: git('log -1 --format=%cI', ''),
  builtAt: buildDate().toISOString(),
};
