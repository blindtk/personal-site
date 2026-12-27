// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// The bits of a digest, and which of them changed from one digest to the next
// (the avalanche effect the Hashes tool draws). Pure logic, tested in Node.

/** A hex digest as 0/1, most significant bit first. */
export function bitsOf(hex) {
  return [...hex].flatMap((c) => {
    const n = Number.parseInt(c, 16);
    return [8, 4, 2, 1].map((m) => (n & m ? 1 : 0));
  });
}

/** Indexes of the bits that differ. Digests of different sizes can't be compared: []. */
export function changedBits(before, after) {
  if (before.length !== after.length) return [];
  const a = bitsOf(before);
  return bitsOf(after).flatMap((bit, i) => (bit === a[i] ? [] : [i]));
}

/** SHA-256 of a list of values, one per line, as hex. */
export async function digestOf(values) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(values.join('\n')));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The Mirror's two silhouettes: the values as read, and with only the time zone's row changed. */
export async function portraitDigests(values, zoneRow) {
  return {
    mine: await digestOf(values),
    other: await digestOf(values.map((v, i) => (i === zoneRow ? `Pacific/Auckland${v}` : v))),
  };
}
