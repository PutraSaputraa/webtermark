import { parsePageRange } from "../watermark.js";
import { pdfStem } from "../pdf-plan.js";

export const languages = {
  mixed: { title: "Indonesia + Inggris", codes: ["ind", "eng"] },
  ind: { title: "Bahasa Indonesia", codes: ["ind"] },
  eng: { title: "Inggris", codes: ["eng"] },
};

export const quality = {
  quick: { dpi: 150, imageEdge: 1800, hint: "Sekitar 150 DPI untuk scan yang jelas." },
  balanced: { dpi: 225, imageEdge: 2650, hint: "Sekitar 225 DPI, sesuai untuk sebagian besar dokumen." },
  precise: { dpi: 300, imageEdge: 3800, hint: "Hingga 300 DPI untuk tulisan kecil. Pemrosesan memakai lebih banyak memori." },
};

export function choosePages(total, scope, range, picks = new Set()) {
  if (!total) return { pages: [], error: "Dokumen belum siap." };
  try {
    let ranges;
    if (scope === "range") {
      ranges = parsePageRange(range);
      if (ranges.some(({ first, last }) => first > total || (last !== Infinity && last > total))) {
        throw new Error(`Rentang harus berada di halaman 1 sampai ${total}.`);
      }
    }
    const pages = [];
    for (let page = 1; page <= total; page += 1) {
      if ((scope === "odd" && page % 2 === 0) || (scope === "even" && page % 2 !== 0)) continue;
      if (scope === "picks" && !picks.has(page)) continue;
      if (ranges && !ranges.some(({ first, last }) => page >= first && page <= last)) continue;
      pages.push(page);
    }
    if (!pages.length) throw new Error("Pilih minimal satu halaman untuk dokumen ini.");
    return { pages, error: "" };
  } catch (error) {
    return { pages: [], error: error.message };
  }
}

export function orderedResults(document) {
  return [...document.results.entries()].sort(([a], [b]) => a - b).filter(([, result]) => !result.error);
}

const paragraphBreak = /\r?\n(?:[ \t]*\r?\n)+/u;
const lineBreak = /\r?\n/u;
const listMarker = /^[ \t]*(?:[-*+•◦▪]|\(?\d+[.)]|\(?[a-z][.)])[ \t]/iu;
const columnGap = /\S(?: {3,}|\t)[ \t]*\S/u;
const trailingHyphen = /[-\u00ad][ \t]*$/u;

function reflowParagraphs(text, originalText) {
  const paragraphs = text.split(paragraphBreak);
  const source = text === originalText ? paragraphs : originalText.split(paragraphBreak);
  if (paragraphs.length !== source.length) return text;

  return paragraphs.map((paragraph, index) => {
    const lines = paragraph.split(lineBreak);
    if (lines.length < 2) return paragraph;
    const sourceLines = source === paragraphs ? lines : source[index].split(lineBreak);
    if (lines.length !== sourceLines.length || sourceLines.some(line => listMarker.test(line) || columnGap.test(line) || trailingHyphen.test(line))) {
      return paragraph;
    }
    return lines.map(line => line.trim()).join(" ");
  }).join("\n\n");
}

export function resultText(result, { original = false, layout = "paragraphs" } = {}) {
  if (!result || result.error) return "";
  if (original) return result.originalText;
  if (result.editedText !== undefined) return result.editedText;
  if (layout === "paragraphs" && result.paragraphLayout) {
    return result.paragraphLayout.map(({ start, end, prefix }) => {
      const text = result.words.slice(start, end).map(word => word.edited ?? word.text).filter(Boolean).join(" ");
      return prefix + text;
    }).join("");
  }
  const corrected = result.words.some(word => word.edited !== undefined);
  const text = corrected ? wordsToText(result.words) : result.originalText;
  return layout === "paragraphs" && result.method === "ocr" ? reflowParagraphs(text, result.originalText) : text;
}

export function wordsToText(words, edited = true) {
  let output = "";
  let previous;
  for (const word of words) {
    const text = edited ? (word.edited ?? word.text) : word.text;
    if (!text) continue;
    if (previous) output += previous.paragraph !== word.paragraph ? "\n\n" : previous.line !== word.line ? "\n" : " ";
    output += text;
    previous = word;
  }
  return output;
}

export const pageTextSeparator = "\n\n";

export function documentText(entry, { page, original = false, layout, pageNumbers = false, separators = false } = {}) {
  const results = typeof page === "number" ? [[page, entry.results.get(page)]] : orderedResults(entry);
  return results.map(([number, result]) => {
    const text = resultText(result, { original, layout });
    return pageNumbers ? `Halaman ${number}\n${text}` : text;
  }).join(separators ? "\n\n--------\n\n" : pageTextSeparator);
}

export function recognitionStats(results, layout) {
  let confidenceSum = 0;
  let confidenceCount = 0;
  let words = 0;
  let characters = 0;
  let review = 0;
  let duration = 0;
  for (const result of results) {
    const text = resultText(result, { layout });
    words += text.match(/[^\s]+/gu)?.length ?? 0;
    characters += Array.from(text).length;
    duration += result.duration || 0;
    let unsure = result.review || !text.trim();
    for (const word of result.words) {
      if (!Number.isFinite(word.confidence)) continue;
      confidenceSum += word.confidence;
      confidenceCount += 1;
      if (word.confidence < 70 && word.edited === undefined) unsure = true;
    }
    if (unsure) review += 1;
  }
  return { words, characters, duration, review, confidence: confidenceCount ? confidenceSum / confidenceCount : null };
}

export function sourceStem(name) {
  return pdfStem(name.replace(/\.(jpe?g|png|webp)$/i, ""));
}

export function uniqueNames(results) {
  const used = new Set();
  return results.map(result => {
    const index = result.name.lastIndexOf(".");
    const stem = result.name.slice(0, index);
    const extension = result.name.slice(index);
    let name = result.name;
    for (let suffix = 2; used.has(name.toLowerCase()); suffix += 1) name = `${stem}-${suffix}${extension}`;
    used.add(name.toLowerCase());
    return { ...result, name };
  });
}
