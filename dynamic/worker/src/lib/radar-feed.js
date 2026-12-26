// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Radar — cybersecurity news and alerts aggregated from RSS/Atom (and CISA's
// KEV catalogue JSON). Only the cron fetches the feeds; the public route
// (/api/radar) serves the already-normalised result from KV and never goes to
// the network.
//
// No dependencies: a minimal XML reader (no DOM, no entities declared in the
// DTD — so no "billion laughs") that only extracts what Radar shows: each
// item's title, link and date. Everything from outside goes through here
// before reaching KV: text without HTML or controls (sanitizeText), https:
// links only, valid and non-future dates. The frontend still renders with
// textContent — this is the server-side defence.
//
// Like the rest of the Worker: the PARSE functions (pure, testable) are
// separate from the FETCH ones (network).

import { sanitizeText } from './sanitize.js';

export const MAX_TITLE_LEN = 160;
export const MAX_URL_LEN = 2048;
// Items kept per source and in total. 10 per source: one very prolific
// source (Dark Reading publishes 50 at a time) doesn't push the alerts, which
// come out less often, off the list. MAX_ITEMS (below RADAR_SOURCES) is the
// ceiling on the whole document.
export const MAX_ITEMS_PER_SOURCE = 10;
// Ceiling on items read from a document before sorting: CNCS's feed comes
// oldest first (~350 items), so we can't stop at the first N — but a hostile
// feed with millions of items can't be read in full either.
export const MAX_PARSE_ITEMS = 2000;
// Slack for publishers whose clocks run ahead; beyond this the date is
// treated as invalid (an item "from the future" would stay stuck on top).
export const FUTURE_SKEW_MS = 3600_000;

const DEFAULT_MAX_BYTES = 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 8000;

/**
 * Sources confirmed (2026-10-29). Out: ENISA — the new site discontinued the
 * RSS feeds (ENISA's own press page) and the old URLs return 404. `maxBytes`
 * per source: the KEV (~1.8 MB) comes newest first, so the first 64 KiB (~35
 * entries) are enough.
 *
 * 2026-12-04: BleepingComputer answered every Worker request with 403 (its
 * Cloudflare bot protection blocks requests coming from Workers) and was
 * replaced by The Hacker News, served by Feedburner, whose links point at
 * thehackernews.com (`linkHost`). Pplware's security section added as a
 * second Portuguese source.
 *
 * CNCS answers requests from Cloudflare's network with a non-standard 513
 * (its own anti-DDoS layer) since ~2026-11-23, on every cncs.gov.pt host,
 * and resets connections from GitHub-hosted runners too. The owner's homelab
 * runner, on a residential line, gets the feed: a scheduled job there runs
 * .github/scripts/radar-relay.mjs, which fetches `relay.url`, keeps the
 * newest items, and the job publishes them on the `radar-relay` branch; the
 * Worker reads that copy. `linkHost` keeps the
 * item links pinned to cncs.gov.pt, so the relay hop doesn't widen what a
 * compromised feed can link to.
 */
export const RELAY_BASE = 'https://raw.githubusercontent.com/blindtk/personal-site/radar-relay/';

export const RADAR_SOURCES = [
  {
    id: 'cncs', name: 'CNCS', type: 'alert', lang: 'pt', format: 'xml', url: `${RELAY_BASE}cncs.xml`, linkHost: 'cncs.gov.pt',
    // The upstream feed carries every alert since 2016 with the full body
    // (~2 MB, oldest first): the relay reads it whole.
    relay: { url: 'https://www.cncs.gov.pt/docs/alertas-seguranca/feed-rss/index.xml', maxBytes: 8 * 1024 * 1024 },
  },
  { id: 'pplware', name: 'Pplware', type: 'news', lang: 'pt', format: 'xml', url: 'https://pplware.sapo.pt/category/seguranca/feed/' },
  { id: 'cert-eu', name: 'CERT-EU', type: 'alert', lang: 'en', format: 'xml', url: 'https://cert.europa.eu/publications/security-advisories-rss' },
  { id: 'ncsc-uk', name: 'NCSC UK', type: 'alert', lang: 'en', format: 'xml', url: 'https://www.ncsc.gov.uk/api/1/services/v1/all-rss-feed.xml' },
  { id: 'cisa-kev', name: 'CISA KEV', type: 'alert', lang: 'en', format: 'kev', url: 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json', maxBytes: 64 * 1024 },
  { id: 'the-record', name: 'The Record', type: 'news', lang: 'en', format: 'xml', url: 'https://therecord.media/feed' },
  { id: 'thehackernews', name: 'The Hacker News', type: 'news', lang: 'en', format: 'xml', url: 'https://feeds.feedburner.com/TheHackersNews', linkHost: 'thehackernews.com' },
  { id: 'securityweek', name: 'SecurityWeek', type: 'news', lang: 'en', format: 'xml', url: 'https://www.securityweek.com/feed/' },
  { id: 'darkreading', name: 'Dark Reading', type: 'news', lang: 'en', format: 'xml', url: 'https://www.darkreading.com/rss.xml' },
];

// Room for every source at its own limit: a lower total would drop the oldest
// items, which are the alerts of the sources that publish least.
export const MAX_ITEMS = MAX_ITEMS_PER_SOURCE * RADAR_SOURCES.length;

// A relayed copy older than this counts as a source that is down. The relay
// runs every 6 h and stamps the UTC day, so a healthy copy is at most ~30 h
// old.
export const RELAY_MAX_AGE_MS = 48 * 3600_000;

// ---------- entities and text ----------

// Named entities that appear in the real feeds (CNCS writes all its
// Portuguese that way: &atilde;, &ccedil;…). An unknown one is left as is.
const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  aacute: 'á', agrave: 'à', acirc: 'â', atilde: 'ã', auml: 'ä',
  eacute: 'é', egrave: 'è', ecirc: 'ê', iacute: 'í', igrave: 'ì', icirc: 'î',
  oacute: 'ó', ograve: 'ò', ocirc: 'ô', otilde: 'õ', ouml: 'ö',
  uacute: 'ú', ugrave: 'ù', ucirc: 'û', uuml: 'ü', ccedil: 'ç', ntilde: 'ñ',
  Aacute: 'Á', Agrave: 'À', Acirc: 'Â', Atilde: 'Ã', Eacute: 'É', Ecirc: 'Ê',
  Iacute: 'Í', Oacute: 'Ó', Ocirc: 'Ô', Otilde: 'Õ', Uacute: 'Ú', Ccedil: 'Ç',
  ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’',
  laquo: '«', raquo: '»', ndash: '–', mdash: '—', hellip: '…',
  euro: '€', copy: '©', reg: '®', trade: '™', deg: '°', ordm: 'º', ordf: 'ª',
};

/**
 * Decodes numeric entities (&#233; &#xE9;) and the named ones above. An
 * invalid code point (0, surrogate, > U+10FFFF) becomes U+FFFD instead of
 * throwing.
 */
export function decodeEntities(str) {
  return String(str).replace(/&(#[xX][0-9a-fA-F]{1,8}|#\d{1,8}|[a-zA-Z][a-zA-Z0-9]{1,15});/g, (m, body) => {
    if (body[0] === '#') {
      const cp = body[1] === 'x' || body[1] === 'X'
        ? Number.parseInt(body.slice(2), 16)
        : Number.parseInt(body.slice(1), 10);
      const valid = cp > 0 && cp <= 0x10FFFF && !(cp >= 0xD800 && cp <= 0xDFFF);
      return valid ? String.fromCodePoint(cp) : '�';
    }
    return Object.hasOwn(NAMED_ENTITIES, body) ? NAMED_ENTITIES[body] : m;
  });
}

/**
 * Removes HTML tags (and comments) from a text, leaving a space in their place.
 *
 * Linear in the input on purpose (security audit 2026-12-04, not published):
 * the previous `/<!--[\s\S]*?-->/g` and `/<\/?[a-zA-Z][^>]*>/g` scanned to
 * the end of the string from every `<!--` / `<a` with no terminator, so one
 * hostile 64 KB title cost ~0.7 s of CPU. Comments are found with indexOf
 * (an unterminated `<!--` is left as text, as the regex did), and a tag stops
 * at the next `<`, so each start position fails fast.
 */
export function stripHtml(str) {
  const s = String(str);
  let out = '';
  let i = 0;
  for (;;) {
    const open = s.indexOf('<!--', i);
    const close = open < 0 ? -1 : s.indexOf('-->', open + 4);
    if (close < 0) { out += s.slice(i); break; }
    out += `${s.slice(i, open)} `;
    i = close + 3;
  }
  return out.replace(/<\/?[a-zA-Z][^<>]*>/g, ' ');
}

/**
 * Raw content of an XML element → string: CDATA sections stay literal, the
 * rest has its XML entities decoded. It is the node's "value".
 */
function xmlValue(raw) {
  let out = '';
  let i = 0;
  while (i < raw.length) {
    const start = raw.indexOf('<![CDATA[', i);
    if (start < 0) { out += decodeEntities(raw.slice(i)); break; }
    out += decodeEntities(raw.slice(i, start));
    const end = raw.indexOf(']]>', start + 9);
    if (end < 0) { out += raw.slice(start + 9); break; }
    out += raw.slice(start + 9, end);
    i = end + 3;
  }
  return out;
}

/**
 * An item's title → plain text. The node's value is often HTML (Atom
 * `type="html"`, or CDATA with a double-encoded `&amp;`, like Dark
 * Reading's): tags are stripped, it's decoded once more and sanitised
 * (controls, bidi, leftover `<>`, truncation at MAX_TITLE_LEN).
 */
export function cleanTitle(raw) {
  return sanitizeText(decodeEntities(stripHtml(xmlValue(raw))), MAX_TITLE_LEN);
}

/**
 * Validates a link: absolute `https:` only, no credentials, up to
 * MAX_URL_LEN. Everything else — `javascript:`, `data:`, `http:`, relative,
 * junk — gives null. Returns the URL parser's normalised form (what the
 * browser would open).
 */
export function safeHttpsUrl(input) {
  if (typeof input !== 'string') return null;
  const s = input.trim();
  if (s === '' || s.length > MAX_URL_LEN) return null;
  let url;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) return null;
  return url.href.length > MAX_URL_LEN ? null : url.href;
}

/**
 * A source's domain for validating its items' links: the feed URL's host
 * without a leading `www.` (CNCS links to dyn.cncs.gov.pt).
 */
export function sourceHost(feedUrl) {
  return new URL(feedUrl).hostname.replace(/^www\./, '');
}

/**
 * Is the link (already validated by safeHttpsUrl) on the source's domain or a
 * subdomain of it? This way a compromised or hijacked feed can't slip links
 * to another domain (phishing) into a security site.
 */
export function linkOnHost(url, host) {
  const h = new URL(url).hostname;
  return h === host || h.endsWith(`.${host}`);
}

// ---------- dates ----------

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
// Named zones the feeds actually use. RFC 822 only defines the US ones (and
// V8's Date.parse only knows those): CERT-EU publishes in "CEST", which
// Date.parse turned into NaN.
const ZONES = {
  GMT: 0, UT: 0, UTC: 0, Z: 0, WET: 0, WEST: 60, BST: 60, CET: 60, CEST: 120, EET: 120, EEST: 180,
  EST: -300, EDT: -240, CST: -360, CDT: -300, MST: -420, MDT: -360, PST: -480, PDT: -420,
};

/** RSS RFC 822/1123 date ("Fri, 23 Oct 2026 16:36:26 CEST") → epoch ms or null. */
export function parseRfc822(input) {
  if (typeof input !== 'string') return null;
  const m = input.trim().match(
    /^(?:[A-Za-z]{3},?\s+)?(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([+-]\d{4}|[A-Za-z]{1,5})?$/,
  );
  if (!m) return null;
  const [, dd, mon, yyyy, hh, mi, ss = '0', zone = 'GMT'] = m;
  const month = MONTHS[mon.toLowerCase()];
  if (month === undefined) return null;
  let offsetMin;
  if (/^[+-]\d{4}$/.test(zone)) {
    const sign = zone[0] === '-' ? -1 : 1;
    offsetMin = sign * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(3)));
  } else {
    offsetMin = ZONES[zone.toUpperCase()];
    if (offsetMin === undefined) return null;
  }
  const [d, h, min, sec] = [Number(dd), Number(hh), Number(mi), Number(ss)];
  if (d < 1 || d > 31 || h > 23 || min > 59 || sec > 60) return null;
  const ms = Date.UTC(Number(yyyy), month, d, h, min, sec) - offsetMin * 60_000;
  // 31 Feb passes the regex but Date.UTC rolls over to March: refuse it.
  if (new Date(ms + offsetMin * 60_000).getUTCDate() !== d) return null;
  return ms;
}

/** Atom ISO 8601 / RFC 3339 date (and KEV's, date only) → epoch ms or null. */
export function parseIsoDate(input) {
  if (typeof input !== 'string') return null;
  const s = input.trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/i);
  if (!m) return null;
  const [, y, mo, d, h = '00', mi = '00', sec = '00', tz = 'Z'] = m;
  // No zone → UTC (deterministic, independent of the runner's timezone).
  const zone = tz.toUpperCase() === 'Z' ? 'Z' : `${tz.slice(0, 3)}:${tz.slice(-2)}`;
  const ms = Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${sec}${zone}`);
  if (!Number.isFinite(ms)) return null;
  if (new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d))).getUTCDate() !== Number(d)) return null;
  return ms;
}

/** Either form; null if invalid or further in the future than FUTURE_SKEW_MS. */
export function parseFeedDate(input, now) {
  const ms = parseRfc822(input) ?? parseIsoDate(input);
  if (ms === null || ms > now + FUTURE_SKEW_MS) return null;
  return ms;
}

// ---------- minimal XML reader ----------

/** Index of the `>` closing the tag opened at `lt`, skipping quoted values. -1 if truncated. */
function tagEnd(xml, lt) {
  let quote = '';
  for (let i = lt + 1; i < xml.length; i++) {
    const c = xml[i];
    if (quote) { if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '>') return i;
  }
  return -1;
}

/** A tag's attributes (`href="…"`) → object, values with entities decoded. */
function parseAttrs(src) {
  const attrs = {};
  // `="value"` is OPTIONAL in the pattern so a run of name characters is
  // consumed by one match and never re-scanned: with it required, a long
  // run with no `=` was backtracked from every start position — O(n²), ~2 s
  // of CPU for one hostile 64 KB tag head (security audit 2026-12-04, not
  // published). Names without a value are skipped, as before.
  for (const m of src.matchAll(/([A-Za-z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g)) {
    if (m[2] === undefined && m[3] === undefined) continue;
    attrs[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3]);
  }
  return attrs;
}

/**
 * Position of `</name>` from `from`, skipping CDATA and comments. -1 if it
 * doesn't exist (truncated XML). `memo` keeps the next CDATA/comment
 * positions between calls over the same document (`from` only moves forward).
 */
function findClose(xml, name, from, memo) {
  const close = `</${name}`;
  let i = from;
  // The next CDATA/comment positions are only recomputed once `i` passes them
  // (and -1, "there are no more", is final): searching for them again at
  // every closing tag scanned the rest of the document for every item —
  // O(n²), ~90 ms of CPU on CNCS's feed, when the Free plan gives 10 ms per
  // invocation.
  for (;;) {
    const c = xml.indexOf(close, i);
    if (c < 0) return -1;
    if (memo.cdata !== -1 && memo.cdata < i) memo.cdata = xml.indexOf('<![CDATA[', i);
    if (memo.comment !== -1 && memo.comment < i) memo.comment = xml.indexOf('<!--', i);
    const { cdata, comment } = memo;
    const skip = [cdata, comment].filter((x) => x >= 0 && x < c).sort((a, b) => a - b)[0];
    if (skip === undefined) {
      const after = xml[c + close.length];
      if (after === '>' || /\s/.test(after ?? '')) return c;
      i = c + close.length;
      continue;
    }
    const end = skip === cdata ? xml.indexOf(']]>', skip + 9) : xml.indexOf('-->', skip + 4);
    if (end < 0) return -1;
    i = end + 3;
  }
}

/**
 * Walks the `<name …>` elements of `xml` (without descending into a
 * same-named element inside another), skipping CDATA and comments — an
 * `<item>` written inside a CDATA description is not an item. An element
 * without a closing tag (truncated XML) ends the iteration: the complete ones
 * before it are kept.
 */
export function* elements(xml, name, limit = Infinity) {
  const open = `<${name}`;
  const memo = { cdata: -2, comment: -2 };
  let i = 0;
  let n = 0;
  while (n < limit) {
    const lt = xml.indexOf('<', i);
    if (lt < 0) return;
    if (xml.startsWith('<![CDATA[', lt)) {
      const e = xml.indexOf(']]>', lt + 9);
      if (e < 0) return;
      i = e + 3;
      continue;
    }
    if (xml.startsWith('<!--', lt)) {
      const e = xml.indexOf('-->', lt + 4);
      if (e < 0) return;
      i = e + 3;
      continue;
    }
    const next = xml[lt + open.length];
    if (xml.startsWith(open, lt) && (next === '>' || next === '/' || /\s/.test(next ?? ''))) {
      const gt = tagEnd(xml, lt);
      if (gt < 0) return;
      const head = xml.slice(lt + open.length, gt);
      if (head.trimEnd().endsWith('/')) {
        yield { attrs: parseAttrs(head), inner: '' };
        n++;
        i = gt + 1;
        continue;
      }
      const close = findClose(xml, name, gt + 1, memo);
      if (close < 0) return;
      yield { attrs: parseAttrs(head), inner: xml.slice(gt + 1, close) };
      n++;
      i = close + name.length + 2;
      continue;
    }
    i = lt + 1;
  }
}

const first = (xml, name) => elements(xml, name, 1).next().value ?? null;

/** An Atom entry's link: the `rel="alternate"` one (or no rel), not `self`/`enclosure`. */
function atomLink(inner) {
  for (const el of elements(inner, 'link', 20)) {
    const rel = (el.attrs.rel ?? 'alternate').toLowerCase();
    if (rel === 'alternate' && el.attrs.href) return el.attrs.href;
  }
  return null;
}

/**
 * RSS 2.0 or Atom document → the `limit` most recent valid items,
 * [{ t, u, d }] newest first. Items without a title, without an https: link
 * (or, with `host`, with a link outside that domain — see linkOnHost) or
 * without a valid date (invalid, missing, future) are dropped — Radar sorts
 * by date and an item without one has nowhere to go.
 *
 * In two passes: first only each item's date (cheap), then title and link
 * only for the most recent ones until there are `limit` valid ones. CNCS's
 * feed carries ~350 alerts since 2016 and only the 10 newest reach Radar —
 * cleaning all the others was CPU spent for nothing.
 */
export function parseFeed(xml, now = Date.now(), limit = MAX_ITEMS_PER_SOURCE, host = null) {
  if (typeof xml !== 'string') return [];
  // Atom has <feed> at the root; RSS 2.0 has <rss>/<channel>. Only the header counts.
  const head = xml.slice(0, 4096);
  const isAtom = /<feed[\s>]/.test(head) && !/<(rss|channel)[\s>]/.test(head);
  const dated = [];
  for (const el of elements(xml, isAtom ? 'entry' : 'item', MAX_PARSE_ITEMS)) {
    const date = isAtom
      ? first(el.inner, 'published') ?? first(el.inner, 'updated')
      : first(el.inner, 'pubDate') ?? first(el.inner, 'dc:date');
    const d = date ? parseFeedDate(xmlValue(date.inner), now) : null;
    if (d !== null) dated.push({ d, inner: el.inner });
  }
  dated.sort((a, b) => b.d - a.d);
  const out = [];
  for (const { d, inner } of dated) {
    if (out.length >= limit) break;
    const titleEl = first(inner, 'title');
    const t = titleEl ? cleanTitle(titleEl.inner) : '';
    let link = null;
    if (isAtom) {
      link = atomLink(inner);
    } else {
      const linkEl = first(inner, 'link');
      if (linkEl) link = xmlValue(linkEl.inner);
    }
    const u = safeHttpsUrl(link);
    if (t && u && (!host || linkOnHost(u, host))) out.push({ t, u, d });
  }
  return out;
}

// Items the radar-relay workflow keeps from a relayed feed: twice what the
// Worker shows per source, so a few undated or off-host items don't leave
// the source short.
export const RELAY_KEEP_ITEMS = 20;

/**
 * For the radar-relay workflow: an RSS 2.0 document cut down to its `keep`
 * newest items, each reduced to its raw <title>, <link> and date element —
 * what parseFeed reads, nothing else (CNCS's full alert bodies are what make
 * its feed ~2 MB). Items without a valid, non-future date are dropped, as
 * parseFeed would. Returns null when no item is left, so the workflow never
 * publishes an empty or junk document over a good one. The output still
 * goes through parseFeed (and its link check) in the Worker.
 *
 * <lastBuildDate> is the UTC day of this fetch: a relay that stops leaves the
 * last copy on the branch, and without the stamp it looks alive for ever
 * (relayIsFresh). The day, not the instant, so an unchanged feed is pushed at
 * most once a day.
 */
export function trimFeed(xml, now = Date.now(), keep = RELAY_KEEP_ITEMS) {
  if (typeof xml !== 'string') return null;
  const dated = [];
  for (const el of elements(xml, 'item', MAX_PARSE_ITEMS)) {
    const pub = first(el.inner, 'pubDate');
    const date = pub ? ['pubDate', pub] : ['dc:date', first(el.inner, 'dc:date')];
    const d = date[1] ? parseFeedDate(xmlValue(date[1].inner), now) : null;
    const title = first(el.inner, 'title');
    const link = first(el.inner, 'link');
    if (d !== null && title && link) dated.push({ d, xml: `<item><title>${title.inner}</title><link>${link.inner}</link><${date[0]}>${date[1].inner}</${date[0]}></item>` });
  }
  if (dated.length === 0) return null;
  dated.sort((a, b) => b.d - a.d);
  const items = dated.slice(0, keep).map((it) => it.xml).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel>\n<lastBuildDate>${new Date(now).toISOString().slice(0, 10)}</lastBuildDate>\n${items}\n</channel></rss>\n`;
}

/** Was this relayed copy (trimFeed's output) fetched within RELAY_MAX_AGE_MS? No stamp is not fresh. */
export function relayIsFresh(xml, now = Date.now()) {
  const stamp = first(xml, 'lastBuildDate');
  const at = stamp ? parseFeedDate(xmlValue(stamp.inner), now) : null;
  return at !== null && now - at <= RELAY_MAX_AGE_MS;
}

const CVE_RE = /^CVE-\d{4}-\d{4,7}$/;

/**
 * CISA's KEV catalogue (JSON) → [{ t, u, d }]. Accepts the document truncated
 * by the byte ceiling: instead of JSON.parse of the whole catalogue (~1.8 MB,
 * CPU the Free plan doesn't have), each object of `vulnerabilities` is read
 * in turn — they are flat (no nested braces) — and the last one, cut in half,
 * is dropped. The link is the CVE's NVD page, built from a validated cveID.
 */
export function parseKev(text, now = Date.now()) {
  if (typeof text !== 'string') return [];
  const start = text.indexOf('"vulnerabilities"');
  if (start < 0) return [];
  const re = /\{[^{}]*\}/g;
  re.lastIndex = start;
  const out = [];
  for (let m = re.exec(text), n = 0; m && n < MAX_PARSE_ITEMS; m = re.exec(text), n++) {
    let v;
    try {
      v = JSON.parse(m[0]);
    } catch {
      continue;
    }
    const cve = typeof v?.cveID === 'string' ? v.cveID.trim() : '';
    if (!CVE_RE.test(cve)) continue;
    const name = typeof v.vulnerabilityName === 'string' ? v.vulnerabilityName : '';
    const t = sanitizeText(name ? `${cve}: ${name}` : cve, MAX_TITLE_LEN);
    const d = typeof v.dateAdded === 'string' ? parseIsoDate(v.dateAdded) : null;
    if (d === null || d > now + FUTURE_SKEW_MS) continue;
    out.push({ t, u: `https://nvd.nist.gov/vuln/detail/${cve}`, d });
  }
  return out;
}

// ---------- aggregation ----------

/**
 * A short, public-safe code for why a fetch failed: `http_<status>` for a
 * non-2xx answer (3xx included: redirects are refused), `timeout`, `stale`
 * (a relayed copy nobody has refreshed), or
 * `fetch_failed` for anything else (DNS, TLS, reset, junk).
 */
export function failureCode(err) {
  const m = /^radar_status_(\d{3})$/.exec(err?.message ?? '');
  if (m) return `http_${m[1]}`;
  if (err?.message === 'radar_relay_stale') return 'stale';
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return 'timeout';
  return 'fetch_failed';
}

const byDateDesc = (a, b) => b.d - a.d || (a.u < b.u ? -1 : a.u > b.u ? 1 : 0);

/**
 * Merges each source's results into the document stored in KV:
 *   { generated, sources: [{ id, name, type, lang, ok, err?, since? }], items: [{ t, u, s, d }] }
 * `results[i]` is source i's item list, or null if it failed; `errors[i]`
 * is why (see failureCode). A source that is down carries `err` (a code
 * from a fixed vocabulary, never the raw message: the document is public)
 * and `since`, when it was first seen down — carried over from `prev` while
 * it stays down, so the health check can tell a blip from a source that has
 * been dead for weeks. A source only
 * counts as ok if it produced at least one valid item; otherwise its items
 * from `prev` (the previous document in KV, revalidated) are kept. Per
 * source, the MAX_ITEMS_PER_SOURCE most recent; overall, deduplicated by URL
 * (the most recent occurrence wins) and cut at MAX_ITEMS, newest first. `d`
 * comes out as ISO 8601.
 */
export function buildRadar(sources, results, now = Date.now(), prev = null, errors = []) {
  const seen = new Set();
  const prevSources = new Map((Array.isArray(prev?.sources) ? prev.sources : []).map((s) => [s?.id, s]));
  const items = [];
  const prevItems = Array.isArray(prev?.items) ? prev.items : [];
  sources.forEach((src, i) => {
    let list;
    if (Array.isArray(results[i]) && results[i].length > 0) {
      list = [...results[i]].sort(byDateDesc);
    } else {
      // Source down: keep the items it had on the previous collection (the
      // source still appears, as `ok: false`), instead of wiping it from
      // Radar over a 30-minute failure.
      list = prevItems
        .filter((it) => it?.s === src.id)
        .map((it) => ({ t: sanitizeText(it.t, MAX_TITLE_LEN), u: safeHttpsUrl(it.u), d: Date.parse(it.d) }))
        .filter((it) => it.t && it.u && Number.isFinite(it.d))
        .sort(byDateDesc);
    }
    for (const it of list.slice(0, MAX_ITEMS_PER_SOURCE)) items.push({ ...it, s: src.id });
  });
  items.sort(byDateDesc);
  const unique = [];
  for (const it of items) {
    if (seen.has(it.u)) continue;
    seen.add(it.u);
    unique.push({ t: it.t, u: it.u, s: it.s, d: new Date(it.d).toISOString() });
    if (unique.length >= MAX_ITEMS) break;
  }
  return {
    generated: new Date(now).toISOString(),
    sources: sources.map((src, i) => {
      const entry = { id: src.id, name: src.name, type: src.type, lang: src.lang, ok: Array.isArray(results[i]) && results[i].length > 0 };
      if (entry.ok) return entry;
      const before = prevSources.get(src.id);
      const prevSince = before?.ok === false ? Date.parse(before.since) : NaN;
      return {
        ...entry,
        err: Array.isArray(results[i]) ? 'no_items' : failureCode(errors[i]),
        since: new Date(Number.isFinite(prevSince) && prevSince <= now ? prevSince : now).toISOString(),
      };
    }),
    items: unique,
  };
}

// ---------- network ----------

/**
 * The response body as text, read up to `maxBytes` at most: after that the
 * read is cancelled (the rest isn't even downloaded) and whatever came in is
 * returned — the parsers cope with a document cut in half.
 */
export async function readCapped(res, maxBytes) {
  const reader = res.body?.getReader?.();
  if (!reader) {
    const text = await res.text();
    return text.length > maxBytes ? text.slice(0, maxBytes) : text;
  }
  const decoder = new TextDecoder();
  let total = 0;
  let out = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const room = maxBytes - total;
    const chunk = value.byteLength > room ? value.subarray(0, room) : value;
    total += chunk.byteLength;
    out += decoder.decode(chunk, { stream: true });
    if (total >= maxBytes) {
      await reader.cancel().catch(() => {});
      break;
    }
  }
  return out + decoder.decode();
}

/** Fetches and parses one source. Throws on a network error, timeout, status ≠ 2xx or a stale relayed copy. */
export async function fetchSource(src, { now = Date.now(), timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const res = await fetch(src.url, {
    headers: {
      // An honest UA: with a "Mozilla/5.0" pretending to be a browser,
      // BleepingComputer and SecurityWeek answer with Cloudflare's challenge
      // instead of the feed.
      'user-agent': 'personal-site-worker (radar; +https://danielmala.co/radar/)',
      accept: src.format === 'kev'
        ? 'application/json'
        : 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.5',
    },
    signal: AbortSignal.timeout(timeoutMs),
    // Fixed, trusted URLs: a redirect isn't expected, and following it would
    // take the request outside the list above. If a feed moves, the source
    // shows as down in the panel — the signal to update the URL here. Not
    // 'error': workerd rejects that value ("won't be implemented since it
    // does not make sense at the edge"), which took down all 8 sources. With
    // 'manual' the 3xx response comes back here, and `res.ok` is false for
    // it.
    redirect: 'manual',
  });
  if (!res.ok) throw new Error(`radar_status_${res.status}`);
  const text = await readCapped(res, src.maxBytes ?? DEFAULT_MAX_BYTES);
  if (src.relay && !relayIsFresh(text, now)) throw new Error('radar_relay_stale');
  // KEV doesn't need it: the link is built here (NVD), it doesn't come from the feed.
  return src.format === 'kev'
    ? parseKev(text, now)
    : parseFeed(text, now, MAX_ITEMS_PER_SOURCE, src.linkHost ?? sourceHost(src.url));
}

/**
 * Fetches every source in parallel, each with its own timeout: a source that
 * is down (or slow, or returns junk) gets `ok: false` and doesn't take the
 * others down.
 */
export async function collectRadar(sources = RADAR_SOURCES, { now = Date.now(), timeoutMs, prev = null } = {}) {
  const settled = await Promise.allSettled(sources.map((src) => fetchSource(src, { now, timeoutMs })));
  const results = settled.map((r, i) => {
    if (r.status === 'fulfilled') return r.value;
    console.error('radar_source_failed', sources[i].id, r.reason?.message ?? String(r.reason));
    return null;
  });
  return buildRadar(sources, results, now, prev, settled.map((r) => r.reason));
}
