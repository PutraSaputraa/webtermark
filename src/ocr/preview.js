import { createPdfSession, mountThumbnail } from "../pdf-renderer.js";
import { element, glyph, openDialog, setMessage } from "../tool-ui.js";
import { createPreparer } from "./engine.js";
import { containsPoint, invert, rectangle, transformPoint } from "./geometry.js";
import { renderOriginal } from "./documents.js";
import { drawVisualEdits, hasVisualEdits, planVisualEdit } from "./visual-edit.js";

export function mountDocumentThumbnail(host, entry, number = 1) {
  if (entry.format === "pdf") return mountThumbnail(host, { file: entry.file, number, rotation: 0 });
  if (!entry.format) return () => {};
  const image = element("img");
  image.alt = "";
  image.loading = "lazy";
  image.decoding = "async";
  const url = URL.createObjectURL(entry.file);
  host.classList.add("is-loading");
  const loaded = () => {
    host.classList.remove("is-loading");
    URL.revokeObjectURL(url);
  };
  image.addEventListener("load", loaded, { once: true });
  image.addEventListener("error", loaded, { once: true });
  image.src = url;
  host.replaceChildren(image);
  return () => {
    URL.revokeObjectURL(url);
    host.classList.remove("is-loading");
    host.replaceChildren();
  };
}

export function createOcrPreview(onWord) {
  const root = element("div", "ocr-viewer");
  root.innerHTML = `<div class="ocr-preview-toolbar toolbar-actions">
    <div class="toolbar-actions" role="group" aria-label="Perbesaran halaman">
      <button class="icon-button" data-smaller type="button" aria-label="Perkecil" title="Perkecil">${glyph("zoom-out")}</button>
      <output class="status-text" data-zoom></output>
      <button class="icon-button" data-bigger type="button" aria-label="Perbesar" title="Perbesar">${glyph("zoom-in")}</button>
      <button class="button subtle" data-fit type="button">Pas halaman</button>
      <button class="button subtle" data-width type="button">Pas lebar</button>
    </div>
    <div class="toolbar-actions">
      <button class="button subtle" data-processed type="button" aria-pressed="false">Gambar olahan</button>
      <button class="icon-button" data-fullscreen type="button" aria-label="Pratinjau layar penuh" title="Pratinjau layar penuh">${glyph("fullscreen")}</button>
    </div>
  </div>
  <div class="ocr-stage" aria-busy="false">
    <p class="preview-status" role="status"></p>
    <div class="ocr-paper" hidden><div class="ocr-page-image" aria-hidden="true"></div><canvas class="ocr-page-edits" aria-hidden="true" hidden></canvas><div class="ocr-page-highlight" aria-hidden="true" hidden></div></div>
  </div>`;
  const at = selector => root.querySelector(selector);
  const stage = at(".ocr-stage");
  const paper = at(".ocr-paper");
  const image = at(".ocr-page-image");
  const edits = at(".ocr-page-edits");
  const highlight = at(".ocr-page-highlight");
  const status = at(".preview-status");
  const showProcessed = at("[data-processed]");
  const tools = [...at(".ocr-preview-toolbar").querySelectorAll("button")];
  let current;
  let viewKey = "";
  let session;
  let sessionFile;
  let controller;
  let parked;
  let imageUrl;
  let fit = "page";
  let scale = 1;
  let processed = false;
  let aspect = 1;
  let selection;
  let fullscreen;
  let annotations = [];

  function releaseImage() {
    const canvas = image.querySelector("canvas");
    if (canvas) canvas.width = canvas.height = 0;
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = undefined;
    image.replaceChildren();
    edits.width = edits.height = 0;
    edits.hidden = true;
    annotations = [];
  }

  function refreshZoom() {
    const availableWidth = Math.max(1, stage.clientWidth - 22);
    const availableHeight = Math.max(1, stage.clientHeight - 22);
    const base = fit === "width" ? availableWidth : Math.min(availableWidth, availableHeight * aspect);
    paper.style.width = `${base * scale}px`;
    paper.style.aspectRatio = String(aspect);
    at("[data-zoom]").value = `${Math.round(scale * 100)}%`;
    at("[data-fit]").setAttribute("aria-pressed", String(fit === "page" && scale === 1));
    at("[data-width]").setAttribute("aria-pressed", String(fit === "width" && scale === 1));
    at("[data-smaller]").disabled = !current || scale <= .35;
    at("[data-bigger]").disabled = !current || scale >= 3;
  }

  const resize = new ResizeObserver(refreshZoom);
  resize.observe(stage);

  function updateHighlight() {
    highlight.hidden = !selection?.quad || !current?.compare || processed || Boolean(current.visual && selection.visualEdit);
    if (!highlight.hidden) highlight.style.clipPath = `polygon(${selection.quad.map(([x, y]) => `${x * 100}% ${y * 100}%`).join(", ")})`;
    paper.classList.toggle("has-regions", Boolean(current?.compare && current?.result?.words.length));
  }

  function updateEdits() {
    const canvas = image.querySelector("canvas");
    edits.hidden = !canvas || !current?.visual || !hasVisualEdits(current.result);
    if (edits.hidden) return;
    edits.width = canvas.width;
    edits.height = canvas.height;
    drawVisualEdits(edits, current.result.words);
  }

  async function load() {
    controller?.abort();
    controller = undefined;
    releaseImage();
    for (const button of tools) button.disabled = !current;
    showProcessed.hidden = Boolean(current?.compare);
    showProcessed.setAttribute("aria-pressed", String(processed));
    paper.hidden = true;
    if (!current) {
      setMessage(status, "Unggah PDF atau gambar untuk mulai mengenali teks.");
      stage.setAttribute("aria-busy", "false");
      return;
    }
    const { entry, number, result, options, compare, visual } = current;
    if (entry.file !== sessionFile) {
      session?.close();
      session = entry.format === "pdf" ? createPdfSession(entry.file) : undefined;
      sessionFile = entry.file;
    }
    const request = new AbortController();
    controller = request;
    stage.setAttribute("aria-busy", "true");
    setMessage(status, "Memuat pratinjau…");
    let canvas;
    let preparer;
    try {
      const original = await renderOriginal(entry, number, { session, signal: request.signal, previewEdge: visual ? 1800 : 1200 });
      canvas = original.canvas;
      request.signal.throwIfAborted();
      if (visual) {
        const page = await (await session.ready()).getPage(number);
        const items = await page.getAnnotations({ intent: "display" });
        request.signal.throwIfAborted();
        const toPage = invert(original.toPdf);
        annotations = items.filter(item => item.rect?.length === 4).map(({ rect: [x0, y0, x1, y1] }) =>
          rectangle({ x0, y0, x1, y1 }).map(point => transformPoint(toPage, point)));
      }
      if (!compare && processed) {
        preparer = createPreparer(request.signal);
        const prepared = await preparer.prepare(canvas, result?.preprocessing ?? options);
        request.signal.throwIfAborted();
        const picture = element("img");
        picture.alt = "Gambar olahan untuk OCR";
        imageUrl = URL.createObjectURL(prepared.blob);
        picture.src = imageUrl;
        aspect = prepared.width / prepared.height;
        image.append(picture);
      } else {
        aspect = canvas.width / canvas.height;
        image.append(canvas);
        canvas = undefined;
      }
      setMessage(status);
      paper.hidden = false;
      refreshZoom();
      updateEdits();
      updateHighlight();
    } catch (error) {
      if (!request.signal.aborted) setMessage(status, error.name === "AbortError" ? "Pratinjau dibatalkan." : "Pratinjau halaman tidak dapat dimuat.");
    } finally {
      preparer?.close();
      if (canvas) canvas.width = canvas.height = 0;
      if (controller === request) stage.setAttribute("aria-busy", "false");
    }
  }

  function updateView() {
    const key = current ? JSON.stringify([current.entry.id, current.number, current.compare, current.visual, processed,
      processed && (current.result?.preprocessing ?? current.options)]) : "empty";
    if (key !== viewKey) {
      viewKey = key;
      void load();
    } else updateEdits();
    updateHighlight();
  }

  at("[data-smaller]").addEventListener("click", () => { scale = Math.max(.35, scale / 1.25); refreshZoom(); });
  at("[data-bigger]").addEventListener("click", () => { scale = Math.min(3, scale * 1.25); refreshZoom(); });
  at("[data-fit]").addEventListener("click", () => { fit = "page"; scale = 1; refreshZoom(); });
  at("[data-width]").addEventListener("click", () => { fit = "width"; scale = 1; refreshZoom(); });
  showProcessed.addEventListener("click", () => { processed = !processed; updateView(); });
  paper.addEventListener("click", event => {
    if (!current?.compare || !current.result) return;
    const area = paper.getBoundingClientRect();
    const point = [(event.clientX - area.left) / area.width, (event.clientY - area.top) / area.height];
    const index = current.result.words.findIndex(word => containsPoint(word.quad, point));
    if (index >= 0) onWord(index, true);
  });
  at("[data-fullscreen]").addEventListener("click", () => {
    if (fullscreen?.open || !current) return;
    const expanded = element("div", "ocr-fullscreen-body");
    expanded.append(root);
    fullscreen = openDialog("Pratinjau layar penuh", expanded);
    fullscreen.classList.add("ocr-fullscreen");
    fullscreen.addEventListener("close", () => { parked?.append(root); fullscreen = undefined; }, { once: true });
  });

  return {
    show(host, options) {
      parked = host;
      if (!fullscreen?.open && root.parentElement !== host) host.append(root);
      if (current?.entry !== options?.entry || options?.compare) processed = false;
      current = options;
      updateView();
    },
    select(word) { selection = word; updateHighlight(); },
    planEdit(word, text) {
      const canvas = image.querySelector("canvas");
      if (!current?.visual || !canvas) throw new Error("Tunggu hingga pratinjau halaman selesai dimuat.");
      return planVisualEdit(canvas, word, text, current.result.words, annotations);
    },
    hide() {
      fullscreen?.close();
      controller?.abort();
      controller = undefined;
      session?.close();
      session = undefined;
      sessionFile = undefined;
      current = undefined;
      viewKey = "";
      releaseImage();
      root.remove();
    },
  };
}
