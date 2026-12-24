// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// EXIF metadata reading (JPEG/TIFF, "Exif 2.3" spec) — no DOM, testable
// with node --test. Metadata removal (canvas) lives in the component, which
// is what has access to the DOM.

const TAGS_0TH = {
  0x010f: 'make',
  0x0110: 'model',
  0x0112: 'orientation',
  0x0131: 'software',
  0x0132: 'dateTime',
  0x013b: 'artist',
  0x8298: 'copyright',
  0x8769: 'exifIfdPointer',
  0x8825: 'gpsIfdPointer',
};

const TAGS_EXIF = {
  0x9003: 'dateTimeOriginal',
  0x9004: 'dateTimeDigitized',
  0xa434: 'lensModel',
  0xa430: 'ownerName',
  0xa431: 'serialNumber',
  0x829d: 'fNumber',
  0x829a: 'exposureTime',
  0x8827: 'iso',
  0x920a: 'focalLength',
  0xa405: 'focalLengthIn35mm',
  0xa002: 'pixelXDimension',
  0xa003: 'pixelYDimension',
};

const TAGS_GPS = {
  1: 'latRef',
  2: 'lat',
  3: 'lonRef',
  4: 'lon',
  5: 'altRef',
  6: 'alt',
  0x1d: 'dateStamp',
};

// Size in bytes of each value, by TIFF type (section 4.6.2 of the Exif spec).
const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8 };

export const ORIENTATION_LABELS = {
  1: 'normal',
  2: 'flipH',
  3: 'rotate180',
  4: 'flipV',
  5: 'transpose',
  6: 'rotate90cw',
  7: 'transverse',
  8: 'rotate90ccw',
};

const isEntryInside = (view, offset) => offset >= 0 && offset + 12 <= view.byteLength;

/** Text up to the first NUL. The standard says ASCII; many devices write UTF-8. */
function readText(view, offset, length) {
  const bytes = new Uint8Array(view.buffer, view.byteOffset + offset, Math.min(length, view.byteLength - offset));
  const end = bytes.indexOf(0);
  return new TextDecoder().decode(end === -1 ? bytes : bytes.subarray(0, end)).trim();
}

function readIfd(view, tiffStart, ifdOffsetAbs, little, tagMap) {
  const get16 = (o) => view.getUint16(o, little);
  const get32 = (o) => view.getUint32(o, little);
  const entries = {};
  // A file cut short, or a pointer past its end: keep what was read so far.
  if (ifdOffsetAbs + 2 > view.byteLength) return entries;
  const count = get16(ifdOffsetAbs);
  for (let i = 0; i < count; i++) {
    const entryOffset = ifdOffsetAbs + 2 + i * 12;
    if (!isEntryInside(view, entryOffset)) break;
    const tag = get16(entryOffset);
    const type = get16(entryOffset + 2);
    const numValues = get32(entryOffset + 4);
    const typeSize = TYPE_SIZE[type] || 1;
    const totalSize = typeSize * numValues;
    const valueField = entryOffset + 8;
    // Values that fit in 4 bytes are inline; the rest are an offset
    // (relative to the start of the TIFF block) to the real data.
    const dataAbs = totalSize <= 4 ? valueField : tiffStart + get32(valueField);
    const name = tagMap[tag];
    if (!name) continue;
    let value = null;
    try {
      if (type === 2) {
        value = readText(view, dataAbs, numValues);
      } else if (type === 3) {
        value = numValues === 1 ? get16(dataAbs) : Array.from({ length: numValues }, (_, j) => get16(dataAbs + j * 2));
      } else if (type === 4) {
        value = numValues === 1 ? get32(dataAbs) : Array.from({ length: numValues }, (_, j) => get32(dataAbs + j * 4));
      } else if (type === 5) {
        // n/0 means «unknown»: NaN or Infinity, which nothing below shows.
        const readRat = (o) => get32(o) / get32(o + 4);
        value = numValues === 1 ? readRat(dataAbs) : Array.from({ length: numValues }, (_, j) => readRat(dataAbs + j * 8));
      } else if (type === 1) {
        value = numValues === 1 ? view.getUint8(dataAbs) : Array.from({ length: numValues }, (_, j) => view.getUint8(dataAbs + j));
      }
    } catch {
      value = null;
    }
    entries[name] = value;
  }
  return entries;
}

/** Starts like a JPEG (SOI)? Other formats can hold EXIF this doesn't read. */
export function isJpeg(bytes) {
  return bytes.length > 2 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

/**
 * Extracts the EXIF metadata from a JPEG. `bytes` is the whole file.
 * Returns `null` if it isn't a JPEG or has no APP1 Exif segment.
 * @returns {{
 *   make?: string, model?: string, orientation?: number, software?: string,
 *   dateTime?: string, dateTimeOriginal?: string, dateTimeDigitized?: string,
 *   artist?: string, copyright?: string, ownerName?: string, serialNumber?: string,
 *   lensModel?: string, fNumber?: number, exposureTime?: number, iso?: number,
 *   focalLength?: number, focalLengthIn35mm?: number,
 *   pixelXDimension?: number, pixelYDimension?: number,
 *   gps: {
 *     latRef?: string, lat?: number[], lonRef?: string, lon?: number[],
 *     altRef?: number, alt?: number, dateStamp?: string,
 *   } | null,
 * } | null}
 */
export function parseExif(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return null;

  let offset = 2;
  while (offset < view.byteLength - 4) {
    if (view.getUint8(offset) !== 0xff) break;
    const marker = view.getUint8(offset + 1);
    if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS: no more APPn
    const size = view.getUint16(offset + 2);
    if (marker === 0xe1) {
      const id = String.fromCharCode(...bytes.slice(offset + 4, offset + 8));
      if (id === 'Exif' && offset + 18 <= view.byteLength) {
        const tiffStart = offset + 4 + 6;
        const byteOrder = view.getUint16(tiffStart);
        const little = byteOrder === 0x4949;
        const get32 = (o) => view.getUint32(o, little);
        const ifd0Offset = get32(tiffStart + 4);
        const ifd0 = readIfd(view, tiffStart, tiffStart + ifd0Offset, little, TAGS_0TH);
        const exifIfd = ifd0.exifIfdPointer
          ? readIfd(view, tiffStart, tiffStart + ifd0.exifIfdPointer, little, TAGS_EXIF)
          : {};
        const gps = ifd0.gpsIfdPointer
          ? readIfd(view, tiffStart, tiffStart + ifd0.gpsIfdPointer, little, TAGS_GPS)
          : null;
        delete ifd0.exifIfdPointer;
        delete ifd0.gpsIfdPointer;
        return { ...ifd0, ...exifIfd, gps };
      }
    }
    offset += 2 + size;
  }
  return null;
}

/** Degrees/minutes/seconds (EXIF GPS format) to decimal degrees. */
function dms(arr) {
  return arr[0] + arr[1] / 60 + arr[2] / 3600;
}

/** Converts the raw GPS IFD into decimal `{ lat, lon, altitude }`, or `null`. */
export function gpsToDecimal(gps) {
  if (!gps || !gps.lat || !gps.lon) return null;
  let lat = dms(gps.lat);
  if (gps.latRef === 'S') lat = -lat;
  let lon = dms(gps.lon);
  if (gps.lonRef === 'W') lon = -lon;
  // Rationals with denominator 0 (malformed file) give NaN/Infinity —
  // without valid coordinates there's no GPS to show nor a map link to build.
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const result = { lat, lon, altitude: null };
  if (Number.isFinite(gps.alt)) {
    result.altitude = gps.altRef === 1 ? -gps.alt : gps.alt;
  }
  return result;
}

/** Rationals carry noise (an iPhone's f/1.78 is 1.7799999713…): two decimals. */
export function formatDecimal(value) {
  return Number.isFinite(value) && value > 0 ? String(Math.round(value * 100) / 100) : null;
}

/** `0.004` -> `1/250s`; `0.8` -> `0.8s`; `2` -> `2s`. */
export function formatExposure(value) {
  if (!value || !Number.isFinite(value)) return null;
  // From 1/3 s up, cameras show decimals: 1/round(1/0.8) would say «1/1s».
  return value < 0.3 ? `1/${Math.round(1 / value)}s` : `${formatDecimal(value)}s`;
}
