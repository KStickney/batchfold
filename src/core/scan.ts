/* Folder scan. Names and sizes only: nothing is decoded here.
   Output is a list of candidates that passed the limits, plus a list of files
   that did not, each with an error code. */

import { type ErrorCode } from './errors';
import { SNIFF_BYTES, type Dimensions, type ImageKind, heifDimensions, isConvertible, sniff } from './detect';

export const MAX_FILES = 10_000;
export const MAX_FILE_BYTES = 80 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 8 * 1024 * 1024 * 1024;
export const MAX_PIXELS = 100_000_000;

export interface Entry {
  file: File;
  /** Path inside the picked folder, for display only. */
  path: string;
}

export interface Candidate extends Entry {
  kind: ImageKind;
  brand?: string;
  dimensions: Dimensions | null;
  /** True when the bytes do not match the extension. Shown, not blocked. */
  extensionAgrees: boolean;
}

export interface Rejected extends Entry {
  code: ErrorCode;
}

export interface ScanResult {
  candidates: Candidate[];
  rejected: Rejected[];
  /** Files seen, before any limit. */
  seen: number;
  /** True when the file limit cut the list. */
  truncated: boolean;
  totalBytes: number;
}

/* ---------- collecting ---------- */

/** Walk a picked folder. Subfolders are included, with a depth cap. */
export async function collectFromDirectory(
  dir: FileSystemDirectoryHandle,
  max = MAX_FILES,
  prefix = '',
  depth = 0,
): Promise<Entry[]> {
  const out: Entry[] = [];
  const root = dir as unknown as {
    values(): AsyncIterableIterator<FileSystemHandle>;
  };

  for await (const handle of root.values()) {
    if (handle.kind === 'file') {
      const file = await (handle as FileSystemFileHandle).getFile();
      out.push({ file, path: prefix + file.name });
      if (out.length >= max) return out;
    } else if (depth < 3) {
      const sub = await collectFromDirectory(
        handle as FileSystemDirectoryHandle,
        max - out.length,
        `${prefix}${handle.name}/`,
        depth + 1,
      );
      out.push(...sub);
      if (out.length >= max) return out;
    }
  }
  return out;
}

/** A FileList from <input webkitdirectory> or a drop of plain files. */
export function collectFromFiles(files: Iterable<File>, max = MAX_FILES): Entry[] {
  const out: Entry[] = [];
  for (const file of files) {
    const relative = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
    out.push({ file, path: relative && relative !== '' ? relative : file.name });
    if (out.length >= max) break;
  }
  return out;
}

/** Drag and drop: folders come through the entry API, files through .files. */
export async function collectFromDataTransfer(data: DataTransfer, max = MAX_FILES): Promise<Entry[]> {
  const items = Array.from(data.items || []).filter((item) => item.kind === 'file');
  const out: Entry[] = [];

  const getEntry = (item: DataTransferItem): FileSystemEntry | null => {
    const anyItem = item as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null };
    return anyItem.webkitGetAsEntry ? anyItem.webkitGetAsEntry() : null;
  };

  const readDirectory = (entry: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> =>
    new Promise((resolve, reject) => {
      const reader = entry.createReader();
      const all: FileSystemEntry[] = [];
      const readBatch = (): void => {
        reader.readEntries((batch) => {
          if (batch.length === 0) return resolve(all);
          all.push(...batch);
          readBatch();
        }, reject);
      };
      readBatch();
    });

  const walk = async (entry: FileSystemEntry, prefix: string, depth: number): Promise<void> => {
    if (out.length >= max) return;
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => {
        (entry as FileSystemFileEntry).file(resolve, reject);
      });
      out.push({ file, path: prefix + entry.name });
      return;
    }
    if (entry.isDirectory && depth < 3) {
      const children = await readDirectory(entry as FileSystemDirectoryEntry);
      for (const child of children) {
        await walk(child, `${prefix}${entry.name}/`, depth + 1);
        if (out.length >= max) return;
      }
    }
  };

  for (const item of items) {
    const entry = getEntry(item);
    if (entry) await walk(entry, '', 0);
  }

  if (out.length === 0) {
    const files = data.files;
    if (files) out.push(...collectFromFiles(files, max));
  }
  return out;
}

/* ---------- scanning ---------- */

async function probe(entry: Entry, allowed: ImageKind[]): Promise<Candidate | Rejected> {
  const { file } = entry;
  if (file.size === 0) return { ...entry, code: 'E008' };
  if (file.size > MAX_FILE_BYTES) return { ...entry, code: 'E006' };

  const head = await file.slice(0, SNIFF_BYTES).arrayBuffer();
  const found = sniff(new Uint8Array(head), file.name);

  if (!isConvertible(found.kind)) return { ...entry, code: 'E008' };
  // Each page takes its own list. A HEIC folder on the WebP page is a different
  // message from a folder of text files, so it gets its own code.
  if (!allowed.includes(found.kind)) return { ...entry, code: 'E020' };

  let dimensions: Dimensions | null = null;
  if (found.kind === 'heic' || found.kind === 'avif') {
    // Read a little more: the size box can sit after the file type box.
    const meta = await file.slice(0, Math.min(file.size, 1024 * 1024)).arrayBuffer();
    dimensions = heifDimensions(meta);
    if (dimensions && dimensions.width * dimensions.height > MAX_PIXELS) {
      return { ...entry, code: 'E019' };
    }
  }

  return {
    ...entry,
    kind: found.kind,
    brand: found.brand,
    dimensions,
    extensionAgrees: found.extensionAgrees,
  };
}

function isCandidate(value: Candidate | Rejected): value is Candidate {
  return 'kind' in value;
}

/** Read every entry's head, in small batches, and keep the ones we can convert. */
export async function scan(
  entries: Entry[],
  allowed: ImageKind[] = ['heic', 'avif', 'jpeg', 'png', 'webp', 'gif'],
): Promise<ScanResult> {
  const seen = entries.length;
  const truncated = seen > MAX_FILES;
  const list = truncated ? entries.slice(0, MAX_FILES) : entries;

  const candidates: Candidate[] = [];
  const rejected: Rejected[] = [];
  let totalBytes = 0;

  const batchSize = 32;
  for (let i = 0; i < list.length; i += batchSize) {
    const batch = list.slice(i, i + batchSize);
    const probed = await Promise.all(batch.map((entry) => probe(entry, allowed)));
    for (const item of probed) {
      if (isCandidate(item)) {
        if (totalBytes + item.file.size > MAX_TOTAL_BYTES) {
          rejected.push({ file: item.file, path: item.path, code: 'E007' });
          continue;
        }
        totalBytes += item.file.size;
        candidates.push(item);
      } else {
        rejected.push(item);
      }
    }
  }

  candidates.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
  return { candidates, rejected, seen, truncated, totalBytes };
}
