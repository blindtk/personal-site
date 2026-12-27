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
