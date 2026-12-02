// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Micro-demos do índice de Ferramentas — cada mosaico corre a lógica real
// da ferramenta (os mesmos módulos que a página dela usa) com um vetor
// conhecido, e mostra entrada → saída. Puro: sem DOM; o que vem do browser
// (a CSP recebida, as línguas anunciadas) entra por `env`.
import { md5 } from './md5.js';
import { calcSubnet, intToIp } from './subnet.js';
import { classify, toUnicodeHost } from './link-game.js';
import { gpsToDecimal } from './exif.js';
import { parseAuthResults } from './email-headers.js';
import { analyzeCsp } from './csp-lint.js';
import { splitHash } from './pwned.js';
import { buildPool, generatePassword, entropyBits } from './password.js';

const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const short = (h) => `${h.slice(0, 8)}…${h.slice(-4)}`;

/**
 * slug → [{ text, tone }] (tone: 'in' entrada, 'out' resultado, 'ok'/'bad'
 * veredito). null para um slug sem demo ou sem os dados de que precisa.
 * @param {string} slug
 * @param {{ csp?: string, languages?: string[], words?: Record<string,string> }} env
 */
export async function demoLines(slug, env = {}) {
  const w = env.words ?? {};
  switch (slug) {
    case 'hashes': {
      // RFC 1321, apêndice A.5
      const h = md5(new TextEncoder().encode('abc'));
      return [{ text: 'md5("abc")', tone: 'in' }, { text: short(h), tone: 'out' }];
    }
    case 'subnets': {
      const r = calcSubnet('192.168.10.0/26');
      if (!r) return null;
      return [
        { text: '192.168.10.0/26', tone: 'in' },
        { text: `${r.hosts} hosts · ${intToIp(r.firstHost)}–.${intToIp(r.lastHost).split('.').pop()}`, tone: 'out' },
      ];
    }
    case 'link-game': {
      const host = 'xn--pypal-4ve.com';
      const verdict = classify(`https://${host}/login`, 'paypal.com');
      return [{ text: host, tone: 'in' }, { text: `${toUnicodeHost(host)} · ${w[verdict] ?? verdict}`, tone: 'bad' }];
    }
    case 'phishing': {
      const url = 'https://paypal.com.secure-login.io/';
      const verdict = classify(url, 'paypal.com');
      return [{ text: 'paypal.com.secure-login.io', tone: 'in' }, { text: `${w[verdict] ?? verdict} → secure-login.io`, tone: 'bad' }];
    }
    case 'exif': {
      const g = gpsToDecimal({ lat: [41, 9, 28.44], latRef: 'N', lon: [8, 37, 44.76], lonRef: 'W' });
      if (!g) return null;
      return [{ text: 'GPS 41°9′28″N 8°37′45″W', tone: 'in' }, { text: `${g.lat.toFixed(4)}, ${g.lon.toFixed(4)}`, tone: 'out' }];
    }
    case 'email-headers': {
      const a = parseAuthResults('mx.example.net; spf=pass smtp.mailfrom=example.com; dkim=fail header.d=example.com; dmarc=fail header.from=example.com');
      const res = a?.results ?? [];
      if (!res.length) return null;
      return [
        { text: 'Authentication-Results', tone: 'in' },
        { text: res.map((r) => `${r.method}=${r.result}`).join(' '), tone: res.every((r) => r.result === 'pass') ? 'ok' : 'bad' },
      ];
    }
    case 'csp': {
      if (typeof env.csp !== 'string' || !env.csp) return null;
      const a = analyzeCsp(env.csp);
      return [
        { text: `${w.thisSite ?? 'this site'}: ${a.counts.directives} ${w.directives ?? 'directives'}`, tone: 'in' },
        { text: `${a.grade} · ${a.counts.bad} ${w.bad ?? 'bad'} · ${a.counts.warn} ${w.warn ?? 'warn'}`, tone: a.grade.startsWith('A') ? 'ok' : 'bad' },
      ];
    }
    case 'pwned': {
      const h = new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode('password')));
      const s = splitHash(hex(h));
      if (!s) return null;
      return [{ text: 'sha1("password")', tone: 'in' }, { text: `${w.sends ?? 'sends'} ${s.prefix} · ${w.keeps ?? 'keeps'} ${s.suffix.length}`, tone: 'out' }];
    }
    case 'passwords': {
      const pool = buildPool({ lower: true, upper: true, digits: true, symbols: true, noAmbiguous: false });
      const pw = generatePassword(pool, 16);
      return [{ text: pw, tone: 'in' }, { text: `${entropyBits(pool.length, 16)} bits`, tone: 'ok' }];
    }
    case 'mirror': {
      const langs = (env.languages ?? []).filter((l) => /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(l)).slice(0, 3);
      if (!langs.length) return null;
      return [{ text: 'accept-language', tone: 'in' }, { text: langs.join(', '), tone: 'out' }];
    }
    default:
      return null;
  }
}
