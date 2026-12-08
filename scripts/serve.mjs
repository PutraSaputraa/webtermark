import "./build.mjs";
import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { ocrAssetFolder, ocrWorkerPolicy } from "../src/ocr/assets.js";

const root = fileURLToPath(new URL("../dist", import.meta.url));
const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".pdf": "application/pdf",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".ttf": "font/ttf",
};

const server = createServer(async (request, response) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }

  try {
    const url = new URL(request.url, "http://localhost");
    const pathname = decodeURIComponent(url.pathname);
    let file = resolve(root, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!file.startsWith(`${root}${sep}`)) throw new Error("File di luar folder dist.");
    let info = await stat(file);
    if (info.isDirectory()) {
      file = resolve(file, "index.html");
      info = await stat(file);
    }
    if (!info.isFile()) throw new Error("File tidak ditemukan.");

    const ocrAsset = pathname.startsWith(`/vendor/${ocrAssetFolder}/`);
    const protectedWorker = ["/ocr/recognition-worker.js", "/pdf-worker.js", `/vendor/${ocrAssetFolder}/worker.min.js`].includes(pathname);
    response.writeHead(200, {
      "Content-Type": contentTypes[extname(file)] ?? "application/octet-stream",
      "Content-Length": info.size,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": ocrAsset ? "public, max-age=31536000, immutable" : "no-cache",
      ...(protectedWorker ? { "Content-Security-Policy": ocrWorkerPolicy } : {}),
    });
    if (request.method === "HEAD") response.end();
    else createReadStream(file).on("error", () => response.destroy()).pipe(response);
  } catch {
    response.writeHead(404).end("File tidak ditemukan.");
  }
});

server.on("error", error => {
  if (error.code === "EADDRINUSE") server.listen(0, "127.0.0.1");
  else throw error;
});

server.listen(4173, "127.0.0.1", () => {
  console.log(`Buka Webtermark di http://127.0.0.1:${server.address().port}`);
});
