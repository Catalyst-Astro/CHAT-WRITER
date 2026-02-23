# Vendored libraries (offline runtime)

These files are checked into the repo so the extension does not depend on any runtime CDN.

- `pdf-lib.min.js` from `pdf-lib@1.17.1` (`dist/pdf-lib.min.js`)
- `docx.umd.js` from `docx@9.5.1` (`dist/index.iife.js`)
- `fontkit.umd.min.js` from `@pdf-lib/fontkit@1.1.1` (`dist/fontkit.umd.min.js`)

All scripts are loaded locally via `importScripts` in `src/background.js`.
