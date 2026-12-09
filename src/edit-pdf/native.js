import { init } from "../vendor/pdfium/index.js";
import { editorFontBytes, editorText } from "./font.js";

const textObject = 1;
const fillText = 0;
const trueTypeFont = 2;
const decoder = new TextDecoder("utf-16le");
let engine;

function pdfium(wasmBinary) {
  engine ??= init(wasmBinary ? { wasmBinary } : { locateFile: file => new URL(`../vendor/pdfium/${file}`, import.meta.url).href })
    .then(api => { api.PDFiumExt_Init(); return api; });
  return engine;
}

function memory(api, size, use) {
  const { pdfium: module } = api;
  const ptr = module.wasmExports.malloc(size);
  if (!ptr) throw new Error("Memori browser tidak cukup untuk mengedit PDF ini.");
  try { return use(ptr, module); }
  finally { module.wasmExports.free(ptr); }
}

async function withPage(file, number, wasmBinary, use) {
  const api = await pdfium(wasmBinary);
  const bytes = new Uint8Array(await file.arrayBuffer());
  return memory(api, bytes.length, (ptr, module) => {
    module.HEAPU8.set(bytes, ptr);
    const document = api.FPDF_LoadMemDocument(ptr, bytes.length, "");
    if (!document) throw new Error("Isi PDF tidak bisa dibuka untuk pengeditan teks.");
    try {
      if (api.FPDF_GetSecurityHandlerRevision(document) >= 0) throw new Error("PDF terkunci atau dilindungi sandi.");
      const page = api.FPDF_LoadPage(document, number - 1);
      if (!page) throw new Error("Halaman PDF tidak dapat dimuat.");
      try { return use(api, document, page); }
      finally { api.FPDF_ClosePage(page); }
    } finally { api.FPDF_CloseDocument(document); }
  });
}

function readText(api, textPage, object) {
  const length = api.FPDFTextObj_GetText(object, textPage, 0, 0);
  if (length <= 2) return "";
  return memory(api, length, (ptr, module) => {
    const read = api.FPDFTextObj_GetText(object, textPage, ptr, length);
    return read > 2 && read <= length ? decoder.decode(module.HEAPU8.subarray(ptr, ptr + read - 2)) : "";
  });
}

function bounds(api, object) {
  return memory(api, 16, (ptr, module) => {
    if (!api.FPDFPageObj_GetBounds(object, ptr, ptr + 4, ptr + 8, ptr + 12)) return;
    const rect = Array.from(module.HEAPF32.subarray(ptr / 4, ptr / 4 + 4));
    if (rect.every(Number.isFinite)) return rect;
  });
}

function listText(api, page) {
  const textPage = api.FPDFText_LoadPage(page);
  if (!textPage) return [];
  try {
    const result = [];
    const count = api.FPDFPage_CountObjects(page);
    for (let index = 0; index < count; index += 1) {
      const object = api.FPDFPage_GetObject(page, index);
      if (api.FPDFPageObj_GetType(object) !== textObject || api.FPDFTextObj_GetTextRenderMode(object) !== fillText) continue;
      const text = readText(api, textPage, object);
      const rect = text.trim() && bounds(api, object);
      if (rect && rect[2] > rect[0] && rect[3] > rect[1]) result.push({ index, text, rect });
    }
    return result;
  } finally { api.FPDFText_ClosePage(textPage); }
}

export function inspectNativeText({ file, number }, { wasmBinary } = {}) {
  return withPage(file, number, wasmBinary, (api, document, page) => listText(api, page));
}

function writeWide(api, text, use) {
  return memory(api, (text.length + 1) * 2, (ptr, module) => {
    module.stringToUTF16(text, ptr, (text.length + 1) * 2);
    return use(ptr);
  });
}

function setWithOriginalFont(api, object, page, original, value) {
  const font = api.FPDFTextObj_GetFont(object);
  const embedded = api.FPDFFont_GetIsEmbedded(font) !== 0;
  if ([...value].some(character => !original.includes(character) && (embedded || !/^[\x20-\x7E]$/.test(character)))) return false;
  if (!writeWide(api, value, ptr => api.FPDFText_SetText(object, ptr))) return false;

  const textPage = api.FPDFText_LoadPage(page);
  if (!textPage) return false;
  try { return readText(api, textPage, object).normalize("NFC").trim() === value; }
  finally { api.FPDFText_ClosePage(textPage); }
}

function setReplacementStyle(api, from, to) {
  return memory(api, 24, (ptr, module) => {
    if (!api.FPDFPageObj_GetMatrix(from, ptr) || !api.FPDFPageObj_SetMatrix(to, ptr)) return false;
    if (!api.FPDFPageObj_GetFillColor(from, ptr, ptr + 4, ptr + 8, ptr + 12)) return false;
    const color = module.HEAPU32.subarray(ptr / 4, ptr / 4 + 4);
    return api.FPDFPageObj_SetFillColor(to, ...color);
  });
}

function newTextObject(api, document, from, text, fontBytes) {
  const size = memory(api, 4, (ptr, module) => api.FPDFTextObj_GetFontSize(from, ptr) ? module.HEAPF32[ptr / 4] : 0);
  if (!(size > 0)) throw new Error("Ukuran teks asli tidak dapat dibaca.");
  const font = memory(api, fontBytes.length, (ptr, module) => {
    module.HEAPU8.set(fontBytes, ptr);
    return api.FPDFText_LoadFont(document, ptr, fontBytes.length, trueTypeFont, true);
  });
  if (!font) throw new Error("Font pengganti tidak dapat dibuka.");
  try {
    const object = api.FPDFPageObj_CreateTextObj(document, font, size);
    if (!object) throw new Error("Teks pengganti tidak dapat dibuat.");
    if (!writeWide(api, text, ptr => api.FPDFText_SetText(object, ptr)) || !setReplacementStyle(api, from, object)) {
      api.FPDFPageObj_Destroy(object);
      throw new Error("Teks pengganti tidak dapat dipasang di halaman ini.");
    }
    return object;
  } finally { api.FPDFFont_Close(font); }
}

function overlap(a, b) {
  const width = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const height = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  return Math.max(0, width - .5) * Math.max(0, height - .5);
}

function checkFit(rect, target, other, view) {
  if (!rect || rect[0] < Math.min(view[0], target.rect[0]) - 1 || rect[1] < Math.min(view[1], target.rect[1]) - 1 ||
    rect[2] > Math.max(view[2], target.rect[2]) + 1 || rect[3] > Math.max(view[3], target.rect[3]) + 1 ||
    other.some(item => item.index !== target.index && overlap(rect, item.rect) > overlap(target.rect, item.rect) + 1)) {
    throw new Error("Teks pengganti melewati ruang yang tersedia atau bertumpuk dengan teks lain. Coba teks yang lebih pendek.");
  }
}

function save(api, document) {
  const writer = api.PDFiumExt_OpenFileWriter();
  if (!writer) throw new Error("Penulisan PDF tidak dapat dimulai.");
  try {
    if (!api.FPDF_SaveAsCopy(document, writer, 2)) throw new Error("Perubahan teks gagal disimpan ke PDF.");
    const size = api.PDFiumExt_GetFileWriterSize(writer);
    if (!size) throw new Error("PDF dengan teks pengganti kosong.");
    return memory(api, size, (ptr, module) => {
      api.PDFiumExt_GetFileWriterData(writer, ptr, size);
      return new Blob([module.HEAPU8.slice(ptr, ptr + size)], { type: "application/pdf" });
    });
  } finally { api.PDFiumExt_CloseFileWriter(writer); }
}

export async function replaceNativeText({ file, number, index, original, value, view }, { wasmBinary, fontBytes } = {}) {
  const text = editorText(value).trim();
  if (/[\n\p{C}]/u.test(text)) throw new Error("Masukkan pengganti dalam satu baris teks.");
  const font = text ? await editorFontBytes(fontBytes) : null;
  const blob = await withPage(file, number, wasmBinary, (api, document, page) => {
    const items = listText(api, page);
    const target = items.find(item => item.index === index && item.text === original);
    if (!target) throw new Error("Teks sasaran sudah berubah. Pilih ulang teks pada halaman.");
    const object = api.FPDFPage_GetObject(page, index);
    if (text && setWithOriginalFont(api, object, page, target.text, text)) {
      checkFit(bounds(api, object), target, items, view);
    } else {
      if (text) {
        const replacement = newTextObject(api, document, object, text, font);
        try { checkFit(bounds(api, replacement), target, items, view); }
        catch (error) { api.FPDFPageObj_Destroy(replacement); throw error; }
        if (!api.FPDFPage_InsertObjectAtIndex(page, replacement, index)) throw new Error("Teks pengganti gagal disisipkan.");
      }
      if (!api.FPDFPage_RemoveObject(page, object)) throw new Error("Teks asli gagal diganti.");
      api.FPDFPageObj_Destroy(object);
    }
    if (!api.FPDFPage_GenerateContent(page)) throw new Error("Halaman gagal diperbarui.");
    return save(api, document);
  });
  if (text) {
    const saved = await inspectNativeText({ file: blob, number }, { wasmBinary });
    if (!saved.some(item => item.index === index && item.text.trim().normalize("NFC") === text)) {
      throw new Error("Sebagian karakter pengganti tidak didukung font PDF. Periksa teks yang dimasukkan.");
    }
  }
  return blob;
}
