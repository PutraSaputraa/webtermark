import { PDFDocument, degrees } from "./vendor/pdf-lib.esm.min.js";
import { isEncryptedPdfError, PdfToolError } from "./pdf-edit.js";
import { visiblePage } from "./pdf-plan.js";
import { memory, savePdfiumDocument, withPdfiumDocument } from "./pdfium.js";
import { includesPage, placeWatermark } from "./watermark.js";

// PDF coordinates start at the lower left before the viewer rotates the page.
function toPdfPoint(page, x, y) {
  switch (page.rotation) {
    case 90: return { x: page.left + y, y: page.bottom + x };
    case 180: return { x: page.right - x, y: page.bottom + y };
    case 270: return { x: page.right - y, y: page.top - x };
    default: return { x: page.left + x, y: page.top - y };
  }
}

function placement(page, aspect, settings) {
  const mark = placeWatermark(page, aspect, settings);
  const origin = toPdfPoint(
    page,
    mark.x - (mark.cosine * mark.width + mark.sine * mark.height) / 2,
    mark.y + (-mark.sine * mark.width + mark.cosine * mark.height) / 2,
  );
  return { ...origin, width: mark.width, height: mark.height, angle: page.rotation - settings.angle };
}

function selectedPages(count, settings) {
  if (count < 1) throw new PdfToolError("PDF ini tidak memiliki halaman.");
  const selected = [];
  for (let index = 0; index < count; index += 1) {
    if (includesPage(index + 1, count, settings)) selected.push(index);
  }
  if (!selected.length) throw new PdfToolError("Rentang halaman tidak ada di PDF ini.");
  return selected;
}

function checkEditingPermissions(api, document) {
  const unsupported = "Pengaturan keamanan PDF ini belum didukung oleh Watermark.";
  if (!document) {
    const passwordRequired = 4;
    const unsupportedSecurity = 5;
    const error = api.FPDF_GetLastError();
    if (error === passwordRequired) throw new PdfToolError("PDF ini memerlukan sandi untuk dibuka.");
    if (error === unsupportedSecurity) throw new PdfToolError(unsupported);
    throw new PdfToolError("Struktur PDF tidak dapat dibaca. Periksa file asli.");
  }
  const revision = api.FPDF_GetSecurityHandlerRevision(document);
  if (revision < 2) throw new PdfToolError(unsupported);
  const permissions = api.FPDF_GetDocUserPermissions(document);
  const modifyContents = 1 << 3;
  if (!(permissions & modifyContents)) {
    throw new PdfToolError("Izin PDF ini melarang perubahan isi. Gunakan salinan yang boleh diedit dari pemilik dokumen.");
  }
  const signatures = api.FPDF_GetSignatureCount(document);
  for (let index = 0; index < signatures; index += 1) {
    const signature = api.FPDF_GetSignatureObject(document, index);
    if (api.FPDFSignatureObj_GetDocMDPPermission(signature)) {
      throw new PdfToolError("Sertifikasi PDF melarang perubahan isi. Gunakan salinan yang boleh diedit dari pemilik dokumen.");
    }
  }
  return { revision, permissions };
}

function drawPdfiumWatermark(api, document, index, stamp, aspect, settings) {
  const page = api.FPDF_LoadPage(document, index);
  const failed = `Watermark gagal dipasang pada halaman ${index + 1}.`;
  if (!page) throw new PdfToolError(failed);
  try {
    memory(api, 24, (ptr, module) => {
      if (!api.FPDF_GetPageBoundingBox(page, ptr)) throw new PdfToolError(failed);
      const [left, top, right, bottom] = module.HEAPF32.subarray(ptr / 4, ptr / 4 + 4);
      const visible = {
        left, top, right, bottom,
        rotation: api.FPDFPage_GetRotation(page) * 90,
        width: api.FPDF_GetPageWidthF(page),
        height: api.FPDF_GetPageHeightF(page),
      };
      const { x, y, width, height, angle } = placement(visible, aspect, settings);
      const radians = angle * Math.PI / 180;
      const cosine = Math.cos(radians);
      const sine = Math.sin(radians);
      module.HEAPF32.set([width * cosine, width * sine, -height * sine, height * cosine, x, y], ptr / 4);

      const object = api.FPDF_NewFormObjectFromXObject(stamp);
      if (!object) throw new PdfToolError(failed);
      if (!api.FPDFPageObj_SetMatrix(object, ptr) || !api.FPDFPage_InsertObjectAtIndex(page, object, api.FPDFPage_CountObjects(page))) {
        api.FPDFPageObj_Destroy(object);
        throw new PdfToolError(failed);
      }
    });
    if (!api.FPDFPage_GenerateContent(page)) throw new PdfToolError(failed);
  } finally { api.FPDF_ClosePage(page); }
}

async function watermarkProtectedPdf(data, imageBytes, settings, wasmBinary) {
  const result = await withPdfiumDocument(data, wasmBinary, async (api, document) => {
    const security = checkEditingPermissions(api, document);
    const pageCount = api.FPDF_GetPageCount(document);
    const selected = selectedPages(pageCount, settings);

    // Reuse one image with transparency across the selected pages.
    const overlay = await PDFDocument.create();
    const image = await overlay.embedPng(imageBytes);
    overlay.addPage([1, 1]).drawImage(image, { x: 0, y: 0, width: 1, height: 1, opacity: settings.opacity / 100 });
    const overlayBytes = await overlay.save();
    const stamp = await withPdfiumDocument(overlayBytes, wasmBinary, (engine, source) =>
      source && engine.FPDF_NewXObjectFromPage(document, source, 0));
    if (!stamp) throw new PdfToolError("Watermark tidak dapat disiapkan.");
    try {
      for (const index of selected) drawPdfiumWatermark(api, document, index, stamp, image.width / image.height, settings);
    } finally { api.FPDF_CloseXObject(stamp); }
    return { bytes: savePdfiumDocument(api, document), pageCount, ...security };
  });

  const valid = await withPdfiumDocument(result.bytes, wasmBinary, (api, document) => document
    && api.FPDF_GetPageCount(document) === result.pageCount
    && api.FPDF_GetSecurityHandlerRevision(document) === result.revision
    && api.FPDF_GetDocUserPermissions(document) === result.permissions);
  if (!valid) throw new PdfToolError("Hasil PDF tidak dapat diverifikasi. File asli tetap tersedia.");
  return result.bytes;
}

export async function applyWatermark(file, imageBytes, settings, { wasmBinary } = {}) {
  const data = new Uint8Array(await file.arrayBuffer());
  let pdf;
  try {
    pdf = await PDFDocument.load(data, { updateMetadata: false });
  } catch (error) {
    if (!isEncryptedPdfError(error)) throw error;
    const bytes = await watermarkProtectedPdf(data, imageBytes, settings, wasmBinary);
    return new Blob([bytes], { type: "application/pdf" });
  }

  const pages = pdf.getPages();
  const selected = selectedPages(pages.length, settings);
  const image = await pdf.embedPng(imageBytes);
  for (const index of selected) {
    const page = pages[index];
    const { angle, ...mark } = placement(visiblePage(page), image.width / image.height, settings);
    page.drawImage(image, { ...mark, rotate: degrees(angle), opacity: settings.opacity / 100 });
  }
  const bytes = await pdf.save({ addDefaultPage: false, updateFieldAppearances: false });
  return new Blob([bytes], { type: "application/pdf" });
}
