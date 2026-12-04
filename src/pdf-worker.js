import { PDFDocument, degrees } from "./vendor/pdf-lib.esm.min.js";
import { includesPage, placeWatermark } from "./watermark.js";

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
  const cleaned = filename.replace(/\.pdf$/i, "").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_");
  const stem = Array.from(cleaned.trim()).slice(0, 110).join("") || "dokumen";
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
      const message = error?.message?.startsWith("Input document to `PDFDocument.load` is encrypted.")
        ? "PDF terkunci atau dilindungi sandi."
        : "PDF tidak bisa diproses. Periksa kembali file aslinya.";
      self.postMessage({ type: "file", result: { name: file.name, error: message } });
    }
  }

  self.postMessage({ type: "done" });
}

async function createArchive(files) {
  await import("./vendor/jszip.min.js");
  const zip = new self.JSZip();
  for (const { name, blob } of files) zip.file(name, blob);
  const archive = await zip.generateAsync({ type: "blob", streamFiles: true });
  self.postMessage({ type: "done", archive });
}

self.addEventListener("message", async ({ data }) => {
  try {
    if (data.type === "zip") await createArchive(data.files);
    else await processBatch(data);
  } catch {
    self.postMessage({ type: "error" });
  }
});
