import {
  PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRef, PDFStream, clip,
  concatTransformationMatrix, degrees, endPath, pushGraphicsState, rectangle,
} from "./vendor/pdf-lib.esm.min.js";
import { normalizeRotation, pdfFilename, pdfStem, splitPlan, visiblePage } from "./pdf-plan.js";

export class PdfToolError extends Error {}

const name = value => PDFName.of(value);
const interactiveFormError = "PDF dengan formulir interaktif belum didukung untuk pengaturan halaman.";
// The bundled pdf-lib error is a plain Error in the browser build.
export const isEncryptedPdfError = error => error?.message?.startsWith("Input document to `PDFDocument.load` is encrypted");

export function pdfError(error, fallback = "PDF tidak bisa diproses. Periksa kembali file aslinya.") {
  if (error instanceof PdfToolError) return error.message;
  if (isEncryptedPdfError(error)) return "PDF terkunci atau dilindungi sandi.";
  if (error instanceof RangeError || /out of memory|array buffer allocation/i.test(error?.message ?? "")) {
    return "Memori browser tidak cukup. Coba gunakan file lebih kecil atau proses lebih sedikit halaman.";
  }
  return fallback;
}

async function importPermittedPages(bytes, wasmBinary) {
  const { savePdfiumDocument, withPdfiumDocument } = await import("./pdfium.js");
  const unsupported = "Jenis proteksi PDF ini belum didukung oleh Merge.";
  const copyFailed = "Halaman PDF ini gagal disalin untuk penggabungan.";
  return withPdfiumDocument(bytes, wasmBinary, (api, source) => {
    if (!source) {
      const passwordRequired = 4;
      const unsupportedSecurity = 5;
      const error = api.FPDF_GetLastError();
      if (error === passwordRequired) throw new PdfToolError("PDF ini memerlukan sandi untuk dibuka. Gunakan salinan yang boleh digabungkan dari pemilik dokumen.");
      if (error === unsupportedSecurity) throw new PdfToolError(unsupported);
      throw new PdfToolError("Struktur PDF tidak dapat dibaca. Periksa file asli.");
    }

    const revision = api.FPDF_GetSecurityHandlerRevision(source);
    if (revision < 2) throw new PdfToolError(unsupported);
    // The combined file is unrestricted. Every permission defined for this PDF's revision must allow access.
    const requiredPermissions = revision === 2 ? 0x3c : 0xf3c;
    if ((api.FPDF_GetDocUserPermissions(source) & requiredPermissions) !== requiredPermissions) {
      throw new PdfToolError("Izin PDF ini membatasi pembuatan salinan untuk Merge. Gunakan salinan yang boleh digabungkan dari pemilik dokumen.");
    }

    const pageCount = api.FPDF_GetPageCount(source);
    if (!pageCount) throw new PdfToolError("PDF ini tidak memiliki halaman.");
    const hasSignatures = api.FPDF_GetSignatureCount(source) > 0;
    const formType = api.FPDF_GetFormType(source);
    if (formType > 1 || (formType === 1 && !hasSignatures)) throw new PdfToolError(interactiveFormError);

    const limitations = [];
    if (api.FPDFBookmark_GetFirstChild(source, 0)) limitations.push("markah dokumen");
    if (api.FPDF_CountNamedDests(source)) limitations.push("tautan antarhalaman");
    if (api.FPDFDoc_GetAttachmentCount(source)) limitations.push("lampiran tingkat dokumen");
    if (api.FPDFCatalog_IsTagged(source)) limitations.push("struktur aksesibilitas");
    if (api.FPDF_GetPageLabel(source, 0, 0, 0)) limitations.push("label halaman khusus");
    if (api.FPDFDoc_GetJavaScriptActionCount(source)) limitations.push("skrip tingkat dokumen");
    if (["Title", "Author", "Subject", "Keywords"].some(tag => api.FPDF_GetMetaText(source, tag, 0, 0) > 2)) {
      limitations.push("metadata judul, penulis, subjek, atau kata kunci");
    }

    const copy = api.FPDF_CreateNewDocument();
    if (!copy) throw new PdfToolError(copyFailed);
    try {
      if (!api.FPDF_ImportPagesByIndex(copy, source, 0, 0, 0) || api.FPDF_GetPageCount(copy) !== pageCount) {
        throw new PdfToolError(copyFailed);
      }
      return { data: savePdfiumDocument(api, copy), pageCount, hasSignatures, limitations };
    } finally { api.FPDF_CloseDocument(copy); }
  });
}

async function openPageSource(file, { merge = false, wasmBinary } = {}) {
  const data = new Uint8Array(await file.arrayBuffer());
  let pdf;
  let imported;
  try {
    pdf = await PDFDocument.load(data, { updateMetadata: false });
  } catch (error) {
    if (!merge || !isEncryptedPdfError(error)) throw error;
    imported = await importPermittedPages(data, wasmBinary);
    pdf = await PDFDocument.load(imported.data, { updateMetadata: false });
    if (pdf.getPageCount() !== imported.pageCount) throw new PdfToolError("Hasil salinan halaman PDF tidak lengkap.");
  }
  if (!pdf.getPageCount()) throw new PdfToolError("PDF ini tidak memiliki halaman.");
  const structure = inspectStructure(pdf);
  if (imported) {
    structure.hasSignatures ||= imported.hasSignatures;
    structure.limitations = [...new Set([...imported.limitations, ...structure.limitations])];
  }
  return { pdf, ...structure };
}

function containsOnlySignatureFields(fields) {
  const { context } = fields;
  const pending = fields.asArray().map(reference => ({ reference }));
  const seen = new Set();
  while (pending.length) {
    const { reference, parentType } = pending.pop();
    const field = context.lookup(reference);
    if (!(field instanceof PDFDict) || seen.has(field)) return false;
    seen.add(field);
    const type = field.lookup(name("FT")) ?? parentType;
    if (type && type !== name("Sig")) return false;
    const children = field.lookup(name("Kids"));
    if (children instanceof PDFArray && children.size()) {
      for (const child of children.asArray()) pending.push({ reference: child, parentType: type });
    } else if (!type) return false;
  }
  return true;
}

function isSignatureWidget(widget) {
  const seen = new Set();
  for (let field = widget; field instanceof PDFDict && !seen.has(field); field = field.lookup(name("Parent"))) {
    const type = field.lookup(name("FT"));
    if (type) return type === name("Sig");
    seen.add(field);
  }
  return false;
}

function inspectStructure(pdf) {
  const { catalog, context } = pdf;
  const acroForm = catalog.lookupMaybe(name("AcroForm"), PDFDict);
  const fields = acroForm?.lookupMaybe(name("Fields"), PDFArray);
  if (acroForm?.has(name("XFA")) || (fields?.size() && !containsOnlySignatureFields(fields))) {
    throw new PdfToolError(interactiveFormError);
  }
  const signatureWidgets = [];
  let internalLinks = false;
  for (const page of pdf.getPages()) {
    const annotations = page.node.Annots();
    for (const [index, reference] of (annotations?.asArray() ?? []).entries()) {
      const annotation = context.lookup(reference);
      if (!(annotation instanceof PDFDict)) continue;
      if (annotation.lookup(name("Subtype")) === name("Widget")) {
        if (!isSignatureWidget(annotation)) throw new PdfToolError(interactiveFormError);
        signatureWidgets.push({ annotations, index, annotation });
        continue;
      }
      if (annotation.has(name("Dest")) || annotation.lookupMaybe(name("A"), PDFDict)?.get(name("S")) === name("GoTo")) {
        internalLinks = true;
      }
    }
  }

  const named = catalog.lookupMaybe(name("Names"), PDFDict);
  const limitations = [];
  if (catalog.has(name("Outlines"))) limitations.push("markah dokumen");
  if (internalLinks || catalog.has(name("Dests")) || named?.has(name("Dests"))) limitations.push("tautan antarhalaman");
  if (named?.has(name("EmbeddedFiles")) || catalog.has(name("AF")) || catalog.has(name("Collection"))) limitations.push("lampiran tingkat dokumen");
  if (catalog.has(name("StructTreeRoot"))) limitations.push("struktur aksesibilitas");
  if (catalog.has(name("PageLabels"))) limitations.push("label halaman khusus");
  if (named?.has(name("JavaScript"))) limitations.push("skrip tingkat dokumen");
  if (pdf.getTitle() || pdf.getAuthor() || pdf.getSubject() || pdf.getKeywords()) limitations.push("metadata judul, penulis, subjek, atau kata kunci");
  const hasSignatures = Boolean(catalog.has(name("Perms")) || fields?.size() || signatureWidgets.length);
  return { limitations, hasSignatures, signatureWidgets };
}

export async function inspectPdf(file, options) {
  const { pdf, limitations, hasSignatures } = await openPageSource(file, options);
  return { pageCount: pdf.getPageCount(), limitations, hasSignatures };
}

function signatureAppearanceStamp(widget) {
  const { context } = widget;
  const appearance = widget.lookup(name("AP"));
  if (!(appearance instanceof PDFDict)) return undefined;
  let normal = appearance.get(name("N"));
  const states = context.lookup(normal);
  if (states instanceof PDFDict) {
    const state = widget.lookup(name("AS"));
    normal = state instanceof PDFName ? states.get(state) : undefined;
  }
  const stream = context.lookup(normal);
  if (!(stream instanceof PDFStream)) return undefined;

  const bounds = widget.lookup(name("Rect"));
  if (!(bounds instanceof PDFArray) || bounds.size() !== 4) return undefined;
  const [left, bottom, right, top] = bounds.asArray().map(value => context.lookup(value));
  if (![left, bottom, right, top].every(value => value instanceof PDFNumber && Number.isFinite(value.asNumber())) ||
      left.asNumber() === right.asNumber() || bottom.asNumber() === top.asNumber()) return undefined;

  const originalFlags = widget.lookup(name("F"));
  const flags = originalFlags instanceof PDFNumber ? originalFlags.asNumber() : 0;
  const readOnly = 1 << 6;
  const locked = 1 << 7;
  const lockedContents = 1 << 9;
  return context.register(context.obj({
    Type: "Annot", Subtype: "Stamp", Rect: bounds.clone(), F: flags | readOnly | locked | lockedContents,
    AP: { N: normal instanceof PDFRef ? normal : context.register(stream) },
  }));
}

async function editablePdf(file, allowUnsignedCopy, options) {
  const { pdf, hasSignatures, signatureWidgets } = await openPageSource(file, options);
  if (hasSignatures && allowUnsignedCopy !== true) {
    throw new PdfToolError("Konfirmasi pembuatan salinan tanpa tanda tangan digital sebelum mengekspor PDF.");
  }
  // Keep only the appearance. A copied signature value would refer to the original file's bytes.
  for (const { annotations, index, annotation } of signatureWidgets.reverse()) {
    const stamp = signatureAppearanceStamp(annotation);
    if (stamp) annotations.set(index, stamp);
    else annotations.remove(index);
  }
  return pdf;
}

async function pdfResult(document, filename) {
  const bytes = await document.save({ addDefaultPage: false, updateFieldAppearances: false });
  return { name: filename, pageCount: document.getPageCount(), blob: new Blob([bytes], { type: "application/pdf" }) };
}

export async function exportArranged({ file, pages, filename, allowUnsignedCopy }, report = () => {}) {
  const source = await editablePdf(file, allowUnsignedCopy);
  if (!pages.length) throw new PdfToolError("Tambahkan setidaknya satu halaman sebelum menyimpan.");
  if (pages.some(page => !Number.isInteger(page.index) || page.index < 0 || page.index >= source.getPageCount() || !Number.isInteger(page.rotation / 90))) {
    throw new PdfToolError("Susunan halaman tidak valid.");
  }

  report(0, pages.length, "Menyalin halaman PDF…");
  const document = await PDFDocument.create();
  const copied = await document.copyPages(source, pages.map(page => page.index));
  for (const [index, page] of copied.entries()) {
    page.setRotation(degrees(normalizeRotation(page.getRotation().angle + pages[index].rotation)));
    document.addPage(page);
  }
  report(pages.length, pages.length, "Menyiapkan unduhan PDF…");
  return pdfResult(document, pdfFilename(filename, `${pdfStem(file.name)}-arranged.pdf`));
}

export async function exportSplit({ file, settings, allowUnsignedCopy }, report = () => {}, emit = () => {}) {
  const source = await editablePdf(file, allowUnsignedCopy);
  const { groups, error } = splitPlan(settings, source.getPageCount());
  if (error) throw new PdfToolError(error);
  const stem = pdfStem(file.name);
  const digits = Math.max(2, String(groups.length).length);

  for (const [index, group] of groups.entries()) {
    report(index, groups.length, `Membuat file ${index + 1} dari ${groups.length}…`);
    const numbers = group.pages ?? Array.from({ length: group.last - group.first + 1 }, (_, offset) => group.first + offset);
    const document = await PDFDocument.create();
    for (const page of await document.copyPages(source, numbers.map(number => number - 1))) document.addPage(page);
    const sequence = String(index + 1).padStart(digits, "0");
    const suffix = settings.mode === "picks" ? "selected" : `${settings.mode === "each" ? "page" : "part"}-${sequence}`;
    emit(await pdfResult(document, `${stem}-${suffix}.pdf`));
  }
}

function transformPoints(points, scale, x, y) {
  const result = points.clone();
  for (let index = 0; index < points.size(); index++) {
    const value = points.lookup(index);
    if (value instanceof PDFNumber) {
      const offset = index % 2 === 0 ? x : y;
      result.set(index, PDFNumber.of(value.asNumber() * scale + offset));
    }
  }
  return result;
}

function transformBounds(dictionary, keys, scale, x = 0, y = 0) {
  for (const key of keys) {
    const bounds = dictionary.lookup(key);
    if (bounds instanceof PDFArray) dictionary.set(key, transformPoints(bounds, scale, x, y));
  }
}

function transformAnnotations(page, scale, x, y) {
  const annotations = page.node.Annots();
  if (!annotations) return;
  const positions = ["Rect", "QuadPoints", "Vertices", "L", "CL"].map(name);
  const inkList = name("InkList");
  for (let index = 0; index < annotations.size(); index++) {
    const annotation = annotations.lookup(index);
    if (!(annotation instanceof PDFDict)) continue;
    transformBounds(annotation, positions, scale, x, y);
    transformBounds(annotation, [name("RD")], scale);

    const strokes = annotation.lookup(inkList);
    if (!(strokes instanceof PDFArray)) continue;
    const result = strokes.clone();
    for (let stroke = 0; stroke < strokes.size(); stroke++) {
      const points = strokes.lookup(stroke);
      if (points instanceof PDFArray) result.set(stroke, transformPoints(points, scale, x, y));
    }
    annotation.set(inkList, result);
  }
}

function fitMergedPage(page, frame) {
  const { left, bottom, right, top, rotation } = visiblePage(page);
  const sideways = rotation === 90 || rotation === 270;
  const width = sideways ? frame.height : frame.width;
  const height = sideways ? frame.width : frame.height;
  const sourceWidth = right - left;
  const sourceHeight = top - bottom;
  if ([width, height, sourceWidth, sourceHeight].some(size => !Number.isFinite(size) || size <= 0)) {
    throw new PdfToolError("Ukuran salah satu halaman PDF tidak valid.");
  }

  const scale = Math.min(width / sourceWidth, height / sourceHeight);
  const x = (width - sourceWidth * scale) / 2 - left * scale;
  const y = (height - sourceHeight * scale) / 2 - bottom * scale;
  const { node } = page;
  const contents = node.Contents();
  if (contents) {
    // Keep content outside the original visible area from spilling into the margins.
    const { context } = node;
    const start = context.register(context.contentStream([
      pushGraphicsState(), concatTransformationMatrix(scale, 0, 0, scale, x, y),
      rectangle(left, bottom, sourceWidth, sourceHeight), clip(), endPath(),
    ]));
    const streams = contents instanceof PDFArray ? contents.asArray() : [node.get(name("Contents"))];
    node.set(name("Contents"), context.obj([start, ...streams, context.getPopGraphicsStateContentStream()]));
  }

  if (scale !== 1 || x !== 0 || y !== 0) {
    transformAnnotations(page, scale, x, y);
    transformBounds(node, [PDFName.BleedBox, PDFName.TrimBox, PDFName.ArtBox], scale, x, y);
  }
  page.setMediaBox(0, 0, width, height);
  page.setCropBox(0, 0, width, height);
  if (frame.unit === 1) node.delete(name("UserUnit"));
  else node.set(name("UserUnit"), PDFNumber.of(frame.unit));
}

export async function exportMerged({ files, filename, pageSize = "first", allowUnsignedCopy }, report = () => {}, { wasmBinary } = {}) {
  if (files.length < 2) throw new PdfToolError("Pilih minimal dua PDF yang valid.");
  if (!["first", "presentation", "original"].includes(pageSize)) throw new PdfToolError("Pilihan ukuran halaman tidak valid.");
  const document = await PDFDocument.create();
  let frame = pageSize === "presentation" ? { width: 960, height: 540, unit: 1 } : null;
  for (const [index, file] of files.entries()) {
    report(index, files.length, `Menggabungkan dokumen ${index + 1} dari ${files.length}…`);
    const source = await editablePdf(file, allowUnsignedCopy, { merge: true, wasmBinary });
    if (pageSize === "first" && index === 0) {
      const first = source.getPage(0);
      const { width, height } = visiblePage(first);
      const unit = first.node.lookup(name("UserUnit"));
      frame = { width, height, unit: unit instanceof PDFNumber && unit.asNumber() > 0 ? unit.asNumber() : 1 };
    }
    for (const page of await document.copyPages(source, source.getPageIndices())) {
      if (frame) fitMergedPage(page, frame);
      document.addPage(page);
    }
  }
  report(files.length, files.length, "Menyiapkan unduhan PDF…");
  return pdfResult(document, pdfFilename(filename, "merged-document.pdf"));
}
