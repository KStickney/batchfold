/* Output file names.
   A file name is user input, and a ZIP entry name is user input that lands on
   someone else's disk. So every output name is normalised, stripped of path
   separators and control characters, shortened, and made unique. */

const MAX_BASE_BYTES = 120;

/* Characters that break a path, a ZIP entry, or a terminal. */
const UNSAFE = /[/\\:*?"<>|]/g;
/* C0/C1 controls, zero-width characters, bidi overrides, line separators. */
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\u2028\u2029\ufeff]/g;
/* Reserved device names on Windows, with or without an extension. */
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

/** Cut a string to a byte budget without splitting a character. */
export function truncateUtf8(value: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  if (encoder.encode(value).length <= maxBytes) return value;
  let out = '';
  let used = 0;
  for (const char of value) {
    const size = encoder.encode(char).length;
    if (used + size > maxBytes) break;
    out += char;
    used += size;
  }
  return out;
}

/** Normalise a file name base (no extension) into something safe to write. */
export function sanitizeBase(input: string): string {
  let name = input.normalize('NFKC');
  name = name.replace(INVISIBLE, '');
  name = name.replace(UNSAFE, '-');
  name = name.replace(/\s+/g, ' ');
  name = name.replace(/-{2,}/g, '-');
  // Leading dots hide the file, trailing dots and spaces are invalid on Windows.
  name = name.replace(/^[.\s]+/, '').replace(/[.\s]+$/, '');
  name = truncateUtf8(name, MAX_BASE_BYTES).replace(/[.\s]+$/, '');

  if (name === '') return 'image';
  if (RESERVED.test(name)) return `${name}_file`;
  return name;
}

/** "IMG_2481.HEIC" -> "IMG_2481". Keeps unknown extensions out of the base. */
export function stripExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

/**
 * Make a name that no other file in this run uses.
 * Comparison is case-insensitive because Windows and macOS are.
 * A clash gets a number, and the clash is reported as E016.
 */
export class NameBook {
  private used = new Set<string>();

  constructor(private readonly extension = 'jpg') {}

  /** Reserve a name. Returns the final name and whether it had to change. */
  take(originalName: string, suffix = ''): { name: string; renamed: boolean } {
    const base = sanitizeBase(`${stripExtension(originalName)}${suffix}`);
    let candidate = `${base}.${this.extension}`;
    let count = 2;
    let renamed = false;
    while (this.used.has(candidate.toLowerCase())) {
      candidate = `${base}_${count}.${this.extension}`;
      count += 1;
      renamed = true;
      if (count > 10000) {
        candidate = `${base}_${Date.now()}.${this.extension}`;
        break;
      }
    }
    this.used.add(candidate.toLowerCase());
    return { name: candidate, renamed };
  }

  has(name: string): boolean {
    return this.used.has(name.toLowerCase());
  }
}

