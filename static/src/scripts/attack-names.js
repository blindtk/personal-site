// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// MITRE ATT&CK names (Enterprise, English in both languages, as in the
// matrix) of the techniques an SSH/HTTP honeypot shows. The site's own matrix
// (content/attack.json) only has parent techniques, and only the ones on it.

const NAMES = {
  'T1016': 'System Network Configuration Discovery',
  'T1033': 'System Owner/User Discovery',
  'T1053.003': 'Cron',
  'T1057': 'Process Discovery',
  'T1059.004': 'Unix Shell',
  'T1070.003': 'Clear Command History',
  'T1082': 'System Information Discovery',
  'T1083': 'File and Directory Discovery',
  'T1095': 'Non-Application Layer Protocol',
  'T1098.004': 'SSH Authorized Keys',
  'T1105': 'Ingress Tool Transfer',
  'T1110.001': 'Password Guessing',
  'T1110.003': 'Password Spraying',
  'T1110.004': 'Credential Stuffing',
  'T1140': 'Deobfuscate/Decode Files or Information',
  'T1210': 'Exploitation of Remote Services',
  'T1222.002': 'Linux and Mac File and Directory Permissions Modification',
  'T1489': 'Service Stop',
  'T1496': 'Resource Hijacking',
  'T1552.001': 'Credentials In Files',
  'T1552.004': 'Private Keys',
  'T1595.001': 'Scanning IP Blocks',
  'T1595.002': 'Vulnerability Scanning',
  'T1610': 'Deploy Container',
};

/**
 * Name of a technique, as MITRE writes it: "Parent: Sub-technique" when the
 * parent is in `parents`. An unknown sub-technique gets only its parent's
 * name; with neither, '' (no name is better than a wrong one).
 * @param {string} id  Txxxx or Txxxx.xxx
 * @param {Record<string, string>} [parents]  parent id → name
 */
export function techniqueName(id, parents = {}) {
  const base = id.split('.')[0];
  const own = Object.hasOwn(NAMES, id) ? NAMES[id] : '';
  const parent = Object.hasOwn(parents, base) ? parents[base] : '';
  if (id === base) return parent || own;
  return parent && own ? `${parent}: ${own}` : own || parent;
}
