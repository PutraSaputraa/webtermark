import { createPdfSession } from "../pdf-renderer.js";
import { confirmDiscard, downloadLink, element, glyph, isPdf, makeButton, mountUpload, openDialog, pageHeading, panelTitle, runPdfWorker, setMessage } from "../tool-ui.js";
import { invert } from "../ocr/geometry.js";
import { editorFontUrl, editorText, lineSpacing } from "./font.js";
import { positionInView, renderWidgets } from "./widgets.js";

function textDialog({ title, text = "", size, apply, remove }) {
  const adding = size !== undefined;
  const body = element("form", "edit-dialog-body");
  body.innerHTML = `<div class="field"><label for="edit-pdf-text">${adding ? "Teks di halaman" : "Teks pengganti"}</label>
    ${adding ? '<textarea id="edit-pdf-text" rows="3"></textarea>' : '<input type="text" id="edit-pdf-text" autocomplete="off">'}</div>
    ${adding ? '<div class="field"><label for="edit-pdf-size">Ukuran huruf (pt)</label><input id="edit-pdf-size" type="number" min="6" max="72" step="1" required></div>' : ""}
    <p class="inline-message" role="alert" hidden></p>`;
  const input = body.querySelector("#edit-pdf-text");
  const fontSize = body.querySelector("#edit-pdf-size");
  const error = body.querySelector("[role=alert]");
  input.value = text;
  if (fontSize) fontSize.value = size;
  const footer = element("div", "dialog-footer");
  const cancel = makeButton("Batal");
  const save = makeButton("Terapkan", "check", "button primary");
  const erase = makeButton("Hapus teks", "trash", "button subtle danger");
  if (remove) footer.append(erase);
  footer.append(cancel, save);
  const dialog = openDialog(title, body, footer);
  const controls = [...dialog.querySelectorAll("button, input, textarea")];
  let working = false;
  async function commit(action) {
    if (working) return;
    working = true;
    controls.forEach(control => { control.disabled = true; });
    setMessage(error);
    try { await action(); dialog.close(); }
    catch (failure) { setMessage(error, failure.message); }
    finally {
      working = false;
      controls.forEach(control => { control.disabled = false; });
    }
  }
  dialog.addEventListener("cancel", event => { if (working) event.preventDefault(); });
  body.addEventListener("submit", event => { event.preventDefault(); save.click(); });
  cancel.addEventListener("click", () => dialog.close());
  erase.addEventListener("click", () => void commit(remove));
  save.addEventListener("click", () => {
    const value = editorText(input.value).trimEnd();
    if (!value.trim()) { setMessage(error, "Masukkan teks untuk diterapkan."); return; }
    if (fontSize && !fontSize.reportValidity()) return;
    void commit(() => apply(value, fontSize?.valueAsNumber));
  });
  input.focus();
  input.select();
}

export function mountEditor(root) {
  root.innerHTML = `${pageHeading("edit-pdf", "Edit", "PDF", "Isi formulir, tempatkan teks, atau ganti tulisan langsung pada halaman PDF.")}
    <div class="pdf-editor-grid">
      <div class="tool-stack">
        <section data-upload aria-label="Dokumen untuk diedit"></section>
        <section class="panel edit-tools" data-tools hidden aria-label="Alat edit PDF">
          <div class="panel-heading">${panelTitle("text", "Alat edit")}</div>
          <div class="tool-panel-body">
            <div class="toolbar-actions" role="group" aria-label="Mode pengeditan">
              <button type="button" class="button secondary" data-mode="form" aria-pressed="true">Isi formulir</button>
              <button type="button" class="button secondary" data-mode="add" aria-pressed="false">Tambah teks</button>
              <button type="button" class="button secondary" data-mode="replace" aria-pressed="false">Ubah teks</button>
            </div>
            <p class="status-text" role="status" data-mode-hint></p>
            <div class="toolbar-actions"><button type="button" class="button subtle" data-undo hidden>${glyph("undo")} Urungkan edit teks PDF</button></div>
            <div class="edit-download">
              <button type="button" class="button primary" data-export disabled>${glyph("download")} Unduh PDF</button>
              <div data-download></div>
            </div>
            <p class="status-text" data-action-status role="status" hidden></p>
            <p class="inline-message" data-action-error role="alert" hidden></p>
          </div>
        </section>
      </div>
      <section class="panel edit-preview" data-editor-preview hidden aria-label="Halaman PDF">
        <div class="panel-heading">${panelTitle("eye", "Halaman PDF")}
          <div class="page-nav" role="group" aria-label="Navigasi halaman">
            <button type="button" class="icon-button" data-prev aria-label="Halaman sebelumnya">${glyph("chevron-left")}</button>
            <span data-page aria-live="polite"></span>
            <button type="button" class="icon-button" data-next aria-label="Halaman berikutnya">${glyph("chevron-right")}</button>
          </div>
        </div>
        <div class="tool-panel-body">
          <div class="tool-toolbar"><div class="toolbar-actions" role="group" aria-label="Perbesaran halaman">
            <button type="button" class="icon-button" data-zoom-out aria-label="Perkecil">${glyph("zoom-out")}</button>
            <output class="status-text" data-zoom></output>
            <button type="button" class="icon-button" data-zoom-in aria-label="Perbesar">${glyph("zoom-in")}</button>
            <button type="button" class="button subtle" data-fit>Pas lebar</button>
          </div></div>
          <div class="edit-stage" data-stage>
            <p class="status-text" role="status" data-page-status hidden></p>
            <div class="edit-paper" data-paper hidden>
              <div data-image aria-hidden="true"></div>
              <div class="edit-layer" data-targets></div>
              <div class="edit-layer" data-widgets></div>
              <div class="edit-layer" data-placements></div>
            </div>
          </div>
        </div>
      </section>
    </div>`;

  const at = selector => root.querySelector(selector);
  const stage = at("[data-stage]");
  const paper = at("[data-paper]");
  const image = at("[data-image]");
  const targets = at("[data-targets]");
  const widgets = at("[data-widgets]");
  const insertions = at("[data-placements]");
  const modeHint = at("[data-mode-hint]");
  const actionStatus = at("[data-action-status]");
  const actionError = at("[data-action-error]");
  const download = at("[data-download]");
  const modes = [...root.querySelectorAll("button[data-mode]")];
  const upload = mountUpload(at("[data-upload]"), { onFiles: receive, onRemove: remove });
  const fields = new Map();
  const placements = new Set();
  let entry;
  let draft;
  let undo;
  let session;
  let pageRequest;
  let textRequest;
  let active = false;
  let working = "";
  let error = "";
  let number = 1;
  let viewport;
  let mode = "form";
  let widgetCount = 0;
  let zoom = 1;
  let outputUrl;
  let revision = 0;
  let savedRevision = 0;
  let fontReady;

  const currentFile = () => draft ?? entry?.file;
  const hasChanges = () => Boolean(draft || fields.size || placements.size);
  const dirty = () => Boolean(working || (hasChanges() && revision !== savedRevision));

  function renderControls() {
    upload.update(entry ? [entry] : [], { busy: Boolean(working), status: !entry ? working : "", error });
    at("[data-tools]").hidden = at("[data-editor-preview]").hidden = !entry;
    if (!entry) return;
    at("[data-page]").textContent = `${number} / ${entry.pageCount}`;
    at("[data-prev]").disabled = Boolean(working) || number === 1;
    at("[data-next]").disabled = Boolean(working) || number === entry.pageCount;
    at("[data-export]").disabled = Boolean(working) || !hasChanges();
    at("[data-export]").hidden = Boolean(outputUrl);
    at("[data-undo]").hidden = undo === undefined;
    at("[data-undo]").disabled = Boolean(working);
    stage.inert = Boolean(working);
    paper.dataset.mode = mode;
    for (const button of modes) {
      button.disabled = Boolean(working);
      button.setAttribute("aria-pressed", String(mode === button.dataset.mode));
    }
  }

  function dropDownload() {
    if (outputUrl) URL.revokeObjectURL(outputUrl);
    outputUrl = undefined;
    download.replaceChildren();
  }

  function changed() {
    revision += 1;
    dropDownload();
    setMessage(actionStatus);
    setMessage(actionError);
    renderControls();
  }

  function releasePage() {
    pageRequest?.abort();
    textRequest?.abort();
    viewport = undefined;
    widgetCount = 0;
    paper.hidden = true;
    const canvas = image.querySelector("canvas");
    if (canvas) canvas.width = canvas.height = 0;
    for (const node of [image, widgets, targets, insertions]) node.replaceChildren();
  }

  function closeSession() {
    releasePage();
    session?.close();
    session = undefined;
  }

  function layout() {
    at("[data-zoom]").value = `${Math.round(zoom * 100)}%`;
    if (!viewport) return;
    const scale = Math.max(1, stage.clientWidth - 30) / viewport.width * zoom;
    paper.style.width = `${viewport.width * scale}px`;
    paper.style.height = `${viewport.height * scale}px`;
    paper.style.setProperty("--edit-scale", String(scale));
  }

  const resize = new ResizeObserver(layout);
  resize.observe(stage);

  function collectField(name, value) {
    fields.set(name, value);
    changed();
  }

  function showPlacements() {
    if (!viewport) return;
    const placed = [...placements].filter(item => item.number === number).map(item => {
      const button = element("button", "edit-insertion", item.text);
      button.type = "button";
      button.title = "Edit teks tambahan";
      button.style.left = `${item.point[0] / viewport.width * 100}%`;
      button.style.top = `${item.point[1] / viewport.height * 100}%`;
      button.style.setProperty("--text-size", String(item.size));
      button.addEventListener("click", () => placeText(item.point, item));
      return button;
    });
    insertions.replaceChildren(...placed);
  }

  async function loadTargets() {
    textRequest?.abort();
    targets.replaceChildren();
    if (!viewport) { setMessage(modeHint, "Memuat halaman…"); return; }
    if (mode === "form") {
      setMessage(modeHint, widgetCount ? "Klik field pada halaman untuk mengisi formulir." : "Gunakan Tambah teks untuk mengisi bagian kosong pada halaman ini.");
      return;
    }
    if (mode === "add") {
      setMessage(modeHint, "Klik posisi di halaman untuk menempatkan teks.");
      return;
    }
    const request = new AbortController();
    textRequest = request;
    setMessage(modeHint, "Menyiapkan teks pada halaman…");
    try {
      const { items } = await runPdfWorker({ type: "editor-text", file: currentFile(), number }, { signal: request.signal });
      request.signal.throwIfAborted();
      for (const item of items) {
        const button = makeButton(`Ubah teks ${item.text.trim()}`, null, "icon-button edit-target");
        positionInView(button, item.rect, viewport);
        button.addEventListener("click", () => editText(item));
        targets.append(button);
      }
      setMessage(modeHint, items.length ? "Klik teks yang disorot pada halaman untuk menggantinya." :
        "Gunakan Tambah teks untuk menulis pada halaman ini. Untuk mengganti tulisan pada scan, buka Edit Tampilan PDF di menu OCR.");
    } catch (failure) {
      if (!request.signal.aborted) setMessage(modeHint, failure.message);
    }
  }

  async function showPage() {
    releasePage();
    if (!active || !entry) return;
    const status = at("[data-page-status]");
    setMessage(status, "Memuat halaman…");
    setMessage(modeHint, "Memuat halaman…");
    const request = new AbortController();
    pageRequest = request;
    session ??= createPdfSession(currentFile());
    stage.setAttribute("aria-busy", "true");
    renderControls();
    let canvas;
    try {
      const page = await (await session.ready()).getPage(number);
      const annotations = await page.getAnnotations({ intent: "display" });
      request.signal.throwIfAborted();
      ({ canvas } = await session.render(number, 0, 1600, request.signal));
      request.signal.throwIfAborted();
      viewport = page.getViewport({ scale: 1 });
      image.append(canvas);
      canvas = undefined;
      widgetCount = renderWidgets(widgets, annotations, viewport, fields, collectField);
      showPlacements();
      setMessage(status);
      paper.hidden = false;
      layout();
      void loadTargets();
    } catch (failure) {
      if (!request.signal.aborted) setMessage(status, failure.message || "Halaman PDF gagal ditampilkan.");
    } finally {
      if (canvas) canvas.width = canvas.height = 0;
      if (!request.signal.aborted) stage.setAttribute("aria-busy", "false");
    }
  }

  function reset() {
    closeSession();
    dropDownload();
    draft = undo = undefined;
    fields.clear();
    placements.clear();
    revision = savedRevision = 0;
    number = zoom = 1;
    mode = "form";
    setMessage(actionStatus);
    setMessage(actionError);
  }

  async function receive(files) {
    if (working || !files.length) return;
    const [file] = files;
    if (files.length !== 1 || !isPdf(file)) {
      error = "Pilih satu dokumen PDF untuk diedit.";
      renderControls();
      return;
    }
    if (dirty() && !await confirmDiscard("Mengganti PDF akan melepas perubahan yang belum diunduh.", "Ganti PDF")) return;
    error = "";
    working = "Membuka PDF…";
    renderControls();
    const candidate = createPdfSession(file);
    try {
      const pdf = await candidate.ready();
      if (!pdf.numPages) throw new Error("PDF ini tidak memiliki halaman.");
      if (pdf.isPureXfa) throw new Error("Formulir XFA memerlukan aplikasi yang mendukung pengisian XFA.");
      reset();
      entry = { file, pageCount: pdf.numPages, limitations: [] };
      if (active) { session = candidate; void showPage(); }
    } catch (failure) {
      error = failure.message || "Dokumen PDF gagal dibuka.";
    } finally {
      if (session !== candidate) candidate.close();
      working = "";
      renderControls();
    }
  }

  async function remove() {
    if (working || !entry) return;
    if (dirty() && !await confirmDiscard("Menghapus PDF dari editor akan melepas perubahan yang belum diunduh.", "Hapus PDF")) return;
    reset();
    entry = undefined;
    error = "";
    renderControls();
    upload.focus();
  }

  function placeText(point, existing) {
    if (!viewport || working) return;
    const { width, height, transform } = viewport;
    const page = number;
    const file = currentFile();
    fontReady ??= new FontFace("Webtermark Editor", `url(${editorFontUrl})`).load()
      .then(font => document.fonts.add(font)).catch(() => {});
    textDialog({
      title: existing ? "Edit teks tambahan" : "Tambah teks", text: existing?.text, size: existing?.size ?? 12,
      async apply(text, size) {
        await fontReady;
        if (!viewport || file !== currentFile() || page !== number) throw new Error("Pilih kembali posisi teks pada halaman aktif.");
        const context = image.querySelector("canvas").getContext("2d");
        context.save();
        context.font = `${size}px "Webtermark Editor", Arial, sans-serif`;
        const lines = text.split("\n");
        const fits = point[1] + lines.length * size * lineSpacing <= height &&
          lines.every(line => point[0] + context.measureText(line).width <= width);
        context.restore();
        if (!fits) throw new Error("Teks melewati tepi halaman. Perpendek teks atau kecilkan ukurannya.");
        if (existing) Object.assign(existing, { text, size });
        else placements.add({ number: page, point, text, size, display: [width, height], toPdf: invert(transform) });
        changed();
        showPlacements();
      },
      remove: existing && (() => { placements.delete(existing); changed(); showPlacements(); }),
    });
  }

  function editText(item) {
    if (!viewport || working) return;
    const file = currentFile();
    const view = viewport.viewBox;
    const page = number;
    async function replace(value) {
      working = "Menerapkan perubahan teks…";
      setMessage(actionStatus, working);
      renderControls();
      try {
        const { blob } = await runPdfWorker({ type: "editor-replace", file, number: page, index: item.index, original: item.text, value, view });
        undo = file;
        draft = blob;
        changed();
        closeSession();
        void showPage();
      } finally {
        working = "";
        setMessage(actionStatus);
        renderControls();
      }
    }
    textDialog({ title: "Ubah teks PDF", text: item.text, apply: replace, remove: () => replace("") });
  }

  async function exportFile() {
    if (!entry || working || !hasChanges()) return;
    working = "Menyiapkan unduhan…";
    setMessage(actionError);
    setMessage(actionStatus, working);
    renderControls();
    try {
      const { output } = await runPdfWorker({ type: "editor-export", file: currentFile(), filename: entry.file.name,
        fields: [...fields], placements: [...placements] });
      outputUrl = URL.createObjectURL(output.blob);
      const link = downloadLink(output, outputUrl, "Unduh PDF");
      link.addEventListener("click", () => { savedRevision = revision; });
      download.replaceChildren(link);
      link.click();
      setMessage(actionStatus, "PDF hasil siap diunduh.");
    } catch (failure) {
      setMessage(actionStatus);
      setMessage(actionError, failure.message);
    } finally {
      working = "";
      renderControls();
    }
  }

  for (const button of modes) button.addEventListener("click", () => {
    mode = button.dataset.mode;
    renderControls();
    void loadTargets();
  });
  paper.addEventListener("click", event => {
    if (mode !== "add" || !viewport || event.target.closest("input, textarea, select, button")) return;
    const rect = paper.getBoundingClientRect();
    placeText([(event.clientX - rect.left) / rect.width * viewport.width, (event.clientY - rect.top) / rect.height * viewport.height]);
  });
  at("[data-undo]").addEventListener("click", () => {
    draft = undo === entry.file ? undefined : undo;
    undo = undefined;
    changed();
    closeSession();
    void showPage();
  });
  at("[data-prev]").addEventListener("click", () => { number -= 1; void showPage(); });
  at("[data-next]").addEventListener("click", () => { number += 1; void showPage(); });
  at("[data-zoom-out]").addEventListener("click", () => { zoom = Math.max(.5, zoom / 1.25); layout(); });
  at("[data-zoom-in]").addEventListener("click", () => { zoom = Math.min(3, zoom * 1.25); layout(); });
  at("[data-fit]").addEventListener("click", () => { zoom = 1; layout(); });
  at("[data-export]").addEventListener("click", () => void exportFile());
  layout();

  return {
    receive, dirty, busy: () => Boolean(working),
    activate(value) {
      active = value;
      if (active) { renderControls(); void showPage(); }
      else closeSession();
    },
  };
}
