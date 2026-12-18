import { animateReorder, bindReorder, choosePosition } from "./page-grid.js";
import { moveItem } from "./pdf-plan.js";
import { openPdfPreview } from "./pdf-preview.js";
import { forgetThumbnails, mountThumbnail } from "./pdf-renderer.js";
import { confirmDiscard, confirmPageExport, element, fileLabels, formatSize, glyph, inspectSelection, makeButton, mountOperation, mountResults, mountUpload, pageHeading, panelTitle } from "./tool-ui.js";

const fileOrder = new Intl.Collator("id-ID", { numeric: true, sensitivity: "base" });
const defaultFilename = "merged-document.pdf";

export function mountMerge(root, onTransfer) {
  root.innerHTML = `${pageHeading("merge", "Gabungkan", "PDF", "Gabungkan beberapa dokumen PDF menjadi satu file dengan urutan yang kamu tentukan.")}
    <div class="workspace merge-workspace">
      <div class="controls-column">
        <section data-upload aria-label="Pilih dokumen untuk digabungkan"></section>
        <section class="panel" aria-label="Ringkasan penggabungan PDF">
          <div class="panel-heading">${panelTitle("files", "Ringkasan penggabungan")}</div>
          <div class="tool-panel-body merge-summary">
            <dl class="file-summary" aria-live="polite">
              <div><dt>Dokumen</dt><dd data-files>0</dd></div>
              <div><dt>Total halaman</dt><dd data-pages>0</dd></div>
              <div><dt>Ukuran sumber</dt><dd data-size>0 B</dd></div>
            </dl>
            <div class="field">
              <label for="merge-page-size">Ukuran halaman hasil</label>
              <select id="merge-page-size" aria-describedby="merge-page-size-hint">
                <option value="first">Ikuti ukuran halaman pertama</option>
                <option value="presentation">Presentasi (16:9)</option>
                <option value="original">Pertahankan ukuran asli</option>
              </select>
              <p id="merge-page-size-hint" class="field-hint">Pada ukuran seragam, isi dipusatkan. Perbedaan rasio bisa menyisakan ruang kosong di tepi.</p>
            </div>
            <div class="field"><label for="merge-filename">Nama file hasil</label><input type="text" id="merge-filename" value="${defaultFilename}" maxlength="140" autocomplete="off"></div>
            <div data-operation></div>
          </div>
        </section>
      </div>
      <div class="tool-stack">
        <section class="panel merge-order" aria-label="Urutan dokumen">
          <div class="panel-heading">${panelTitle("grid", "Urutan dokumen")}<span class="file-count" data-count>0 file</span></div>
          <div class="tool-empty" data-empty><span class="heading-icon">${glyph("files")}</span><p>Tambahkan minimal dua PDF untuk mulai menggabungkan dokumen.</p></div>
          <div class="tool-panel-body" data-work hidden>
            <div class="tool-toolbar">
              <div class="toolbar-actions">
                <button type="button" class="button secondary" data-sort>${glyph("sort")} Urutkan nama</button>
                <button type="button" class="button secondary" data-reverse>${glyph("reverse")} Balik urutan</button>
                <button type="button" class="button subtle danger" data-clear>Kosongkan daftar</button>
              </div>
            </div>
            <ol class="merge-list" aria-label="PDF sesuai urutan penggabungan"></ol>
          </div>
        </section>
        <section data-results hidden aria-label="Hasil Merge"></section>
      </div>
    </div>`;

  const at = selector => root.querySelector(selector);
  const orderPanel = at(".merge-order");
  const order = at(".merge-list");
  const name = at("#merge-filename");
  const pageSize = at("#merge-page-size");
  const cards = new Map();
  let entries = [];
  let nextId = 0;
  let active = false;
  let loading = false;
  let loadStatus = "";
  let loadError = "";
  let saved = "";

  const upload = mountUpload(at("[data-upload]"), { multiple: true, onFiles: receive });
  const results = mountResults(at("[data-results]"), { tool: "merge", onTransfer, onReset: clear });
  const operation = mountOperation(at("[data-operation]"), {
    label: "Gabungkan PDF",
    symbol: "files",
    async onRun() {
      const hasSignatures = entries.some(entry => entry.hasSignatures);
      if (!await confirmPageExport({ hasSignatures, replacesPending: results.hasPending(), label: "Gabungkan PDF" })) return;
      void operation.start({
        type: "merge", files: entries.map(entry => entry.file), filename: name.value,
        pageSize: pageSize.value, allowUnsignedCopy: hasSignatures,
      });
    },
    onBusy: render,
    onResults(outputs) { saved = signature(); results.show(outputs, { reveal: active }); },
  });

  const signature = () => JSON.stringify([name.value, pageSize.value, ...entries.map(entry => entry.id)]);
  const dirty = () => Boolean(entries.length && signature() !== saved || results.hasPending());

  async function receive(files) {
    if (operation.busy || loading) return false;
    loading = true;
    loadStatus = "Memeriksa dokumen…";
    loadError = "";
    render();
    try {
      const checked = await inspectSelection(files, {
        onProgress(message) { loadStatus = message; render(); },
      });
      loadError = checked.error;
      entries = [...entries, ...checked.entries.map(entry => ({ ...entry, id: String(++nextId) }))];
      return checked.entries.length > 0;
    } catch (failure) {
      loadError = failure.message;
      return false;
    } finally {
      loading = false;
      loadStatus = "";
      operation.resetStatus();
      render();
    }
  }

  async function clear() {
    if (operation.busy || loading) return;
    if (dirty() && !await confirmDiscard("Mengosongkan daftar akan menghapus susunan dan hasil yang belum diunduh.", "Kosongkan daftar")) return;
    for (const { file } of entries) forgetThumbnails(file);
    entries = [];
    loadError = "";
    name.value = defaultFilename;
    pageSize.selectedIndex = 0;
    results.clear();
    operation.resetStatus();
    render();
    upload.focus();
  }

  function makeCard(entry) {
    const row = element("li", "merge-card");
    row.dataset.reorderId = entry.id;
    const image = makeButton("Pratinjau halaman pertama", null, "thumbnail-button merge-thumbnail");
    const surface = element("span", "thumbnail-image");
    image.replaceChildren(surface);
    const dispose = mountThumbnail(surface, { file: entry.file, number: 1, rotation: 0 });
    const details = element("div", "merge-card-details");
    const position = element("span", "tile-position");
    const labels = element("div", "file-details");
    labels.append(...fileLabels(entry.file.name, `${formatSize(entry.file.size)} · ${entry.pageCount} halaman`));
    const duplicate = element("span", "tile-badge duplicate-label", "Duplikat");
    details.append(position, labels, duplicate);
    const actions = element("div", "merge-card-actions");
    const handle = makeButton("Pindahkan dokumen", "grip", "icon-button drag-handle");
    handle.dataset.dragHandle = "";
    const earlier = makeButton("Majukan dokumen", "chevron-up", "icon-button");
    earlier.dataset.earlier = "";
    const later = makeButton("Mundurkan dokumen", "chevron-down", "icon-button");
    later.dataset.later = "";
    const preview = makeButton("Pratinjau dokumen", "eye", "icon-button");
    const remove = makeButton("Hapus dokumen", "trash", "icon-button");
    actions.append(handle, earlier, later, preview, remove);
    row.append(image, details, actions);

    const show = () => openPdfPreview(entry.file);
    const index = () => entries.findIndex(candidate => candidate.id === entry.id);
    preview.addEventListener("click", show);
    image.addEventListener("click", show);
    handle.addEventListener("click", async () => {
      const target = await choosePosition(index(), entries.length, "Pindahkan dokumen");
      if (target !== null) move(entry.id, target, "[data-drag-handle]");
    });
    earlier.addEventListener("click", () => move(entry.id, index() - 1, "[data-earlier]"));
    later.addEventListener("click", () => move(entry.id, index() + 1, "[data-later]"));
    remove.addEventListener("click", () => {
      const previous = index();
      entries = entries.filter(candidate => candidate.id !== entry.id);
      if (!entries.some(candidate => candidate.file === entry.file)) forgetThumbnails(entry.file);
      render();
      const near = entries[Math.min(previous, entries.length - 1)];
      if (near) cards.get(near.id)?.row.querySelector("[data-drag-handle]")?.focus();
      else upload.focus();
    });

    return {
      row,
      dispose,
      update(index, repeats, locked) {
        position.textContent = `Urutan ${index + 1}`;
        duplicate.hidden = !repeats;
        handle.disabled = locked || entries.length < 2;
        earlier.disabled = locked || index === 0;
        later.disabled = locked || index === entries.length - 1;
        remove.disabled = locked;
        handle.setAttribute("aria-label", `Pindahkan dokumen di urutan ${index + 1}`);
        earlier.setAttribute("aria-label", `Majukan dokumen di urutan ${index + 1}`);
        later.setAttribute("aria-label", `Mundurkan dokumen di urutan ${index + 1}`);
        image.setAttribute("aria-label", `Pratinjau halaman pertama ${entry.file.name}, urutan ${index + 1}`);
        preview.setAttribute("aria-label", `Pratinjau dokumen ${entry.file.name}, urutan ${index + 1}`);
        remove.setAttribute("aria-label", `Hapus dokumen ${entry.file.name}, urutan ${index + 1}`);
      },
    };
  }

  function render() {
    const locked = operation.busy || loading;
    const count = entries.length;
    upload.update(entries, { busy: locked, status: loadStatus, error: loadError });
    orderPanel.querySelector("[data-empty]").hidden = Boolean(count);
    at("[data-work]").hidden = !count;
    orderPanel.querySelector("[data-count]").textContent = `${count} file`;
    at("[data-files]").textContent = count;
    at("[data-pages]").textContent = entries.reduce((total, entry) => total + entry.pageCount, 0);
    at("[data-size]").textContent = formatSize(entries.reduce((total, entry) => total + entry.file.size, 0));
    at("[data-sort]").disabled = at("[data-reverse]").disabled = locked || count < 2;
    at("[data-clear]").disabled = locked || !count;
    name.disabled = locked;
    pageSize.disabled = locked;
    operation.ready(!locked && count >= 2, count >= 2 ? `${count} PDF akan digabungkan sesuai urutan.` : "Pilih minimal dua PDF untuk mulai.");

    const ids = active ? new Set(entries.map(entry => entry.id)) : new Set();
    for (const [key, card] of cards) {
      if (!ids.has(key)) {
        card.dispose();
        card.row.remove();
        cards.delete(key);
      }
    }
    if (!active) return;

    const seen = new Set();
    for (const [index, entry] of entries.entries()) {
      const { name, size, lastModified } = entry.file;
      const key = JSON.stringify([name, size, lastModified]);
      const repeats = seen.has(key);
      seen.add(key);
      const card = cards.get(entry.id) ?? makeCard(entry);
      cards.set(entry.id, card);
      card.update(index, repeats, locked);
      if (order.children[index] !== card.row) order.insertBefore(card.row, order.children[index] ?? null);
    }
  }

  function change(next) {
    if (operation.busy || loading || next === entries) return;
    entries = next;
    operation.resetStatus();
    animateReorder(order, render);
  }

  function move(id, position, focus) {
    change(moveItem(entries, entries.findIndex(entry => entry.id === id), position));
    if (focus) {
      const card = cards.get(id)?.row;
      const button = card?.querySelector(focus);
      (button?.disabled ? card.querySelector("[data-drag-handle]") : button)?.focus();
    }
  }

  bindReorder(order, (id, target) => move(id, entries.findIndex(entry => entry.id === target)));
  at("[data-sort]").addEventListener("click", () => change([...entries].sort((a, b) => fileOrder.compare(a.file.name, b.file.name))));
  at("[data-reverse]").addEventListener("click", () => change([...entries].reverse()));
  at("[data-clear]").addEventListener("click", () => void clear());
  name.addEventListener("input", operation.resetStatus);
  pageSize.addEventListener("change", operation.resetStatus);
  saved = signature();
  render();
  return { receive, dirty, busy: () => loading || operation.busy, activate(value) { active = value; render(); } };
}
