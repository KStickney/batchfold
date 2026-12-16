# Plan: Folder Batch Image Converter

Brand: **Batchfold** — `batchfold.com`. First tool: HEIC / HEIF / WebP / AVIF / PNG → JPG, for a whole folder at once, in the browser, no upload.

Status: phases 1–7 done. Four tools are live, each page carries full copy and FAQ, ads are wired, and the build is ready for Cloudflare Pages. Phase 8 (more languages) waits for translated content.

What works today (tested in Chrome, dev and production build):
- Folder scan with subfolders, magic-byte detection, limits, error codes.
- HEIC / HEIF decode through libheif WebAssembly in a worker; WebP, AVIF, PNG, GIF and JPEG through the browser decoder.
- Output: valid baseline JPEG at the chosen quality (verified 1280×854 from a 1280×854 HEIC).
- Mode B: folder input or drag and drop, results packed into one ZIP and downloaded.
- Names sanitised and de-duplicated (`foto gato.HEIC` → `foto gato.jpg`).
- Bulk resize at `/resize-images/`: one longest side in pixels, output only gets smaller, large reductions go in half steps, output into `Resized/` or beside the originals with `-resized`.
- Split PDF by size at `/split-pdf-by-size/`: parts under a chosen size in MB, whole pages only, output into `Split/` or beside the originals as `name-part1.pdf`. Uses `pdf-lib` in a worker.

Tests run (headless Chrome, production build):
- Mode A, writing into the picked folder, with a stubbed folder picker: JPGs land in `JPG/` in the picked folder, JPEG magic bytes correct, originals untouched.
- Mode B, ZIP: 2 HEIC + 1 PNG converted, `.txt` skipped with E008, download arrives.
- 5,000 files: scan 1.7 s, convert 4.8 s, all 5,000 in the ZIP, table capped at 500 rows with a note.
- Stop during a run: 649 of 5,000 done, the rest marked Stopped, finished files kept.
- Second tool page: WebP → JPG works; a HEIC on that page is skipped with E020.
- Photo data: a HEIC with Exif came out with `DateTimeOriginal 2026:01:01 12:00:00`, make, model, orientation 1 and the new pixel size; GPS was absent by default and present with the box ticked. A JPEG source kept its date on a second pass.
- Bulk resize: 4032×3024 and 3024×4032 JPEGs and a 320×200 PNG at 800 px came out 800×600, 600×800 and 320×200 (small file untouched), each 8.8 MB photo → 294 KB. A HEIC at 640 px came out 640×480 with the date, the new pixel size and the GPS position. Setting was remembered after reload; ZIP named `batchfold-resized.zip`.
- Bulk resize into the picked folder, using a real directory handle from the browser's private file storage behind a stubbed picker: a `Resized/` subfolder was created, the four photos (including one in a subfolder) landed there with the right sizes (800×600, 600×800, 800×400, 320×200), the skipped `.txt` was not copied, and every original kept its bytes.
- Split PDF by size: a folder with an 8-page PDF, a PDF under the limit, a corrupt PDF and a `.txt`; setting 3 MB wrote `Split/big-part1.pdf` … each under 3,000,000 bytes with all 8 pages in order, copied the small PDF unchanged, failed the corrupt file with E009, skipped the `.txt` with E008, kept originals untouched; ZIP mode wrote `batchfold-split.zip`; next-to-originals mode wrote the parts beside the original and left the small PDF alone. Setting was remembered after reload.

Still open:
- Photo data is copied by our own code in `src/core/exif.ts`: the Exif block is read from HEIC, AVIF, JPEG, WebP or PNG, cleaned, and written into the JPG. Copied: date, camera, lens, exposure, ISO, colour space. Dropped: thumbnail, maker note, interoperability pointer, and the location unless the user turns it on. Orientation is set to 1 and the pixel size is set to the output size.
- Worker bundle is 1.9 MB because libheif is inlined. It is fetched on the first conversion, not on page load.
- **Ads are wired but off.** Set `ADSENSE_CLIENT` and the per-slot ids in `src/lib/ads.ts`. Tested with a dummy id: three ad units and the analytics beacon are inserted after the page is idle. With an empty id the module is removed from the build, so nothing extra ships. No `ads.txt` yet: it needs the publisher id, and a wrong file blocks ads.
- Analytics is wired but off. Set `CF_ANALYTICS_TOKEN` in the same file.
- A real iPhone HEIC file, Firefox and Safari with the native folder input, and the real folder dialog have not been tried.

Phase 1 notes:
- `npm run build` and `npm run check` pass. Dev server runs at `127.0.0.1:4321`.
- Dark and light themes both work from `prefers-color-scheme`.

---

## 1. Decisions up front

| Question | Decision | Why |
|---|---|---|
| Host | **Cloudflare Pages** | Free plan allows ads and commercial sites, free unlimited bandwidth, free Web Analytics, free bot protection. |
| Vercel? | **No** | Vercel Hobby is "personal or non-commercial use only" (Terms, section 4). Ads and AdSense were named as commercial use. A Pro plan costs $20/mo. |
| Netlify? | Allowed, **backup only** | Free plan has no non-commercial rule. Free tier is 100 GB/month, so a heavy month can hit the cap. |
| Oracle free tier / own server? | **Not needed** | Nothing is uploaded. The tool is static files plus browser code. A server adds cost, risk and a privacy claim we would have to defend. |
| Subdomain or path? | **Path on one domain** — `site.com/heic-to-jpg/` | Links and authority stay on one domain. Subdomains split ranking signals, need their own `ads.txt`, and need a second Search Console property. Use a subdomain only for a future app/account area. |
| Framework | **Astro** (static output) | Ships almost no JavaScript by default. Fast pages, good Core Web Vitals, and ads do not slow the tool. |

**Cost to launch:** domain ≈ $10–12/year. Hosting $0. Everything else $0.

### Brand

| Item | Value |
|---|---|
| Brand | **Batchfold** |
| Domain | **batchfold.com** (checked free on 12 Dec 2026 by RDAP; register it now, it can go any day) |
| Tagline | "Whole folders, converted." |
| First tool name | HEIC Folder Converter (page: `/heic-to-jpg/`) |
| Tool family name | Folder Converter (reused for WebP, AVIF, PNG) |
| Later tools | `/resize-images/` (live), `/split-pdf-by-size/` (live), `/folder-rename/` — the brand reads as "batch work", so it covers them |

Why this name: it is one word, 9 letters, easy to say in any language, and it states the difference (batch) instead of the file type. It is not tied to HEIC, so it survives the second and fifth tool. Backups, also checked free on the same date: `wholefolder.com`, `folderbatch.com`, `folderbee.com`. (`fileshift.com` is taken.)

Costs to check before buying: `.com` at Cloudflare Registrar is sold at cost, about $10.44/year. Avoid a cheap first year from a reseller that renews at $30.

---

## 2. Product definition

**One job:** "I have a folder of iPhone photos (or WebP/AVIF files). Give me JPGs, keep the dates, do not upload anything, no file limit."

**What makes it different from the 12 other converters:** the unit of work is a **folder**, not a file. Every complaint in the research was about limits, one-at-a-time flows and lost metadata.

### Input modes
| Mode | Browser | Read | Write back | Output |
|---|---|---|---|---|
| A. Folder picker | Chrome, Edge, Opera, Samsung Internet, Chrome Android 132+ | `showDirectoryPicker` | Yes | Files written into the folder, or a `JPG/` subfolder |
| B. Folder upload | All browsers | `<input webkitdirectory>` | No | One ZIP download |
| C. Drag files | All browsers | Drag and drop | No | One ZIP or single files |

`showDirectoryPicker` is Chromium only (Firefox and Safari do not ship it). Mode B is not a nice-to-have; it is the path for ~25% of visitors. Build it in the same phase, not later.

### The flow
1. User picks a folder. We scan it (names and sizes only — nothing is decoded yet).
2. We filter to supported types by **file signature**, not extension, and show a count.
3. User sets: output quality, optional max width/height, keep or drop GPS, output subfolder name.
4. Convert runs in a worker pool, one file at a time per worker, streaming writes.
5. Result table: file, before, after, status. Failures have a reason and a retry button.
6. Footer actions: open output folder (mode A), download ZIP (mode B), download CSV report.

### Rules that protect the user
- **Never overwrite the original file.** Default and recommended output: a new `JPG/` subfolder inside the picked folder. A secondary option writes next to the originals with a `-jpg` suffix. There is no overwrite mode in v1. Reason: overwrite cannot be undone, and one wrong click destroys a photo library.
- **Never delete anything.** Not even on cancel.
- Original folder is read once; the app writes only inside the picked folder.
- Cancel stops after the current file, and keeps what was already written.
- Settings are remembered. Files are not.

### Limits (client-side, honest, printed on the page)
- 10,000 files per run
- 80 MB per file
- 100 MP per image (guards against decompression bombs)
- Peak memory target: under 300 MB, by processing sequentially and freeing bitmaps

### Non-goals for v1
No cloud processing, no accounts, no API, no image editing, no "target KB" mode (that market is full), no cropping, no batch rename.

---

## 3. Error codes

Every error has a code, a user-facing message, and a next action. Codes are shown in small text so support and analytics can count them.

| Code | Name | User message | Action offered |
|---|---|---|---|
| E001 | UNSUPPORTED_BROWSER | "This browser cannot write into a folder. Use the ZIP option." | Switch to mode B |
| E002 | PERMISSION_DENIED | "You did not allow access to the folder." | Pick again |
| E003 | NOT_A_FOLDER | "That is a file, not a folder." | Pick again |
| E004 | NO_FILES | "No supported images found in this folder." | Show scanned count, list of skipped types |
| E005 | TOO_MANY_FILES | "This folder has N files. The limit is 10,000." | Convert the first 10,000 |
| E006 | FILE_TOO_BIG | "file.heic is 120 MB. The limit is 80 MB." | Skip list |
| E007 | TOTAL_TOO_BIG | "This folder is larger than 8 GB." | Convert a subfolder |
| E008 | UNSUPPORTED_TYPE | "file.x is not an image we can read." | Skip, show detected type |
| E009 | DECODE_FAILED | "file.heic is damaged and could not be read." | Retry, skip |
| E010 | METADATA_PARTIAL | "Saved, but the date could not be copied." | Warning only, not a failure |
| E011 | WRITE_FAILED | "Could not save file.jpg." | Retry |
| E012 | DISK_FULL | "The disk is full." | Stop run, keep finished files |
| E013 | ABORTED | "Stopped by you." | Resume |
| E014 | OUT_OF_MEMORY | "The browser ran out of memory. Reduce the batch size." | Retry smaller |
| E015 | HEIC_HDR | "This photo is HDR (10-bit). The JPG is tone-mapped." | Info row |
| E016 | NAME_CLASH | "Two files map to photo.jpg." | Auto `photo_2.jpg`, show it |
| E017 | ZIP_LIMIT | "ZIP is larger than 2 GB. The browser cannot build it." | Split into parts |
| E018 | WORKER_CRASH | "A converter stopped. The file is skipped." | Retry |
| E019 | IMAGE_TOO_BIG | "This image has more than 100 megapixels." | Skip, read before decode |

Rules: one code per row; a run summary counts codes; a failed file never stops the run.

---

## 4. Input validation and attack surface

The upload surface is zero, because nothing is uploaded. What is left:

### Files and names
- Read the **first 32 bytes** and check the ISO-BMFF `ftyp` brand (`heic`, `heix`, `hevc`, `mif1`, `msf1`, `avif`) plus real magic bytes for JPEG, PNG, WebP. Extension is a hint only.
- Reject a file whose detected type contradicts its extension? No — accept it, but label the true type in the report.
- Read `ispe` (pixel dimensions) from the container before decode. Reject above 100 MP. Also reject 0×0 and absurd aspect ratios.
- **Sanitize every output name:** NFKC-normalize, strip `/ \ : * ? " < > |`, strip control and bidi characters, strip leading dots, collapse whitespace, truncate to 120 bytes on a character boundary. Block Windows reserved names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`…). Why: ZIP entry names are user-controlled input, and a crafted name can escape the folder of the person who opens the ZIP (zip-slip).
- Never put a filename into `innerHTML`. Use `textContent`. Filenames are attacker-controlled.
- Deduplicate names case-insensitively (Windows and macOS are case-insensitive) and append `_2`, `_3`.

### Code and supply chain
- `libheif` (WASM) is self-hosted from our own domain, version-pinned, loaded lazily. No runtime CDN.
- No `eval`, no `new Function`, no remote JSON, no third-party script except ads and analytics.
- One dependency rule: a package is allowed only if it is unminified-readable, maintained, and pinned.

### Browser permissions used
File picker, clipboard (none), storage (IndexedDB for prefs only). Nothing else. `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`.

### Headers (Cloudflare Pages `_headers`)
```
/*
  Content-Security-Policy: default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' https://pagead2.googlesyndication.com https://adservice.google.com 'unsafe-inline'; connect-src 'self' https://pagead2.googlesyndication.com https://googleads.g.doubleclick.net; frame-src https://googleads.g.doubleclick.net https://tpc.googlesyndication.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; upgrade-insecure-requests
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Resource-Policy: same-origin
```
Deliberate omission: **no `Cross-Origin-Embedder-Policy: require-corp`**. With `require-corp` the page becomes cross-origin isolated, and third-party ad iframes that do not send `Cross-Origin-Resource-Policy` get blocked. So: no `SharedArrayBuffer`, no multithreaded WASM. Use separate workers (module workers) instead. Slower by maybe 10–20% on big folders; ads keep working. That trade is correct for an ad-funded site.

`frame-ancestors 'none'` also blocks other sites from embedding the tool.

### Abuse
- No backend, so nothing to rate-limit, no queue, no keys to leak.
- Cloudflare free: Bot Fight Mode on, WAF managed rules on, "Under Attack" available as a switch.
- Hotlinking of the WASM file is possible but harmless; block with `Cross-Origin-Resource-Policy: same-origin`.
- CPU is the user's own. A runaway loop is the only real risk: cap concurrency at `min(4, hardwareConcurrency - 1)` and yield between files.

---

## 5. Storage

Nothing is stored. Say it plainly, and make it true.

| Layer | Used for | Content | Retention |
|---|---|---|---|
| No server / no bucket / no database | — | — | — |
| `localStorage` (< 5 KB) | UI prefs | quality, max width, GPS toggle, last output folder name | Until cleared |
| `IndexedDB` (optional) | Saved directory handles (Chromium only) | handle + display name, no file bytes | Until cleared, one-click "forget" |
| Memory (ZIP assembly) | Mode B finished files, held chunked until the ZIP is built | finished JPGs or PDFs during the run | Freed when the tab refreshes or closes; no disk storage |
| Memory | decode and encode buffers | one image at a time | Freed per file |
| Cookies | ads consent only (Google certified CMP) | consent string | per CMP policy |

Add a "Privacy" panel in the tool: a one-click "delete saved permissions and settings" button, so the promise is checkable.

The page sells the privacy angle, so it must hold. Ads scripts are third-party and do collect data: the privacy policy must say that, and the ad slot must not sit above the privacy claim.

---

## 6. Monetization and ad layout

### Network decision: **Google AdSense first**

| Network | Entry rule | Payout | Fits this site? |
|---|---|---|---|
| **AdSense** | Approval only, no traffic minimum | 80% of revenue after fees (about 68% for Google Ads demand) | **Yes.** Consumer audience, global, no traffic gate. |
| Carbon Ads | Invite or apply at 10k pageviews; **exclusive — cannot run next to AdSense** | $1.50–$2.30 CPM | No. Developer audience; photo users are not buyers. |
| EthicalAds | **50,000 pageviews/month**, and must be the only ad on the page | about $2.25–$2.75 CPM | Later. Wrong audience for v1. |
| Ezoic | 250k monthly users for new sites | revenue share | No. Heavy script, changes layout. |

So: **AdSense now.** It generates more because it fills every slot through an auction and does not need traffic. The "good content" goal is reached by control, not by picking a smaller network:

1. Category blocks in the AdSense account: crypto, dating, gambling, "download" software, weight loss.
2. Review the creative report monthly and block repeat bad advertisers by URL.
3. Fixed slots only. No anchor ads, no vignettes, no interstitials, no in-feed.
4. Ads load after the tool is interactive, never in front of it.
5. Apply for Carbon as a second source **only** if a page can be given to it alone (their exclusivity rule). Not in v1.

### AdSense approval reality
Tool pages with little text get rejected for "low value content". So each tool page needs real content before applying:
- 700–900 words: what HEIC is, why Windows cannot open it, when to convert, when not to
- a spec/limits table, 6–10 FAQ items with real answers
- screenshots of the actual tool
- About, Contact, Privacy, Terms pages

### Layout rules
- Fixed-height ad containers sized in CSS, so no layout shift (CLS stays at 0).
- Max 2 units on mobile, 3 on desktop. One in-content unit after the result table. One sidebar unit on desktop only.
- Nothing above the primary button. Nothing that looks like a button ("Download now" fake ads).
- Label every unit "Advertisement". Style the slot with the same border radius and muted background as the page.
- No ads while a run is in progress. Ads make the page busy and the user is watching a progress bar.
- Block low-quality AdSense categories (crypto, dating, gambling, "download" software) in the account settings.
- Load ad scripts after the tool is interactive (`requestIdleCallback`).
- Google's certified consent message (free CMP) for EEA/UK/CH, plus `ads.txt` at the domain root, plus a cookie section in the privacy policy. Use Google Consent Mode v2.

### Ad slot map (built)

| Page | Slot id | Variant | Mobile |
|---|---|---|---|
| Home | `home-hero` | wide | hidden |
| Home | `home-mid` | inline | shown |
| Home | `home-end` | inline | shown |
| Tool | `tool-mid` | inline, after results | shown |
| Tool | `tool-bottom` | inline, after FAQ | shown |
| Tool | `tool-side` | side, 250 px | hidden |

Every slot has a reserved height, so the page does not move when the ad arrives. Two units on a phone, three on a desktop.

### Where the money is
Ad revenue on tool pages is low per visit (roughly $1–3 RPM for this kind of traffic). The lever is **return visits and long sessions** (batch runs take minutes), not page views. Keep the second tool page one click away ("also: WebP to JPG") to raise pages per session.

---

## 7. Design direction

Goal: look like a paid product, not a tool farm. The tool is the hero.

**Look**
- Warm off-white page (`#FAFAF8`), near-black text (`#14161A`), one accent (deep teal `#0E7C6B`), muted grey borders (`#E4E4DF`).
- Two fonts: Inter (or Geist) for text, JetBrains Mono for numbers, sizes and timecodes. Numbers in mono make the result table look engineered.
- 8 px spacing scale, 12 px radius, one soft shadow, no gradients, no glass, no emoji.
- Icons: Lucide, 1.5 px stroke.
- Dark mode via `prefers-color-scheme`, same accent.
- Motion: only progress and row transitions, 120–160 ms, respect `prefers-reduced-motion`.

**Layout**
- Header: wordmark, "All tools", a small "No upload" badge.
- One H1 with the exact job ("Convert a folder of HEIC photos to JPG"), one subline, then the drop zone. No hero image.
- Three-step strip: Pick folder → Convert → Save, with real state.
- Result table: mono sizes, per-row status, sticky summary bar with totals.
- Below: help content, FAQ (schema.org `FAQPage`), then footer.

**Quality bar**
- First JS under 100 KB gzipped; WASM loaded only when the first HEIC appears.
- Works at 360 px width with one thumb.
- Keyboard: pick folder, start, cancel, retry all reachable; progress in `aria-live="polite"`.
- Focus rings visible on every control. Contrast ≥ 4.5:1.
- Empty, loading, running, done and failed states all designed, not just designed-for-success.

**Skeleton**
```
/
  index.html                 all tools, one card each (English, no prefix)
  heic-to-jpg/index.html     the tool page (canonical: /heic-to-jpg/)
  webp-to-jpg/index.html     second page, same UI, different copy
  de/heic-to-jpg/  es/heic-to-jpg/  pt-br/heic-to-jpg/  ja/heic-to-jpg/   localized pages
  about/  privacy/  terms/  contact/
  _headers  _redirects  ads.txt  robots.txt  sitemap.xml
src/
  core/      scan.ts  detect.ts  exif.ts  convert.ts  names.ts  errors.ts  zip.ts  fs.ts
  workers/   convert.worker.ts
  ui/        DropZone  ResultTable  ProgressBar  Settings  PrivacyPanel  AdSlot
  styles/    tokens.css  base.css
```

Stack: Astro + TypeScript, `libheif-js` (WASM) for HEIC, `exifr` read + `piexifjs` write, `fflate` for ZIP, no UI framework. Vanilla islands keep the bundle small. (Astro's `filesystem` i18n routing is set from day one; see section 8.)

---

## 8. Languages

Build the language system in phase 1, not after launch. Retrofitting URLs and `hreflang` costs a re-index.

| Rule | Choice |
|---|---|
| URL shape | English at the root (`/heic-to-jpg/`), others prefixed (`/de/heic-to-jpg/`) |
| Library | Astro built-in i18n routing + a plain JSON dictionary per language. No i18n framework. |
| What gets translated first | App UI strings (buttons, errors, states), page title, H1, meta description |
| What gets translated second | Help content and FAQ, only for languages that show traffic |
| Tags | `<html lang>`, `hreflang` on every page including `x-default`, per-language canonical |
| Fallback | Missing string falls back to English and logs the key in dev. Never ship a half-translated UI silently. |

**Launch order:** English first and alone. Add German, Brazilian Portuguese, Spanish and Japanese once Search Console shows demand, because the largest markets for "heic to jpg" are the US, Germany, Brazil, Japan and India. Each language needs translated *content*, not machine text, before it earns ads.

**How to add a language** (about 1 hour per language, no code changes):
1. Copy `src/i18n/ui/en.json` to `src/i18n/ui/de.json` and translate it. A missing key falls back to English and logs a warning in dev.
2. Copy `src/pages/heic-to-jpg/index.astro` to `src/pages/de/heic-to-jpg/index.astro` and translate the prose and the FAQ.
3. Add `'de'` to `LIVE_LOCALES` in `src/lib/i18n.ts`. That turns on `hreflang`, the language alternates and the sitemap entries.

The page frame, the settings and the run itself need no work: every string is read from the locale file.

---

## 9. Build phases

| Phase | Work | Result |
|---|---|---|
| 0 | This plan; domain and Cloudflare account | Decisions locked |
| 1 | ✅ Astro skeleton, design tokens, layout, static pages (About/Privacy/Terms) | Looks like a product |
| 2 | ✅ Detection, folder scan, result table, error codes | Modes A and B scan correctly |
| 3 | ✅ Conversion core in a worker, progress, cancel (EXIF still open) | The real job works |
| 4 | ✅ Mode B (folder input + ZIP) and mode C (drag and drop) | Works in Firefox and Safari |
| 5 | ✅ Content, FAQ, schema, sitemap, internal links, second tool page | Ready for search |
| 6 | ✅ Ad slots, consent, analytics, Cloudflare headers (ids still empty) | Ready to apply for AdSense |
| 7 | ✅ 5,000-file run, stop test, mobile check, mode A test | Launch |
| 8 | Second language: needs translated content, so it waits for traffic | Growth |

Test set to build in phase 2 and keep: HEIC 8-bit, HEIC 10-bit HDR, HEIC with GPS, HEIC Live Photo pair (`IMG_1234.HEIC` + `.MOV`), corrupt HEIC, WebP animated, AVIF with alpha, PNG 16-bit, 5,000 generated files, a filename with spaces, emoji, 200 characters, and `../`.

---

## 10. Decided

1. **Brand:** Batchfold, `batchfold.com`. Register it before phase 1.
2. **Languages:** system from day one, English only at launch, add locales on demand (section 8).
3. **Output:** new `JPG/` subfolder by default. Option for `-jpg` suffix next to originals. No overwrite mode.
4. **Ads:** AdSense first, with category blocks, fixed slots, and no anchor or interstitial units.

Still open (answer when it matters): whether mode B (ZIP for Firefox and Safari) ships at launch or one week later.
