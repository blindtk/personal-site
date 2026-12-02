// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

/**
 * The home page's "live proof" strip — pure logic (no DOM), testable in Node.
 *
 * Each function returns a number ready to show or `null`. `null` means
 * "claim nothing": the cell keeps the build-time text, which only invites
 * opening the panel. A malformed document never becomes a 0 — "0 unexpected
 * certificates" from junk would be a false security claim.
 */
import { firewallActionClass } from './observability.js';

const isCount = (n) => typeof n === 'number' && Number.isInteger(n) && n >= 0;

/**
 * Requests blocked or challenged by the firewall in 7 days
 * (`/api/threat-intel` → `firewall7d.byAction: [{ key, count }]`).
 */
export function firewallStopped(doc) {
  const rows = doc?.firewall7d?.byAction;
  if (!Array.isArray(rows)) return null;
  let sum = 0;
  for (const row of rows) {
    if (typeof row?.key !== 'string' || !isCount(row.count)) return null;
    if (firewallActionClass(row.key) !== 'allowed') sum += row.count;
  }
  return sum;
}

/**
 * Certificates from an unexpected issuer in the CT watch window (`/api/ct` →
 * `summary: { total, unexpected }`). With no certificate observed (`total`
 * 0: crt.sh didn't answer or the window came back empty) there's no basis
 * for saying "0 unexpected", so it returns `null`.
 */
export function unexpectedCerts(doc) {
  const s = doc?.summary;
  if (!isCount(s?.total) || !isCount(s?.unexpected)) return null;
  if (s.total === 0 || s.unexpected > s.total) return null;
  return s.unexpected;
}

/** 1, 2, 5, 10, 20, 50, … — steps that read well in a caption. */
function* oneTwoFive() {
  for (let p = 1; ; p *= 10) {
    yield p;
    yield 2 * p;
    yield 5 * p;
  }
}

/** Period of the hero's amber pulse, in seconds: readable between these limits. */
export const PULSE_MIN_S = 3;
export const PULSE_MAX_S = 15;

/**
 * Requests stopped in 7 days (`firewallStopped`) → cadence of the hero's
 * amber trace (NetworkTopology), so that the motion follows the firewall's
 * real rhythm:
 *
 * - `perHour`: hourly average over the window (total / 168).
 * - High rate (one event every ≤ PULSE_MAX_S s): real time, and each pulse
 *   is worth `eventsPerPulse` requests (1, 2, 5, 10, …) — the smallest that
 *   gives a period ≥ PULSE_MIN_S. `speedup` = 1.
 * - Low rate: each pulse is 1 request and time runs `speedup` times faster
 *   (1, 2, 5, 10, …) — the smallest that gives a period ≤ PULSE_MAX_S.
 *
 * 0 requests → `{ perHour: 0, periodSec: null }` (the trace stops). An
 * invalid count → null (nothing is claimed, as in firewallStopped).
 */
export function pulseCadence(stopped7d) {
  if (!isCount(stopped7d)) return null;
  if (stopped7d === 0) return { perHour: 0, eventsPerPulse: null, speedup: null, periodSec: null };
  const perHour = stopped7d / 168;
  const secondsPerEvent = 3600 / perHour;
  const round = (s) => Math.round(s * 100) / 100;
  if (secondsPerEvent <= PULSE_MAX_S) {
    for (const n of oneTwoFive()) {
      if (n * secondsPerEvent >= PULSE_MIN_S) {
        return { perHour, eventsPerPulse: n, speedup: 1, periodSec: round(n * secondsPerEvent) };
      }
    }
  }
  for (const f of oneTwoFive()) {
    if (secondsPerEvent / f <= PULSE_MAX_S) {
      return { perHour, eventsPerPulse: 1, speedup: f, periodSec: round(secondsPerEvent / f) };
    }
  }
  return null; // unreachable: the sequence grows without bound
}
