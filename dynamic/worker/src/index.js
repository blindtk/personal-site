// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Cloudflare Worker — backend das features de segurança do site (Bloco 3).
// Um só Worker, um só namespace KV (chaves com prefixo). Serve:
//   · /api/pwned-range         — relay k-anónimo do HIBP (cache 24h por prefixo)
//   · /api/ct                  — vigia CT: emissões de certificados p/ o domínio (cache 6h)
//   · /api/cf-stats            — estado da zona Cloudflare: pedidos/cache/Worker (cache 6h)
//   · /api/threat-intel        — repartição da firewall da zona acumulada a 7d (cache 6h)
//   · /api/vitals (GET)        — Core Web Vitals p75 (RUM, 7d)
//   · /api/vitals (POST)       — beacon RUM first-party (agregados, sem PII)
//   · /api/mirror              — o que o servidor vê deste pedido (sem guardar nada)
//   · /api/radar               — Radar: alertas e notícias de ciber por RSS (recolhidos pelo cron)
//   · /api/radar-attacks       — pares origem→alvo de ataques L7 na última hora (Cloudflare Radar, global)
//   · /api/intel               — resumo agregado do honeypot externo (history.json, recolhido pelo cron)
//   · /api/health
// O honeypot (paths-isco, lista de IPs, mapa e ticker SOC) saiu deste
// Worker — ADR 0022: o sensor é agora só o honeypot externo
// (honeypot-vps-infra). `purgeLegacyHoneypotKeys` apaga do KV o que ele
// deixou. Ver README.md para deploy (routes no domínio) e secrets.

import { mergeFirewall7d } from './lib/firewall.js';
import { normalizeVitals, vitalsStats } from './lib/vitals.js';
import { vitalsDayKey } from './lib/vitals-counter.js';
import { nextState, clientHash, dailySalt } from './lib/ratelimit.js';
import { underCap } from './lib/kvcap.js';
import { normalizePrefix, fetchRange } from './lib/pwned.js';
import { fetchCtWatch } from './lib/ct.js';
import { fetchCfStats } from './lib/cf-analytics.js';
import { fetchRadarAttacks } from './lib/radar-attacks.js';
import { serverView } from './lib/mirror.js';
import { collectRadar } from './lib/radar-feed.js';
import { fetchIntelSummary } from './lib/intel.js';
import { edgeCache, edgeKey, edgeGetJSON, edgePutJSON } from './lib/edgecache.js';

// A classe do Durable Object tem de sair do módulo principal (wrangler.toml).
export { VitalsCounter } from './lib/vitals-counter.js';

const HOUR_MS = 3600_000;
const DAY_MS = 86400_000;

// Timeout para fetches a montante (relay do HIBP em /api/pwned-range) — não
// deixar um alvo lento pendurar o pedido.
const UPSTREAM_TIMEOUT_MS = 5000;

// RUM de Core Web Vitals: corpo minúsculo (4 números). Só agregados; ver
// lib/vitals.js. O histograma e o teto diário de amostras vivem no Durable
// Object VITALS (lib/vitals-counter.js), que os atualiza de forma atómica e
// não gasta o orçamento de escritas do KV.
const VITALS_MAX_BODY = 2 * 1024;

// ---------- helpers de tempo/KV ----------

const dayKey = (ms) => `d:${new Date(ms).toISOString().slice(0, 10)}`; // d:2026-07-15

async function getJSON(env, key, dflt = null) {
  return (await env.KV.get(key, 'json')) ?? dflt;
}

/**
 * Chaves que o honeypot interno deixou no KV (ADR 0022). `iplist` tem IPs de
 * origem publicados (ADR 0020) — dados pessoais que deixam de ter razão para
 * existir; `recent`/`meta` não tinham TTL; as caches das rotas removidas
 * ficariam até ~1 dia em stale. `cache:threatintel` é a cache antiga de
 * /api/threat-intel, que ainda trazia `ips` — a rota passou a usar outra
 * chave (THREAT_INTEL_CACHE), por isso nunca a serve. Os buckets h:/d: e os
 * contadores wcap: são anónimos e expiram sozinhos em ≤ 9 dias.
 *
 * Corre no cron: lê primeiro (leituras são baratas) e só apaga o que ainda
 * existe — depois da 1.ª limpeza, cada tick custa só estas leituras e
 * nenhuma escrita.
 */
const LEGACY_HONEYPOT_KEYS = [
  'iplist', 'recent', 'meta', 'cache:honeypot', 'cache:map', 'cache:ticker', 'cache:threatintel',
];

async function purgeLegacyHoneypotKeys(env) {
  const values = await Promise.all(LEGACY_HONEYPOT_KEYS.map((key) => env.KV.get(key)));
  const stale = LEGACY_HONEYPOT_KEYS.filter((_, i) => values[i] !== null);
  await Promise.all(stale.map((key) => env.KV.delete(key)));
}

// Chaves (KV e Cache API) de /api/threat-intel. Novas de propósito: as
// antigas (`cache:threatintel`, `threatintel`) podem ter uma resposta de
// antes do ADR 0022, com IPs, ainda dentro do TTL — com chaves novas, o
// primeiro pedido depois do deploy já não a pode servir, sem esperar pelo
// cron nem pela expiração da Cache API.
const THREAT_INTEL_CACHE = { kv: 'cache:firewall7d', edge: 'firewall7d' };

// ---------- Cloudflare Radar: ataques L7 na última hora (global) ----------

// O cron escreve, a rota só lê — nenhum pedido de visitante chega ao Radar
// nem escreve no KV. TTL de 3h: se o cron deixar de conseguir dados (Radar em
// baixo, token sem permissão), a "última hora" não fica a ser servida para
// sempre — a chave expira e a rota passa a dizer { ok: false }.
const RADAR_ATTACKS_KEY = 'radar:attacks';
const RADAR_ATTACKS_TTL_SEC = 3 * 3600;

/**
 * Um tick do cron: pede a última hora ao Radar e grava-a (1 escrita, ~48/dia
 * — a janela anda 30 min por tick, por isso há sempre dados novos). Sem
 * permissão (401/403) ou sem token, grava `{ ok: false }` uma vez — ticks
 * seguintes com o mesmo erro só leem — para a página dizer porquê em vez de
 * mostrar dados velhos. Erros transitórios (5xx, resposta vazia ou inválida)
 * só se registam: fica o último valor bom até expirar.
 */
async function refreshRadarAttacks(env) {
  const result = await fetchRadarAttacks(env);
  if (result.ok) {
    await env.KV.put(RADAR_ATTACKS_KEY, JSON.stringify(result), { expirationTtl: RADAR_ATTACKS_TTL_SEC });
    return;
  }
  if (result.error === 'forbidden' || result.error === 'not_configured') {
    console.error('radar_attacks_forbidden', result.error, 'CF_API_TOKEN needs Account > Radar > Read');
    const prev = await getJSON(env, RADAR_ATTACKS_KEY);
    if (prev?.ok === false && prev.error === result.error) return;
    await env.KV.put(RADAR_ATTACKS_KEY, JSON.stringify({ ok: false, error: result.error }), {
      expirationTtl: RADAR_ATTACKS_TTL_SEC,
    });
    return;
  }
  console.error('radar_attacks_fetch_failed', result.error);
}

// ---------- Radar (alertas e notícias por RSS) ----------

// Documento do Radar no KV. Só o cron o escreve; a rota pública só o lê —
// nunca vai buscar feeds no pedido de um visitante.
const RADAR_KEY = 'radar:feed';

// Cron próprio do Radar (wrangler.toml): de 6 em 6 horas (4 escritas/dia), ao
// minuto 13 para não coincidir com os ticks de :00/:30 do cron das caches.
// Numa invocação à parte, com os seus próprios 10 ms de CPU do plano Free — o
// feed do CNCS (~1,7 MB) é o trabalho mais caro do Worker. Alertas e notícias
// com até 6 h de atraso chegam para um radar; tem de bater certo, carácter a
// carácter, com a entrada em `crons`.
const RADAR_CRON = '13 */6 * * *';
const RADAR_EMPTY = { generated: null, sources: [], items: [] };

/**
 * Recolhe todas as fontes (lib/radar-feed.js, em paralelo e com timeout por
 * fonte) e guarda o resultado. O documento anterior entra para uma fonte em
 * baixo manter os itens que tinha. Expira em 7 dias: se o cron parar, o
 * Radar acaba por ficar vazio em vez de mostrar notícias velhas como novas.
 */
async function refreshRadar(env, now = Date.now()) {
  const prev = await getJSON(env, RADAR_KEY);
  const doc = await collectRadar(undefined, { now, prev });
  await env.KV.put(RADAR_KEY, JSON.stringify(doc), { expirationTtl: 7 * 86400 });
}

// ---------- Resumo do honeypot externo (history.json) ----------

// O cron escreve, a rota só lê. TTL de 3 dias: se o sensor ou a recolha
// pararem, o painel deixa de ter dados em vez de mostrar um dia antigo.
const INTEL_KEY = 'intel:summary';
const INTEL_TTL_SEC = 3 * 86400;
// O arquivo é diário e o sensor reescreve o dia corrente a cada execução:
// recolher de 6 em 6 horas chega (4 escritas/dia). Corre no tick de */30,
// que primeiro lê o que está guardado e só vai buscar quando já passou o
// intervalo — os outros ~44 ticks do dia custam uma leitura e nada mais.
const INTEL_REFRESH_MS = 6 * 3600_000;

async function refreshIntel(env, now = Date.now()) {
  const prev = await getJSON(env, INTEL_KEY);
  const fetched = Date.parse(prev?.fetched ?? '');
  if (prev?.ok === true && Number.isFinite(fetched) && now - fetched < INTEL_REFRESH_MS) return;
  const result = await fetchIntelSummary({ now });
  if (!result.ok) {
    // Fica o último resumo bom até expirar; o motivo vai só para os logs.
    console.error('intel_fetch_failed', result.error);
    return;
  }
  await env.KV.put(INTEL_KEY, JSON.stringify(result), { expirationTtl: INTEL_TTL_SEC });
}

// ---------- Core Web Vitals (RUM): escrita/leitura ----------

const vitalsStub = (env) => env.VITALS.get(env.VITALS.idFromName('global'));

/**
 * Acumula uma amostra de Web Vitals já normalizada no histograma diário (no
 * Durable Object, que também aplica o teto de amostras/dia). Só agregados —
 * nenhum valor individual, IP ou UA é persistido. Lança se o DO falhar; o
 * chamador regista e responde 204 na mesma.
 */
async function recordVitals(env, sample, now) {
  const res = await vitalsStub(env).fetch('https://vitals.internal/record', {
    method: 'POST',
    body: JSON.stringify({ sample, now }),
  });
  if (!res.ok) throw new Error(`vitals_do_${res.status}`);
}

/**
 * Lê os 7 histogramas diários de Web Vitals (hoje primeiro). Do Durable
 * Object; se este falhar (ou o binding faltar), cai para as chaves `vit:<dia>`
 * do KV — onde os histogramas viviam antes do DO, e que expiram sozinhas em 9
 * dias — para a página não ficar vazia. Também preenche, durante a
 * transição, os dias que o DO ainda não tem.
 */
async function readVitalsBuckets(env, now) {
  let fromDo = [];
  try {
    const res = await vitalsStub(env).fetch(`https://vitals.internal/read?now=${now}`);
    if (!res.ok) throw new Error(`vitals_do_${res.status}`);
    fromDo = (await res.json()).buckets;
  } catch (err) {
    console.error('vitals_read_failed', err?.message ?? String(err));
  }
  return Promise.all(
    Array.from({ length: 7 }, (_, i) => fromDo[i] ?? getJSON(env, vitalsDayKey(now - i * DAY_MS))),
  );
}

// ---------- Firewall Cloudflare: acumulação diária (24h → 7d) ----------

const fwDayKey = (ms) => `fw:${new Date(ms).toISOString().slice(0, 10)}`; // fw:2026-07-24

/**
 * Fotografa a repartição de firewall das últimas 24h (já calculada em
 * `stats.zone` pelo cf-analytics) num snapshot diário no KV. Como o dataset
 * cru só tem 24h no Free, é assim que se acumula uma janela de 7 dias (a
 * "fase 2" registada no PLAN.md). Contadores por ação/origem, por país×ação
 * (ação mais comum vinda de cada país, nesse dia) e por rede (ASN, do
 * `firewallDetailBreakdown`) — nunca IP.
 */
async function snapshotFirewall(env, stats) {
  const zone = stats?.zone;
  const fetchedAt = Number(stats?.fetchedAt);
  if (!zone || !Number.isFinite(fetchedAt)) return;
  // Idempotente por fetch: o cron passa aqui em todos os ticks, mas só grava
  // quando `stats` é mais recente do que a fotografia do dia — quem quer que
  // tenha refrescado `cache:cfstats` (cron, ?refresh=1 ou um GET com
  // stale-while-revalidate). O dia é o do fetch, não o do tick: um fetch das
  // 23:50 visto num tick das 00:00 não duplica as mesmas 24h no dia seguinte.
  const key = fwDayKey(fetchedAt);
  const prev = await getJSON(env, key);
  if (Number(prev?.fetchedAt) >= fetchedAt) return;
  const toMap = (list) => Object.fromEntries((Array.isArray(list) ? list : []).map((r) => [r.key, r.count]));
  const byCountry = Object.fromEntries(
    (Array.isArray(zone.firewallByCountry) ? zone.firewallByCountry : [])
      .filter((r) => r?.country && r?.action)
      .map((r) => [r.country, { action: r.action, count: r.count }]),
  );
  const snap = {
    fetchedAt,
    byAction: toMap(zone.firewallByAction),
    bySource: toMap(zone.firewallBySource),
    byCountry,
    byAsn: toMap(zone.firewallByAsn),
  };
  if (
    Object.keys(snap.byAction).length === 0 &&
    Object.keys(snap.bySource).length === 0 &&
    Object.keys(snap.byCountry).length === 0 &&
    Object.keys(snap.byAsn).length === 0
  ) return;
  await env.KV.put(key, JSON.stringify(snap), { expirationTtl: 8 * 86400 });
}

/**
 * Lê os snapshots de firewall dos últimos 7 dias e funde-os (`mergeFirewall7d`,
 * lib/firewall.js — pura e testável) em tops por ação/origem/rede/país MAIS
 * a série diária crua que alimenta o dashboard "Mitigação por dia".
 */
async function readFirewall7d(env, now) {
  const dates = Array.from({ length: 7 }, (_, i) => new Date(now - i * DAY_MS).toISOString().slice(0, 10));
  const snaps = await Promise.all(dates.map((date) => getJSON(env, `fw:${date}`)));
  return mergeFirewall7d(dates.map((date, i) => ({ date, snap: snaps[i] })));
}

// ---------- caching de leitura ----------

// Cache de leitura com stale-while-revalidate: um valor expirado ainda é
// servido de imediato enquanto um único refresh corre em background
// (ctx.waitUntil) — evita a debandada de N fetches concorrentes ao upstream
// (NVD/KEV têm rate limit) quando a cache expira com tráfego.
//
// Cada refresh é uma ESCRITA no KV — e as rotas públicas sem rate limit
// (na altura /api/honeypot e /api/map com TTL de 60s, hoje /api/vitals com
// 120s) deixavam o ritmo dessas escritas nas mãos de qualquer visitante
// anónimo: 3 pedidos por minuto chegavam para ~3.500 puts/dia, muito acima do teto de ~1.000/dia
// da conta (auditoria de segurança 2026-09-25, achado de severidade média).
// Por isso os refresh vindos de pedidos passam pelo orçamento diário
// CACHE_WRITE_CAP; esgotado, serve-se o valor stale (sem recalcular) ou, sem
// stale, o valor calculado sem o persistir. O cron (`scheduled`) passa
// `{ capped: false }`: o ritmo dele é fixo (a cada 30 min) e já está contado
// no orçamento. A cópia no KV vive STALE_GRACE_SEC além do exp lógico, para
// haver sempre stale que servir enquanto o orçamento do dia está esgotado.
const STALE_GRACE_SEC = 86400;

// Orçamento diário (em escritas) dos refresh de cache vindos de pedidos. Cada
// refresh aceite custa 2 (valor + contador). Soma dos orçamentos diários do
// Worker: cache 80 + refresh manual 40 + cron (~16:
// ct/cfstats/fw/threatintel; a limpeza do honeypot antigo só escreve uma
// vez) + Radar RSS (4: 1 put de 6 em 6 h) + ataques da Cloudflare Radar (48:
// 1 put por tick) ≈ 190 — abaixo das ~1.000/dia da conta, com margem para a
// ultrapassagem que pedidos concorrentes conseguem (underCap não é atómico,
// ver lib/kvcap.js).
// O rate limiter já não entra nesta conta: vive na Cache API (ver rateLimit).
const CACHE_WRITE_CAP = { windowMs: DAY_MS, max: 80 };

/**
 * Consome `cost` escritas do orçamento diário `prefix` (contador em
 * `<prefix>:d:<dia>`). Devolve true se cabe (e já registou o consumo — essa
 * é uma das `cost` escritas); false se o orçamento do dia está esgotado, sem
 * escrever nada.
 */
async function consumeWriteBudget(env, prefix, cap, cost, now = Date.now()) {
  const capKey = `${prefix}:${dayKey(now)}`;
  const { allowed, state } = underCap(await getJSON(env, capKey), { now, cost, ...cap });
  if (allowed) {
    await env.KV.put(capKey, JSON.stringify(state), { expirationTtl: Math.ceil(cap.windowMs / 1000) + 60 });
  }
  return allowed;
}

async function cached(env, ctx, key, ttlSec, producer, { capped = true } = {}) {
  const now = Date.now();
  const hit = await getJSON(env, key);
  if (hit && hit.exp > now) return hit.data;
  const refresh = async () => {
    if (capped && !(await consumeWriteBudget(env, 'cachecap', CACHE_WRITE_CAP, 2))) {
      console.error('cache_write_cap_exhausted', key);
      return hit ? hit.data : producer();
    }
    const data = await producer();
    await env.KV.put(key, JSON.stringify({ data, exp: Date.now() + ttlSec * 1000 }), {
      expirationTtl: ttlSec + STALE_GRACE_SEC,
    });
    return data;
  };
  if (hit && ctx) {
    ctx.waitUntil(refresh().catch((err) => console.error('cache_refresh_failed', key, err?.message ?? String(err))));
    return hit.data;
  }
  return refresh();
}

// ---------- rate limiting ----------

// Onde vive o estado por-cliente do rate limiter (auditoria de segurança
// 2026-09-25, não publicada, achado de severidade baixa):
//
// No KV, cada pedido aceite custava 2 escritas (estado + contador global) e
// o teto global contava 1 — as 300 "escritas"/dia de RATE_LIMIT_WRITE_CAP
// eram na verdade 600, e um único IP, sem sair dos limites por rota,
// passava das ~1.000 escritas/dia da conta em ~16 minutos (somando a cache
// do relay HIBP, que também escrevia no KV por prefixo novo). Por isso o
// estado passou para a Cache API do data center (lib/edgecache.js): zero
// escritas no KV, e portanto nenhum teto global a esgotar — o "falhar
// fechado para TODOS os visitantes" do ADR 0003 deixa de ser alcançável por
// um só cliente. O limite fica por data center, como na prática já era no
// KV (propagação eventual de ~60s entre colos, ver ADR 0003); uma entrada
// despejada antes do fim da janela só reinicia a contagem desse cliente.
//
// O KV continua como recurso (runtime sem Cache API — Node nos testes, ou um
// Worker com Cloudflare Access à frente, onde a Cache API não existe), com
// o teto global em ESCRITAS (2 por pedido aceite) e a falha FECHADA do achado
// A1 da revisão de segurança de 2026-07-29, não publicada: com o
// orçamento esgotado a rota devolve 429 a todos, sem escrever nada, em vez
// de deixar tudo passar com a janela congelada.
const RATE_LIMIT_WRITE_CAP = { windowMs: DAY_MS, max: 300 };
const RATE_LIMIT_WRITE_COST = 2;

// Cap global de escritas dos refresh manuais (/api/cf-stats?refresh=1) —
// o rate limit por cliente desta rota (3/10min) ainda permitia até 432
// escritas/dia por IP, quase metade do teto diário da conta SÓ NESTA ROTA.
// Global (não por-rota) por desenho, para cobrir sem esforço extra qualquer
// outra rota de refresh manual que venha a existir. Descoberto numa revisão
// de segurança (2026-07, ronda 4). Em escritas: cada refresh aceite custa 2
// (contador + cache:cfstats) — os mesmos 20 refresh/dia de antes.
const REFRESH_WRITE_CAP = { windowMs: DAY_MS, max: 40 };

async function rateLimit(env, request, route, { windowMs, max }) {
  if (!env.RATE_SALT) {
    // Falha de configuração silenciosa: sem o segredo, dailySalt cai no
    // fallback de dev ('rotate-me') — o rate limit continua a "funcionar",
    // só que com um salt público e previsível. Tem de ser ruidoso nos logs
    // do Worker (ver [observability] no wrangler.toml), não uma
    // degradação silenciosa.
    console.error('rate_salt_missing', route);
  }
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const salt = dailySalt(env.RATE_SALT);
  const id = await clientHash(ip, salt);
  const key = `rl:${route}:${id}`;
  const now = Date.now();

  const cache = edgeCache();
  if (cache) {
    try {
      const url = edgeKey(request.url, key);
      const { allowed, state, retryAfterSec } = nextState(await edgeGetJSON(cache, url), { now, windowMs, max });
      // Bloqueado ⇒ o estado não mudou — nada a guardar.
      if (allowed) await edgePutJSON(cache, url, state, (state.windowStart + windowMs - now) / 1000 + 1);
      return { allowed, retryAfterSec };
    } catch (err) {
      // Cache API em falha: segue para o caminho KV abaixo (com o seu teto
      // global e a falha fechada), em vez de rebentar a rota com um 502.
      console.error('ratelimit_edge_cache_failed', route, err?.message ?? String(err));
    }
  }

  const prev = await getJSON(env, key);
  const { allowed, state, retryAfterSec } = nextState(prev, { now, windowMs, max });
  // Bloqueado ⇒ o estado não mudou (nextState devolve a mesma contagem) —
  // não se gasta uma escrita KV por pedido recusado, senão martelar a rota
  // transformava cada 429 num put pago. O put só acontece quando conta E
  // quando o cap GLOBAL diário do próprio rate limiter ainda tem margem.
  if (allowed) {
    const capKey = `rlcap:${dayKey(now)}`;
    const capPrev = await getJSON(env, capKey);
    const { allowed: capAllowed, state: capState } = underCap(capPrev, {
      now, cost: RATE_LIMIT_WRITE_COST, ...RATE_LIMIT_WRITE_CAP,
    });
    if (!capAllowed) {
      // Orçamento de escrita do dia esgotado: falhar FECHADO (ver o
      // comentário de RATE_LIMIT_WRITE_CAP acima) em vez de deixar
      // `allowed: true` passar sem persistir estado — sem escrever nada,
      // exatamente como um 429 normal.
      console.error('ratelimit_write_cap_exhausted', route);
      const capRetrySec = Math.max(1, Math.ceil((capState.windowStart + RATE_LIMIT_WRITE_CAP.windowMs - now) / 1000));
      return { allowed: false, retryAfterSec: capRetrySec };
    }
    await Promise.all([
      env.KV.put(key, JSON.stringify(state), { expirationTtl: Math.ceil(windowMs / 1000) + 1 }),
      env.KV.put(capKey, JSON.stringify(capState), {
        expirationTtl: Math.ceil(RATE_LIMIT_WRITE_CAP.windowMs / 1000) + 60,
      }),
    ]);
  }
  return { allowed, retryAfterSec };
}

/**
 * Resposta JSON calculada por `compute` e guardada na Cache API do data
 * center durante `ttlSec` — à frente do KV, para que tráfego repetido nas
 * rotas públicas não custe nem leituras nem escritas no KV. Sem Cache API
 * (Node/testes), calcula sempre.
 */
async function edgeCached(request, key, ttlSec, compute) {
  const cache = edgeCache();
  if (!cache) return compute();
  const url = edgeKey(request.url, key);
  // A Cache API é best-effort: uma falha na leitura é um miss, e uma falha
  // na escrita não pode transformar uma resposta já calculada num 502.
  let hit = null;
  try {
    hit = await edgeGetJSON(cache, url);
  } catch (err) {
    console.error('edge_cache_read_failed', key, err?.message ?? String(err));
  }
  if (hit !== null) return hit;
  const data = await compute();
  try {
    await edgePutJSON(cache, url, data, ttlSec);
  } catch (err) {
    console.error('edge_cache_write_failed', key, err?.message ?? String(err));
  }
  return data;
}

// ---------- corpo do pedido com teto ----------

/**
 * Lê o corpo do pedido como texto, mas nunca mais de `maxBytes`. Devolve null
 * se o corpo passar do teto — sem o ler todo: recusa logo pelo Content-Length
 * declarado e, num corpo em streaming, cancela a leitura assim que o teto é
 * ultrapassado. `request.text()` sozinho puxava o corpo inteiro (um pedido de
 * vários MiB) antes de o teto de 2 KB ser sequer consultado.
 */
async function readBodyCapped(request, maxBytes) {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  const reader = request.body?.getReader?.();
  if (!reader) {
    // Sem stream (testes/runtimes sem body): o texto já está em memória.
    const text = await request.text();
    return new TextEncoder().encode(text).length > maxBytes ? null : text;
  }
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) { bytes.set(c, offset); offset += c.byteLength; }
  return new TextDecoder().decode(bytes);
}

// ---------- respostas ----------

// Cabeçalhos de segurança de TODAS as respostas do Worker. O _headers do
// Pages só cobre o conteúdo estático — as rotas servidas pelo Worker (API)
// respondem por si e, sem isto, saíam sem nosniff nem CSP (e o
// workflow Headers, que verifica a raiz do site, nunca o apanharia). A CSP
// 'none' é a prática padrão para endpoints JSON: mesmo com tudo sanitizado,
// garante que nada executa se um browser renderizar a resposta diretamente.
const RESPONSE_SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'",
  // Só o próprio site (mesma origem) pode incluir estas respostas em modo
  // no-cors; o /api/mirror leva o IP de quem pede.
  'cross-origin-resource-policy': 'same-origin',
  // O _headers do Pages cobre o conteúdo estático; sem isto, as respostas
  // da API do Worker saíam sem HSTS — inofensivo hoje (a
  // zona já força HTTPS), mas um scanner externo assinala a ausência, e
  // este é literalmente um site sobre cabeçalhos de segurança. Mesmo
  // max-age do _headers (2 anos), sem "preload" pelo mesmo motivo (ver lá).
  'strict-transport-security': 'max-age=63072000; includeSubDomains',
};

function corsHeaders(request, env) {
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const origin = request.headers.get('origin');
  const headers = { Vary: 'Origin' };
  if (origin && allowed.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, OPTIONS';
  }
  return headers;
}

function json(data, request, env, { status = 200, maxAge = 0, extra = {} } = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': maxAge > 0 ? `public, max-age=${maxAge}` : 'no-store',
      ...RESPONSE_SECURITY_HEADERS,
      ...corsHeaders(request, env),
      ...extra,
    },
  });
}

// ---------- router ----------

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    // Preflight CORS.
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: { ...RESPONSE_SECURITY_HEADERS, ...corsHeaders(request, env) },
      });
    }

    // Beacon de Core Web Vitals (RUM first-party). Único POST público do
    // Worker — defesa em camadas: Content-Type restrito (navigator.sendBeacon
    // envia text/plain por omissão), corpo minúsculo, rate limit por
    // cliente, cap global de escritas, e só agregados no KV. A resposta é
    // sempre 204 (aceite ou descartado — indistinguível).
    if (path === '/api/vitals' && request.method === 'POST') {
      const ctype = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
      if (ctype !== '' && ctype !== 'application/json' && ctype !== 'text/plain') {
        return json({ error: 'unsupported_media_type' }, request, env, { status: 415 });
      }
      // Fora do try/catch do router (este POST vem antes dele): uma falha do
      // rate limiter (KV/Cache API) tem de dar a mesma resposta uniforme de
      // qualquer beacon descartado, não uma exceção por tratar.
      let limit;
      try {
        limit = await rateLimit(env, request, 'vitals', { windowMs: 60_000, max: 30 });
      } catch (err) {
        console.error('vitals_ratelimit_failed', err?.message ?? String(err));
        return new Response(null, { status: 204, headers: RESPONSE_SECURITY_HEADERS });
      }
      const { allowed, retryAfterSec } = limit;
      if (!allowed) {
        return json({ error: 'rate_limited' }, request, env, {
          status: 429,
          extra: { 'retry-after': String(retryAfterSec) },
        });
      }
      let text;
      try {
        text = await readBodyCapped(request, VITALS_MAX_BODY);
      } catch {
        return new Response(null, { status: 204, headers: RESPONSE_SECURITY_HEADERS });
      }
      if (text === null) {
        return json({ error: 'payload_too_large' }, request, env, { status: 413 });
      }
      let sample;
      try {
        sample = normalizeVitals(JSON.parse(text));
      } catch {
        sample = null;
      }
      if (sample) {
        ctx.waitUntil(
          recordVitals(env, sample, Date.now()).catch((err) =>
            console.error('vitals_write_failed', err?.message ?? String(err)),
          ),
        );
      }
      return new Response(null, { status: 204, headers: RESPONSE_SECURITY_HEADERS });
    }

    if (request.method !== 'GET') {
      return json({ error: 'method_not_allowed' }, request, env, { status: 405 });
    }

    try {
      if (path === '/api/health') {
        return json({ ok: true, ts: Date.now() }, request, env);
      }

      // Relay k-anónimo do HIBP: o cliente só manda os 5 primeiros hex do
      // SHA-1 (a password nunca chega cá). Prefixo validado a ferro (5 hex) —
      // não é reutilizável para pedir mais nada. Rate limit por cliente (é
      // input do utilizador, não pode virar amplificador do HIBP) e cache 24h
      // por prefixo (dataset público). Nunca se regista o prefixo.
      if (path === '/api/pwned-range') {
        const prefix = normalizePrefix(url.searchParams.get('prefix'));
        if (!prefix) {
          return json({ error: 'invalid_prefix' }, request, env, { status: 400 });
        }
        const { allowed, retryAfterSec } = await rateLimit(env, request, 'pwned', {
          windowMs: 60_000,
          max: 20,
        });
        if (!allowed) {
          return json({ error: 'rate_limited' }, request, env, {
            status: 429,
            extra: { 'retry-after': String(retryAfterSec) },
          });
        }
        // Cache por prefixo na Cache API, não no KV (auditoria de segurança
        // 2026-09-25): o prefixo é escolhido pelo cliente, por isso cada
        // prefixo novo era uma escrita KV fora de qualquer teto — ~300/dia
        // a partir de um só IP dentro do rate limit.
        const data = await edgeCached(request, `pwned:${prefix}`, 86400, async () => ({
          suffixes: await fetchRange(prefix, { timeoutMs: UPSTREAM_TIMEOUT_MS }),
        }));
        return json(data, request, env, { maxAge: 3600 });
      }

      // Repartição da firewall da zona, acumulada a 7 dias a partir dos
      // snapshots diários do cron (fw:<dia>) — nunca IP. O nome da rota vem
      // de quando também servia os dashboards do honeypot (ADR 0022); as
      // páginas Cloudflare e Visão Geral continuam a lê-la por este nome.
      // Cache 6h no KV (aquecida no cron) e 5 min no data center.
      if (path === '/api/threat-intel') {
        const data = await edgeCached(request, THREAT_INTEL_CACHE.edge, 300, () =>
          cached(env, ctx, THREAT_INTEL_CACHE.kv, 6 * 3600, async () => ({
            firewall7d: await readFirewall7d(env, Date.now()),
          })),
        );
        return json(data, request, env, { maxAge: 300 });
      }

      // Core Web Vitals (RUM): p75 por métrica dos últimos 7 dias, dos
      // histogramas acumulados pelo beacon. Só agregados.
      if (path === '/api/vitals') {
        const data = await edgeCached(request, 'vitals', 120, () =>
          cached(env, ctx, 'cache:vitals', 120, async () =>
            vitalsStats(await readVitalsBuckets(env, Date.now())),
          ),
        );
        return json(data, request, env, { maxAge: 120 });
      }

      // Vigia CT: emissões de certificados para o próprio domínio, dos logs
      // públicos de Certificate Transparency (crt.sh). Sem input de
      // visitantes (a query é fixa — não é reutilizável como proxy), por
      // isso sem rate limit próprio: a cache de 6h com SWR já garante que
      // o crt.sh só é consultado de longe em longe.
      if (path === '/api/ct') {
        const data = await edgeCached(request, 'ct', 1800, () =>
          cached(env, ctx, 'cache:ct', 6 * 3600, () => fetchCtWatch(env)),
        );
        return json(data, request, env, { maxAge: 1800 });
      }

      // Estado da zona Cloudflare: pedidos/cache/ameaças da zona e
      // invocações/erros deste Worker, via GraphQL Analytics API (dados só
      // desta zona/conta — não é o Radar, que é global e anónimo). A cache
      // de 6h já limita a frequência com que se bate na API da Cloudflare;
      // o ?refresh=1 força um pedido novo antes disso — por aceitar input (o
      // parâmetro), leva rate limit apertado.
      if (path === '/api/cf-stats') {
        const refresh = url.searchParams.get('refresh') === '1';
        if (refresh) {
          const { allowed, retryAfterSec } = await rateLimit(env, request, 'cfstats', {
            windowMs: 10 * 60_000,
            max: 3,
          });
          if (!allowed) {
            return json({ error: 'rate_limited' }, request, env, {
              status: 429,
              extra: { 'retry-after': String(retryAfterSec) },
            });
          }
          // Cap global de refresh manuais (ver REFRESH_WRITE_CAP).
          if (!(await consumeWriteBudget(env, 'refreshcap', REFRESH_WRITE_CAP, 2))) {
            const data = await edgeCached(request, 'cfstats', 1800, () =>
              cached(env, ctx, 'cache:cfstats', 6 * 3600, () => fetchCfStats(env)),
            );
            return json(data, request, env, { maxAge: 1800 });
          }
          const data = await fetchCfStats(env);
          await env.KV.put('cache:cfstats', JSON.stringify({ data, exp: Date.now() + 6 * HOUR_MS }), {
            expirationTtl: 6 * 3600 + STALE_GRACE_SEC,
          });
          // A cópia do data center também passa a ser a fresca — senão os GET
          // normais seguintes neste colo continuavam a ver a antiga até 30 min.
          const cache = edgeCache();
          if (cache) {
            await edgePutJSON(cache, edgeKey(request.url, 'cfstats'), data, 1800).catch((err) =>
              console.error('edge_cache_write_failed', 'cfstats', err?.message ?? String(err)),
            );
          }
          return json(data, request, env);
        }
        const data = await edgeCached(request, 'cfstats', 1800, () =>
          cached(env, ctx, 'cache:cfstats', 6 * 3600, () => fetchCfStats(env)),
        );
        return json(data, request, env, { maxAge: 1800 });
      }

      // Ataques L7 na última hora, globais (Cloudflare Radar) — NÃO ataques a
      // este site. Só lê o que o cron gravou (refreshRadarAttacks): sem
      // input de visitante, sem fetch ao Radar, sem escrita no KV. Qualquer
      // falha (sem dados, token sem permissão) é só { ok: false } — o motivo
      // fica nos logs, não numa rota pública.
      if (path === '/api/radar-attacks') {
        const data = await edgeCached(request, 'radar-attacks', 300, async () => {
          const stored = await getJSON(env, RADAR_ATTACKS_KEY);
          return stored?.ok === true ? stored : { ok: false };
        });
        return json(data, request, env, { maxAge: 300 });
      }

      // Resumo do honeypot externo: só lê o que o cron gravou (refreshIntel).
      // Sem input de visitante, sem fetch ao sensor, sem escrita no KV — por
      // isso sem rate limit, como /api/radar. Só agregados; ver lib/intel.js.
      if (path === '/api/intel') {
        const data = await edgeCached(request, 'intel', 1800, async () => {
          const stored = await getJSON(env, INTEL_KEY);
          return stored?.ok === true ? stored : { ok: false };
        });
        return json(data, request, env, { maxAge: 1800 });
      }

      // Radar: alertas e notícias de cibersegurança, do documento que o cron
      // escreve no KV (nunca vai buscar feeds aqui). Sem input de visitante,
      // por isso sem rate limit, como /api/ct e /api/radar-attacks: o
      // rateLimit cai para o KV quando a Cache API falha, e aí cada pedido
      // gastaria 2 escritas do teto partilhado com /api/pwned-range e
      // /api/mirror. 30 min no data center à frente do KV (o cron só muda o
      // documento a cada 6 h).
      if (path === '/api/radar') {
        const data = await edgeCached(request, 'radar', 1800, async () =>
          (await getJSON(env, RADAR_KEY)) ?? RADAR_EMPTY,
        );
        return json(data, request, env, { maxAge: 1800 });
      }

      // Espelho: a "vista do servidor" deste mesmo pedido. Sem input de
      // visitante (não é proxy) e sem qualquer escrita de estado — só se lê
      // o que o pedido já trouxe. O IP é devolvido só a quem pediu e nunca
      // é guardado (ADR 0023). Rate limit leve na mesma, para não deixar a
      // rota ser martelada; a resposta é per-request, logo no-store (nunca
      // em cache partilhada — senão o IP de um visitante chegava a outro).
      if (path === '/api/mirror') {
        const { allowed, retryAfterSec } = await rateLimit(env, request, 'mirror', {
          windowMs: 60_000,
          max: 30,
        });
        if (!allowed) {
          return json({ error: 'rate_limited' }, request, env, {
            status: 429,
            extra: { 'retry-after': String(retryAfterSec) },
          });
        }
        const get = (name) => request.headers.get(name);
        return json(serverView(get, request.cf ?? {}), request, env);
      }
    } catch (err) {
      // Detalhe (stack) só nos logs do Worker — server-side. O cliente
      // recebe um erro genérico, sem stack, sem path interno, sem detalhes
      // do KV. `path` é seguro (não contém IP nem segredos).
      console.error('request_failed', path, err?.stack ?? err?.message ?? String(err));
      return json({ error: 'upstream_error' }, request, env, { status: 502 });
    }

    return json({ error: 'not_found' }, request, env, { status: 404 });
  },

  // Crons (ver wrangler.toml). O do Radar (RADAR_CRON) só recolhe os feeds.
  // O de */30 aquece as caches para que a 1.ª visita após expirar não pague a
  // latência do upstream, e limpa o que o honeypot interno deixou no KV (ADR
  // 0022 — só escreve enquanto houver o que apagar).
  async scheduled(event, env, ctx) {
    if (event?.cron === RADAR_CRON) {
      ctx.waitUntil(
        refreshRadar(env).catch((err) => console.error('radar_refresh_failed', err?.message ?? String(err))),
      );
      return;
    }
    ctx.waitUntil(
      (async () => {
        await purgeLegacyHoneypotKeys(env).catch((err) =>
          console.error('legacy_honeypot_purge_failed', err?.message ?? String(err)),
        );

        await Promise.all([
          cached(env, ctx, 'cache:ct', 6 * 3600, () => fetchCtWatch(env), { capped: false }).catch(() => {}),
          // Estado da Cloudflare + snapshot diário da firewall (acumula 7d). O
          // snapshot NÃO vive no producer do cached(): `cache:cfstats` também é
          // refrescado por pedidos (?refresh=1 e GET com stale-while-revalidate)
          // e então o producer do cron nem corre. Em vez disso, cada tick
          // fotografa o que a cache tiver de mais recente — snapshotFirewall é
          // idempotente por fetch, por isso um tick sem dados novos custa só
          // uma leitura e nenhuma escrita.
          cached(env, ctx, 'cache:cfstats', 6 * 3600, () => fetchCfStats(env), { capped: false })
            .then((stats) => snapshotFirewall(env, stats))
            .catch(() => {}),
          // Firewall 7d: aquece-se aqui para as visitas caírem sempre em
          // cache (TTL 6h, ver a rota /api/threat-intel).
          cached(env, ctx, THREAT_INTEL_CACHE.kv, 6 * 3600, async () => ({
            firewall7d: await readFirewall7d(env, Date.now()),
          }), { capped: false }).catch(() => {}),
          // Ataques da Cloudflare Radar (globo): isolado como os outros — uma falha aqui (rede,
          // token sem permissão) nunca impede os painéis acima de aquecer.
          refreshRadarAttacks(env).catch((err) =>
            console.error('radar_attacks_refresh_failed', err?.message ?? String(err)),
          ),
          // Resumo do honeypot externo: um ficheiro de poucos KB, de 6 em 6 h.
          refreshIntel(env).catch((err) => console.error('intel_refresh_failed', err?.message ?? String(err))),
          // O Radar (feeds RSS) NÃO é recolhido aqui, nem quando ainda não há
          // documento: o parse do CNCS (~1,7 MB) somado a estes aquecimentos
          // arriscava passar os 10 ms de CPU do plano Free numa só invocação. Sem
          // documento, /api/radar serve RADAR_EMPTY até ao próximo RADAR_CRON.
        ]);
      })(),
    );
  },
};

