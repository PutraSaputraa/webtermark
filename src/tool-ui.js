import { toolRoutes } from "./routes.js";

const numberFormat = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 });
const unsignedCopyNotice = "Hasil ekspor berupa salinan tanpa tanda tangan digital. Tampilan tanda tangan yang tersedia ikut disalin. Simpan PDF asli untuk verifikasi.";

export const glyph = name => `<svg class="icon" aria-hidden="true"><use href="/icons.svg#${name}"></use></svg>`;

export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function icon(name) {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  svg.classList.add("icon");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(namespace, "use");
  use.setAttribute("href", `/icons.svg#${name}`);
  svg.append(use);
  return svg;
}

export function makeButton(label, symbol, className = "button secondary") {
  const button = element("button", className);
  button.type = "button";
  if (symbol) button.append(icon(symbol));
  if (className.includes("icon-button")) {
    button.setAttribute("aria-label", label);
    button.title = label;
  } else button.append(label);
  return button;
}

export function setMessage(node, message = "") {
  node.textContent = message;
  node.hidden = !message;
}

export function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${numberFormat.format(bytes / 1024)} KB`;
  return `${numberFormat.format(bytes / 1024 ** 2)} MB`;
}

export function fileLabels(name, details, symbol = "file") {
  const badge = element("span", "file-icon");
  badge.append(icon(symbol));
  const labels = element("span", "file-labels");
  const title = element("span", "filename", name);
  title.title = name;
  labels.append(title, element("span", "file-meta", details));
  return [badge, labels];
}

export function pageHeading(tool, first, highlight, description) {
  return `<section class="intro tool-intro" aria-labelledby="${tool}-title">
    <h1 tabindex="-1" id="${tool}-title">${first} <span>${highlight}</span></h1>
    <p>${description}</p>
  </section>`;
}

export function panelTitle(symbol, title) {
  return `<div class="heading-label"><span class="heading-icon">${glyph(symbol)}</span><h2>${title}</h2></div>`;
}

export function bindPdfPicker({ zone, input, buttons, onFiles, isLocked }) {
  for (const button of buttons) button.addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    const files = [...input.files];
    input.value = "";
    if (!isLocked() && files.length) void onFiles(files);
  });

  let depth = 0;
  zone.addEventListener("dragenter", event => {
    if (!event.dataTransfer.types.includes("Files") || isLocked()) return;
    event.preventDefault();
    depth += 1;
    zone.classList.add("is-dragging");
  });
  zone.addEventListener("dragleave", () => {
    depth = Math.max(0, depth - 1);
    if (!depth) zone.classList.remove("is-dragging");
  });
  zone.addEventListener("dragover", event => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = isLocked() ? "none" : "copy";
  });
  zone.addEventListener("drop", event => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    depth = 0;
    zone.classList.remove("is-dragging");
    if (!isLocked()) void onFiles([...event.dataTransfer.files]);
  });
}

export function isPdf(file) {
  return file.size > 0 && (file.type === "application/pdf" || /\.pdf$/i.test(file.name));
}

export function mountUpload(host, { multiple = false, onFiles, onRemove }) {
  host.classList.add("panel");
  host.innerHTML = `<div class="panel-heading">${panelTitle("files", "Dokumen PDF")}<span class="file-count" data-count>0 file</span></div>
    <div class="file-content">
      <input type="file" accept=".pdf,application/pdf" ${multiple ? "multiple" : ""} hidden>
      <div class="dropzone" data-dropzone>
        <div class="dropzone-empty" data-empty>
          <span class="dropzone-icon">${glyph("upload")}</span>
          <p class="dropzone-title">Seret ${multiple ? "PDF" : "satu PDF"} ke sini</p>
          <p class="dropzone-hint">${multiple ? "Pilih beberapa file PDF dari perangkat." : "Pilih satu file PDF (.pdf) dari perangkat."}</p>
          <button type="button" class="button primary choose-button" data-choose>${glyph("plus")} Pilih PDF</button>
        </div>
        <div class="upload-current" data-current hidden>
          <div class="file-details" data-details></div>
          <div class="toolbar-actions">
            <button type="button" class="button secondary" data-add>${glyph("plus")} ${multiple ? "Tambah PDF" : "Ganti PDF"}</button>
            ${onRemove ? '<button type="button" class="button subtle" data-remove>Hapus PDF</button>' : ""}
          </div>
        </div>
      </div>
      <p class="status-text upload-status" role="status" hidden></p>
      <p class="inline-message upload-errors" role="alert" hidden></p>
      <p class="information-note upload-limitations" role="status" hidden></p>
    </div>`;

  const input = host.querySelector("input");
  const zone = host.querySelector("[data-dropzone]");
  const choose = host.querySelector("[data-choose]");
  const add = host.querySelector("[data-add]");
  const remove = host.querySelector("[data-remove]");
  const details = host.querySelector("[data-details]");
  let locked = false;
  bindPdfPicker({ zone, input, buttons: [choose, add], onFiles, isLocked: () => locked });
  remove?.addEventListener("click", () => void onRemove());

  return {
    update(entries, { busy = false, status = "", error = "" } = {}) {
      locked = busy;
      host.querySelector("[data-count]").textContent = `${entries.length} file`;
      host.querySelector("[data-empty]").hidden = entries.length > 0;
      host.querySelector("[data-current]").hidden = !entries.length;
      zone.classList.toggle("has-files", entries.length > 0);
      input.disabled = choose.disabled = add.disabled = locked;
      if (remove) remove.disabled = locked;

      if (multiple) {
        details.replaceChildren(icon("upload"), element("span", "status-text", "Seret PDF lain ke sini."));
      } else if (entries.length) {
        const { file, pageCount } = entries[0];
        details.replaceChildren(...fileLabels(file.name, `${formatSize(file.size)} · ${pageCount} halaman`));
      } else details.replaceChildren();

      const limitations = [...new Set(entries.flatMap(entry => entry.limitations))];
      const notes = [];
      if (entries.some(entry => entry.hasSignatures)) notes.push(unsignedCopyNotice);
      if (limitations.length) notes.push(`Simpan PDF asli untuk mengakses ${limitations.join(", ")}.`);
      setMessage(host.querySelector(".upload-limitations"), notes.join(" "));
      setMessage(host.querySelector(".upload-status"), status);
      setMessage(host.querySelector(".upload-errors"), error);
    },
    focus() { (choose.closest("[hidden]") ? add : choose).focus({ preventScroll: true }); },
  };
}

export function runPdfWorker(message, { onUpdate, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Dibatalkan", "AbortError"));
    const worker = new Worker(new URL("./pdf-worker.js", import.meta.url), { type: "module" });
    const finish = (callback, payload) => {
      signal?.removeEventListener("abort", abort);
      worker.terminate();
      callback(payload);
    };
    const abort = () => finish(reject, new DOMException("Dibatalkan", "AbortError"));
    const fail = () => finish(reject, new Error("Pemrosesan terhenti. Coba kurangi jumlah file atau halaman."));
    signal?.addEventListener("abort", abort, { once: true });
    worker.addEventListener("error", fail);
    worker.addEventListener("messageerror", fail);
    worker.addEventListener("message", ({ data }) => {
      if (data.type === "error") finish(reject, new Error(data.message || "Pemrosesan PDF gagal."));
      else if (data.type === "done") finish(resolve, data);
      else onUpdate?.(data, worker);
    });
    try {
      worker.postMessage(message);
    } catch {
      fail();
    }
  });
}

export async function inspectPdfFiles(files, { merge = false, onProgress } = {}) {
  const { entries } = await runPdfWorker({ type: "inspect", files, merge }, {
    onUpdate(data) { if (data.type === "progress") onProgress?.(data.message); },
  });
  return entries;
}

export async function inspectSelection(files, { single = false, onProgress } = {}) {
  if (single && files.length > 1) return { entries: [], error: "Pilih satu PDF untuk alat ini." };
  const accepted = files.filter(isPdf);
  const messages = files.filter(file => !isPdf(file)).map(file => `${file.name}: pilih PDF yang berisi data.`);
  const entries = [];
  if (accepted.length) {
    const inspected = await inspectPdfFiles(accepted, { onProgress });
    for (const [index, entry] of inspected.entries()) {
      if (entry.error) messages.push(`${accepted[index].name}: ${entry.error}`);
      else entries.push({ file: accepted[index], ...entry });
    }
  }
  return { entries, error: messages.join("\n") };
}

export function createSingleSource(host, { busy, dirty, onChange, onLoading }) {
  let current = null;
  let loading = false;
  let status = "";
  let error = "";
  const upload = mountUpload(host, { onFiles: receive, onRemove: clear });

  function render() {
    upload.update(current ? [current] : [], { busy: loading || busy(), status, error });
  }

  function replace(entry) {
    const previous = current;
    current = entry;
    onChange(entry, previous);
  }

  async function receive(files) {
    if (busy() || loading) return false;
    loading = true;
    status = "Memeriksa PDF…";
    error = "";
    render();
    onLoading();
    try {
      const inspected = await inspectSelection(files, {
        single: true,
        onProgress(message) { status = message; render(); },
      });
      error = inspected.error;
      if (!inspected.entries.length) return false;
      if (dirty() && !await confirmDiscard("Mengganti PDF akan menghapus perubahan dan hasil yang belum diunduh.", "Ganti PDF")) return false;
      replace(inspected.entries[0]);
      return true;
    } catch (failure) {
      error = failure.message;
      return false;
    } finally {
      loading = false;
      status = "";
      render();
      onLoading();
    }
  }

  async function clear() {
    if (busy() || loading || !current) return;
    if (dirty() && !await confirmDiscard("Menghapus PDF akan menghapus perubahan dan hasil yang belum diunduh.", "Hapus PDF")) return;
    error = "";
    replace(null);
    render();
    upload.focus();
  }

  render();
  return { get entry() { return current; }, get loading() { return loading; }, receive, clear, render };
}

export function openDialog(title, body, footer) {
  const dialog = element("dialog", "tool-dialog");
  const heading = element("h2", "", title);
  // The heading is unique while this dialog is open.
  heading.id = "active-dialog-title";
  dialog.setAttribute("aria-labelledby", heading.id);
  const close = makeButton("Tutup dialog", "close", "icon-button");
  close.addEventListener("click", () => dialog.close());
  const header = element("div", "dialog-header");
  header.append(heading, close);
  dialog.append(header, body);
  if (footer) dialog.append(footer);
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  dialog.showModal();
  return dialog;
}

export function confirmDiscard(message, label = "Lanjutkan") {
  return new Promise(resolve => {
    const footer = element("div", "dialog-footer");
    const cancel = makeButton("Batal");
    const proceed = makeButton(label, null, "button primary");
    footer.append(cancel, proceed);
    const dialog = openDialog("Konfirmasi perubahan", element("p", "dialog-copy", message), footer);
    cancel.focus();
    cancel.addEventListener("click", () => dialog.close());
    proceed.addEventListener("click", () => dialog.close("confirm"));
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "confirm"), { once: true });
  });
}

export function confirmPageExport({ hasSignatures, replacesPending, label }) {
  const messages = [];
  if (hasSignatures) messages.push(unsignedCopyNotice);
  if (replacesPending) messages.push("Hasil baru akan mengganti PDF yang belum kamu unduh.");
  return !messages.length || confirmDiscard(messages.join(" "), hasSignatures ? "Buat salinan" : label);
}

export function chooseOutput(files) {
  return new Promise(resolve => {
    const body = element("div", "dialog-copy field");
    const label = element("label", "", "PDF yang akan digunakan");
    const select = element("select");
    select.id = "output-choice";
    label.htmlFor = select.id;
    for (const [index, file] of files.entries()) select.add(new Option(file.name, index));
    body.append(label, select);
    const footer = element("div", "dialog-footer");
    const cancel = makeButton("Batal");
    const proceed = makeButton("Gunakan PDF", null, "button primary");
    footer.append(cancel, proceed);
    const dialog = openDialog("Pilih hasil", body, footer);
    select.focus();
    cancel.addEventListener("click", () => dialog.close());
    proceed.addEventListener("click", () => dialog.close(String(select.selectedIndex)));
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "" ? null : files[Number(dialog.returnValue)]), { once: true });
  });
}

export function mountTransfers(host, source, onTransfer) {
  let outputs = [];
  host.classList.add("tool-transfers");
  host.append(element("h3", "", "Lanjutkan dengan alat lainnya"));
  const actions = element("div", "toolbar-actions");
  for (const [target, tool] of Object.entries(toolRoutes)) {
    if (target === source) continue;
    const button = makeButton(tool.transfer, tool.icon);
    button.addEventListener("click", () => void onTransfer(target, outputs));
    actions.append(button);
  }
  host.append(actions);
  host.hidden = true;
  return results => {
    outputs = results.filter(result => result.blob);
    host.hidden = !outputs.length;
  };
}

export function downloadLink(result, url, label, className = "button primary") {
  const link = element("a", className);
  link.href = url;
  link.download = result.name;
  link.append(icon("download"));
  link.setAttribute("aria-label", `${label} ${result.name}`);
  if (className.includes("icon-button")) link.title = label;
  else link.append(label);
  return link;
}

export function mountResults(host, { tool, onTransfer, onReset, zipName }) {
  host.classList.add("panel", "results-panel", "tool-results");
  host.innerHTML = `<div class="panel-heading results-heading">${panelTitle("check", "PDF siap diunduh")}</div>
    <p class="results-summary" role="status"></p>
    <div class="tool-result-download"></div>
    <p class="inline-message zip-error" role="alert" hidden></p>
    <ul class="file-list results-list" aria-label="Hasil PDF"></ul>
    <div data-transfers></div>`;
  const summary = host.querySelector(".results-summary");
  const title = host.querySelector("h2");
  title.tabIndex = -1;
  const list = host.querySelector("ul");
  const mainAction = host.querySelector(".tool-result-download");
  const zipError = host.querySelector(".zip-error");
  const renderTransfers = mountTransfers(host.querySelector("[data-transfers]"), tool, onTransfer);
  const reset = makeButton("Proses PDF lain");
  reset.addEventListener("click", () => void onReset());
  reset.classList.add("result-reset");
  host.append(reset);

  const urls = [];
  let zipController;
  let pending = new Set();

  function clear() {
    zipController?.abort();
    zipController = undefined;
    for (const url of urls.splice(0)) URL.revokeObjectURL(url);
    pending.clear();
    list.replaceChildren();
    mainAction.replaceChildren();
    renderTransfers([]);
    setMessage(zipError);
    host.hidden = true;
  }

  async function prepareZip(outputs, name) {
    const controller = new AbortController();
    zipController = controller;
    const loading = makeButton("Menyiapkan ZIP…", "download", "button primary");
    loading.disabled = true;
    mainAction.replaceChildren(loading);
    try {
      const { archive } = await runPdfWorker({ type: "zip", files: outputs }, { signal: controller.signal });
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(archive);
      urls.push(url);
      const link = downloadLink({ name }, url, "Unduh Semua ZIP");
      link.addEventListener("click", () => pending.clear());
      mainAction.replaceChildren(link);
    } catch (error) {
      if (error.name !== "AbortError") {
        mainAction.replaceChildren();
        setMessage(zipError, "ZIP gagal dibuat. Unduh setiap PDF dari daftar hasil.");
      }
    }
  }

  return {
    clear,
    hasPending: () => pending.size > 0,
    show(outputs, { reveal = true } = {}) {
      clear();
      pending = new Set(outputs);
      host.hidden = false;
      summary.textContent = `${outputs.length} file PDF berhasil dibuat.`;
      for (const result of outputs) {
        const url = URL.createObjectURL(result.blob);
        urls.push(url);
        const row = element("li", "file-row");
        const details = element("div", "file-details");
        details.append(...fileLabels(result.name, `${result.pageCount} halaman · ${formatSize(result.blob.size)}`));
        const link = downloadLink(result, url, "Unduh PDF", outputs.length === 1 ? "button primary" : "icon-button");
        link.addEventListener("click", () => pending.delete(result));
        row.append(details);
        if (outputs.length === 1) mainAction.append(link);
        else row.append(link);
        list.append(row);
      }
      if (outputs.length > 1) void prepareZip(outputs, zipName());
      renderTransfers(outputs);
      if (reveal) {
        title.focus({ preventScroll: true });
        host.scrollIntoView({ block: "nearest" });
      }
    },
  };
}

export function mountOperation(host, { label, symbol, onRun, onBusy, onResults }) {
  host.classList.add("tool-operation");
  const run = makeButton(label, symbol, "button primary process-button");
  run.disabled = true;
  const cancel = makeButton("Batalkan pemrosesan");
  cancel.hidden = true;
  const status = element("p", "status-text");
  status.setAttribute("role", "status");
  const error = element("p", "inline-message");
  error.setAttribute("role", "alert");
  error.hidden = true;
  const progress = element("progress");
  progress.setAttribute("aria-label", "Progres pemrosesan PDF");
  progress.hidden = true;
  host.append(run, cancel, status, progress, error);
  let controller;
  let ready = false;
  let detail = "";
  let resultMessage = "";

  function update() {
    run.disabled = Boolean(controller) || !ready;
    cancel.hidden = progress.hidden = !controller;
    if (!controller) status.textContent = resultMessage || detail;
  }

  run.addEventListener("click", () => void onRun());
  cancel.addEventListener("click", () => controller?.abort());
  return {
    get busy() { return Boolean(controller); },
    ready(value, message = "") {
      ready = value;
      detail = message;
      update();
    },
    resetStatus() {
      resultMessage = "";
      setMessage(error);
      update();
    },
    async start(message) {
      if (!ready || controller) return;
      const outputs = [];
      controller = new AbortController();
      resultMessage = "";
      setMessage(error);
      progress.removeAttribute("value");
      status.textContent = "Menyiapkan pemrosesan…";
      update();
      onBusy();
      try {
        await runPdfWorker(message, {
          signal: controller.signal,
          onUpdate(data) {
            if (data.type === "file") outputs.push(data.result);
            if (data.type === "progress") {
              status.textContent = data.message;
              progress.max = data.total;
              progress.value = data.completed;
            }
          },
        });
        if (!outputs.length) throw new Error("Hasil PDF kosong. Coba periksa konfigurasi halaman.");
        onResults(outputs);
      } catch (failure) {
        if (failure.name === "AbortError") resultMessage = "Pemrosesan dibatalkan.";
        else setMessage(error, failure.message);
      } finally {
        controller = undefined;
        update();
        onBusy();
      }
    },
  };
}
