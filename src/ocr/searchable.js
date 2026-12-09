import {
  PDFArray, PDFDict, PDFDocument, PDFName, TextRenderingMode, beginText,
  concatTransformationMatrix, drawObject, endText, popGraphicsState, pushGraphicsState,
  setFontAndSize, setTextMatrix, setTextRenderingMode, showText,
} from "../vendor/pdf-lib.esm.min.js";
import { ocrAsset } from "./assets.js";
import { transformPoint } from "./geometry.js";
import { sourceStem } from "./model.js";
import { hasVisualEdits } from "./visual-edit.js";

export class SearchableError extends Error {}
const key = value => PDFName.of(value);

const wordText = word => (word.edited ?? word.text).normalize("NFC").trim();
const positionedWords = record => record?.words.filter(word => word.kind === "ocr" && word.baseline && wordText(word)) ?? [];

function documentFeatures(pdf) {
  const form = pdf.catalog.lookupMaybe(key("AcroForm"), PDFDict);
  const fields = form?.lookupMaybe(key("Fields"), PDFArray);
  const signed = pdf.catalog.has(key("Perms")) || pdf.context.enumerateIndirectObjects().some(([, item]) => item instanceof PDFDict && (
    item.get(key("FT")) === key("Sig") || item.get(key("Type")) === key("Sig") || (item.has(key("ByteRange")) && item.has(key("Contents")))
  ));
  return { signed, interactive: Boolean(fields?.size()), xfa: Boolean(form?.has(key("XFA"))) };
}

async function fontFor(pdf, records, optionalBytes) {
  const [{ default: fontkit }, bytes] = await Promise.all([
    import(ocrAsset("fontkit.mjs")),
    optionalBytes ?? (async () => {
      const response = await fetch(ocrAsset("NotoSans-Regular.ttf"));
      if (!response.ok) throw new SearchableError("Font lapisan teks gagal dimuat. Coba lagi setelah aset tersedia.");
      return response.arrayBuffer();
    })(),
  ]);
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(bytes, { subset: true });
  const charset = new Set(font.getCharacterSet());
  for (const word of records.flatMap(positionedWords)) {
    const text = wordText(word);
    if (/[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(text) || [...text].some(character => !charset.has(character.codePointAt(0)))) {
      throw new SearchableError("Lapisan PDF mendukung aksara Latin. Unduh TXT untuk teks dengan karakter yang tidak didukung font PDF.");
    }
  }
  return font;
}

function addTextLayer(page, words, font, toPdf) {
  if (!words.length) return;
  const name = page.node.newFontDictionary(font.name, font.ref);
  const heightAtOne = font.heightAtSize(1, { descender: false });
  const operations = [pushGraphicsState(), beginText(), setTextRenderingMode(TextRenderingMode.Invisible), setFontAndSize(name, 1)];
  for (const word of words) {
    const text = wordText(word);
    const widthAtOne = font.widthOfTextAtSize(text, 1);
    if (!(widthAtOne > 0 && heightAtOne > 0)) continue;
    const [[x, y], [endX, endY], [riseX, riseY]] = word.baseline.map(point => transformPoint(toPdf, point));
    operations.push(setTextMatrix(
      (endX - x) / widthAtOne, (endY - y) / widthAtOne,
      (riseX - x) / heightAtOne, (riseY - y) / heightAtOne, x, y,
    ));
    // A real space separates words even when their bounding boxes nearly touch.
    operations.push(showText(font.encodeText(`${text} `)));
  }
  page.pushOperators(...operations, endText(), popGraphicsState());
}

async function drawRaster(pdf, page, blob, viewMap) {
  const image = await pdf.embedPng(await blob.arrayBuffer());
  const reference = page.node.newXObject("OcrImage", image.ref);
  const [x, y] = transformPoint(viewMap, [0, 1]);
  const [rightX, rightY] = transformPoint(viewMap, [1, 1]);
  const [topX, topY] = transformPoint(viewMap, [0, 0]);
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(rightX - x, rightY - y, topX - x, topY - y, x, y), drawObject(reference), popGraphicsState());
}

function imageLayout({ width, height }, size) {
  const short = 595.28;
  const long = 841.89;
  const landscape = size === "landscape" || (size === "fit" && width > height);
  const dimensions = size === "image" ? [width * .75, height * .75] : landscape ? [long, short] : [short, long];
  const margin = size === "fit" ? 24 : 0;
  const scale = Math.min((dimensions[0] - margin * 2) / width, (dimensions[1] - margin * 2) / height);
  const fittedWidth = width * scale;
  const fittedHeight = height * scale;
  const x = (dimensions[0] - fittedWidth) / 2;
  const y = (dimensions[1] - fittedHeight) / 2;
  return { dimensions, map: [fittedWidth, 0, 0, -fittedHeight, x, y + fittedHeight] };
}

function samplesFor(included, results, visual) {
  return included.flatMap((sourcePage, index) => {
    const record = results.get(sourcePage);
    if (!record) return [];
    const ocr = positionedWords(record);
    const words = ocr.length ? ocr : record.words.filter(word => word.kind === "digital");
    const representative = words.map(word => ocr.length ? wordText(word) : word.text)
      .filter(text => /[\p{L}\p{N}]/u.test(text))
      .sort((a, b) => b.length - a.length).slice(0, 3);
    const checked = visual ? [...new Set([...ocr.filter(word => word.visualEdit).map(wordText), ...representative])] : representative;
    return checked.length ? [{ number: index + 1, words: checked }] : [];
  });
}

export async function exportSearchablePdf({ entry, records, included, reconstruct = false, imageSize = "image", visual = false }, { requestRaster, report = () => {}, fontBytes } = {}) {
  if (!included.length) throw new SearchableError("Pilih halaman untuk diekspor.");
  const originalPdf = entry.format === "pdf";
  const exportRecords = visual ? records.filter(hasVisualEdits).map(record => ({
    ...record,
    words: record.words.map(word => word.visualEdit ? { ...word, edited: word.visualEdit.text, baseline: word.visualEdit.baseline } : word),
  })) : records;
  if (visual && (!originalPdf || !exportRecords.length)) throw new SearchableError("Terapkan perubahan pada halaman scan sebelum mengunduh PDF.");
  const results = new Map(exportRecords.map(record => [record.number, record]));
  const used = included.map(number => results.get(number)).filter(Boolean);
  if (!used.some(record => positionedWords(record).length || record.words.some(word => word.kind === "digital" && word.text.trim()))) {
    throw new SearchableError("Halaman yang dipilih belum memiliki teks yang dapat diverifikasi untuk PDF.");
  }
  const pdf = originalPdf ? await PDFDocument.load(await entry.file.arrayBuffer(), { updateMetadata: false }) : await PDFDocument.create();
  const features = originalPdf ? documentFeatures(pdf) : {};
  if (features.xfa) throw new SearchableError("Formulir XFA dinamis belum dapat diekspor sebagai PDF yang dapat dicari.");
  if (originalPdf && included.some(number => !Number.isInteger(number) || number < 1 || number > pdf.getPageCount())) {
    throw new SearchableError("Pilihan halaman ekspor tidak sesuai dengan ukuran PDF.");
  }
  const forced = used.filter(record => record.forceRaster && positionedWords(record).length);
  if (forced.length && !reconstruct && !visual) throw new SearchableError("Paksa OCR menemukan halaman dengan lapisan teks. Aktifkan rekonstruksi gambar pada pengaturan ekspor untuk mengganti lapisan tersebut.");
  if ((forced.length || visual) && features.interactive) throw new SearchableError("Rekonstruksi halaman belum bisa digunakan pada PDF yang memiliki formulir interaktif.");
  const addsText = used.some(record => positionedWords(record).length);
  const selectedOnly = originalPdf && included.length !== pdf.getPageCount();
  const modifies = !originalPdf || addsText || selectedOnly;
  const notices = [];
  if (features.signed && modifies) notices.push("Perubahan pada PDF ini dapat membatalkan tanda tangan digital.");
  if (forced.length && !visual) notices.push(`${forced.length} halaman direkonstruksi sebagai gambar. Teks yang baru dikenali tersedia pada lapisan pencarian.`);
  if (selectedOnly) notices.push("Ekspor halaman terpilih dapat memengaruhi penanda dan tautan ke halaman yang dikeluarkan.");
  const name = `${sourceStem(entry.file.name)}-${visual ? "edited" : "searchable"}.pdf`;
  const checks = samplesFor(included, results, visual);
  if (!checks.length) throw new SearchableError("Belum ada kata yang dapat diverifikasi pada lapisan teks PDF.");
  if (!modifies) return { name, pageCount: included.length, blob: entry.file, checks, notices };

  const font = addsText ? await fontFor(pdf, used, fontBytes) : null;
  if (!originalPdf) {
    report(0, 1, "Menyiapkan gambar asli…");
    const { blob, downscaled } = await requestRaster(1);
    const layout = imageLayout(entry, imageSize);
    const page = pdf.addPage(layout.dimensions);
    await drawRaster(pdf, page, blob, layout.map);
    addTextLayer(page, positionedWords(used[0]), font, layout.map);
    if (downscaled) notices.push("Gambar berukuran besar diperkecil saat disalin ke PDF agar sesuai dengan kapasitas browser.");
  } else {
    for (const [index, number] of included.entries()) {
      report(index, included.length, `Menyiapkan halaman ${number}…`);
      const record = results.get(number);
      const words = positionedWords(record);
      if (!words.length) continue;
      const page = pdf.getPage(number - 1);
      if (visual || record.forceRaster) {
        const raster = await requestRaster(number);
        page.node.delete(key("Contents"));
        await drawRaster(pdf, page, raster.blob, record.toPdf);
      }
      addTextLayer(page, words, font, record.toPdf);
    }
    if (selectedOnly) {
      const keep = new Set(included);
      for (let number = pdf.getPageCount(); number > 0; number -= 1) if (!keep.has(number)) pdf.removePage(number - 1);
    }
  }
  report(included.length, included.length, "Menyimpan lapisan teks PDF…");
  const saved = await pdf.save({ addDefaultPage: false, updateFieldAppearances: false });
  return { name, pageCount: included.length, blob: new Blob([saved], { type: "application/pdf" }), checks, notices };
}
