import { ocrAsset, ocrAssetFolder } from "./assets.js";

let worker;
let phase = "model";

function progress(info) {
  const stage = info.status === "recognizing text" ? "recognition" : phase;
  const value = stage === "recognition" && Number.isFinite(info.progress) ? info.progress : null;
  self.postMessage({ progress: { stage, value } });
}

async function initialize({ codes, dpi }) {
  const { default: { createWorker, OEM, PSM } } = await import(ocrAsset("tesseract.esm.min.js"));
  const engine = await createWorker(codes, OEM.LSTM_ONLY, {
    workerPath: ocrAsset("worker.min.js"),
    corePath: ocrAsset("core/"),
    langPath: ocrAsset("models"),
    cachePath: `webtermark-${ocrAssetFolder}`,
    cacheMethod: "write",
    workerBlobURL: false,
    gzip: true,
    logger: progress,
    errorHandler() {
      // Tesseract can fail while initializing a language before its promise settles.
      if (phase === "model") self.postMessage({ error: "Model OCR gagal dimuat. Coba lagi setelah aset bahasa tersedia." });
    },
  });
  await engine.setParameters({ tessedit_pageseg_mode: PSM.AUTO, preserve_interword_spaces: "1", user_defined_dpi: String(dpi) });
  worker = engine;
  phase = "recognition";
}

function compact(data) {
  const lines = [];
  let paragraphIndex = 0;
  for (const block of data.blocks ?? []) {
    for (const paragraph of block.paragraphs ?? []) {
      paragraphIndex += 1;
      for (const line of paragraph.lines ?? []) {
        lines.push({ paragraph: paragraphIndex, baseline: line.baseline, words: (line.words ?? []).map(({ text, confidence, bbox }) => ({ text, confidence, bbox })) });
      }
    }
  }
  return { text: data.text.trim(), lines };
}

self.addEventListener("message", async ({ data }) => {
  try {
    if (data.type === "initialize") {
      await initialize(data);
      self.postMessage({ result: true });
    } else {
      if (!worker) throw new Error();
      const { data: recognized } = await worker.recognize(data.blob, { rotateAuto: false }, { text: true, blocks: true });
      self.postMessage({ result: compact(recognized) });
    }
  } catch {
    self.postMessage({ error: phase === "model"
      ? "Model OCR atau WebAssembly gagal dimuat. Coba lagi atau gunakan mode teks digital."
      : "Pengenalan halaman gagal. Coba preset dengan penggunaan memori lebih rendah." });
  }
});
