import { createPageCard, createPageGrid } from "../page-grid.js";
import { element, glyph, panelTitle, setMessage } from "../tool-ui.js";
import { documentText, orderedResults, pageTextSeparator, recognitionStats, resultText } from "./model.js";
import { createOcrPreview, mountDocumentThumbnail } from "./preview.js";
import { canEditVisualPage } from "./visual-edit.js";

const tabs = ["Pratinjau", "Hasil Teks", "Perbandingan"];
const labels = { image: "Gambar", digital: "Digital", scan: "Scan", mixed: "Campuran" };

export function mountWorkspace(root, callbacks) {
  root.innerHTML = `<div class="panel-heading ocr-workspace-heading">${panelTitle("eye", "Pratinjau dan hasil")}
    <div class="page-nav" role="group" aria-label="Navigasi halaman OCR">
      <button class="icon-button" data-prev type="button" aria-label="Halaman OCR sebelumnya">${glyph("chevron-left")}</button>
      <span aria-live="polite" data-page-label></span>
      <button class="icon-button" data-next type="button" aria-label="Halaman OCR berikutnya">${glyph("chevron-right")}</button>
    </div>
  </div>
  <div class="tool-panel-body">
    <div class="ocr-tabs" role="tablist" aria-label="Ruang kerja OCR">
      ${tabs.map((title, index) => `<button type="button" role="tab" id="ocr-tab-${index}" aria-controls="ocr-page-tab-${index}">${title}</button>`).join("")}
    </div>
    <div role="tabpanel" tabindex="0" id="ocr-page-tab-0" aria-labelledby="ocr-tab-0">
      <div data-preview></div>
      <details class="ocr-page-picker" open hidden>
        <summary>Halaman dokumen</summary>
        <div data-page-grid></div>
      </details>
    </div>
    <div role="tabpanel" tabindex="0" id="ocr-page-tab-1" aria-labelledby="ocr-tab-1" hidden>
      <p class="status-text ocr-result-meta" data-text-meta></p>
      <div class="ocr-search" role="search" aria-label="Cari dalam teks dokumen">
        <label class="sr-only" for="ocr-search">Cari teks pada dokumen</label>
        <input id="ocr-search" type="search" placeholder="Cari dalam hasil dokumen" autocomplete="off">
        <button type="button" data-search class="button secondary">Cari berikutnya</button>
      </div>
      <p class="status-text" role="status" data-search-message hidden></p>
      <div class="ocr-text-toolbar toolbar-actions">
        <label class="ocr-compact-field">Tampilan
          <select data-text-scope><option value="all">Semua halaman</option><option value="page">Halaman ini</option></select>
        </label>
        <label class="ocr-compact-field">Format teks
          <select data-text-layout><option value="paragraphs">Paragraf rapi</option><option value="lines">Per baris</option></select>
        </label>
        <button type="button" class="icon-button" data-undo aria-label="Urungkan koreksi teks" title="Urungkan">${glyph("undo")}</button>
        <button type="button" class="icon-button" data-redo aria-label="Ulangi koreksi teks" title="Ulangi">${glyph("redo")}</button>
        <button type="button" class="button subtle" data-reset-text>Atur ulang suntingan</button>
        <label class="ocr-compact-field">Ukuran
          <select data-text-size aria-label="Ukuran teks hasil"><option>14</option><option selected>16</option><option>19</option><option>22</option></select>
        </label>
        <label class="ocr-check"><input type="checkbox" data-wrap checked> Bungkus baris</label>
      </div>
      <label class="sr-only" for="ocr-text">Teks hasil ekstraksi</label>
      <textarea id="ocr-text" class="ocr-textarea" spellcheck="false" placeholder="Teks dari halaman yang sudah diproses akan muncul di sini."></textarea>
      <p class="field-hint" data-edited-layout hidden>Tata letak halaman ini mengikuti suntingan teks.</p>
      <p class="field-hint" data-text-hint></p>
      <div class="toolbar-actions ocr-copy-actions">
        <button type="button" class="button secondary" data-copy-selection>Salin teks terpilih</button>
        <button type="button" class="button secondary" data-copy-page>Salin teks halaman</button>
        <button type="button" class="button secondary" data-copy-all>Salin semua teks</button>
        <a class="button subtle" data-txt-result hidden>${glyph("download")} <span data-txt-label>Unduh TXT</span></a>
      </div>
      <p class="status-text" role="status" data-copy-message hidden></p>
    </div>
    <div role="tabpanel" tabindex="0" id="ocr-page-tab-2" aria-labelledby="ocr-tab-2" hidden>
      <div class="ocr-visual-controls" data-visual-controls hidden>
        <button type="button" class="button secondary" data-visual-mode aria-pressed="false">${glyph("text")} Edit Tampilan PDF</button>
        <button type="button" class="button secondary" data-open-editor hidden>${glyph("text")} Buka Edit PDF</button>
        <p class="field-hint" data-visual-hint hidden></p>
        <p class="status-text" role="status" data-visual-review hidden></p>
      </div>
      <div class="ocr-comparison">
        <div><h3 data-compare-title>Dokumen asli</h3><div data-compare-preview></div></div>
        <div class="ocr-review-panel">
          <h3>Tinjau kata hasil OCR</h3>
          <div class="ocr-confidence-toolbar">
            <label class="ocr-check"><input type="checkbox" data-confidence checked> Tampilkan keyakinan</label>
            <label class="ocr-check"><input type="checkbox" data-low> Hanya kata berkeyakinan rendah</label>
            <button type="button" class="button secondary" data-next-low>Kata meragukan berikutnya</button>
          </div>
          <p class="field-hint" data-confidence-hint>Skor keyakinan adalah perkiraan mesin OCR, bukan jaminan ketepatan teks.</p>
          <p class="status-text" data-words-empty hidden></p>
          <div class="ocr-words" aria-label="Kata dan keyakinan" data-words></div>
          <div class="ocr-word-editor field" data-word-editor hidden>
            <label for="ocr-word" data-word-label>Koreksi kata</label>
            <input type="text" id="ocr-word" maxlength="150" autocomplete="off">
            <p class="field-hint" data-word-meta></p>
            <div class="toolbar-actions"><button type="button" class="button primary" data-save-word>Simpan kata</button>
              <button type="button" class="button subtle" data-reset-word>Kembalikan kata awal</button></div>
            <p class="status-text" role="status" data-word-message hidden></p>
          </div>
        </div>
      </div>
    </div>
  </div>`;

  const at = selector => root.querySelector(selector);
  const tabButtons = [...root.querySelectorAll('[role="tab"]')];
  const panels = [...root.querySelectorAll('[role="tabpanel"]')];
  const previewSlot = at("[data-preview]");
  const compareSlot = at("[data-compare-preview]");
  const textarea = at("#ocr-text");
  const scopeInput = at("[data-text-scope]");
  const layoutInput = at("[data-text-layout]");
  const search = at("#ocr-search");
  const confidence = at("[data-confidence]");
  const low = at("[data-low]");
  const wordInput = at("#ocr-word");
  const words = at("[data-words]");
  const visualToggle = at("[data-visual-mode]");
  const openEditor = at("[data-open-editor]");
  const wordMessage = at("[data-word-message]");
  const saveWord = at("[data-save-word]");
  const resetWord = at("[data-reset-word]");
  const picker = at(".ocr-page-picker");
  const txtLink = at("[data-txt-result]");
  const allPages = () => scopeInput.value === "all";
  let current;
  let tab = 0;
  let active = false;
  let selectedWord = -1;
  let visualMode = false;
  let displayedRecord;
  let queryKey = "";
  let queryPosition = 0;
  let gridEntry;
  let pageCards = [];
  const preview = createOcrPreview(selectWord);

  const grid = createPageGrid(at("[data-page-grid]"), () => createPageCard({
    thumbnail: (host, view) => mountDocumentThumbnail(host, view.entry, view.number),
    onSelect(view, value) { callbacks.onPick(view.number, value); },
    onPreview(view) { callbacks.onNavigate(view.number); },
  }), page => {
    const result = current.entry.results.get(page.number);
    const type = current.entry.format === "pdf" ? current.entry.pageTypes.get(page.number) : "image";
    return {
      ...page, entry: current.entry, file: current.entry.file, rotation: 0,
      selected: current.pages.includes(page.number), canSelect: current.scope === "picks" && !current.busy,
      current: current.page === page.number, detail: labels[type] ?? "Belum diperiksa",
      badge: result?.error ? "Gagal" : result ? (result.originalText ? "Selesai" : "Teks kosong") : current.runningPage === page.number ? "Diproses" : "Menunggu",
    };
  });

  function result() {
    const page = current?.entry?.results.get(current.page);
    return page?.error ? null : page;
  }

  const editingVisual = () => visualMode && canEditVisualPage(current?.entry, result());
  const wordValue = (word, visual) => (visual ? word.visualEdit?.text : undefined) ?? word.edited ?? word.text;

  function showTab(index, focus = false) {
    tab = index;
    tabButtons.forEach((button, item) => {
      button.setAttribute("aria-selected", String(item === tab));
      button.tabIndex = item === tab ? 0 : -1;
      panels[item].hidden = item !== tab;
    });
    if (focus) tabButtons[tab].focus();
    render();
  }

  function renderText() {
    const { entry, textLayout, busy } = current;
    const combined = allPages();
    const record = combined ? null : result();
    const options = { layout: textLayout };
    const text = combined && entry ? documentText(entry, options) : resultText(record, options);
    const hasText = Boolean(text.trim());
    const records = entry ? orderedResults(entry) : [];
    if (textarea.value !== text) {
      const scrollTop = textarea.scrollTop;
      textarea.value = text;
      if (combined) textarea.scrollTop = scrollTop;
    }
    textarea.readOnly = !record || busy;
    layoutInput.value = textLayout;
    layoutInput.disabled = !records.length || busy;
    at("[data-edited-layout]").hidden = record?.editedText === undefined;
    at("[data-text-hint]").textContent = combined
      ? "Pilih Halaman ini untuk menyunting teks."
      : "Suntingan bebas berlaku untuk TXT. Untuk PDF yang dapat dicari, koreksi kata di tab Perbandingan.";
    const summary = record ? recognitionStats([record], textLayout) : null;
    const mode = record?.method === "digital" ? "Teks digital" : record?.method === "mixed" ? "OCR dan teks digital" : "OCR";
    const meta = at("[data-text-meta]");
    if (combined) meta.textContent = entry ? `${records.length} dari ${entry.pageCount} halaman diproses` : "Belum ada hasil ekstraksi.";
    else if (summary) meta.textContent = `${mode} · ${summary.words} kata · ${summary.characters} karakter · ${(summary.duration / 1000).toLocaleString("id-ID", { maximumFractionDigits: 1 })} dtk${summary.confidence === null ? "" : ` · Keyakinan ${Math.round(summary.confidence)}%`}`;
    else meta.textContent = entry?.results.get(current.page)?.error ?? "Halaman ini menunggu pemrosesan.";

    for (const name of ["copy-page", "undo", "redo", "reset-text"]) at(`[data-${name}]`).hidden = combined;
    at("[data-copy-page]").disabled = !hasText;
    at("[data-copy-all]").disabled = combined ? !hasText : !records.some(([, item]) => resultText(item, options).trim());
    updateCopySelection();
    at("[data-txt-label]").textContent = combined ? "Unduh TXT" : "Unduh TXT halaman";
    txtLink.hidden = !hasText;
    at("[data-search]").disabled = !records.length;
    at("[data-undo]").disabled = !record?.historyIndex || busy;
    at("[data-redo]").disabled = !record?.history || record.historyIndex >= record.history.length - 1 || busy;
    at("[data-reset-text]").disabled = record?.editedText === undefined || busy;
  }

  function updateCopySelection() {
    at("[data-copy-selection]").disabled = textarea.selectionStart === textarea.selectionEnd;
  }

  function renderWords() {
    const record = result();
    const items = record?.words ?? [];
    const visual = editingVisual();
    const rated = items.some(word => word.confidence !== null);
    const uncertain = items.filter(word => word.confidence !== null && word.confidence < 70).length;
    confidence.disabled = !rated;
    low.disabled = !rated;
    at("[data-next-low]").disabled = !uncertain;
    at("[data-confidence-hint]").textContent = rated
      ? `Skor keyakinan adalah perkiraan mesin OCR, bukan jaminan ketepatan teks. ${uncertain} kata berkeyakinan rendah.`
      : "Skor keyakinan tersedia untuk kata yang dikenali mesin OCR.";
    const nodes = [];
    let previousLine;
    for (const [index, word] of items.entries()) {
      if (low.checked && rated && !(word.confidence !== null && word.confidence < 70)) continue;
      if (previousLine && previousLine !== word.line) nodes.push(element("br"));
      const value = wordValue(word, visual);
      const button = element("button", "ocr-word", value);
      button.type = "button";
      button.dataset.wordIndex = String(index);
      button.setAttribute("aria-pressed", String(index === selectedWord));
      if (word.confidence !== null && confidence.checked) {
        const score = Math.round(word.confidence);
        button.dataset.confidence = score < 70 ? "low" : score < 90 ? "medium" : "high";
        const level = score < 70 ? "rendah" : score < 90 ? "sedang" : "tinggi";
        button.title = `Keyakinan ${level} ${score}%`;
        button.setAttribute("aria-label", `${value}, keyakinan ${level} ${score}%`);
      }
      nodes.push(button);
      previousLine = word.line;
    }
    words.replaceChildren(...nodes);
    setMessage(at("[data-words-empty]"), !items.length ? "Belum ada kata yang dapat ditinjau pada halaman ini." : !nodes.length ? "Tidak ada kata berkeyakinan rendah pada halaman ini." : "");
    const word = items[selectedWord];
    at("[data-word-editor]").hidden = !word;
    preview.select(word);
    if (!word) return;
    const text = wordValue(word, visual);
    if (document.activeElement !== wordInput) wordInput.value = text;
    wordInput.disabled = current.busy;
    at("[data-word-label]").textContent = visual ? "Teks pengganti" : "Koreksi kata";
    saveWord.textContent = visual ? "Terapkan pada halaman" : "Simpan kata";
    resetWord.textContent = visual ? "Batalkan perubahan kata" : "Kembalikan kata awal";
    saveWord.disabled = current.busy;
    resetWord.disabled = current.busy || (visual ? !word.visualEdit : word.edited === undefined);
    at("[data-word-meta]").textContent = visual ? `Terbaca oleh OCR sebagai ${word.text}.` : word.kind === "ocr"
      ? `${word.confidence === null ? "" : `Keyakinan mesin ${Math.round(word.confidence)}%. `}Koreksi kata ini dipakai untuk PDF dan TXT yang mengikuti hasil OCR.`
      : "Koreksi kata digital berlaku untuk TXT. Lapisan asli PDF tetap dipakai saat ekspor.";
  }

  function selectWord(index, fromPreview = false) {
    if (!result()?.words[index]) return;
    selectedWord = index;
    const chosen = result().words[index];
    if (fromPreview && low.checked && !(chosen.confidence !== null && chosen.confidence < 70)) low.checked = false;
    setMessage(wordMessage);
    wordInput.value = wordValue(chosen, editingVisual());
    renderWords();
    const button = words.querySelector(`[data-word-index="${index}"]`);
    if (fromPreview) button?.scrollIntoView({ block: "nearest", inline: "nearest" });
    else button?.focus({ preventScroll: true });
  }

  function render() {
    if (!active || !current) return;
    const { entry, page, settings } = current;
    at(".page-nav").hidden = tab === 1 && allPages();
    at("[data-page-label]").textContent = entry ? `${page} / ${entry.pageCount}` : "0 / 0";
    at("[data-prev]").disabled = !entry || page <= 1;
    at("[data-next]").disabled = !entry || page >= entry.pageCount;
    const record = result();
    const eligible = canEditVisualPage(entry, record);
    const visual = visualMode && eligible;
    const hasPreview = (tab === 0 || tab === 2) && entry;
    if (hasPreview) preview.show(tab === 2 ? compareSlot : previewSlot, { entry, number: page, result: record, options: settings.preprocess, compare: tab === 2, visual: tab === 2 && visual });
    else if (tab === 0) preview.show(previewSlot);
    else if (tab === 2) preview.show(compareSlot);
    else preview.hide();

    if (tab === 1) renderText();
    if (tab === 2) {
      const digital = record?.type === "digital" || record?.type === "mixed";
      at("[data-visual-controls]").hidden = entry?.format !== "pdf";
      visualToggle.disabled = current.busy || !eligible;
      visualToggle.hidden = digital;
      openEditor.hidden = !digital;
      openEditor.disabled = current.busy;
      visualToggle.setAttribute("aria-pressed", String(visual));
      at("[data-compare-title]").textContent = visual ? "Pratinjau perubahan" : "Dokumen asli";
      setMessage(at("[data-visual-hint]"), digital ? "Buka editor untuk mengganti teks digital atau mengisi formulir." :
        visual ? "Pilih kata di pratinjau, lalu masukkan teks pengganti." :
        eligible ? "" : "Edit tampilan tersedia pada halaman scan yang telah diproses dengan OCR.");
      setMessage(at("[data-visual-review]"), record?.visualReview ?
        `OCR ulang melepas ${record.visualReview} perubahan tampilan karena kata sasaran tidak lagi cocok.` : "");
      renderWords();
    }
    picker.hidden = !entry;
    grid.setActive(Boolean(tab === 0 && entry));
    if (entry) {
      const reset = gridEntry !== entry;
      if (reset) {
        gridEntry = entry;
        pageCards = Array.from({ length: entry.pageCount }, (_, index) => ({ id: String(index + 1), number: index + 1 }));
      }
      grid.set(pageCards, { reset });
    }
  }

  function replaceText(record, value) {
    if ((record.editedText ?? null) === value) return;
    if (!record.history) {
      record.history = [null];
      record.historyIndex = 0;
    }
    record.history.splice(record.historyIndex + 1, record.history.length, value);
    if (record.history.length > 61) record.history.splice(1, 1);
    record.historyIndex = record.history.length - 1;
    if (value === null) delete record.editedText;
    else record.editedText = value;
    callbacks.onTextEdited();
  }

  function travelHistory(step) {
    const record = result();
    const next = record.historyIndex + step;
    if (next < 0 || next >= record.history.length) return;
    record.historyIndex = next;
    const value = record.history[next];
    if (value === null) delete record.editedText;
    else record.editedText = value;
    callbacks.onTextEdited();
    textarea.focus();
  }

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      setMessage(at("[data-copy-message]"), "Teks disalin.");
    } catch {
      setMessage(at("[data-copy-message]"), "Browser meminta izin papan klip. Pilih teks lalu gunakan Ctrl+C atau perintah salin perangkat.");
    }
  }

  function searchNext() {
    const value = search.value.trim().toLocaleLowerCase("id-ID");
    if (!value || !current.entry) return;
    const key = `${current.entry.id}:${current.textLayout}:${value}`;
    if (queryKey !== key) { queryPosition = 0; queryKey = key; }
    const matches = [];
    let offset = 0;
    for (const [number, record] of orderedResults(current.entry)) {
      const pageText = resultText(record, { layout: current.textLayout }).replace(/\r\n?/gu, "\n");
      const text = pageText.toLocaleLowerCase("id-ID");
      for (let index = text.indexOf(value); index !== -1; index = text.indexOf(value, index + value.length)) matches.push({ number, index, offset });
      offset += pageText.length + pageTextSeparator.length;
    }
    if (!matches.length) {
      setMessage(at("[data-search-message]"), "Teks yang dicari tidak ditemukan.");
      return;
    }
    const index = queryPosition % matches.length;
    const match = matches[index];
    queryPosition += 1;
    callbacks.onNavigate(match.number);
    setMessage(at("[data-search-message]"), `Hasil ${index + 1} dari ${matches.length} pada halaman ${match.number}.`);
    textarea.focus();
    const start = match.index + (allPages() ? match.offset : 0);
    textarea.setSelectionRange(start, start + value.length);
    updateCopySelection();
  }

  for (const [index, button] of tabButtons.entries()) {
    button.addEventListener("click", () => showTab(index));
    button.addEventListener("keydown", event => {
      const target = { ArrowLeft: (index + 2) % 3, ArrowRight: (index + 1) % 3, Home: 0, End: 2 }[event.key];
      if (target === undefined) return;
      event.preventDefault();
      showTab(target, true);
    });
  }
  at("[data-prev]").addEventListener("click", () => callbacks.onNavigate(current.page - 1, true));
  at("[data-next]").addEventListener("click", () => callbacks.onNavigate(current.page + 1, true));
  textarea.addEventListener("input", () => { if (!textarea.readOnly && result()) replaceText(result(), textarea.value); });
  for (const event of ["select", "keyup", "pointerup"]) textarea.addEventListener(event, updateCopySelection);
  at("[data-undo]").addEventListener("click", () => travelHistory(-1));
  at("[data-redo]").addEventListener("click", () => travelHistory(1));
  at("[data-reset-text]").addEventListener("click", () => replaceText(result(), null));
  scopeInput.addEventListener("change", () => {
    textarea.scrollTop = 0;
    render();
  });
  layoutInput.addEventListener("change", () => {
    queryKey = "";
    textarea.scrollTop = 0;
    setMessage(at("[data-search-message]"));
    callbacks.onTextLayout(layoutInput.value);
  });
  at("[data-text-size]").addEventListener("change", event => { textarea.style.fontSize = `${event.target.value}px`; });
  at("[data-wrap]").addEventListener("change", event => { textarea.wrap = event.target.checked ? "soft" : "off"; });
  at("[data-copy-selection]").addEventListener("click", () => void copy(textarea.value.slice(textarea.selectionStart, textarea.selectionEnd)));
  at("[data-copy-page]").addEventListener("click", () => void copy(textarea.value));
  at("[data-copy-all]").addEventListener("click", () => void copy(allPages() ? textarea.value : documentText(current.entry, { layout: current.textLayout })));
  at("[data-search]").addEventListener("click", searchNext);
  search.addEventListener("keydown", event => { if (event.key === "Enter") searchNext(); });
  confidence.addEventListener("change", renderWords);
  low.addEventListener("change", renderWords);
  openEditor.addEventListener("click", () => callbacks.onOpenEditor());
  visualToggle.addEventListener("click", () => {
    visualMode = !visualMode;
    const word = result()?.words[selectedWord];
    if (word) wordInput.value = wordValue(word, visualMode);
    setMessage(wordMessage);
    render();
  });
  words.addEventListener("click", event => {
    const button = event.target.closest("[data-word-index]");
    if (button) selectWord(Number(button.dataset.wordIndex));
  });
  at("[data-next-low]").addEventListener("click", () => {
    const items = result()?.words ?? [];
    for (let step = 1; step <= items.length; step += 1) {
      const index = (selectedWord + step) % items.length;
      if (items[index].confidence !== null && items[index].confidence < 70) { selectWord(index, true); return; }
    }
  });
  wordInput.addEventListener("keydown", event => { if (event.key === "Enter") saveWord.click(); });
  saveWord.addEventListener("click", () => {
    const word = result()?.words[selectedWord];
    if (!word || current.busy) return;
    const value = wordInput.value.trim();
    if (editingVisual()) {
      try {
        word.visualEdit = preview.planEdit(word, value);
      } catch (error) {
        setMessage(wordMessage, error.message);
        return;
      }
      callbacks.onVisualEdited();
      setMessage(wordMessage, "Perubahan tampil di pratinjau. Unduh PDF dengan Perubahan di panel ekspor.");
      return;
    }
    if (value === word.text) delete word.edited;
    else word.edited = value;
    callbacks.onWordEdited(word);
    setMessage(wordMessage, "Koreksi kata disimpan.");
  });
  resetWord.addEventListener("click", () => {
    const word = result()?.words[selectedWord];
    if (!word || current.busy) return;
    if (editingVisual()) {
      delete word.visualEdit;
      wordInput.value = wordValue(word, true);
      callbacks.onVisualEdited();
      setMessage(wordMessage, "Perubahan tampilan kata dibatalkan.");
      return;
    }
    delete word.edited;
    wordInput.value = word.text;
    callbacks.onWordEdited(word);
    setMessage(wordMessage, "Kata awal dipulihkan.");
  });
  txtLink.href = "#";
  txtLink.addEventListener("click", event => callbacks.onTxtResult(event, txtLink, allPages() ? undefined : current.page));
  showTab(0);

  return {
    update(state, followPage = false) {
      const record = state.entry?.results.get(state.page);
      if (state.entry !== current?.entry) visualMode = false;
      if (state.entry !== current?.entry || state.page !== current?.page || record !== displayedRecord) {
        selectedWord = -1;
        setMessage(at("[data-copy-message]"));
        setMessage(wordMessage);
      }
      displayedRecord = record;
      current = state;
      render();
      if (followPage && state.entry) grid.show(String(state.page));
    },
    activate(value) {
      active = value;
      if (value) render();
      else { grid.setActive(false); preview.hide(); }
    },
    showText() { showTab(1); },
  };
}
