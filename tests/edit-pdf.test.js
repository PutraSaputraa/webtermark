import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import fontkit from "@pdf-lib/fontkit";
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, degrees, rgb } from "pdf-lib";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { replaceNativeText, inspectNativeText } from "../dist/edit-pdf/native.js";
import { exportEditedPdf } from "../dist/edit-pdf/export.js";
import { ocrAsset } from "../dist/ocr/assets.js";
import { compose, invert, transformPoint } from "../src/ocr/geometry.js";

const fontBytes = await readFile(new URL(ocrAsset("NotoSans-Regular.ttf")));
const wasmBinary = await readFile(new URL("../dist/vendor/pdfium/pdfium.wasm", import.meta.url));
const name = PDFName.of;

async function withPdf(blob, use) {
  const loading = getDocument({ data: new Uint8Array(await blob.arrayBuffer()),
    standardFontDataUrl: new URL("../dist/vendor/standard_fonts/", import.meta.url).href, useSystemFonts: true });
  try { return await use(await loading.promise); }
  finally { await loading.destroy(); }
}

async function pageText(pdf, number) {
  const page = await pdf.getPage(number);
  return (await page.getTextContent()).items.map(item => item.str).join(" ").trim();
}

test("editable PDF fills canonical AcroForm values and preserves widgets and appearances on all pages", async () => {
  const source = await PDFDocument.create();
  const page = source.addPage([400, 500]);
  const next = source.addPage([400, 500]);
  const form = source.getForm();
  const text = form.createTextField("Nama");
  text.addToPage(page, { x: 50, y: 400, width: 230, height: 24 });
  text.addToPage(next, { x: 50, y: 400, width: 230, height: 24 });
  form.createCheckBox("Setuju").addToPage(page, { x: 50, y: 340, width: 20, height: 20 });
  const radio = form.createRadioGroup("Jalur");
  radio.addOptionToPage("Daring", next, { x: 50, y: 340, width: 20, height: 20 });
  radio.addOptionToPage("Luring", next, { x: 50, y: 300, width: 20, height: 20 });
  const choices = form.createDropdown("Kota");
  choices.addToPage(page, { x: 50, y: 280, width: 150, height: 24 });
  choices.acroField.dict.set(name("Opt"), source.context.obj([[PDFHexString.fromText("BDG"), PDFHexString.fromText("Bandung")]]));

  const file = new File([await source.save()], "form.pdf");
  const output = await exportEditedPdf({ file, filename: file.name, placements: [],
    fields: [["Nama", "René Pratama"], ["Setuju", true], ["Jalur", "Luring"], ["Kota", ["BDG"]]] }, { fontBytes });
  assert.equal(output.name, "form-edited.pdf");
  const saved = await PDFDocument.load(await output.blob.arrayBuffer());
  const savedForm = saved.getForm();
  assert.equal(savedForm.getTextField("Nama").getText(), "René Pratama");
  assert.equal(savedForm.getCheckBox("Setuju").isChecked(), true);
  assert.equal(savedForm.getRadioGroup("Jalur").getSelected(), "Luring");
  assert.equal(savedForm.getDropdown("Kota").acroField.getValues()[0].decodeText(), "BDG");
  assert.equal(savedForm.getDropdown("Kota").acroField.dict.lookup(name("I"), PDFArray).size(), 1);
  const linked = saved.getPages().flatMap(item => item.node.Annots().asArray().map(ref => saved.context.lookup(ref)));
  const savedWidgets = savedForm.getFields().flatMap(field => field.acroField.getWidgets());
  assert.equal(savedWidgets.length, 6);
  assert.ok(savedWidgets.every(widget => linked.includes(widget.dict) && widget.getAppearances()?.normal));
});

test("editable PDF replaces native text while preserving crop, rotation and the other content", async () => {
  const source = await PDFDocument.create();
  const page = source.addPage([600, 500]);
  page.setCropBox(25, 30, 530, 420);
  page.setRotation(degrees(90));
  page.drawText("Baris lama", { x: 80, y: 380, size: 18, color: rgb(.1, .2, .45) });
  page.drawText("Baris lain", { x: 80, y: 330, size: 18 });
  source.addPage([400, 500]).drawText("Halaman kedua", { x: 40, y: 400 });
  const file = new File([await source.save()], "surat.pdf");
  const target = (await inspectNativeText({ file, number: 1 }, { wasmBinary })).find(item => item.text === "Baris lama");
  const data = { file, number: 1, index: target.index, original: target.text, view: [25, 30, 555, 450] };
  await assert.rejects(replaceNativeText({ ...data, value: "Teks yang panjang ".repeat(12) }, { wasmBinary, fontBytes }), /melewati ruang/);
  const edited = await replaceNativeText({ ...data, value: "Baris baru é" }, { wasmBinary, fontBytes });
  const originalView = await withPdf(file, async pdf => (await pdf.getPage(1)).getViewport({ scale: 1 }).transform);
  await withPdf(edited, async pdf => {
    assert.equal(pdf.numPages, 2);
    assert.match(await pageText(pdf, 1), /Baris baru é/);
    assert.doesNotMatch(await pageText(pdf, 1), /Baris lama/);
    assert.match(await pageText(pdf, 1), /Baris lain/);
    assert.equal(await pageText(pdf, 2), "Halaman kedua");
    assert.deepEqual((await pdf.getPage(1)).getViewport({ scale: 1 }).transform, originalView);
  });
});

test("native text editing reuses an embedded font when the new digit is elsewhere in its subset", async () => {
  const source = await PDFDocument.create();
  source.registerFontkit(fontkit);
  const boldBytes = await readFile(new URL("../dist/vendor/NotoSans-Bold.ttf", import.meta.url));
  const font = await source.embedFont(boldBytes, { subset: true });
  const page = source.addPage([400, 500]);
  page.drawText("SK/DIR/II/2026", { x: 30, y: 420, size: 14, font });
  page.drawText("Lampiran 8", { x: 30, y: 390, size: 14, font });
  const file = new File([await source.save()], "surat.pdf");
  const [target] = await inspectNativeText({ file, number: 1 }, { wasmBinary });
  assert.equal(target.text, "SK/DIR/II/2026");
  assert.equal(target.font.style, "Bold");
  assert.match(target.font.name, /NotoSans-Bold/);

  const edited = await replaceNativeText({ file, number: 1, index: target.index, original: target.text,
    value: "SK/DIR/II/2028", view: [0, 0, 400, 500] }, { wasmBinary, loadFont: () => assert.fail("Original font could be reused") });
  await withPdf(edited, async pdf => {
    const page = await pdf.getPage(1);
    const { items } = await page.getTextContent();
    const title = items.find(item => item.str === "SK/DIR/II/2028");
    const unchanged = items.find(item => item.str === "Lampiran 8");
    assert.ok(title && unchanged);
    assert.equal(title.fontName, unchanged.fontName);
  });
});

test("native text editing matches the font style and family when a digit is absent from a subset", async () => {
  const source = await PDFDocument.create();
  source.registerFontkit(fontkit);
  const page = source.addPage([400, 500]);
  const cases = [
    { original: "SK/DIR/II/2026", value: "SK/DIR/II/2028", style: "Bold", asset: "NotoSans-Bold.ttf", y: 420 },
    { original: "Periode 2026", value: "Periode 2031", style: "Regular", asset: "standard_fonts/LiberationSans-Regular.ttf", y: 390 },
  ];
  for (const { original, asset, y } of cases) {
    const bytes = await readFile(new URL(`../dist/vendor/${asset}`, import.meta.url));
    const font = await source.embedFont(bytes, { subset: true });
    page.drawText(original, { x: 30, y, size: 14, font });
  }
  const assets = [];
  const loadFont = async url => {
    assets.push(new URL(url).pathname.split("/").at(-1));
    return readFile(new URL(url));
  };
  let file = new File([await source.save()], "surat.pdf");
  for (const { original, value, style } of cases) {
    const items = await inspectNativeText({ file, number: 1 }, { wasmBinary });
    const target = items.find(item => item.text === original);
    assert.ok(target, `Expected editable text ${original}`);
    assert.equal(target.font.style, style);
    file = await replaceNativeText({ file, number: 1, index: target.index, original, value, view: [0, 0, 400, 500] }, { wasmBinary, loadFont });
  }
  assert.deepEqual(assets, ["NotoSans-Bold.ttf", "LiberationSans-Regular.ttf"]);
  const saved = await inspectNativeText({ file, number: 1 }, { wasmBinary });
  assert.deepEqual(saved.map(item => [item.text, item.font.style]), cases.map(({ value, style }) => [value, style]));
  assert.match(saved[0].font.name, /NotoSans-Bold/);
  assert.match(saved[1].font.name, /LiberationSans/);
});

test("editable PDF places text in the matching position on a rotated crop", async () => {
  const source = await PDFDocument.create();
  const page = source.addPage([600, 500]);
  page.setCropBox(25, 30, 530, 420);
  page.setRotation(degrees(270));
  const file = new File([await source.save()], "form-cetak.pdf");
  const view = await withPdf(file, async pdf => (await pdf.getPage(1)).getViewport({ scale: 1 }));
  const placements = [{ number: 1, point: [60, 80], text: "Isian cetak\nBaris kedua", size: 12,
    display: [view.width, view.height], toPdf: invert(view.transform) }];
  const output = await exportEditedPdf({ file, filename: file.name, fields: [], placements }, { fontBytes });
  await withPdf(output.blob, async pdf => {
    const result = await pdf.getPage(1);
    const [item] = (await result.getTextContent()).items;
    const point = view.convertToViewportPoint(item.transform[4], item.transform[5]);
    assert.match(await pageText(pdf, 1), /Isian cetak\s+Baris kedua/);
    assert.ok(Math.abs(point[0] - 60) < .1 && Math.abs(point[1] - 91.04) < .1);
    assert.deepEqual(result.getViewport({ scale: 1 }).transform, view.transform);
  });
});

test("editable PDF embeds a reusable transparent signature at the preview position on rotated crops", async () => {
  const source = await PDFDocument.create();
  for (const rotation of [90, 270]) {
    const page = source.addPage([600, 500]);
    page.setCropBox(25, 30, 530, 420);
    page.setRotation(degrees(rotation));
    if (rotation === 270) page.node.set(name("UserUnit"), PDFNumber.of(1.5));
  }
  source.addPage([400, 500]).drawText("Halaman tanpa tanda tangan", { x: 30, y: 430 });
  const file = new File([await source.save()], "surat.pdf", { type: "application/pdf" });
  // An asymmetric 4-by-3 image with transparent pixels.
  const png = new Blob([Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAYAAAC09K7GAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAAcSURBVAiZY5A09Povaej1nwEKGGEMmCATAxoAALOsBL2eAMTQAAAAAElFTkSuQmCC", "base64")], { type: "image/png" });
  const views = await withPdf(file, async pdf => Promise.all([1, 2].map(async number => (await pdf.getPage(number)).getViewport({ scale: 1 }))));
  const signatures = views.map((view, index) => ({ number: index + 1, png, point: [45, 72], size: [104, 78],
    display: [view.width, view.height], toPdf: invert(view.transform) }));
  const output = await exportEditedPdf({ file, filename: file.name, signatures });
  assert.equal(output.name, "surat-edited.pdf");

  const saved = await PDFDocument.load(await output.blob.arrayBuffer());
  const references = saved.getPages().slice(0, 2).map(page => page.node.Resources().lookup(name("XObject"), PDFDict).values()[0]);
  assert.equal(references[0], references[1]);
  assert.ok(saved.context.lookup(references[0]).dict.has(name("SMask")));

  await withPdf(output.blob, async pdf => {
    assert.equal(pdf.numPages, 3);
    for (const { number, point: [x, y], size: [width, height] } of signatures) {
      const page = await pdf.getPage(number);
      const { transform } = page.getViewport({ scale: 1 });
      assert.deepEqual(transform, views[number - 1].transform);
      const { fnArray, argsArray } = await page.getOperatorList();
      const image = fnArray.indexOf(OPS.paintImageXObject);
      assert.ok(image >= 0);
      let toViewport = transform;
      const graphicsState = [];
      for (let index = 0; index < image; index += 1) {
        if (fnArray[index] === OPS.save) graphicsState.push(toViewport);
        if (fnArray[index] === OPS.restore) toViewport = graphicsState.pop();
        if (fnArray[index] === OPS.transform) toViewport = compose(toViewport, argsArray[index]);
      }
      for (const [corner, expected] of [[[0, 1], [x, y]], [[1, 1], [x + width, y]], [[0, 0], [x, y + height]]]) {
        const actual = transformPoint(toViewport, corner);
        assert.ok(actual.every((value, axis) => Math.abs(value - expected[axis]) < .001),
          `Page ${number} corner ${corner} rendered at ${actual}, expected ${expected}.`);
      }
    }
    const last = await (await pdf.getPage(3)).getOperatorList();
    assert.ok(!last.fnArray.includes(OPS.paintImageXObject));
    assert.equal(await pageText(pdf, 3), "Halaman tanpa tanda tangan");
  });

  await assert.rejects(exportEditedPdf({ file, filename: file.name,
    signatures: [{ ...signatures[0], point: [views[0].width - 20, 72] }] }), /melewati tepi halaman/);
});
