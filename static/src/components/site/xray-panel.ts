// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Panel and labels for X-ray mode (XRay.astro). Imported on the first
// click. Everything is built with createElement/textContent (Trusted Types
// 'none'); positions through CSSOM (style.left/top/width/height), which the
// CSP allows. No animation: turning it on and off is instant.
import { summarizeResources, chunkBytes, formatBytes } from '../../scripts/xray.js';
import { checkHeaders } from '../../scripts/request-path.js';

interface Options { violations: () => number }

export function createXRay(btn: HTMLButtonElement, opts: Options) {
  const S = JSON.parse(btn.dataset.strings ?? '{}');
  const contract = JSON.parse(btn.dataset.contract ?? '{}');
  const locale = btn.dataset.lang === 'pt' ? 'pt-PT' : 'en-GB';
  const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
  const kb = (b: number) => formatBytes(b, locale);
  let open = false;
  let layer: HTMLElement | null = null;
  let panel: HTMLElement | null = null;

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const entries = () => [
    ...performance.getEntriesByType('navigation'),
    ...performance.getEntriesByType('resource'),
  ] as PerformanceResourceTiming[];

  function componentNote(node: HTMLElement) {
    const key = node.dataset.xray ?? '';
    const note = S.notes?.[key] ?? key;
    const chunks = (node.dataset.xrayChunk ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!chunks.length) return note;
    const bytes = chunkBytes(entries(), chunks);
    return `${note} · ${bytes === null ? S.notLoaded : fill(S.loaded, { kb: kb(bytes) })}`;
  }

  function drawLayer() {
    layer?.remove();
    layer = el('div', 'xray-layer');
    layer.setAttribute('aria-hidden', 'true');
    for (const node of document.querySelectorAll<HTMLElement>('[data-xray]')) {
      const r = node.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const box = el('div', 'xray-box');
      box.style.left = `${r.left + scrollX}px`;
      box.style.top = `${r.top + scrollY}px`;
      box.style.width = `${r.width}px`;
      box.style.height = `${r.height}px`;
      box.append(el('span', 'xray-tag', componentNote(node)));
      layer.append(box);
    }
    document.body.append(layer);
  }

  async function drawPanel() {
    panel?.remove();
    panel = el('aside', 'xray-panel');
    panel.setAttribute('role', 'region');
    panel.setAttribute('aria-label', S.title);
    const h = el('h2', undefined, S.title);
    h.tabIndex = -1;
    const close = el('button', 'btn ghost small xray-close', S.close);
    close.type = 'button';
    close.addEventListener('click', () => toggle());
    const facts = el('ul');
    const r = summarizeResources(entries(), location.origin);
    facts.append(el('li', undefined, fill(S.requests, { n: r.count, kb: kb(r.bytes) })));
    if (r.cachedCount) facts.append(el('li', undefined, fill(S.cached, { n: r.cachedCount })));
    const types = Object.entries(r.byType)
      .filter(([, b]) => (b as number) > 0)
      .map(([t, b]) => `${S.byType?.[t] ?? t} ${kb(b as number)}`)
      .join(' · ');
    if (types) facts.append(el('li', undefined, types));
    const third = el('li', r.thirdParty.length ? 'xray-bad' : undefined,
      r.thirdParty.length ? fill(S.thirdSome, { list: r.thirdParty.join(', ') }) : fill(S.thirdNone, { origin: location.host }));
    facts.append(third);
    if (r.byType.font === 0) facts.append(el('li', undefined, S.fonts));
    const csp = el('li', undefined, '…');
    facts.append(csp);
    const v = opts.violations();
    facts.append(el('li', v ? 'xray-bad' : undefined, fill(S.violations, { n: v })));
    const cookies = document.cookie ? document.cookie.split(';').filter((c) => c.trim()).length : 0;
    facts.append(el('li', undefined, cookies ? fill(S.cookiesSome, { n: cookies }) : S.cookiesNone));
    let keys: string[] = [];
    try {
      keys = [...Object.keys(localStorage), ...Object.keys(sessionStorage).map((k) => fill(S.sessionKey, { key: k }))];
    } catch {
      keys = [];
    }
    facts.append(el('li', undefined, keys.length ? fill(S.storage, { keys: keys.join(', ') }) : S.storageNone));

    const comps = el('ul');
    for (const node of document.querySelectorAll<HTMLElement>('[data-xray]')) {
      comps.append(el('li', undefined, componentNote(node)));
    }
    panel.append(close, h, facts);
    if (comps.childElementCount) panel.append(el('h3', undefined, S.components), comps);
    document.body.append(panel);
    h.focus();

    // This page's headers, requested now (like the Proofs' curl -sI).
    try {
      const res = await fetch(location.pathname, { method: 'HEAD', cache: 'no-store', credentials: 'same-origin' });
      const c = checkHeaders((n: string) => res.headers.get(n), contract);
      csp.textContent = fill(S.csp, { present: c.present, total: c.total });
      if (c.present < c.total) csp.className = 'xray-bad';
    } catch {
      csp.textContent = S.cspNa;
    }
  }

  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && open) toggle(); };
  let resizeTimer = 0;
  const onResize = () => {
    clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => { if (open) drawLayer(); }, 150);
  };

  function toggle() {
    open = !open;
    btn.setAttribute('aria-pressed', String(open));
    if (open) {
      drawLayer();
      drawPanel();
      document.addEventListener('keydown', onKey);
      window.addEventListener('resize', onResize);
    } else {
      layer?.remove();
      panel?.remove();
      layer = null;
      panel = null;
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      btn.focus();
    }
  }

  return { toggle };
}
