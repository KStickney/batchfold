/* File type detection by magic bytes, never by extension.
   Extensions are a hint from the file name, and the file name is
   attacker-controlled input. The first bytes are not. */

export type ImageKind = 'heic' | 'avif' | 'jpeg' | 'png' | 'webp' | 'gif' | 'tiff' | 'unknown';

export interface Sniff {
  kind: ImageKind;
  /** ISO-BMFF brand, when the file is a HEIF or AVIF container. */
  brand?: string;
  /** True when the extension and the bytes agree. Shown in the report. */
  extensionAgrees: boolean;
}

const HEIC_BRANDS = new Set([
  'heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs',
  'mif1', 'msf1', 'mif2',
]);
const AVIF_BRANDS = new Set(['avif', 'avis']);

/** How many bytes we need to look at. */
export const SNIFF_BYTES = 64;

function ascii(bytes: Uint8Array, start: number, end: number): string {
  let out = '';
  for (let i = start; i < end && i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[i] ?? 0);
  }
  return out;
}

const EXTENSIONS: Record<ImageKind, string[]> = {
  heic: ['heic', 'heif', 'hif', 'heics', 'avifs'],
  avif: ['avif'],
  jpeg: ['jpg', 'jpeg', 'jpe', 'jfif'],
  png: ['png'],
  webp: ['webp'],
  gif: ['gif'],
  tiff: ['tif', 'tiff'],
  unknown: [],
};

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
}

/** Read the first bytes of a file and name its real type. */
export function sniff(bytes: Uint8Array, fileName = ''): Sniff {
  const ext = extensionOf(fileName);

  const finish = (kind: ImageKind, brand?: string): Sniff => ({
    kind,
    brand,
    extensionAgrees: EXTENSIONS[kind].includes(ext),
  });

  if (bytes.length < 12) return finish('unknown');

  // JPEG: SOI marker (some cameras add junk before it, so check the start only).
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return finish('jpeg');

  // PNG
  if (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return finish('png');
  }

  // GIF
  if (ascii(bytes, 0, 3) === 'GIF') return finish('gif');

  // TIFF
  if (
    (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
    (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a)
  ) {
    return finish('tiff');
  }

  // RIFF / WebP
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return finish('webp');

  // ISO base media file format: size(4) "ftyp" brand(4)
  if (ascii(bytes, 4, 8) === 'ftyp') {
    const brand = ascii(bytes, 8, 12).toLowerCase();
    if (AVIF_BRANDS.has(brand)) return finish('avif', brand);
    if (HEIC_BRANDS.has(brand)) return finish('heic', brand);
    return finish('unknown', brand);
  }

  return finish('unknown');
}

export const CONVERTIBLE: ImageKind[] = ['heic', 'avif', 'jpeg', 'png', 'webp', 'gif'];

export function isConvertible(kind: ImageKind): boolean {
  return kind === 'heic' || CONVERTIBLE.includes(kind);
}

/** HEIF files carry their size in the container, before decode.
   We read it to refuse decompression bombs without touching a decoder. */
export interface Dimensions {
  width: number;
  height: number;
}

const SIZE_BYTES = 1024 * 1024; // first megabyte holds the metadata boxes

/** Find the largest `ispe` box in a HEIF / AVIF container. */
export function heifDimensions(buffer: ArrayBuffer): Dimensions | null {
  const view = new DataView(buffer);
  const limit = Math.min(buffer.byteLength, SIZE_BYTES);
  let best: Dimensions | null = null;

  const walk = (start: number, end: number, depth: number): void => {
    let offset = start;
    while (offset + 8 <= end && depth < 8) {
      const view32 = view.getUint32(offset);
      const type = String.fromCharCode(
        view.getUint8(offset + 4),
        view.getUint8(offset + 5),
        view.getUint8(offset + 6),
        view.getUint8(offset + 7),
      );

      let size = view32;
      let header = 8;
      if (size === 1) {
        // 64-bit largesize. Read as two 32-bit parts; >4 GB is not our problem.
        size = view.getUint32(offset + 8) * 2 ** 32 + view.getUint32(offset + 12);
        header = 16;
      } else if (size === 0) {
        size = end - offset;
      }
      if (size < header) return;
      const boxEnd = Math.min(offset + size, end);

      if (type === 'ispe') {
        // version(1) flags(3) then width(4) height(4)
        if (boxEnd >= offset + header + 12) {
          const width = view.getUint32(offset + header + 4);
          const height = view.getUint32(offset + header + 8);
          if (width > 0 && height > 0 && (!best || width * height > best.width * best.height)) {
            best = { width, height };
          }
        }
      } else if (type === 'meta' || type === 'iprp' || type === 'ipco' || type === 'moov') {
        // `meta` is a full box: skip its version and flags first.
        const childStart = offset + header + (type === 'meta' ? 4 : 0);
        walk(childStart, boxEnd, depth + 1);
      }

      offset = boxEnd;
    }
  };

  walk(0, limit, 0);
  return best;
}
