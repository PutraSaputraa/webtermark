import { animateReorder, bindReorder, choosePosition, createPageCard, createPageGrid } from "./page-grid.js";
import { moveItem, normalizeRotation, pdfStem } from "./pdf-plan.js";
import { openPdfPreview } from "./pdf-preview.js";
import { forgetThumbnails } from "./pdf-renderer.js";
import { confirmPageExport, createSingleSource, glyph, mountOperation, mountResults, pageHeading, panelTitle } from "./tool-ui.js";

export function mountArrange(root, onTransfer) {
  root.innerHTML = `${pageHeading("arrange", "Atur Halaman", "PDF", "Susun ulang, putar, duplikat, atau hapus halaman PDF dengan mudah.")}
    <div class="tool-stack">
      <section data-upload aria-label="Pilih dokumen untuk diatur"></section>
      <section class="panel arrangement-panel" aria-label="Susunan halaman">
        <div class="panel-heading">${panelTitle("grid", "Susunan halaman")}
          <div class="toolbar-actions history-actions" aria-label="Riwayat susunan">
            <button type="button" class="icon-button" data-undo aria-label="Urungkan perubahan" title="Urungkan perubahan">${glyph("undo")}</button>
            <button type="button" class="icon-button" data-redo aria-label="Ulangi perubahan" title="Ulangi perubahan">${glyph("redo")}</button>
            <button type="button" class="button subtle" data-reset>${glyph("reset")} Atur ulang</button>
          </div>
        </div>
        <div class="tool-panel-body" data-work hidden>
          <div class="tool-toolbar arrange-toolbar">
            <div class="toolbar-actions">
              <button type="button" class="button secondary" data-all>Pilih semua</button>
              <button type="button" class="button subtle" data-none>Batal pilih</button>
              <button type="button" class="button secondary" data-reverse>${glyph("reverse")} Balik urutan</button>
            </div>
            <span class="status-text selection-count" data-selection role="status"></span>
          </div>
          <div class="tool-toolbar selected-actions" data-selected hidden>
            <div class="toolbar-actions">
              <button type="button" class="button secondary" data-left>${glyph("rotate-left")} Putar kiri</button>
              <button type="button" class="button secondary" data-right>${glyph("rotate")} Putar kanan</button>
              <button type="button" class="button subtle danger" data-delete>${glyph("trash")} Hapus pilihan</button>
            </div>
          </div>
          <div class="arrange-grid" data-grid></div>
        </div>
        <div class="tool-empty" data-empty><span class="heading-icon">${glyph("grid")}</span><p></p></div>
      </section>
      <section class="panel export-panel" data-export hidden aria-label="Ekspor susunan halaman">
        <div class="panel-heading">${panelTitle("download", "Ekspor PDF")}</div>
        <div class="tool-panel-body export-row">
          <div class="field"><label for="arrange-filename">Nama file hasil</label><input type="text" id="arrange-filename" maxlength="140" autocomplete="off"></div>
          <div data-operation></div>
        </div>
      </section>
      <section data-results hidden aria-label="Hasil Arrange"></section>
    </div>`;

  const at = selector => root.querySelector(selector);
  const filename = at("#arrange-filename");
  const empty = at("[data-empty]");
  const work = at("[data-work]");
  const undo = at("[data-undo]");
  const redo = at("[data-redo]");
  const reset = at("[data-reset]");
  let pages = [];
  let original = pages;
  let saved = pages;
  let savedName = "";
  let nextId = 0;
  let active = false;
  const history = [];
  const future = [];
  const chosen = new Set();

  const actions = [
    { name: "earlier", label: "Majukan halaman", icon: "chevron-left", disabled: index => index === 0, run: (page, index) => move(page.id, index - 1, '[data-action="earlier"]') },
    { name: "later", label: "Mundurkan halaman", icon: "chevron-right", disabled: (index, total) => index + 1 === total, run: (page, index) => move(page.id, index + 1, '[data-action="later"]') },
    { name: "duplicate", label: "Duplikat halaman", icon: "duplicate", run: (page, index) => duplicate(page.id, index) },
    { name: "rotate-left", label: "Putar halaman ke kiri", icon: "rotate-left", run: page => rotate(new Set([page.id]), -90) },
    { name: "rotate-right", label: "Putar halaman ke kanan", icon: "rotate", run: page => rotate(new Set([page.id]), 90) },
    { name: "delete", label: "Hapus halaman", icon: "trash", run: (page, index) => remove(new Set([page.id]), index) },
  ];

  const grid = createPageGrid(at("[data-grid]"), () => createPageCard({
    actions,
    reorder: true,
    onSelect(page, checked) {
      if (checked) chosen.add(page.id);
      else chosen.delete(page.id);
      render();
    },
    onPreview(page, index) {
      openPdfPreview(page.file, { number: page.number, rotation: page.rotation, single: true, title: `halaman di posisi ${index + 1}` });
    },
  }), page => ({
    ...page,
    file: source.entry.file,
    number: page.index + 1,
    detail: `Asal ${page.index + 1}`,
    badge: page.rotation ? `${page.rotation}°` : "",
    selected: chosen.has(page.id),
    canSelect: true,
    async jump(index, count) {
      const target = await choosePosition(index, count, "Pindahkan halaman");
      if (target !== null) move(page.id, target, "[data-drag-handle]");
    },
  }));

  const results = mountResults(at("[data-results]"), { tool: "arrange", onTransfer, onReset: () => source.clear() });
  const operation = mountOperation(at("[data-operation]"), {
    label: "Simpan PDF",
    symbol: "download",
    async onRun() {
      if (!source.entry || !pages.length) return;
      const { file, hasSignatures } = source.entry;
      if (!await confirmPageExport({ hasSignatures, replacesPending: results.hasPending(), label: "Simpan PDF" })) return;
      void operation.start({ type: "arrange", file, pages, filename: filename.value, allowUnsignedCopy: hasSignatures });
    },
    onBusy: render,
    onResults(outputs) {
      saved = pages;
      savedName = filename.value;
      results.show(outputs, { reveal: active });
    },
  });

  const dirty = () => Boolean(source.entry && (pages !== saved || savedName !== filename.value || results.hasPending()));
  const source = createSingleSource(at("[data-upload]"), {
    busy: () => operation.busy,
    dirty,
    onLoading: render,
    onChange(entry, previous) {
      if (previous) forgetThumbnails(previous.file);
      pages = entry ? Array.from({ length: entry.pageCount }, (_, index) => ({ id: String(++nextId), index, rotation: 0 })) : [];
      original = saved = pages;
      history.length = future.length = 0;
      chosen.clear();
      filename.value = savedName = entry ? `${pdfStem(entry.file.name)}-arranged.pdf` : "";
      results.clear();
      operation.resetStatus();
      render(true);
    },
  });

  function render(resetWindow = false) {
    const locked = operation.busy || source.loading;
    const count = pages.length;
    const hasSource = Boolean(source.entry);
    const selected = chosen.size;
    const available = count > 0;
    source.render();
    work.hidden = !hasSource;
    work.inert = locked;
    empty.hidden = available;
    empty.querySelector("p").textContent = hasSource
      ? "Semua halaman dihapus. Gunakan Urungkan atau Atur ulang untuk memulihkannya."
      : "Pilih PDF untuk melihat dan mengatur halamannya.";
    at("[data-export]").hidden = !hasSource;
    filename.disabled = locked;
    undo.disabled = locked || !history.length;
    redo.disabled = locked || !future.length;
    reset.disabled = locked || pages === original;
    at("[data-all]").disabled = !available || selected === count;
    at("[data-none]").disabled = !selected;
    at("[data-reverse]").disabled = count < 2;
    at("[data-selected]").hidden = !selected;
    at("[data-selection]").textContent = `${selected} dipilih · ${count} halaman`;
    grid.set(pages, { reset: resetWindow === true });
    operation.ready(!locked && available, available ? `${count} halaman akan disimpan.` : "Tambahkan setidaknya satu halaman.");
  }

  function trimSelection() {
    if (!chosen.size) return;
    const present = new Set(pages.map(page => page.id));
    for (const id of chosen) if (!present.has(id)) chosen.delete(id);
  }

  function change(next, animate = false) {
    if (operation.busy || next === pages) return;
    history.push(pages);
    if (history.length > 60) history.shift();
    future.length = 0;
    pages = next;
    trimSelection();
    operation.resetStatus();
    if (animate) animateReorder(grid.element, render);
    else render();
  }

  function move(id, position, focus) {
    change(moveItem(pages, pages.findIndex(page => page.id === id), position), true);
    if (focus) grid.show(id, focus);
  }

  function duplicate(id, index) {
    const page = pages[index];
    if (page?.id !== id) return;
    const next = pages.slice();
    next.splice(index + 1, 0, { ...page, id: String(++nextId) });
    change(next);
  }

  function rotate(ids, degrees) {
    change(pages.map(page => ids.has(page.id) ? { ...page, rotation: normalizeRotation(page.rotation + degrees) } : page));
  }

  function remove(ids, index) {
    change(pages.filter(page => !ids.has(page.id)));
    const nearest = pages[Math.min(index, pages.length - 1)];
    if (nearest) grid.show(nearest.id, '[data-action="delete"]');
    else undo.focus();
  }

  bindReorder(grid.element, (id, target) => move(id, pages.findIndex(page => page.id === target)));
  undo.addEventListener("click", () => {
    if (!history.length) return;
    future.push(pages);
    pages = history.pop();
    trimSelection();
    render();
  });
  redo.addEventListener("click", () => {
    if (!future.length) return;
    history.push(pages);
    pages = future.pop();
    trimSelection();
    render();
  });
  reset.addEventListener("click", () => change(original));
  at("[data-all]").addEventListener("click", () => { for (const { id } of pages) chosen.add(id); render(); });
  at("[data-none]").addEventListener("click", () => { chosen.clear(); render(); });
  at("[data-reverse]").addEventListener("click", () => change([...pages].reverse(), true));
  at("[data-left]").addEventListener("click", () => rotate(chosen, -90));
  at("[data-right]").addEventListener("click", () => rotate(chosen, 90));
  at("[data-delete]").addEventListener("click", () => remove(chosen, pages.findIndex(page => chosen.has(page.id))));
  filename.addEventListener("input", operation.resetStatus);
  render();

  return {
    receive: source.receive,
    busy: () => operation.busy || source.loading,
    dirty,
    activate(value) { active = value; grid.setActive(value); },
  };
}
