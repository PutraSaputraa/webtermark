import { getDocument, GlobalWorkerOptions } from "./vendor/pdf.min.mjs";
import { normalizeRotation } from "./pdf-plan.js";

const assetUrl = path => new URL(`./vendor/${path}`, import.meta.url).href;
GlobalWorkerOptions.workerSrc = assetUrl("pdf.worker.min.mjs");

const aborted = () => new DOMException("Pratinjau dibatalkan", "AbortError");

export function createPdfSession(file) {
  let loadingTask;
  let opening;
  let closed = false;

  async function load() {
    const source = file
      ? { data: new Uint8Array(await file.arrayBuffer()) }
      : { url: new URL("./sample.pdf", import.meta.url).href };
    if (closed) throw aborted();
    const task = getDocument({
      ...source,
      cMapUrl: assetUrl("cmaps/"),
      standardFontDataUrl: assetUrl("standard_fonts/"),
      wasmUrl: assetUrl("wasm/"),
      iccUrl: assetUrl("iccs/"),
      isEvalSupported: false,
      enableXfa: false,
    });
    loadingTask = task;
    let locked = false;
    task.onPassword = () => {
      locked = true;
      void task.destroy().catch(() => {});
    };
    try {
      return await task.promise;
    } catch (error) {
      if (locked) throw new Error("PDF ini terkunci dengan sandi.");
      throw error;
    }
  }

  const ready = () => opening ??= load();

  return {
    ready,
    async render(number, rotation, pixels, signal, { annotationMode } = {}) {
      const pdf = await ready();
      if (closed || signal?.aborted) throw aborted();
      const page = await pdf.getPage(number);
      if (closed || signal?.aborted) throw aborted();

      const angle = normalizeRotation(page.rotate + rotation);
      const dimensions = page.getViewport({ scale: 1, rotation: angle });
      const longestSide = Math.max(dimensions.width, dimensions.height);
      if (!Number.isFinite(longestSide) || longestSide <= 0) throw new Error("Ukuran halaman tidak valid.");
      const viewport = page.getViewport({ scale: pixels / longestSide, rotation: angle });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      const task = page.render({ canvas, viewport, annotationMode });
      const cancel = () => task.cancel();
      try {
        signal?.addEventListener("abort", cancel, { once: true });
        await task.promise;
        return { canvas, dimensions, viewport };
      } catch (error) {
        canvas.width = canvas.height = 0;
        throw error;
      } finally {
        signal?.removeEventListener("abort", cancel);
        page.cleanup();
      }
    },
    close() {
      closed = true;
      if (loadingTask) void loadingTask.destroy().catch(() => {});
    },
  };
}

const cache = new WeakMap();
const sessions = new Map();
const requests = new WeakMap();
const queue = [];
let running = 0;

function releaseSession(file, entry) {
  entry.session.close();
  clearTimeout(entry.timer);
  if (sessions.get(file) === entry) sessions.delete(file);
}

export function forgetThumbnails(file) {
  cache.delete(file);
  const entry = sessions.get(file);
  if (entry) releaseSession(file, entry);
}

async function thumbnail({ file, number, rotation }, signal) {
  if (signal.aborted) throw aborted();
  const key = `${number}-${rotation}`;
  let cached = cache.get(file);
  if (!cached) {
    cached = new Map();
    cache.set(file, cached);
  }
  if (cached.has(key)) {
    const image = cached.get(key);
    cached.delete(key);
    cached.set(key, image);
    return image;
  }

  let entry = sessions.get(file);
  if (!entry) {
    if (sessions.size >= 3) {
      const idle = [...sessions].find(([, candidate]) => !candidate.users);
      if (idle) releaseSession(...idle);
    }
    entry = { session: createPdfSession(file), users: 0 };
  }
  sessions.set(file, entry);
  clearTimeout(entry.timer);
  entry.users += 1;
  try {
    const { canvas } = await entry.session.render(number, rotation, 250, signal);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", 0.85));
    canvas.width = canvas.height = 0;
    if (!blob) throw new Error("Gambar halaman tidak bisa disiapkan.");
    if (!signal.aborted) {
      if (cached.size >= 96) cached.delete(cached.keys().next().value);
      cached.set(key, blob);
    }
    return blob;
  } finally {
    entry.users -= 1;
    if (!entry.users && sessions.get(file) === entry) {
      entry.timer = setTimeout(() => releaseSession(file, entry), 650);
    }
  }
}

function pump() {
  while (running < 2 && queue.length) {
    const task = queue.shift();
    if (task.signal.aborted) continue;
    running += 1;
    void task.run().finally(() => {
      running -= 1;
      pump();
    });
  }
}

const observer = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    observer.unobserve(entry.target);
    const task = requests.get(entry.target);
    if (task) queue.push(task);
  }
  pump();
}, { rootMargin: "220px" });

export function mountThumbnail(host, page) {
  const controller = new AbortController();
  const { signal } = controller;
  let pendingUrl;
  host.classList.add("is-loading");
  host.replaceChildren();
  const revoke = () => {
    if (pendingUrl) URL.revokeObjectURL(pendingUrl);
    pendingUrl = undefined;
  };

  requests.set(host, {
    signal,
    async run() {
      try {
        const blob = await thumbnail(page, signal);
        if (signal.aborted) return;
        const image = document.createElement("img");
        image.alt = "";
        image.decoding = "async";
        pendingUrl = URL.createObjectURL(blob);
        image.addEventListener("load", revoke, { once: true });
        image.addEventListener("error", revoke, { once: true });
        image.src = pendingUrl;
        host.replaceChildren(image);
      } catch {
        if (!signal.aborted) host.textContent = "Pratinjau gagal dimuat";
      } finally {
        if (!signal.aborted) host.classList.remove("is-loading");
      }
    },
  });
  observer.observe(host);

  return () => {
    controller.abort();
    observer.unobserve(host);
    requests.delete(host);
    revoke();
    host.replaceChildren();
  };
}
