import { bounds, compose, invert, rectangle, transformPoint } from "./geometry.js";

const font = "100px Arial, sans-serif";
const obstructed = "Area kata bertumpuk dengan elemen lain atau latarnya tidak polos. Pilih kata lain.";

function positioned(word) {
  return word?.kind === "ocr" && word.quad?.length === 4 && word.baseline?.length === 3;
}

export function canEditVisualPage(entry, record) {
  return entry?.format === "pdf" && record?.type === "scan" && record.method === "ocr" && record.words.some(positioned);
}

export function hasVisualEdits(record) {
  return Boolean(record?.words?.some(word => word.visualEdit));
}

export function retainVisualEdits(entry, previous, next) {
  const edits = previous?.words.filter(word => word.visualEdit) ?? [];
  if (!edits.length) return 0;
  if (!canEditVisualPage(entry, next)) return edits.length;

  const key = word => JSON.stringify([word.text, word.quad, word.baseline]);
  const targets = new Map(next.words.filter(positioned).map(word => [key(word), word]));
  let skipped = 0;
  for (const word of edits) {
    const candidate = targets.get(key(word));
    if (candidate) candidate.visualEdit = word.visualEdit;
    else skipped += 1;
  }
  return skipped;
}

function wordMap([[x, y], [rightX, rightY], , [bottomX, bottomY]]) {
  return [rightX - x, rightY - y, bottomX - x, bottomY - y, x, y];
}

function rgbMedian(colors) {
  return [0, 1, 2].map(channel => {
    const values = colors.map(color => color[channel]).sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)];
  });
}

const distance = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
const paint = rgb => `rgb(${rgb.join(",")})`;

function crossesBackground(first, second, background) {
  const marked = new Set(first.filter(([, color]) => distance(color, background) > 34).map(([offset]) => offset));
  return second.some(([offset, color]) => distance(color, background) > 34 &&
    (marked.has(offset) || marked.has(offset - 1) || marked.has(offset + 1)));
}

function sampleColors(context, frame, patch, width, height) {
  const guard = Math.max(2, Math.ceil(height * .15));
  const inner = { x0: patch.x0 * width, y0: patch.y0 * height, x1: patch.x1 * width, y1: patch.y1 * height };
  const outer = { x0: inner.x0 - guard, y0: inner.y0 - guard, x1: inner.x1 + guard, y1: inner.y1 + guard };
  const pixelsToCanvas = compose(frame, [1 / width, 0, 0, 1 / height, 0, 0]);
  const extent = bounds(rectangle(outer).map(point => transformPoint(pixelsToCanvas, point)));
  const x0 = Math.floor(extent.x0);
  const y0 = Math.floor(extent.y0);
  const pixels = context.getImageData(x0, y0, Math.ceil(extent.x1) - x0, Math.ceil(extent.y1) - y0);
  const border = [];
  const [top, bottom, left, right] = [[], [], [], []];
  const rows = [];
  const stepX = Math.max(1, Math.floor(width / 320));
  const stepY = Math.max(1, Math.floor(height / 40));
  for (let y = outer.y0 + .5; y < outer.y1; y += stepY) {
    const row = [];
    for (let x = outer.x0 + .5; x < outer.x1; x += stepX) {
      const [px, py] = transformPoint(pixelsToCanvas, [x, y]);
      const offset = ((Math.floor(py) - y0) * pixels.width + Math.floor(px) - x0) * 4;
      if (!pixels.data[offset + 3]) continue;
      const color = [pixels.data[offset], pixels.data[offset + 1], pixels.data[offset + 2]];
      if (x < inner.x0 || x >= inner.x1 || y < inner.y0 || y >= inner.y1) {
        border.push(color);
        if (x >= 0 && x < width) (y < inner.y0 ? top : bottom).push([Math.round(x / stepX), color]);
        if (y >= 0 && y < height) (x < inner.x0 ? left : right).push([Math.round(y / stepY), color]);
      } else if (x >= 0 && x < width && y >= 0 && y < height) row.push(color);
    }
    if (row.length) rows.push(row);
  }

  if (border.length < 8) throw new Error(obstructed);
  const background = rgbMedian(border);
  if (border.filter(color => distance(color, background) > 25).length > border.length * .05 ||
      crossesBackground(top, bottom, background) || crossesBackground(left, right, background)) throw new Error(obstructed);
  const strokes = rows.map(row => row.filter(color => distance(color, background) >= 34));
  if (width >= height * 1.5 && strokes.some((row, index) => row.length >= rows[index].length * .9)) throw new Error(obstructed);

  const foreground = strokes.flat().sort((a, b) => distance(b, background) - distance(a, background));
  if (!foreground.length) throw new Error("Tulisan asli terlalu samar untuk diganti dengan rapi.");
  const ink = rgbMedian(foreground.slice(0, Math.ceil(foreground.length / 4)));
  const channel = ink.map((value, index) => Math.abs(value - background[index])).indexOf(distance(ink, background));
  const unusual = foreground.filter(color => {
    const shade = (color[channel] - background[channel]) / (ink[channel] - background[channel]);
    return color.some((value, index) => Math.abs(value - background[index] - shade * (ink[index] - background[index])) > 30);
  });
  if (unusual.length > Math.max(3, foreground.length * .04)) throw new Error(obstructed);
  return { background, ink };
}

function textLayout(context, map, word, text) {
  context.save();
  context.font = font;
  context.textAlign = "left";
  context.textBaseline = "alphabetic";
  const original = context.measureText(word.text);
  const replacement = context.measureText(text);
  context.restore();

  const inkWidth = metrics => metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight;
  const inkHeight = metrics => metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent;
  const width = inkWidth(replacement);
  const height = inkHeight(replacement);
  if (!(width > 0 && height > 0 && inkWidth(original) > 0 && inkHeight(original) > 0)) {
    throw new Error("Ukuran tulisan pengganti tidak dapat ditentukan.");
  }
  if (width > inkWidth(original) * 1.03) throw new Error("Teks pengganti terlalu panjang untuk area kata ini.");

  const sx = 1 / Math.max(width, inkWidth(original));
  const sy = 1 / Math.max(height, inkHeight(original));
  const toWord = invert(map);
  const measuredY = word.baseline.slice(0, 2).reduce((sum, point) => sum + transformPoint(toWord, point)[1], 0) / 2;
  const ascent = replacement.actualBoundingBoxAscent * sy;
  const y = Math.max(ascent, Math.min(1 - replacement.actualBoundingBoxDescent * sy, measuredY));
  return {
    matrix: [sx, 0, 0, sy, replacement.actualBoundingBoxLeft * sx, y],
    baseline: [[0, y], [width * sx, y], [0, y - Math.max(ascent, height * sy * .6)]].map(point => transformPoint(map, point)),
  };
}

export function planVisualEdit(canvas, word, value, words, annotations = []) {
  if (!positioned(word)) throw new Error("Pilih kata yang dikenali OCR pada halaman scan.");
  const text = value.normalize("NFC").trim();
  if (!/[\p{L}\p{N}]/u.test(text) || /[\s\p{C}]/u.test(text)) throw new Error("Masukkan satu kata, angka, atau tanggal.");
  if (/[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(text)) {
    throw new Error("Gunakan karakter yang didukung lapisan teks PDF beraksara Latin.");
  }

  const context = canvas.getContext("2d");
  const map = wordMap(word.quad);
  const frame = compose([canvas.width, 0, 0, canvas.height, 0, 0], map);
  const width = Math.hypot(frame[0], frame[1]);
  const height = Math.hypot(frame[2], frame[3]);
  if (width < 2 || height < 2) throw new Error("Area tulisan terlalu kecil untuk diganti dengan rapi.");

  const pad = Math.max(1, height * .07);
  const patch = { x0: -pad / width, y0: -pad / height, x1: 1 + pad / width, y1: 1 + pad / height };
  const layout = textLayout(context, map, word, text);
  const toWord = invert(map);
  const obstacles = words.filter(candidate => candidate !== word && candidate.quad).map(candidate => candidate.quad).concat(annotations);
  if (obstacles.some(quad => {
    const area = bounds(quad.map(point => transformPoint(toWord, point)));
    return area.x0 < patch.x1 && area.x1 > patch.x0 && area.y0 < patch.y1 && area.y1 > patch.y0;
  })) throw new Error(obstructed);

  return { text, patch, ...layout, ...sampleColors(context, frame, patch, width, height) };
}

export function drawVisualEdits(canvas, words) {
  const context = canvas.getContext("2d");
  const toPixels = [canvas.width, 0, 0, canvas.height, 0, 0];
  for (const word of words) {
    const edit = word.visualEdit;
    if (!edit) continue;
    const frame = compose(toPixels, wordMap(word.quad));
    const { x0, y0, x1, y1 } = edit.patch;
    context.save();
    context.setTransform(...frame);
    context.fillStyle = paint(edit.background);
    context.fillRect(x0, y0, x1 - x0, y1 - y0);
    context.transform(...edit.matrix);
    context.font = font;
    context.textAlign = "left";
    context.textBaseline = "alphabetic";
    context.fillStyle = paint(edit.ink);
    context.fillText(edit.text, 0, 0);
    context.restore();
  }
}
