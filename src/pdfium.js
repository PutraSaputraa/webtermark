let engine;

function pdfium(wasmBinary) {
  engine ??= import("./vendor/pdfium/index.js").then(async ({ init }) => {
    const api = await init(wasmBinary ? { wasmBinary } : { locateFile: file => new URL(`./vendor/pdfium/${file}`, import.meta.url).href });
    api.PDFiumExt_Init();
    return api;
  });
  return engine;
}

function allocate(module, size) {
  const ptr = module.wasmExports.malloc(size);
  if (!ptr) throw new RangeError("Memori browser tidak cukup untuk memproses PDF ini.");
  return ptr;
}

export function memory(api, size, use) {
  const { pdfium: module } = api;
  const ptr = allocate(module, size);
  try { return use(ptr, module); }
  finally { module.wasmExports.free(ptr); }
}

export async function withPdfiumDocument(bytes, wasmBinary, use) {
  const api = await pdfium(wasmBinary);
  const { pdfium: module } = api;
  const ptr = allocate(module, bytes.length);
  try {
    module.HEAPU8.set(bytes, ptr);
    const document = api.FPDF_LoadMemDocument(ptr, bytes.length, "");
    try { return await use(api, document); }
    finally { if (document) api.FPDF_CloseDocument(document); }
  } finally { module.wasmExports.free(ptr); }
}

export function savePdfiumDocument(api, document) {
  const writer = api.PDFiumExt_OpenFileWriter();
  if (!writer) throw new Error("Penulisan PDF tidak dapat dimulai.");
  try {
    const noIncremental = 2;
    if (!api.FPDF_SaveAsCopy(document, writer, noIncremental)) throw new Error("PDF gagal disimpan.");
    const size = api.PDFiumExt_GetFileWriterSize(writer);
    if (!size) throw new Error("Hasil PDF kosong.");
    return memory(api, size, (ptr, module) => {
      if (api.PDFiumExt_GetFileWriterData(writer, ptr, size) !== size) throw new Error("Hasil PDF tidak lengkap.");
      return module.HEAPU8.slice(ptr, ptr + size);
    });
  } finally { api.PDFiumExt_CloseFileWriter(writer); }
}
