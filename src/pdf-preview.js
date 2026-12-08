import { createPdfSession } from "./pdf-renderer.js";
import { element, glyph, openDialog } from "./tool-ui.js";

export function createPreview({ stage, paper, pageImage, status, onChange }) {
  let session;
  let render;
  let reading;
  let selectedPage = { number: 0, total: 0, dimensions: null };

  function showStatus(message, busy = false) {
    stage.setAttribute("aria-busy", String(busy));
    paper.hidden = Boolean(message);
    status.hidden = !message;
    status.textContent = message;
    onChange(selectedPage);
  }

  function releaseCanvas() {
    const old = pageImage.querySelector("canvas");
    if (old) old.width = old.height = 0;
    pageImage.replaceChildren();
  }

  async function showPage(number, rotation = 0) {
    if (!session || number < 1 || number > selectedPage.total) return;
    render?.abort();
    const controller = new AbortController();
    render = controller;
    selectedPage = { number, total: selectedPage.total, dimensions: null };
    showStatus("Memuat pratinjau…", true);

    try {
      const { canvas, dimensions } = await session.render(number, rotation, 1200, controller.signal);
      if (controller.signal.aborted) {
        canvas.width = canvas.height = 0;
        return;
      }
      releaseCanvas();
      pageImage.append(canvas);
      paper.style.setProperty("--page-ratio", dimensions.width / dimensions.height);
      selectedPage.dimensions = dimensions;
      showStatus("");
    } catch {
      if (!controller.signal.aborted) showStatus("Halaman ini tidak dapat ditampilkan.");
    }
  }

  function close() {
    render?.abort();
    render = undefined;
    session?.close();
    session = undefined;
    reading = undefined;
    selectedPage = { number: 0, total: 0, dimensions: null };
    releaseCanvas();
  }

  async function open(file, { number = 1, rotation = 0 } = {}) {
    close();
    const source = createPdfSession(file);
    session = source;
    reading = source;
    showStatus("Memuat pratinjau…", true);
    try {
      const document = await source.ready();
      if (reading !== source) return;
      if (!document.numPages) {
        showStatus("PDF ini tidak memiliki halaman.");
        return;
      }
      selectedPage.total = document.numPages;
      await showPage(Math.min(number, document.numPages), rotation);
    } catch (error) {
      if (reading === source) {
        showStatus(error.message === "PDF ini terkunci dengan sandi." ? error.message : "Pratinjau PDF tidak dapat dimuat.");
      }
    }
  }

  return { open, showPage, close };
}

export function openPdfPreview(file, { number = 1, rotation = 0, single = false, title = file.name } = {}) {
  const body = element("div", "dialog-preview");
  body.innerHTML = `<div class="preview-stage"><div class="preview-paper" hidden><div class="page-image" aria-hidden="true"></div></div>
    <p class="preview-status" role="status">Memuat pratinjau…</p></div>
    <div class="page-nav dialog-nav" role="group" aria-label="Navigasi pratinjau">
      <button type="button" class="icon-button" aria-label="Halaman sebelumnya" data-prev>${glyph("chevron-left")}</button>
      <span aria-live="polite"></span>
      <button type="button" class="icon-button" aria-label="Halaman berikutnya" data-next>${glyph("chevron-right")}</button>
    </div>`;
  const previous = body.querySelector("[data-prev]");
  const next = body.querySelector("[data-next]");
  const numberLabel = body.querySelector(".dialog-nav span");
  let current = number;
  const preview = createPreview({
    stage: body.querySelector(".preview-stage"),
    paper: body.querySelector(".preview-paper"),
    pageImage: body.querySelector(".page-image"),
    status: body.querySelector(".preview-status"),
    onChange(page) {
      current = page.number || number;
      previous.hidden = next.hidden = single;
      previous.disabled = page.number <= 1;
      next.disabled = page.number >= page.total;
      numberLabel.textContent = single ? `Halaman asal ${number}` : `Halaman ${page.number} / ${page.total}`;
    },
  });
  previous.addEventListener("click", () => void preview.showPage(current - 1));
  next.addEventListener("click", () => void preview.showPage(current + 1));
  const dialog = openDialog(`Pratinjau ${title}`, body);
  dialog.classList.add("pdf-dialog");
  dialog.addEventListener("close", preview.close, { once: true });
  void preview.open(file, { number, rotation });
}
