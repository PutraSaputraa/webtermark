import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PDFDict, PDFDocument, PDFName, PDFString, decodePDFRawStream, degrees } from "pdf-lib";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { exportArranged, exportMerged, exportSplit, inspectPdf } from "../dist/pdf-edit.js";
import { applyWatermark } from "../dist/watermark-export.js";
import { moveItem, splitPlan } from "../src/pdf-plan.js";

const sizes = [[320, 540, 0], [650, 430, 90], [400, 550, 270], [420, 600, 0], [330, 390, 180]];
const watermarkPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAE0lEQVR4nGP8//8/AwwwwVl4OQCWbgMF7ZjH1AAAAABJRU5ErkJggg==", "base64");
const watermarkSettings = { x: 0.2, y: 0.7, size: 35, angle: -30, opacity: 40, scope: "all" };

async function makePdf(name, pages, decorate) {
  const pdf = await PDFDocument.create();
  for (const [width, height, rotation] of pages) {
    const page = pdf.addPage([width, height]);
    page.setRotation(degrees(rotation));
    page.drawText(`Fixture ${width}`, { x: 32, y: 50 });
  }
  await decorate?.(pdf);
  return new File([await pdf.save()], name, { type: "application/pdf" });
}

async function pageSizes(result) {
  const document = await PDFDocument.load(await result.blob.arrayBuffer());
  return document.getPages().map(page => [page.getWidth(), page.getHeight(), page.getRotation().angle]);
}

// Each encrypted fixture contains the same synthetic one-page document.
async function encryptedFixture(name) {
  const bytes = await readFile(new URL(`./fixtures/merge/${name}`, import.meta.url));
  return new File([bytes], name, { type: "application/pdf" });
}

test("Watermark edits a PDF that opens without a password and keeps its security settings", async () => {
  const file = await encryptedFixture("restricted-print.pdf");
  const wasmBinary = await readFile(new URL("../dist/vendor/pdfium/pdfium.wasm", import.meta.url));
  const output = await applyWatermark(file, watermarkPng, watermarkSettings, { wasmBinary });
  await assert.rejects(PDFDocument.load(await output.arrayBuffer()), /is encrypted/);

  const originalReader = getDocument({ data: new Uint8Array(await file.arrayBuffer()), useSystemFonts: true });
  const resultReader = getDocument({ data: new Uint8Array(await output.arrayBuffer()), useSystemFonts: true });
  try {
    const [original, result] = await Promise.all([originalReader.promise, resultReader.promise]);
    assert.equal(result.numPages, original.numPages);
    assert.deepEqual(await result.getPermissions(), await original.getPermissions());
    const page = await result.getPage(1);
    assert.deepEqual(page.view, (await original.getPage(1)).view);
    const { items } = await page.getTextContent();
    assert.equal(items.map(item => item.str).join(""), "Merge test source");

    const { fnArray, argsArray } = await page.getOperatorList();
    assert.ok(fnArray.includes(OPS.paintImageXObject));
    assert.ok(fnArray.some((op, index) => op === OPS.setGState
      && argsArray[index][0].some(([key, value]) => key === "ca" && Math.abs(value - 0.4) < 0.000001)));
  } finally { await Promise.all([originalReader.destroy(), resultReader.destroy()]); }
});

test("Watermark distinguishes a required password from restricted editing", async () => {
  const wasmBinary = await readFile(new URL("../dist/vendor/pdfium/pdfium.wasm", import.meta.url));
  for (const [name, message] of [
    ["requires-password.pdf", /memerlukan sandi untuk dibuka/],
    ["restricted-edit.pdf", /melarang perubahan isi/],
  ]) {
    const file = await encryptedFixture(name);
    await assert.rejects(applyWatermark(file, watermarkPng, watermarkSettings, { wasmBinary }), message);
  }
});

test("Arrange deletes, reorders and duplicates pages with independent rotations", async () => {
  const file = await makePdf("source.pdf", sizes);
  const order = [{ index: 0, rotation: 180 }, { index: 2, rotation: 90 }, { index: 0, rotation: 270 }];
  const result = await exportArranged({ file, pages: moveItem(order, 0, 1), filename: "hasil" });
  assert.equal(result.name, "hasil.pdf");
  assert.deepEqual(await pageSizes(result), [[400, 550, 0], [320, 540, 180], [320, 540, 270]]);
  await assert.rejects(exportArranged({ file, pages: [], filename: "" }), /setidaknya satu halaman/i);
});

test("Split exports ranges, overlap, each page, fixed-size groups and ordered selections", async () => {
  const file = await makePdf("source.pdf", sizes);
  const cases = [
    [{ mode: "ranges", ranges: [{ first: 1, last: 3 }, { first: 3, last: 4 }] }, [[0, 1, 2], [2, 3]], "source-part-01.pdf"],
    [{ mode: "each" }, [[0], [1], [2], [3], [4]], "source-page-01.pdf"],
    [{ mode: "fixed", chunk: 2 }, [[0, 1], [2, 3], [4]], "source-part-01.pdf"],
    [{ mode: "picks", selected: [5, 2, 2] }, [[1, 4]], "source-selected.pdf"],
  ];
  for (const [settings, expected, expectedName] of cases) {
    const results = [];
    await exportSplit({ file, settings }, undefined, result => results.push(result));
    assert.equal(results[0].name, expectedName);
    assert.deepEqual(await Promise.all(results.map(pageSizes)), expected.map(group => group.map(index => sizes[index])));
  }
});

test("Split rejects empty, reversed and out-of-range page ranges", () => {
  for (const range of [{ first: "", last: 3 }, { first: 4, last: 3 }, { first: 1, last: 6 }]) {
    assert.ok(splitPlan({ mode: "ranges", ranges: [range] }, 5).rowErrors[0]);
  }
  const plan = splitPlan({ mode: "ranges", ranges: [{ first: 1, last: 4 }, { first: 4, last: 5 }] }, 5);
  assert.equal(plan.overlaps, true);
  assert.equal(plan.selectedCount, 5);
  assert.equal(plan.coverage[4], 2);
});

test("Merge can keep the original sizes and accept the same document more than once", async () => {
  const first = await makePdf("first.pdf", sizes.slice(0, 2));
  const second = await makePdf("second.pdf", sizes.slice(3));
  await assert.rejects(exportMerged({ files: [first], filename: "" }), /minimal dua/);
  const result = await exportMerged({ files: [second, first, second], filename: "", pageSize: "original" });
  assert.equal(result.name, "merged-document.pdf");
  assert.deepEqual(await pageSizes(result), [...sizes.slice(3), ...sizes.slice(0, 2), ...sizes.slice(3)]);
});

test("Merge accepts an encrypted source that opens without a password and grants full user permissions", async () => {
  const source = await encryptedFixture("permitted.pdf");
  const plain = await makePdf("plain.pdf", [sizes[0]]);
  const wasmBinary = await readFile(new URL("../dist/vendor/pdfium/pdfium.wasm", import.meta.url));

  await assert.rejects(inspectPdf(source), /is encrypted/);
  assert.deepEqual(await inspectPdf(source, { merge: true, wasmBinary }), {
    pageCount: 1, limitations: [], hasSignatures: false,
  });
  const result = await exportMerged({ files: [source, plain], filename: "", pageSize: "original" }, undefined, { wasmBinary });
  assert.deepEqual(await pageSizes(result), [[480, 250, 0], sizes[0]]);

  const reader = getDocument({ data: new Uint8Array(await result.blob.arrayBuffer()), useSystemFonts: true });
  try {
    const firstPage = await (await reader.promise).getPage(1);
    const { items } = await firstPage.getTextContent();
    assert.equal(items.map(item => item.str).join(""), "Merge test source");
  } finally { await reader.destroy(); }
});

test("Merge enforces password and permission restrictions during inspection and export", async () => {
  const plain = await makePdf("plain.pdf", [sizes[0]]);
  const wasmBinary = await readFile(new URL("../dist/vendor/pdfium/pdfium.wasm", import.meta.url));
  for (const [filename, error] of [
    ["requires-password.pdf", /memerlukan sandi/],
    ["restricted-print.pdf", /Izin PDF ini membatasi/],
  ]) {
    const source = await encryptedFixture(filename);
    await assert.rejects(inspectPdf(source, { merge: true, wasmBinary }), error);
    await assert.rejects(exportMerged({ files: [source, plain], filename: "" }, undefined, { wasmBinary }), error);
  }
});

test("Merge uses the visible size and orientation of the first page by default", async () => {
  const first = await makePdf("rotated.pdf", [[650, 430, 90]], pdf => {
    const page = pdf.getPage(0);
    page.setCropBox(35, 20, 600, 380);
    page.node.set(PDFName.of("UserUnit"), pdf.context.obj(2));
  });
  const second = await makePdf("unrotated.pdf", [[960, 540, 0]]);
  const result = await exportMerged({ files: [first, second], filename: "" });
  const document = await PDFDocument.load(await result.blob.arrayBuffer());
  assert.deepEqual(await pageSizes(result), [[600, 380, 90], [380, 600, 0]]);
  for (const page of document.getPages()) {
    assert.deepEqual(page.getCropBox(), page.getMediaBox());
    assert.equal(page.node.lookup(PDFName.of("UserUnit")).asNumber(), 2);
  }
});

test("Merge centers a cropped portrait page in 16:9 and moves its link with the content", async () => {
  const portrait = await makePdf("portrait.pdf", [[400, 500, 0]], pdf => {
    const page = pdf.getPage(0);
    page.setCropBox(40, 60, 240, 360);
    const link = pdf.context.obj({
      Type: "Annot", Subtype: "Link", Rect: [60, 80, 100, 100],
      QuadPoints: [60, 100, 100, 100, 60, 80, 100, 80],
      A: { S: "URI", URI: PDFString.of("https://example.com/") },
    });
    page.node.addAnnot(pdf.context.register(link));
  });
  const slide = await makePdf("slide.pdf", [[810, 1440, 270]]);
  const result = await exportMerged({ files: [portrait, slide], filename: "", pageSize: "presentation" });
  const document = await PDFDocument.load(await result.blob.arrayBuffer());
  assert.deepEqual(await pageSizes(result), [[960, 540, 0], [540, 960, 270]]);

  const page = document.getPage(0);
  const operations = new TextDecoder().decode(decodePDFRawStream(page.node.Contents().lookup(0)).decode());
  assert.deepEqual(operations.trim().split("\n"), ["q", "1.5 0 0 1.5 240 -90 cm", "40 60 240 360 re", "W", "n"]);
  const link = page.node.Annots().lookup(0);
  assert.deepEqual(link.lookup(PDFName.of("Rect")).asArray().map(value => value.asNumber()), [330, 30, 390, 60]);
  assert.deepEqual(link.lookup(PDFName.of("QuadPoints")).asArray().map(value => value.asNumber()), [330, 60, 390, 60, 330, 30, 390, 30]);
  assert.equal(link.lookup(PDFName.of("A")).lookup(PDFName.of("URI")).decodeText(), "https://example.com/");
});

test("PDF inspection reports attachments and rejects interactive forms", async () => {
  const attachment = await makePdf("attachment.pdf", sizes.slice(0, 1), async pdf => {
    await pdf.attach(new Uint8Array([65]), "catatan.txt");
  });
  assert.deepEqual(await inspectPdf(attachment), {
    pageCount: 1, limitations: ["lampiran tingkat dokumen"], hasSignatures: false,
  });
  const form = await makePdf("form.pdf", sizes.slice(0, 1), pdf => {
    pdf.getForm().createTextField("catatan").addToPage(pdf.getPage(0));
  });
  await assert.rejects(inspectPdf(form), /formulir interaktif/);
});

test("Merge copies the visible appearance of a page-only signature after confirmation", async () => {
  const signed = await makePdf("signed.pdf", [[240, 360, 0]], pdf => {
    const { context } = pdf;
    const normal = context.register(context.flateStream("0 0 1 rg 0 0 40 20 re f", {
      Type: "XObject", Subtype: "Form", BBox: [0, 0, 40, 20], Resources: {},
    }));
    const signature = context.register(context.obj({
      Type: "Sig", ByteRange: [0, 10, 20, 30], Contents: PDFString.of("placeholder"),
    }));
    const page = pdf.getPage(0);
    page.node.addAnnot(context.register(context.obj({
      Type: "Annot", Subtype: "Widget", FT: "Sig", Rect: [20, 20, 60, 40], F: 4,
      AP: { N: normal }, V: signature,
    })));
    page.node.addAnnot(context.register(context.obj({
      Type: "Annot", Subtype: "Widget", FT: "Sig", Rect: [0, 0, 0, 0], V: signature,
    })));
  });
  const plain = await makePdf("plain.pdf", [[960, 540, 0]]);
  const request = { files: [signed, plain], filename: "", pageSize: "presentation" };
  assert.deepEqual(await inspectPdf(signed), { pageCount: 1, limitations: [], hasSignatures: true });
  await assert.rejects(exportMerged(request), /salinan tanpa tanda tangan digital/);

  const result = await exportMerged({ ...request, allowUnsignedCopy: true });
  assert.deepEqual(await pageSizes(result), [[960, 540, 0], [960, 540, 0]]);
  const output = await PDFDocument.load(await result.blob.arrayBuffer());
  const annotations = output.getPage(0).node.Annots();
  assert.equal(annotations.size(), 1);
  const stamp = annotations.lookup(0);
  assert.equal(stamp.get(PDFName.of("Subtype")), PDFName.of("Stamp"));
  assert.deepEqual(stamp.lookup(PDFName.of("Rect")).asArray().map(value => value.asNumber()), [330, 30, 390, 60]);
  const normal = stamp.lookup(PDFName.of("AP")).lookup(PDFName.of("N"));
  assert.equal(new TextDecoder().decode(decodePDFRawStream(normal).decode()), "0 0 1 rg 0 0 40 20 re f");
  assert.equal(stamp.has(PDFName.of("V")), false);
  assert.equal(output.catalog.has(PDFName.of("AcroForm")), false);
  assert.ok(output.context.enumerateIndirectObjects().every(([, object]) => !(object instanceof PDFDict && object.has(PDFName.of("ByteRange")))));
  assert.equal((await inspectPdf(signed)).hasSignatures, true);
});

test("Arrange and Split accept signature widgets that inherit their field type", async () => {
  const file = await makePdf("signed.pdf", sizes.slice(0, 2), pdf => {
    const { context } = pdf;
    const field = context.obj({ FT: "Sig" });
    const parent = context.register(field);
    const page = pdf.getPage(0);
    const widget = context.register(context.obj({
      Type: "Annot", Subtype: "Widget", Parent: parent, Rect: [0, 0, 0, 0],
    }));
    field.set(PDFName.of("Kids"), context.obj([widget]));
    pdf.catalog.set(PDFName.of("AcroForm"), context.register(context.obj({ Fields: [parent] })));
    page.node.addAnnot(widget);
  });
  const arrange = { file, pages: [{ index: 0, rotation: 0 }], filename: "" };
  const split = { file, settings: { mode: "each" } };
  assert.equal((await inspectPdf(file)).hasSignatures, true);
  await assert.rejects(exportArranged(arrange), /salinan tanpa tanda tangan digital/);
  await assert.rejects(exportSplit(split), /salinan tanpa tanda tangan digital/);

  const outputs = [await exportArranged({ ...arrange, allowUnsignedCopy: true })];
  await exportSplit({ ...split, allowUnsignedCopy: true }, undefined, result => outputs.push(result));
  assert.equal(outputs.length, 3);
  for (const { blob } of outputs) {
    assert.deepEqual(await inspectPdf(blob), { pageCount: 1, limitations: [], hasSignatures: false });
  }
});
