import { PDFDocument, degrees } from "./vendor/pdf-lib.esm.min.js";
import { includesPage, placeWatermark } from "./watermark.js";
import { exportArranged, exportMerged, exportSplit, inspectPdf, pdfError } from "./pdf-edit.js";
import { pdfStem } from "./pdf-plan.js";

function visiblePage(page) {
  const media = page.getMediaBox();
  const crop = page.getCropBox();
  let left = Math.max(media.x, crop.x);
  let bottom = Math.max(media.y, crop.y);
  let right = Math.min(media.x + media.width, crop.x + crop.width);
  let top = Math.min(media.y + media.height, crop.y + crop.height);

  if (right <= left || top <= bottom) {
    left = media.x;
    bottom = media.y;
    right = media.x + media.width;
    top = media.y + media.height;
  }

  const rotation = (page.getRotation().angle % 360 + 360) % 360;
  const isSideways = rotation === 90 || rotation === 270;
  return {
    left, bottom, right, top, rotation,
    width: isSideways ? top - bottom : right - left,
    height: isSideways ? right - left : top - bottom,
  };
}

// PDF coordinates start at the lower left before the viewer rotates the page.
function toPdfPoint(page, x, y) {
  switch (page.rotation) {
    case 90: return { x: page.left + y, y: page.bottom + x };
    case 180: return { x: page.right - x, y: page.bottom + y };
    case 270: return { x: page.right - y, y: page.top - x };
    default: return { x: page.left + x, y: page.top - y };
  }
}

async function applyWatermark(file, imageBytes, settings) {
  const pdf = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
  const pages = pdf.getPages();
  const selected = pages.filter((_, index) => includesPage(index + 1, pages.length, settings));
  if (!pages.length) return { error: "PDF ini tidak memiliki halaman." };
  if (!selected.length) return { error: "Rentang halaman tidak ada di PDF ini." };

  const image = await pdf.embedPng(imageBytes);
  for (const page of selected) {
    const visible = visiblePage(page);
    const mark = placeWatermark(visible, image.width / image.height, settings);
    const origin = toPdfPoint(
      visible,
      mark.x - (mark.cosine * mark.width + mark.sine * mark.height) / 2,
      mark.y + (-mark.sine * mark.width + mark.cosine * mark.height) / 2,
    );

    page.drawImage(image, {
      ...origin,
      width: mark.width,
      height: mark.height,
      rotate: degrees(visible.rotation - settings.angle),
      opacity: settings.opacity / 100,
    });
  }

  const bytes = await pdf.save({ addDefaultPage: false, updateFieldAppearances: false });
  return { blob: new Blob([bytes], { type: "application/pdf" }) };
}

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
      const result = await applyWatermark(file, imageBytes, settings);
      const name = result.blob ? outputName(file.name, usedNames) : file.name;
      self.postMessage({ type: "file", result: { name, ...result } });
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

async function inspectFiles(files) {
  const entries = [];
  for (const [index, file] of files.entries()) {
    report(index, files.length, `Memeriksa PDF ${index + 1} dari ${files.length}…`);
    try {
      entries.push(await inspectPdf(file));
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
      case "inspect": result.entries = await inspectFiles(data.files); break;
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
