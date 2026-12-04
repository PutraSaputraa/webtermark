import { getDocument, GlobalWorkerOptions, PasswordResponses } from "./vendor/pdf.min.mjs";

const assetUrl = path => new URL(`./vendor/${path}`, import.meta.url).href;
GlobalWorkerOptions.workerSrc = assetUrl("pdf.worker.min.mjs");

export function createPreview({ stage, paper, pageImage, status, onChange }) {
  let documentRequest = 0;
  let pageRequest = 0;
  let loadingTask;
  let renderTask;
  let pdf;
  let selectedPage = { number: 0, total: 0, dimensions: null };

  function showStatus(message, busy = false) {
    stage.setAttribute("aria-busy", String(busy));
    paper.hidden = Boolean(message);
    status.hidden = !message;
    status.textContent = message;
    onChange(selectedPage);
  }

  async function showPage(number) {
    if (!pdf || number < 1 || number > pdf.numPages) return;

    const request = ++pageRequest;
    renderTask?.cancel();
    renderTask = undefined;
    selectedPage = { number, total: pdf.numPages, dimensions: null };
    showStatus("Memuat pratinjau…", true);

    try {
      const page = await pdf.getPage(number);
      if (request !== pageRequest) return;

      const dimensions = page.getViewport({ scale: 1 });
      const scale = 1200 / Math.max(dimensions.width, dimensions.height);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      renderTask = page.render({ canvas, viewport });
      await renderTask.promise;
      page.cleanup();
      if (request !== pageRequest) return;

      renderTask = undefined;
      pageImage.replaceChildren(canvas);
      paper.style.setProperty("--page-ratio", dimensions.width / dimensions.height);
      selectedPage.dimensions = dimensions;
      showStatus("");
    } catch {
      if (request === pageRequest) showStatus("Halaman ini tidak dapat ditampilkan.");
    }
  }

  async function open(file) {
    const request = ++documentRequest;
    pageRequest += 1;
    renderTask?.cancel();
    renderTask = undefined;
    if (loadingTask) void loadingTask.destroy().catch(() => {});
    loadingTask = undefined;
    pdf = undefined;
    selectedPage = { number: 0, total: 0, dimensions: null };
    pageImage.replaceChildren();
    showStatus("Memuat pratinjau…", true);

    let passwordNeeded = false;
    try {
      const source = file
        ? { data: new Uint8Array(await file.arrayBuffer()) }
        : { url: new URL("./sample.pdf", import.meta.url).href };
      if (request !== documentRequest) return;

      const task = getDocument({
        ...source,
        cMapUrl: assetUrl("cmaps/"),
        standardFontDataUrl: assetUrl("standard_fonts/"),
        wasmUrl: assetUrl("wasm/"),
        iccUrl: assetUrl("iccs/"),
        isEvalSupported: false,
      });
      loadingTask = task;
      task.onPassword = (_, reason) => {
        passwordNeeded = reason === PasswordResponses.NEED_PASSWORD || reason === PasswordResponses.INCORRECT_PASSWORD;
        if (request === documentRequest) showStatus("PDF ini terkunci dengan sandi.");
        void task.destroy().catch(() => {});
      };

      const document = await task.promise;
      if (request !== documentRequest) return;
      pdf = document;
      await showPage(1);
    } catch {
      if (request === documentRequest && !passwordNeeded) showStatus("Pratinjau PDF tidak dapat dimuat.");
    }
  }

  return { open, showPage };
}
