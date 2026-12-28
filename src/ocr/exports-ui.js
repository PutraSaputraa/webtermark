import { glyph, mountTransfers, panelTitle, setMessage } from "../tool-ui.js";
import { createSearchable, txtOutput, zipOutputs } from "./export-client.js";
import { documentText, orderedResults, uniqueNames } from "./model.js";
import { hasVisualEdits } from "./visual-edit.js";

export function mountExports(host, { getEntry, getEntries, selection, getTextLayout, blocked, onState, onNew, onTransfer }) {
  host.innerHTML = `<div class="panel-heading">${panelTitle("download", "Ekspor hasil OCR")}</div>
    <div class="tool-panel-body ocr-exports-body">
      <p class="status-text" data-export-doc></p>
      <div class="toolbar-actions ocr-export-actions">
        <a class="button secondary" href="#" data-txt>${glyph("download")} Unduh TXT</a>
        <button class="button primary" type="button" data-pdf>${glyph("file")} Unduh Searchable PDF</button>
        <a class="button primary" data-pdf-link hidden>${glyph("download")} Unduh Searchable PDF</a>
        <button class="button primary" type="button" data-visual-pdf hidden>${glyph("file")} Unduh PDF dengan Perubahan</button>
        <a class="button primary" data-visual-link hidden>${glyph("download")} Unduh PDF dengan Perubahan</a>
      </div>
      <details class="ocr-disclosure">
        <summary>Pengaturan ekspor</summary>
        <div class="ocr-export-settings">
          <div class="field"><label for="ocr-txt-source">Isi TXT</label><select id="ocr-txt-source"><option value="edited">Teks dari tab Hasil Teks</option><option value="original">Hasil OCR awal</option></select></div>
          <div class="ocr-check-pair">
            <label class="ocr-check"><input type="checkbox" data-page-numbers> Sertakan nomor halaman pada TXT</label>
            <label class="ocr-check"><input type="checkbox" data-delimiters> Pisahkan halaman TXT dengan garis</label>
          </div>
          <label class="ocr-check"><input type="checkbox" data-selected-only> Ekspor PDF hanya dari halaman terpilih</label>
          <label class="ocr-check"><input type="checkbox" data-reconstruct> Rekonstruksi gambar untuk halaman Paksa OCR yang sudah memiliki teks</label>
          <p class="field-hint">Rekonstruksi mengubah tampilan halaman menjadi gambar dan mengganti lapisan teks lama. Perubahan PDF dapat membatalkan tanda tangan digital.</p>
          <div class="field"><label for="ocr-image-size">Ukuran halaman untuk sumber gambar</label><select id="ocr-image-size"><option value="image">Proporsi gambar asli</option><option value="portrait">A4 potret</option><option value="landscape">A4 lanskap</option><option value="fit">Sesuaikan ke halaman A4</option></select></div>
        </div>
      </details>
      <div class="ocr-zip-controls toolbar-actions">
        <label class="ocr-compact-field">Isi ZIP <select data-zip-kind aria-label="Isi ZIP"><option value="txt">TXT</option><option value="pdf">Searchable PDF</option></select></label>
        <button type="button" class="button secondary" data-zip>${glyph("files")} Siapkan ZIP</button>
        <a class="button primary" data-zip-link hidden>${glyph("download")} Unduh semua ZIP</a>
      </div>
      <p class="status-text" role="status" data-export-state hidden></p>
      <progress aria-label="Progres ekspor" data-export-progress hidden></progress>
      <button type="button" class="button secondary" data-export-stop hidden>Batalkan ekspor</button>
      <p class="inline-message upload-errors" role="alert" data-export-error hidden></p>
      <p class="information-note upload-errors" data-export-notice hidden></p>
      <div data-transfers></div>
      <button type="button" class="button subtle" data-new>Proses dokumen lain</button>
    </div>`;

  const at = selector => host.querySelector(selector);
  const txt = at("[data-txt]");
  const pdf = at("[data-pdf]");
  const pdfLink = at("[data-pdf-link]");
  const visualPdf = at("[data-visual-pdf]");
  const visualLink = at("[data-visual-link]");
  const zip = at("[data-zip]");
  const zipLink = at("[data-zip-link]");
  const zipKind = at("[data-zip-kind]");
  const progress = at("[data-export-progress]");
  const state = at("[data-export-state]");
  const error = at("[data-export-error]");
  const notice = at("[data-export-notice]");
  const stop = at("[data-export-stop]");
  const controls = [...at(".ocr-export-settings").querySelectorAll("input, select"), zipKind];
  const transfers = mountTransfers(at("[data-transfers]"), "ocr", onTransfer);
  const pdfs = new Map();
  const visualPdfs = new Map();
  const hrefs = new Map();
  let packed;
  let controller;

  const txtSettings = () => ({
    original: at("#ocr-txt-source").value === "original",
    layout: getTextLayout(),
    pageNumbers: at("[data-page-numbers]").checked,
    separators: at("[data-delimiters]").checked,
  });

  const pdfSettings = () => ({
    only: at("[data-selected-only]").checked,
    reconstruct: at("[data-reconstruct]").checked,
    imageSize: at("#ocr-image-size").value,
  });

  const hasResults = entry => entry?.results.size && orderedResults(entry).length > 0;
  const textReady = entry => hasResults(entry) && documentText(entry, txtSettings()).trim();
  const pdfReady = entry => hasResults(entry) && orderedResults(entry).some(([, result]) => result.words.some(word => (word.edited ?? word.text).trim()));
  const visualReady = entry => entry?.format === "pdf" && [...entry.results.values()].some(hasVisualEdits);
  const allPages = entry => Array.from({ length: entry.pageCount }, (_, index) => index + 1);
  const key = (entry, options = pdfSettings()) => JSON.stringify([entry.pdfRevision, options, options.only ? selection(entry).pages : null]);
  const visualKey = entry => `${entry.pdfRevision}:${entry.visualRevision}`;
  const packKey = () => JSON.stringify([zipKind.value, txtSettings(), getEntries().map(entry => [entry.id, entry.textRevision, key(entry)])]);

  function linkTo(anchor, output) {
    const previous = hrefs.get(anchor);
    if (previous?.blob === output?.blob) return;
    if (previous) {
      URL.revokeObjectURL(previous.url);
      hrefs.delete(anchor);
    }
    if (!output) {
      anchor.removeAttribute("href");
      anchor.hidden = true;
      return;
    }
    const url = URL.createObjectURL(output.blob);
    hrefs.set(anchor, { blob: output.blob, url });
    anchor.href = url;
    anchor.download = output.name;
    anchor.hidden = false;
  }

  function markExported(entry, pages = entry.results.keys(), edits) {
    for (const number of pages) {
      entry.unexported.delete(number);
      edits?.delete(number);
    }
  }

  function markPdfExported(entry) {
    markExported(entry, pdfSettings().only ? selection(entry).pages : undefined, entry.unsavedWords);
  }

  function bindTempLink(event, anchor, entry, page) {
    if (!entry || !textReady(entry)) { event.preventDefault(); return; }
    const options = txtSettings();
    linkTo(anchor, txtOutput(entry, { ...options, page }));
    markExported(entry, page ? [page] : undefined, options.original ? undefined : entry.unsavedText);
  }

  function dropPacked() {
    packed = undefined;
    linkTo(zipLink);
  }

  function render() {
    const entry = getEntry();
    const any = getEntries().some(hasResults);
    const working = blocked() || Boolean(controller);
    const confirmed = entry && pdfs.get(entry.id);
    const cached = confirmed?.key === (entry && key(entry)) ? confirmed?.output : undefined;
    const edited = entry && visualPdfs.get(entry.id);
    const cachedVisual = edited?.key === (entry && visualKey(entry)) ? edited?.output : undefined;
    const prepared = packed?.key === packKey() ? packed?.output : undefined;
    const transferable = getEntries().flatMap(file => {
      const ready = pdfs.get(file.id);
      return ready?.key === key(file) ? [ready.output] : [];
    });
    for (const [id, item] of pdfs) {
      if (!getEntries().some(file => file.id === id && item.key === key(file))) pdfs.delete(id);
    }
    for (const [id, item] of visualPdfs) {
      if (!getEntries().some(file => file.id === id && item.key === visualKey(file))) visualPdfs.delete(id);
    }
    if (!prepared && packed) dropPacked();
    host.hidden = !any && !controller;
    at("[data-export-doc]").textContent = entry ? `Dokumen aktif ${entry.file.name}` : "Pilih dokumen untuk mengunduh hasilnya.";
    txt.hidden = !textReady(entry);
    pdf.disabled = working || !pdfReady(entry);
    pdf.hidden = Boolean(cached);
    linkTo(pdfLink, cached);
    visualPdf.hidden = !visualReady(entry) || Boolean(cachedVisual);
    visualPdf.disabled = working;
    linkTo(visualLink, cachedVisual);
    linkTo(zipLink, prepared);
    zip.disabled = working || !getEntries().some(zipKind.value === "txt" ? textReady : pdfReady);
    zip.hidden = Boolean(prepared);
    stop.hidden = !controller;
    progress.hidden = !controller;
    controls.forEach(input => { input.disabled = working; });
    at("[data-new]").disabled = working;
    transfers(uniqueNames(transferable));
  }

  function report(message, completed, total) {
    setMessage(state, message);
    if (Number.isFinite(completed) && total) {
      progress.max = total;
      progress.value = completed;
    } else progress.removeAttribute("value");
  }

  async function getPdf(entry, options, signal) {
    const cacheKey = key(entry, options);
    if (pdfs.get(entry.id)?.key === cacheKey) return pdfs.get(entry.id).output;
    const chosen = options.only ? selection(entry) : { pages: allPages(entry) };
    if (chosen.error) throw new Error(chosen.error);
    const output = await createSearchable(entry, chosen.pages, options, signal, report);
    pdfs.set(entry.id, { key: cacheKey, output });
    return output;
  }

  async function run(action) {
    if (controller || blocked()) return;
    controller = new AbortController();
    setMessage(error);
    setMessage(notice);
    report("Menyiapkan ekspor…");
    onState();
    try { await action(controller.signal); }
    catch (failure) {
      if (controller.signal.aborted) setMessage(state, "Ekspor dibatalkan.");
      else { setMessage(state); setMessage(error, failure.message); }
    } finally {
      controller = undefined;
      onState();
    }
  }

  txt.addEventListener("click", event => bindTempLink(event, txt, getEntry()));
  pdf.addEventListener("click", () => void run(async signal => {
    const entry = getEntry();
    const output = await getPdf(entry, pdfSettings(), signal);
    setMessage(state, `PDF siap diunduh. Lapisan teks pada ${output.checks.length} halaman telah diverifikasi.`);
    setMessage(notice, output.notices.join("\n"));
  }));
  pdfLink.addEventListener("click", () => {
    const entry = getEntry();
    if (entry) markPdfExported(entry);
  });
  visualPdf.addEventListener("click", () => void run(async signal => {
    const entry = getEntry();
    if (!visualReady(entry)) return;
    const output = await createSearchable(entry, allPages(entry), { visual: true }, signal, report);
    visualPdfs.set(entry.id, { key: visualKey(entry), output });
    setMessage(state, `PDF dengan perubahan siap diunduh. Lapisan teks pada ${output.checks.length} halaman telah diverifikasi.`);
    setMessage(notice, output.notices.join("\n"));
    if (entry === getEntry()) {
      linkTo(visualLink, output);
      visualLink.click();
    }
  }));
  visualLink.addEventListener("click", () => {
    const entry = getEntry();
    const output = entry && visualPdfs.get(entry.id)?.output;
    if (!output) return;
    markExported(entry, output.checks.map(check => check.number));
    entry.unsavedVisual.clear();
  });
  zip.addEventListener("click", () => void run(async signal => {
    const asPdf = zipKind.value === "pdf";
    const entries = getEntries().filter(asPdf ? pdfReady : textReady);
    const outputs = [];
    const contributors = [];
    const failures = [];
    const messages = [];
    const options = pdfSettings();
    const txtOptions = txtSettings();
    for (const entry of entries) {
      signal.throwIfAborted();
      try {
        const output = asPdf ? await getPdf(entry, options, signal) : txtOutput(entry, txtOptions);
        outputs.push(output);
        contributors.push(entry);
        for (const warning of output.notices ?? []) messages.push(`${entry.file.name}: ${warning}`);
      } catch (failure) {
        signal.throwIfAborted();
        failures.push(`${entry.file.name}: ${failure.message}`);
      }
    }
    if (!outputs.length) throw new Error(failures.join("\n") || "Belum ada hasil untuk dibuat ZIP.");
    const blob = await zipOutputs(outputs, signal, report);
    packed = { contributors, asPdf, original: txtOptions.original, key: packKey(), output: { blob, name: `webtermark-ocr-${asPdf ? "pdf" : "txt"}.zip` } };
    setMessage(state, `${outputs.length} file siap diunduh dalam ZIP.`);
    setMessage(error, failures.join("\n"));
    setMessage(notice, messages.join("\n"));
  }));
  zipLink.addEventListener("click", () => {
    for (const entry of packed?.contributors ?? []) {
      if (packed.asPdf) markPdfExported(entry);
      else markExported(entry, undefined, packed.original ? undefined : entry.unsavedText);
    }
  });
  stop.addEventListener("click", () => controller?.abort());
  controls.forEach(input => input.addEventListener("change", () => {
    dropPacked();
    setMessage(state);
    setMessage(notice);
    setMessage(error);
    render();
  }));
  at("[data-new]").addEventListener("click", () => void onNew());

  return {
    render,
    busy: () => Boolean(controller),
    downloadPage(event, anchor, page) { bindTempLink(event, anchor, getEntry(), page); },
    forget(entry) { pdfs.delete(entry.id); visualPdfs.delete(entry.id); dropPacked(); linkTo(txt); },
    deactivate() {
      for (const { url } of hrefs.values()) URL.revokeObjectURL(url);
      hrefs.clear();
      pdfLink.removeAttribute("href");
      visualLink.removeAttribute("href");
      visualLink.hidden = true;
      zipLink.removeAttribute("href");
      txt.href = "#";
    },
  };
}
