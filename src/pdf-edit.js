import {
  PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, clip, concatTransformationMatrix,
  degrees, endPath, pushGraphicsState, rectangle,
} from "./vendor/pdf-lib.esm.min.js";
import { normalizeRotation, pdfFilename, pdfStem, splitPlan, visiblePage } from "./pdf-plan.js";

class PdfToolError extends Error {}

const name = value => PDFName.of(value);

export function pdfError(error, fallback = "PDF tidak bisa diproses. Periksa kembali file aslinya.") {
  if (error instanceof PdfToolError) return error.message;
  if (error?.message?.includes("`PDFDocument.load` is encrypted")) return "PDF terkunci atau dilindungi sandi.";
  if (error instanceof RangeError || /out of memory|array buffer allocation/i.test(error?.message ?? "")) {
    return "Memori browser tidak cukup. Coba gunakan file lebih kecil atau proses lebih sedikit halaman.";
  }
  return fallback;
}

async function openPdf(file) {
  const pdf = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
  if (!pdf.getPageCount()) throw new PdfToolError("PDF ini tidak memiliki halaman.");
  return pdf;
}

function inspectStructure(pdf) {
  const { catalog, context } = pdf;
  const acroForm = catalog.lookupMaybe(name("AcroForm"), PDFDict);
  const fields = acroForm?.lookupMaybe(name("Fields"), PDFArray);
  let interactive = Boolean(catalog.get(name("Perms")) || acroForm?.get(name("XFA")) || fields?.size());
  let internalLinks = false;
  for (const page of pdf.getPages()) {
    const annotations = page.node.Annots();
    for (const reference of annotations?.asArray() ?? []) {
      const annotation = context.lookup(reference);
      if (!(annotation instanceof PDFDict)) continue;
      if (annotation.get(name("Subtype")) === name("Widget")) interactive = true;
      if (annotation.has(name("Dest")) || annotation.lookupMaybe(name("A"), PDFDict)?.get(name("S")) === name("GoTo")) {
        internalLinks = true;
      }
    }
  }

  if (interactive) {
    throw new PdfToolError("PDF dengan formulir interaktif atau tanda tangan digital belum didukung oleh alat pengaturan halaman.");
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
  return limitations;
}

export async function inspectPdf(file) {
  const pdf = await openPdf(file);
  return { pageCount: pdf.getPageCount(), limitations: inspectStructure(pdf) };
}

async function editablePdf(file) {
  const pdf = await openPdf(file);
  inspectStructure(pdf);
  return pdf;
}

async function pdfResult(document, filename) {
  const bytes = await document.save({ addDefaultPage: false, updateFieldAppearances: false });
  return { name: filename, pageCount: document.getPageCount(), blob: new Blob([bytes], { type: "application/pdf" }) };
}

export async function exportArranged({ file, pages, filename }, report = () => {}) {
  const source = await editablePdf(file);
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

export async function exportSplit({ file, settings }, report = () => {}, emit = () => {}) {
  const source = await editablePdf(file);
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

export async function exportMerged({ files, filename, pageSize = "first" }, report = () => {}) {
  if (files.length < 2) throw new PdfToolError("Pilih minimal dua PDF yang valid.");
  if (!["first", "presentation", "original"].includes(pageSize)) throw new PdfToolError("Pilihan ukuran halaman tidak valid.");
  const document = await PDFDocument.create();
  let frame = pageSize === "presentation" ? { width: 960, height: 540, unit: 1 } : null;
  for (const [index, file] of files.entries()) {
    report(index, files.length, `Menggabungkan dokumen ${index + 1} dari ${files.length}…`);
    const source = await editablePdf(file);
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
