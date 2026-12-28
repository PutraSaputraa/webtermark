import { AnnotationMode, OPS } from "../vendor/pdf.min.mjs";
import { createPdfSession } from "../pdf-renderer.js";
import { digitalParagraphLayout, taggedTextBlocks } from "./digital-layout.js";
import { bounds, compose, coversWord, invert, normalizedPdfMap, recognitionGeometry, rectangle, transformPoint } from "./geometry.js";
import { canceled, createPreparer, createRecognizer } from "./engine.js";
import { quality, wordsToText } from "./model.js";

const imageOps = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject]);
const textOps = new Set([OPS.showText, OPS.showSpacedText, OPS.nextLineShowText, OPS.nextLineSetSpacingShowText]);

export async function identifyFile(file) {
  const bytes = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  const text = new TextDecoder().decode(bytes);
  if (text.includes("%PDF-")) return "pdf";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => byte === bytes[index])) return "png";
  if (text.startsWith("RIFF") && text.slice(8, 12) === "WEBP") return "webp";
  throw new Error("Format file tidak dikenali. Pilih PDF, JPG, PNG, atau WEBP yang valid.");
}

export async function inspectDocument(file) {
  const format = await identifyFile(file);
  if (format !== "pdf") {
    try {
      const image = await createImageBitmap(file);
      const size = { width: image.width, height: image.height };
      image.close();
      return { format, pageCount: 1, ...size };
    } catch {
      throw new Error("Gambar rusak atau ukurannya melebihi kemampuan browser.");
    }
  }

  const session = createPdfSession(file);
  try {
    const pdf = await session.ready();
    if (pdf.isPureXfa) throw new Error("PDF formulir XFA dinamis belum didukung.");
    if (!pdf.numPages) throw new Error("PDF ini tidak memiliki halaman.");
    return { format, pageCount: pdf.numPages };
  } catch (error) {
    if (/sandi|XFA|tidak memiliki halaman/.test(error.message)) throw error;
    throw new Error("PDF rusak atau strukturnya tidak dapat dibaca.");
  } finally {
    session.close();
  }
}

function limitedEdge(width, height, requested, exportImage = false) {
  const memory = navigator.deviceMemory ?? 4;
  const ceiling = exportImage ? (memory <= 4 ? 16000000 : 24000000) : (memory <= 4 ? 7500000 : 12000000);
  const long = Math.max(width, height);
  const scale = Math.min(requested / long, Math.sqrt(ceiling / (width * height)));
  return Math.max(1, Math.min(exportImage ? 6400 : 4000, Math.floor(long * scale)));
}

export async function renderOriginal(entry, number, { session, signal, preset, previewEdge = 1200, exportImage = false, omitAnnotations = false } = {}) {
  signal?.throwIfAborted();
  if (entry.format === "pdf") {
    const pdf = await session.ready();
    const page = await pdf.getPage(number);
    const view = page.getViewport({ scale: 1 });
    const max = Math.max(view.width, view.height);
    const requested = preset ? max * quality[preset].dpi / 72 : previewEdge;
    const pixels = limitedEdge(view.width, view.height, requested, exportImage);
    const result = await session.render(number, 0, pixels, signal, { annotationMode: omitAnnotations ? AnnotationMode.DISABLE : undefined });
    return { ...result, basis: [result.viewport.width, result.viewport.height], toPdf: normalizedPdfMap(view) };
  }

  const image = await createImageBitmap(entry.file);
  try {
    signal?.throwIfAborted();
    const long = Math.max(image.width, image.height);
    const requested = Math.min(long, exportImage ? 6400 : preset ? quality[preset].imageEdge : previewEdge);
    const scale = limitedEdge(image.width, image.height, requested, exportImage) / long;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    return { canvas, basis: [canvas.width, canvas.height], toPdf: null };
  } finally {
    image.close();
  }
}

function nativeWords(items, normalized, blocks) {
  const words = [];
  const areas = [];
  const wordMarks = [];
  const marks = [];
  let line = 0;
  let previous;
  let useful = 0;
  let suspect = 0;
  let content = false;

  for (const item of items) {
    if (item.type === "endMarkedContent") marks.pop();
    else if (item.type === "beginMarkedContent" || item.type === "beginMarkedContentProps") {
      const parent = marks.at(-1);
      marks.push({ block: blocks.get(item.id) ?? parent?.block, artifact: Boolean(parent?.artifact || item.tag === "Artifact") });
    }
    if (typeof item.str !== "string") continue;
    const text = item.str.trim();
    if (!text) {
      if (item.hasEOL) { line += 1; previous = undefined; }
      continue;
    }
    content = true;
    useful += text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
    suspect += text.match(/[\uFFFD\uE000-\uF8FF]/gu)?.length ?? 0;
    const [a, b, c, d, x, y] = item.transform;
    const horizontal = Math.hypot(a, b) || 1;
    const vertical = Math.hypot(c, d) || 1;
    const width = Math.max(0, item.width);
    const height = item.height || vertical;
    const point = (offset, elevation) => transformPoint(normalized, [x + a * offset / horizontal + c * elevation / vertical, y + b * offset / horizontal + d * elevation / vertical]);
    const baseline = point(0, 0);
    const cap = point(0, height);
    const lineHeight = Math.hypot(cap[0] - baseline[0], cap[1] - baseline[1]);
    if (previous && Math.abs(baseline[1] - previous[1]) > Math.max(.004, lineHeight * .72)) line += 1;
    if (width > 0) areas.push(bounds([point(0, height), point(width, height), point(width, -height * .22), point(0, -height * .22)]));

    for (const match of item.str.matchAll(/\S+/gu)) {
      const first = match.index / item.str.length * width;
      const last = (match.index + match[0].length) / item.str.length * width;
      const quad = [point(first, height), point(last, height), point(last, -height * .18), point(first, -height * .18)];
      words.push({ text: match[0], quad, line: `digital-${line}`, paragraph: "digital", kind: "digital", confidence: null });
      wordMarks.push(marks.at(-1));
    }
    if (item.hasEOL) { line += 1; previous = undefined; }
    else previous = baseline;
  }

  return { words, areas, useful, suspect, content, paragraphLayout: digitalParagraphLayout(words, wordMarks) };
}

function pageContent({ fnArray, argsArray }, normalized) {
  let matrix = normalized;
  const stack = [];
  let imageArea = 0;
  let textLayer = false;

  for (let index = 0; index < fnArray.length; index += 1) {
    const operation = fnArray[index];
    const args = argsArray[index];
    if (operation === OPS.save || operation === OPS.paintFormXObjectBegin) {
      stack.push(matrix);
      if (operation === OPS.paintFormXObjectBegin && args?.[0]?.length === 6) matrix = compose(matrix, args[0]);
    } else if (operation === OPS.restore || operation === OPS.paintFormXObjectEnd) {
      matrix = stack.pop() || normalized;
    } else if (operation === OPS.transform) {
      matrix = compose(matrix, args);
    } else if (imageOps.has(operation)) {
      const box = bounds(rectangle({ x0: 0, y0: 0, x1: 1, y1: 1 }).map(point => transformPoint(matrix, point)));
      imageArea += Math.max(0, Math.min(1, box.x1) - Math.max(0, box.x0)) * Math.max(0, Math.min(1, box.y1) - Math.max(0, box.y0));
    } else if (textOps.has(operation)) textLayer = true;
  }

  return { imageArea, textLayer };
}

export async function assessPage(page) {
  const view = page.getViewport({ scale: 1 });
  const normalized = compose([1 / view.width, 0, 0, 1 / view.height, 0, 0], view.transform);
  const [{ items }, structure] = await Promise.all([
    page.getTextContent({ includeMarkedContent: true }),
    page.getStructTree().catch(() => null),
  ]);
  const native = nativeWords(items, normalized, taggedTextBlocks(structure));
  const area = native.areas.reduce((total, box) => total + (box.x1 - box.x0) * (box.y1 - box.y0), 0);
  let imageArea = 0;
  let hasTextLayer = native.content;
  if (!hasTextLayer || native.useful < 120 || area < .026) {
    const content = pageContent(await page.getOperatorList({ annotationMode: AnnotationMode.DISABLE }), normalized);
    imageArea = content.imageArea;
    hasTextLayer ||= content.textLayer;
  }
  const usable = native.useful >= 2 && native.suspect <= native.useful / 4;
  const type = !usable ? "scan" : imageArea >= .24 && (native.useful < 95 || area < .017) ? "mixed" : "digital";
  return { ...native, type, hasTextLayer, toPdf: normalizedPdfMap(view) };
}

function confidenceScore({ lines }) {
  let letters = 0;
  let confidence = 0;
  for (const { words } of lines) {
    for (const word of words) {
      const count = word.text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
      letters += count;
      confidence += count * (word.confidence || 0);
    }
  }
  return { letters, mean: letters ? confidence / letters : 0, score: letters ? confidence / letters + Math.min(22, Math.log1p(letters) * 5) : 0 };
}

async function recognizeImage(original, settings, recognizer, preparer, onStage, signal) {
  const { canvas, basis } = original;
  const prep = settings.preprocess;
  const read = async (angle) => {
    signal.throwIfAborted();
    onStage({ stage: "prepare" });
    const { blob, matrix, rotation } = await preparer.prepare(canvas, { ...prep, rotation: angle });
    const raw = await recognizer.recognize(blob);
    return { raw, rotation, toSource: compose([1 / basis[0], 0, 0, 1 / basis[1], 0, 0], invert(matrix)), ...confidenceScore(raw) };
  };

  let best = await read(prep.rotation);
  if (prep.autoRotate && (best.mean < 84 || best.letters < 12)) {
    for (const turn of [90, 180, 270]) {
      const candidate = await read(prep.rotation + turn);
      if (candidate.score > best.score + 3) best = candidate;
    }
  }

  const words = [];
  for (const [lineNumber, line] of best.raw.lines.entries()) {
    for (const word of line.words) {
      if (!word.text.trim() || !word.bbox || word.bbox.x1 <= word.bbox.x0 || word.bbox.y1 <= word.bbox.y0) continue;
      words.push({
        ...recognitionGeometry(word, line, best.toSource),
        text: word.text.trim(), line: `ocr-${lineNumber}`, paragraph: `ocr-${line.paragraph}`,
        kind: "ocr", confidence: Number.isFinite(word.confidence) ? word.confidence : null,
      });
    }
  }
  return { words, rawText: best.raw.text, rotation: best.rotation };
}

function integrateNative(ocr, nativeAreas, native) {
  const words = ocr.filter(word => !coversWord(bounds(word.quad), nativeAreas));
  const lines = new Map();
  for (const word of native) {
    if (!lines.has(word.line)) lines.set(word.line, []);
    lines.get(word.line).push(word);
  }
  for (const line of lines.values()) {
    const y = bounds(line[0].quad).y0;
    const next = words.findIndex(word => bounds(word.quad).y0 > y + .004);
    words.splice(next < 0 ? words.length : next, 0, ...line);
  }
  return words;
}

async function processPage(entry, number, session, settings, recognizer, preparer, signal, onStage) {
  const start = performance.now();
  let assessed;
  if (session) {
    onStage({ stage: "detect" });
    const source = await session.ready();
    const page = await source.getPage(number);
    try { assessed = await assessPage(page); }
    finally { page.cleanup(); }
    entry.pageTypes.set(number, assessed.type);
    signal.throwIfAborted();
  }

  if (settings.mode === "digital" || (settings.mode === "auto" && assessed?.type === "digital")) {
    const words = assessed?.words ?? [];
    return { words, originalText: wordsToText(words, false), paragraphLayout: assessed?.paragraphLayout, method: "digital", type: assessed?.type ?? "image", hasTextLayer: assessed?.hasTextLayer ?? false,
      toPdf: assessed?.toPdf ?? null, duration: performance.now() - start, review: !words.length };
  }

  onStage({ stage: "render" });
  recognizer.prime();
  const original = await renderOriginal(entry, number, { session, preset: settings.preset, signal });
  try {
    const recognized = await recognizeImage(original, settings, recognizer, preparer, onStage, signal);
    const merge = settings.mode === "auto" && assessed?.hasTextLayer;
    const words = merge ? integrateNative(recognized.words, assessed.areas, assessed.words) : recognized.words;
    const review = !words.length || Boolean(recognized.rawText && !recognized.words.length);
    const originalText = merge ? wordsToText(words, false) : (recognized.rawText || wordsToText(words, false));
    return { words, originalText, method: merge ? "mixed" : "ocr", type: assessed?.type ?? "image", hasTextLayer: assessed?.hasTextLayer ?? false,
      toPdf: original.toPdf, forceRaster: settings.mode === "force" && Boolean(assessed?.hasTextLayer), duration: performance.now() - start,
      preprocessing: { ...settings.preprocess, appliedRotation: recognized.rotation }, review };
  } finally {
    original.canvas.width = original.canvas.height = 0;
  }
}

export async function runOcrQueue(tasks, settings, signal, { onProgress, onPage, onDocument }) {
  const counts = { completed: 0, total: tasks.reduce((total, task) => total + task.pages.length, 0), succeeded: 0, failed: 0, errors: 0 };
  let context;
  const report = info => onProgress({ ...counts, ...context, ...info });
  const recognizer = createRecognizer(settings, signal, report);
  const preparer = createPreparer(signal);

  try {
    for (const [index, { entry, pages }] of tasks.entries()) {
      if (signal.aborted) { onDocument(entry, "canceled"); continue; }
      let errors = 0;
      let attempted = 0;
      const session = entry.format === "pdf" ? createPdfSession(entry.file) : undefined;
      const abort = () => session?.close();
      signal.addEventListener("abort", abort, { once: true });
      onDocument(entry, "working");
      try {
        for (const number of pages) {
          if (signal.aborted) throw canceled();
          context = { entry, documentNumber: index + 1, documentTotal: tasks.length, number };
          try {
            const result = await processPage(entry, number, session, settings, recognizer, preparer, signal, report);
            signal.throwIfAborted();
            onPage(entry, number, result);
          } catch (error) {
            if (signal.aborted) throw canceled();
            errors += 1;
            counts.errors += 1;
            const message = typeof error.message === "string" && /^(?:Model|Worker|Gambar|Browser|PDF)/.test(error.message)
              ? error.message : "Halaman gagal diproses. Coba preset dengan penggunaan memori lebih rendah.";
            onPage(entry, number, { error: message });
            if (/^(?:Model OCR|Worker OCR)/.test(message)) report({ stage: "model-error", message });
          }
          attempted += 1;
          counts.completed += 1;
          report({ stage: "page" });
        }
        if (errors) counts.failed += 1;
        else counts.succeeded += 1;
        onDocument(entry, errors ? (errors === attempted ? "failed" : "partial") : "done");
      } catch (error) {
        if (error.name !== "AbortError") throw error;
        onDocument(entry, "canceled");
      } finally {
        signal.removeEventListener("abort", abort);
        session?.close();
      }
    }
  } finally {
    recognizer.close();
    preparer.close();
  }
  return { ...counts, canceled: signal.aborted };
}
