// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Core Web Vitals beacon — first-party, measures in the browser and sends
// ONCE, aggregated, to POST /api/vitals (Worker). It is NOT a tracker: no
// cookies, no session ID, no URL/UA/IP sent — only four numbers
// (LCP/CLS/INP/TTFB) from this visit, which the server counts in a histogram
// and throws away. That is why the project's own code is used and not
// Cloudflare's RUM beacon (a third-party script, incompatible with the CSP
// and with the site's "no trackers" rule).
//
// A static file in public/js/ (it doesn't go through Astro's bundler) — it
// stays out of the bundle and is never inlined, like nav.js.
(function () {
  if (!('PerformanceObserver' in window)) return;

  var data = {};
  try {
    var nav = performance.getEntriesByType('navigation')[0];
    if (nav && nav.responseStart > 0) data.ttfb = Math.round(nav.responseStart);
  } catch (e) { /* no navigation timing */ }

  var lcp = 0;
  var cls = 0;
  var inp = 0;

  function observe(type, cb, opts) {
    try {
      var po = new PerformanceObserver(function (list) {
        var entries = list.getEntries();
        for (var i = 0; i < entries.length; i++) cb(entries[i]);
      });
      var o = { type: type, buffered: true };
      if (opts) for (var k in opts) o[k] = opts[k];
      po.observe(o);
      return po;
    } catch (e) { return null; }
  }

  // LCP: keep the largest (the observer emits growing candidates).
  observe('largest-contentful-paint', function (e) { lcp = e.startTime; });
  // CLS: sum the shifts without recent input. A visit with none is a real 0 and
  // is sent; leaving those out made the published p75 look worse than it is.
  // Browsers that don't measure it (Safari, Firefox) send nothing.
  var clsMeasured = (PerformanceObserver.supportedEntryTypes || []).indexOf('layout-shift') !== -1;
  observe('layout-shift', function (e) { if (!e.hadRecentInput) cls += e.value; });
  // INP (approximation): the longest interaction duration observed.
  observe('event', function (e) { if (e.duration > inp) inp = e.duration; }, { durationThreshold: 40 });
  observe('first-input', function (e) {
    var d = e.processingStart - e.startTime;
    if (d > inp) inp = d;
  });

  var sent = false;
  function send() {
    if (sent) return;
    sent = true;
    if (lcp > 0) data.lcp = Math.round(lcp);
    if (clsMeasured) data.cls = Math.round(cls * 1000) / 1000;
    if (inp > 0) data.inp = Math.round(inp);
    if (Object.keys(data).length === 0) return;
    var body = JSON.stringify(data);
    try {
      if (navigator.sendBeacon) navigator.sendBeacon('/api/vitals', body);
      else fetch('/api/vitals', { method: 'POST', body: body, keepalive: true });
    } catch (e) { /* offline / blocked: this sample is lost, no harm done */ }
  }

  // Send when the page becomes hidden (more reliable than 'unload' on mobile).
  addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') send();
  });
  addEventListener('pagehide', send);
})();
