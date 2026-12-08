// Bump the asset key whenever the worker, models, core builds, or font change.
export const ocrAssetFolder = "ocr-7.0.0-1";

export function ocrAsset(path) {
  return new URL(`../vendor/${ocrAssetFolder}/${path}`, import.meta.url).href;
}

export const ocrWorkerPolicy = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; object-src 'none'";
