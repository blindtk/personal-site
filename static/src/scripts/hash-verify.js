// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

/**
 * What people paste as «the expected hash», reduced to the hex digest: the
 * bare hash, a `sha256sum` line («<hash>  file.iso», «<hash> *file.iso»), the
 * BSD form («SHA256 (file.iso) = <hash>») or a prefixed one («sha256:<hash>»).
 * Case and surrounding spaces don't matter. Text with no digest in it comes
 * back as is, so it is reported as «no match», never ignored.
 */
const DIGEST = /(?<![0-9a-f])(?:[0-9a-f]{128}|[0-9a-f]{64}|[0-9a-f]{40}|[0-9a-f]{32})(?![0-9a-f])/g;

export function parseExpectedHash(text) {
  const s = String(text ?? '').trim().toLowerCase();
  // «file = hash»: a file name can itself contain a digest, so the hash is
  // the last one there and the first one in every other form.
  const all = s.match(DIGEST) ?? [];
  return (/\)\s*=/.test(s) ? all.at(-1) : all[0]) ?? s;
}
