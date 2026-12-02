// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Environment shared by every call to the HyperFrames CLI.
// - Telemetry always off: the CLI sends usage counters by default.
// - No HeyGen account: nothing here uses cloud rendering, sharing or models.
// - Browser: the system Chrome (HF_BROWSER or /usr/bin/google-chrome),
//   instead of downloading one.
import { existsSync } from 'node:fs';

export const FILMS = ['honeypot-pipeline', 'ci-pipeline'];

export function hfEnv() {
  const env = { ...process.env, HYPERFRAMES_NO_TELEMETRY: '1', DO_NOT_TRACK: '1' };
  const browser = process.env.HF_BROWSER ?? '/usr/bin/google-chrome';
  if (existsSync(browser)) env.HYPERFRAMES_BROWSER_PATH = browser;
  return env;
}
