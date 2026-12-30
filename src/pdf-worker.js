import { exportArranged, exportMerged, exportSplit, inspectPdf, pdfError } from "./pdf-edit.js";
import { pdfStem } from "./pdf-plan.js";
import { applyWatermark } from "./watermark-export.js";

function outputName(filename, usedNames) {
  const stem = pdfStem(filename);
  let candidate = `${stem}-watermark.pdf`;
  let suffix = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${stem}-watermark-${suffix}.pdf`;
    suffix += 1;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

async function processBatch({ files, watermark, settings }) {
  const imageBytes = new Uint8Array(await watermark.arrayBuffer());
  const usedNames = new Set();

  for (const [index, file] of files.entries()) {
    self.postMessage({ type: "progress", index, total: files.length });
    try {
      const blob = await applyWatermark(file, imageBytes, settings);
      const name = outputName(file.name, usedNames);
      self.postMessage({ type: "file", result: { name, blob } });
    } catch (error) {
      self.postMessage({ type: "file", result: { name: file.name, error: pdfError(error) } });
    }
  }
}

async function createArchive(files) {
  await import("./vendor/jszip.min.js");
  const zip = new self.JSZip();
  for (const { name, blob } of files) zip.file(name, blob);
  return zip.generateAsync({ type: "blob", streamFiles: true }, ({ percent }) => {
    report(percent, 100, "Menyiapkan ZIP…");
  });
}

const report = (completed, total, message) => self.postMessage({ type: "progress", completed, total, message });
const sendFile = result => self.postMessage({ type: "file", result });
const rasterWaiters = new Map();

function requestRaster(number) {
  return new Promise((resolve, reject) => {
    rasterWaiters.set(number, { resolve, reject });
    self.postMessage({ type: "ocr-raster", number });
  });
}

async function inspectFiles(files, merge) {
  const entries = [];
  for (const [index, file] of files.entries()) {
    report(index, files.length, `Memeriksa PDF ${index + 1} dari ${files.length}…`);
    try {
      entries.push(await inspectPdf(file, { merge }));
    } catch (error) {
      entries.push({ error: pdfError(error) });
    }
  }
  return entries;
}

self.addEventListener("message", async ({ data }) => {
  if (data.type === "ocr-raster-result") {
    const waiter = rasterWaiters.get(data.number);
    rasterWaiters.delete(data.number);
    if (data.error) waiter?.reject(new Error(data.error));
    else waiter?.resolve(data.raster);
    return;
  }
  try {
    const result = { type: "done" };
    switch (data.type) {
      case "batch": await processBatch(data); break;
      case "zip": result.archive = await createArchive(data.files); break;
      case "inspect": result.entries = await inspectFiles(data.files, data.merge === true); break;
      case "arrange": sendFile(await exportArranged(data, report)); break;
      case "split": await exportSplit(data, report, sendFile); break;
      case "merge": sendFile(await exportMerged(data, report)); break;
      case "editor-text": {
        const { inspectNativeText } = await import("./edit-pdf/native.js");
        result.items = await inspectNativeText(data);
        break;
      }
      case "editor-replace": {
        const { replaceNativeText } = await import("./edit-pdf/native.js");
        result.blob = await replaceNativeText(data);
        break;
      }
      case "editor-export": {
        const { exportEditedPdf } = await import("./edit-pdf/export.js");
        result.output = await exportEditedPdf(data);
        break;
      }
      case "ocr-export": {
        const { exportSearchablePdf, SearchableError } = await import("./ocr/searchable.js");
        try { result.output = await exportSearchablePdf(data, { requestRaster, report }); }
        catch (error) {
          const fallback = data.visual ? "PDF dengan perubahan gagal dibuat dari dokumen ini." : "PDF yang dapat dicari gagal dibuat dari dokumen ini.";
          throw new Error(error instanceof SearchableError ? error.message : pdfError(error, fallback));
        }
        break;
      }
      default: throw new Error();
    }
    self.postMessage(result);
  } catch (error) {
    self.postMessage({ type: "error", message: data.type === "ocr-export" || data.type.startsWith("editor-") ? error.message : pdfError(error) });
  }
});
