// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Star galaxy (/links/): the catalogue on a 2D canvas, from the same
// data/catalog.json the page's search uses. Imported with import() when the
// section nears. Hovering reads a repository; clicking a star opens it;
// clicking a cluster zooms into it and filters the list by that category
// (the page's same filter buttons). No animation loop: it draws on each
// interaction; the zoom lasts 450 ms (instant with
// prefers-reduced-motion).
import { repoMatcher } from '../scripts/catalog-view.js';
import { layoutGalaxy, nearestStar, clusterAt, starSize } from '../scripts/galaxy.js';

type Repo = { name: string; url: string; stars: number; description: string | null; language?: string | null; tags: string[] };
type Category = { slug: string; name: string; repos: Repo[] };
type Star = { x: number; y: number; s: number; cluster: number; repo: Repo };
type Cluster = { slug: string; name: string; count: number; x: number; y: number; r: number };

export function mountGalaxy(figure: HTMLElement, cats: Category[], opts: { still: () => boolean; fmt: (n: number) => string }) {
  const canvas = figure.querySelector('canvas')!;
  const tip = figure.querySelector<HTMLElement>('.gx-tip')!;
  const reset = figure.querySelector<HTMLButtonElement>('.gx-reset')!;
  const toList = figure.querySelector<HTMLElement>('.gx-list')!;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const { clusters, stars, bounds } = layoutGalaxy(cats) as { clusters: Cluster[]; stars: Star[]; bounds: { minX: number; minY: number; maxX: number; maxY: number } };
  if (!stars.length) return null;

  const maxStars = Math.max(1, ...stars.map((s) => s.repo.stars));
  const LEGEND = [100, 10_000, 100_000];
  const compact = new Intl.NumberFormat(document.documentElement.lang || undefined, { notation: 'compact' });
  const css = getComputedStyle(document.documentElement);
  const v = (n: string) => css.getPropertyValue(n).trim();
  const color = { bg: v('--bg'), ring: v('--border'), label: v('--muted'), text: v('--text'), sec: v('--accent'), ai: v('--accent-2'), other: v('--accent-3') };
  const family = (slug: string) => (slug.startsWith('security') ? color.sec : /^(ai|agent)/.test(slug) ? color.ai : color.other);

  let W = 0;
  let H = 0;
  let dpr = 1;
  // Overview margins; the bottom one is for the size legend, so it does not
  // sit over the stars.
  const PAD_TOP = 10;
  const PAD_BOTTOM = 46;
  // View: centre (cx, cy) in layout units and scale in px/unit.
  const fitAll = () => {
    const w = bounds.maxX - bounds.minX;
    const h = bounds.maxY - bounds.minY;
    const k = Math.min((W - 16) / w, (H - PAD_TOP - PAD_BOTTOM) / h);
    // Centred in the band between the margins (offset from the canvas's).
    return { cx: (bounds.minX + bounds.maxX) / 2, cy: (bounds.minY + bounds.maxY) / 2 - (PAD_TOP - PAD_BOTTOM) / 2 / k, k };
  };
  // Text outlined in the background colour: readable over the stars.
  const halo = (text: string, x: number, y: number) => {
    ctx!.lineJoin = 'round';
    ctx!.lineWidth = 3.5;
    ctx!.strokeStyle = color.bg;
    ctx!.strokeText(text, x, y);
    ctx!.fillText(text, x, y);
  };
  // Truncates with an ellipsis until it fits in `max` px.
  const fit = (text: string, max: number) => {
    if (ctx!.measureText(text).width <= max) return text;
    let t = text;
    while (t.length > 1 && ctx!.measureText(`${t}…`).width > max) t = t.slice(0, -1);
    return `${t.trimEnd()}…`;
  };
  let view = { cx: 0, cy: 0, k: 1 };
  let focus = -1;
  let marked = -1; // cluster the keyboard is on, in the overview
  let hover: Star | null = null;
  let found: Set<Star> | null = null; // what a search matches; null without one
  const toScreen = (x: number, y: number) => [W / 2 + (x - view.cx) * view.k, H / 2 + (y - view.cy) * view.k];
  const toWorld = (px: number, py: number) => [view.cx + (px - W / 2) / view.k, view.cy + (py - H / 2) / view.k];

  function draw() {
    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx!.clearRect(0, 0, W, H);
    clusters.forEach((c, i) => {
      const [x, y] = toScreen(c.x, c.y);
      const r = c.r * view.k;
      ctx!.globalAlpha = focus === -1 || focus === i ? 1 : 0.25;
      ctx!.beginPath();
      ctx!.arc(x, y, r, 0, Math.PI * 2);
      ctx!.strokeStyle = i === marked ? color.text : color.ring;
      ctx!.lineWidth = i === marked ? 2 : 1;
      ctx!.stroke();
    });
    const zoom = Math.sqrt(view.k);
    for (const s of stars) {
      const [x, y] = toScreen(s.x, s.y);
      if (x < -10 || y < -10 || x > W + 10 || y > H + 10) continue;
      const hit = found?.has(s) ?? false;
      const dim = !(focus === -1 || focus === s.cluster) || (found !== null && !hit);
      const r = Math.max(hit ? 2.6 : 0.8, s.s * zoom * (s === hover ? 1.8 : hit ? 1.25 : 1));
      ctx!.fillStyle = family(clusters[s.cluster].slug);
      // The heavily starred (≥ 10 thousand) glow: a halo around them.
      if (s.repo.stars >= 10_000 && !dim) {
        ctx!.globalAlpha = 0.16;
        ctx!.beginPath();
        ctx!.arc(x, y, r * 2.3, 0, Math.PI * 2);
        ctx!.fill();
      }
      ctx!.globalAlpha = dim ? (found ? 0.07 : 0.15) : hit ? 1 : s === hover ? 1 : 0.85;
      ctx!.beginPath();
      ctx!.arc(x, y, r, 0, Math.PI * 2);
      ctx!.fill();
    }
    // Cluster names, after the stars and outlined, so they read on top of
    // them. Overview: inside the cluster itself (name and count on two
    // lines), cut to the diameter; those too small get no name and are read
    // on tap. Zoomed in: only the focused one, above (or below) the circle,
    // away from the back button.
    type Box = [number, number, number, number];
    const boxes: Box[] = [];
    for (const b of [reset, toList]) if (!b.hidden) boxes.push([b.offsetLeft - 4, b.offsetTop - 4, b.offsetLeft + b.offsetWidth + 4, b.offsetTop + b.offsetHeight + 4]);
    const free = (b: Box) => boxes.every(([x0, y0, x1, y1]) => b[2] < x0 || b[0] > x1 || b[3] < y0 || b[1] > y1);
    // Without the family prefix ("Security · …"), which the colour already
    // says, and only the first of a list of subjects.
    const short = (name: string) => name.replace(/^[^·]+·\s*/, '').replace(/,.*$/, '');
    // Up to two lines of `max` px; the rest truncated with an ellipsis.
    const wrap = (text: string, max: number) => {
      const words = text.split(' ');
      let first = '';
      while (words.length && ctx!.measureText(first ? `${first} ${words[0]}` : words[0]).width <= max) first = first ? `${first} ${words.shift()}` : words.shift()!;
      if (!first) return [fit(text, max)];
      return words.length ? [first, fit(words.join(' '), max)] : [first];
    };
    ctx!.globalAlpha = 1;
    ctx!.textAlign = 'center';
    if (focus === -1) {
      for (const c of clusters) {
        const [x, y] = toScreen(c.x, c.y);
        const r = c.r * view.k;
        if (r < 24) continue;
        ctx!.font = '600 12px ui-monospace, monospace';
        const name = wrap(short(c.name), r * 2.1);
        if (name[0].endsWith('…') && name[0].length < 5) continue;
        const top = y + 4 - (name.length * 13) / 2;
        ctx!.fillStyle = color.text;
        name.forEach((line, k) => halo(line, x, top + k * 13));
        ctx!.font = '11px ui-monospace, monospace';
        halo(String(c.count), x, top + name.length * 13);
      }
    } else {
      const c = clusters[focus];
      const [x, y] = toScreen(c.x, c.y);
      const r = c.r * view.k;
      ctx!.font = '13px ui-monospace, monospace';
      const text = fit(`${short(c.name)} · ${c.count}`, W - 8);
      const tw = ctx!.measureText(text).width;
      const cx = (px: number) => Math.min(Math.max(4 + tw / 2, px), W - 4 - tw / 2);
      const rb = reset.offsetTop + reset.offsetHeight;
      // Above the circle; else below; else right of the back button; as a
      // last resort, just below it.
      const tries: [number, number][] = [
        [cx(x), y - r - 6], [cx(x), y + r + 15],
        [cx(reset.offsetLeft + reset.offsetWidth + 10 + tw / 2), reset.offsetTop + reset.offsetHeight / 2 + 5],
        [cx(x), rb + 18],
      ];
      const [tx, ty] = tries.find(([px, py]) => py - 13 >= 0 && py + 3 <= H - PAD_BOTTOM && free([px - tw / 2 - 2, py - 13, px + tw / 2 + 2, py + 3])) ?? tries[3];
      boxes.push([tx - tw / 2 - 2, ty - 13, tx + tw / 2 + 2, ty + 3]);
      ctx!.fillStyle = color.text;
      halo(text, tx, ty);
    }
    ctx!.textAlign = 'start';
    // Size legend, at the current scale (changes with the zoom).
    ctx!.globalAlpha = 1;
    ctx!.font = '11px ui-monospace, monospace';
    ctx!.textAlign = 'start';
    let lx = 12;
    const ly = H - 14;
    ctx!.fillStyle = color.label;
    halo(figure.dataset.legend ?? '', lx, ly - 16);
    for (const n of LEGEND) {
      const r = starSize(n, maxStars) * zoom;
      ctx!.fillStyle = color.label;
      ctx!.beginPath();
      ctx!.arc(lx + r, ly, r, 0, Math.PI * 2);
      ctx!.fill();
      const label = `${compact.format(n)}★`;
      halo(label, lx + 2 * r + 4, ly + 3.5);
      lx += 2 * r + 12 + ctx!.measureText(label).width;
    }
    // Zoomed in: the names of the cluster's most starred.
    if (focus !== -1) {
      ctx!.globalAlpha = 1;
      ctx!.fillStyle = color.text;
      ctx!.font = '12px ui-monospace, monospace';
      // Most-starred first; whoever has no free space is left out.
      let shown = 0;
      const top = stars.filter((s) => s.cluster === focus).sort((a, b) => b.repo.stars - a.repo.stars);
      for (const s of top) {
        if (shown === 8) break;
        const [x, y] = toScreen(s.x, s.y);
        const name = s.repo.name.split('/').pop() ?? s.repo.name;
        const tw = ctx!.measureText(name).width;
        const tx = x + 7 + tw > W - 4 ? x - 7 - tw : x + 7;
        const b: Box = [tx - 2, y - 8, tx + tw + 2, y + 6];
        if (tx < 4 || !free(b)) continue;
        boxes.push(b);
        halo(name, tx, y + 4);
        shown++;
      }
    }
    ctx!.globalAlpha = 1;
  }

  function resize() {
    // Hidden during a search: no size to draw at. Showing it again resizes.
    if (figure.clientWidth === 0) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = figure.clientWidth;
    // On narrow screens, taller than wide: the clusters get bigger and the
    // names have room to fit.
    // Shorter during a search: the results are what comes next.
    H = found ? 300 : Math.round(Math.min(Math.max(W * (W < 600 ? 1.15 : 0.62), 300), 600));
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;
    view = focus === -1 ? fitAll() : zoomFor(clusters[focus]);
    draw();
  }

  const zoomFor = (c: Cluster) => ({ cx: c.x, cy: c.y, k: Math.min(W, H) / (c.r * 2.5) });
  let anim = 0;
  function animateTo(target: { cx: number; cy: number; k: number }) {
    cancelAnimationFrame(anim);
    if (opts.still()) { view = target; draw(); return; }
    const from = { ...view };
    const start = performance.now();
    const ease = (t: number) => 1 - (1 - t) ** 3;
    const tick = (now: number) => {
      const t = opts.still() ? 1 : Math.max(0, Math.min(1, (now - start) / 450));
      const e = ease(t);
      view = { cx: from.cx + (target.cx - from.cx) * e, cy: from.cy + (target.cy - from.cy) * e, k: from.k * (target.k / from.k) ** e };
      draw();
      if (t < 1) anim = requestAnimationFrame(tick);
    };
    anim = requestAnimationFrame(tick);
  }

  // List filter: the buttons the page already has.
  const chip = (slug: string) => document.querySelector<HTMLButtonElement>(`.catalog-filters .filter-chip[data-cat="${CSS.escape(slug)}"]`);
  // The chip answers with a 'category' event, which is what zooms: so the
  // figure also follows a press on the chips themselves, or a shared link.
  const focusCluster = (i: number) => chip(i === -1 ? '*' : clusters[i].slug)?.click();
  function show(slug: string) {
    const i = clusters.findIndex((c) => c.slug === slug);
    if (i === focus) return;
    focus = i;
    marked = -1;
    tapped = null;
    read(null);
    reset.hidden = i === -1;
    toList.hidden = i === -1;
    // Hidden by a search: resize() places the view when it comes back.
    if (figure.clientWidth > 0) animateTo(i === -1 ? fitAll() : zoomFor(clusters[i]));
  }
  function search(query: string) {
    const was = found !== null;
    const answers = query.trim() === '' ? null : repoMatcher(query);
    found = answers && new Set(stars.filter((s) => answers(s.repo)));
    // A zoom still running would write the old size's view over the new one.
    if (was !== (found !== null)) { cancelAnimationFrame(anim); resize(); }
    else if (figure.clientWidth > 0) draw();
  }
  figure.addEventListener('search', (e) => search((e as CustomEvent<string>).detail));
  figure.addEventListener('category', (e) => show((e as CustomEvent<string>).detail));
  reset.addEventListener('click', () => {
    focusCluster(-1);
    canvas.focus({ preventScroll: true }); // the button hides itself
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && focus !== -1 && !(e.target instanceof HTMLInputElement)) focusCluster(-1); });

  const at = (e: PointerEvent | MouseEvent) => {
    const r = canvas.getBoundingClientRect();
    return toWorld(e.clientX - r.left, e.clientY - r.top);
  };
  const starAt = (x: number, y: number, px: number) =>
    nearestStar(stars.filter((st) => focus === -1 || st.cluster === focus), x, y, px / view.k) as Star | null;
  // Marks a star and shows its name next to it; null clears both.
  const short110 = (text: string) => (text.length <= 110 ? text : `${text.slice(0, 110).replace(/\s+\S*$/, '')}…`);
  function read(s: Star | null) {
    if (s !== hover) { hover = s; draw(); }
    if (!s) { tip.hidden = true; return; }
    tip.textContent = `${s.repo.name} ★ ${opts.fmt(s.repo.stars)}${s.repo.description ? ` — ${short110(s.repo.description)}` : ''}`;
    place(s.x, s.y);
  }
  function place(x: number, y: number) {
    tip.hidden = false;
    const [px, py] = toScreen(x, y);
    tip.style.left = `${Math.max(8, Math.min(px - 130, W - tip.offsetWidth - 8))}px`;
    // Below the point; above it when it would leave the canvas.
    const below = py + 14;
    tip.style.top = `${below + tip.offsetHeight > H ? Math.max(4, py - tip.offsetHeight - 14) : below}px`;
  }
  // The full name of a cluster: on the canvas it is short, or missing.
  function readCluster(i: number) {
    tip.textContent = `${clusters[i].name} · ${clusters[i].count} ${figure.dataset.repos ?? ''}`;
    place(clusters[i].x, clusters[i].y);
  }
  // A finger has no hover: the first tap reads a star and the second opens it.
  let touch = false;
  let tapped: Star | null = null;
  canvas.addEventListener('pointerdown', (e) => { touch = e.pointerType === 'touch'; });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    const [x, y] = at(e);
    const s = starAt(x, y, 7);
    const i = clusterAt(clusters, x, y);
    canvas.style.cursor = s || i !== -1 ? 'pointer' : 'default';
    read(s);
    if (!s && focus === -1 && i !== -1) readCluster(i);
  });
  canvas.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') read(null); });
  canvas.addEventListener('click', (e) => {
    const [x, y] = at(e);
    if (touch && focus !== -1) {
      const s = starAt(x, y, 22);
      if (s && s === tapped) window.open(s.repo.url, '_blank', 'noopener,noreferrer');
      tapped = s;
      read(s);
      if (s) return;
    }
    if (hover && focus !== -1) { window.open(hover.repo.url, '_blank', 'noopener,noreferrer'); return; }
    const i = clusterAt(clusters, x, y);
    if (i !== -1 && i !== focus) focusCluster(i);
    else if (hover) window.open(hover.repo.url, '_blank', 'noopener,noreferrer');
  });

  // Keyboard: arrows go through the clusters or, inside one, through its
  // repositories from the most starred; Enter opens, Escape (above) goes back.
  canvas.tabIndex = 0;
  canvas.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (e.key === 'Enter') {
      if (focus === -1 && marked !== -1) focusCluster(marked);
      else if (hover) window.open(hover.repo.url, '_blank', 'noopener,noreferrer');
      return;
    }
    if (!step) return;
    e.preventDefault();
    if (focus === -1) {
      marked = marked === -1 ? (step === 1 ? 0 : clusters.length - 1) : (marked + step + clusters.length) % clusters.length;
      read(null);
      draw();
      readCluster(marked);
    } else {
      const own = stars.filter((s) => s.cluster === focus); // layoutGalaxy sorts them by stars
      const at = hover ? own.indexOf(hover) : -1;
      read(own[at === -1 ? (step === 1 ? 0 : own.length - 1) : (at + step + own.length) % own.length]);
    }
  });
  canvas.addEventListener('blur', () => { marked = -1; read(null); draw(); });

  new ResizeObserver(resize).observe(figure);
  resize();
  search(document.querySelector<HTMLInputElement>('#catalog-search')?.value ?? '');
  show(document.querySelector<HTMLElement>('.catalog-filters .filter-chip.active')?.dataset.cat ?? '*');
  return { stars: stars.length, clusters: clusters.length };
}
