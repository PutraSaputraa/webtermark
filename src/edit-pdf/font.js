import { ocrAsset } from "../ocr/assets.js";

export const editorFontUrl = ocrAsset("NotoSans-Regular.ttf");
export const lineSpacing = 1.22;
export const baselineOffset = .92;

export async function editorFontBytes(bytes) {
  if (bytes) return new Uint8Array(bytes);
  const response = await fetch(editorFontUrl);
  if (!response.ok) throw new Error("Font untuk mengedit PDF gagal dimuat. Coba lagi.");
  return new Uint8Array(await response.arrayBuffer());
}

export function editorText(value) {
  return value.normalize("NFC").replace(/\r\n?/g, "\n");
}
