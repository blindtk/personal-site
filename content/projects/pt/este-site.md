---
title: 'Este site'
description: 'Site estático no Cloudflare Pages, seguro por desenho: CSP rigorosa e sem trackers.'
tags: ['astro', 'typescript', 'cloudflare']
order: 1
---

### Astro, sem framework no browser

As páginas são geradas no build e leem-se sem JavaScript. Todas carregam
quatro scripts pequenos, o do menu, o das animações, o das métricas e o do
Raio-X, e as páginas interativas têm os seus (as cenas 3D usam three.js), sem
React, Vue ou outro runtime de hidratação.

Não foi só por performance. Sem um framework a injetar estilos ou scripts
inline, a Content-Security-Policy pode ficar em `script-src 'self'` e
`style-src 'self'`, sem `'unsafe-inline'` e com um único hash, o do bloco de
dados JSON-LD. Experimentei primeiro o contrário, com um hash SHA-256 por cada
script e estilo inline, mas o número de hashes crescia com o número de páginas e ao fim de umas
dezenas a CSP já passava dos 2000 caracteres que o Cloudflare Pages aceita por
linha de cabeçalho. Tirar o código inline resolveu o problema na origem.

### Conteúdo separado do código, nas duas línguas

Os textos vivem em Markdown e JSON, fora do código, e as páginas em português
e em inglês saem dos mesmos componentes. Assim nenhuma lógica é escrita duas
vezes, e uma página nunca existe só numa das línguas.
