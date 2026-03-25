const MODE_IDLE = "idle";
const MODE_DRAW = "draw-redaction";
const STATUS_INFO = "info";
const STATUS_ERROR = "error";
const STATUS_SUCCESS = "success";
const DEFAULT_RENDER_SCALE = 1.5;
const MIN_REDACTION_SIZE_PX = 6;
const REDACTION_TYPE = "Redact";

let pendingFrame = null;

const state = {
  mupdf: null,
  mupdfPromise: null,
  doc: null,
  sourceBytes: null,
  sourceFileName: "",
  pages: [],
  redactions: [],
  selectedRedactionId: null,
  mode: MODE_IDLE,
  activePointer: null,
  isLoading: false,
  isExporting: false,
};

const elements = {
  openButton: document.querySelector("#open-button"),
  redactButton: document.querySelector("#redact-button"),
  saveButton: document.querySelector("#save-button"),
  deleteButton: document.querySelector("#delete-button"),
  clearButton: document.querySelector("#clear-button"),
  fileInput: document.querySelector("#pdf-input"),
  statusText: document.querySelector("#status-text"),
  documentMeta: document.querySelector("#document-meta"),
  emptyState: document.querySelector("#empty-state"),
  viewer: document.querySelector("#viewer"),
  pageTemplate: document.querySelector("#page-template"),
  loadingOverlay: document.querySelector("#loading-overlay"),
  saveDialog: document.querySelector("#save-dialog"),
  saveFilenameInput: document.querySelector("#save-filename-input"),
  saveCancelButton: document.querySelector("#save-cancel-button"),
  saveConfirmButton: document.querySelector("#save-confirm-button"),
};

bindEvents();
setStatus("Loading PDF engine...", STATUS_INFO);
syncUi();
initDeps();

async function initDeps() {
  try {
    await ensureMuPdf();
    setStatus("Open a PDF to begin.", STATUS_INFO);
  } catch (error) {
    console.error(error);
    setStatus("Failed to load PDF engine. Reload the page to retry.", STATUS_ERROR);
  }

  syncUi();
}

function bindEvents() {
  elements.openButton.addEventListener("click", () => {
    if (state.isLoading || state.isExporting) {
      return;
    }

    elements.fileInput.click();
  });

  elements.fileInput.addEventListener("change", async (event) => {
    const [file] = event.currentTarget.files ?? [];
    event.currentTarget.value = "";

    if (!file) {
      return;
    }

    await loadPdf(file);
  });

  elements.redactButton.addEventListener("click", () => {
    if (!state.doc || state.isLoading || state.isExporting) {
      return;
    }

    if (state.mode === MODE_DRAW) {
      setMode(MODE_IDLE);
      setStatus("Draw mode cancelled.", STATUS_INFO);
    } else {
      state.selectedRedactionId = null;
      setMode(MODE_DRAW);
      renderRedactions();
      setStatus("Draw a rectangle on the page to create a redaction.", STATUS_INFO);
    }

    syncUi();
  });

  elements.deleteButton.addEventListener("click", () => {
    deleteSelectedRedaction();
  });

  elements.clearButton.addEventListener("click", () => {
    if (!state.redactions.length) {
      return;
    }

    state.redactions = [];
    state.selectedRedactionId = null;
    renderRedactions();
    syncUi();
    setStatus("Cleared all redaction boxes.", STATUS_INFO);
  });

  elements.saveButton.addEventListener("click", () => {
    if (!state.doc || !state.sourceBytes || !state.redactions.length || state.isLoading || state.isExporting) {
      return;
    }

    const defaultName = buildExportFileName(state.sourceFileName);
    elements.saveFilenameInput.value = defaultName;
    elements.saveDialog.hidden = false;
    elements.saveFilenameInput.focus();

    const extIndex = defaultName.lastIndexOf(".pdf");
    if (extIndex > 0) {
      elements.saveFilenameInput.setSelectionRange(0, extIndex);
    } else {
      elements.saveFilenameInput.select();
    }
  });

  elements.saveCancelButton.addEventListener("click", () => {
    elements.saveDialog.hidden = true;
  });

  elements.saveConfirmButton.addEventListener("click", async () => {
    const fileName = elements.saveFilenameInput.value.trim() || buildExportFileName(state.sourceFileName);
    elements.saveDialog.hidden = true;
    await exportRedactedPdf(fileName);
  });

  elements.saveFilenameInput.addEventListener("keydown", async (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      const fileName = elements.saveFilenameInput.value.trim() || buildExportFileName(state.sourceFileName);
      elements.saveDialog.hidden = true;
      await exportRedactedPdf(fileName);
    } else if (event.key === "Escape") {
      event.preventDefault();
      elements.saveDialog.hidden = true;
    }
  });

  elements.saveDialog.addEventListener("click", (event) => {
    if (event.target === elements.saveDialog) {
      elements.saveDialog.hidden = true;
    }
  });

  window.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || isTypingTarget(event.target)) {
      return;
    }

    if (event.key === "Escape") {
      if (state.activePointer) {
        cancelActivePointer();
        return;
      }

      if (state.mode === MODE_DRAW) {
        setMode(MODE_IDLE);
        syncUi();
        setStatus("Draw mode cancelled.", STATUS_INFO);
        return;
      }

      if (state.selectedRedactionId) {
        state.selectedRedactionId = null;
        renderRedactions();
        syncUi();
        setStatus("Selection cleared.", STATUS_INFO);
      }
    }

    if ((event.key === "Delete" || event.key === "Backspace") && state.selectedRedactionId) {
      event.preventDefault();
      deleteSelectedRedaction();
    }
  });

  document.addEventListener("scroll", handleViewportChange, { capture: true, passive: true });
  window.addEventListener("resize", handleViewportChange);
}

async function loadPdf(file) {
  let nextDoc = null;

  setBusy("isLoading", true);
  setStatus(`Loading ${file.name}...`, STATUS_INFO);

  try {
    const mupdf = await ensureMuPdf();
    const sourceBytes = new Uint8Array(await file.arrayBuffer());
    nextDoc = mupdf.Document.openDocument(sourceBytes, "application/pdf").asPDF();

    if (!nextDoc) {
      throw new Error("The selected file could not be opened as a PDF.");
    }

    if (nextDoc.needsPassword()) {
      nextDoc.destroy();
      throw new Error("Password-protected PDFs are not supported yet.");
    }

    resetDocument();
    state.doc = nextDoc;
    state.sourceBytes = sourceBytes;
    state.sourceFileName = file.name;
    setMode(MODE_IDLE);

    await renderDocument();

    setStatus(`Loaded ${file.name}. Choose Redact to place a box.`, STATUS_SUCCESS);
  } catch (error) {
    console.error(error);
    if (nextDoc && nextDoc !== state.doc) {
      nextDoc.destroy();
    }
    resetDocument();
    setStatus(toErrorMessage(error), STATUS_ERROR);
  } finally {
    setBusy("isLoading", false);
  }
}

async function renderDocument() {
  const viewerFragment = document.createDocumentFragment();
  const pageCount = state.doc.countPages();
  const matrix = state.mupdf.Matrix.scale(DEFAULT_RENDER_SCALE, DEFAULT_RENDER_SCALE);
  const nextPages = [];

  for (let index = 0; index < pageCount; index += 1) {
    const page = state.doc.loadPage(index);
    const bounds = page.getBounds();
    const pageWidth = bounds[2] - bounds[0];
    const pageHeight = bounds[3] - bounds[1];
    const pixmap = page.toPixmap(
      matrix,
      state.mupdf.ColorSpace.DeviceRGB,
      true,
      false,
      "View",
      "CropBox",
    );
    const pageView = createPageView({
      index,
      bounds,
      pageWidth,
      pageHeight,
      renderWidth: pixmap.getWidth(),
      renderHeight: pixmap.getHeight(),
    });

    await drawPixmap(pageView.canvas, pixmap);
    page.destroy();
    pixmap.destroy();

    nextPages.push(pageView);
    viewerFragment.append(pageView.card);

    if ((index + 1) % 2 === 0) {
      await nextFrame();
    }
  }

  state.pages = nextPages;
  elements.viewer.replaceChildren(viewerFragment);
  renderRedactions();
  syncUi();
}

function createPageView(pageMeta) {
  const fragment = elements.pageTemplate.content.cloneNode(true);
  const card = fragment.querySelector(".page-card");
  const label = fragment.querySelector(".page-label");
  const size = fragment.querySelector(".page-size");
  const shell = fragment.querySelector(".page-shell");
  const canvas = fragment.querySelector(".page-canvas");
  const overlay = fragment.querySelector(".page-overlay");
  const draft = document.createElement("div");

  label.textContent = `Page ${pageMeta.index + 1}`;
  size.textContent = `${Math.round(pageMeta.pageWidth)} × ${Math.round(pageMeta.pageHeight)} pt`;

  shell.style.maxWidth = `${pageMeta.renderWidth}px`;
  canvas.width = pageMeta.renderWidth;
  canvas.height = pageMeta.renderHeight;

  overlay.dataset.pageIndex = String(pageMeta.index);
  overlay.setAttribute("aria-label", `Redaction overlay for page ${pageMeta.index + 1}`);

  draft.className = "draft-redaction";
  overlay.append(draft);
  overlay.addEventListener("pointerdown", handleOverlayPointerDown);
  overlay.addEventListener("pointermove", handleOverlayPointerMove);
  overlay.addEventListener("pointerup", handleOverlayPointerFinish);
  overlay.addEventListener("pointercancel", handleOverlayPointerFinish);

  return {
    ...pageMeta,
    card,
    shell,
    canvas,
    overlay,
    draft,
  };
}

async function drawPixmap(canvas, pixmap) {
  const imageData = new ImageData(pixmap.getPixels(), pixmap.getWidth(), pixmap.getHeight());
  const bitmap = await createImageBitmap(imageData);
  const context = canvas.getContext("2d");

  context.drawImage(bitmap, 0, 0);
  bitmap.close();
}

function renderRedactions() {
  for (const page of state.pages) {
    page.overlay.querySelectorAll(".redaction-box").forEach((node) => {
      node.remove();
    });

    const redactions = state.redactions.filter((redaction) => redaction.pageIndex === page.index);

    for (const redaction of redactions) {
      const element = document.createElement("div");
      const handle = document.createElement("span");

      element.className = "redaction-box";
      element.dataset.redactionId = redaction.id;
      element.setAttribute("aria-label", `Redaction box on page ${page.index + 1}`);
      element.setAttribute("title", `Redaction on page ${page.index + 1}`);
      handle.className = "redaction-handle";
      handle.setAttribute("aria-hidden", "true");

      if (redaction.id === state.selectedRedactionId) {
        element.classList.add("is-selected");
      }

      applyRedactionStyle(element, redaction);
      element.append(handle);
      page.overlay.append(element);
    }
  }
}

function handleOverlayPointerDown(event) {
  if (!event.isPrimary || event.button !== 0 || state.isLoading || state.isExporting) {
    return;
  }

  const overlay = event.currentTarget;
  const pageIndex = Number(overlay.dataset.pageIndex);
  const point = getNormalizedPoint(event, overlay);

  if (state.mode === MODE_DRAW) {
    overlay.setPointerCapture(event.pointerId);
    state.activePointer = {
      kind: "draw",
      pointerId: event.pointerId,
      overlay,
      pageIndex,
      origin: point,
      current: point,
      clientX: event.clientX,
      clientY: event.clientY,
    };

    renderDraft(state.activePointer);
    event.preventDefault();
    return;
  }

  const box = event.target.closest(".redaction-box");

  if (box) {
    const redactionId = box.dataset.redactionId;
    const redaction = getRedactionById(redactionId);
    const isTouchHandle = event.pointerType === "touch" && event.target.closest(".redaction-handle");

    if (!redaction) {
      return;
    }

    const selectionChanged = state.selectedRedactionId !== redactionId;

    state.selectedRedactionId = redactionId;

    if (selectionChanged) {
      renderRedactions();
      syncUi();
    }

    if (event.pointerType === "touch" && !isTouchHandle) {
      return;
    }

    const liveBoxElement = selectionChanged
      ? elements.viewer.querySelector(`[data-redaction-id="${redactionId}"]`)
      : box;

    overlay.setPointerCapture(event.pointerId);
    state.activePointer = {
      kind: "move",
      pointerId: event.pointerId,
      overlay,
      pageIndex,
      redactionId,
      boxElement: liveBoxElement,
      clientX: event.clientX,
      clientY: event.clientY,
      offsetX: point.x - redaction.xPct,
      offsetY: point.y - redaction.yPct,
    };

    createMovePreview(state.activePointer, redaction);
    event.preventDefault();
    return;
  }

  if (state.selectedRedactionId) {
    state.selectedRedactionId = null;
    renderRedactions();
    syncUi();
    setStatus("Selection cleared.", STATUS_INFO);
  }
}

function handleOverlayPointerMove(event) {
  const pointer = state.activePointer;

  if (!pointer || pointer.pointerId !== event.pointerId || pointer.overlay !== event.currentTarget) {
    return;
  }

  pointer.clientX = event.clientX;
  pointer.clientY = event.clientY;

  if (pendingFrame === null) {
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = null;

      if (state.activePointer) {
        syncActivePointer(state.activePointer);
      }
    });
  }
}

function handleViewportChange() {
  if (!state.activePointer) {
    return;
  }

  syncActivePointer(state.activePointer);
}

function syncActivePointer(pointer) {
  const point = getNormalizedPointFromClient(pointer.clientX, pointer.clientY, pointer.overlay);

  if (pointer.kind === "draw") {
    pointer.current = point;
    renderDraft(pointer);
    return;
  }

  if (pointer.kind === "move") {
    const redaction = getRedactionById(pointer.redactionId);

    if (!redaction) {
      return;
    }

    redaction.xPct = clamp(point.x - pointer.offsetX, 0, 1 - redaction.wPct);
    redaction.yPct = clamp(point.y - pointer.offsetY, 0, 1 - redaction.hPct);
    syncMovePreview(pointer, redaction);
  }
}

function handleOverlayPointerFinish(event) {
  const pointer = state.activePointer;

  if (!pointer || pointer.pointerId !== event.pointerId || pointer.overlay !== event.currentTarget) {
    return;
  }

  if (pendingFrame !== null) {
    cancelAnimationFrame(pendingFrame);
    pendingFrame = null;
    syncActivePointer(pointer);
  }

  pointer.overlay.releasePointerCapture(event.pointerId);

  if (pointer.kind === "draw") {
    const rect = toNormalizedRect(pointer.origin, pointer.current);
    clearDraft(pointer.overlay);
    state.activePointer = null;

    if (!isLargeEnoughRect(rect, pointer.overlay)) {
      setStatus("Drag farther to create a redaction box.", STATUS_INFO);
      return;
    }

    const redaction = {
      id: createRedactionId(),
      pageIndex: pointer.pageIndex,
      ...rect,
    };

    state.redactions.push(redaction);
    state.selectedRedactionId = redaction.id;
    setMode(MODE_IDLE);
    renderRedactions();
    syncUi();
    setStatus("Redaction box added. Drag it to reposition or save the PDF.", STATUS_SUCCESS);
    return;
  }

  if (pointer.kind === "move") {
    destroyMovePreview(pointer);
    state.activePointer = null;
    renderRedactions();
    syncUi();
    setStatus("Redaction box moved.", STATUS_INFO);
  }
}

function deleteSelectedRedaction() {
  if (!state.selectedRedactionId) {
    return;
  }

  state.redactions = state.redactions.filter((redaction) => redaction.id !== state.selectedRedactionId);
  state.selectedRedactionId = null;
  renderRedactions();
  syncUi();
  setStatus("Selected redaction removed.", STATUS_INFO);
}

async function exportRedactedPdf(fileName) {
  if (!state.doc || !state.sourceBytes || !state.redactions.length || state.isLoading || state.isExporting) {
    return;
  }

  fileName = fileName || buildExportFileName(state.sourceFileName);

  setBusy("isExporting", true);
  setStatus("Applying redactions and writing a fresh PDF...", STATUS_INFO);

  let exportDoc = null;
  let outputBuffer = null;

  try {
    exportDoc = state.mupdf.Document.openDocument(state.sourceBytes, "application/pdf").asPDF();

    if (!exportDoc) {
      throw new Error("The source PDF could not be reopened for export.");
    }

    const grouped = groupRedactionsByPage(state.redactions);

    for (const [pageIndexText, redactions] of grouped.entries()) {
      const pageIndex = Number(pageIndexText);
      const page = exportDoc.loadPage(pageIndex);
      const bounds = page.getBounds();

      for (const redaction of redactions) {
        const annotation = page.createAnnotation(REDACTION_TYPE);
        annotation.setRect(toPageRect(redaction, bounds));
        annotation.update();
      }

      page.applyRedactions(
        true,
        state.mupdf.PDFPage.REDACT_IMAGE_PIXELS,
        state.mupdf.PDFPage.REDACT_LINE_ART_REMOVE_IF_TOUCHED,
        state.mupdf.PDFPage.REDACT_TEXT_REMOVE,
      );
      page.update();
      page.destroy();
    }

    outputBuffer = exportDoc.saveToBuffer(
      "garbage=deduplicate,compress,compress-images,compress-fonts",
    );

    downloadPdf(
      new Uint8Array(outputBuffer.asUint8Array()),
      fileName,
    );
    setStatus("Redacted PDF saved to local disk.", STATUS_SUCCESS);
  } catch (error) {
    console.error(error);
    setStatus(toErrorMessage(error), STATUS_ERROR);
  } finally {
    outputBuffer?.destroy();
    exportDoc?.destroy();
    setBusy("isExporting", false);
  }
}

async function ensureMuPdf() {
  if (state.mupdf) {
    return state.mupdf;
  }

  if (!state.mupdfPromise) {
    state.mupdfPromise = loadMuPdfModule();
  }

  state.mupdf = await state.mupdfPromise;
  return state.mupdf;
}

async function loadMuPdfModule() {
  if (globalThis.__PDF_EDITOR_MUPDF_ASSETS__) {
    const assets = globalThis.__PDF_EDITOR_MUPDF_ASSETS__;
    const wasmModuleUrl = URL.createObjectURL(
      new Blob([assets.wasmModuleSource], { type: "text/javascript" }),
    );
    const moduleSource = assets.moduleSource.replace("./mupdf-wasm.js", wasmModuleUrl);
    const moduleUrl = URL.createObjectURL(
      new Blob([moduleSource], { type: "text/javascript" }),
    );

    globalThis.$libmupdf_wasm_Module = {
      wasmBinary: decodeBase64(assets.wasmBase64),
      locateFile() {
        return "mupdf-wasm.wasm";
      },
    };

    try {
      const module = await import(moduleUrl);
      return module.default;
    } finally {
      URL.revokeObjectURL(moduleUrl);
      URL.revokeObjectURL(wasmModuleUrl);
    }
  }

  const vendorBaseUrl = new URL("./vendor/mupdf/", import.meta.url);

  globalThis.$libmupdf_wasm_Module = {
    locateFile(fileName) {
      return new URL(fileName, vendorBaseUrl).href;
    },
  };

  const module = await import(new URL("./vendor/mupdf/mupdf.js", import.meta.url).href);
  return module.default;
}

function setMode(mode) {
  state.mode = mode;
  elements.viewer.dataset.mode = mode;
}

function syncUi() {
  const depsReady = Boolean(state.mupdf);
  const hasDocument = Boolean(state.doc);
  const hasSelection = Boolean(state.selectedRedactionId);
  const hasRedactions = state.redactions.length > 0;
  const busy = state.isLoading || state.isExporting;

  elements.emptyState.hidden = hasDocument;
  elements.viewer.hidden = !hasDocument;
  elements.openButton.disabled = !depsReady || busy;
  elements.redactButton.disabled = !hasDocument || busy;
  elements.redactButton.setAttribute("aria-pressed", String(state.mode === MODE_DRAW));
  elements.saveButton.disabled = !hasDocument || !hasRedactions || busy;
  elements.deleteButton.disabled = !hasSelection || busy;
  elements.clearButton.disabled = !hasRedactions || busy;

  elements.loadingOverlay.hidden = depsReady && !busy;

  elements.documentMeta.textContent = hasDocument
    ? `${state.sourceFileName} • ${state.pages.length} page${state.pages.length === 1 ? "" : "s"} • ${state.redactions.length} redaction${state.redactions.length === 1 ? "" : "s"}`
    : "Local processing only. No backend calls.";
}

function setStatus(message, tone = STATUS_INFO) {
  elements.statusText.textContent = message;
  elements.statusText.className = `status-pill status-${tone}`;

  const label = elements.loadingOverlay.querySelector(".loading-label");

  if (label) {
    label.textContent = message;
  }
}

function setBusy(key, value) {
  state[key] = value;
  syncUi();
}

function resetDocument() {
  cancelActivePointer();
  clearDrafts();
  state.doc?.destroy();
  state.doc = null;
  state.sourceBytes = null;
  state.sourceFileName = "";
  state.pages = [];
  state.redactions = [];
  state.selectedRedactionId = null;
  setMode(MODE_IDLE);
  elements.viewer.replaceChildren();
  syncUi();
}

function cancelActivePointer() {
  if (pendingFrame !== null) {
    cancelAnimationFrame(pendingFrame);
    pendingFrame = null;
  }

  const pointer = state.activePointer;

  if (!pointer) {
    return;
  }

  if (pointer.overlay.hasPointerCapture(pointer.pointerId)) {
    pointer.overlay.releasePointerCapture(pointer.pointerId);
  }

  if (pointer.kind === "move") {
    destroyMovePreview(pointer);
    renderRedactions();
    syncUi();
  }

  clearDraft(pointer.overlay);
  state.activePointer = null;
}

function clearDrafts() {
  for (const page of state.pages) {
    clearDraft(page.overlay);
  }
}

function renderDraft(pointer) {
  const rect = toNormalizedRect(pointer.origin, pointer.current);
  const draft = pointer.overlay.querySelector(".draft-redaction");

  applyRedactionStyle(draft, rect);
  draft.classList.add("is-visible");
}

function clearDraft(overlay) {
  overlay?.querySelector(".draft-redaction")?.classList.remove("is-visible");
}

function applyRedactionStyle(element, redaction) {
  element.style.left = `${redaction.xPct * 100}%`;
  element.style.top = `${redaction.yPct * 100}%`;
  element.style.width = `${redaction.wPct * 100}%`;
  element.style.height = `${redaction.hPct * 100}%`;
}

function createMovePreview(pointer, redaction) {
  if (pointer.boxElement) {
    pointer.boxElement.classList.add("is-dragging");
  }
}

function syncMovePreview(pointer, redaction) {
  if (pointer.boxElement) {
    applyRedactionStyle(pointer.boxElement, redaction);
  }
}

function destroyMovePreview(pointer) {
  if (pointer.boxElement) {
    pointer.boxElement.classList.remove("is-dragging");
  }
}

function toNormalizedRect(start, end) {
  const left = Math.min(start.x, end.x);
  const top = Math.min(start.y, end.y);
  const right = Math.max(start.x, end.x);
  const bottom = Math.max(start.y, end.y);

  return {
    xPct: left,
    yPct: top,
    wPct: right - left,
    hPct: bottom - top,
  };
}

function toPageRect(redaction, bounds) {
  const width = bounds[2] - bounds[0];
  const height = bounds[3] - bounds[1];
  const x0 = bounds[0] + redaction.xPct * width;
  const y0 = bounds[1] + redaction.yPct * height;
  const x1 = x0 + redaction.wPct * width;
  const y1 = y0 + redaction.hPct * height;

  return [x0, y0, x1, y1];
}

function getNormalizedPoint(event, overlay) {
  return getNormalizedPointFromClient(event.clientX, event.clientY, overlay);
}

function getNormalizedPointFromClient(clientX, clientY, overlay) {
  const rect = overlay.getBoundingClientRect();

  return {
    x: clamp((clientX - rect.left) / rect.width, 0, 1),
    y: clamp((clientY - rect.top) / rect.height, 0, 1),
  };
}

function isLargeEnoughRect(rect, overlay) {
  const widthPx = rect.wPct * overlay.clientWidth;
  const heightPx = rect.hPct * overlay.clientHeight;

  return widthPx >= MIN_REDACTION_SIZE_PX && heightPx >= MIN_REDACTION_SIZE_PX;
}

function groupRedactionsByPage(redactions) {
  const grouped = new Map();

  for (const redaction of redactions) {
    const pageRedactions = grouped.get(redaction.pageIndex) ?? [];
    pageRedactions.push(redaction);
    grouped.set(redaction.pageIndex, pageRedactions);
  }

  return grouped;
}

function getRedactionById(id) {
  return state.redactions.find((redaction) => redaction.id === id) ?? null;
}

function buildExportFileName(fileName) {
  return fileName.toLowerCase().endsWith(".pdf")
    ? fileName.replace(/\.pdf$/i, "-redacted.pdf")
    : `${fileName}-redacted.pdf`;
}

function downloadPdf(bytes, fileName) {
  const blob = new Blob([bytes], { type: "application/pdf" });
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement("a");

  anchor.href = href;
  anchor.download = fileName;
  anchor.click();
  requestAnimationFrame(() => {
    URL.revokeObjectURL(href);
  });
}

function decodeBase64(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return bytes;
}

function nextFrame() {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function createRedactionId() {
  return globalThis.crypto?.randomUUID?.() ?? `redaction-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function isTypingTarget(target) {
  return Boolean(target?.closest("input, textarea, select, [contenteditable='true']"));
}

function toErrorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}
