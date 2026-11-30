# AutoDS PWA icons — PNG upload steps (REQUIRED for installability)

## Why this file exists

Chrome's installability check requires **PNG** icons (192x192 and
512x512). The AutoDS manifest previously listed SVG-only icons, so
`beforeinstallprompt` never fired and the install button never showed.

The PNGs were generated locally from the SVG design
(`frontend/scripts/make-pwa-icons.py`, Pillow + numpy) and are ready in
this staging directory. **The GitHub push tool is text-only and cannot
push binary PNG files**, so the PNGs must be uploaded through the
GitHub web UI. Until they are uploaded, installability is NOT fixed —
do not claim the install prompt works on a real device yet.

## Local files (already staged here)

| Local file | Size |
|---|---|
| `icons/icon-192.png` | 192x192, 9,699 bytes |
| `icons/icon-512.png` | 512x512, 29,299 bytes |
| `icons/icon-maskable.png` | 512x512 maskable, 20,941 bytes |

Source of truth in the repo (same files, same bytes):
`frontend/public/icons/icon-192.png`,
`frontend/public/icons/icon-512.png`,
`frontend/public/icons/icon-maskable.png`.

## Upload 1 — gh-pages branch (the LIVE demo — do this first)

The demo at https://rzatkv.github.io/AutoDS/ is served from the
`gh-pages` branch, so these three files must land there for the live
demo to become installable. The manifest, `sw.js` and `index.html`
text changes reach `gh-pages` with the normal demo deploy; the PNGs
do not — upload them by hand:

1. Open https://github.com/rzatkv/AutoDS/tree/gh-pages/icons
   (the `icons/` folder already exists on `gh-pages` with the SVGs).
2. Click **Add file → Upload files**.
3. Drag in the three local files:
   - `icons/icon-192.png`
   - `icons/icon-512.png`
   - `icons/icon-maskable.png`
4. Commit directly to the `gh-pages` branch
   (commit message suggestion: `Add PWA PNG icons (192/512/maskable)`).
5. Verify each file opens at:
   - https://rzatkv.github.io/AutoDS/icons/icon-192.png
   - https://rzatkv.github.io/AutoDS/icons/icon-512.png
   - https://rzatkv.github.io/AutoDS/icons/icon-maskable.png

## Upload 2 — main branch (the repo source)

Same three files, different destination path:

1. Open https://github.com/rzatkv/AutoDS/tree/main/frontend/public/icons
2. Click **Add file → Upload files**.
3. Drag in the same three local files.
4. Commit directly to the `main` branch
   (commit message suggestion: `Add PWA PNG icons (192/512/maskable)`).
5. Verify each file opens at:
   - https://github.com/rzatkv/AutoDS/blob/main/frontend/public/icons/icon-192.png
   - https://github.com/rzatkv/AutoDS/blob/main/frontend/public/icons/icon-512.png
   - https://github.com/rzatkv/AutoDS/blob/main/frontend/public/icons/icon-maskable.png

## After both uploads — verify installability for real

1. Hard-refresh the demo (or clear site data) so the new service
   worker (`autods-v2`) and manifest are picked up.
2. In Chrome DevTools → **Application → Manifest**: confirm the three
   PNG icons are listed and no installability errors are shown.
3. In DevTools → **Application → Service Workers**: confirm
   `autods-v2` is active.
4. On a real Android phone (Chrome): open the demo, wait for the
   install button in the header (نصب برنامه / Install app), or use
   Chrome menu → **Install app / Add to Home screen**.
5. Only after step 4 succeeds on a real device may installability be
   called verified.

## Text changes that go with this (pushed normally, not by hand)

- `frontend/public/manifest.webmanifest` — PNG icons first (192 any,
  512 any, 512 maskable), SVG entries kept after as fallback;
  `"id": "/AutoDS/"` added.
- `frontend/index.html` — `apple-touch-icon` now `./icons/icon-512.png`.
- `frontend/public/sw.js` — cache `autods-v2`; per-item `cache.add`
  with `.catch()` instead of `cache.addAll`.
- `frontend/src/styles.css` — `.layout-topbar` gets `flex-wrap: wrap`
  so the header's right cluster (incl. the install button) wraps
  instead of overflowing off-screen on narrow phones.
- `frontend/src/__tests__/pwa.test.tsx` — manifest PNG-first, SW
  hardening, and InstallButton tests.
- `frontend/scripts/make-pwa-icons.py` — the reproducible generator.

## Fonts (also binary — same browser-upload route, same reason)

The demo build self-hosts Poppins + Vazirmatn via @fontsource. The woff/woff2
files in `dist/assets/` cannot be pushed through the text-only push tool either.
Until they are on gh-pages, the live demo falls back to system fonts (Latin text
will NOT render in Poppins, Persian will NOT render in Vazirmatn) — so the
design-parity visual check needs these uploaded too.

- Local source: `~/workspace/autods/frontend/dist/assets/*.woff` + `*.woff2`
  (also present in this staging dir under `assets/`).
- Destination: gh-pages branch, folder `assets/` (same hashed filenames —
  upload the whole set in one multi-file drag-and-drop; ~50 files).
- The demo branch does NOT need them (only the built demo serves them).
- Verify after upload: open https://rzatkv.github.io/AutoDS/assets/poppins-latin-400-normal-CJDn6rn8.woff2
  (expect HTTP 200 + a font download, not 404), then reload the demo and check
  the Latin text renders in Poppins and Persian in Vazirmatn.

## History note (2026-11-29, round-3 coordinator)

An attempt to upload `icons/icon-192.png` via the GitHub MCP
`create_or_update_file` tool with base64 content FAILED: the tool base64-encodes
its input, so the stored file was the base64 TEXT (12,932 bytes, md5-verified
mismatch), not PNG bytes. The corrupt file (commit ff652a03) was deleted again
(commit 9579b052); gh-pages is clean. Do NOT retry the MCP route for binaries —
use the browser upload above.
