# pdf-editor

A local-first PDF redaction tool that runs entirely in your browser. No server, no uploads — your files never leave your machine.

Built with vanilla JavaScript and [MuPDF.js](https://mupdf.com/) (via WebAssembly), it produces real PDF redaction annotations that permanently remove content, not just visual overlays.

## Features

- Open any PDF from disk
- Draw rectangular redaction boxes over sensitive content
- Move and reposition boxes
- Save a new PDF with content permanently redacted
- Single self-contained HTML file (works offline)

## Local Development

**Prerequisites:** Node.js 22+, Python 3

```bash
npm ci
python3 -m http.server 8000
# Open http://localhost:8000
```

## Production Build

The build produces a single `dist/index.html` with all assets (CSS, JS, WASM) inlined.

```bash
npm ci
npm run build
python3 -m http.server 8001 --directory dist
# Open http://localhost:8001
```

If you have [`just`](https://github.com/casey/just) installed:

```bash
just serve-dev   # dev server on :8000
just serve-prod  # build + prod server on :8001
```

## License

AGPL-3.0-or-later (MuPDF.js is GPL-licensed)
