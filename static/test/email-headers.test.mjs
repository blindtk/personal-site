// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  unfoldHeaders,
  stripComments,
  extractAddress,
  domainOf,
  domainsAligned,
  decodeWords,
  parseReceived,
  parseAuthResults,
  verdictClass,
  formatDelay,
  analyze,
} from '../src/scripts/email-headers.js';

// ---------------------------------------------------------------- unfold

test('unfoldHeaders: unfolds folding and stops at the body', () => {
  const raw =
    'Subject: uma linha\r\n muito comprida\r\nFrom: a@example.org\r\n\r\nCorpo: nao e cabecalho\r\n';
  const h = unfoldHeaders(raw);
  assert.equal(h.length, 2);
  assert.deepEqual(h[0], { name: 'Subject', value: 'uma linha muito comprida' });
  assert.deepEqual(h[1], { name: 'From', value: 'a@example.org' });
});

test('unfoldHeaders: ignores the mbox "From " line and accepts bare LF', () => {
  const h = unfoldHeaders('From x@y Sat Jan  3 01:05:34 1996\nTo: b@example.org\n');
  assert.equal(h.length, 1);
  assert.equal(h[0].name, 'To');
});

test('unfoldHeaders: empty input or no headers returns []', () => {
  assert.deepEqual(unfoldHeaders(''), []);
  assert.deepEqual(unfoldHeaders('isto nao tem dois pontos'), []);
});

// ---------------------------------------------------------------- basics

test('stripComments: removes nested comments', () => {
  assert.equal(stripComments('pass (mx.example.org: domain (nested) ok) x'), 'pass x');
});

test('extractAddress + domainOf', () => {
  assert.equal(extractAddress('Daniel <Daniel@Example.ORG>'), 'daniel@example.org');
  assert.equal(extractAddress('bounce@esp.example.net (bounces)'), 'bounce@esp.example.net');
  assert.equal(extractAddress(null), null);
  assert.equal(domainOf('a@sub.example.org'), 'sub.example.org');
});

test('domainsAligned: relaxed (a subdomain counts)', () => {
  assert.ok(domainsAligned('mail.example.org', 'example.org'));
  assert.ok(domainsAligned('example.org', 'example.org'));
  assert.ok(!domainsAligned('example.org', 'example.net'));
});

test('verdictClass: maps RFC 8601 tokens', () => {
  assert.equal(verdictClass('pass'), 'pass');
  assert.equal(verdictClass('fail'), 'fail');
  assert.equal(verdictClass('permerror'), 'fail');
  assert.equal(verdictClass('softfail'), 'soft');
  assert.equal(verdictClass('none'), 'none');
  assert.equal(verdictClass(null), 'none');
});

test('formatDelay', () => {
  assert.equal(formatDelay(42), '+42s');
  assert.equal(formatDelay(3700), '+1h 1m');
  assert.equal(formatDelay(-90), '-1m 30s');
  assert.equal(formatDelay(null), '—');
});

// ---------------------------------------------------------------- Received

test('parseReceived: Postfix style with the IP in the comment', () => {
  const r = parseReceived(
    'from mail.example.org (mail.example.org [203.0.113.5]) by mx.example.net (Postfix) with ESMTPS id 4XYZ for <dest@example.net>; Tue, 1 Jul 2025 10:00:05 +0000',
  );
  assert.equal(r.from, 'mail.example.org');
  assert.deepEqual(r.fromIps, ['203.0.113.5']);
  assert.equal(r.hasPrivateIp, false);
  assert.equal(r.by, 'mx.example.net');
  assert.equal(r.proto, 'ESMTPS');
  assert.equal(r.tls, true);
  assert.equal(r.for, 'dest@example.net');
  assert.equal(r.date.toISOString(), '2025-07-01T10:00:05.000Z');
});

test('parseReceived: Exchange style (comment in with, date with weekday)', () => {
  const r = parseReceived(
    'from AS8PR07MB1234.eurprd07.prod.outlook.com (2603:10a6:20b::16) by DB9PR07MB5678.eurprd07.prod.outlook.com with Microsoft SMTP Server (version=TLS1_2, cipher=TLS_ECDHE) id 15.20.7677.24; Tue, 1 Jul 2025 10:01:00 +0000',
  );
  assert.equal(r.by, 'DB9PR07MB5678.eurprd07.prod.outlook.com');
  assert.equal(r.date.toISOString(), '2025-07-01T10:01:00.000Z');
});

test('parseReceived: first hop without a from clause', () => {
  const r = parseReceived('by mail.example.org (Postfix, from userid 33) id ABC123; Tue, 1 Jul 2025 09:59:00 +0000');
  assert.equal(r.from, null);
  assert.equal(r.by, 'mail.example.org');
});

test('parseReceived: private IP on the submission hop', () => {
  const r = parseReceived(
    'from [192.168.1.50] (unknown [198.51.100.7]) by smtp.example.org with ESMTPSA id Q1; Tue, 1 Jul 2025 09:58:00 +0000',
  );
  assert.equal(r.hasPrivateIp, true);
  assert.ok(r.fromIps.includes('198.51.100.7'));
});

// ------------------------------------------------- Authentication-Results

test('parseAuthResults: RFC 8601 with props and comments', () => {
  const a = parseAuthResults(
    'mx.google.com; spf=pass (google.com: domain of x@example.org designates 203.0.113.5 as permitted sender) smtp.mailfrom=x@example.org; dkim=pass header.i=@example.org header.d=example.org header.s=sel1; dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=example.org',
  );
  assert.equal(a.authserv, 'mx.google.com');
  assert.equal(a.results.length, 3);
  const spf = a.results.find((r) => r.method === 'spf');
  assert.equal(spf.result, 'pass');
  assert.equal(spf.props['smtp.mailfrom'], 'x@example.org');
  const dkim = a.results.find((r) => r.method === 'dkim');
  assert.equal(dkim.props['header.d'], 'example.org');
});

// The sender's local-part is chosen by whoever sends and the provider copies
// it into smtp.mailfrom: a `"x;dmarc=pass"@domain` (a valid quoted-string)
// must not add a `dmarc=pass` result nor a `"x("@domain` swallow the real
// `dmarc=fail` that follows.
const AR_DMARC_FAIL = 'dmarc=fail header.from=bank.example';

test('parseAuthResults: ";" inside a quoted-string does not create a new result', () => {
  const a = parseAuthResults(
    `mx.provider.example; dkim=none; spf=pass smtp.mailfrom="x;dmarc=pass"@attacker.example; ${AR_DMARC_FAIL}`,
  );
  assert.deepEqual(a.results.map((r) => r.method), ['dkim', 'spf', 'dmarc']);
  assert.equal(a.results.find((r) => r.method === 'dmarc').result, 'fail');
  assert.equal(a.results.find((r) => r.method === 'spf').props['smtp.mailfrom'], 'x;dmarc=pass');
});

test('parseAuthResults: "(" inside a quoted-string does not open a comment', () => {
  const a = parseAuthResults(`mx.provider.example; spf=pass smtp.mailfrom="x("@attacker.example; ${AR_DMARC_FAIL}`);
  assert.equal(a.results.find((r) => r.method === 'dmarc')?.result, 'fail');
});

test('parseAuthResults: an unpaired quote is literal and does not swallow the following results', () => {
  const a = parseAuthResults(`mx.provider.example; spf=pass smtp.mailfrom=x"@attacker.example; ${AR_DMARC_FAIL}`);
  assert.equal(a.results.find((r) => r.method === 'dmarc')?.result, 'fail');
});

test('parseAuthResults: a property inside a quoted-string does not replace the real one', () => {
  const a = parseAuthResults(
    'mx.provider.example; dkim=pass header.d=real.example header.i=a"b header.d=evil.example"@x.example',
  );
  assert.equal(a.results[0].props['header.d'], 'real.example');
});

test('stripComments: parentheses in a quoted-string stay; outside it they are still a comment', () => {
  assert.equal(stripComments('"Bob (Sales)" (comment) <b@example.org>'), '"Bob (Sales)" <b@example.org>');
  assert.equal(stripComments('a "(" b'), 'a "(" b');
});

test('analyze: smtp.mailfrom with ";" or "(" does not erase dmarc=fail nor the authFail flag', () => {
  for (const mailfrom of ['"x;dmarc=pass"@attacker.example', '"x("@attacker.example']) {
    const raw = [
      'Received: from bad.example.xyz (bad.example.xyz [203.0.113.99]) by mx.example.net with ESMTP id z1; Tue, 1 Jul 2025 10:00:00 +0000',
      `Authentication-Results: mx.example.net; dkim=none; spf=pass smtp.mailfrom=${mailfrom}; ${AR_DMARC_FAIL}`,
      'From: "O Teu Banco" <alerta@bank.example>',
      'Message-ID: <1@bad.example.xyz>',
    ].join('\n');
    const r = analyze(raw);
    assert.equal(r.auth.dmarc.class, 'fail', mailfrom);
    assert.ok(r.flags.some((f) => f.id === 'authFail' && f.params.method === 'DMARC'), mailfrom);
  }
});

// ---------------------------------------------------------------- analyze

const LEGIT = [
  'Delivered-To: dest@example.net',
  'Received: from mail-sor-f41.example.org (mail-sor-f41.example.org [203.0.113.41])',
  '        by mx.example.net with ESMTPS id abc123',
  '        for <dest@example.net>;',
  '        Tue, 1 Jul 2025 10:00:35 +0000',
  'Received: from smtp.example.org (smtp.example.org [203.0.113.5])',
  '        by mail-sor-f41.example.org with ESMTPS id def456;',
  '        Tue, 1 Jul 2025 10:00:05 +0000',
  'Received: from [10.0.0.7] (client.isp.example [198.51.100.7])',
  '        by smtp.example.org with ESMTPSA id ghi789;',
  '        Tue, 1 Jul 2025 10:00:00 +0000',
  'Authentication-Results: mx.example.net;',
  '        spf=pass smtp.mailfrom=sender@example.org;',
  '        dkim=pass header.d=example.org;',
  '        dmarc=pass header.from=example.org',
  'DKIM-Signature: v=1; a=rsa-sha256; d=example.org; s=sel1; h=from:to:subject;',
  '        bh=xxxx; b=yyyy',
  'Message-ID: <20250701.abc@smtp.example.org>',
  'Date: Tue, 1 Jul 2025 09:59:58 +0000',
  'From: Remetente <sender@example.org>',
  'To: dest@example.net',
  'Subject: Relatorio semanal',
  'Return-Path: <sender@example.org>',
].join('\n');

test('analyze: legitimate email — all pass, chronological hops, no serious flags', () => {
  const r = analyze(LEGIT);
  assert.ok(r);
  assert.equal(r.summary.from, 'sender@example.org');
  assert.equal(r.summary.subject, 'Relatorio semanal');
  assert.equal(r.hops.length, 3);
  // Chronological: the header's last Received is the first hop.
  assert.equal(r.hops[0].by, 'smtp.example.org');
  assert.equal(r.hops[2].by, 'mx.example.net');
  assert.equal(r.hops[1].delaySeconds, 5);
  assert.equal(r.hops[2].delaySeconds, 30);
  assert.equal(r.auth.spf.class, 'pass');
  assert.equal(r.auth.dkim.class, 'pass');
  assert.equal(r.auth.dmarc.class, 'pass');
  assert.equal(r.auth.dkim.domain, 'example.org');
  assert.ok(!r.flags.some((f) => f.level === 'bad'));
  assert.ok(!r.flags.some((f) => f.id === 'fromReturnMismatch'));
});

test('analyze: spoof — forged From, SPF fail, diverging Reply-To', () => {
  const raw = [
    'Received: from bad.example.xyz (bad.example.xyz [203.0.113.99]) by mx.example.net with ESMTP id z1; Tue, 1 Jul 2025 10:00:00 +0000',
    'Authentication-Results: mx.example.net; spf=fail smtp.mailfrom=x@bad.example.xyz; dkim=none; dmarc=fail header.from=bank.example.com',
    'From: "O Teu Banco" <alerta@bank.example.com>',
    'Reply-To: resposta@bad.example.xyz',
    'To: dest@example.net',
    'Subject: Conta suspensa',
    'Return-Path: <x@bad.example.xyz>',
    'Message-ID: <1@bad.example.xyz>',
  ].join('\n');
  const r = analyze(raw);
  const ids = r.flags.map((f) => f.id);
  assert.ok(ids.includes('authFail'));
  assert.ok(ids.includes('fromReturnMismatch'));
  assert.ok(ids.includes('replyToDivergent'));
  assert.equal(r.flags.find((f) => f.id === 'authFail' && f.params.method === 'SPF').level, 'bad');
  assert.equal(r.auth.spf.class, 'fail');
  assert.equal(r.auth.dmarc.class, 'fail');
});

test('analyze: injected Authentication-Results — uses only the top one and warns', () => {
  const raw = [
    'Received: from bad.example.xyz (bad.example.xyz [203.0.113.99]) by mx.example.net with ESMTP id z1; Tue, 1 Jul 2025 10:00:00 +0000',
    'Authentication-Results: mx.example.net; spf=fail smtp.mailfrom=x@bad.example.xyz',
    'Authentication-Results: forjado.example.xyz; spf=pass; dkim=pass; dmarc=pass',
    'From: alerta@bank.example.com',
    'Message-ID: <1@bad.example.xyz>',
  ].join('\n');
  const r = analyze(raw);
  assert.equal(r.auth.count, 2);
  assert.equal(r.auth.authserv, 'mx.example.net');
  assert.equal(r.auth.spf.class, 'fail'); // the injected one (pass) was ignored
  assert.ok(r.flags.some((f) => f.id === 'multipleAuth'));
});

test('analyze: timestamps going backwards raise the hopBackwards flag', () => {
  const raw = [
    'Received: from b.example.org by c.example.net with ESMTP id x2; Tue, 1 Jul 2025 09:00:00 +0000',
    'Received: from a.example.org by b.example.org with ESMTP id x1; Tue, 1 Jul 2025 10:00:00 +0000',
    'From: a@example.org',
    'Message-ID: <1@example.org>',
  ].join('\n');
  const r = analyze(raw);
  assert.equal(r.hops[1].delaySeconds, -3600);
  assert.ok(r.flags.some((f) => f.id === 'hopBackwards'));
});

test('analyze: Received-SPF works as a fallback and absences raise informational flags', () => {
  const raw = [
    'Received-SPF: pass (mx.example.net: domain of x@example.org designates 203.0.113.5 as permitted sender)',
    'From: x@example.org',
    'Subject: sem received',
  ].join('\n');
  const r = analyze(raw);
  assert.equal(r.auth.spf.result, 'pass');
  assert.equal(r.auth.spf.source, 'received-spf');
  assert.ok(r.flags.some((f) => f.id === 'noMessageId'));
  assert.ok(r.flags.some((f) => f.id === 'noHops'));
});

test('analyze: DKIM pass but from a domain not aligned with From', () => {
  const raw = [
    'Received: from esp.example.net by mx.example.org with ESMTPS id q1; Tue, 1 Jul 2025 10:00:00 +0000',
    'Authentication-Results: mx.example.org; spf=pass smtp.mailfrom=b@esp.example.net; dkim=pass header.d=esp.example.net; dmarc=none',
    'From: news@marca.example.com',
    'Return-Path: <b@esp.example.net>',
    'Message-ID: <1@esp.example.net>',
  ].join('\n');
  const r = analyze(raw);
  assert.ok(r.flags.some((f) => f.id === 'dkimMisaligned'));
  assert.ok(r.flags.some((f) => f.id === 'fromReturnMismatch'));
});

test('analyze: text without headers returns null', () => {
  assert.equal(analyze('ola, isto e so texto'), null);
  assert.equal(analyze(''), null);
});

test('decodeWords: RFC 2047 vectors, both encodings, runs and a character cut in two', () => {
  assert.equal(decodeWords('=?ISO-8859-1?Q?Keld_J=F8rn_Simonsen?= <keld@dkuug.example>'), 'Keld Jørn Simonsen <keld@dkuug.example>');
  assert.equal(decodeWords('=?ISO-8859-1?Q?a?= =?ISO-8859-1?Q?b?='), 'ab');
  assert.equal(decodeWords('=?ISO-8859-1?Q?a_b?= c'), 'a b c');
  assert.equal(decodeWords('=?UTF-8?B?UHJvbW/Dp8Ojbw==?='), 'Promoção');
  // «ç» (C3 A7) split between two words
  assert.equal(decodeWords('=?UTF-8?Q?promo=C3?=\n =?UTF-8?Q?=A7a?=').normalize(), 'promoça');
  assert.equal(decodeWords('=?no-such-charset?Q?a?='), '=?no-such-charset?Q?a?=');
  assert.equal(decodeWords('=?UTF-8?B?!!!?='), '=?UTF-8?B?!!!?=');
  assert.equal(decodeWords(null), null);
});

test('unfoldHeaders: blank lines before the first header are skipped, not taken as the end', () => {
  assert.deepEqual(unfoldHeaders('\n  \r\nFrom: a@example.org\n\nTo: body').map((h) => h.name), ['From']);
});

test('domainsAligned: siblings share an owner, two names under a public suffix do not', () => {
  assert.ok(domainsAligned('news.example.com', 'bounce.example.com'));
  assert.ok(domainsAligned('mail.loja.com.pt', 'info.loja.com.pt'));
  assert.ok(domainsAligned('fatura.edp.pt', 'mail.edp.pt'));
  assert.ok(!domainsAligned('burlao.com.pt', 'banco.com.pt'));
  assert.ok(!domainsAligned('evil.co.uk', 'bank.co.uk'));
  assert.ok(!domainsAligned('fake.gov.pt', 'portaldasfinancas.gov.pt'));
});

test('parseReceived: IPv6 the way Gmail and Exchange write it, and TLS noted in a comment', () => {
  const gmail = parseReceived('from mail.example.com (mail.example.com. [2001:db8:4864:20::433]) by mx.google.com with ESMTPS id x; Tue, 1 Jul 2025 10:01:00 -0700 (PDT)');
  assert.deepEqual(gmail.fromIps, ['2001:db8:4864:20::433']);
  assert.equal(gmail.date.toISOString(), '2025-07-01T17:01:00.000Z');
  const ms = parseReceived('from A.example (2001:db8::16) by B.example with Microsoft SMTP Server (version=TLS1_2, cipher=X) id 15; Tue, 1 Jul 2025 10:01:00 +0000');
  assert.deepEqual(ms.fromIps, ['2001:db8::16']);
  assert.equal(ms.proto, 'SMTP');
  assert.equal(ms.tls, true);
  // a time in a comment is not an address
  assert.deepEqual(parseReceived('from a.example (10:20) by b.example with ESMTP').fromIps, []);
});

test('analyze: with two DKIM signatures, the aligned one that passes is the one that counts', () => {
  const r = analyze([
    'From: a@shop.example',
    'Authentication-Results: mx.example.net; dkim=pass header.i=@esp.example; dkim=pass header.i=@shop.example; spf=pass',
  ].join('\n'));
  assert.equal(r.auth.dkim.domain, 'shop.example');
  assert.ok(!r.flags.some((f) => f.id === 'dkimMisaligned'));
});

test('analyze: an address in the display name that is not the sender is a serious flag', () => {
  const flags = (from) => analyze(`From: ${from}`).flags.filter((f) => f.id === 'displayNameAddress');
  assert.deepEqual(flags('"apoio@banco.example" <x@evil.test>')[0].params, { shown: 'apoio@banco.example', from: 'x@evil.test' });
  assert.equal(flags('=?UTF-8?B?YXBvaW9AYmFuY28uZXhhbXBsZQ==?= <x@evil.test>').length, 1);
  assert.equal(flags('"a@shop.example" <news@mail.shop.example>').length, 0);
  assert.equal(flags('Loja <x@evil.test>').length, 0);
});

test('analyze: «none» is said out loud, not passed over as a clean result', () => {
  const r = analyze('From: a@b.example\nAuthentication-Results: mx.example.net; spf=pass; dkim=none; dmarc=none');
  assert.deepEqual(r.flags.filter((f) => f.id === 'authNone').map((f) => f.params.method), ['DKIM', 'DMARC']);
});

test('analyze: the sender is confirmed only by DMARC or an aligned DKIM, never by SPF alone', () => {
  const state = (results) => analyze(`From: a@b.example\nAuthentication-Results: mx.example.net; ${results}`).sender.state;
  assert.equal(state('dmarc=pass'), 'confirmed');
  assert.equal(state('dkim=pass header.d=b.example'), 'confirmed');
  assert.equal(state('dkim=pass header.d=b.example; dmarc=fail'), 'failed');
  assert.equal(state('spf=pass; dkim=pass header.d=other.example'), 'unknown');
  assert.equal(analyze('To: a@b.example').sender.state, 'unknown');
});
