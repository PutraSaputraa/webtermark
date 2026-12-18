import { createPageCard, createPageGrid } from "./page-grid.js";
import { pdfStem, splitPlan } from "./pdf-plan.js";
import { openPdfPreview } from "./pdf-preview.js";
import { forgetThumbnails, mountThumbnail } from "./pdf-renderer.js";
import { confirmPageExport, createSingleSource, element, glyph, makeButton, mountOperation, mountResults, pageHeading, panelTitle, setMessage } from "./tool-ui.js";

export function mountSplit(root, onTransfer) {
  root.innerHTML = `${pageHeading("split", "Pisahkan", "PDF", "Pisahkan dokumen PDF menjadi beberapa file sesuai halaman yang kamu inginkan.")}
    <div class="workspace split-workspace">
      <div class="controls-column">
        <section data-upload aria-label="Pilih dokumen untuk dipisahkan"></section>
        <section class="panel" aria-label="Pengaturan pemisahan">
          <div class="panel-heading">${panelTitle("scissors", "Atur pemisahan")}</div>
          <fieldset class="settings" aria-label="Pengaturan pemisahan">
            <div class="field">
              <label for="split-mode">Metode pemisahan</label>
              <select id="split-mode">
                <option value="ranges">Rentang halaman</option><option value="each">Setiap halaman</option>
                <option value="fixed">Jumlah halaman tetap</option><option value="picks">Pilih halaman</option>
              </select>
              <p data-mode-help class="field-hint"></p>
            </div>
            <div class="split-ranges" data-ranges>
              <div data-range-rows class="range-rows"></div>
              <button type="button" class="button secondary" data-add-range>${glyph("plus")} Tambah rentang</button>
            </div>
            <div class="field" data-fixed hidden>
              <label for="split-chunk">Halaman per file</label>
              <input type="number" id="split-chunk" min="1" inputmode="numeric" step="1" value="5" aria-describedby="split-configuration-error">
            </div>
            <div class="toolbar-actions" data-picks hidden>
              <button type="button" class="button secondary" data-all>Pilih semua halaman</button>
              <button type="button" class="button subtle" data-none>Batal pilih</button>
            </div>
            <p class="inline-message" id="split-configuration-error" role="alert" hidden></p>
            <p class="information-note" data-overlap role="status" hidden></p>
          </fieldset>
        </section>
      </div>
      <div class="tool-stack">
        <section class="panel split-pages" aria-label="Halaman dokumen untuk Split">
          <div class="panel-heading">${panelTitle("grid", "Halaman dokumen")}<span class="file-count" data-total>0 halaman</span></div>
          <div class="tool-empty" data-empty><span class="heading-icon">${glyph("file")}</span><p>Pilih PDF untuk melihat halaman yang akan dipisahkan.</p></div>
          <div class="tool-panel-body" data-work hidden>
            <div class="split-preview-strip">
              <button type="button" class="thumbnail-button split-preview-button" data-enlarge aria-label="Perbesar pratinjau halaman"><span class="thumbnail-image" data-preview-image></span></button>
              <div class="split-preview-tools">
                <h3>Pratinjau halaman</h3>
                <div class="page-nav" aria-label="Navigasi pratinjau" role="group">
                  <button type="button" class="icon-button" data-prev aria-label="Halaman pratinjau sebelumnya">${glyph("chevron-left")}</button>
                  <span data-current role="status"></span>
                  <button type="button" class="icon-button" data-next aria-label="Halaman pratinjau berikutnya">${glyph("chevron-right")}</button>
                </div>
                <button type="button" class="button subtle" data-open>${glyph("eye")} Perbesar</button>
              </div>
            </div>
            <div class="split-grid" data-grid></div>
          </div>
          <div class="tool-panel-body split-export">
            <p data-estimate class="split-estimate" role="status"></p>
            <div data-operation></div>
          </div>
        </section>
        <section data-results hidden aria-label="Hasil Split"></section>
      </div>
    </div>`;

  const at = selector => root.querySelector(selector);
  const paperPanel = at(".split-pages");
  const fieldset = at("fieldset");
  const mode = at("#split-mode");
  const chunk = at("#split-chunk");
  const rangeRows = at("[data-range-rows]");
  const previous = at("[data-prev]");
  const next = at("[data-next]");
  const chosen = new Set();
  let ranges = [];
  let pages = [];
  let nextRange = 0;
  let current = 1;
  let active = false;
  let disposePreview;
  let saved = "";
  let plan = { coverage: [] };

  const instructions = {
    ranges: "Setiap rentang menjadi satu file PDF.",
    each: "Setiap halaman menjadi satu file PDF.",
    fixed: "Kelompokkan halaman sesuai jumlah yang kamu tentukan.",
    picks: "Centang halaman yang ingin disimpan dalam satu PDF.",
  };

  const grid = createPageGrid(at("[data-grid]"), () => createPageCard({
    onSelect(page, checked) {
      if (checked) chosen.add(page.number);
      else chosen.delete(page.number);
      choosePage(page.number);
      updateSettings();
    },
    onPreview(page) { choosePage(page.number); },
  }), page => {
    const count = plan.coverage[page.number] || 0;
    let group = 0;
    if (count && mode.value === "ranges") group = plan.groups.findIndex(range => page.number >= range.first && page.number <= range.last) + 1;
    if (count && mode.value === "fixed") group = Math.ceil(page.number / Number(chunk.value));
    return {
      ...page,
      file: source.entry.file,
      selected: count > 0,
      canSelect: mode.value === "picks",
      current: page.number === current,
      badge: count > 1 ? `${count} bagian` : group ? `Bagian ${group}` : count ? "Dipilih" : "",
      tone: group ? String((group - 1) % 3 + 1) : "",
    };
  });

  const results = mountResults(at("[data-results]"), {
    tool: "split", onTransfer, onReset: () => source.clear(), zipName: () => `${pdfStem(source.entry.file.name)}-split.zip`,
  });
  const operation = mountOperation(at("[data-operation]"), {
    label: "Pisahkan PDF",
    symbol: "scissors",
    async onRun() {
      if (!source.entry || plan.error) return;
      const { file, hasSignatures } = source.entry;
      if (!await confirmPageExport({ hasSignatures, replacesPending: results.hasPending(), label: "Pisahkan PDF" })) return;
      void operation.start({ type: "split", file, settings: settings(), allowUnsignedCopy: hasSignatures });
    },
    onBusy: render,
    onResults(outputs) { saved = signature(); results.show(outputs, { reveal: active }); },
  });

  const dirty = () => Boolean(source.entry && (signature() !== saved || results.hasPending()));
  const source = createSingleSource(at("[data-upload]"), {
    busy: () => operation.busy,
    dirty,
    onLoading: render,
    onChange(entry, previousEntry) {
      disposePreview?.();
      disposePreview = undefined;
      if (previousEntry) forgetThumbnails(previousEntry.file);
      const total = entry?.pageCount ?? 0;
      current = 1;
      pages = Array.from({ length: total }, (_, index) => ({ id: String(index + 1), number: index + 1, rotation: 0 }));
      ranges = total ? [{ id: ++nextRange, first: "1", last: String(Math.min(total, 5)) }] : [];
      chosen.clear();
      mode.value = "ranges";
      chunk.max = Math.max(1, total);
      chunk.value = Math.min(5, Math.max(1, total));
      saved = signature();
      results.clear();
      operation.resetStatus();
      renderRanges();
      render(true);
      renderPreview();
    },
  });

  function settings() {
    return { mode: mode.value, ranges, chunk: chunk.value, selected: [...chosen] };
  }

  function signature() {
    return JSON.stringify({ ...settings(), selected: [...chosen].sort((a, b) => a - b) });
  }

  function renderRanges() {
    rangeRows.replaceChildren();
    ranges.forEach((range, index) => {
      const row = element("div", "range-row");
      const label = element("span", "range-name", `Rentang ${index + 1}`);
      const rowError = element("p", "inline-message");
      rowError.id = `split-range-error-${range.id}`;
      rowError.hidden = true;
      rowError.setAttribute("role", "alert");
      const fields = [
        ["first", "Dari"],
        ["last", "Sampai"],
      ].map(([key, title]) => {
        const field = element("div", "field");
        const input = element("input");
        input.type = "number";
        input.id = `split-${key}-${range.id}`;
        input.min = 1;
        input.max = pages.length;
        input.step = 1;
        input.inputMode = "numeric";
        input.value = range[key];
        input.setAttribute("aria-describedby", rowError.id);
        const inputLabel = element("label", "", title);
        inputLabel.htmlFor = input.id;
        input.addEventListener("input", () => { range[key] = input.value; updateSettings(); });
        field.append(inputLabel, input);
        return field;
      });
      const remove = makeButton(`Hapus rentang ${index + 1}`, "trash", "icon-button");
      remove.addEventListener("click", () => {
        ranges = ranges.filter(candidate => candidate.id !== range.id);
        renderRanges();
        updateSettings();
        at("[data-add-range]").focus();
      });
      row.append(label, ...fields, remove, rowError);
      rangeRows.append(row);
    });
  }

  function render(resetWindow = false) {
    const locked = operation.busy || source.loading;
    const total = pages.length;
    source.render();
    fieldset.disabled = locked || !total;
    at("[data-work]").hidden = !total;
    at("[data-work]").inert = locked;
    paperPanel.querySelector("[data-empty]").hidden = Boolean(total);
    at("[data-total]").textContent = `${total} halaman`;
    at("[data-mode-help]").textContent = instructions[mode.value];
    at("[data-ranges]").hidden = mode.value !== "ranges";
    at("[data-fixed]").hidden = mode.value !== "fixed";
    at("[data-picks]").hidden = mode.value !== "picks";
    at("[data-all]").disabled = chosen.size === total;
    at("[data-none]").disabled = !chosen.size;
    plan = total ? splitPlan(settings(), total) : { groups: [], coverage: [], selectedCount: 0, rowErrors: [], error: "" };
    for (const [index, row] of [...rangeRows.children].entries()) {
      const error = mode.value === "ranges" ? plan.rowErrors[index] : "";
      setMessage(row.querySelector(".inline-message"), error);
      for (const input of row.querySelectorAll("input")) input.setAttribute("aria-invalid", String(Boolean(error)));
    }
    chunk.setAttribute("aria-invalid", String(mode.value === "fixed" && Boolean(plan.error)));
    setMessage(at("#split-configuration-error"), mode.value === "picks" ? "" : plan.error);
    setMessage(at("[data-overlap]"), plan.overlaps ? "Rentang bertumpang tindih. Halaman yang sama akan muncul di beberapa file hasil." : "");
    at("[data-estimate]").textContent = `${plan.selectedCount} halaman dipilih · ${plan.error ? 0 : plan.groups.length} file keluaran`;
    operation.ready(!locked && total > 0 && !plan.error, total ? (mode.value === "picks" ? plan.error : "") : "Pilih PDF untuk mulai.");
    grid.set(pages, { reset: resetWindow === true });
  }

  function renderPreview() {
    disposePreview?.();
    disposePreview = undefined;
    if (!active || !source.entry) return;
    const total = source.entry.pageCount;
    previous.disabled = current <= 1;
    next.disabled = current >= total;
    paperPanel.querySelector("[data-current]").textContent = `${current} / ${total}`;
    at("[data-enlarge]").setAttribute("aria-label", `Perbesar pratinjau halaman ${current}`);
    disposePreview = mountThumbnail(at("[data-preview-image]"), { file: source.entry.file, number: current, rotation: 0 });
  }

  function choosePage(number, goToWindow = false) {
    if (!pages.length || number < 1 || number > pages.length || number === current) return;
    current = number;
    if (goToWindow) grid.show(String(number));
    else grid.set(pages);
    renderPreview();
  }

  function updateSettings() {
    operation.resetStatus();
    render();
  }

  function enlarge() {
    if (source.entry) openPdfPreview(source.entry.file, { number: current });
  }

  previous.addEventListener("click", () => choosePage(current - 1, true));
  next.addEventListener("click", () => choosePage(current + 1, true));
  at("[data-enlarge]").addEventListener("click", enlarge);
  at("[data-open]").addEventListener("click", enlarge);
  mode.addEventListener("change", updateSettings);
  chunk.addEventListener("input", updateSettings);
  at("[data-all]").addEventListener("click", () => { for (const { number } of pages) chosen.add(number); updateSettings(); });
  at("[data-none]").addEventListener("click", () => { chosen.clear(); updateSettings(); });
  at("[data-add-range]").addEventListener("click", () => {
    const start = Math.max(0, ...ranges.map(range => Number(range.last))) + 1;
    const total = pages.length;
    ranges.push({ id: ++nextRange, first: start <= total ? String(start) : "", last: start <= total ? String(Math.min(start + 4, total)) : "" });
    renderRanges();
    updateSettings();
    rangeRows.lastElementChild.querySelector("input").focus();
  });

  render();
  return {
    receive: source.receive,
    busy: () => operation.busy || source.loading,
    dirty,
    activate(value) { active = value; grid.setActive(value); renderPreview(); },
  };
}
