/// <reference lib="webworker" />

/* The PDF split worker. One file at a time, so peak memory stays low.
   A PDF is split on page boundaries into the largest parts that stay under
   the byte limit. Pages are copied as they are: no recompression, no re-render. */

import { EncryptedPDFError, PDFDocument } from 'pdf-lib';
import type { ErrorCode } from '../core/errors';

interface Request {
  id: number;
  buffer: ArrayBuffer;
  /** Largest part in bytes. */
  maxBytes: number;
}

type Response =
  | {
      id: number;
      ok: true;
      /** One buffer per output part: every part, or the original file once. */
      parts: ArrayBuffer[];
      /** Page count of each part. */
      pages: number[];
      /** True when a single page is larger than the limit. */
      overLimit: boolean;
      /** False when the original file was copied through unchanged. */
      split: boolean;
    }
  | { id: number; ok: false; code: ErrorCode };

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
    return bytes.buffer as ArrayBuffer;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/** Build a new PDF with the pages [start, end). */
async function buildRange(src: PDFDocument, start: number, end: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const indices: number[] = [];
  for (let i = start; i < end; i += 1) indices.push(i);
  const pages = await doc.copyPages(src, indices);
  for (const page of pages) doc.addPage(page);
  return doc.save();
}

/** Greedy split: each part takes as many whole pages as fit under the limit. */
async function splitDocument(
  src: PDFDocument,
  maxBytes: number,
): Promise<{ parts: Uint8Array[]; pages: number[]; overLimit: boolean }> {
  const count = src.getPageCount();
  const parts: Uint8Array[] = [];
  const pages: number[] = [];
  let overLimit = false;
  let start = 0;

  while (start < count) {
    const first = await buildRange(src, start, start + 1);
    if (first.length > maxBytes) {
      // A page cannot be cut. Save it alone and flag the part.
      overLimit = true;
      parts.push(first);
      pages.push(1);
      start += 1;
      continue;
    }

    let bestCount = 1;
    let bestBytes = first;
    const remaining = count - start;

    while (bestCount < remaining) {
      const next = Math.min(remaining, bestCount * 2);
      const trial = await buildRange(src, start, start + next);
      if (trial.length <= maxBytes) {
        bestCount = next;
        bestBytes = trial;
        continue;
      }
      // The answer is between bestCount and next. Narrow it down.
      let low = bestCount + 1;
      let high = next - 1;
      while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        const bytes = await buildRange(src, start, start + mid);
        if (bytes.length <= maxBytes) {
          bestCount = mid;
          bestBytes = bytes;
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }
      break;
    }

    parts.push(bestBytes);
    pages.push(bestCount);
    start += bestCount;
  }

  return { parts, pages, overLimit };
}

async function handle(request: Request): Promise<Response> {
  const { id, buffer, maxBytes } = request;
  const input = new Uint8Array(buffer);

  try {
    // Under the limit, or a single page, needs no rebuild: copy the bytes.
    let src: PDFDocument | null = null;
    try {
      src = await PDFDocument.load(input, { updateMetadata: false });
    } catch (error) {
      const text = `${(error as Error)?.name ?? ''} ${(error as Error)?.message ?? ''}`;
      if (error instanceof EncryptedPDFError || /encrypt/i.test(text)) {
        return { id, ok: false, code: 'E021' };
      }
      return { id, ok: false, code: 'E009' };
    }

    const count = src.getPageCount();
    if (count === 0) return { id, ok: false, code: 'E009' };

    if (count === 1 || input.byteLength <= maxBytes) {
      return {
        id,
        ok: true,
        parts: [buffer],
        pages: [count],
        overLimit: input.byteLength > maxBytes,
        split: false,
      };
    }

    const { parts, pages, overLimit } = await splitDocument(src, maxBytes);
    return {
      id,
      ok: true,
      parts: parts.map(toArrayBuffer),
      pages,
      overLimit,
      split: true,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (import.meta.env.DEV) console.warn('batchfold: split failed', message);
    const code: ErrorCode = /memory|allocat/i.test(message) ? 'E014' : 'E009';
    return { id, ok: false, code };
  }
}

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.addEventListener('message', async (event: MessageEvent<Request>) => {
  const request = event.data;
  const response = await handle(request);
  if (response.ok) scope.postMessage(response, response.parts);
  else scope.postMessage(response);
});
