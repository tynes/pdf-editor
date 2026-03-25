# PDF Redaction App Plan

## Decision

Use `mupdf.js` as the single PDF engine for this project.

This plan assumes AGPL use is acceptable for the project. That removes the main licensing blocker and lets us use MuPDF's browser-side PDF editing APIs directly instead of building around a rasterized export workflow.

## Goal

Build a static HTML + JavaScript app that:

- loads a PDF from local disk
- renders it in the browser
- lets the user click `Redact`, then click-drag a rectangle
- exits draw mode immediately after the rectangle is created
- lets the user drag existing redaction boxes to reposition them
- saves a new redacted PDF back to local disk
- keeps all document processing on the user's machine with no backend

## Why MuPDF Is The Right Choice

MuPDF is a good fit here because it gives us the part that the earlier plan could not: real PDF-native redaction in the browser.

Benefits:

- It can edit PDFs in-browser through WebAssembly, so no backend is required.
- It supports PDF redaction as a document operation, not just a visual overlay.
- It can save a real PDF after redactions are applied.
- It preserves searchable/selectable text and vector content outside the redacted regions.
- It lets us keep a very small custom UI instead of depending on a full hosted service.
- It keeps the privacy model simple: the PDF stays local and never needs to leave the browser.

This is better for the final document than flattening every page to an image, because flattening would discard live text from the entire file.

## Scope

The first version should focus on a minimal redaction workflow:

- open local PDF
- display pages
- add redaction rectangles
- move redaction rectangles
- save a new PDF with redactions applied

Do not expand scope yet into comments, highlights, resize handles, OCR, cloud sync, or collaborative editing.

## Architecture

### App model

The app should remain fully static:

- `index.html`
- `styles.css`
- `app.js`
- `justfile`
- `scripts/build.mjs`
- `dist/`
- local MuPDF browser assets in `vendor/mupdf/`

No backend services should exist.

### MuPDF model

Use `mupdf.js` in the browser as the PDF engine for:

- loading the original PDF bytes
- rendering pages
- creating redaction annotations or equivalent redaction data
- applying redactions during export
- saving the resulting PDF bytes

### Build and dev tooling

The repo should include a `justfile` for the common workflows:

- `build`
- `serve-dev`
- `serve-prod`

The `build` recipe should produce a single self-contained production HTML file in `dist/`.

Planned behavior:

- bundle app JavaScript
- minify JavaScript
- minify CSS
- inline CSS into the final HTML
- inline app JavaScript into the final HTML
- inline or embed the MuPDF browser assets needed by production, including the WASM payload
- write a single-page production artifact such as `dist/index.html`

Recommended implementation:

- use a small Node build script at `scripts/build.mjs`
- use build-time tooling such as `esbuild` for bundling/minification
- have the build script assemble the final HTML rather than relying on a framework

Planned `justfile` shape:

```just
build:
    node scripts/build.mjs

serve-dev:
    python3 -m http.server 8000

serve-prod: build
    python3 -m http.server 8001 --directory dist
```

Important note:

- a true single-file production build requires handling MuPDF's browser JS and WASM assets explicitly, so this should be treated as part of the planned build system rather than an afterthought

### Viewer model

Each page should render as:

- a canvas for the page image
- an absolutely positioned overlay for interaction handles and preview rectangles

Suggested page DOM:

```html
<div class="page-shell">
  <canvas class="page-canvas"></canvas>
  <div class="page-overlay"></div>
</div>
```

The overlay is responsible for:

- draw-mode drag feedback
- showing placed redaction rectangles
- hit testing for move/select interactions

## Important Implementation Choice

Keep the redaction rectangles in app state during editing, and apply them to a fresh export document only when the user clicks `Save`.

That gives us a safer editing model:

- the source PDF loaded in memory remains unchanged while the user edits
- the preview remains fast because it is just rendered pages plus overlay rectangles
- export can replay the redactions onto a fresh MuPDF document, apply them destructively, and save a new file

This avoids mutating the working document too early.

## Data Model

Store redactions in normalized page coordinates so they survive zoom and rerendering.

Example:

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

At render time:

- convert normalized values into overlay pixels

At export time:

- convert normalized values into MuPDF page coordinates

## Coordinate Strategy

Use one canonical coordinate system for app state:

- normalized page coordinates in percentages

Use conversion helpers for:

- overlay pixels to normalized coordinates
- normalized coordinates to MuPDF page coordinates
- MuPDF page coordinates to rendered canvas coordinates

This will prevent drift between draw, move, rerender, and export.

## Toolbar And Interaction Model

Top toolbar:

- `Open PDF`
- `Redact`
- `Save`

Useful follow-up controls after MVP:

- `Delete Selected`
- `Clear All`

Modes:

- `idle`
- `draw-redaction`
- `move-redaction`

Behavior:

1. User opens a PDF.
2. User clicks `Redact`.
3. Cursor switches to crosshair.
4. User click-drags a rectangle on a page overlay.
5. On pointer release:
   - normalize the rectangle
   - add it to app state
   - exit draw mode
   - return to idle/move mode
6. In idle mode, the user can drag an existing rectangle to reposition it.

## Rendering Strategy

Use MuPDF to render each page to a canvas.

Recommended behavior:

- render pages at a readable default scale
- stack pages vertically in a scrollable container
- rerender pages on zoom only if zoom is later added
- keep redaction previews in the overlay layer rather than baking them into the canvas during editing

This keeps the editing UX simple and avoids unnecessary document mutation while the user is still placing boxes.

## Export Strategy

When the user clicks `Save`:

1. Reopen the original PDF bytes in a fresh MuPDF document.
2. For each redaction in app state:
   - resolve the target page
   - convert normalized coordinates into MuPDF page coordinates
   - create a redaction annotation or equivalent redaction object on that page
3. For each affected page:
   - apply redactions destructively
4. Save the modified document to a buffer.
5. Download the result locally with a filename such as `original.redacted.pdf`.

This is the key advantage of the MuPDF plan:

- the output remains a PDF
- non-redacted text stays selectable/searchable
- the redacted content is removed by the PDF engine instead of merely hidden

## MuPDF-Specific Notes

The implementation should be built around MuPDF's document-editing APIs rather than trying to simulate redaction with canvas painting alone.

Important practical notes:

- applying redactions is a destructive operation and should happen on the export document, not the live editing copy
- saving after redaction should use a full save, not assume incremental save remains available
- local MuPDF JS and WASM assets should be bundled with the app rather than loaded from a CDN

## Implementation Phases

### Phase 1: App shell

- Create `index.html`, `styles.css`, and `app.js`.
- Add `justfile` with `build`, `serve-dev`, and `serve-prod`.
- Add `scripts/build.mjs` as the production packaging entry point.
- Add toolbar and viewer container.
- Add file input and disabled button states.
- Vendor the MuPDF browser JS and WASM assets locally.

Deliverable:

- Static app shell plus local developer workflows for serving and building.

### Phase 2: PDF loading

- Load MuPDF in the browser.
- Read the selected file into memory.
- Keep the original file bytes as the canonical export source.
- Open the document with MuPDF.

Deliverable:

- User can open a local PDF and the app has a live document handle.

### Phase 3: Page rendering

- Render every page to a canvas using MuPDF.
- Build one page shell per page.
- Add overlay layers above each canvas.
- Support multi-page vertical scrolling.

Deliverable:

- User can view the full PDF in the browser.

### Phase 4: Redaction drawing

- Add draw mode state.
- Use Pointer Events on the page overlay.
- Track drag start and current pointer position.
- Show a temporary rectangle while dragging.
- Finalize the rectangle on pointer release.
- Exit draw mode automatically after creation.

Deliverable:

- User can place a redaction box with a single click-drag.

### Phase 5: Moving redactions

- Render all saved redactions as overlay elements.
- Support selection and dragging.
- Clamp boxes inside page bounds.
- Update normalized coordinates during movement.

Deliverable:

- User can reposition existing redaction boxes.

### Phase 6: Native PDF redaction export

- Open a fresh MuPDF document from the original file bytes.
- Replay all redaction rectangles into that export document.
- Apply redactions on the relevant pages.
- Save the document to a buffer.
- Trigger a local file download.

Deliverable:

- User can save a redacted PDF whose non-redacted text remains live.

### Phase 7: Hardening

- Handle invalid PDFs and load failures cleanly.
- Add loading state during export.
- Add delete-selected and clear-all actions.
- Test multi-page files, rotated pages, and large documents.
- Verify output in multiple external PDF readers.
- Verify the single-file build behaves the same as the development build.

Deliverable:

- Stable privacy-preserving MVP ready for static hosting.

### Phase 8: Test and release validation

- Run manual smoke tests against `just serve-dev`.
- Run the production packaging flow with `just build`.
- Run manual smoke tests again against `just serve-prod`.
- Verify the generated `dist/index.html` is self-contained and minified.
- Validate that exported PDFs behave correctly in external PDF readers.

Deliverable:

- Release candidate that has been tested in both development and packaged production forms.

## Event Handling Details

Use Pointer Events:

- `pointerdown`
- `pointermove`
- `pointerup`
- `pointercancel`

During draw mode:

- capture the pointer on the page overlay
- allow dragging in any direction by normalizing the final rectangle

During move mode:

- calculate pointer offset from the rectangle origin
- clamp movement inside page bounds

## File Structure

Suggested structure:

```text
/
  index.html
  styles.css
  app.js
  justfile
  scripts/
    build.mjs
  dist/
    index.html
  vendor/
    mupdf/
      ...browser bundle...
      ...wasm asset...
```

Production packaging target:

- `dist/index.html` should be the single-file deployable artifact
- `just build` should regenerate it deterministically

## Privacy Requirements

To keep the tool privacy-preserving:

- never upload PDF bytes anywhere
- do not call any backend API
- do not rely on a remote conversion service
- self-host the MuPDF assets locally

## AGPL Assumption

This plan assumes the project can comply with AGPL obligations when distributed.

Practical implication:

- do not treat this as a proprietary closed-source deployment plan

## Known Risks And Constraints

- Browser-side PDF editing still has memory limits, especially on large files.
- Safari is likely to be the most fragile browser for export-heavy workflows.
- Coordinate conversion must be exact or redactions will land in the wrong place.
- Password-protected or malformed PDFs may require additional handling.
- Output must be tested in external PDF readers to confirm redacted content is actually removed.

## Acceptance Criteria

- User can open a local PDF in the browser.
- User can click `Redact`, drag a rectangle, and see a black redaction preview.
- After drawing, the app returns to move/select mode automatically.
- User can drag an existing redaction box to reposition it.
- User can save a new redacted PDF locally.
- Exported PDF preserves selectable/searchable text outside redacted regions.
- Redacted content is no longer copyable or searchable in the saved PDF.
- App remains fully static with no backend processing.
- `just serve-dev` serves the unbuilt app locally with `python3 -m http.server`.
- `just build` produces a minified single-page artifact at `dist/index.html`.
- `just serve-prod` serves the built artifact locally with `python3 -m http.server`.

## Build Order

1. Bootstrap the static app shell, `justfile`, and build packaging flow.
2. Render pages with MuPDF.
3. Add overlay drawing and movement.
4. Implement export by replaying redactions into a fresh MuPDF document.
5. Add error handling, production packaging validation, and compatibility testing.

## Testing Plan

Testing should cover both editing behavior and redaction safety.

### Development and packaging checks

- Run `just serve-dev` and confirm the unbuilt app loads correctly.
- Run `just build` and confirm `dist/index.html` is generated.
- Run `just serve-prod` and confirm the built app loads correctly.
- Verify the production build does not depend on missing external app files.

### Functional interaction tests

- Open a small single-page PDF and verify rendering.
- Open a multi-page PDF and verify page order and scrolling.
- Create a redaction by clicking `Redact` and dragging.
- Confirm draw mode exits automatically after the rectangle is created.
- Move an existing redaction and verify the preview updates correctly.
- Repeat with multiple redactions on the same page and on different pages.

### Export validation

- Export a redacted PDF and reopen it in the app.
- Open the exported PDF in at least two external readers.
- Confirm non-redacted text remains selectable/searchable.
- Confirm redacted text is not searchable via normal reader search.
- Attempt copy/paste around the redacted area and confirm removed content is not recoverable through normal selection.

### Coordinate and layout tests

- Test pages with different sizes.
- Test rotated pages.
- Test redactions near page edges and corners.
- Test very small and very large redaction rectangles.

### Error and resilience tests

- Test invalid or corrupted PDF input.
- Test password-protected PDF input and confirm the failure mode is clear.
- Test large PDFs and note browser-specific performance or memory failures.

### Browser matrix

- Chrome latest on macOS
- Firefox latest on macOS
- Safari latest on macOS

Safari should be treated as a special watchpoint because browser-side PDF export and WASM memory behavior are often more constrained there.

## Final Recommendation

Proceed with a MuPDF.js-based static app and make native PDF redaction the core implementation, not a later enhancement.

This keeps the privacy model local-only, preserves live PDF text outside redacted regions, and gives the project a single consistent technical direction.
