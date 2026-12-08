import assert from "node:assert/strict";
import test from "node:test";
import { PDFDocument, degrees } from "pdf-lib";
import { exportArranged, exportMerged, exportSplit, inspectPdf } from "../dist/pdf-edit.js";
import { moveItem, splitPlan } from "../src/pdf-plan.js";

const sizes = [[320, 540, 0], [650, 430, 90], [400, 550, 270], [420, 600, 0], [330, 390, 180]];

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

test("Merge preserves ordered page dimensions and accepts the same document more than once", async () => {
  const first = await makePdf("first.pdf", sizes.slice(0, 2));
  const second = await makePdf("second.pdf", sizes.slice(3));
  await assert.rejects(exportMerged({ files: [first], filename: "" }), /minimal dua/);
  const result = await exportMerged({ files: [second, first, second], filename: "" });
  assert.equal(result.name, "merged-document.pdf");
  assert.deepEqual(await pageSizes(result), [...sizes.slice(3), ...sizes.slice(0, 2), ...sizes.slice(3)]);
});

test("PDF inspection reports attachments and rejects interactive forms", async () => {
  const attachment = await makePdf("attachment.pdf", sizes.slice(0, 1), async pdf => {
    await pdf.attach(new Uint8Array([65]), "catatan.txt");
  });
  assert.deepEqual(await inspectPdf(attachment), { pageCount: 1, limitations: ["lampiran tingkat dokumen"] });
  const form = await makePdf("form.pdf", sizes.slice(0, 1), pdf => {
    pdf.getForm().createTextField("catatan").addToPage(pdf.getPage(0));
  });
  await assert.rejects(inspectPdf(form), /formulir interaktif/);
});
