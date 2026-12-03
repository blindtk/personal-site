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
  const color = { bg: v('--bg'), ring: v('--border'), label: v('--muted'), text: v('--text'), sec: v('--accent'), ai: v('--accent-2'), other: v('--accent-3') };
  const family = (slug: string) => (slug.startsWith('security') ? color.sec : /^(ai|agent)/.test(slug) ? color.ai : color.other);

  let W = 0;
  let H = 0;
  let dpr = 1;
  // Margens da vista geral; a de baixo é da legenda do tamanho, que assim
  // não fica sobre as estrelas.
  const PAD_TOP = 10;
  const PAD_BOTTOM = 46;
  // Vista: centro (cx, cy) em unidades do layout e escala em px/unidade.
  const fitAll = () => {
    const w = bounds.maxX - bounds.minX;
    const h = bounds.maxY - bounds.minY;
    const k = Math.min((W - 16) / w, (H - PAD_TOP - PAD_BOTTOM) / h);
    // Centrado na faixa entre as margens (deslocado da do canvas).
    return { cx: (bounds.minX + bounds.maxX) / 2, cy: (bounds.minY + bounds.maxY) / 2 - (PAD_TOP - PAD_BOTTOM) / 2 / k, k };
  };
  // Texto com contorno da cor do fundo: legível por cima das estrelas.
  const halo = (text: string, x: number, y: number) => {
    ctx!.lineJoin = 'round';
    ctx!.lineWidth = 3.5;
    ctx!.strokeStyle = color.bg;
    ctx!.strokeText(text, x, y);
    ctx!.fillText(text, x, y);
  };
  // Corta com reticências até caber em `max` px.
  const fit = (text: string, max: number) => {
    if (ctx!.measureText(text).width <= max) return text;
    let t = text;
    while (t.length > 1 && ctx!.measureText(`${t}…`).width > max) t = t.slice(0, -1);
    return `${t.trimEnd()}…`;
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
    });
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
    // Nomes dos aglomerados, depois das estrelas e com contorno, para se
    // lerem por cima delas. Vista geral: dentro do próprio aglomerado (nome
    // e contagem em duas linhas), cortado ao diâmetro; os pequenos demais
    // ficam sem nome e leem-se ao tocar. Aproximado: só o do foco, por cima
    // (ou por baixo) do círculo, longe do botão de voltar.
    type Box = [number, number, number, number];
    const boxes: Box[] = [];
    if (!reset.hidden) boxes.push([reset.offsetLeft - 4, reset.offsetTop - 4, reset.offsetLeft + reset.offsetWidth + 4, reset.offsetTop + reset.offsetHeight + 4]);
    const free = (b: Box) => boxes.every(([x0, y0, x1, y1]) => b[2] < x0 || b[0] > x1 || b[3] < y0 || b[1] > y1);
    // Sem o prefixo da família ("Security · …"): a cor já o diz.
    const short = (name: string) => name.replace(/^[^·]+·\s*/, '');
    // Até duas linhas de `max` px; o resto, cortado com reticências.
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
        ctx!.font = '600 11px ui-monospace, monospace';
        const name = wrap(short(c.name), r * 1.9);
        if (name[0].endsWith('…') && name[0].length < 5) continue;
        const top = y + 4 - (name.length * 13) / 2;
        ctx!.fillStyle = color.text;
        name.forEach((line, k) => halo(line, x, top + k * 13));
        ctx!.font = '10px ui-monospace, monospace';
        ctx!.fillStyle = color.label;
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
      // Por cima do círculo; senão por baixo; senão à direita do botão de
      // voltar; em último caso, logo abaixo dele.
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
    // Legenda do tamanho, à escala atual (muda com a aproximação).
    ctx!.globalAlpha = 1;
    ctx!.font = '10px ui-monospace, monospace';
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
    // Aproximado: os nomes dos mais estrelados do aglomerado.
    if (focus !== -1) {
      ctx!.globalAlpha = 1;
      ctx!.fillStyle = color.text;
      ctx!.font = '11px ui-monospace, monospace';
      // Os mais estrelados primeiro; quem não tem espaço livre fica de fora.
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
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = figure.clientWidth;
    // Em ecrãs estreitos, mais alto que largo: os aglomerados ficam maiores
    // e os nomes têm onde caber.
    H = Math.round(Math.min(Math.max(W * (W < 600 ? 1.15 : 0.62), 300), 600));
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
