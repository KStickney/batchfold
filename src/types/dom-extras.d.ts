/* Types for APIs that the TypeScript DOM library does not ship yet. */

interface DirectoryPickerOptions {
  id?: string;
  mode?: 'read' | 'readwrite';
  startIn?: string;
}

interface Window {
  /** Chromium only. Firefox and Safari do not have it. */
  showDirectoryPicker?(options?: DirectoryPickerOptions): Promise<FileSystemDirectoryHandle>;
}

declare module 'libheif-js/libheif-wasm/libheif-bundle.mjs' {
  export interface HeifImageHandle {
    get_width(): number;
    get_height(): number;
    display(data: ImageData, done: (result: ImageData | null) => void): void;
    free?(): void;
  }

  export class HeifDecoder {
    decode(data: Uint8Array): HeifImageHandle[];
  }

  const libheif: { HeifDecoder: typeof HeifDecoder };
  export default libheif;
}
