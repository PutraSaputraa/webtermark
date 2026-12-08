import { rotateImage } from "./geometry.js";

function surface(width, height) {
  if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function rotatedPicture(image, width, height, rotation) {
  const geometry = rotateImage(width, height, rotation);
  const canvas = surface(geometry.width, geometry.height);
  const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  if (!context) throw new Error("Browser kehabisan sumber daya untuk memproses gambar.");
  context.fillStyle = "white";
  context.fillRect(0, 0, geometry.width, geometry.height);
  context.setTransform(...geometry.matrix);
  context.drawImage(image, 0, 0, width, height);
  context.resetTransform();
  return { canvas, context, ...geometry };
}

function gray(r, g, b) {
  return (77 * r + 150 * g + 29 * b) >> 8;
}

export function deskewAngle(samples, width, height) {
  const points = [];
  for (let y = 2; y < height - 2; y += 2) {
    for (let x = 2; x < width - 2; x += 2) {
      if (samples[y * width + x] < 145 && samples[(y - 1) * width + x] > 175) points.push([x, y]);
    }
  }
  if (points.length < 64) return 0;

  const center = width / 2;
  const score = (angle) => {
    const slope = Math.tan(angle * Math.PI / 180);
    const rows = new Uint16Array(height + 64);
    for (const [x, y] of points) {
      const row = Math.round(y + (x - center) * slope) + 32;
      if (row >= 0 && row < rows.length) rows[row] += 1;
    }
    return rows.reduce((sum, count) => sum + count * count, 0);
  };

  const initial = score(0);
  let bestScore = initial;
  let bestAngle = 0;
  for (let angle = -4.5; angle <= 4.5; angle += .5) {
    const value = score(angle);
    if (value > bestScore) {
      bestScore = value;
      bestAngle = angle;
    }
  }
  return bestScore >= initial * 1.12 && Math.abs(bestAngle) < 4.5 ? bestAngle : 0;
}

function estimateDeskew(image, rotation, invert) {
  const scale = Math.min(1, 300 / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const sample = rotatedPicture(image, width, height, rotation);
  const pixels = sample.context.getImageData(0, 0, sample.width, sample.height).data;
  const values = new Uint8Array(sample.width * sample.height);
  for (let index = 0; index < values.length; index += 1) {
    const offset = index * 4;
    const value = gray(pixels[offset], pixels[offset + 1], pixels[offset + 2]);
    values[index] = invert ? 255 - value : value;
  }
  sample.canvas.width = sample.canvas.height = 0;
  return deskewAngle(values, sample.width, sample.height);
}

function enhanceContrast(values, automatic) {
  const histogram = new Uint32Array(256);
  for (let index = 0; index < values.length; index += 4) histogram[values[index]] += 1;
  const percentile = fraction => {
    const threshold = Math.round(values.length / 4 * fraction);
    let seen = 0;
    for (let shade = 0; shade <= 255; shade += 1) {
      seen += histogram[shade];
      if (seen >= threshold) return shade;
    }
    return 255;
  };
  const dark = percentile(.02);
  const light = percentile(.98);
  if (light - dark <= 18 || (automatic && light - dark >= 185)) return;
  const gain = (automatic ? 220 : 255) / (light - dark);
  for (let index = 0; index < values.length; index += 1) {
    values[index] = Math.min(255, Math.max(0, (values[index] - dark) * gain + (automatic ? 18 : 0)));
  }
}

function filterNeighbors(values, width, height, noise, sharpen) {
  const filtered = values.slice();
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const index = y * width + x;
      const center = values[index];
      const average = (values[index - 1] + values[index + 1] + values[index - width] + values[index + width]) / 4;
      const base = noise && Math.abs(center - average) < 28 ? (center + average) / 2 : center;
      filtered[index] = Math.min(255, Math.max(0, sharpen ? base + (base - average) * .55 : base));
    }
  }
  return filtered;
}

function thresholdLocally(values, width, height) {
  // The app caps recognition at 12 million pixels, keeping this sum within uint32.
  const stride = width + 1;
  const integral = new Uint32Array(stride * (height + 1));
  for (let y = 1; y <= height; y += 1) {
    let sum = 0;
    for (let x = 1; x <= width; x += 1) {
      sum += values[(y - 1) * width + x - 1];
      integral[y * stride + x] = sum + integral[(y - 1) * stride + x];
    }
  }
  const radius = Math.max(8, Math.min(28, Math.floor(Math.min(width, height) / 45)));
  for (let y = 0; y < height; y += 1) {
    const top = Math.max(0, y - radius);
    const bottom = Math.min(height, y + radius + 1);
    for (let x = 0; x < width; x += 1) {
      const left = Math.max(0, x - radius);
      const right = Math.min(width, x + radius + 1);
      const sum = integral[bottom * stride + right] - integral[top * stride + right] - integral[bottom * stride + left] + integral[top * stride + left];
      const average = sum / ((right - left) * (bottom - top));
      values[y * width + x] = values[y * width + x] < average - 13 ? 0 : 255;
    }
  }
}

export async function preparePixels(image, options) {
  const configuredAngle = Number(options.rotation || 0);
  const rotation = options.appliedRotation ?? (configuredAngle + (options.deskew ? estimateDeskew(image, configuredAngle, options.invert) : 0));
  const processed = rotatedPicture(image, image.width, image.height, rotation);
  const { canvas, context, width, height, matrix } = processed;
  try {
    if (options.optimize || options.grayscale || options.contrast || options.threshold || options.noise || options.sharpen || options.invert) {
      const pixels = context.getImageData(0, 0, width, height);
      let luminance = new Uint8Array(width * height);
      for (let index = 0; index < luminance.length; index += 1) {
        const offset = index * 4;
        const value = gray(pixels.data[offset], pixels.data[offset + 1], pixels.data[offset + 2]);
        luminance[index] = options.invert ? 255 - value : value;
      }
      if (options.contrast || options.optimize) enhanceContrast(luminance, !options.contrast);
      if (options.noise || options.sharpen) luminance = filterNeighbors(luminance, width, height, options.noise, options.sharpen);
      if (options.threshold) thresholdLocally(luminance, width, height);
      for (let index = 0; index < luminance.length; index += 1) {
        const offset = index * 4;
        pixels.data[offset] = pixels.data[offset + 1] = pixels.data[offset + 2] = luminance[index];
      }
      context.putImageData(pixels, 0, 0);
    }
    const blob = canvas.convertToBlob ? await canvas.convertToBlob() : await new Promise(resolve => canvas.toBlob(resolve));
    if (!blob) throw new Error("Gambar olahan tidak dapat dibuat.");
    return { blob, width, height, matrix, rotation };
  } finally {
    canvas.width = canvas.height = 0;
  }
}

if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) {
  self.addEventListener("message", async ({ data }) => {
    try {
      self.postMessage({ result: await preparePixels(data.bitmap, data.options) });
    } catch {
      self.postMessage({ error: "Gambar olahan tidak dapat dibuat. Coba preset yang lebih ringan." });
    } finally {
      data.bitmap.close();
    }
  });
}
