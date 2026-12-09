import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PDFArray, PDFDocument, PDFHexString, PDFName, degrees, rgb } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { replaceNativeText, inspectNativeText } from "../dist/edit-pdf/native.js";
import { exportEditedPdf } from "../dist/edit-pdf/export.js";
import { ocrAsset } from "../dist/ocr/assets.js";
import { invert } from "../src/ocr/geometry.js";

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
