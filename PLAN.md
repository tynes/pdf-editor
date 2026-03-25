# PDF Redaction App Plan

## Goal

Build a small browser-only HTML + JavaScript app that:

- Lets a user load a PDF from local disk.
- Renders the PDF in the browser for viewing.
- Lets the user click a `Redact` button, then click-drag to draw a black rectangle.
- Automatically exits draw mode after the rectangle is created.
- Lets the user click-drag existing redaction boxes to reposition them.
- Lets the user save a new PDF to local disk.
- Keeps document data on the user's machine with no backend processing.

## Important Security Constraint

A black rectangle drawn on top of an existing PDF is **not** a safe redaction by itself. If the exported PDF still contains the original text/vector content underneath the rectangle, the hidden content may still be extractable.

For a simple, privacy-preserving first version, the safest browser-only approach is:

1. Render each PDF page to a canvas in the browser.
2. Paint the redaction rectangles directly onto the rendered page image.
3. Build a brand new PDF from those flattened page images.

This removes the original underlying text from the exported file because the output PDF is image-based.

Tradeoff:

- Pros: simple, static, browser-only, privacy-preserving.
- Cons: output PDF loses selectable/searchable text and may be larger than the original.

## Recommended Architecture

### Option A: Practical static app

Use a few static files:

- `index.html`
- `app.js`
- `styles.css`
- vendored browser libraries in a local `vendor/` folder

This is still fully static and hostable from any simple file server or static host. No backend is required.

### Option B: Single-file distribution

After the app works, optionally create a release build that inlines CSS, app JS, and library bundles into one HTML file.

This meets the "single static file" goal, but it should be treated as a packaging step, not the starting point. Trying to develop everything as one literal file from day one will make iteration harder.

## Recommended Libraries

### 1. `pdf.js`

Use Mozilla `pdf.js` to:

- Load PDFs from a local file input.
- Render pages to `<canvas>`.
- Access page viewport dimensions.

This is the standard browser-side choice for PDF viewing.

### 2. `pdf-lib`

Use `pdf-lib` to create the exported PDF:

- Create a new PDF document in memory.
- Embed each rasterized page image.
- Save the generated PDF as bytes for download.

Alternative: `jsPDF` could also work, but `pdf-lib` is usually cleaner for page-by-page PDF assembly.

## Core UX

### Toolbar

Top toolbar should include:

- `Open PDF`
- `Redact`
- `Save`

Optional but useful additions:

- `Delete Selected`
- `Clear All`
- zoom controls

### Interaction modes

Use two primary modes:

- `idle/select-move`
- `draw-redaction`

Behavior:

1. User opens a PDF.
2. User clicks `Redact`.
3. Cursor changes to crosshair.
4. User click-drags on a page overlay to draw a rectangle.
5. On pointer release:
   - finalize the rectangle
   - fill it black
   - deactivate `Redact`
   - switch to select/move mode
6. In move mode, user can drag an existing redaction box to reposition it.

## Rendering Model

Each PDF page should be rendered like this:

- base canvas for the PDF page image
- absolutely-positioned overlay layer above the canvas
- redaction rectangles rendered inside the overlay

Suggested DOM shape per page:

```html
<div class="page-shell">
  <canvas class="pdf-canvas"></canvas>
  <div class="overlay-layer"></div>
</div>
```

The overlay layer handles:

- drawing the in-progress drag rectangle
- rendering saved redaction boxes
- pointer interactions for moving boxes

## Data Model

Track redactions in app state as structured objects:

```js
{
  id: "r1",
  pageIndex: 0,
  x: 120,
  y: 220,
  width: 180,
  height: 32
}
```

Recommendation:

- Store coordinates relative to the rendered page size currently shown in the browser.
- Also store the page's rendered width/height or a normalized coordinate system so boxes can be mapped reliably during export.

For a first version, normalized coordinates are easiest:

```js
{
  id: "r1",
  pageIndex: 0,
  xPct: 0.24,
  yPct: 0.41,
  wPct: 0.18,
  hPct: 0.05
}
```

This makes resizing, zooming, and exporting more predictable.

## Save / Export Strategy

### Export pipeline

When the user clicks `Save`:

1. Create a new PDF document in memory.
2. For each page:
   - render the original PDF page to an offscreen canvas at export scale
   - paint every redaction rectangle onto that canvas as solid black
   - convert the canvas to PNG or JPEG bytes
   - add a matching page to the new PDF
   - embed the image to fill the page
3. Serialize the new PDF.
4. Trigger a browser download using a Blob and object URL.

### Why this is the right first implementation

This approach makes the exported PDF visually faithful and much safer than overlay-based masking. It stays entirely in-browser and avoids the complexity of editing PDF internals directly.

## Options For Preserving Searchable / Selectable Text

Preserving live text while still performing safe redaction is possible in theory, but it is much harder than the rasterized MVP.

### Option 1: Use a browser-side PDF engine with true redaction support

Best fit if searchable/selectable text is a real product requirement.

Approach:

- Use a PDF engine that can edit PDF internals in the browser, ideally via WebAssembly.
- Apply redactions by actually removing or rewriting the affected PDF content, not just covering it visually.
- Save the modified PDF while leaving non-redacted text and vector content intact.

Why this is attractive:

- Search/select can remain available outside the redacted regions.
- Output can preserve more of the original PDF structure.
- This is conceptually the closest to how full PDF editors implement redaction.

Tradeoffs:

- Heavier dependency and integration cost.
- Likely licensing/product decision depending on the engine.
- More difficult testing surface than the rasterized export.

Recommended candidate for a spike:

- MuPDF WebViewer / MuPDF.js, because it explicitly advertises in-browser permanent redaction support.

### Option 2: Rebuild the PDF with open browser tooling

Possible, but this is a substantial R&D project rather than a near-term MVP.

Approach:

- Use `pdf.js` to inspect page text and drawing data.
- Detect which text runs, glyphs, images, or vector objects intersect the redaction rectangles.
- Rebuild a new PDF that omits or rewrites those objects while preserving the rest.

Why this is attractive:

- Could stay within mostly open browser-side tooling.
- Could preserve selectable/searchable text outside the redacted areas.

Tradeoffs:

- Hard to get right for kerning, ligatures, embedded fonts, rotations, clipping, transparency, and mixed vector/image content.
- Requires deep PDF internals work.
- Risk of subtle information leaks if any underlying object survives under a redaction.

Recommendation:

- Do not treat this as part of the MVP.
- Only pursue it if the project explicitly accepts a longer research phase.

### Option 3: Raster export plus a reconstructed text layer

This is the least trustworthy option and should not be the default plan.

Approach:

- Flatten each page to an image for privacy-preserving visual output.
- Attempt to add back a synthetic text layer for non-redacted text so search still works.

Why it is tempting:

- Seems simpler than true PDF-native redaction.
- Could restore some searchability.

Why it is risky:

- Text fidelity may not match the original layout.
- Selection behavior may feel inconsistent.
- A bad reconstruction strategy can leak information through leftover positions or hidden content.

Recommendation:

- Avoid this unless there is a very constrained use case and a careful security review.

## Recommendation On Text Preservation

For the first release, keep the rasterized export as the primary implementation because it is the simplest privacy-safe path.

If preserving live text becomes a hard requirement, the next step should be a technical spike on a browser-side PDF engine with true redaction support. That is a better direction than trying to fake safe redaction with visual overlays or reconstructed text layers.

## Security Note

PDF redaction is easy to get wrong. Even some approaches that remove visible text have historically leaked information through residual positioning or PDF structure data. Any path that tries to preserve live text should be treated as security-sensitive and validated carefully.

## Implementation Phases

## Phase 1: Static shell

- Create the base HTML page.
- Add toolbar layout and page container.
- Add file input and button wiring.
- Add minimal CSS for toolbar, page stack, and overlay positioning.

Deliverable:

- A static page with UI skeleton and no PDF logic yet.

## Phase 2: PDF loading and viewing

- Load `pdf.js`.
- Read the selected PDF with `FileReader` or `arrayBuffer()`.
- Render each PDF page to a canvas.
- Stack pages vertically in a scrollable document viewer.
- Disable `Redact` and `Save` until a PDF is loaded.

Deliverable:

- User can open a local PDF and see all pages in-browser.

## Phase 3: Draw redactions

- Add app mode state.
- When `Redact` is active, use pointer events on the page overlay.
- On pointer down, record start position.
- On pointer move, show a temporary drag rectangle.
- On pointer up, finalize the box if width/height exceed a small threshold.
- Auto-switch back to move/select mode after creating the rectangle.

Deliverable:

- User can create a redaction box by dragging on a page.

## Phase 4: Move redactions

- Render existing redaction rectangles as positioned overlay elements.
- Allow pointer dragging on a redaction element to move it.
- Constrain movement within the page bounds.
- Add selected state styling if useful.

Deliverable:

- User can reposition redaction boxes after placement.

## Phase 5: Export a privacy-preserving PDF

- Add export code using `pdf-lib`.
- Render each page to an export canvas.
- Apply all redactions onto the canvas bitmap.
- Build a new PDF from the redacted page images.
- Download the generated file locally.

Deliverable:

- User can save a new PDF whose redacted areas are baked into the page images.

## Phase 6: Hardening and polish

- Add basic error handling for invalid PDFs.
- Support multi-page documents reliably.
- Add loading state during export.
- Add basic delete/clear controls.
- Add a filename convention like `original.redacted.pdf`.
- Test on large PDFs and adjust export scale for memory/performance balance.

Deliverable:

- Stable MVP ready for static hosting.

## Event Handling Details

Use Pointer Events instead of separate mouse/touch code:

- `pointerdown`
- `pointermove`
- `pointerup`
- `pointercancel`

This keeps the implementation simpler and works better across devices.

During draw mode:

- pointer capture should stay with the page overlay while dragging
- create the rectangle regardless of drag direction by normalizing negative width/height

During move mode:

- track pointer offset from the rectangle origin so the box does not jump
- clamp the box inside page bounds

## File Structure Recommendation

Suggested development structure:

```text
/
  index.html
  app.js
  styles.css
  vendor/
    pdf.min.js
    pdf.worker.min.js
    pdf-lib.min.js
```

If a single-file release is required later:

- inline `styles.css` into `<style>`
- inline `app.js` into `<script>`
- optionally inline library bundles too

## Privacy Requirements

To keep data local:

- Do not upload files anywhere.
- Do not call any backend API.
- Do not depend on a server for PDF processing.
- Prefer local bundled libraries over CDN-hosted libraries for production.

Note:

- If libraries are loaded from a CDN, the PDF still may not be uploaded, but the page load will contact third-party servers. For a privacy-focused tool, local vendored assets are better.

## Known Limitations of the MVP

- Exported PDFs will be rasterized, not true vector-preserving edits.
- Searchable/selectable text will be lost in the output.
- File size may increase.
- Password-protected PDFs may not work initially.
- No undo/redo in the first version unless explicitly added.
- Resize handles for existing redaction boxes can wait until after MVP.

## Out of Scope for the First Version

- True content-stream redaction that preserves vector text elsewhere in the PDF.
- OCR regeneration after export.
- Collaborative editing.
- Backend storage or sync.
- Signature/form preservation.

## Suggested Acceptance Criteria

- User can open a local PDF in the browser.
- User can click `Redact`, drag a rectangle, and see a black box appear.
- After drawing, the app returns to move/select mode automatically.
- User can drag an existing black box to reposition it.
- User can save a redacted PDF to disk locally.
- Exported PDF does not expose the redacted underlying text because pages are flattened before saving.
- App works as a static site with no backend.

## Recommended Build Order

1. Implement viewing with `pdf.js`.
2. Add overlay layers and redaction drawing.
3. Add move/select interactions.
4. Add export to a new flattened PDF.
5. Add cleanup, error states, and quality improvements.

## Final Recommendation

Proceed with a fully static browser app and treat secure redaction as an export-time page flattening operation. That is the simplest architecture that satisfies the privacy goal without needing backend processing.

If later you need "true" PDF-native redaction while preserving vector text and structure, that becomes a much more advanced PDF internals project and should be scoped separately from this MVP.
