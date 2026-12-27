// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTerminal, splitLinks } from '../src/scripts/lab-terminal.js';

const ctxPt = {
  lang: 'pt',
  bio: ['linha1', 'linha2'],
  aboutMd: 'Titulo\n\nTexto sobre.',
  catalog: {
    totalRepos: 42,
    categories: [{
      name: 'Security tooling', count: 2,
      repos: [
        { stars: 100, name: 'foo', url: 'https://x/foo' },
        { stars: 50, name: 'bar', url: 'https://x/bar' },
      ],
    }],
  },
  projects: [{ slug: 'este-site', title: 'Este Site', url: '/projetos/este-site/' }],
  attack: { prod: 3, exp: 2, total: 5, techniques: [{ id: 'T1110', name: 'Brute Force', tactic: 'Credential Access', level: 'prod' }] },
  evidence: { commitShort: 'abc1234' },
};

test('createTerminal (pt): basic commands — help/whoami/clear/empty', async () => {
  const { exec } = createTerminal(ctxPt);
  assert.deepEqual(await exec(''), { lines: [] });
  assert.deepEqual(await exec('whoami'), { lines: ['linha1', 'linha2'] });
  assert.deepEqual(await exec('clear'), { clear: true });
  const help = await exec('help');
  assert.ok(help.lines.some((l) => l.includes('whoami')));
});

test('createTerminal (pt): ls hides .flag without -la, ls projetos lists real slugs', async () => {
  const { exec } = createTerminal(ctxPt);
  assert.deepEqual(await exec('ls'), { lines: ['sobre.md  projetos/  ferramentas/'] });
  assert.deepEqual(await exec('ls -la'), { lines: ['.flag  sobre.md  projetos/  ferramentas/'] });
  assert.deepEqual(await exec('ls projetos'), { lines: ['este-site'] });
});

test('createTerminal (pt): cat — CTF flag, real file, missing file, no argument', async () => {
  const { exec } = createTerminal(ctxPt);
  assert.deepEqual(await exec('cat .flag'), { lines: ['flag{wh04m1_l4b_pwn3d}'] });
  assert.deepEqual(await exec('cat sobre.md'), { lines: ['Titulo', '', 'Texto sobre.'] });
  assert.deepEqual(await exec('cat nope.txt'), { lines: ['cat: nope.txt: ficheiro não encontrado'] });
  assert.deepEqual(await exec('cat'), { lines: ['uso: cat <ficheiro>'] });
  // the flag is also reachable through a command not listed in help
  assert.deepEqual(await exec('flag'), { lines: ['flag{wh04m1_l4b_pwn3d}'] });
});

test('createTerminal (pt): subnet delegates to calcSubnet/subnet.js and formats the lines', async () => {
  const { exec } = createTerminal(ctxPt);
  assert.deepEqual(await exec('subnet 192.168.1.10/24'), {
    lines: [
      'rede        192.168.1.0/24',
      'broadcast   192.168.1.255',
      'máscara     255.255.255.0',
      'wildcard    0.0.0.255',
      'hosts       254 (192.168.1.1 → 192.168.1.254)',
      'tipo        private',
    ],
  });
  // RFC 3021: the last address of a /31 is a host, not a broadcast.
  assert.equal((await exec('subnet 192.0.2.0/31')).lines[1], 'broadcast   —');
  assert.deepEqual(await exec('subnet nope'), { lines: ['CIDR inválido. Exemplo: subnet 192.168.1.10/24'] });
  assert.deepEqual(await exec('subnet'), { lines: ['uso: subnet <ip/cidr>'] });
});

test('createTerminal (pt): hash — local md5 and sha1 via WebCrypto, unknown algorithm', async () => {
  const { exec } = createTerminal(ctxPt);
  assert.deepEqual(await exec('hash md5 abc'), { lines: ['900150983cd24fb0d6963f7d28e17f72'] }); // RFC 1321
  assert.deepEqual(await exec('hash sha1 abc'), { lines: ['a9993e364706816aba3e25717850c26c9cd0d89d'] }); // FIPS 180
  assert.deepEqual(await exec('hash zz abc'), { lines: ['algoritmo desconhecido. usa: md5 | sha1 | sha256 | sha512'] });
  assert.deepEqual(await exec('hash md5'), { lines: ['uso: hash <md5|sha1|sha256|sha512> <texto>'] });
});

test('createTerminal (pt): encode/decode delegate to encoding.js, an invalid format reports an error', async () => {
  const { exec } = createTerminal(ctxPt);
  assert.deepEqual(await exec('encode base64 foo'), { lines: ['Zm9v'] }); // RFC 4648
  assert.deepEqual(await exec('decode base64 Zm9v'), { lines: ['foo'] });
  assert.deepEqual(await exec('encode bogus foo'), { lines: ['uso: encode <base64|url|hex> <texto>'] });
  assert.deepEqual(await exec('decode base64 %%'), { lines: ['entrada inválida para este formato'] });
});

test('createTerminal (pt): stars — summary per category, substring filter, missing category', async () => {
  const { exec } = createTerminal(ctxPt);
  assert.deepEqual(await exec('stars'), {
    lines: [
      '42 repos · 1 categorias:',
      '  Security tooling               2 repos',
      "usa 'stars <categoria>' para listar.",
    ],
  });
  assert.deepEqual(await exec('stars security'), {
    lines: [
      'Security tooling (2):',
      '  ★    100  foo  https://x/foo',
      '  ★     50  bar  https://x/bar',
    ],
  });
  assert.deepEqual(await exec('stars nope'), { lines: ['categoria não encontrada: nope'] });
});

test('createTerminal (pt): commands mirroring the site (attack/projetos/intel/provas)', async () => {
  const { exec } = createTerminal(ctxPt);
  assert.deepEqual(await exec('attack'), {
    lines: [
      'cobertura MITRE ATT&CK: 3 em produção, 2 de experiência pontual ou lab (5 técnicas):',
      '  ● T1110   Brute Force  [Credential Access]',
      '● produção · ○ lab · heatmap completo em /attack/',
    ],
  });
  assert.deepEqual(await exec('projetos'), { lines: ['1 projetos:', '  Este Site  →  /projetos/este-site/'] });
  const hp = await exec('intel');
  assert.ok(hp.lines.some((l) => l.includes('/projetos/threat-intel')));
  assert.deepEqual(await exec('provas'), {
    lines: ['último commit: abc1234', 'cabeçalhos, vigia de CT e workflows em /este-site/provas/'],
  });
});

test('createTerminal (pt): a valid open returns { open }, an invalid one gives usage; sudo/exit/unknown', async () => {
  const { exec } = createTerminal(ctxPt);
  assert.deepEqual(await exec('open subnets'), { open: 'subnets', lines: ['a abrir subnets…'] });
  assert.deepEqual(await exec('open bogus'), {
    lines: ['uso: open <subnets|hashes|passwords|email-headers|sobre>'],
  });
  assert.deepEqual(await exec('sudo'), {
    lines: ['daniel is not in the sudoers file. This incident will be reported. 🙃'],
  });
  assert.deepEqual(await exec('exit'), { lines: ['não há saída. só há Lab. 😌'] });
  assert.deepEqual(await exec('zzz'), { lines: ["comando não encontrado: zzz (tenta 'help')"] });
});

test('createTerminal (en): English messages and "about.md" instead of "sobre.md"', async () => {
  const ctxEn = { ...ctxPt, lang: 'en' };
  const { exec } = createTerminal(ctxEn);
  assert.deepEqual(await exec('ls'), { lines: ['about.md  projects/  tools/'] });
  assert.deepEqual(await exec('cat about.md'), { lines: ['Titulo', '', 'Texto sobre.'] });
  assert.deepEqual(await exec('zzz'), { lines: ["command not found: zzz (try 'help')"] });
});

test('createTerminal: keys inherited from Object.prototype are neither algorithms nor formats', async () => {
  const { exec } = createTerminal(ctxPt);
  for (const key of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
    assert.deepEqual(await exec(`hash ${key} abc`), { lines: ['algoritmo desconhecido. usa: md5 | sha1 | sha256 | sha512'] }, key);
    assert.deepEqual(await exec(`encode ${key} abc`), { lines: ['uso: encode <base64|url|hex> <texto>'] }, key);
    assert.deepEqual(await exec(`decode ${key} abc`), { lines: ['uso: decode <base64|url|hex> <texto>'] }, key);
  }
});

test('createTerminal: ls and cat tell a directory, a missing name and the root apart', async () => {
  const { exec } = createTerminal(ctxPt);
  assert.deepEqual(await exec('ls ferramentas/'), { lines: ['subnets  hashes  passwords  email-headers'] });
  assert.deepEqual(await exec('ls nada'), { lines: ['ls: nada: não existe'] });
  assert.deepEqual(await exec('cat projetos/'), { lines: ["cat: projetos/: é um diretório (tenta 'ls projetos/')"] });
});

test('createTerminal: hash and encode take the text exactly as typed', async () => {
  const { exec } = createTerminal(ctxPt);
  // md5sum of "a  b" (two spaces) and of abc in quotes, as in a shell.
  assert.deepEqual(await exec('encode hex a  b'), { lines: ['61202062'] });
  assert.deepEqual(await exec('hash md5 "abc"'), { lines: ['900150983cd24fb0d6963f7d28e17f72'] });
  assert.deepEqual(await exec("encode hex ' a '"), { lines: ['206120'] });
  assert.deepEqual(await exec('encode hex "a'), { lines: ['2261'] }); // unbalanced: kept
});

test('createTerminal: a capitalised command works, English help has no Portuguese names', async () => {
  const { exec } = createTerminal({ ...ctxPt, lang: 'en' });
  assert.deepEqual(await exec('Whoami'), { lines: ['linha1', 'linha2'] });
  assert.deepEqual(await exec('open about'), { open: 'sobre', lines: ['opening about.md…'] });
  const text = [...(await exec('help')).lines, ...(await exec('cat')).lines, ...(await exec('hash')).lines, ...(await exec('open')).lines].join('\n');
  assert.doesNotMatch(text, /texto|ficheiro|categoria|projetos|provas|sobre/);
});

test('complete: one match fills the word, several give the common part and the options', () => {
  const { complete } = createTerminal(ctxPt);
  assert.deepEqual(complete('who'), { value: 'whoami', options: [] });
  assert.deepEqual(complete('sub'), { value: 'subnet ', options: [] });
  assert.deepEqual(complete('hash sha'), { value: 'hash sha', options: ['sha1', 'sha256', 'sha512'] });
  assert.deepEqual(complete('hash sha2'), { value: 'hash sha256 ', options: [] });
  assert.deepEqual(complete('stars sec'), { value: 'stars Security tooling', options: [] });
  assert.deepEqual(complete('cat s'), { value: 'cat sobre.md', options: [] });
});

test('complete: nothing to complete returns null, so Tab is never a keyboard trap', () => {
  const { complete } = createTerminal(ctxPt);
  for (const line of ['', '   ', 'zzz', 'whoami', 'cat sobre.md', 'subnet 10.0', 'toString x', 'hash md5 abc']) {
    assert.equal(complete(line), null, JSON.stringify(line));
  }
});

test('splitLinks: site paths and https URLs become links, addresses and Markdown do not', () => {
  assert.deepEqual(splitLinks('  Homelab  →  /projetos/homelab/'), [{ text: '  Homelab  →  ' }, { text: '/projetos/homelab/', href: '/projetos/homelab/' }]);
  assert.deepEqual(splitLinks('https://x.co/a b'), [{ text: 'https://x.co/a', href: 'https://x.co/a' }, { text: ' b' }]);
  for (const line of ['rede 10.0.0.0/8', '[CV](/cv/)', '//evil.example/x', 'javascript:alert(1)', 'http://a.b/', '']) {
    assert.ok(splitLinks(line).every((s) => !s.href), line);
  }
});

test('splitLinks: a long word that is almost a path does not hang the terminal', () => {
  const line = `/${'a'.repeat(5000)}!`;
  const start = performance.now();
  assert.deepEqual(splitLinks(line), [{ text: line }]);
  assert.ok(performance.now() - start < 500);
});
