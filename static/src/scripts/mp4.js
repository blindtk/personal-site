// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

/**
 * Length of an MP4 in whole seconds, from its movie header (mvhd box,
 * ISO/IEC 14496-12 §8.2.2). The captions can end before the video does.
 * @param {Buffer} buf  the file
 */
export function mp4Seconds(buf) {
  const at = buf.indexOf('mvhd');
  if (at < 0) throw new Error('mp4: no mvhd box');
  // After the name: version (1 byte) and flags (3), then two dates, 4 bytes
  // each in version 0 and 8 in version 1, the timescale and the duration.
  const long = buf[at + 4] === 1;
  const scale = at + 8 + (long ? 16 : 8);
  const duration = long ? Number(buf.readBigUInt64BE(scale + 4)) : buf.readUInt32BE(scale + 4);
  return Math.round(duration / buf.readUInt32BE(scale));
}
