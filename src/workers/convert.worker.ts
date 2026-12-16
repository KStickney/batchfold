/// <reference lib="webworker" />

/* The conversion worker. One file at a time, so peak memory stays low.
   HEIC needs the libheif WebAssembly build, which is loaded on the first HEIC
   and not before. Everything else uses the decoder built into the browser. */

import type { ErrorCode } from '../core/errors';
import type { ImageKind } from '../core/detect';
import { attachExif, extractExif } from '../core/exif';

interface Request {
  id: number;
  kind: ImageKind;
  buffer: ArrayBuffer;
  quality: number;
  /** Longest side in pixels, 0 to keep the original size. */
  maxDim: number;
  /** Keep the GPS position in the copied photo data. */
  keepGps: boolean;
}

type ExifResult = 'copied' | 'none' | 'failed';

type Response =
  | {
      id: number;
      ok: true;
      buffer: ArrayBuffer;
      width: number;
      height: number;
      exif: ExifResult;
    }
  | { id: number; ok: false; code: ErrorCode };

interface HeifImage {
  get_width(): number;
  get_height(): number;
  display(data: ImageData, done: (result: ImageData | null) => void): void;
  free?(): void;
}

interface HeifLib {
  HeifDecoder: new () => { decode(data: Uint8Array): HeifImage[] };
}

/** The ESM build exports a factory, not a ready module. */
type HeifFactory = () => HeifLib | Promise<HeifLib>;

let heifPromise: Promise<HeifLib> | null = null;

function loadHeif(): Promise<HeifLib> {
  if (!heifPromise) {
    heifPromise = (async () => {
      const mod = await import('libheif-js/libheif-wasm/libheif-bundle.mjs');
      const exported = (mod as unknown as { default?: unknown }).default ?? mod;
      return typeof exported === 'function'
        ? await (exported as HeifFactory)()
        : (exported as HeifLib);
    })();
  }
  return heifPromise;
}

async function decodeHeif(buffer: ArrayBuffer): Promise<ImageData> {
  const libheif = await loadHeif();
  const images = new libheif.HeifDecoder().decode(new Uint8Array(buffer));
  const image = images?.[0];
  if (!image) throw new Error('no image in container');

  const width = image.get_width();
  const height = image.get_height();
  if (!width || !height) throw new Error('image has no size');

  const data = new ImageData(width, height);
  await new Promise<void>((resolve, reject) => {
    image.display(data, (filled) => {
      if (!filled) reject(new Error('decode failed'));
      else resolve();
    });
  });

  for (const extra of images) extra.free?.();
  return data;
}

/** Draw a smaller copy without aliasing.
   One big jump down loses fine lines, so large reductions go in half steps. */
function drawSmooth(
  context: OffscreenCanvasRenderingContext2D,
  source: CanvasImageSource,
  width: number,
  height: number,
  outWidth: number,
  outHeight: number,
): void {
  let current = source;
  let currentWidth = width;
  let currentHeight = height;
  let owned: ImageBitmap | null = null;

  while (currentWidth / 2 >= outWidth && currentHeight / 2 >= outHeight) {
    currentWidth = Math.max(outWidth, Math.round(currentWidth / 2));
    currentHeight = Math.max(outHeight, Math.round(currentHeight / 2));
    const step = new OffscreenCanvas(currentWidth, currentHeight);
    const stepContext = step.getContext('2d');
    if (!stepContext) break;
    stepContext.imageSmoothingQuality = 'high';
    stepContext.drawImage(current, 0, 0, currentWidth, currentHeight);
    const next = step.transferToImageBitmap();
    owned?.close();
    owned = next;
    current = next;
  }

  context.drawImage(current, 0, 0, outWidth, outHeight);
  owned?.close();
}

function fit(width: number, height: number, maxDim: number): [number, number] {
  if (!maxDim || maxDim <= 0) return [width, height];
  const longest = Math.max(width, height);
  if (longest <= maxDim) return [width, height];
  const scale = maxDim / longest;
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

async function convert(request: Request): Promise<Response> {
  const { id, kind, buffer, quality, maxDim, keepGps } = request;
  let bitmap: ImageBitmap | null = null;

  try {
    // Read the photo data before the decode, while the source bytes are here.
    const sourceExif = extractExif(buffer, kind);
    // One bitmap for both paths, so the canvas code stays the same.
    bitmap =
      kind === 'heic'
        ? await createImageBitmap(await decodeHeif(buffer))
        : await createImageBitmap(new Blob([buffer]));
    const source = bitmap;

    const [outWidth, outHeight] = fit(source.width, source.height, maxDim);
    const canvas = new OffscreenCanvas(outWidth, outHeight);
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('no 2d context');

    // JPEG has no alpha channel: transparent PNG or WebP would come out black.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, outWidth, outHeight);
    context.imageSmoothingQuality = 'high';
    drawSmooth(context, source, source.width, source.height, outWidth, outHeight);

    const blob = await canvas.convertToBlob({
      type: 'image/jpeg',
      quality: Math.min(1, Math.max(0.3, quality)),
    });
    const encoded = new Uint8Array(await blob.arrayBuffer());

    // Free the big buffers before the next file arrives.
    canvas.width = 0;
    canvas.height = 0;
    bitmap?.close();

    const withExif = attachExif(encoded, sourceExif, {
      keepGps,
      width: outWidth,
      height: outHeight,
    });
    const exif: ExifResult = withExif.copied ? 'copied' : sourceExif ? 'failed' : 'none';

    // The array starts at 0, so its buffer can be transferred as it is.
    return {
      id,
      ok: true,
      buffer: withExif.jpeg.buffer as ArrayBuffer,
      width: outWidth,
      height: outHeight,
      exif,
    };
  } catch (error) {
    bitmap?.close();
    const message = error instanceof Error ? error.message : '';
    if (import.meta.env.DEV) console.warn('batchfold: convert failed', kind, message);
    const code: ErrorCode = /memory|allocat/i.test(message)
      ? 'E014'
      : kind === 'heic'
        ? 'E009'
        : 'E018';
    return { id, ok: false, code };
  }
}

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.addEventListener('message', async (event: MessageEvent<Request>) => {
  const response = await convert(event.data);
  if (response.ok) scope.postMessage(response, [response.buffer]);
  else scope.postMessage(response);
});
