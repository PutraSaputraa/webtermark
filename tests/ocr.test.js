import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PDFDocument, degrees } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { ocrAsset } from "../dist/ocr/assets.js";
import { exportSearchablePdf } from "../dist/ocr/searchable.js";
import { exportArranged, exportMerged, exportSplit } from "../dist/pdf-edit.js";
import { compose, invert, normalizedPdfMap, recognitionGeometry, rotateImage, transformPoint } from "../src/ocr/geometry.js";
import { choosePages, documentText, recognitionStats, uniqueNames } from "../src/ocr/model.js";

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
