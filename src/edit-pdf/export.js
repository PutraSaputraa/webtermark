import {
  PDFCheckBox, PDFDict, PDFDocument, PDFDropdown, PDFHexString, PDFName, PDFOptionList, PDFRadioGroup, PDFTextField, degrees,
} from "../vendor/pdf-lib.esm.min.js";
import { ocrAsset } from "../ocr/assets.js";
import { transformPoint } from "../ocr/geometry.js";
import { pdfStem } from "../pdf-plan.js";
import { baselineOffset, editorFontBytes, editorText, lineSpacing } from "./font.js";

const key = PDFName.of;

function applyChoice(field, values, font, supports) {
  if (!values.length) {
    field.clear();
    field.defaultUpdateAppearances(font);
    return;
  }
  const options = field.acroField.getOptions();
  const indices = options.flatMap(({ value }, index) => values.includes(value.decodeText()) ? [index] : []);
  const labels = indices.map(index => (options[index].display ?? options[index].value).decodeText());
  if (indices.length !== values.length || !labels.every(supports) || (values.length > 1 && !field.isMultiselect())) {
    throw new Error(`Pilihan untuk field ${field.getName()} tidak didukung oleh formulir ini.`);
  }
  field.select(labels);
  field.defaultUpdateAppearances(font);
  // PDF-lib uses labels for the appearance. The field value is the option's export value.
  const { dict } = field.acroField;
  const selected = indices.map(index => PDFHexString.fromText(options[index].value.decodeText()));
  dict.set(key("V"), selected.length === 1 ? selected[0] : dict.context.obj(selected));
  dict.set(key("I"), dict.context.obj(indices));
}

function applyField(field, value, font, supports) {
  const label = field.getName();
  if (field.isReadOnly()) throw new Error(`Field ${label} dikunci untuk pengisian.`);
  if (field instanceof PDFTextField && typeof value === "string") {
    const text = editorText(value);
    if (!supports(text)) throw new Error(`Field ${label} berisi karakter yang tidak didukung font.`);
    const maxLength = field.getMaxLength();
    if (maxLength !== undefined && text.length > maxLength) throw new Error(`Field ${label} memuat maksimal ${maxLength} karakter.`);
    field.setText(text);
    field.defaultUpdateAppearances(font);
  } else if (field instanceof PDFCheckBox && typeof value === "boolean") {
    if (value) field.check();
    else field.uncheck();
    field.defaultUpdateAppearances();
  } else if (field instanceof PDFRadioGroup && typeof value === "string") {
    if (field.getOptions().includes(value)) field.select(value);
    else {
      const option = field.acroField.getOnValues().find(item => item.decodeText() === value);
      if (!option) throw new Error(`Pilihan untuk field ${label} tidak ditemukan.`);
      field.acroField.setValue(option);
    }
    field.defaultUpdateAppearances();
  } else if ((field instanceof PDFDropdown || field instanceof PDFOptionList) && Array.isArray(value)) {
    applyChoice(field, value, font, supports);
  } else throw new Error(`Nilai untuk field ${label} tidak didukung oleh formulir ini.`);
}

function fillForm(pdf, values, font, supports) {
  const form = pdf.catalog.lookupMaybe(key("AcroForm"), PDFDict);
  if (form?.has(key("XFA"))) throw new Error("Formulir XFA memerlukan aplikasi yang mendukung pengisian XFA.");
  if (!form) throw new Error("Field formulir tidak dapat ditemukan di PDF.");

  const annotations = new Set(pdf.getPages().flatMap(page =>
    (page.node.Annots()?.asArray() ?? []).map(ref => pdf.context.lookup(ref))));
  const fields = pdf.getForm().getFields();
  for (const [name, value] of values) {
    const matching = fields.filter(candidate => candidate.getName() === name);
    const widgets = matching.length === 1 ? matching[0].acroField.getWidgets() : [];
    if (!widgets.length || !widgets.every(widget => annotations.has(widget.dict))) {
      throw new Error(`Field ${name} tidak terhubung dengan benar ke formulir PDF.`);
    }
    applyField(matching[0], value, font, supports);
  }
}

function insertText(pdf, placement, font, supports) {
  const { number, text: value, point: [x, y], size, display: [width, height], toPdf } = placement;
  const text = editorText(value);
  const lines = text.split("\n");
  if (!supports(text)) throw new Error(`Teks tambahan pada halaman ${number} berisi karakter yang tidak didukung font.`);
  if (x < 0 || y < 0 || y + size * lineSpacing * lines.length > height || lines.some(line => x + font.widthOfTextAtSize(line, size) > width)) {
    throw new Error(`Teks tambahan pada halaman ${number} melewati tepi halaman. Pindahkan teks atau kecilkan ukurannya.`);
  }
  const [a, b] = toPdf;
  const scale = Math.hypot(a, b);
  const [left, baseline] = transformPoint(toPdf, [x, y + size * baselineOffset]);
  pdf.getPage(number - 1).drawText(text, {
    x: left, y: baseline, font, size: size * scale, lineHeight: size * scale * lineSpacing,
    rotate: degrees(Math.atan2(b, a) * 180 / Math.PI),
  });
}

async function insertSignatures(pdf, signatures) {
  const images = new Map();
  for (const { number, png, point: [x, y], size: [width, height], display: [pageWidth, pageHeight], toPdf } of signatures) {
    const tolerance = 1e-6;
    if (!Number.isInteger(number) || number < 1 || number > pdf.getPageCount()) throw new Error("Halaman tanda tangan tidak ditemukan.");
    if (![x, y, width, height, pageWidth, pageHeight, ...toPdf].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0 ||
        x + width > pageWidth + tolerance || y + height > pageHeight + tolerance) {
      throw new Error(`Tanda tangan pada halaman ${number} melewati tepi halaman.`);
    }
    if (!images.has(png)) images.set(png, await pdf.embedPng(await png.arrayBuffer()));
    const [a, b, c, d] = toPdf;
    const [left, bottom] = transformPoint(toPdf, [x, y + height]);
    pdf.getPage(number - 1).drawImage(images.get(png), {
      x: left, y: bottom, width: width * Math.hypot(a, b), height: height * Math.hypot(c, d),
      rotate: degrees(Math.atan2(b, a) * 180 / Math.PI),
    });
  }
}

export async function exportEditedPdf({ file, filename, fields = [], placements = [], signatures = [] }, { fontBytes } = {}) {
  const name = `${pdfStem(filename)}-edited.pdf`;
  if (!fields.length && !placements.length && !signatures.length) return { name, blob: file };

  const pdf = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
  if (fields.length || placements.length) {
    const [{ default: fontkit }, bytes] = await Promise.all([import(ocrAsset("fontkit.mjs")), editorFontBytes(fontBytes)]);
    pdf.registerFontkit(fontkit);
    const font = await pdf.embedFont(bytes, { subset: !fields.length });
    const characters = new Set(font.getCharacterSet());
    const supports = value => [...value].every(character => character === "\n" || characters.has(character.codePointAt(0)));
    if (fields.length) fillForm(pdf, fields, font, supports);
    for (const placement of placements) insertText(pdf, placement, font, supports);
  }
  await insertSignatures(pdf, signatures);
  const data = await pdf.save({ addDefaultPage: false, updateFieldAppearances: false });
  return { name, blob: new Blob([data], { type: "application/pdf" }) };
}
