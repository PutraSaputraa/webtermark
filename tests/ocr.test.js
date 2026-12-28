import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PDFDocument, degrees } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { ocrAsset } from "../dist/ocr/assets.js";
import { exportSearchablePdf } from "../dist/ocr/searchable.js";
import { exportArranged, exportMerged, exportSplit } from "../dist/pdf-edit.js";
import { digitalParagraphLayout, taggedTextBlocks } from "../src/ocr/digital-layout.js";
import { compose, invert, normalizedPdfMap, recognitionGeometry, rotateImage, transformPoint } from "../src/ocr/geometry.js";
import { choosePages, documentText, recognitionStats, resultText, uniqueNames, wordsToText } from "../src/ocr/model.js";
import { planVisualEdit, retainVisualEdits } from "../src/ocr/visual-edit.js";

const fontBytes = await readFile(new URL(ocrAsset("NotoSans-Regular.ttf")));
const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAE0lEQVR4nGP8//8/AwwwwVl4OQCWbgMF7ZjH1AAAAABJRU5ErkJggg==", "base64");
const raster = () => ({ blob: new Blob([pixel], { type: "image/png" }) });

async function readPdf(blob, visit) {
  const loading = getDocument({
    data: new Uint8Array(await blob.arrayBuffer()),
    standardFontDataUrl: new URL("../dist/vendor/standard_fonts/", import.meta.url).href,
    useSystemFonts: true,
  });
  try { return await visit(await loading.promise); }
  finally { await loading.destroy(); }
}

async function pageText(pdf, number) {
  return (await (await pdf.getPage(number)).getTextContent()).items.map(item => item.str).join(" ").normalize("NFC");
}

function word(text, edited, confidence = 95) {
  return { text, edited, kind: "ocr", confidence, line: 1, paragraph: 1, baseline: [[.2, .32], [.45, .32], [.2, .26]] };
}

function digitalWords(text, line, top, left = .1, width = .76) {
  return [...text.matchAll(/\S+/gu)].map(match => {
    const x0 = left + match.index / text.length * width;
    const x1 = x0 + match[0].length / text.length * width;
    return {
      text: match[0], line, paragraph: "digital", kind: "digital",
      quad: [[x0, top], [x1, top], [x1, top + .018], [x0, top + .018]],
    };
  });
}

test("page selections validate per document and correctly apply open-ended ranges", () => {
  assert.deepEqual(choosePages(10, "range", "1, 3-5, 8-").pages, [1, 3, 4, 5, 8, 9, 10]);
  assert.match(choosePages(6, "range", "1, 3-8, 9-").error, /1 sampai 6/);
  assert.deepEqual(choosePages(5, "odd", "").pages, [1, 3, 5]);
  assert.deepEqual(choosePages(5, "even", "").pages, [2, 4]);
  assert.deepEqual(choosePages(6, "picks", "", new Set([5, 2])).pages, [2, 5]);
});

test("rotated preprocessing maps the detected quadrilateral back to the original image", () => {
  const { matrix } = rotateImage(800, 600, 90);
  const point = [225, 330];
  assert.deepEqual(transformPoint(invert(matrix), transformPoint(matrix, point)), point);
  const inverted = compose([1 / 800, 0, 0, 1 / 600, 0, 0], invert(matrix));
  const found = recognitionGeometry({ bbox: { x0: 270, y0: 225, x1: 310, y1: 275 } }, {}, inverted);
  assert.deepEqual(found.quad[0], [225 / 800, 330 / 600]);
  assert.ok(found.baseline.every(coords => coords.every(Number.isFinite)));
});

test("edited TXT remains separate from original text, digital text has no confidence, and ZIP names are unique", () => {
  const result = { originalText: "Kafé", words: [word("Kafé", "Café")], editedText: "Naskah akhir" };
  const digital = { originalText: "Teks digital", words: [{ ...word("digital"), kind: "digital", confidence: null }] };
  const entry = { results: new Map([[1, result], [2, digital]]) };
  assert.match(documentText(entry), /Naskah akhir/);
  assert.match(documentText(entry, { original: true }), /Kafé/);
  assert.equal(recognitionStats([digital]).confidence, null);
  assert.equal(recognitionStats([result, digital]).confidence, 95);
  assert.deepEqual(uniqueNames([{ name: "hasil.txt" }, { name: "Hasil.txt" }]).map(output => output.name), ["hasil.txt", "Hasil-2.txt"]);
});

test("OCR paragraphs reflow in TXT while lists, aligned rows and page boundaries stay separate", () => {
  const originalText = "Ringkasan kegiatan\nselama Januari.\n\n1. Periksa catatan\n2. Simpan dokumen\n\nTanggal   Status\nJanuari   Selesai";
  const paragraphs = "Ringkasan kegiatan selama Januari.\n\n1. Periksa catatan\n2. Simpan dokumen\n\nTanggal   Status\nJanuari   Selesai";
  const digitalText = "Judul dokumen digital\nNama dan alamat";
  const entry = {
    results: new Map([
      [1, { method: "ocr", originalText, words: [] }],
      [2, { method: "digital", originalText: digitalText, words: [] }],
    ]),
  };
  assert.equal(documentText(entry), `${paragraphs}\n\n${digitalText}`);
  assert.equal(documentText(entry, { page: 1, pageNumbers: true }), `Halaman 1\n${paragraphs}`);
  assert.equal(documentText(entry, { page: 1, layout: "lines" }), originalText);
  assert.equal(documentText(entry, { page: 1, original: true }), originalText);
});

test("OCR paragraph layout follows word corrections and preserves free-text edits", () => {
  const originalText = "Arsip\nbulanan\n\nNama   Status\nAyu    Selesai\n\nDiper-\niksa";
  const result = {
    method: "ocr", originalText,
    words: [
      word("Arsip", "Laporan"), { ...word("bulanan"), line: 2 },
      { ...word("Nama"), line: 3, paragraph: 2 }, { ...word("Status"), line: 3, paragraph: 2 },
      { ...word("Ayu"), line: 4, paragraph: 2 }, { ...word("Selesai"), line: 4, paragraph: 2 },
      { ...word("Diper-"), line: 5, paragraph: 3 }, { ...word("iksa"), line: 6, paragraph: 3 },
    ],
  };
  const entry = { results: new Map([[1, result]]) };
  assert.equal(documentText(entry), "Laporan bulanan\n\nNama Status\nAyu Selesai\n\nDiper-\niksa");
  assert.equal(documentText(entry, { layout: "lines" }), "Laporan\nbulanan\n\nNama Status\nAyu Selesai\n\nDiper-\niksa");
  result.editedText = "Laporan\nuntuk bulan ini";
  assert.equal(documentText(entry), result.editedText);
  assert.equal(documentText(entry, { original: true }), originalText);
});

test("tagged PDF text joins visual wraps within paragraphs and list items", () => {
  const content = id => ({ type: "content", id });
  const blocks = taggedTextBlocks({ role: "Document", children: [
    { role: "H1", children: [content("heading")] },
    { role: "P", children: [content("intro")] },
    { role: "P", children: [content("details")] },
    { role: "L", children: [
      { role: "LI", children: [{ role: "Lbl", children: [content("bullet")] }, { role: "LBody", children: [content("item")] }] },
      { role: "LI", children: [content("next-item")] },
    ] },
    { role: "Table", children: [{ role: "TR", children: [content("table")] }] },
  ] });
  const rows = [
    { words: digitalWords("1", 0, .95, .49, .02), mark: { artifact: true } },
    { words: digitalWords("Ringkasan", 1, .08, .1, .24), mark: { block: blocks.get("heading") } },
    { words: digitalWords("kegiatan", 2, .101, .1, .2), mark: { block: blocks.get("heading") } },
    { words: digitalWords("Laporan telah disusun secara", 3, .14), mark: { block: blocks.get("intro") } },
    { words: digitalWords("komprehensif.", 4, .161, .1, .19), mark: { block: blocks.get("intro") } },
    { words: digitalWords("Masukan ditulis di bawah ini.", 5, .183, .1, .33), mark: { block: blocks.get("details") } },
    { words: digitalWords("•", 6, .23, .11, .01), mark: { block: blocks.get("bullet") } },
    { words: digitalWords("Tinjau semua dokumen", 6, .23, .13, .74), mark: { block: blocks.get("item") } },
    { words: digitalWords("yang relevan.", 7, .251, .13, .14), mark: { block: blocks.get("item") } },
    { words: digitalWords("• Tetapkan tenggat.", 8, .272, .11, .25), mark: { block: blocks.get("next-item") } },
    { words: digitalWords("Nama Status", 9, .31), mark: { block: blocks.get("table") } },
    { words: digitalWords("Ayu Selesai", 10, .331), mark: { block: blocks.get("table") } },
  ];
  const words = rows.flatMap(row => row.words);
  const marks = rows.flatMap(row => row.words.map(() => row.mark));
  const record = { words, originalText: wordsToText(words), paragraphLayout: digitalParagraphLayout(words, marks) };
  assert.equal(resultText(record), "Ringkasan kegiatan\n\nLaporan telah disusun secara komprehensif.\n\nMasukan ditulis di bawah ini.\n\n• Tinjau semua dokumen yang relevan.\n• Tetapkan tenggat.\n\nNama Status\nAyu Selesai");
  assert.match(resultText(record, { layout: "lines" }), /^1\nRingkasan\nkegiatan/u);
  words.find(word => word.text === "komprehensif.").edited = "lengkap.";
  assert.match(resultText(record), /telah disusun secara lengkap\./u);
  assert.match(resultText(record, { original: true }), /secara\nkomprehensif\./u);
});

test("untagged PDF text uses line geometry without folding columns", () => {
  const words = [
    ...digitalWords("Ikhtisar", 1, .08, .1, .18),
    ...digitalWords("Sebuah baris teks memuat laporan kegiatan", 2, .12),
    ...digitalWords("yang ditulis bersama.", 3, .142, .1, .3),
    ...digitalWords("Nama", 4, .2, .1, .1), ...digitalWords("Status", 4, .2, .56, .1),
    ...digitalWords("Ayu", 5, .222, .1, .08), ...digitalWords("Selesai", 5, .222, .56, .12),
  ];
  const record = { words, originalText: wordsToText(words), paragraphLayout: digitalParagraphLayout(words, []) };
  assert.equal(resultText(record), "Ikhtisar\n\nSebuah baris teks memuat laporan kegiatan yang ditulis bersama.\n\nNama Status\nAyu Selesai");
});

test("searchable PDF preserves rotated crop boxes, unselected pages and corrected Unicode text", async () => {
  const source = await PDFDocument.create();
  source.addPage([320, 480]).drawText("Digital source remains", { x: 40, y: 120 });
  const scan = source.addPage([660, 530]);
  scan.setCropBox(39, 28, 590, 453);
  scan.setRotation(degrees(270));
  scan.drawImage(await source.embedPng(pixel), { x: 39, y: 28, width: 590, height: 453 });
  const file = new File([await source.save()], "arsip.pdf", { type: "application/pdf" });
  const viewport = await readPdf(file, async pdf => (await pdf.getPage(2)).getViewport({ scale: 1 }));
  const output = await exportSearchablePdf({ entry: { file, format: "pdf" }, records: [{ number: 2, words: [word("Kafe", "Café")], toPdf: normalizedPdfMap(viewport) }], included: [1, 2] }, { fontBytes });
  assert.equal(output.pageCount, 2);
  await readPdf(output.blob, async pdf => {
    assert.match(await pageText(pdf, 1), /Digital source remains/);
    assert.match(await pageText(pdf, 2), /Café/);
    const after = await pdf.getPage(2);
    const view = after.getViewport({ scale: 1 });
    assert.deepEqual(view.transform, viewport.transform);
    const item = (await after.getTextContent()).items.find(candidate => candidate.str.includes("Café"));
    const actual = item.transform.slice(4);
    const expected = transformPoint(normalizedPdfMap(viewport), [.2, .32]);
    assert.ok(Math.hypot(actual[0] - expected[0], actual[1] - expected[1]) < 1);
  });

  const document = new File([output.blob], output.name, { type: "application/pdf" });
  const arranged = await exportArranged({ file: document, filename: "urutan", pages: [{ index: 1, rotation: 90 }] });
  const merged = await exportMerged({ files: [document, document], filename: "gabung" });
  const splits = [];
  await exportSplit({ file: document, settings: { mode: "picks", selected: [2] } }, undefined, part => splits.push(part));
  await readPdf(arranged.blob, async pdf => assert.match(await pageText(pdf, 1), /Café/));
  await readPdf(merged.blob, async pdf => assert.match(await pageText(pdf, 4), /Café/));
  await readPdf(splits[0].blob, async pdf => assert.match(await pageText(pdf, 1), /Café/));
});

test("force mode requires reconstruction and exported text replaces the old text layer", async () => {
  const source = await PDFDocument.create();
  source.addPage([430, 598]).drawText("Old embedded text", { x: 32, y: 80 });
  const file = new File([await source.save()], "paksa.pdf");
  const viewport = await readPdf(file, async pdf => (await pdf.getPage(1)).getViewport({ scale: 1 }));
  const data = { entry: { file, format: "pdf" }, included: [1], records: [{ number: 1, words: [word("Baru")], forceRaster: true, toPdf: normalizedPdfMap(viewport) }] };
  await assert.rejects(exportSearchablePdf(data, { fontBytes }), /rekonstruksi gambar/);
  const result = await exportSearchablePdf({ ...data, reconstruct: true }, { requestRaster: raster, fontBytes });
  await readPdf(result.blob, async pdf => {
    const text = await pageText(pdf, 1);
    assert.match(text, /Baru/);
    assert.doesNotMatch(text, /Old embedded text/);
  });
});

test("visual edits survive OCR reruns only when the target text and geometry still match", () => {
  const entry = { format: "pdf" };
  const target = { ...word("12/08/2025"), quad: [[.2, .26], [.45, .26], [.45, .32], [.2, .32]] };
  const visualEdit = { text: "13/08/2025" };
  const previous = { words: [{ ...target, visualEdit }] };
  const next = { type: "scan", method: "ocr", words: [word("Halaman"), structuredClone(target)] };
  assert.equal(retainVisualEdits(entry, previous, next), 0);
  assert.deepEqual(next.words[1].visualEdit, visualEdit);

  const shifted = { ...next, words: [{ ...target, quad: target.quad.map(([x, y]) => [x, y + .04]) }] };
  assert.equal(retainVisualEdits(entry, previous, shifted), 1);
  assert.equal(shifted.words[0].visualEdit, undefined);
  assert.equal(retainVisualEdits(entry, previous, { ...next, type: "digital" }), 1);
});

test("a date fits its scan area while a longer replacement and a crossing rule are rejected", async () => {
  const sample = new Blob([await readFile(new URL("../dist/sample.pdf", import.meta.url))]);
  await readPdf(sample, pdf => {
    const { canvas, context } = pdf.canvasFactory.create(500, 220);
    context.fillStyle = "#f8f4eb";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#292523";
    context.font = "40px Arial, sans-serif";
    const text = "12/08/2025";
    const [x, y] = [80, 100];
    const metrics = context.measureText(text);
    context.fillText(text, x, y);
    const left = x - metrics.actualBoundingBoxLeft;
    const right = x + metrics.actualBoundingBoxRight;
    const top = y - metrics.actualBoundingBoxAscent;
    const bottom = y + metrics.actualBoundingBoxDescent;
    const normalized = ([px, py]) => [px / canvas.width, py / canvas.height];
    const target = { text, kind: "ocr", quad: [[left, top], [right, top], [right, bottom], [left, bottom]].map(normalized),
      baseline: [[left, y], [right, y], [left, top]].map(normalized) };
    const edit = value => planVisualEdit(canvas, target, value, [target]);
    assert.equal(edit("13/08/2025").text, "13/08/2025");
    assert.throws(() => edit("13/08/2025-PANJANG"), /terlalu panjang/);
    context.fillRect(130, 40, 3, 105);
    assert.throws(() => edit("13/08/2025"), /bertumpuk/);
  });
});

test("visual export reconstructs the edited scan, keeps its rotated crop, and searches the visible replacement once", async () => {
  const source = await PDFDocument.create();
  source.addPage([320, 480]).drawText("Dokumen digital", { x: 40, y: 120 });
  const scan = source.addPage([660, 530]);
  scan.setCropBox(39, 28, 590, 453);
  scan.setRotation(degrees(270));
  const image = await source.embedPng(pixel);
  scan.drawImage(image, { x: 39, y: 28, width: 590, height: 453 });
  source.addPage([320, 480]).drawImage(image, { x: 0, y: 0, width: 320, height: 480 });
  const file = new File([await source.save()], "arsip.pdf", { type: "application/pdf" });
  const [view, otherView] = await readPdf(file, async pdf => Promise.all([2, 3].map(async number => (await pdf.getPage(number)).getViewport({ scale: 1 }))));
  const finalBaseline = [[.21, .31], [.44, .31], [.21, .26]];
  const target = { ...word("12/08/2025", "12/08/2026"), visualEdit: { text: "13/08/2025", baseline: finalBaseline } };
  const records = [
    { number: 2, toPdf: normalizedPdfMap(view), words: [target] },
    { number: 3, toPdf: normalizedPdfMap(otherView), words: [word("TeksScanLain")] },
  ];
  const data = { entry: { file, format: "pdf" }, records, included: [1, 2, 3] };
  const drawn = [];
  const output = await exportSearchablePdf({ ...data, visual: true }, { fontBytes, requestRaster(number) { drawn.push(number); return raster(); } });
  assert.equal(output.name, "arsip-edited.pdf");
  assert.deepEqual(drawn, [2]);
  assert.deepEqual(output.checks, [{ number: 2, words: ["13/08/2025"] }]);
  await readPdf(output.blob, async pdf => {
    assert.equal(pdf.numPages, 3);
    assert.match(await pageText(pdf, 1), /Dokumen digital/);
    assert.equal(await pageText(pdf, 2), "13/08/2025");
    assert.equal(await pageText(pdf, 3), "");
    const page = await pdf.getPage(2);
    assert.deepEqual(page.getViewport({ scale: 1 }).transform, view.transform);
    const [item] = (await page.getTextContent()).items;
    const expected = transformPoint(normalizedPdfMap(view), finalBaseline[0]);
    assert.ok(Math.hypot(item.transform[4] - expected[0], item.transform[5] - expected[1]) < 1);
  });

  const ordinary = await exportSearchablePdf(data, { fontBytes });
  await readPdf(ordinary.blob, async pdf => {
    assert.equal(await pageText(pdf, 2), "12/08/2026");
    assert.equal(await pageText(pdf, 3), "TeksScanLain");
  });
});

test("image export embeds a selectable layer and fits an A4 landscape page", async () => {
  const file = new File([pixel], "scan.png", { type: "image/png" });
  const result = await exportSearchablePdf({ entry: { file, format: "png", width: 600, height: 400 }, records: [{ number: 1, words: [word("Nusantara")] }], included: [1], imageSize: "landscape" }, { requestRaster: raster, fontBytes });
  await readPdf(result.blob, async pdf => {
    const view = (await pdf.getPage(1)).getViewport({ scale: 1 });
    assert.equal(view.width, 841.89);
    assert.equal(view.height, 595.28);
    assert.match(await pageText(pdf, 1), /Nusantara/);
  });
});
