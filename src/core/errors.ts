/* Error codes. One code per row, one row per file.
   A failed file never stops the run. The text lives in the locale file
   (src/i18n/ui/en.json, key "errors.E0xx") so every language can translate it. */

export const ERROR_CODES = [
  'E001', // unsupported browser (no folder write)
  'E002', // permission denied
  'E003', // not a folder
  'E004', // no files
  'E005', // too many files
  'E006', // file too big
  'E007', // total too big
  'E008', // unsupported type
  'E009', // decode failed
  'E010', // metadata partial
  'E011', // write failed
  'E012', // disk full
  'E013', // aborted
  'E014', // out of memory
  'E015', // HDR / 10-bit
  'E016', // name clash
  'E017', // zip too big
  'E018', // worker crash
  'E019', // image too many pixels
  'E020', // format belongs on another tool page
  'E021', // PDF is password protected
  'E022', // one page is larger than the size limit
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** A problem attached to a file, or to the whole run. */
export interface Problem {
  code: ErrorCode;
  /** File name the problem belongs to. Empty for run-level problems. */
  file: string;
  /** True when the file still produced an output (warning, not a failure). */
  warning?: boolean;
}

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value);
}

/** Keep an unknown thrown value from escaping as a stack trace to the UI. */
export function problemFrom(error: unknown, file: string): Problem {
  const name = (error as { name?: string } | null)?.name ?? '';
  if (name === 'QuotaExceededError') return { code: 'E012', file };
  if (name === 'NotAllowedError' || name === 'SecurityError') return { code: 'E002', file };
  if (name === 'AbortError') return { code: 'E013', file };
  if (error instanceof RangeError) return { code: 'E014', file };
  return { code: 'E011', file };
}
