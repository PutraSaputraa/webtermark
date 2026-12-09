import { createPdfSession } from "../pdf-renderer.js";
import { runPdfWorker } from "../tool-ui.js";
import { renderOriginal } from "./documents.js";
import { documentText, orderedResults, sourceStem, uniqueNames } from "./model.js";
import { drawVisualEdits } from "./visual-edit.js";

const fold = text => text.normalize("NFC").replace(/\s+/gu, "").toLocaleLowerCase("id-ID");

export async function verifySearchable(output, signal) {
  const session = createPdfSession(output.blob);
  const abort = () => session.close();
  signal.addEventListener("abort", abort, { once: true });
  try {
    const pdf = await session.ready();
    signal.throwIfAborted();
    if (pdf.numPages !== output.pageCount) throw new Error("Jumlah halaman PDF hasil tidak sesuai.");
    for (const { number, words } of output.checks) {
      const page = await pdf.getPage(number);
      const text = fold((await page.getTextContent()).items.map(item => item.str ?? "").join(" "));
      page.cleanup();
      if (!words.every(word => text.includes(fold(word)))) throw new Error(`Lapisan teks pada halaman ${number} belum lolos verifikasi.`);
      signal.throwIfAborted();
    }
  } finally {
    signal.removeEventListener("abort", abort);
    session.close();
  }
}

export async function createSearchable(entry, included, options, signal, onProgress) {
  const session = entry.format === "pdf" ? createPdfSession(entry.file) : undefined;
  const abort = () => session?.close();
  signal.addEventListener("abort", abort, { once: true });
  try {
    const { output } = await runPdfWorker({
      type: "ocr-export",
      entry: { file: entry.file, format: entry.format, width: entry.width, height: entry.height },
      records: orderedResults(entry).map(([number, result]) => {
        const { words, forceRaster, toPdf } = result;
        return { number, words, forceRaster, toPdf };
      }),
      included, reconstruct: options.reconstruct, imageSize: options.imageSize, visual: options.visual,
    }, {
      signal,
      onUpdate(data, worker) {
        if (data.type === "progress") onProgress(data.message, data.completed, data.total);
        if (data.type === "ocr-raster") {
          void (async () => {
            let canvas;
            try {
              const prepared = await renderOriginal(entry, data.number, {
                session, signal, preset: entry.format === "pdf" ? "precise" : undefined, exportImage: true, omitAnnotations: true,
              });
              canvas = prepared.canvas;
              if (options.visual) drawVisualEdits(canvas, entry.results.get(data.number).words);
              const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
              if (!blob) throw new Error();
              const downscaled = entry.format !== "pdf" && (canvas.width < entry.width || canvas.height < entry.height);
              if (!signal.aborted) worker.postMessage({ type: "ocr-raster-result", number: data.number, raster: { blob, downscaled } });
            } catch {
              if (!signal.aborted) worker.postMessage({ type: "ocr-raster-result", number: data.number, error: "Gambar halaman tidak dapat dibuat." });
            } finally {
              if (canvas) canvas.width = canvas.height = 0;
            }
          })();
        }
      },
    });
    onProgress("Memverifikasi halaman dan lapisan teks PDF…");
    await verifySearchable(output, signal);
    return output;
  } finally {
    signal.removeEventListener("abort", abort);
    session?.close();
  }
}

export function txtOutput(entry, options) {
  const suffix = options.page ? `-page-${String(options.page).padStart(2, "0")}` : "";
  return { name: `${sourceStem(entry.file.name)}${suffix}-ocr.txt`, blob: new Blob([documentText(entry, options)], { type: "text/plain;charset=utf-8" }) };
}

export async function zipOutputs(outputs, signal, onProgress) {
  const files = uniqueNames(outputs);
  const { archive } = await runPdfWorker({ type: "zip", files }, {
    signal, onUpdate(data) { if (data.type === "progress") onProgress(data.message, data.completed, data.total); },
  });
  return archive;
}
