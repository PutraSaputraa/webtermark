import { forgetThumbnails } from "../pdf-renderer.js";
import { bindPdfPicker, confirmDiscard, element, fileLabels, formatSize, glyph, makeButton, pageHeading, panelTitle, setMessage } from "../tool-ui.js";
import { inspectDocument, runOcrQueue } from "./documents.js";
import { mountExports } from "./exports-ui.js";
import { choosePages, orderedResults, quality, recognitionStats } from "./model.js";
import { mountDocumentThumbnail } from "./preview.js";
import { hasVisualEdits, retainVisualEdits } from "./visual-edit.js";
import { mountWorkspace } from "./workspace.js";

const clipboardExtensions = new Map([
  ["application/pdf", "pdf"], ["image/jpeg", "jpg"], ["image/png", "png"], ["image/webp", "webp"],
]);
const fileTypes = [".pdf", ".jpg", ".jpeg", ".png", ".webp", ...clipboardExtensions.keys()].join(",");
const pasteHint = "Salin gambar atau PDF, lalu tekan Ctrl+V atau ⌘V di Mac.";
const phases = {
  pending: "Menunggu", loading: "Memuat dokumen", ready: "Siap diproses", working: "Sedang diproses",
  done: "Selesai", failed: "Gagal", partial: "Selesai sebagian", canceled: "Dibatalkan",
};

function classification(entry) {
  if (!entry.format) return "Belum diperiksa";
  if (entry.format !== "pdf") return "Gambar";
  const types = new Set(entry.pageTypes.values());
  if (types.size > 1 || types.has("mixed")) return "PDF campuran";
  if (entry.pageTypes.size < entry.pageCount) return "Belum diperiksa";
  return types.has("digital") ? "PDF digital" : "PDF hasil scan";
}

function viewMarkup() {
  const checks = [
    ["optimize", "Optimasi gambar otomatis", true], ["grayscale", "Grayscale"], ["contrast", "Tingkatkan kontras"],
    ["threshold", "Ambang adaptif"], ["noise", "Kurangi bintik"], ["sharpen", "Pertajam gambar"],
    ["autoRotate", "Koreksi orientasi otomatis"], ["deskew", "Luruskan kemiringan ringan"], ["invert", "Balik warna terang dan gelap"],
  ];
  return `${pageHeading("ocr", "Ekstrak Teks", "OCR", "Ubah gambar dan PDF hasil scan menjadi teks yang dapat disalin, diedit, dan dicari.")}
  <div class="workspace ocr-workspace">
    <div class="controls-column">
      <section class="panel" aria-label="Dokumen untuk OCR">
        <div class="panel-heading">${panelTitle("files", "Dokumen")}<span class="file-count" data-count>0 file</span></div>
        <div class="file-content">
          <input type="file" data-input accept="${fileTypes}" multiple hidden>
          <input type="file" data-replacement accept="${fileTypes}" hidden>
          <div class="dropzone" data-drop>
            <div class="dropzone-empty" data-empty>
              <span class="dropzone-icon">${glyph("upload")}</span>
              <p class="dropzone-title">Seret dokumen ke sini</p>
              <p class="dropzone-hint">Pilih PDF atau gambar yang ingin diekstrak teksnya.</p>
              <div class="toolbar-actions ocr-intake-actions">
                <button class="button primary" type="button" data-choose>${glyph("plus")} Pilih File</button>
                <button class="button secondary" type="button" data-paste>Tempel</button>
              </div>
              <p class="dropzone-hint ocr-file-hint">PDF, JPG, PNG, WEBP</p>
            </div>
            <div class="ocr-more toolbar-actions" data-more hidden>
              <div class="toolbar-actions">
                <button class="button secondary" type="button" data-add>${glyph("plus")} Tambah file</button>
                <button class="button secondary" type="button" data-paste>Tempel</button>
              </div>
              <button class="button subtle danger" type="button" data-clear>Kosongkan daftar</button>
            </div>
          </div>
          <ul class="ocr-files file-list" aria-label="Daftar dokumen OCR"></ul>
          <p class="inline-message" role="alert" data-intake-error hidden></p>
          <p class="information-note" data-large hidden></p>
          <p class="field-hint ocr-privacy">Dokumen dan hasil OCR diproses langsung di perangkatmu tanpa dikirim ke server.</p>
        </div>
      </section>

      <section class="panel" aria-label="Pengaturan OCR">
        <div class="panel-heading">${panelTitle("sliders", "Pengaturan OCR")}</div>
        <fieldset class="settings ocr-settings" data-settings aria-label="Pilihan OCR">
          <div class="field"><label for="ocr-mode">Mode pemrosesan</label><select id="ocr-mode">
            <option value="auto">Otomatis</option><option value="force">Paksa OCR</option><option value="digital">Ekstrak Teks Digital</option>
          </select><p class="field-hint" data-mode-hint></p></div>
          <div class="ocr-setting-row">
            <div class="field"><label for="ocr-language">Bahasa OCR</label><select id="ocr-language">
              <option value="mixed">Indonesia + Inggris</option><option value="ind">Bahasa Indonesia</option><option value="eng">Inggris</option>
            </select></div>
            <div class="field"><label for="ocr-preset">Kualitas</label><select id="ocr-preset">
              <option value="quick">Cepat</option><option value="balanced" selected>Seimbang</option><option value="precise">Akurasi Tinggi</option>
            </select></div>
          </div>
          <p class="field-hint" data-preset-hint></p>
          <div class="field"><label for="ocr-scope">Halaman yang diproses</label><select id="ocr-scope">
            <option value="all">Semua halaman</option><option value="odd">Halaman ganjil</option><option value="even">Halaman genap</option>
            <option value="range">Rentang halaman</option><option value="picks">Halaman yang dipilih</option>
          </select></div>
          <div class="field" data-range-row hidden><label for="ocr-range">Rentang semua dokumen</label><input type="text" id="ocr-range" value="1-" placeholder="1, 3-5, 8-" autocomplete="off" aria-describedby="ocr-range-hint">
            <p class="field-hint" id="ocr-range-hint">Contoh 1, 3-5, 8-. Rentang diperiksa untuk tiap dokumen. Gunakan rentang khusus jika jumlah halaman berbeda.</p>
            <label for="ocr-file-range">Rentang khusus dokumen aktif</label><input type="text" id="ocr-file-range" placeholder="Kosong untuk memakai rentang bersama" autocomplete="off">
          </div>
          <div class="toolbar-actions" data-pick-row hidden><button type="button" class="button secondary" data-pick-all>Centang semua halaman</button><button type="button" class="button subtle" data-pick-none>Batal pilih</button></div>
          <details class="ocr-disclosure" data-advanced>
            <summary>Pengaturan Lanjutan</summary>
            <div class="ocr-advanced-options">
              ${checks.map(([key, label, checked]) => `<label class="ocr-check"><input type="checkbox" data-prep="${key}"${checked ? " checked" : ""}> ${label}</label>`).join("")}
              <div class="field"><label for="ocr-rotation">Rotasi manual</label><select id="ocr-rotation"><option value="0">0°</option><option value="90">90°</option><option value="180">180°</option><option value="270">270°</option></select></div>
            </div>
          </details>
        </fieldset>
        <div class="tool-panel-body ocr-process">
          <button type="button" class="button primary process-button" data-start>${glyph("scan-text")} Mulai OCR</button>
          <div class="toolbar-actions">
            <button type="button" class="button secondary" data-all-docs hidden>Proses semua dokumen</button>
            <button type="button" class="button secondary" data-retry hidden>Coba lagi halaman tersisa</button>
            <button type="button" class="button secondary" data-retry-model hidden>Coba muat model lagi</button>
            <button type="button" class="button secondary" data-stop hidden>Batalkan OCR</button>
          </div>
          <p class="status-text" role="status" data-processing></p>
          <progress aria-label="Halaman selesai diproses" data-progress hidden></progress>
          <progress aria-label="Progres tahap OCR" data-stage-progress hidden></progress>
        </div>
      </section>
    </div>
    <div class="tool-stack">
      <section class="panel ocr-workspace-panel" data-viewer aria-label="Ruang kerja OCR"></section>
      <section class="panel ocr-summary-panel" data-summary hidden aria-label="Ringkasan OCR">
        <div class="panel-heading">${panelTitle("scan-text", "Ringkasan OCR")}</div>
        <div class="tool-panel-body"><p class="ocr-completion" role="status"></p><dl class="file-summary ocr-metrics"></dl><p class="status-text" data-review></p></div>
      </section>
      <section class="panel" data-exports hidden aria-label="Unduhan hasil OCR"></section>
    </div>
  </div>`;
}

function loadStyles() {
  return new Promise((resolve, reject) => {
    const link = element("link");
    link.rel = "stylesheet";
    link.href = new URL("./ocr.css", import.meta.url).href;
    link.addEventListener("load", resolve, { once: true });
    link.addEventListener("error", reject, { once: true });
    document.head.append(link);
  });
}

export async function mountOcr(root, onTransfer) {
  await loadStyles();
  root.innerHTML = viewMarkup();
  const at = selector => root.querySelector(selector);
  const modeInput = at("#ocr-mode");
  const langInput = at("#ocr-language");
  const presetInput = at("#ocr-preset");
  const scopeInput = at("#ocr-scope");
  const rangeInput = at("#ocr-range");
  const fileRangeInput = at("#ocr-file-range");
  const fieldset = at("[data-settings]");
  const input = at("[data-input]");
  const pasteButtons = [...root.querySelectorAll("[data-paste]")];
  const replacement = at("[data-replacement]");
  const startButton = at("[data-start]");
  const progress = at("[data-progress]");
  const stageProgress = at("[data-stage-progress]");
  const processingMessage = at("[data-processing]");
  const list = at(".ocr-files");
  const cards = new Map();
  const entries = [];
  let activeId;
  let active = false;
  let nextId = 0;
  let inspection = false;
  let replaceEntry;
  let job;
  let running;
  let batch;
  let blockedModel = "";
  let textLayout = "paragraphs";
  let clipboardRead;

  const activeEntry = () => entries.find(entry => entry.id === activeId);
  const readyEntry = () => activeEntry()?.pageCount ? activeEntry() : undefined;
  const locked = () => inspection || Boolean(job) || exportsUi.busy();
  const settings = () => ({
    mode: modeInput.value,
    language: langInput.value,
    preset: presetInput.value,
    preprocess: {
      ...Object.fromEntries([...fieldset.querySelectorAll("[data-prep]")].map(check => [check.dataset.prep, check.checked])),
      rotation: Number(at("#ocr-rotation").value),
    },
  });

  function selectedPages(entry, forExport = false) {
    if (!entry.pageCount) return { pages: [], error: entry.error || "Dokumen belum siap." };
    if (!forExport && modeInput.value === "digital" && entry.format !== "pdf") return { pages: [], error: "Mode teks digital memerlukan PDF." };
    const range = entry.range.trim() || rangeInput.value;
    const key = JSON.stringify([scopeInput.value, range, entry.picksVersion]);
    if (entry.selection?.key !== key) entry.selection = { key, ...choosePages(entry.pageCount, scopeInput.value, range, entry.picks) };
    return entry.selection;
  }

  const exportsUi = mountExports(at("[data-exports]"), {
    getEntry: readyEntry, getEntries: () => entries, selection: entry => selectedPages(entry, true),
    getTextLayout: () => textLayout,
    blocked: () => inspection || Boolean(job), onState: render, onNew: clearAll, onTransfer,
  });

  const workspace = mountWorkspace(at("[data-viewer]"), {
    onPick(number, value) {
      const entry = readyEntry();
      if (!entry || locked()) return;
      if (value) entry.picks.add(number);
      else entry.picks.delete(number);
      entry.picksVersion += 1;
      render();
    },
    onNavigate(number, follow) {
      const entry = readyEntry();
      if (!entry || number < 1 || number > entry.pageCount) return;
      entry.page = number;
      renderWorkspace(follow);
    },
    onTextLayout(layout) {
      textLayout = layout;
      renderWorkspace();
      renderSummary();
      exportsUi.render();
    },
    onTextEdited() {
      const entry = readyEntry();
      entry.textRevision += 1;
      entry.unsavedText.add(entry.page);
      render();
    },
    onWordEdited(word) {
      const entry = readyEntry();
      entry.textRevision += 1;
      if (word.kind === "ocr") {
        entry.pdfRevision += 1;
        entry.unsavedWords.add(entry.page);
      } else entry.unsavedText.add(entry.page);
      render();
    },
    onVisualEdited() {
      const entry = readyEntry();
      entry.visualRevision += 1;
      markVisualChange(entry, entry.page);
      render();
    },
    onOpenEditor() {
      const entry = readyEntry();
      if (entry?.format === "pdf" && !locked()) void onTransfer("edit", [{ name: entry.file.name, blob: entry.file }]);
    },
    onTxtResult(event, anchor, page) { exportsUi.downloadText(event, anchor, page); },
  });

  function newEntry(file) {
    return { id: String(++nextId), file, state: "loading", pageCount: 0, selected: true, page: 1, picks: new Set(), picksVersion: 0, range: "",
      results: new Map(), pageTypes: new Map(), failures: new Map(), textRevision: 0, pdfRevision: 0, visualRevision: 0,
      unexported: new Set(), unsavedText: new Set(), unsavedWords: new Set(), unsavedVisual: new Set() };
  }

  function markVisualChange(entry, number) {
    if ([...entry.results.values()].some(hasVisualEdits)) entry.unsavedVisual.add(number);
    else entry.unsavedVisual.clear();
  }

  async function inspect(entry) {
    try {
      Object.assign(entry, await inspectDocument(entry.file));
      entry.state = "ready";
    } catch (error) {
      entry.state = "failed";
      entry.selected = false;
      entry.error = error.message;
    }
  }

  async function receive(files) {
    if (locked() || !files.length) return false;
    inspection = true;
    setMessage(at("[data-intake-error]"));
    const incoming = files.map(newEntry);
    entries.push(...incoming);
    render();
    try {
      for (const entry of incoming) {
        await inspect(entry);
        if (entry.pageCount && !readyEntry()) activeId = entry.id;
        render();
      }
      return incoming.some(entry => entry.pageCount);
    } finally {
      inspection = false;
      activeId ??= incoming[0]?.id;
      render();
    }
  }

  function receivePastedFiles(files) {
    if (locked()) {
      setMessage(at("[data-intake-error]"), "Tempel ulang setelah pemrosesan atau ekspor selesai.");
      return;
    }
    void receive(files);
  }

  function onPaste(event) {
    const data = event.clipboardData;
    if (event.defaultPrevented || !data || document.querySelector(".tool-dialog[open]")) return;
    const files = [...data.files];
    if (!files.length) {
      for (const item of data.items ?? []) {
        const file = item.kind === "file" ? item.getAsFile() : null;
        if (file) files.push(file);
      }
    }
    if (!files.length) return;
    event.preventDefault();
    clipboardRead = undefined;
    receivePastedFiles(files);
  }

  async function pasteFromClipboard() {
    if (locked() || clipboardRead) return;
    if (typeof navigator.clipboard?.read !== "function") {
      setMessage(at("[data-intake-error]"), pasteHint);
      return;
    }

    const request = Symbol();
    clipboardRead = request;
    setMessage(at("[data-intake-error]"));
    render();
    try {
      const items = await navigator.clipboard.read();
      if (clipboardRead !== request) return;
      const files = [];
      for (const item of items) {
        const type = item.types.find(value => clipboardExtensions.has(value.replace(/^web /u, "")));
        if (!type) continue;
        const mime = type.replace(/^web /u, "");
        const extension = clipboardExtensions.get(mime);
        const blob = await item.getType(type);
        if (blob.size) files.push(new File([blob], `Clipboard ${nextId + files.length + 1}.${extension}`, { type: mime }));
      }
      if (clipboardRead !== request) return;
      if (files.length) receivePastedFiles(files);
      else setMessage(at("[data-intake-error]"), pasteHint);
    } catch {
      if (clipboardRead === request) setMessage(at("[data-intake-error]"), pasteHint);
    } finally {
      if (clipboardRead === request) {
        clipboardRead = undefined;
        render();
      }
    }
  }

  const hasDraft = entry => entry.unsavedWords.size || entry.unsavedText.size || entry.unsavedVisual.size || entry.unexported.size;

  function releaseEntry(entry) {
    cards.get(entry.id)?.dispose();
    if (entry.format === "pdf") forgetThumbnails(entry.file);
    exportsUi.forget(entry);
  }

  async function remove(entry) {
    if (locked()) return;
    if (hasDraft(entry) && !await confirmDiscard("Menghapus file ini akan menghapus hasil OCR dan koreksi yang belum diunduh.", "Hapus file")) return;
    const index = entries.indexOf(entry);
    releaseEntry(entry);
    entries.splice(index, 1);
    if (activeId === entry.id) activeId = (entries[index] ?? entries[index - 1])?.id;
    if (!entries.length) batch = undefined;
    render();
    if (!entries.length) at("[data-choose]").focus({ preventScroll: true });
  }

  async function clearAll() {
    if (locked() || !entries.length) return;
    if (entries.some(hasDraft) && !await confirmDiscard("Mengosongkan daftar akan menghapus hasil OCR dan koreksi yang belum diunduh.", "Kosongkan daftar")) return;
    for (const entry of entries) releaseEntry(entry);
    entries.length = 0;
    activeId = undefined;
    batch = undefined;
    running = undefined;
    setMessage(at("[data-intake-error]"));
    render();
    at("[data-choose]").focus({ preventScroll: true });
  }

  async function replace(file) {
    const before = replaceEntry;
    replaceEntry = undefined;
    if (!file || !before || locked()) return;
    const after = newEntry(file);
    inspection = true;
    setMessage(at("[data-intake-error]"), "");
    render();
    try {
      await inspect(after);
      if (!after.pageCount) {
        setMessage(at("[data-intake-error]"), `${file.name}: ${after.error}`);
        return;
      }
      if (hasDraft(before) && !await confirmDiscard("Mengganti file akan menghapus hasil OCR dan koreksi file ini.", "Ganti file")) return;
      releaseEntry(before);
      entries[entries.indexOf(before)] = after;
      if (activeId === before.id) activeId = after.id;
    } finally {
      inspection = false;
      render();
    }
  }

  function makeCard(entry) {
    const item = element("li", "ocr-file-row");
    const selectDoc = element("input");
    selectDoc.type = "checkbox";
    selectDoc.setAttribute("aria-label", `Pilih ${entry.file.name} untuk OCR`);
    const view = makeButton("", null, "ocr-file-open");
    view.setAttribute("aria-label", `Buka ${entry.file.name}`);
    const surface = element("span", "thumbnail-image ocr-file-thumb");
    const [, labels] = fileLabels(entry.file.name, "");
    const info = labels.querySelector(".file-meta");
    const state = element("span", "status-pill");
    labels.append(state);
    view.append(surface, labels);
    const changeFile = makeButton(`Ganti ${entry.file.name}`, "reset", "icon-button");
    const removeFile = makeButton(`Hapus ${entry.file.name} dari OCR`, "close", "icon-button");
    const retry = makeButton(`Coba lagi ${entry.file.name}`, "redo", "icon-button");
    const actions = element("div", "ocr-file-actions");
    actions.append(changeFile, removeFile, retry);
    const message = element("p", "inline-message");
    item.append(selectDoc, view, actions, message);
    let previousFormat;
    let releaseThumb;

    selectDoc.addEventListener("change", () => { entry.selected = selectDoc.checked; render(); });
    view.addEventListener("click", () => { activeId = entry.id; render(); });
    changeFile.addEventListener("click", () => { replaceEntry = entry; replacement.click(); });
    removeFile.addEventListener("click", () => void remove(entry));
    retry.addEventListener("click", () => void start({ unfinished: true, only: entry }));

    return {
      item,
      dispose() { releaseThumb?.(); releaseThumb = undefined; previousFormat = undefined; },
      update() {
        if (previousFormat !== entry.format) {
          releaseThumb?.();
          releaseThumb = mountDocumentThumbnail(surface, entry);
          previousFormat = entry.format;
        }
        selectDoc.checked = entry.selected;
        selectDoc.disabled = locked() || !entry.pageCount;
        view.setAttribute("aria-current", String(activeId === entry.id));
        changeFile.disabled = removeFile.disabled = locked();
        retry.hidden = !entry.pageCount || !["failed", "partial", "canceled"].includes(entry.state);
        retry.disabled = locked() || Boolean(blockedModel);
        const format = entry.format?.toUpperCase() ?? "";
        const inspected = entry.format === "pdf" && entry.pageTypes.size && entry.pageTypes.size < entry.pageCount ? ` · ${entry.pageTypes.size} diperiksa` : "";
        info.textContent = [format, formatSize(entry.file.size), entry.pageCount ? `${entry.pageCount} halaman` : "", classification(entry)].filter(Boolean).join(" · ") + inspected;
        state.textContent = phases[entry.state];
        state.dataset.state = entry.state;
        const selectionError = entry.pageCount ? selectedPages(entry).error : "";
        const failure = entry.failures.get(entry.page) ?? entry.failures.values().next().value;
        setMessage(message, entry.error || (entry.selected ? selectionError : "") || failure || "");
      },
    };
  }

  function renderCards() {
    const ids = new Set(active ? entries.map(entry => entry.id) : []);
    for (const [id, card] of cards) {
      if (!ids.has(id)) { card.dispose(); card.item.remove(); cards.delete(id); }
    }
    if (!active) return;
    for (const [index, entry] of entries.entries()) {
      const card = cards.get(entry.id) ?? makeCard(entry);
      cards.set(entry.id, card);
      if (list.children[index] !== card.item) list.insertBefore(card.item, list.children[index] ?? null);
      card.update();
    }
  }

  function tasksFor({ all = false, unfinished = false, only } = {}) {
    return entries.flatMap(entry => {
      if (!(all || entry.selected || only === entry) || (only && entry !== only)) return [];
      const chosen = selectedPages(entry);
      const pages = chosen.pages.filter(number => !unfinished || !entry.results.has(number) || entry.failures.has(number));
      return pages.length ? [{ entry, pages }] : [];
    });
  }

  const stageLabels = {
    detect: "Memeriksa teks digital", render: "Merender halaman", prepare: "Menyiapkan gambar OCR", recognition: "Mengenali teks", page: "Menyiapkan hasil halaman",
  };

  function report(update) {
    const pageChanged = running?.entry !== update.entry || running?.number !== update.number;
    running = update;
    if (update.stage === "model-error") blockedModel = update.message;
    if (!active) return;
    const prefix = `Dokumen ${update.documentNumber} dari ${update.documentTotal} · Halaman ${update.number} / ${update.entry.pageCount}`;
    const details = update.stage === "model" ? `Memuat model bahasa ${update.language}` : update.stage === "model-error" ? update.message : stageLabels[update.stage];
    processingMessage.textContent = `${prefix}. ${details ? `${details}. ` : ""}${update.completed} dari ${update.total} halaman diperiksa · ${update.succeeded} dokumen selesai · ${update.failed} dokumen bermasalah.`;
    progress.max = update.total;
    progress.value = update.completed;
    if (pageChanged) renderWorkspace();
    stageProgress.hidden = !["model", "recognition", "render", "prepare"].includes(update.stage);
    if (Number.isFinite(update.value)) { stageProgress.max = 1; stageProgress.value = update.value; }
    else stageProgress.removeAttribute("value");
  }

  async function start(options = {}, retryModel = false) {
    if (locked() || (blockedModel && !retryModel && modeInput.value !== "digital")) return;
    const tasks = tasksFor(options);
    if (!tasks.length) return;
    if (tasks.some(({ entry, pages }) => pages.some(number => entry.unsavedText.has(number) || entry.unsavedWords.has(number) || entry.unsavedVisual.has(number))) &&
      !await confirmDiscard("Memproses ulang dapat mengganti koreksi pada halaman yang dipilih.", "Mulai OCR")) return;
    blockedModel = "";
    batch = undefined;
    running = undefined;
    job = new AbortController();
    for (const { entry } of tasks) entry.state = "pending";
    const configured = settings();
    render();
    try {
      batch = await runOcrQueue(tasks, configured, job.signal, {
        onProgress: report,
        onPage(entry, number, result) {
          if (result.error) entry.failures.set(number, result.error);
          else {
            entry.failures.delete(number);
            result.visualReview = retainVisualEdits(entry, entry.results.get(number), result);
            entry.results.set(number, result);
            entry.textRevision += 1;
            entry.pdfRevision += 1;
            entry.unsavedText.delete(number);
            entry.unsavedWords.delete(number);
            if (result.visualReview) markVisualChange(entry, number);
            if (result.originalText) entry.unexported.add(number);
            else entry.unexported.delete(number);
          }
          render();
        },
        onDocument(entry, state) { entry.state = state; render(); },
      });
    } catch {
      batch = { error: "Sebagian proses berhenti. Hasil halaman yang selesai masih tersedia." };
    } finally {
      job = undefined;
      running = undefined;
      render();
    }
  }

  function renderWorkspace(follow = false) {
    const entry = readyEntry();
    workspace.update({ entry, page: entry?.page ?? 0, settings: settings(), pages: entry ? selectedPages(entry).pages : [], scope: scopeInput.value,
      busy: locked(), textLayout, runningPage: running && running.entry === entry ? running.number : undefined }, follow);
  }

  function renderSummary() {
    const processed = entries.flatMap(entry => orderedResults(entry).map(([, page]) => page));
    const panel = at("[data-summary]");
    panel.hidden = !batch && !processed.length;
    if (panel.hidden) return;
    const values = recognitionStats(processed, textLayout);
    const completion = at(".ocr-completion");
    let message = "OCR berhasil diselesaikan";
    if (batch?.errors) message = batch.completed === batch.errors ? "OCR gagal. Periksa pesan galat pada halaman." : "OCR selesai sebagian. Periksa halaman yang gagal.";
    if (batch?.canceled) message = "OCR dibatalkan. Hasil yang selesai tetap tersedia.";
    completion.textContent = job ? "Hasil sementara" : batch?.error ?? message;
    const metrics = [
      ["Dokumen selesai", entries.filter(entry => entry.state === "done").length], ["Halaman selesai", processed.length],
      ["Kata", values.words], ["Karakter", values.characters],
      ["Waktu pemrosesan", `${(values.duration / 1000).toLocaleString("id-ID", { maximumFractionDigits: 1 })} dtk`],
      ["Keyakinan OCR", values.confidence === null ? "Belum tersedia" : `${Math.round(values.confidence)}%`],
    ];
    at(".ocr-metrics").replaceChildren(...metrics.map(([label, value]) => {
      const item = element("div");
      item.append(element("dt", "", label), element("dd", "", value));
      return item;
    }));
    const failed = entries.reduce((total, entry) => total + entry.failures.size, 0);
    const skipped = batch?.total && batch.canceled ? batch.total - batch.completed : 0;
    at("[data-review]").textContent = `${values.review} halaman perlu ditinjau · ${failed} gagal${skipped ? ` · ${skipped} belum dikerjakan` : ""}`;
  }

  function render() {
    if (!active) return;
    const busy = locked();
    const entry = readyEntry();
    const count = entries.length;
    at("[data-count]").textContent = `${count} file`;
    at("[data-empty]").hidden = count > 0;
    at("[data-more]").hidden = !count;
    input.disabled = replacement.disabled = busy;
    for (const name of ["choose", "add", "clear"]) at(`[data-${name}]`).disabled = busy;
    for (const button of pasteButtons) button.disabled = busy || Boolean(clipboardRead);
    fieldset.disabled = busy;
    langInput.disabled = presetInput.disabled = modeInput.value === "digital";
    for (const control of at("[data-advanced]").querySelectorAll("input, select")) control.disabled = modeInput.value === "digital";
    at("[data-range-row]").hidden = scopeInput.value !== "range";
    at("[data-pick-row]").hidden = scopeInput.value !== "picks";
    at("[data-pick-all]").disabled = !entry || entry.picks.size === entry.pageCount;
    at("[data-pick-none]").disabled = !entry?.picks.size;
    fileRangeInput.disabled = !entry;
    if (fileRangeInput.value !== (entry?.range ?? "")) fileRangeInput.value = entry?.range ?? "";
    at("[data-preset-hint]").textContent = quality[presetInput.value].hint;
    at("[data-mode-hint]").textContent = {
      auto: "Perkiraan per halaman memilih antara teks digital dan OCR.",
      force: "Kenali ulang semua halaman yang dipilih. Halaman dengan teks lama mungkin perlu rekonstruksi saat diekspor.",
      digital: "Ambil teks yang sudah tertanam di PDF. Halaman scan tanpa lapisan teks akan kosong.",
    }[modeInput.value];
    const tasks = tasksFor();
    const canRun = !busy && (!blockedModel || modeInput.value === "digital");
    startButton.disabled = !canRun || !tasks.length;
    at("[data-all-docs]").hidden = !entries.some(file => file.pageCount && !file.selected);
    at("[data-all-docs]").disabled = !canRun || !tasksFor({ all: true }).length;
    const remaining = tasksFor({ unfinished: true });
    at("[data-retry]").hidden = !batch || !remaining.length || (!batch.canceled && !batch.errors);
    at("[data-retry]").disabled = !canRun;
    at("[data-retry-model]").hidden = !blockedModel || modeInput.value === "digital";
    at("[data-retry-model]").disabled = busy || !tasks.length;
    at("[data-stop]").hidden = !job;
    const sourceSize = entries.reduce((total, file) => total + file.file.size, 0);
    const large = entries.some(file => file.pageCount >= 60 || file.width * file.height > 18000000) || sourceSize > 75 * 1024 ** 2;
    setMessage(at("[data-large]"), large ? "Untuk dokumen besar, gunakan rentang yang lebih pendek atau preset Cepat agar sesuai dengan memori perangkat." : "");
    progress.hidden = !job;
    if (job && running) report(running);
    else {
      stageProgress.hidden = true;
      if (job) {
        progress.removeAttribute("value");
        processingMessage.textContent = "Menyiapkan antrean OCR…";
      } else if (inspection) processingMessage.textContent = "Memeriksa file yang dipilih…";
      else if (clipboardRead) processingMessage.textContent = "Membaca clipboard…";
      else if (blockedModel && modeInput.value !== "digital") processingMessage.textContent = blockedModel;
      else if (tasks.length) {
        const pages = tasks.reduce((total, task) => total + task.pages.length, 0);
        processingMessage.textContent = `${tasks.length} dokumen dan ${pages} halaman dipilih.`;
      } else processingMessage.textContent = count ? "Pilih dokumen dan halaman yang valid." : "Belum ada dokumen.";
    }
    renderCards();
    renderWorkspace();
    renderSummary();
    exportsUi.render();
  }

  bindPdfPicker({ zone: at("[data-drop]"), input, buttons: [at("[data-choose]"), at("[data-add]")], onFiles: receive, isLocked: locked });
  for (const button of pasteButtons) button.addEventListener("click", () => void pasteFromClipboard());
  replacement.addEventListener("change", () => {
    const [file] = replacement.files;
    replacement.value = "";
    void replace(file);
  });
  at("[data-clear]").addEventListener("click", () => void clearAll());
  startButton.addEventListener("click", () => void start());
  at("[data-all-docs]").addEventListener("click", () => void start({ all: true }));
  at("[data-retry]").addEventListener("click", () => void start({ unfinished: true }));
  at("[data-retry-model]").addEventListener("click", () => void start(remainingForRetry(), true));
  function remainingForRetry() { return tasksFor({ unfinished: true }).length ? { unfinished: true } : {}; }
  at("[data-stop]").addEventListener("click", () => job?.abort());
  at("[data-pick-all]").addEventListener("click", () => {
    const entry = readyEntry();
    entry.picks = new Set(Array.from({ length: entry.pageCount }, (_, index) => index + 1));
    entry.picksVersion += 1;
    render();
  });
  at("[data-pick-none]").addEventListener("click", () => {
    const entry = readyEntry();
    entry.picks.clear();
    entry.picksVersion += 1;
    render();
  });
  fieldset.addEventListener("input", event => {
    if (event.target === fileRangeInput && readyEntry()) readyEntry().range = fileRangeInput.value;
    if (event.target === langInput || event.target === modeInput) blockedModel = "";
    render();
  });

  return {
    receive,
    busy: locked,
    dirty: () => inspection || Boolean(job) || exportsUi.busy() || entries.some(hasDraft),
    activate(value) {
      active = value;
      workspace.activate(value);
      if (active) {
        document.addEventListener("paste", onPaste);
        render();
      } else {
        document.removeEventListener("paste", onPaste);
        clipboardRead = undefined;
        renderCards();
        exportsUi.deactivate();
      }
    },
  };
}
