import { languages, quality } from "./model.js";
import { preparePixels } from "./preprocess.js";

export const canceled = () => new DOMException("Pemrosesan dibatalkan", "AbortError");

function openWorker(url, signal, onProgress, workerError) {
  let worker;
  try { worker = new Worker(url, { type: "module" }); }
  catch { throw new Error(workerError); }
  let pending;
  let closed = false;

  function close(error = canceled()) {
    if (closed) return;
    closed = true;
    worker.terminate();
    signal?.removeEventListener("abort", abort);
    pending?.reject(error);
    pending = undefined;
  }
  const abort = () => close();
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });

  worker.addEventListener("message", ({ data }) => {
    if (data.progress) onProgress?.(data.progress);
    else if (pending) {
      const request = pending;
      pending = undefined;
      if (data.error) request.reject(new Error(data.error));
      else request.resolve(data.result);
    }
  });
  worker.addEventListener("error", () => close(new Error(workerError)));
  worker.addEventListener("messageerror", () => close(new Error(workerError)));

  return {
    request(data, transfers = []) {
      if (closed) return Promise.reject(canceled());
      return new Promise((resolve, reject) => {
        pending = { resolve, reject };
        try { worker.postMessage(data, transfers); }
        catch (error) { pending = undefined; reject(error); }
      });
    },
    close,
  };
}

export function createRecognizer(settings, signal, onProgress) {
  let worker;
  let initializing;
  let initializationFailure;
  const language = languages[settings.language];
  const canOverlapModelLoad = navigator.deviceMemory >= 8 && navigator.hardwareConcurrency >= 4;

  function ready() {
    initializing ??= (async () => {
      signal.throwIfAborted();
      onProgress({ stage: "model", language: language.title, value: null });
      worker = openWorker(new URL("./recognition-worker.js", import.meta.url), signal,
        progress => onProgress({ ...progress, language: language.title }), "Worker OCR tidak dapat dijalankan di browser ini.");
      return worker.request({ type: "initialize", codes: language.codes, dpi: quality[settings.preset].dpi });
    })().catch(error => {
      initializationFailure = error;
      throw error;
    });
    return initializing;
  }

  return {
    prime() {
      if (initializationFailure) throw initializationFailure;
      if (!initializing && canOverlapModelLoad) void ready().catch(() => {});
    },
    async recognize(blob) {
      await ready();
      signal.throwIfAborted();
      return worker.request({ type: "recognize", blob });
    },
    close() { worker?.close(); },
  };
}

export function createPreparer(signal) {
  let worker;
  return {
    async prepare(canvas, options) {
      signal.throwIfAborted();
      if (typeof OffscreenCanvas !== "function" || typeof createImageBitmap !== "function") return preparePixels(canvas, options);
      if (!worker) worker = openWorker(new URL("./preprocess.js", import.meta.url), signal, null, "Worker pengolahan gambar tidak dapat dijalankan.");
      const bitmap = await createImageBitmap(canvas);
      if (signal.aborted) {
        bitmap.close();
        throw canceled();
      }
      return worker.request({ bitmap, options }, [bitmap]);
    },
    close() { worker?.close(); },
  };
}
