import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { toolRoutes } from "../src/routes.js";
import { ocrAssetFolder, ocrWorkerPolicy } from "../src/ocr/assets.js";

const source = new URL("../src/", import.meta.url);
const output = new URL("../dist/", import.meta.url);
const dependencies = new URL("../node_modules/", import.meta.url);

const vendorFiles = {
  "dm-sans.woff2": "@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2",
  "dm-sans-LICENSE.txt": "@fontsource-variable/dm-sans/LICENSE",
  "NotoSans-Bold.ttf": "@expo-google-fonts/noto-sans/700Bold/NotoSans_700Bold.ttf",
  "NotoSans-Italic.ttf": "@expo-google-fonts/noto-sans/400Regular_Italic/NotoSans_400Regular_Italic.ttf",
  "NotoSans-BoldItalic.ttf": "@expo-google-fonts/noto-sans/700Bold_Italic/NotoSans_700Bold_Italic.ttf",
  "NotoSans-LICENSE.txt": "@expo-google-fonts/noto-sans/LICENSE_FONT",
  "jszip.min.js": "jszip/dist/jszip.min.js",
  "jszip-LICENSE.txt": "jszip/LICENSE.markdown",
  "pdf-lib.esm.min.js": "pdf-lib/dist/pdf-lib.esm.min.js",
  "pdf-lib-LICENSE.txt": "pdf-lib/LICENSE.md",
  "pdf.min.mjs": "pdfjs-dist/build/pdf.min.mjs",
  "pdf.worker.min.mjs": "pdfjs-dist/build/pdf.worker.min.mjs",
  "pdfjs-LICENSE.txt": "pdfjs-dist/LICENSE",
  cmaps: "pdfjs-dist/cmaps",
  iccs: "pdfjs-dist/iccs",
  standard_fonts: "pdfjs-dist/standard_fonts",
  wasm: "pdfjs-dist/wasm",
  "pdfium/index.js": "@embedpdf/pdfium/dist/index.browser.js",
  "pdfium/pdfium.wasm": "@embedpdf/pdfium/dist/pdfium.wasm",
  "pdfium/LICENSE": "@embedpdf/pdfium/LICENSE",
  "pdfium/LICENSE.pdfium": "@embedpdf/pdfium/LICENSE.pdfium",
};

async function copyOcrAssets() {
  const ocr = new URL(`vendor/${ocrAssetFolder}/`, output);
  await Promise.all(["core/", "models/"].map(path => mkdir(new URL(path, ocr), { recursive: true })));
  const files = {
    "tesseract.esm.min.js": "tesseract.js/dist/tesseract.esm.min.js",
    "worker.min.js": "tesseract.js/dist/worker.min.js",
    "worker.min.js.LICENSE.txt": "tesseract.js/dist/worker.min.js.LICENSE.txt",
    "LICENSE-tesseract.txt": "tesseract.js/LICENSE.md",
    "LICENSE-core.txt": "tesseract.js-core/LICENSE",
    "LICENSE-pako.txt": "pako/LICENSE",
    "NotoSans-Regular.ttf": "@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf",
    "LICENSE-font.txt": "@expo-google-fonts/noto-sans/LICENSE_FONT",
  };
  for (const variant of ["lstm", "simd-lstm", "relaxedsimd-lstm"]) {
    const file = `tesseract-core-${variant}.wasm.js`;
    files[`core/${file}`] = `tesseract.js-core/${file}`;
  }
  for (const code of ["eng", "ind"]) {
    files[`models/${code}.traineddata.gz`] = `@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`;
  }
  await Promise.all(Object.entries(files).map(([path, sourcePath]) => cp(new URL(sourcePath, dependencies), new URL(path, ocr))));
  // The UMD build includes pako. Wrap it as a module for the native PDF worker.
  const fontkit = await readFile(new URL("@pdf-lib/fontkit/dist/fontkit.umd.min.js", dependencies), "utf8");
  await writeFile(new URL("fontkit.mjs", ocr), `const scope = {};\n(function () {\n${fontkit}\n}).call(scope);\nexport default scope.fontkit;\n`);
  await cp(new URL("ocr/THIRD-PARTY.txt", source), new URL("THIRD-PARTY.txt", ocr));
  await writeFile(new URL("_headers", output), `/vendor/${ocrAssetFolder}/*\n  Cache-Control: public, max-age=31536000, immutable\n/vendor/${ocrAssetFolder}/worker.min.js\n  Content-Security-Policy: ${ocrWorkerPolicy}\n/ocr/recognition-worker.js\n  Content-Security-Policy: ${ocrWorkerPolicy}\n/pdf-worker.js\n  Content-Security-Policy: ${ocrWorkerPolicy}\n`);
}

async function writeSample() {
  const sample = await PDFDocument.create();
  sample.setTitle("Ringkasan Dokumen");
  const page = sample.addPage([595.28, 841.89]);
  const regular = await sample.embedFont(StandardFonts.Helvetica);
  const bold = await sample.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.14, 0.12, 0.22);
  const slate = rgb(0.34, 0.34, 0.43);
  const purple = rgb(0.35, 0.26, 0.82);
  const rule = rgb(0.84, 0.84, 0.89);
  const lavender = rgb(0.95, 0.93, 1);

  const text = (value, x, y, size, font = regular, color = ink) => page.drawText(value, { x, y, size, font, color });
  const line = (y) => page.drawLine({ start: { x: 56, y }, end: { x: 539, y }, thickness: 1, color: rule });

  page.drawRectangle({ x: 56, y: 755, width: 151, height: 30, color: lavender });
  text("DOKUMEN CONTOH", 69, 765, 12, bold, purple);
  text("Ringkasan Dokumen", 56, 698, 34, bold);
  text("Arsip administrasi", 56, 668, 16, regular, slate);
  line(639);

  text("Ikhtisar", 56, 599, 19, bold);
  text("Ringkasan ini memuat informasi dasar sebuah arsip", 56, 570, 14, regular, slate);
  text("dan riwayat persiapannya sebelum disimpan.", 56, 549, 14, regular, slate);

  page.drawRectangle({ x: 56, y: 443, width: 483, height: 39, color: lavender });
  text("Informasi", 70, 458, 13, bold);
  text("Keterangan", 289, 458, 13, bold);
  const rows = [["Jenis dokumen", "Ringkasan"], ["Kategori", "Administrasi"], ["Distribusi", "Internal"]];
  for (const [index, [label, value]] of rows.entries()) {
    const rowY = 417 - index * 43;
    text(label, 70, rowY, 13, regular, slate);
    text(value, 289, rowY, 13, regular, ink);
    line(rowY - 15);
  }

  text("Catatan", 56, 254, 18, bold);
  text("Dokumen contoh untuk pratinjau watermark.", 56, 225, 14, regular, slate);
  line(70);
  text("Ringkasan Dokumen", 56, 49, 11, regular, slate);
  text("1", 532, 49, 11, regular, slate);

  await writeFile(new URL("sample.pdf", output), await sample.save());
}

await cp(source, output, { recursive: true });
await mkdir(new URL("vendor/pdfium/", output), { recursive: true });
const appHtml = await readFile(new URL("index.html", source), "utf8");
await Promise.all([
  writeSample(),
  copyOcrAssets(),
  ...Object.values(toolRoutes).map(async ({ path, title }) => {
    const directory = new URL(`${path === "/" ? "watermark" : path.slice(1)}/`, output);
    await mkdir(directory, { recursive: true });
    const page = appHtml.replace("<title>Webtermark | Watermark PDF Massal</title>", `<title>Webtermark | ${title}</title>`);
    await writeFile(new URL("index.html", directory), page);
  }),
  ...Object.entries(vendorFiles).map(([name, path]) => cp(
    new URL(path, dependencies),
    new URL(`vendor/${name}`, output),
    { recursive: true },
  )),
]);
console.log("Webtermark siap di folder dist.");
