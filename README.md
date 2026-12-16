# Batchfold

Batch tools for whole folders, in the browser. No upload, no account, no file limit.

Live site: <https://batchfold.northpointdev.workers.dev>

## Tools

| Page | What it does |
| --- | --- |
| `/heic-to-jpg/` | Convert a folder of HEIC, HEIF, WebP, AVIF, PNG or GIF photos to JPG. |
| `/webp-to-jpg/` | Convert a folder of WebP (and AVIF, PNG, GIF) images to JPG. |
| `/resize-images/` | Resize a folder to one longest side in pixels, keeping the shape and names. |
| `/split-pdf-by-size/` | Split large PDFs into parts under the size limit you set, on whole pages. |

## How it works

- The site is static. There is no server that receives files and no database.
- Chrome, Edge and Opera write the output into a new subfolder in the folder you pick, or next to the originals. Other browsers build a ZIP download.
- Originals are never overwritten and never deleted.
- Photo data (Exif) is copied into new JPGs by our own code. Location is dropped unless the user turns it on.
- Settings are saved in `localStorage`. Files live in tab memory only and are gone on refresh or close.
- AdSense is on (`ca-pub-9751993301248717`). Ad unit ids and the analytics token are still empty in `src/lib/ads.ts`.

## Limits

- 10,000 files per run, 80 MB per file, 8 GB in total.
- Images above 100 megapixels are skipped. Resize longest side: 200 to 8,000 pixels.
- ZIP output stops at 2 GB.
- PDF parts: 1 to 500 MB each.

## Tech

- [Astro](https://astro.build) static output, TypeScript strict.
- `libheif-js` (WebAssembly) for HEIC, `fflate` for ZIP, `pdf-lib` for PDF pages.
- No UI framework. Vanilla TypeScript islands and module workers.
- Design tokens and one shared layout. English only for now; the translation system is in place.

## Local development

Node 22 is required.

```bash
npm install
npm run dev      # http://127.0.0.1:4321
npm run check    # type and template check
npm run build    # static output in dist/
npm run preview  # serve the production build
```

## Project layout

```
src/
  core/        file detection, folder scan, names, errors, Exif read/write
  workers/     image converter (HEIC + canvas) and PDF split worker
  ui/          tool page scripts: converter (image tools) and splitter (PDF)
  components/  ToolPanel (image tools), PdfPanel (PDF), header, footer, ad slots
  pages/       one folder per tool, plus home and static pages
  i18n/        English UI strings
  lib/         i18n helpers, tool copy, ad and analytics loaders
  styles/      tokens and base styles
public/        headers, robots.txt, favicon
PLAN.md        product decisions, limits, error codes and build notes
```

## Deploy on Cloudflare

The site runs as a Cloudflare Worker with static assets. `wrangler.jsonc` points the Worker at `dist/` and serves `404.html` for missing pages. No Worker script runs.

In the Cloudflare dashboard, connect this Git repository (Workers & Pages > Create) and use:

| Setting | Value |
| --- | --- |
| Production branch | `master` |
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |
| Root directory (Path) | `/` |
| Build variable (optional) | `NODE_VERSION` = `22` |
| API token | leave the automatic token |

Every push to `master` deploys. `public/_headers` is copied into `dist/` and applied by Cloudflare.

## Add a tool page

1. Add the copy to `src/i18n/ui/en.json` under `tool.<slug>`.
2. Add the page under `src/pages/<slug>/index.astro`. Image tools reuse `ToolPanel.astro`; a new kind of tool gets its own panel and script.
3. Add the card to `src/pages/index.astro` and link it from the other tool pages.
4. Run `npm run check` and `npm run build`.

## License

MIT. See [LICENSE](LICENSE).
