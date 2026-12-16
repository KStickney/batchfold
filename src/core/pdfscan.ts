/* PDF folder scan. Names and sizes only: nothing is parsed here.
   The file type comes from the PDF header, never from the extension. */

import { type ErrorCode } from './errors';
import { MAX_FILE_BYTES, MAX_FILES, MAX_TOTAL_BYTES, type Entry } from './scan';

export interface PdfRejected extends Entry {
  code: ErrorCode;
}

export interface PdfScanResult {
  candidates: Entry[];
  rejected: PdfRejected[];
  seen: number;
  truncated: boolean;
  totalBytes: number;
}

/** PDF readers accept leading junk, so look for "%PDF-" in the first KB. */
export function isPdfHeader(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length, 1024) - 5;
  for (let i = 0; i <= limit; i += 1) {
    if (
      bytes[i] === 0x25 &&
      bytes[i + 1] === 0x50 &&
      bytes[i + 2] === 0x44 &&
      bytes[i + 3] === 0x46 &&
      bytes[i + 4] === 0x2d
    ) {
      return true;
    }
  }
  return false;
}

function isCandidate(value: Entry | PdfRejected): value is Entry {
  return !('code' in value);
}

/** Read the first KB of each entry and keep the PDFs that fit the limits. */
export async function scanPdf(entries: Entry[]): Promise<PdfScanResult> {
  const seen = entries.length;
  const truncated = seen > MAX_FILES;
  const list = truncated ? entries.slice(0, MAX_FILES) : entries;

  const candidates: Entry[] = [];
  const rejected: PdfRejected[] = [];
  let totalBytes = 0;

  const batchSize = 32;
  for (let i = 0; i < list.length; i += batchSize) {
    const batch = list.slice(i, i + batchSize);
    const probed = await Promise.all(
      batch.map(async (entry): Promise<Entry | PdfRejected> => {
        const { file } = entry;
        if (file.size === 0) return { ...entry, code: 'E008' };
        if (file.size > MAX_FILE_BYTES) return { ...entry, code: 'E006' };
        const head = await file.slice(0, 1024).arrayBuffer();
        if (!isPdfHeader(new Uint8Array(head))) return { ...entry, code: 'E008' };
        return entry;
      }),
    );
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
