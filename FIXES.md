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

## What Has NOT Been Tried

- Rendering the redaction box directly on the canvas (bypassing DOM overlay entirely)
- Using a second canvas layer instead of a DOM overlay
- Using CSS `clip-path` or `mask` instead of a positioned div
- Changing the canvas render scale or display scaling approach
- Using `OffscreenCanvas` or `ImageBitmap` for the PDF render
- Using `pointer-events: none` on the canvas during drag
- Investigating whether the canvas `getContext("2d", { alpha: false })` affects compositing
- Testing with simpler box styling (no box-shadow, no border-radius)
- Using `outline` instead of `box-shadow` for the box border effects
