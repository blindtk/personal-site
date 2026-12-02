// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Um pedido por URL e por página: vários módulos da mesma página (ex.: o
// Arranque verificado e a faixa de prova da home) pedem o mesmo JSON ao
// Worker, mas só sai um pedido. O módulo é partilhado pelo bundler, por isso
// a cache vive enquanto a página viver. Falhas não ficam em cache.
const cache = new Map();

export function fetchJsonOnce(url) {
  if (!cache.has(url)) {
    const p = fetch(url, { headers: { accept: 'application/json' } }).then((res) => {
      if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) {
        throw new Error(`HTTP ${res.status}`);
      }
      return res.json();
    });
    p.catch(() => cache.delete(url));
    cache.set(url, p);
  }
  return cache.get(url);
}
