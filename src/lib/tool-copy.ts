/* Text for the tool pages. The markup is shared, so the words come from one
   place: `tool.common` for the parts every tool has, `tool.job` for the run,
   `tool.<slug>` for the page itself. The island gets a flat map as JSON. */

import { ERROR_CODES } from '../core/errors';
import type { ImageKind } from '../core/detect';

type Translate = (key: string) => string;

export interface ToolCopy {
  title: string;
  metaDescription: string;
  lede: string;
  badge: string;
  dropTitle: string;
  dropHint: string;
  dropButton: string;
  dropNote: string;
  /** Button label for the run, with a {n} placeholder. */
  convert: string;
  steps: [string, string, string];
  settingsTitle: string;
  settingsNote: string;
  /** Label and hint for the longest-side field. Shown on resize pages only. */
  maxDim: string;
  maxDimNote: string;
  quality: string;
  qualityNote: string;
  outputTitle: string;
  outputSub: string;
  outputSibling: string;
  keepGps: string;
  keepGpsNote: string;
  resultTitle: string;
  colFile: string;
  colBefore: string;
  colAfter: string;
  colStatus: string;
}

/** A page may override any common string: tool.<slug>.<key> wins over tool.common.<key>. */
function pick(t: Translate, slug: string, key: string, fallback: string): string {
  const full = `tool.${slug}.${key}`;
  const value = t(full);
  return value === full ? fallback : value;
}

/** Page copy for one tool, for example slug "heic". */
export function toolCopy(t: Translate, slug: string): ToolCopy {
  const c = (key: string) => t(`tool.common.${key}`);
  return {
    title: t(`tool.${slug}.title`),
    metaDescription: t(`tool.${slug}.metaDescription`),
    lede: t(`tool.${slug}.lede`),
    badge: c('badge'),
    dropTitle: pick(t, slug, 'dropTitle', c('dropTitle')),
    dropHint: pick(t, slug, 'dropHint', c('dropHint')),
    dropButton: pick(t, slug, 'dropButton', c('dropButton')),
    dropNote: pick(t, slug, 'dropNote', c('dropNote')),
    convert: pick(t, slug, 'convert', c('convertLabel')),
    steps: [
      pick(t, slug, 'step1', c('step1')),
      pick(t, slug, 'step2', c('step2')),
      pick(t, slug, 'step3', c('step3')),
    ],
    settingsTitle: c('settingsTitle'),
    settingsNote: c('settingsNote'),
    maxDim: pick(t, slug, 'maxDim', c('maxDim')),
    maxDimNote: pick(t, slug, 'maxDimNote', c('maxDimNote')),
    quality: c('quality'),
    qualityNote: c('qualityNote'),
    outputTitle: c('outputTitle'),
    outputSub: c('outputSub'),
    outputSibling: c('outputSibling'),
    keepGps: c('keepGps'),
    keepGpsNote: c('keepGpsNote'),
    resultTitle: c('resultTitle'),
    colFile: c('colFile'),
    colBefore: c('colBefore'),
    colAfter: c('colAfter'),
    colStatus: c('colStatus'),
  };
}

/** Flat strings for the script that drives the run, including every error code.
   Job strings can be overridden per page under tool.<slug>.job.<key>. */
export function jobStrings(t: Translate, copy: ToolCopy, slug: string): Record<string, string> {
  const j = (key: string) => pick(t, slug, `job.${key}`, t(`tool.job.${key}`));
  const strings: Record<string, string> = {
    chooseFolder: j('chooseFolder'),
    chooseAgain: j('chooseAgain'),
    convert: copy.convert,
    cancel: j('cancel'),
    reset: j('reset'),
    downloadZip: t('tool.common.downloadZip'),
    zipBuilding: j('zipBuilding'),
    scanning: j('scanning'),
    scanned: j('scanned'),
    noFiles: j('noFiles'),
    queued: j('queued'),
    working: j('working'),
    done: j('done'),
    failed: j('failed'),
    skippedRow: j('skippedRow'),
    stopped: j('stopped'),
    summary: j('summary'),
    summarySize: j('summarySize'),
    savedTo: j('savedTo'),
    savedBeside: j('savedBeside'),
    zipReady: j('zipReady'),
    zipTooBig: j('zipTooBig'),
    stoppedNote: j('stoppedNote'),
    more: j('more'),
    scanNote: j('scanNote'),
    missingFiles: j('missingFiles'),
    permission: j('permission'),
    convertNote: j('convertNote'),
    dropButton: copy.dropButton,
    dropNote: copy.dropNote,
  };
  for (const code of ERROR_CODES) strings[code] = t(`errors.${code}`);
  return strings;
}

/** Which input formats a page accepts. */
export const ACCEPT: Record<string, ImageKind[]> = {
  heic: ['heic', 'avif', 'jpeg', 'png', 'webp', 'gif'],
  webp: ['webp', 'avif', 'jpeg', 'png', 'gif'],
  resize: ['heic', 'avif', 'jpeg', 'png', 'webp', 'gif'],
};

/** Text for the PDF split tool. It has its own settings, so its own shape. */
export interface PdfCopy {
  title: string;
  metaDescription: string;
  lede: string;
  badge: string;
  dropTitle: string;
  dropHint: string;
  dropButton: string;
  dropNote: string;
  convert: string;
  steps: [string, string, string];
  settingsTitle: string;
  settingsNote: string;
  maxSize: string;
  maxSizeNote: string;
  outputTitle: string;
  outputSub: string;
  outputSibling: string;
  resultTitle: string;
  colFile: string;
  colBefore: string;
  colAfter: string;
  colStatus: string;
}

export function pdfCopy(t: Translate, slug: string): PdfCopy {
  const c = (key: string) => t(`tool.common.${key}`);
  return {
    title: t(`tool.${slug}.title`),
    metaDescription: t(`tool.${slug}.metaDescription`),
    lede: t(`tool.${slug}.lede`),
    badge: c('badge'),
    dropTitle: t(`tool.${slug}.dropTitle`),
    dropHint: c('dropHint'),
    dropButton: c('dropButton'),
    dropNote: t(`tool.${slug}.dropNote`),
    convert: t(`tool.${slug}.convert`),
    steps: [c('step1'), t(`tool.${slug}.step2`), t(`tool.${slug}.step3`)],
    settingsTitle: c('settingsTitle'),
    settingsNote: c('settingsNote'),
    maxSize: t(`tool.${slug}.maxSize`),
    maxSizeNote: t(`tool.${slug}.maxSizeNote`),
    outputTitle: c('outputTitle'),
    outputSub: c('outputSub'),
    outputSibling: c('outputSibling'),
    resultTitle: c('resultTitle'),
    colFile: c('colFile'),
    colBefore: c('colBefore'),
    colAfter: c('colAfter'),
    colStatus: c('colStatus'),
  };
}

/** Flat strings for the PDF split script, including every error code. */
export function pdfStrings(t: Translate, copy: PdfCopy, slug: string): Record<string, string> {
  const j = (key: string) => pick(t, slug, `job.${key}`, t(`tool.job.${key}`));
  const strings: Record<string, string> = {
    chooseAgain: j('chooseAgain'),
    convert: copy.convert,
    cancel: j('cancel'),
    reset: j('reset'),
    downloadZip: t('tool.common.downloadZip'),
    scanning: j('scanning'),
    scanned: j('scanned'),
    noFiles: j('noFiles'),
    queued: j('queued'),
    working: j('working'),
    done: j('done'),
    failed: j('failed'),
    skippedRow: j('skippedRow'),
    stopped: j('stopped'),
    unchanged: j('unchanged'),
    partsDone: j('partsDone'),
    summary: j('summary'),
    summarySize: j('summarySize'),
    savedTo: j('savedTo'),
    savedBeside: j('savedBeside'),
    noParts: j('noParts'),
    zipReady: j('zipReady'),
    zipTooBig: j('zipTooBig'),
    stoppedNote: j('stoppedNote'),
    more: j('more'),
    scanNote: j('scanNote'),
    missingFiles: j('missingFiles'),
    convertNote: j('convertNote'),
    dropButton: copy.dropButton,
    dropNote: copy.dropNote,
  };
  for (const code of ERROR_CODES) {
    strings[code] = pick(t, slug, `job.error.${code}`, t(`errors.${code}`));
  }
  return strings;
}
