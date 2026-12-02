// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Galáxia de estrelas (/links/): o catálogo em canvas 2D, a partir dos
// cartões que a página já tem (nada é duplicado). Importado com import()
// quando a secção se aproxima. Passar por cima lê um repositório; clicar
// numa estrela abre-o; clicar num aglomerado aproxima-o e filtra a lista
// por essa categoria (os mesmos botões de filtro da página). Sem ciclo de
// animação: desenha a cada interação; a aproximação dura 450 ms (instantânea
// com prefers-reduced-motion).
import { layoutGalaxy, nearestStar, clusterAt, starSize } from '../scripts/galaxy.js';

type Repo = { name: string; url: string; stars: number; desc: string };
type Star = { x: number; y: number; s: number; cluster: number; repo: Repo };
type Cluster = { slug: string; name: string; count: number; x: number; y: number; r: number };

export function mountGalaxy(figure: HTMLElement, opts: { still: () => boolean; fmt: (n: number) => string }) {
  const canvas = figure.querySelector('canvas')!;
  const tip = figure.querySelector<HTMLElement>('.gx-tip')!;
  const reset = figure.querySelector<HTMLButtonElement>('.gx-reset')!;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const cats = [...document.querySelectorAll<HTMLElement>('details.catalog-section')].map((sec) => ({
    slug: sec.dataset.cat ?? '',
    name: sec.querySelector('h2')?.textContent?.trim() ?? '',
    repos: [...sec.querySelectorAll<HTMLAnchorElement>('a.repo-card')].map((a) => ({
      name: a.querySelector('h3')?.textContent?.trim() ?? '',
      url: a.href,
      stars: Number(a.dataset.stars) || 0,
      desc: a.querySelector('p')?.textContent?.trim() ?? '',
    })),
  }));
  const { clusters, stars, bounds } = layoutGalaxy(cats) as { clusters: Cluster[]; stars: Star[]; bounds: { minX: number; minY: number; maxX: number; maxY: number } };
  if (!stars.length) return null;

  const maxStars = Math.max(1, ...stars.map((s) => s.repo.stars));
  const LEGEND = [100, 10_000, 100_000];
  const compact = new Intl.NumberFormat(document.documentElement.lang || undefined, { notation: 'compact' });
  const css = getComputedStyle(document.documentElement);
  const v = (n: string) => css.getPropertyValue(n).trim();
  const color = { ring: v('--border'), label: v('--muted'), text: v('--text'), sec: v('--accent'), ai: v('--accent-2'), other: v('--accent-3') };
  const family = (slug: string) => (slug.startsWith('security') ? color.sec : /^(ai|agent)/.test(slug) ? color.ai : color.other);

  let W = 0;
  let H = 0;
  let dpr = 1;
  // Vista: centro (cx, cy) em unidades do layout e escala em px/unidade.
  const fitAll = () => {
    const w = bounds.maxX - bounds.minX;
    const h = bounds.maxY - bounds.minY;
    return { cx: (bounds.minX + bounds.maxX) / 2, cy: (bounds.minY + bounds.maxY) / 2, k: Math.min((W - 24) / w, (H - 24) / h) };
  };
  let view = { cx: 0, cy: 0, k: 1 };
  let focus = -1;
  let hover: Star | null = null;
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
      ctx!.strokeStyle = color.ring;
      ctx!.lineWidth = 1;
      ctx!.stroke();
      if (r > 22) {
        ctx!.fillStyle = color.label;
        ctx!.font = `${focus === i ? 13 : 10}px ui-monospace, monospace`;
        ctx!.textAlign = 'center';
        ctx!.fillText(`${c.name} · ${c.count}`, x, y - r - 5);
      }
    });
    ctx!.textAlign = 'start';
    const zoom = Math.sqrt(view.k);
    for (const s of stars) {
      const [x, y] = toScreen(s.x, s.y);
      if (x < -10 || y < -10 || x > W + 10 || y > H + 10) continue;
      const dim = !(focus === -1 || focus === s.cluster);
      const r = Math.max(0.8, s.s * zoom * (s === hover ? 1.8 : 1));
      ctx!.fillStyle = family(clusters[s.cluster].slug);
      // Os muito estrelados (≥ 10 mil) brilham: um halo à volta.
      if (s.repo.stars >= 10_000 && !dim) {
        ctx!.globalAlpha = 0.16;
        ctx!.beginPath();
        ctx!.arc(x, y, r * 2.3, 0, Math.PI * 2);
        ctx!.fill();
      }
      ctx!.globalAlpha = dim ? 0.15 : s === hover ? 1 : 0.85;
      ctx!.beginPath();
      ctx!.arc(x, y, r, 0, Math.PI * 2);
      ctx!.fill();
    }
    // Legenda do tamanho, à escala atual (muda com a aproximação).
    ctx!.globalAlpha = 1;
    ctx!.font = '10px ui-monospace, monospace';
    ctx!.textAlign = 'start';
    let lx = 12;
    const ly = H - 14;
    ctx!.fillStyle = color.label;
    ctx!.fillText(figure.dataset.legend ?? '', lx, ly - 16);
    for (const n of LEGEND) {
      const r = starSize(n, maxStars) * zoom;
      ctx!.fillStyle = color.label;
      ctx!.beginPath();
      ctx!.arc(lx + r, ly, r, 0, Math.PI * 2);
      ctx!.fill();
      const label = `${compact.format(n)}★`;
      ctx!.fillText(label, lx + 2 * r + 4, ly + 3.5);
      lx += 2 * r + 12 + ctx!.measureText(label).width;
    }
    // Aproximado: os nomes dos mais estrelados do aglomerado.
    if (focus !== -1) {
      ctx!.globalAlpha = 1;
      ctx!.fillStyle = color.text;
      ctx!.font = '11px ui-monospace, monospace';
      const top = stars.filter((s) => s.cluster === focus).sort((a, b) => b.repo.stars - a.repo.stars).slice(0, 8);
      for (const s of top) {
        const [x, y] = toScreen(s.x, s.y);
        ctx!.fillText(s.repo.name.split('/').pop() ?? s.repo.name, x + 7, y + 4);
      }
    }
    ctx!.globalAlpha = 1;
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = figure.clientWidth;
    H = Math.round(Math.min(Math.max(W * 0.62, 300), 600));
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
      const t = Math.max(0, Math.min(1, (now - start) / 450));
      const e = ease(t);
      view = { cx: from.cx + (target.cx - from.cx) * e, cy: from.cy + (target.cy - from.cy) * e, k: from.k * (target.k / from.k) ** e };
      draw();
      if (t < 1) anim = requestAnimationFrame(tick);
    };
    anim = requestAnimationFrame(tick);
  }

  // Filtro da lista: os botões que a página já tem.
  const chip = (slug: string) => document.querySelector<HTMLButtonElement>(`.catalog-filters .filter-chip[data-cat="${CSS.escape(slug)}"]`);
  function focusCluster(i: number) {
    focus = i;
    reset.hidden = i === -1;
    animateTo(i === -1 ? fitAll() : zoomFor(clusters[i]));
    chip(i === -1 ? '*' : clusters[i].slug)?.click();
  }
  reset.addEventListener('click', () => focusCluster(-1));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && focus !== -1) focusCluster(-1); });

  const at = (e: PointerEvent | MouseEvent) => {
    const r = canvas.getBoundingClientRect();
    return toWorld(e.clientX - r.left, e.clientY - r.top);
  };
  canvas.addEventListener('pointermove', (e) => {
    const [x, y] = at(e);
    const s = nearestStar(stars.filter((st) => focus === -1 || st.cluster === focus), x, y, 7 / view.k) as Star | null;
    if (s !== hover) { hover = s; draw(); }
    canvas.style.cursor = s || clusterAt(clusters, x, y) !== -1 ? 'pointer' : 'default';
    if (!s) { tip.hidden = true; return; }
    tip.textContent = `${s.repo.name} ★ ${opts.fmt(s.repo.stars)}${s.repo.desc ? ` — ${s.repo.desc.slice(0, 110)}` : ''}`;
    tip.hidden = false;
    const [px, py] = toScreen(s.x, s.y);
    tip.style.left = `${Math.min(Math.max(8, px - 130), W - 268)}px`;
    tip.style.top = `${py + 14}px`;
  });
  canvas.addEventListener('pointerleave', () => { hover = null; tip.hidden = true; draw(); });
  canvas.addEventListener('click', (e) => {
    const [x, y] = at(e);
    if (hover && focus !== -1) { window.open(hover.repo.url, '_blank', 'noopener,noreferrer'); return; }
    const i = clusterAt(clusters, x, y);
    if (i !== -1 && i !== focus) focusCluster(i);
    else if (hover) window.open(hover.repo.url, '_blank', 'noopener,noreferrer');
  });

  new ResizeObserver(resize).observe(figure);
  resize();
  return { stars: stars.length, clusters: clusters.length };
}
