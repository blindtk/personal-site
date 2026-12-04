// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// A Radar source down for this long is not a flaky feed: it moved, or it
// started blocking the Worker (BleepingComputer spent weeks answering 403
// with only a log line to show for it). `since` is set by the Worker
// (buildRadar) on the first failed collection and kept while it stays down.
export const RADAR_SOURCE_MAX_DOWN_MS = 3 * 86400_000;

/**
 * The Radar sources in an /api/radar body that have been down for more than
 * RADAR_SOURCE_MAX_DOWN_MS, as "id (err since …)" strings — unsanitised:
 * the caller sanitises them for the log. A source without a parseable
 * `since` (a document from before the field existed) is never reported.
 */
export function radarSourcesDownTooLong(body, now = Date.now()) {
  const sources = Array.isArray(body?.sources) ? body.sources : [];
  return sources
    .filter((s) => s?.ok === false && now - Date.parse(s?.since) > RADAR_SOURCE_MAX_DOWN_MS)
    .map((s) => `${s.id} (${s.err ?? 'unknown'} since ${s.since})`);
}
