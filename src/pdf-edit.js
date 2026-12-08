import { PDFArray, PDFDict, PDFDocument, PDFName, degrees } from "./vendor/pdf-lib.esm.min.js";
import { normalizeRotation, pdfFilename, pdfStem, splitPlan } from "./pdf-plan.js";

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

export async function exportMerged({ files, filename }, report = () => {}) {
  if (files.length < 2) throw new PdfToolError("Pilih minimal dua PDF yang valid.");
  const document = await PDFDocument.create();
  for (const [index, file] of files.entries()) {
    report(index, files.length, `Menyalin dokumen ${index + 1} dari ${files.length}…`);
    const source = await editablePdf(file);
    for (const page of await document.copyPages(source, source.getPageIndices())) document.addPage(page);
  }
  report(files.length, files.length, "Menyiapkan unduhan PDF…");
  return pdfResult(document, pdfFilename(filename, "merged-document.pdf"));
}
