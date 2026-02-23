# Chat Export Clean (Chrome MV3)

Chrome extension (Manifest V3) to export chats from:

- `https://chatgpt.com`
- `https://chat.com`

to clean:

- `.pdf`
- `.docx`

No logos, no banners, no external conversion services, no runtime CDN.

## Features

- Floating dropdown in chat pages:
  - `Export PDF`
  - `Export DOCX`
- SPA-friendly reinjection on route changes.
- Selection-aware export:
  - If text selection exists, exports the selected message range.
  - Otherwise exports full chat.
- Clean document output:
  - Times-style body text
  - Optional speaker labels
  - Preserved blocks (`p`, `list`, `quote`, `code`, `heading`)

## Architecture

- `content script`: detect chat/messages, normalize blocks, send export request.
- `service worker`: build PDF/DOCX blobs and trigger `chrome.downloads`.
- `options page`:
  - Settings in `chrome.storage.sync`
  - User TTF (strict PDF mode) in `chrome.storage.local` as base64

## Project structure

```text
.
├─ manifest.json
├─ src/
│  ├─ background.js
│  ├─ content.js
│  ├─ content.css
│  ├─ normalize.js
│  ├─ export_pdf.js
│  ├─ export_docx.js
│  ├─ options.html
│  ├─ options.css
│  └─ options.js
└─ vendor/
   ├─ pdf-lib.min.js
   ├─ docx.umd.js
   ├─ fontkit.umd.min.js
   └─ README.md
```

## Install (Load unpacked)

1. Open `chrome://extensions`.
2. Enable `Developer mode`.
3. Click `Load unpacked`.
4. Select this repository root folder.
5. Open `chatgpt.com` or `chat.com` and confirm the `Export` button appears.

## Options

Current options page includes:

- `page size`: `letter` or `a4`
- `font size`: default `12`
- `margins`: default `1 in`
- `include speakers`: default `true`
- `title mode`: `none` (default clean) or `minimal`
- `code font mode`: `mono` or `times`
- `upload TTF for strict PDF`
- `embedTimesTTF` toggle for strict font embedding in PDF

Defaults are clean:

- `titleMode = none`
- `includeSpeakers = true`
- `fontSize = 12`
- `marginInches = 1`

## File naming

Generated file names follow:

- `<chat-title>-YYYYMMDD.pdf|docx` when title exists
- `chat-export-YYYYMMDD.pdf|docx` fallback

## Permissions

Minimal permissions:

- `storage`
- `downloads`
- `host_permissions`:
  - `https://chatgpt.com/*`
  - `https://chat.com/*`

## QA checklist

Run these manual checks after loading unpacked extension:

1. Open chat page and verify `Export` dropdown is visible.
2. Export full chat to PDF and DOCX.
3. Select part of the conversation and export again to PDF and DOCX.
4. Validate output content:
   - no logos/watermarks/banners
   - text layout is readable and ordered
   - code blocks, lists, quotes are preserved
5. Validate typography and spacing:
   - body is Times-style (default)
   - default font size 12
   - margins about 1 inch
6. Options test:
   - change `page size` to A4 and export PDF
   - set `title mode = minimal` and verify title appears
   - toggle speakers and verify labels appear/disappear
7. Strict TTF mode:
   - upload a `.ttf` in options
   - enable `embedTimesTTF`
   - export PDF and verify file opens correctly
8. Error handling:
   - export with empty selection fallback (should export full chat or show clear message)
   - verify no extension crash in console

## Notes

- Runtime is offline-only once extension is installed.
- Vendored libraries are local in `vendor/`.
