// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// RUM (Real User Monitoring) for Core Web Vitals — pure, testable logic. It
// receives {lcp,cls,inp,ttfb} samples from real visitors (measured in the
// browser with PerformanceObserver, see static/public/js/vitals.js) and
// accumulates them into daily HISTOGRAMS (in the VITALS Durable Object). It
// never stores the individual sample, nor the IP, User-Agent or URL — only
// the count per bucket. The p75 (the percentile Google uses to rate Web
// Vitals) comes out of the accumulated histogram.
//
// First-party: unlike Cloudflare's RUM beacon (a third-party script), this
// respects the strict CSP and the site's "no trackers" rule — it's the
// project's own code and only produces aggregates.

export const VITALS_METRICS = ['lcp', 'cls', 'inp', 'ttfb'];

// Official Core Web Vitals thresholds (good / needs-improvement / poor), at
// p75. CLS is unitless; the rest in ms. TTFB is diagnostic (not a "core"
// CWV, but it explains LCP) — thresholds from the web.dev docs.
export const VITALS_THRESHOLDS = {
  lcp: { good: 2500, poor: 4000 },
  cls: { good: 0.1, poor: 0.25 },
  inp: { good: 200, poor: 500 },
  ttfb: { good: 800, poor: 1800 },
};

// Upper edge of each histogram bucket (value ≤ edge falls into the bucket).
// An extra "overflow" bucket (index = length) catches everything above the
// last edge.
export const VITALS_BUCKETS = {
  lcp: [1000, 1500, 2000, 2500, 3000, 3500, 4000, 5000, 6000, 8000],
  cls: [0.02, 0.05, 0.1, 0.15, 0.2, 0.25, 0.35, 0.5, 0.75, 1],
  inp: [50, 100, 150, 200, 300, 400, 500, 700, 1000, 1500],
  ttfb: [100, 200, 400, 600, 800, 1200, 1800, 2500, 4000, 6000],
};

// Accepted range per metric — rejects forged/absurd values before they
// enter the histogram. (LCP/INP/TTFB in ms; CLS unitless.)
const RANGES = {
  lcp: [0, 120000],
  cls: [0, 100],
  inp: [0, 120000],
  ttfb: [0, 120000],
};

/**
 * Validates a raw beacon sample → { lcp?, cls?, inp?, ttfb? } with only the
 * valid fields, or null if none is valid. Never throws.
 */
export function normalizeVitals(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  let any = false;
  for (const m of VITALS_METRICS) {
    const v = Number(raw[m]);
    if (Number.isFinite(v) && v >= RANGES[m][0] && v <= RANGES[m][1]) {
      out[m] = v;
      any = true;
    }
  }
  return any ? out : null;
}

/** Empty daily histogram: an array of counts (buckets+1) per metric. */
export function emptyVitalsBucket() {
  const b = { count: 0 };
  for (const m of VITALS_METRICS) b[m] = new Array(VITALS_BUCKETS[m].length + 1).fill(0);
  return b;
}

function bucketIndex(value, edges) {
  for (let i = 0; i < edges.length; i++) if (value <= edges[i]) return i;
  return edges.length; // overflow
}

/** Counts an (already normalised) sample in the daily histogram. */
export function addVitals(bucket, sample) {
  let counted = false;
  for (const m of VITALS_METRICS) {
    if (typeof sample?.[m] === 'number') {
      const idx = bucketIndex(sample[m], VITALS_BUCKETS[m]);
      if (!Array.isArray(bucket[m])) bucket[m] = new Array(VITALS_BUCKETS[m].length + 1).fill(0);
      bucket[m][idx] = (bucket[m][idx] ?? 0) + 1;
      counted = true;
    }
  }
  if (counted) bucket.count = (bucket.count ?? 0) + 1;
  return bucket;
}

/** Adds several daily histograms into one. Ignores nulls. */
export function mergeVitalsBuckets(buckets) {
  const out = emptyVitalsBucket();
  for (const b of buckets) {
    if (!b) continue;
    out.count += b.count ?? 0;
    for (const m of VITALS_METRICS) {
      const arr = b[m];
      if (!Array.isArray(arr)) continue;
      for (let i = 0; i < out[m].length; i++) out[m][i] += arr[i] ?? 0;
    }
  }
  return out;
}

function rating(metric, value) {
  const t = VITALS_THRESHOLDS[metric];
  if (value <= t.good) return 'good';
  if (value <= t.poor) return 'needs-improvement';
  return 'poor';
}

/**
 * Percentile from a histogram: returns the representative value (upper edge)
 * of the bucket where the cumulative count reaches `p`. Overflow bucket →
 * last edge with a flag. Total 0 → null.
 */
function percentileFromHistogram(counts, edges, p = 0.75) {
  const total = counts.reduce((a, b) => a + b, 0);
  if (total === 0) return null;
  const target = total * p;
  let cum = 0;
  for (let i = 0; i < counts.length; i++) {
    cum += counts[i];
    if (cum >= target) {
      const overflow = i >= edges.length;
      return { value: overflow ? edges[edges.length - 1] : edges[i], overflow, samples: total };
    }
  }
  return null;
}

/**
 * Summary for GET /api/vitals from the daily histograms (7 d). For each
 * metric: p75, rating (good/needs-improvement/poor) and number of samples.
 * The global `samples` = total pages with at least one metric.
 */
export function vitalsStats(buckets = []) {
  const merged = mergeVitalsBuckets(buckets);
  const metrics = {};
  for (const m of VITALS_METRICS) {
    const pctile = percentileFromHistogram(merged[m], VITALS_BUCKETS[m]);
    metrics[m] = pctile
      ? { p75: pctile.value, overflow: pctile.overflow, samples: pctile.samples, rating: rating(m, pctile.value) }
      : null;
  }
  return { samples: merged.count, metrics };
}
