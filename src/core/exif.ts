/* Photo data (Exif): read it from the source file and write it into the JPG.
   The browser's canvas encoder throws metadata away, so it has to be put back.

   The values are copied as they are, with four careful changes:
   - Orientation is set to 1, because the pixels are already turned the right way.
   - Pixel size is set to the size of the JPG, which may be smaller.
   - The thumbnail, the maker note and the interoperability pointer are dropped:
     their byte offsets would point at the wrong place after a rewrite.
   - The location is dropped unless the user asks to keep it.

   No library: the format is a byte layout, and this file only touches the tags
   that matter. Everything is bounds-checked, because the input is a user file. */

import type { ImageKind } from './detect';

export interface ExifOptions {
  keepGps: boolean;
  width: number;
  height: number;
}

const TAG = {
  orientation: 0x0112,
  thumbnailOffset: 0x0201,
  thumbnailLength: 0x0202,
  subIfds: 0x014a,
  exifIfd: 0x8769,
  gpsIfd: 0x8825,
  makerNote: 0x927c,
  interoperability: 0xa005,
  pixelX: 0xa002,
  pixelY: 0xa003,
} as const;

const TYPE_SIZE: Record<number, number> = {
  1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4,
};

interface Entry {
  tag: number;
  type: number;
  count: number;
  value: Uint8Array;
}

interface Parsed {
  little: boolean;
  ifd0: Entry[];
  exif: Entry[] | null;
  gps: Entry[] | null;
}

/* ---------- byte helpers ---------- */

function u16(value: number, little: boolean): Uint8Array {
  const out = new Uint8Array(2);
  new DataView(out.buffer).setUint16(0, value & 0xffff, little);
  return out;
}

function u32(value: number, little: boolean): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value >>> 0, little);
  return out;
}

function ascii(bytes: Uint8Array, start: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    const byte = bytes[start + i];
    if (byte === undefined) break;
    out += String.fromCharCode(byte);
  }
  return out;
}

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/* ---------- find the Exif block inside a file ---------- */

function findTiffHeader(bytes: Uint8Array, start: number, end: number): Uint8Array | null {
  const limit = Math.min(end, bytes.byteLength) - 4;
  for (let i = Math.max(0, start); i <= limit; i += 1) {
    const b0 = bytes[i];
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    const b3 = bytes[i + 3];
    const intel = b0 === 0x49 && b1 === 0x49 && b2 === 0x2a && b3 === 0x00;
    const motorola = b0 === 0x4d && b1 === 0x4d && b2 === 0x00 && b3 === 0x2a;
    if (intel || motorola) return bytes.subarray(i);
  }
  return null;
}

interface Box {
  type: string;
  /** First byte of the box payload, after the size and type. */
  start: number;
  end: number;
}

function boxes(bytes: Uint8Array, start: number, end: number): Box[] {
  const view = viewOf(bytes);
  const list: Box[] = [];
  let at = start;
  while (at + 8 <= end) {
    let size = view.getUint32(at);
    const type = ascii(bytes, at + 4, 4);
    let header = 8;
    if (size === 1) {
      size = view.getUint32(at + 8) * 2 ** 32 + view.getUint32(at + 12);
      header = 16;
    } else if (size === 0) {
      size = end - at;
    }
    if (size < header || at + size > end) break;
    list.push({ type, start: at + header, end: at + size });
    at += size;
  }
  return list;
}

function exifItemId(bytes: Uint8Array, iinf: Box): number | null {
  const view = viewOf(bytes);
  const version = bytes[iinf.start] ?? 0;
  const countAt = iinf.start + 4;
  const countSize = version === 0 ? 2 : 4;
  if (countAt + countSize > iinf.end) return null;
  const count = countSize === 2 ? view.getUint16(countAt) : view.getUint32(countAt);
  if (count > 5000) return null;

  for (const info of boxes(bytes, countAt + countSize, iinf.end)) {
    if (info.type !== 'infe') continue;
    const infoVersion = bytes[info.start] ?? 0;
    if (infoVersion < 2) continue; // no item type in the old layout
    const idSize = infoVersion === 2 ? 2 : 4;
    // item_ID, item_protection_index, then the four-character item type.
    const typeAt = info.start + 4 + idSize + 2;
    if (typeAt + 4 > info.end) continue;
    const id =
      idSize === 2 ? view.getUint16(info.start + 4) : view.getUint32(info.start + 4);
    if (ascii(bytes, typeAt, 4) === 'Exif') return id;
  }
  return null;
}

function readWide(view: DataView, at: number, size: number): number {
  if (size === 0) return 0;
  if (size === 4) return view.getUint32(at);
  if (size === 8) return view.getUint32(at) * 2 ** 32 + view.getUint32(at + 4);
  if (size === 2) return view.getUint16(at);
  if (size === 1) return view.getUint8(at);
  return 0;
}

interface ItemLocation {
  method: number;
  offset: number;
  length: number;
}

function findItem(bytes: Uint8Array, iloc: Box, wanted: number): ItemLocation | null {
  const view = viewOf(bytes);
  const version = bytes[iloc.start] ?? 0;
  const p = iloc.start + 4;
  if (p + 4 > iloc.end) return null;

  const offsetSize = (bytes[p] ?? 0) >> 4;
  const lengthSize = (bytes[p] ?? 0) & 0x0f;
  const baseOffsetSize = (bytes[p + 1] ?? 0) >> 4;
  const indexSize = version >= 1 ? (bytes[p + 1] ?? 0) & 0x0f : 0;

  let at = p + 2;
  if (version < 2) {
    const count = view.getUint16(at);
    at += 2;
    if (count > 10000) return null;
  } else {
    at += 4;
  }

  const idSize = version < 2 ? 2 : 4;
  while (at + idSize + 2 <= iloc.end) {
    const id = idSize === 2 ? view.getUint16(at) : view.getUint32(at);
    at += idSize;

    let method = 0;
    if (version === 1 || version === 2) {
      method = view.getUint16(at) & 0x0f;
      at += 2;
    }
    at += 2; // data_reference_index
    const baseOffset = readWide(view, at, baseOffsetSize);
    at += baseOffsetSize;

    if (at + 2 > iloc.end) return null;
    const extentCount = view.getUint16(at);
    at += 2;
    if (extentCount > 1000) return null;

    let offset = 0;
    let length = 0;
    for (let e = 0; e < extentCount; e += 1) {
      if ((version === 1 || version === 2) && indexSize > 0) at += indexSize;
      const extentOffset = readWide(view, at, offsetSize);
      at += offsetSize;
      const extentLength = readWide(view, at, lengthSize);
      at += lengthSize;
      if (e === 0) {
        offset = extentOffset;
        length = extentLength;
      }
    }

    if (id === wanted) return { method, offset: baseOffset + offset, length };
    if (at >= iloc.end) break;
  }
  return null;
}

function fromHeif(bytes: Uint8Array): Uint8Array | null {
  const top = boxes(bytes, 0, bytes.byteLength);
  const meta = top.find((box) => box.type === 'meta');
  if (!meta) return null;

  // `meta` is a full box: skip its version and flags.
  const metaChildren = boxes(bytes, meta.start + 4, meta.end);
  const iinf = metaChildren.find((box) => box.type === 'iinf');
  const iloc = metaChildren.find((box) => box.type === 'iloc');
  if (!iinf || !iloc) return null;

  const id = exifItemId(bytes, iinf);
  if (id === null) return null;

  const item = findItem(bytes, iloc, id);
  if (!item) return null;

  const idat = top.find((box) => box.type === 'idat');
  const base = item.method === 1 ? (idat?.start ?? -1) : 0;
  if (base < 0) return null;

  const start = base + item.offset;
  const end = Math.min(start + item.length, bytes.byteLength);
  if (start < 0 || start + 8 > end) return null;

  // The payload starts with a 4-byte offset to the TIFF header, and some files
  // put "Exif\0\0" in front of it. A short scan finds the header either way.
  return findTiffHeader(bytes, start + 4, Math.min(end, start + 132));
}

function fromJpeg(bytes: Uint8Array): Uint8Array | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const view = viewOf(bytes);
  let at = 2;

  while (at + 4 <= bytes.byteLength) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    if (marker === 0xda || marker === 0xd9) return null; // start of scan: no Exif
    const length = view.getUint16(at + 2);
    if (length < 2) return null;
    const start = at + 4;
    const end = Math.min(at + 2 + length, bytes.byteLength);
    if (marker === 0xe1 && ascii(bytes, start, 4) === 'Exif') {
      return findTiffHeader(bytes, start + 6, end);
    }
    at = at + 2 + length;
  }
  return null;
}

function fromWebp(bytes: Uint8Array): Uint8Array | null {
  if (ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') return null;
  const view = viewOf(bytes);
  let at = 12;
  while (at + 8 <= bytes.byteLength) {
    const type = ascii(bytes, at, 4);
    const size = view.getUint32(at + 4, true);
    const start = at + 8;
    const end = Math.min(start + size, bytes.byteLength);
    if (type === 'EXIF') return findTiffHeader(bytes, start, end);
    at = start + size + (size & 1);
  }
  return null;
}

function fromPng(bytes: Uint8Array): Uint8Array | null {
  const view = viewOf(bytes);
  let at = 8;
  while (at + 8 <= bytes.byteLength) {
    const size = view.getUint32(at);
    const type = ascii(bytes, at + 4, 4);
    const start = at + 8;
    const end = Math.min(start + size, bytes.byteLength);
    if (type === 'eXIf') return findTiffHeader(bytes, start, end);
    if (type === 'IEND') return null;
    at = start + size + 4;
  }
  return null;
}

/** The Exif block of a file, as a TIFF structure. Null when the file has none. */
export function extractExif(buffer: ArrayBuffer, kind: ImageKind): Uint8Array | null {
  const bytes = new Uint8Array(buffer);
  try {
    switch (kind) {
      case 'jpeg':
        return fromJpeg(bytes);
      case 'heic':
      case 'avif':
        return fromHeif(bytes);
      case 'webp':
        return fromWebp(bytes);
      case 'png':
        return fromPng(bytes);
      default:
        return null;
    }
  } catch {
    return null; // a damaged file must never stop the run
  }
}

/* ---------- read the tags that matter ---------- */

function readIfd(view: DataView, little: boolean, offset: number): Entry[] {
  if (offset < 8 || offset + 2 > view.byteLength) return [];
  const count = view.getUint16(offset, little);
  if (count === 0 || count > 512) return [];

  const entries: Entry[] = [];
  for (let i = 0; i < count; i += 1) {
    const base = offset + 2 + i * 12;
    if (base + 12 > view.byteLength) break;
    const tag = view.getUint16(base, little);
    const type = view.getUint16(base + 2, little);
    const countValue = view.getUint32(base + 4, little);
    const size = (TYPE_SIZE[type] ?? 0) * countValue;
    if (size === 0 || size > view.byteLength) continue;

    let value: Uint8Array;
    if (size <= 4) {
      const start = view.byteOffset + base + 8;
      value = new Uint8Array(view.buffer, start, size).slice();
    } else {
      const at = view.getUint32(base + 8, little);
      if (at + size > view.byteLength) continue;
      value = new Uint8Array(view.buffer, view.byteOffset + at, size).slice();
    }
    entries.push({ tag, type, count: countValue, value });
  }
  return entries;
}

function pointerTo(entries: Entry[], tag: number, little: boolean): number {
  const entry = entries.find((item) => item.tag === tag);
  if (!entry || entry.value.byteLength < 4) return 0;
  return new DataView(entry.value.buffer, entry.value.byteOffset, entry.value.byteLength).getUint32(
    0,
    little,
  );
}

function parseTiff(tiff: Uint8Array): Parsed | null {
  if (tiff.byteLength < 8) return null;
  const intel = tiff[0] === 0x49 && tiff[1] === 0x49;
  const motorola = tiff[0] === 0x4d && tiff[1] === 0x4d;
  if (!intel && !motorola) return null;

  const little = intel;
  const view = viewOf(tiff);
  if (view.getUint16(2, little) !== 42) return null;

  const ifd0 = readIfd(view, little, view.getUint32(4, little));
  if (ifd0.length === 0) return null;

  const exifOffset = pointerTo(ifd0, TAG.exifIfd, little);
  const gpsOffset = pointerTo(ifd0, TAG.gpsIfd, little);

  return {
    little,
    ifd0,
    exif: exifOffset ? readIfd(view, little, exifOffset) : null,
    gps: gpsOffset ? readIfd(view, little, gpsOffset) : null,
  };
}

/* ---------- write a fresh TIFF block ---------- */

function setEntry(list: Entry[], entry: Entry): void {
  const index = list.findIndex((item) => item.tag === entry.tag);
  if (index >= 0) list[index] = entry;
  else list.push(entry);
}

function ifdSize(count: number): number {
  return 2 + count * 12 + 4;
}

function writeIfd(
  out: Uint8Array,
  view: DataView,
  little: boolean,
  entries: Entry[],
  at: number,
  valueOffsets: number[],
): void {
  const sorted = [...entries].sort((a, b) => a.tag - b.tag);
  view.setUint16(at, sorted.length, little);
  sorted.forEach((entry, index) => {
    const base = at + 2 + index * 12;
    view.setUint16(base, entry.tag, little);
    view.setUint16(base + 2, entry.type, little);
    view.setUint32(base + 4, entry.count, little);
    const offset = valueOffsets[index] ?? -1;
    if (offset >= 0) {
      view.setUint32(base + 8, offset, little);
    } else {
      out.set(entry.value.subarray(0, 4), base + 8);
    }
  });
  view.setUint32(at + 2 + sorted.length * 12, 0, little); // no next IFD
}

function serialize(
  little: boolean,
  ifd0: Entry[],
  exif: Entry[] | null,
  gps: Entry[] | null,
): Uint8Array {
  const pointerCount = (exif ? 1 : 0) + (gps ? 1 : 0);
  const size0 = ifdSize(ifd0.length + pointerCount);
  const sizeExif = exif ? ifdSize(exif.length) : 0;
  const sizeGps = gps ? ifdSize(gps.length) : 0;

  const exifOffset = 8 + size0;
  const gpsOffset = exifOffset + sizeExif;
  let dataAt = 8 + size0 + sizeExif + sizeGps;

  const entries0 = [...ifd0];
  if (exif) entries0.push({ tag: TAG.exifIfd, type: 4, count: 1, value: u32(exifOffset, little) });
  if (gps) entries0.push({ tag: TAG.gpsIfd, type: 4, count: 1, value: u32(gpsOffset, little) });
  entries0.sort((a, b) => a.tag - b.tag);

  // Values longer than four bytes live after the last directory.
  const payload: { at: number; bytes: Uint8Array }[] = [];
  const plan = (list: Entry[] | null): number[] => {
    if (!list) return [];
    return [...list]
      .sort((a, b) => a.tag - b.tag)
      .map((entry) => {
        if (entry.value.byteLength <= 4) return -1;
        const at = dataAt;
        dataAt += entry.value.byteLength + (entry.value.byteLength & 1);
        payload.push({ at, bytes: entry.value });
        return at;
      });
  };

  const offsets0 = plan(entries0);
  const offsetsExif = plan(exif);
  const offsetsGps = plan(gps);

  const out = new Uint8Array(dataAt);
  const view = viewOf(out);

  out[0] = little ? 0x49 : 0x4d;
  out[1] = little ? 0x49 : 0x4d;
  view.setUint16(2, 42, little);
  view.setUint32(4, 8, little);

  writeIfd(out, view, little, entries0, 8, offsets0);
  if (exif) writeIfd(out, view, little, exif, exifOffset, offsetsExif);
  if (gps) writeIfd(out, view, little, gps, gpsOffset, offsetsGps);

  for (const chunk of payload) out.set(chunk.bytes, chunk.at);
  return out;
}

/** Copy the photo data, corrected for the new file. Null when there is nothing usable. */
export function rewriteExif(tiff: Uint8Array, options: ExifOptions): Uint8Array | null {
  const parsed = parseTiff(tiff);
  if (!parsed) return null;
  const { little } = parsed;

  const unusable = new Set<number>([
    TAG.makerNote,
    TAG.interoperability,
    TAG.subIfds,
    TAG.thumbnailOffset,
    TAG.thumbnailLength,
    TAG.exifIfd,
    TAG.gpsIfd,
  ]);

  const ifd0 = parsed.ifd0.filter((entry) => !unusable.has(entry.tag));
  // The pixels are already turned, so a second rotation would be wrong.
  setEntry(ifd0, { tag: TAG.orientation, type: 3, count: 1, value: u16(1, little) });

  const exif = parsed.exif ? parsed.exif.filter((entry) => !unusable.has(entry.tag)) : null;
  if (exif) {
    const width = Math.min(Math.max(options.width, 1), 4_000_000_000);
    const height = Math.min(Math.max(options.height, 1), 4_000_000_000);
    setEntry(exif, { tag: TAG.pixelX, type: 4, count: 1, value: u32(width, little) });
    setEntry(exif, { tag: TAG.pixelY, type: 4, count: 1, value: u32(height, little) });
  }

  const gps = options.keepGps && parsed.gps && parsed.gps.length > 0 ? parsed.gps : null;
  return serialize(little, ifd0, exif, gps);
}

/* ---------- put it into the JPG ---------- */

/** The APP1 segment that carries Exif in a JPEG file. */
export function buildApp1(tiff: Uint8Array): Uint8Array | null {
  const length = 2 + 6 + tiff.byteLength;
  if (length > 65533) return null; // one segment cannot be longer
  const out = new Uint8Array(2 + length);
  out[0] = 0xff;
  out[1] = 0xe1;
  out[2] = (length >> 8) & 0xff;
  out[3] = length & 0xff;
  out.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 4); // "Exif\0\0"
  out.set(tiff, 10);
  return out;
}

/** Insert an APP1 segment right after the start-of-image marker. */
export function insertIntoJpeg(jpeg: Uint8Array, app1: Uint8Array): Uint8Array {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return jpeg;
  const out = new Uint8Array(jpeg.byteLength + app1.byteLength);
  out.set(jpeg.subarray(0, 2), 0);
  out.set(app1, 2);
  out.set(jpeg.subarray(2), 2 + app1.byteLength);
  return out;
}

/** One call for the worker: the source block in, a JPG with photo data out. */
export function attachExif(
  jpeg: Uint8Array,
  source: Uint8Array | null,
  options: ExifOptions,
): { jpeg: Uint8Array; copied: boolean } {
  if (!source) return { jpeg, copied: false };
  const clean = rewriteExif(source, options);
  if (!clean) return { jpeg, copied: false };
  const app1 = buildApp1(clean);
  if (!app1) return { jpeg, copied: false };
  return { jpeg: insertIntoJpeg(jpeg, app1), copied: true };
}
