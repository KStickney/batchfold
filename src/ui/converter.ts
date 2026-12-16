/* The tool page island. Plain TypeScript, no framework: the markup is in the
   HTML, this file only drives it.
   Rules: never upload, never overwrite an original, never delete. */

import { Zip, ZipPassThrough } from 'fflate';
import { problemFrom, type ErrorCode } from '../core/errors';
import { NameBook } from '../core/names';
import type { ImageKind } from '../core/detect';
import {
  collectFromDataTransfer,
  collectFromDirectory,
  collectFromFiles,
  scan,
  type Candidate,
  type Entry,
} from '../core/scan';

const MAX_ROWS = 500;
const ZIP_LIMIT = 2 * 1024 * 1024 * 1024;
const STORE_KEY = 'batchfold.settings';

const toolRoot = document.getElementById('tool');
const OUTPUT_FOLDER = toolRoot?.dataset.folder || 'JPG';
const SIBLING_SUFFIX = toolRoot?.dataset.suffix || '-jpg';
const ZIP_NAME = `batchfold-${OUTPUT_FOLDER.toLowerCase()}.zip`;
const ACCEPTED = (toolRoot?.dataset.accept || 'heic,avif,jpeg,png,webp,gif')
  .split(',')
  .map((kind) => kind.trim())
  .filter(Boolean) as ImageKind[];

type Mode = 'write' | 'zip';
type Status = 'queued' | 'working' | 'done' | 'failed' | 'skipped' | 'stopped';

type WorkerReply =
  | {
      id: number;
      ok: true;
      buffer: ArrayBuffer;
      width: number;
      height: number;
      exif: 'copied' | 'none' | 'failed';
    }
  | { id: number; ok: false; code: ErrorCode };

interface Row {
  path: string;
  name: string;
  before: number;
  after: number;
  status: Status;
  code?: ErrorCode;
  candidate?: Candidate;
  afterEl?: HTMLElement;
  statusEl?: HTMLElement;
}

/* ---------- helpers ---------- */

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const decimals = unit === 0 ? 0 : value >= 100 ? 0 : 1;
  return `${value.toFixed(decimals)} ${units[unit]}`;
}

/** Longest side in pixels. 0 means keep the original size. */
function readMaxDim(): number {
  if (!maxDimInput) return 0;
  const value = Math.round(Number(maxDimInput.value));
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(8000, Math.max(200, value));
}

function withValues(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ''));
}

function baseName(path: string): string {
  const cut = path.lastIndexOf('/');
  return cut === -1 ? path : path.slice(cut + 1);
}

/* ---------- elements ---------- */

const S = JSON.parse(document.getElementById('tool-strings')?.textContent || '{}') as Record<string, string>;
const msg = (key: string): string => S[key] ?? key;

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Batchfold: #${id} is missing`);
  return node as T;
}

const pickButton = byId<HTMLButtonElement>('pick');
const convertButton = byId<HTMLButtonElement>('convert');
const cancelButton = byId<HTMLButtonElement>('cancel');
const resetButton = byId<HTMLButtonElement>('reset');
const downloadButton = byId<HTMLButtonElement>('download');
const fileInput = byId<HTMLInputElement>('file-input');
const dropZone = byId<HTMLDivElement>('drop');
const live = byId<HTMLDivElement>('live');
const progress = byId<HTMLProgressElement>('progress');
const results = byId<HTMLElement>('results');
const rowsBody = byId<HTMLTableSectionElement>('rows');
const summary = byId<HTMLParagraphElement>('summary');
const moreNote = byId<HTMLParagraphElement>('more-note');
const qualityInput = byId<HTMLInputElement>('quality');
const qualityOut = byId<HTMLElement>('quality-out');
// Only the resize page has this field.
const maxDimInput = document.getElementById('max-dim') as HTMLInputElement | null;
const keepGpsInput = byId<HTMLInputElement>('keep-gps');
const outputRadios = Array.from(document.querySelectorAll<HTMLInputElement>('input[name="output"]'));

// Firefox and Safari pick folders through the same input, with this attribute.
fileInput.setAttribute('webkitdirectory', '');

/* ---------- state ---------- */

let dirHandle: FileSystemDirectoryHandle | null = null;
let mode: Mode = 'zip';
let rows: Row[] = [];
let totalBefore = 0;
let running = false;
let stopRequested = false;
let worker: Worker | null = null;
let nextId = 1;
let zipStream: Zip | null = null;
let zipChunks: Uint8Array[] = [];
let zipBytes = 0;
let zipBlob: Blob | null = null;
let zipDone: Promise<Blob> | null = null;
const pending = new Map<number, (reply: WorkerReply) => void>();
const counters = { done: 0, failed: 0, stopped: 0, processed: 0, savedBytes: 0 };

/* ---------- settings ---------- */

function outputMode(): 'sub' | 'sibling' {
  const checked = outputRadios.find((radio) => radio.checked);
  return checked?.value === 'sibling' ? 'sibling' : 'sub';
}

function saveSettings(): void {
  try {
    localStorage.setItem(
      STORE_KEY,
      JSON.stringify({
        quality: Number(qualityInput.value),
        output: outputMode(),
        keepGps: keepGpsInput.checked,
        maxDim: maxDimInput ? Number(maxDimInput.value) : undefined,
      }),
    );
  } catch {
    /* private mode: settings are simply not remembered */
  }
}

function loadSettings(): void {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const data = JSON.parse(raw) as {
        quality?: number;
        output?: string;
        keepGps?: boolean;
        maxDim?: number;
      };
      if (typeof data.quality === 'number' && data.quality >= 60 && data.quality <= 100) {
        qualityInput.value = String(data.quality);
      }
      if (data.output === 'sibling' || data.output === 'sub') {
        for (const radio of outputRadios) radio.checked = radio.value === data.output;
      }
      if (typeof data.keepGps === 'boolean') keepGpsInput.checked = data.keepGps;
      if (
        maxDimInput &&
        typeof data.maxDim === 'number' &&
        data.maxDim >= 200 &&
        data.maxDim <= 8000
      ) {
        maxDimInput.value = String(data.maxDim);
      }
    }
  } catch {
    /* ignore a broken value */
  }
  qualityOut.textContent = qualityInput.value;
}

qualityInput.addEventListener('input', () => {
  qualityOut.textContent = qualityInput.value;
  saveSettings();
});
for (const radio of outputRadios) radio.addEventListener('change', saveSettings);
keepGpsInput.addEventListener('change', saveSettings);
maxDimInput?.addEventListener('change', () => {
  // A field left empty or out of range falls back to the default size.
  maxDimInput.value = String(readMaxDim() || 1920);
  saveSettings();
});

/* ---------- worker ---------- */

function ensureWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('../workers/convert.worker.ts', import.meta.url), { type: 'module' });
  worker.addEventListener('message', (event: MessageEvent<WorkerReply>) => {
    const reply = event.data;
    const resolve = pending.get(reply.id);
    pending.delete(reply.id);
    resolve?.(reply);
  });
  worker.addEventListener('error', () => {
    for (const [id, resolve] of pending) resolve({ id, ok: false, code: 'E018' });
    pending.clear();
    worker?.terminate();
    worker = null;
  });
  return worker;
}

async function convertOne(
  candidate: Candidate,
  quality: number,
  keepGps: boolean,
  maxDim: number,
): Promise<WorkerReply> {
  const activeWorker = ensureWorker();
  const id = nextId;
  nextId += 1;
  const buffer = await candidate.file.arrayBuffer();
  return new Promise<WorkerReply>((resolve) => {
    pending.set(id, resolve);
    activeWorker.postMessage(
      { id, kind: candidate.kind, buffer, quality, maxDim, keepGps },
      [buffer],
    );
  });
}

/* ---------- table ---------- */

function paintStatus(row: Row): void {
  const badge = row.statusEl;
  if (!badge) return;
  const text: Record<Status, string> = {
    queued: msg('queued'),
    working: msg('working'),
    done: msg('done'),
    failed: msg('failed'),
    skipped: msg('skippedRow'),
    stopped: msg('stopped'),
  };
  badge.textContent = text[row.status];
  const kindClass =
    row.status === 'failed' ? ' badge--fail' : row.status === 'done' ? '' : ' badge--soon';
  badge.className = `badge${kindClass}`;
  badge.title = row.code ? `${row.code} · ${msg(row.code)}` : '';
}

function makeRow(row: Row): HTMLTableRowElement {
  const tr = document.createElement('tr');

  const nameCell = document.createElement('td');
  nameCell.className = 'mono';
  nameCell.textContent = row.name;
  nameCell.title = row.path;

  const beforeCell = document.createElement('td');
  beforeCell.className = 'mono muted';
  beforeCell.textContent = row.before > 0 ? formatBytes(row.before) : '—';

  const afterCell = document.createElement('td');
  afterCell.className = 'mono';
  afterCell.textContent = '—';

  const statusCell = document.createElement('td');
  const badge = document.createElement('span');
  statusCell.appendChild(badge);

  tr.append(nameCell, beforeCell, afterCell, statusCell);
  row.afterEl = afterCell;
  row.statusEl = badge;
  paintStatus(row);
  return tr;
}

function renderRows(): void {
  rowsBody.textContent = '';
  const fragment = document.createDocumentFragment();
  for (const row of rows.slice(0, MAX_ROWS)) fragment.appendChild(makeRow(row));
  rowsBody.appendChild(fragment);
  moreNote.hidden = rows.length <= MAX_ROWS;
  moreNote.textContent = withValues(msg('more'), { n: MAX_ROWS });
}

function setRowStatus(row: Row, status: Status, code?: ErrorCode): void {
  row.status = status;
  row.code = code;
  paintStatus(row);
}

function updateHud(): void {
  progress.max = Math.max(rows.length, 1);
  progress.value = counters.processed;
  progress.hidden = rows.length === 0;
  summary.textContent = [
    withValues(msg('summary'), { done: counters.done, total: rows.length }),
    withValues(msg('summarySize'), {
      before: formatBytes(totalBefore),
      after: formatBytes(counters.savedBytes),
    }),
  ].join(' · ');
  convertButton.textContent = withValues(msg('convert'), { n: rows.length });
}

function announce(text: string): void {
  live.textContent = text;
}

function setBusy(busy: boolean): void {
  running = busy;
  pickButton.disabled = busy;
  convertButton.disabled = busy;
  qualityInput.disabled = busy;
  keepGpsInput.disabled = busy;
  if (maxDimInput) maxDimInput.disabled = busy;
  for (const radio of outputRadios) radio.disabled = busy;
  cancelButton.hidden = !busy;
  cancelButton.disabled = !busy;
}

/* ---------- scan ---------- */

function resetRun(): void {
  rows = [];
  totalBefore = 0;
  counters.done = 0;
  counters.failed = 0;
  counters.stopped = 0;
  counters.processed = 0;
  counters.savedBytes = 0;
  zipStream = null;
  zipChunks = [];
  zipBytes = 0;
  zipBlob = null;
  zipDone = null;
  downloadButton.hidden = true;
  resetButton.hidden = true;
  convertButton.hidden = true;
  progress.value = 0;
  progress.hidden = true;
  summary.textContent = '';
  live.textContent = '';
  rowsBody.textContent = '';
  moreNote.hidden = true;
}

async function runScan(entries: Entry[], nextMode: Mode): Promise<void> {
  if (entries.length === 0) {
    announce(msg('missingFiles'));
    return;
  }

  resetRun();
  mode = nextMode;
  announce(msg('scanning'));
  convertButton.disabled = true;

  const result = await scan(entries, ACCEPTED);

  totalBefore = result.totalBytes;
  rows = [
    ...result.candidates.map<Row>((candidate) => ({
      path: candidate.path,
      name: baseName(candidate.path),
      before: candidate.file.size,
      after: 0,
      status: 'queued',
      candidate,
    })),
    ...result.rejected.map<Row>((rejected) => ({
      path: rejected.path,
      name: baseName(rejected.path),
      before: rejected.file.size,
      after: 0,
      status: 'skipped',
      code: rejected.code,
    })),
  ];

  results.hidden = rows.length === 0;
  if (rows.length === 0) {
    announce(msg('noFiles'));
    return;
  }

  renderRows();
  updateHud();
  convertButton.hidden = false;
  convertButton.disabled = result.candidates.length === 0;
  pickButton.textContent = msg('chooseAgain');
  resetButton.hidden = false;

  const note = withValues(msg('scanned'), {
    n: result.candidates.length,
    size: formatBytes(result.totalBytes),
  });
  announce(`${note} · ${msg('scanNote')}`);
  if (result.truncated) announce(`${msg('E005')} ${note}`);
}

/* ---------- output ---------- */

async function exists(dir: FileSystemDirectoryHandle, name: string): Promise<boolean> {
  try {
    await dir.getFileHandle(name);
    return true;
  } catch {
    return false;
  }
}

/** A name in the output folder that is not taken. Never replaces a file. */
async function freeName(dir: FileSystemDirectoryHandle, wanted: string): Promise<string> {
  if (!(await exists(dir, wanted))) return wanted;
  const dot = wanted.lastIndexOf('.');
  const base = dot > 0 ? wanted.slice(0, dot) : wanted;
  const ext = dot > 0 ? wanted.slice(dot) : '';
  for (let i = 2; i < 5000; i += 1) {
    const candidate = `${base}_${i}${ext}`;
    if (!(await exists(dir, candidate))) return candidate;
  }
  return `${base}_${Date.now()}${ext}`;
}

async function writeFile(
  dir: FileSystemDirectoryHandle,
  name: string,
  buffer: ArrayBuffer,
): Promise<string> {
  const finalName = await freeName(dir, name);
  const handle = await dir.getFileHandle(finalName, { create: true });
  const writable = await handle.createWritable();
  await writable.write(buffer);
  await writable.close();
  return finalName;
}

function startZip(): Promise<Blob> {
  zipChunks = [];
  zipBytes = 0;
  let resolveFinal: (blob: Blob) => void = () => {};
  const finished = new Promise<Blob>((resolve) => {
    resolveFinal = resolve;
  });
  zipStream = new Zip((error, chunk, final) => {
    if (error) return;
    zipChunks.push(chunk);
    zipBytes += chunk.length;
    if (final) resolveFinal(new Blob(zipChunks as BlobPart[], { type: 'application/zip' }));
  });
  return finished;
}

function addToZip(name: string, data: ArrayBuffer, mtime: number): void {
  if (!zipStream) {
    zipDone = startZip();
  }
  const entry = new ZipPassThrough(name);
  entry.mtime = new Date(mtime);
  zipStream?.add(entry);
  entry.push(new Uint8Array(data), true);
}

let downloadUrl: string | null = null;

function saveBlob(blob: Blob, name: string): void {
  if (downloadUrl) URL.revokeObjectURL(downloadUrl);
  const url = URL.createObjectURL(blob);
  downloadUrl = url;
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => {
    if (downloadUrl === url) downloadUrl = null;
    URL.revokeObjectURL(url);
  }, 60_000);
}

// Release the ZIP and its download link as soon as the page is left.
window.addEventListener('pagehide', (event) => {
  if (event.persisted) return;
  if (downloadUrl) URL.revokeObjectURL(downloadUrl);
  downloadUrl = null;
  zipBlob = null;
  zipChunks = [];
  worker?.terminate();
  worker = null;
});

/* ---------- the run ---------- */

async function convertAll(): Promise<void> {
  if (running || rows.length === 0) return;
  const quality = Number(qualityInput.value) / 100;
  const keepGps = keepGpsInput.checked;
  const maxDim = readMaxDim();
  const useSibling = outputMode() === 'sibling';
  const book = new NameBook('jpg');

  stopRequested = false;
  counters.done = 0;
  counters.failed = 0;
  counters.stopped = 0;
  counters.processed = 0;
  counters.savedBytes = 0;
  setBusy(true);
  announce(msg('convertNote'));

  let outDir: FileSystemDirectoryHandle | null = null;
  if (mode === 'write') {
    try {
      if (!dirHandle) throw new Error('no folder');
      outDir = useSibling
        ? dirHandle
        : await dirHandle.getDirectoryHandle(OUTPUT_FOLDER, { create: true });
    } catch (error) {
      announce(msg(problemFrom(error, '').code));
      setBusy(false);
      return;
    }
  } else {
    zipDone = startZip();
  }

  for (const row of rows) {
    if (!row.candidate) continue;

    if (stopRequested) {
      setRowStatus(row, 'stopped');
      counters.stopped += 1;
      continue;
    }

    const candidate = row.candidate;
    setRowStatus(row, 'working');
    const output = book.take(row.name, useSibling ? SIBLING_SUFFIX : '');

    try {
      const reply = await convertOne(candidate, quality, keepGps, maxDim);
      if (!reply.ok) {
        setRowStatus(row, 'failed', reply.code);
        counters.failed += 1;
      } else {
        if (mode === 'write' && outDir) {
          await writeFile(outDir, output.name, reply.buffer);
        } else {
          addToZip(output.name, reply.buffer, candidate.file.lastModified);
        }
        // A renamed file is saved, not failed. E016 explains the new name.
        // E010 says the photo data could not be copied, which is a warning too.
        const code: ErrorCode | undefined =
          reply.exif === 'failed' ? 'E010' : output.renamed ? 'E016' : undefined;
        setRowStatus(row, 'done', code);
        counters.done += 1;
        counters.savedBytes += reply.buffer.byteLength;
        row.after = reply.buffer.byteLength;
        if (row.afterEl) row.afterEl.textContent = formatBytes(reply.buffer.byteLength);
        if (mode === 'zip' && zipBytes > ZIP_LIMIT) {
          announce(msg('zipTooBig'));
          stopRequested = true;
          break;
        }
      }
    } catch (error) {
      const problem = problemFrom(error, row.name);
      setRowStatus(row, 'failed', problem.code);
      counters.failed += 1;
    }

    counters.processed += 1;
    updateHud();
  }

  setBusy(false);
  convertButton.hidden = true;
  resetButton.hidden = false;

  if (mode === 'zip' && zipStream && zipDone) {
    zipStream.end();
    const blob = await zipDone;
    zipBlob = blob;
    if (blob.size > 0) {
      downloadButton.hidden = false;
      downloadButton.textContent = `${msg('downloadZip')} · ${formatBytes(blob.size)}`;
      saveBlob(blob, ZIP_NAME);
      announce(withValues(msg('zipReady'), { size: formatBytes(blob.size) }));
    }
  } else if (counters.done > 0) {
    announce(
      withValues(useSibling ? msg('savedBeside') : msg('savedTo'), {
        n: counters.done,
        folder: OUTPUT_FOLDER,
        suffix: SIBLING_SUFFIX,
      }),
    );
  }

  if (stopRequested) announce(msg('stoppedNote'));
}

/* ---------- picking ---------- */

async function pickFolder(): Promise<void> {
  if (running) return;
  resetRun();
  results.hidden = true;
  pickButton.textContent = msg('dropButton');

  const picker = window.showDirectoryPicker;
  if (typeof picker === 'function') {
    try {
      const dir = await picker.call(window, { id: 'batchfold-heic', mode: 'readwrite' });
      dirHandle = dir;
      await runScan(await collectFromDirectory(dir), 'write');
      return;
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') return; // the user closed the dialog
      announce(msg(problemFrom(error, '').code));
      return;
    }
  }

  // Firefox and Safari cannot write into a folder: collect files and build a ZIP.
  fileInput.click();
}

pickButton.addEventListener('click', () => {
  void pickFolder();
});

fileInput.addEventListener('change', () => {
  const files = fileInput.files;
  if (!files || files.length === 0) return;
  dirHandle = null;
  void runScan(collectFromFiles(files), 'zip');
  fileInput.value = '';
});

convertButton.addEventListener('click', () => {
  void convertAll();
});

cancelButton.addEventListener('click', () => {
  stopRequested = true;
  cancelButton.disabled = true;
  announce(msg('stoppedNote'));
});

downloadButton.addEventListener('click', () => {
  if (zipBlob) saveBlob(zipBlob, ZIP_NAME);
});

resetButton.addEventListener('click', () => {
  if (running) return;
  resetRun();
  results.hidden = true;
  pickButton.textContent = msg('dropButton');
  pickButton.disabled = false;
});

/* ---------- drag and drop ---------- */

let dragDepth = 0;

dropZone.addEventListener('dragenter', (event) => {
  event.preventDefault();
  dragDepth += 1;
  dropZone.classList.add('is-over');
});

dropZone.addEventListener('dragover', (event) => {
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
});

dropZone.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropZone.classList.remove('is-over');
});

dropZone.addEventListener('drop', (event) => {
  event.preventDefault();
  dragDepth = 0;
  dropZone.classList.remove('is-over');
  if (running) return;
  const data = event.dataTransfer;
  if (!data) return;
  dirHandle = null;
  void collectFromDataTransfer(data).then((entries) => runScan(entries, 'zip'));
});

loadSettings();
