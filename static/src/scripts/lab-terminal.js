// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

/**
 * The Lab terminal's engine — pure logic (no DOM) so it can be tested in Node.
 *
 * createTerminal(ctx) returns { exec }, where exec(input) resolves to:
 *   { lines: string[] }  — text to print
 *   { clear: true }      — clear the screen
 *   { open: string }     — ask the UI to open a window/app
 * and complete(input), what the Tab key does (see below).
 */

import { calcSubnet, intToIp } from './subnet.js';
import { md5 } from './md5.js';
import { codecs } from './encoding.js';

// CTF flag: not in help; found with `ls -la` + `cat .flag`.
const FLAG = 'flag{wh04m1_l4b_pwn3d}';

const TOOLS = ['subnets', 'hashes', 'passwords', 'email-headers'];
const ALGS = ['md5', 'sha1', 'sha256', 'sha512'];

/** Text after the first `n` words of a command line, spaces inside kept. */
function restAfter(input, n) {
  return input.replace(new RegExp(`^(?:\\S+\\s+){${n}}`), '');
}

/** "a  b" → a  b: one pair of matching outer quotes, as a shell would drop. */
function unquote(text) {
  const m = /^(["'])(.*)\1$/s.exec(text);
  return m ? m[2] : text;
}

/**
 * Splits a line of output so the UI can turn addresses into real links:
 * absolute https URLs and this site's own paths (only after a space or at
 * the start, so "10.0.0.0/8" and a Markdown link's target stay text).
 * The segments joined give the line back.
 * A path's parts are separated by a slash that is required, so there is one way
 * to read each path and a long word cannot make the match exponential.
 * @param {string} line
 * @returns {{ text: string, href?: string }[]}
 */
export function splitLinks(line) {
  const out = [];
  let last = 0;
  for (const m of line.matchAll(/(?<=^|\s)(?:https:\/\/[^\s<>"']+|\/[a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)*\/?)(?=\s|$)/g)) {
    if (m.index > last) out.push({ text: line.slice(last, m.index) });
    out.push({ text: m[0], href: m[0] });
    last = m.index + m[0].length;
  }
  if (last < line.length) out.push({ text: line.slice(last) });
  return out;
}

async function sha(alg, text) {
  const bytes = new TextEncoder().encode(text);
  const buf = await globalThis.crypto.subtle.digest(alg, bytes);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function createTerminal(ctx) {
  // ctx: { lang, bio, aboutMd, catalog, host }
  const pt = ctx.lang === 'pt';
  // Names as the reader's language has them; both languages are accepted.
  const n = pt
    ? { projects: 'projetos', evidence: 'provas', tools: 'ferramentas', about: 'sobre', text: '<texto>', file: '<ficheiro>', category: '[categoria]' }
    : { projects: 'projects', evidence: 'evidence', tools: 'tools', about: 'about', text: '<text>', file: '<file>', category: '[category]' };
  const DIRS = { projects: ['projetos', 'projects'], tools: ['ferramentas', 'tools'] };
  const dirOf = (name) => Object.keys(DIRS).find((k) => DIRS[k].includes(name.replace(/\/$/, '')));
  const apps = [...TOOLS, n.about];
  const COMMANDS = ['help', 'whoami', 'ls', 'cat', 'subnet', 'hash', 'encode', 'decode', 'stars', 'attack', n.projects, 'intel', n.evidence, 'open', 'clear'];
  const row = (cmd, desc) => `  ${cmd.padEnd(25)}  ${desc}`;
  const t = {
    notFound: (cmd) => (pt ? `comando não encontrado: ${cmd} (tenta 'help')` : `command not found: ${cmd} (try 'help')`),
    fileNotFound: (f) => (pt ? `cat: ${f}: ficheiro não encontrado` : `cat: ${f}: no such file`),
    isDir: (f) => (pt ? `cat: ${f}: é um diretório (tenta 'ls ${f}')` : `cat: ${f}: is a directory (try 'ls ${f}')`),
    lsNotFound: (f) => (pt ? `ls: ${f}: não existe` : `ls: ${f}: no such file or directory`),
    usage: (u) => (pt ? `uso: ${u}` : `usage: ${u}`),
    invalidCidr: pt ? 'CIDR inválido. Exemplo: subnet 192.168.1.10/24' : 'Invalid CIDR. Example: subnet 192.168.1.10/24',
    unknownAlg: pt ? 'algoritmo desconhecido. usa: md5 | sha1 | sha256 | sha512' : 'unknown algorithm. use: md5 | sha1 | sha256 | sha512',
    encodeErr: pt ? 'entrada inválida para este formato' : 'invalid input for this format',
    catNotFound: (c) => (pt ? `categoria não encontrada: ${c}` : `category not found: ${c}`),
    opening: (app) => (pt ? `a abrir ${app}…` : `opening ${app}…`),
    // literal quote from sudo(8) — stays in English in both languages on
    // purpose, so it has no ternary (both branches were identical)
    sudo: 'daniel is not in the sudoers file. This incident will be reported. 🙃',
    help: [
      pt ? 'comandos disponíveis:' : 'available commands:',
      row('whoami', pt ? 'quem sou' : 'who I am'),
      row('ls [-la]', pt ? 'listar ficheiros' : 'list files'),
      row(`cat ${n.file}`, pt ? 'mostrar um ficheiro' : 'print a file'),
      row('subnet <ip/cidr>', pt ? 'calcular subnet (ex: subnet 10.0.0.1/20)' : 'subnet math (e.g. subnet 10.0.0.1/20)'),
      row(`hash <alg> ${n.text}`, ALGS.join(' | ')),
      row(`encode <fmt> ${n.text}`, 'base64 | url | hex'),
      row(`decode <fmt> ${n.text}`, 'base64 | url | hex'),
      row(`stars ${n.category}`, pt ? 'catálogo de estrelas do GitHub' : 'GitHub stars catalog'),
      row('attack [--list]', pt ? 'cobertura MITRE ATT&CK' : 'MITRE ATT&CK coverage'),
      row(n.projects, pt ? 'listar projetos do site' : 'list the site projects'),
      row('intel', pt ? 'o honeypot e o feed de threat intel' : 'the honeypot and the threat-intel feed'),
      row(n.evidence, pt ? 'transparência verificável' : 'verifiable transparency'),
      `  open <${apps.join('|')}>`,
      '  clear · help',
      pt ? 'Tab completa o comando, ↑ e ↓ percorrem o histórico.' : 'Tab completes a command, ↑ and ↓ walk the history.',
    ],
  };

  async function exec(raw) {
    const input = raw.trim();
    if (!input) return { lines: [] };
    const [name, ...rest] = input.split(/\s+/);
    // Phone keyboards capitalise the first letter.
    const cmd = name.toLowerCase();
    const arg = rest.join(' ');

    switch (cmd) {
      case 'help':
        return { lines: t.help };

      case 'whoami':
        return { lines: ctx.bio };

      case 'ls': {
        // `ls projetos` lists the slugs of the real projects, `ls ferramentas`
        // the tools `open` knows.
        const target = rest.find((a) => !a.startsWith('-'));
        if (target && dirOf(target) === 'projects') {
          const slugs = (ctx.projects ?? []).map((p) => p.slug);
          return { lines: [slugs.length ? slugs.join('  ') : '—'] };
        }
        if (target && dirOf(target) === 'tools') return { lines: [TOOLS.join('  ')] };
        if (target && !['.', './', '~', '~/'].includes(target)) return { lines: [t.lsNotFound(target)] };
        const all = rest.includes('-la') || rest.includes('-a') || rest.includes('-al');
        const files = [`${n.about}.md`, `${n.projects}/`, `${n.tools}/`];
        if (all) files.unshift('.flag');
        return { lines: [files.join('  ')] };
      }

      case 'cat': {
        if (!arg) return { lines: [t.usage(`cat ${n.file}`)] };
        if (arg === '.flag') return { lines: [FLAG] };
        if (arg === 'sobre.md' || arg === 'about.md') {
          // The Markdown as it is, minus the page's highlight tags.
          return { lines: ctx.aboutMd.replace(/<\/?mark>/g, '').trimEnd().split('\n') };
        }
        if (dirOf(arg)) return { lines: [t.isDir(arg)] };
        return { lines: [t.fileNotFound(arg)] };
      }

      case 'clear':
        return { clear: true };

      case 'subnet': {
        if (!arg) return { lines: [t.usage('subnet <ip/cidr>')] };
        const r = calcSubnet(arg);
        if (!r) return { lines: [t.invalidCidr] };
        const labels = ctx.subnetLabels ?? {};
        return {
          lines: [
            `${(pt ? 'rede' : 'network').padEnd(12)}${intToIp(r.network)}/${r.prefix}`,
            `broadcast   ${r.special ? labels.noBroadcast ?? '—' : intToIp(r.broadcast)}`,
            `${(pt ? 'máscara' : 'netmask').padEnd(12)}${intToIp(r.mask)}`,
            `wildcard    ${intToIp(r.wildcard)}`,
            // The page's locale, not the browser's.
            `hosts       ${r.hosts.toLocaleString(pt ? 'pt-PT' : 'en-GB')} (${intToIp(r.firstHost)} → ${intToIp(r.lastHost)})`,
            `${(pt ? 'tipo' : 'type').padEnd(12)}${labels[r.kind] ?? r.kind}${r.special ? ` · ${labels[r.special] ?? r.special}` : ''}`,
          ],
        };
      }

      case 'hash': {
        const [alg] = rest;
        const text = rest.length > 1 ? unquote(restAfter(input, 2)) : '';
        if (!alg || !text) return { lines: [t.usage(`hash <${ALGS.join('|')}> ${n.text}`)] };
        const a = alg.toLowerCase();
        if (a === 'md5') return { lines: [md5(new TextEncoder().encode(text))] };
        const map = { sha1: 'SHA-1', sha256: 'SHA-256', sha512: 'SHA-512' };
        // hasOwn: `hash toString x` must not resolve to Object.prototype.toString
        if (!Object.hasOwn(map, a)) return { lines: [t.unknownAlg] };
        return { lines: [await sha(map[a], text)] };
      }

      case 'encode':
      case 'decode': {
        const [fmt] = rest;
        const text = rest.length > 1 ? unquote(restAfter(input, 2)) : '';
        // Not HTML: `<base64|url|hex>` is the terminal's usage notation, and
        // the rule only catches it because `<b` looks like a tag. Terminal
        // lines are printed with `div.textContent` (the `print` function in
        // LabDesktop.astro), never as markup — there's no HTML sink here.
        // nosemgrep: javascript.lang.security.html-in-template-string
        if (!fmt || !text) return { lines: [t.usage(`${cmd} <base64|url|hex> ${n.text}`)] };
        const key = fmt.toLowerCase();
        const codec = Object.hasOwn(codecs, key) ? codecs[key] : undefined;
        // nosemgrep: javascript.lang.security.html-in-template-string -- see above
        if (!codec) return { lines: [t.usage(`${cmd} <base64|url|hex> ${n.text}`)] };
        try {
          return { lines: [codec[cmd === 'encode' ? 'encode' : 'decode'](text)] };
        } catch {
          return { lines: [t.encodeErr] };
        }
      }

      case 'stars': {
        if (!arg) {
          const width = Math.max(28, ...ctx.catalog.categories.map((c) => c.name.length));
          const lines = ctx.catalog.categories.map(
            (c) => `  ${c.name.padEnd(width)} ${String(c.count).padStart(3)} repos`,
          );
          return {
            lines: [
              `${ctx.catalog.totalRepos} repos · ${ctx.catalog.categories.length} ${pt ? 'categorias' : 'categories'}:`,
              ...lines,
              pt ? "usa 'stars <categoria>' para listar." : "use 'stars <category>' to list.",
            ],
          };
        }
        const q = arg.toLowerCase();
        const cat = ctx.catalog.categories.find((c) => c.name.toLowerCase().includes(q));
        if (!cat) return { lines: [t.catNotFound(arg)] };
        const lines = cat.repos
          .slice(0, 25)
          .map((r) => `  ★ ${String(r.stars).padStart(6)}  ${r.name}  ${r.url}`);
        if (cat.repos.length > 25) lines.push(`  … +${cat.repos.length - 25}`);
        return { lines: [`${cat.name} (${cat.count}):`, ...lines] };
      }

      // Commands that mirror real sections of the site (the terminal's
      // signature as a unifying interface). All the data is static and
      // real — nothing here makes up numbers that depend on an unwired backend.
      case 'attack': {
        const a = ctx.attack;
        if (!a || !a.techniques?.length) return { lines: [pt ? 'sem dados ATT&CK.' : 'no ATT&CK data.'] };
        const head = pt
          ? `cobertura MITRE ATT&CK: ${a.prod} em produção, ${a.exp} de experiência pontual ou lab (${a.total} técnicas):`
          : `MITRE ATT&CK coverage: ${a.prod} in production, ${a.exp} from occasional experience or a lab (${a.total} techniques):`;
        const rows = a.techniques.map(
          (te) => `  ${te.level === 'prod' ? '●' : '○'} ${te.id.padEnd(7)} ${te.name}  [${te.tactic}]`,
        );
        return { lines: [head, ...rows, pt ? '● produção · ○ lab · heatmap completo em /attack/' : '● production · ○ lab · full heatmap at /en/attack/'] };
      }

      case 'projetos':
      case 'projects': {
        const list = ctx.projects ?? [];
        if (!list.length) return { lines: [pt ? 'sem projetos.' : 'no projects.'] };
        const rows = list.map((p) => `  ${p.title}  →  ${p.url}`);
        return {
          lines: [pt ? `${list.length} projetos:` : `${list.length} projects:`, ...rows],
        };
      }

      case 'intel':
      case 'honeypot': {
        return {
          lines: pt
            ? [
                'threat intel: sensor numa VPS à parte, com quatro coletores: uma',
                'shell SSH emulada, um labirinto HTTP, portas de serviços cloud e',
                'um tarpit SSH. o que apanha é enriquecido, mapeado para MITRE',
                'ATT&CK e publicado em https://intel.danielmala.co/',
                'detalhes em /projetos/threat-intel/',
              ]
            : [
                'threat intel: a sensor on its own VPS, with four collectors: an',
                'emulated SSH shell, an HTTP maze, cloud-service ports and an SSH',
                'tarpit. what it catches is enriched, mapped to MITRE ATT&CK and',
                'published at https://intel.danielmala.co/',
                'details at /en/projects/threat-intel/',
              ],
        };
      }

      case 'provas':
      case 'evidence': {
        const e = ctx.evidence;
        const lines = [];
        if (e?.commitShort) {
          lines.push(pt ? `último commit: ${e.commitShort}` : `latest commit: ${e.commitShort}`);
        }
        lines.push(
          pt
            ? 'cabeçalhos, vigia de CT e workflows em /este-site/provas/'
            : 'headers, CT watch and workflows at /en/this-site/evidence/',
        );
        return { lines };
      }

      case 'open': {
        const app = arg.toLowerCase();
        const isAbout = app === 'sobre' || app === 'about';
        if (!isAbout && !TOOLS.includes(app)) return { lines: [t.usage(`open <${apps.join('|')}>`)] };
        // The window's id is the same in both languages.
        return { open: isAbout ? 'sobre' : app, lines: [t.opening(isAbout ? `${n.about}.md` : app)] };
      }

      case 'sudo':
        return { lines: [t.sudo] };

      // Not listed in `help` nor in APPS — found by playing (ls -la /
      // cat .flag already reveal the same value; this is just another way there).
      case 'flag':
        return { lines: [FLAG] };

      case 'exit':
        return { lines: [pt ? 'não há saída. só há Lab. 😌' : "there's no exit. only Lab. 😌"] };

      default:
        return { lines: [t.notFound(name)] };
    }
  }

  /**
   * Tab completion. Returns the new value of the line and, when more than
   * one name still fits, the options to print; null when there is nothing to
   * complete, so the UI lets Tab move the focus as usual.
   * @param {string} raw
   * @returns {{ value: string, options: string[] } | null}
   */
  function complete(raw) {
    const line = raw.replace(/^\s+/, '');
    if (!line) return null;
    const m = /^(\S+)\s+(.*)$/s.exec(line);
    const cmd = m?.[1].toLowerCase();
    const word = m ? m[2] : line;
    const args = {
      ls: [`${n.projects}/`, `${n.tools}/`],
      cat: word.startsWith('.') ? ['.flag'] : [`${n.about}.md`],
      hash: ALGS,
      encode: Object.keys(codecs),
      decode: Object.keys(codecs),
      open: apps,
      attack: ['--list'],
      stars: ctx.catalog.categories.map((c) => c.name),
    };
    const pool = m ? (Object.hasOwn(args, cmd) ? args[cmd] : []) : COMMANDS;
    const hits = pool.filter((c) => c.toLowerCase().startsWith(word.toLowerCase()));
    if (!hits.length) return null;
    let common = hits[0];
    for (const h of hits) while (!h.startsWith(common)) common = common.slice(0, -1);
    // Only these take something after the word just completed.
    const more = m ? ['hash', 'encode', 'decode'].includes(cmd) : Object.hasOwn(args, common) || common === 'subnet';
    const value = `${m ? `${cmd} ` : ''}${common}${hits.length === 1 && more ? ' ' : ''}`;
    if (value === raw && hits.length === 1) return null;
    return { value, options: hits.length > 1 ? hits : [] };
  }

  return { exec, complete };
}
