# Drag Smearing Bug — Attempted Fixes

## The Bug

When dragging a redaction box on an uploaded PDF, the box leaves visual
"smears" or ghost trails behind it. The smears appear especially when
moving the box between different visual sections of the PDF document.
The artifacts disappear when scrolling.

## DOM Structure

```
.page-shell (position: relative; overflow: hidden; isolation: isolate)
  canvas.page-canvas (display: block; width: 100%; height: auto)
  div.page-overlay (position: absolute; inset: 0)
    div.redaction-box (position: absolute; left/top/width/height as %)
```

The canvas is rendered at 1.5x resolution via MuPDF pixmap and scaled
down via CSS `width: 100%`. The overlay sits absolutely on top and
contains redaction boxes positioned with percentage values.

---

## Fix Attempt 1 — Original implementation (0a4ebb6)

**Approach**: Direct `left`/`top` updates via `applyRedactionStyle()` on
every `pointermove`. No `transform`, no clone, no rAF throttling. The box
element stays in the overlay and has its `left`/`top`/`width`/`height`
percentages updated directly each frame.

**Result**: Smearing present.

---

## Fix Attempt 2 — Fixed-position clone on document.body (bf1fb90)

**Approach**: On drag start, clone the redaction box and append it to
`document.body` with `position: fixed`. Hide the original with
`visibility: hidden`. Position the clone using absolute pixel coordinates
(`left`/`top` in px) calculated from `overlay.getBoundingClientRect()`.
Added viewport change listeners (scroll/resize) to recalculate position.

**Hypothesis**: Moving the drag preview out of the overlay and onto
`document.body` avoids any compositing issues between the overlay and
canvas layers.

**Result**: Smearing present. The fixed-position clone on a different
layer from the page content introduced cross-layer compositing drift.

---

## Fix Attempt 3 — Refine clone with translate3d and GPU hints (b3343c3)

**Approach**: Refined the clone approach. Instead of updating `left`/`top`
on the clone, use `transform: translate3d()` for GPU-accelerated
positioning. Set fixed `width`/`height` once at drag start. Added CSS
`will-change: transform; contain: strict` to the clone. Hid the handle
inside the clone.

**Hypothesis**: `translate3d` with GPU acceleration hints would produce
smooth movement without artifacts.

**Result**: Smearing present.

---

## Fix Attempt 4 — Remove source box from DOM during drag (dab7267)

**Approach**: Instead of `visibility: hidden` on the original box, fully
`remove()` it from the DOM during drag. This eliminates any layout
interaction between the hidden source and the clone.

**Hypothesis**: The hidden source box might be interfering with layout or
compositing.

**Result**: Smearing present.

---

## Fix Attempt 5 — Simplify: keep box in overlay, remove contain:paint (00ebf4e)

**Approach**: Major simplification. Removed the clone approach entirely.
The original box stays in the overlay during drag. Position updated via
direct `applyRedactionStyle()` (left/top percentages). Removed
`contain: paint` from `.page-overlay` which was suspected of creating
stale repaint regions. Removed all `.drag-preview` CSS.

**Hypothesis**: The clone-to-body approach was fundamentally flawed due to
cross-layer compositing. Keeping the box in-overlay with direct style
updates and removing `contain: paint` should fix repaint issues.

**Result**: Smearing present. This was essentially a return to the
original approach (attempt 1) but with `contain: paint` removed.

---

## Fix Attempt 6 — transform: translate() with start delta (00ebf4e → 086211f)

**Note**: Between attempts 5 and 6, the code was changed so that
`syncMovePreview` uses `transform: translate(dx, dy)` calculated as a
pixel delta from the starting position, rather than direct `left`/`top`
updates. The box's original `left`/`top` percentages are set once at
render time; during drag only the `transform` changes.

**Approach** (086211f): Promoted `.page-overlay` to its own GPU
compositing layer with `will-change: transform`. Removed
`will-change: transform` from `.is-dragging` (redundant with parent
promotion). Added `requestAnimationFrame` throttling to `pointermove` to
limit style writes to one per display frame.

**Hypothesis**: The overlay shared a GPU layer with the canvas. Promoting
it to its own layer would isolate repaints. rAF throttling would prevent
multiple transform writes per frame confusing the compositor.

**Result**: Smearing present.

---

## Fix Attempt 7 — Replace transform with direct left/top (960e417)

**Approach**: Removed `transform: translate()` entirely. `syncMovePreview`
now calls `applyRedactionStyle()` to directly set `left`/`top`
percentages. Removed `will-change: transform` from `.page-overlay`.
Simplified `createMovePreview` (no startXPct/startYPct) and
`destroyMovePreview` (no transform cleanup).

**Hypothesis**: The `transform: translate()` approach itself was
unreliable — the browser failed to invalidate old visual areas. Direct
`left`/`top` forces a proper layout+paint cycle.

**Result**: Smearing present. This is essentially identical to the
original approach and attempt 5.

---

## Fix Attempt 8 — Canvas-based drag overlay (ca90f24)

**Approach**: During drag, hide the DOM redaction box (`display: none`)
and create a temporary `<canvas>` element appended to `.page-shell`. The
canvas matches the page's render dimensions and is positioned absolutely
over the overlay with `pointer-events: none; z-index: 20`. Each frame,
`clearRect` + `fillRect` draws a dark rectangle at the redaction's
current position. On drag end, the canvas is removed and the DOM box is
restored. No DOM element moves during drag.

**Hypothesis**: Since all 7 DOM-based approaches failed, the browser
cannot reliably composite a moving DOM element over a CSS-scaled canvas.
A canvas-drawn rectangle eliminates DOM-over-canvas compositing entirely.

**Result**: Partially fixed. This is the best result so far. Smearing
still occurs during the drag itself (while the mouse button is held),
but the artifacts now clear immediately when the mouse button is released
(when `destroyMovePreview` removes the drag canvas and `renderRedactions`
rebuilds the DOM). Previously, artifacts persisted until a scroll event.

**Key insight**: The smearing is happening ON the drag canvas itself —
the `clearRect` + `fillRect` cycle is not fully clearing the previous
frame's pixels in some browser compositing paths. The artifacts clear on
pointerup because the entire drag canvas is removed from the DOM.

---

## Fix Attempt 9 — Draw directly on PDF canvas with sprite save/restore (current)

**Approach**: Instead of using a separate overlay canvas, draw the
redaction box directly on the PDF canvas itself using a classic sprite
technique. On drag start, `getImageData` saves the small region under
the box, then `fillRect` draws the box. On each frame, `putImageData`
restores the old region, `getImageData` saves the new region, then
`fillRect` draws the box at the new position. On drag end, `putImageData`
restores the canvas to its clean state. The DOM redaction box is hidden
during drag and restored on drop.

**Hypothesis**: The browser compositor doesn't reliably update its cached
texture of one canvas overlaying another (attempt 8 proved this). Drawing
directly on the single PDF canvas eliminates all cross-layer compositing.
`putImageData` and `fillRect` directly modify the canvas backing store
with no compositor involvement.

**Result**: Not fixed. Slightly worse than attempt 8 — smearing requires
scroll to clear again (attempt 8 at least cleared on pointerup). Drawing
on the PDF canvas directly did not help. The compositor is failing to
reflect canvas pixel changes regardless of whether it's the PDF canvas
or an overlay canvas.

**Key insight**: Even `putImageData` + `fillRect` on an opaque
`alpha: false` canvas doesn't force the compositor to update its cached
texture. The smearing is a compositor texture caching bug that affects
ALL canvas rendering, not just overlay compositing.

---

## Fix Attempt 10 — Fix CSS environment: overflow: clip, remove isolation (current)

**Approach**: All 9 previous attempts changed the drag rendering
technique. This attempt targeted the CSS container instead. Changed
`overflow: hidden` to `overflow: clip` on `.page-shell` (avoids creating
a scroll container, uses simpler compositor path). Removed
`isolation: isolate` (unnecessary compositing isolation). Reverted drag
to simplest DOM approach (direct left/top updates with `is-dragging`
class).

**Hypothesis**: `overflow: hidden` + `border-radius` + `isolation: isolate`
on `.page-shell` creates a rounded-clip scroll container with an isolated
compositing group — a well-documented trigger for compositor texture
caching bugs. `overflow: clip` achieves the same visual clipping without
the scroll container overhead.

**Result**: Not fixed. Smearing still present. The CSS container
properties are not the root cause, or `overflow: clip` still triggers
the same compositor behavior.

---

## Summary of What Has Been Tried

| Technique | Attempted In | Fixed? |
|---|---|---|
| Direct left/top % updates in overlay | 0a4ebb6, 00ebf4e, 960e417 | No |
| Clone to document.body with position: fixed | bf1fb90 | No |
| translate3d + will-change + contain: strict on clone | b3343c3 | No |
| Remove source box from DOM during drag | dab7267 | No |
| Remove contain: paint from overlay | 00ebf4e | No |
| transform: translate() delta from start position | 086211f | No |
| Promote overlay to own GPU layer (will-change: transform) | 086211f | No |
| requestAnimationFrame throttling on pointermove | 086211f | No |
| Canvas-based drag overlay (clearRect + fillRect) | ca90f24 | Partial — clears on pointerup, not during drag |
| Draw on PDF canvas with getImageData/putImageData sprite | 81a5df1 | No — worse, requires scroll to clear again |
| overflow: clip + remove isolation: isolate + simple DOM drag | current | No |

## What Has NOT Been Tried

- Using `drawImage` to composite the PDF canvas + redaction into a single output canvas
- Resizing the drag canvas to only cover the redaction box area (instead of full page)
- Using `willReadFrequently: true` on the canvas context
- Using CSS `clip-path: inset(0 round ...)` instead of overflow + border-radius
- Changing the canvas render scale or display scaling approach
- Using `OffscreenCanvas` or `ImageBitmap` for the PDF render
- Testing whether `globalCompositeOperation` or explicit `beginPath`/`fill` affects clearing
