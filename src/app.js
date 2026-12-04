import { createPreview } from "./pdf-preview.js";
import { clampPosition, includesPage, parsePageRange, placeWatermark } from "./watermark.js";

const byId = id => document.getElementById(id);
const pdfInput = byId("pdf-input");
const fileList = byId("file-list");
const previewFile = byId("preview-file");
const previewMark = byId("preview-mark");
const canvas = byId("watermark-canvas");
const settingsFields = byId("settings-fields");
const textInput = byId("mark-text");
const colorInput = byId("mark-color");
const fontInput = byId("mark-font");
const logoInput = byId("logo-input");
const logoColorMode = byId("logo-color-mode");
const logoTint = byId("logo-tint");
const scopeInput = byId("page-scope");
const rangeInput = byId("page-range");
const sizeInput = byId("mark-size");
const opacityInput = byId("mark-opacity");
const angleInput = byId("mark-angle");
const positionButtons = [...byId("position-grid").querySelectorAll("button")];
const previewControls = [...previewMark.querySelectorAll("button")];
const processButton = byId("process-files");
const progress = byId("batch-progress");
const resultsPanel = byId("results");
const zipLink = byId("download-zip");

const chooseButton = byId("choose-files");
const addButton = byId("add-files");
const prevButton = byId("page-prev");
const nextButton = byId("page-next");
const paper = byId("preview-paper");
const files = [];
const resultUrls = [];
const numberFormat = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 });
const fontChoices = {
  "sans-bold": "800 180px Arial, sans-serif",
  sans: "400 180px Arial, sans-serif",
  serif: "400 180px Georgia, serif",
  times: '400 180px "Times New Roman", serif',
  mono: '400 180px "Courier New", monospace',
};

let nextFileId = 0;
let previewId = "sample";
let previewPage = { number: 0, total: 0, dimensions: null };
let markKind = "text";
let markReady = false;
let logo = null;
let logoRequest = 0;
let position = { x: 0.5, y: 0.5 };
let drag;
let processing = false;
let zipInProgress = false;
let batchResults = [];

const preview = createPreview({
  stage: byId("preview-stage"),
  paper,
  pageImage: byId("page-image"),
  status: byId("preview-status"),
  onChange(page) {
    previewPage = page;
    prevButton.disabled = page.number <= 1;
    nextButton.disabled = page.number >= page.total;
    byId("page-count").textContent = `${page.number} / ${page.total}`;
    updateOverlay();
  },
});

function showMessage(id, message = "") {
  const element = byId(id);
  element.textContent = message;
  element.hidden = !message;
}

function icon(name) {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  svg.classList.add("icon");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(namespace, "use");
  use.setAttribute("href", `./icons.svg#${name}`);
  svg.append(use);
  return svg;
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${numberFormat.format(bytes / 1024)} KB`;
  return `${numberFormat.format(bytes / 1024 ** 2)} MB`;
}

function fileLabels(name, details, image) {
  const badge = document.createElement("span");
  badge.className = "file-icon";
  badge.append(icon(image));

  const labels = document.createElement("span");
  labels.className = "file-labels";
  const title = document.createElement("span");
  title.className = "filename";
  title.textContent = name;
  title.title = name;
  const meta = document.createElement("span");
  meta.className = "file-meta";
  meta.textContent = details;
  labels.append(title, meta);
  return [badge, labels];
}

function selectPreview(id) {
  previewId = id;
  previewFile.value = id;
  for (const button of fileList.querySelectorAll(".file-select")) {
    button.setAttribute("aria-current", String(button.dataset.id === id));
  }
  const entry = files.find(item => item.id === id);
  void preview.open(entry?.file);
}

function renderFiles() {
  byId("file-count").textContent = `${files.length} file`;
  byId("dropzone-empty").hidden = files.length > 0;
  byId("dropzone-filled").hidden = files.length === 0;
  fileList.replaceChildren();
  previewFile.replaceChildren(new Option("Dokumen contoh", "sample"));

  for (const { id, file } of files) {
    const row = document.createElement("li");
    row.className = "file-row";

    const open = document.createElement("button");
    open.type = "button";
    open.className = "file-select";
    open.dataset.id = id;
    open.setAttribute("aria-current", String(id === previewId));
    open.append(...fileLabels(file.name, formatSize(file.size), "file"));
    open.addEventListener("click", () => selectPreview(id));

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "icon-button remove-file";
    remove.setAttribute("aria-label", `Hapus ${file.name} dari daftar`);
    remove.title = "Hapus dari daftar";
    remove.disabled = processing;
    remove.append(icon("close"));
    remove.addEventListener("click", () => removeFile(id));

    row.append(open, remove);
    fileList.append(row);
    previewFile.add(new Option(file.name, id));
  }

  previewFile.value = previewId;
  updateProcessingControls();
}

function addFiles(selection) {
  if (processing) return;
  const previousCount = files.length;
  let skipped = 0;

  for (const file of selection) {
    if ((!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") || file.size === 0) {
      skipped += 1;
      continue;
    }
    nextFileId += 1;
    files.push({ id: String(nextFileId), file });
  }

  showMessage("file-message", skipped ? `${skipped} file dilewati. Pilih file PDF yang berisi data.` : "");
  showMessage("process-error");
  renderFiles();
  if (!previousCount && files.length) {
    selectPreview(files[0].id);
    if (document.activeElement === document.body) fileList.querySelector(".file-select")?.focus({ preventScroll: true });
  }
}

function removeFile(id) {
  if (processing) return;
  const index = files.findIndex(file => file.id === id);
  if (index < 0) return;
  files.splice(index, 1);
  showMessage("file-message");
  showMessage("process-error");
  renderFiles();
  if (id === previewId) selectPreview((files[index] ?? files[index - 1])?.id ?? "sample");
  const focus = fileList.querySelectorAll(".file-select")[Math.min(index, files.length - 1)] ?? chooseButton;
  focus.focus({ preventScroll: true });
}

function readSettings(ranges) {
  return {
    ...position,
    size: sizeInput.valueAsNumber,
    angle: angleInput.valueAsNumber,
    opacity: opacityInput.valueAsNumber,
    scope: scopeInput.value,
    ranges,
  };
}

function updateOverlay() {
  const { dimensions, number, total } = previewPage;
  let ranges = [];
  if (scopeInput.value === "range") {
    try {
      ranges = parsePageRange(rangeInput.value);
    } catch {
      // An unfinished range can be edited before running the batch.
    }
  }

  const settings = readSettings(ranges);
  const pageSelected = dimensions && includesPage(number, total, settings);
  previewMark.hidden = !pageSelected || !markReady;
  const tip = byId("preview-tip");
  if (dimensions && !pageSelected) {
    tip.replaceChildren(icon("file"), "Watermark dilewati pada halaman ini.");
  } else if (markReady) {
    tip.replaceChildren(icon("move"), "Geser watermark atau gunakan pegangan.");
  } else {
    tip.replaceChildren(icon("file"), markKind === "text" ? "Isi teks watermark untuk melihatnya." : "Pilih gambar untuk melihat watermark.");
  }

  if (previewMark.hidden) return;
  const mark = placeWatermark(dimensions, canvas.width / canvas.height, settings);
  previewMark.style.left = `${mark.x / dimensions.width * 100}%`;
  previewMark.style.top = `${mark.y / dimensions.height * 100}%`;
  previewMark.style.width = `${mark.width / dimensions.width * 100}%`;
  canvas.style.opacity = settings.opacity / 100;
  previewMark.style.transform = `translate(-50%, -50%) rotate(${settings.angle}deg)`;
}

function drawText(value) {
  const context = canvas.getContext("2d");
  const font = fontChoices[fontInput.value];
  context.font = font;
  const metrics = context.measureText(value);
  const padding = 3;
  const left = metrics.actualBoundingBoxLeft ?? 0;
  const ascent = metrics.actualBoundingBoxAscent ?? 150;
  const width = Math.max(1, left + (metrics.actualBoundingBoxRight ?? metrics.width) + padding * 2);
  const height = Math.max(1, ascent + (metrics.actualBoundingBoxDescent ?? 36) + padding * 2);
  const scale = Math.min(1, 2400 / Math.max(width, height));
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  context.scale(scale, scale);
  context.font = font;
  context.fillStyle = colorInput.value;
  context.fillText(value, padding + left, padding + ascent);
}

function drawMark() {
  const value = textInput.value.trim();
  markReady = markKind === "text" ? Boolean(value) : Boolean(logo);
  if (markReady && markKind === "text") drawText(value);
  if (markReady && markKind === "image") {
    const scale = Math.min(1, 2400 / Math.max(logo.width, logo.height));
    canvas.width = Math.max(1, Math.round(logo.width * scale));
    canvas.height = Math.max(1, Math.round(logo.height * scale));
    const context = canvas.getContext("2d");
    context.drawImage(logo, 0, 0, canvas.width, canvas.height);
    if (logoColorMode.value === "tint") {
      context.globalCompositeOperation = "source-in";
      context.fillStyle = logoTint.value;
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
  }
  byId("logo-colors").hidden = !logo;
  byId("logo-tint-field").hidden = logoColorMode.value !== "tint";
  showMessage("process-error");
  updateOverlay();
  updateProcessingControls();
}

async function loadLogo() {
  const request = ++logoRequest;
  const file = logoInput.files[0];
  logo?.close();
  logo = null;
  showMessage("logo-message");
  drawMark();
  if (!file) return;

  try {
    if (!/\.(png|jpe?g)$/i.test(file.name) && !["image/png", "image/jpeg"].includes(file.type)) {
      throw new Error("Format gambar berbeda.");
    }
    const bitmap = await createImageBitmap(file);
    if (request !== logoRequest) {
      bitmap.close();
      return;
    }
    logo = bitmap;
    drawMark();
  } catch {
    if (request === logoRequest) showMessage("logo-message", "Gambar tidak bisa dibaca. Pilih PNG atau JPG yang valid.");
  }
}

function chooseKind(kind) {
  markKind = kind;
  const textMode = kind === "text";
  byId("use-text").setAttribute("aria-pressed", String(textMode));
  byId("use-image").setAttribute("aria-pressed", String(!textMode));
  byId("text-fields").hidden = !textMode;
  byId("image-fields").hidden = textMode;
  drawMark();
}

function setPosition(x, y) {
  position = { x: clampPosition(x), y: clampPosition(y) };
  for (const button of positionButtons) {
    const selected = Number(button.dataset.x) === position.x && Number(button.dataset.y) === position.y;
    button.setAttribute("aria-pressed", String(selected));
  }
  updateOverlay();
}

function setSlider(input, value) {
  const previous = input.value;
  input.value = String(Math.round(value));
  if (input.value !== previous) input.dispatchEvent(new Event("input"));
}

function updateProcessingControls() {
  processButton.disabled = processing || zipInProgress || !files.length || !markReady;
  settingsFields.disabled = processing;
  for (const control of previewControls) control.disabled = processing;
  pdfInput.disabled = processing;
  chooseButton.disabled = processing;
  addButton.disabled = processing;
  for (const button of fileList.querySelectorAll(".remove-file")) button.disabled = processing;
  byId("process-label").textContent = processing ? "Sedang memproses" : "Terapkan watermark";
  if (processing) return;

  progress.hidden = true;
  let hint = `Pengaturan ini berlaku untuk ${files.length} PDF.`;
  if (!files.length) hint = "Pilih PDF untuk mulai.";
  else if (!markReady) hint = markKind === "text" ? "Isi teks watermark untuk mulai." : "Pilih gambar untuk mulai.";
  byId("process-hint").textContent = hint;
}

function runWorker(message, onUpdate) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./pdf-worker.js", import.meta.url), { type: "module" });
    const fail = () => {
      worker.terminate();
      reject(new Error("Pemrosesan tidak selesai."));
    };
    worker.addEventListener("error", fail);
    worker.addEventListener("messageerror", fail);
    worker.addEventListener("message", ({ data }) => {
      if (data.type === "error") fail();
      else if (data.type === "done") {
        worker.terminate();
        resolve(data);
      } else onUpdate?.(data);
    });
    worker.postMessage(message);
  });
}

function renderResults() {
  const successes = batchResults.filter(result => result.blob).length;
  resultsPanel.hidden = batchResults.length === 0;
  zipLink.hidden = successes === 0;
  byId("results-summary").textContent = `${successes} berhasil · ${batchResults.length - successes} gagal`;
  const list = byId("result-list");

  for (const result of batchResults) {
    const row = document.createElement("li");
    row.className = "file-row";
    const details = document.createElement("div");
    details.className = "file-details";
    details.append(...fileLabels(result.name, result.error ?? formatSize(result.blob.size), result.blob ? "file" : "alert"));
    row.append(details);

    if (result.blob) {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(result.blob);
      resultUrls.push(link.href);
      link.download = result.name;
      link.className = "icon-button";
      link.setAttribute("aria-label", `Unduh ${result.name}`);
      link.title = "Unduh PDF";
      link.append(icon("download"));
      row.append(link);
    } else {
      row.classList.add("is-error");
    }
    list.append(row);
  }

  if (batchResults.length) {
    byId("results-title").focus({ preventScroll: true });
    resultsPanel.scrollIntoView({ block: "nearest" });
  }
}

async function processFiles() {
  if (processing || zipInProgress || !files.length || !markReady) return;
  let ranges = [];
  if (scopeInput.value === "range") {
    try {
      ranges = parsePageRange(rangeInput.value);
    } catch (error) {
      showMessage("process-error", error.message);
      rangeInput.focus();
      return;
    }
  }

  const settings = readSettings(ranges);
  const batch = files.map(entry => entry.file);
  processing = true;
  batchResults = [];
  resultsPanel.hidden = true;
  zipLink.removeAttribute("href");
  zipLink.setAttribute("aria-disabled", "true");
  showMessage("process-error");
  showMessage("zip-message");
  byId("result-list").replaceChildren();
  for (const url of resultUrls.splice(0)) URL.revokeObjectURL(url);
  updateProcessingControls();
  progress.hidden = false;
  progress.max = batch.length;
  progress.value = 0;
  byId("process-hint").textContent = `Menyiapkan ${batch.length} PDF…`;

  try {
    const watermark = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    if (!watermark) throw new Error("Watermark tidak dapat disiapkan.");
    await runWorker({ type: "batch", files: batch, watermark, settings }, data => {
      if (data.type === "progress") byId("process-hint").textContent = `Memproses ${data.index + 1} dari ${data.total} PDF…`;
      if (data.type === "file") {
        batchResults.push(data.result);
        progress.value = batchResults.length;
      }
    });
  } catch {
    showMessage("process-error", "Pemrosesan terhenti. Coba jalankan lagi dengan lebih sedikit PDF.");
  } finally {
    processing = false;
    updateProcessingControls();
    renderResults();
    void prepareZip();
  }
}

async function prepareZip() {
  const successful = batchResults.filter(result => result.blob);
  if (!successful.length) return;

  zipInProgress = true;
  updateProcessingControls();
  const label = byId("zip-label");
  label.textContent = "Menyiapkan ZIP…";

  try {
    const { archive } = await runWorker({ type: "zip", files: successful });
    const url = URL.createObjectURL(archive);
    resultUrls.push(url);
    zipLink.href = url;
    zipLink.removeAttribute("aria-disabled");
  } catch {
    zipLink.hidden = true;
    showMessage("zip-message", "ZIP gagal dibuat. Hasil PDF tersedia untuk diunduh satu per satu.");
  } finally {
    label.textContent = "Unduh ZIP";
    zipInProgress = false;
    updateProcessingControls();
  }
}

chooseButton.addEventListener("click", () => pdfInput.click());
addButton.addEventListener("click", () => pdfInput.click());
pdfInput.addEventListener("change", () => {
  addFiles(pdfInput.files);
  pdfInput.value = "";
});

const dropzone = byId("dropzone");
const draggingFiles = event => event.dataTransfer?.types.includes("Files");
let dragDepth = 0;
dropzone.addEventListener("dragenter", event => {
  if (!draggingFiles(event) || processing) return;
  event.preventDefault();
  dragDepth += 1;
  dropzone.classList.add("is-dragging");
});
dropzone.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) dropzone.classList.remove("is-dragging");
});
dropzone.addEventListener("dragover", event => {
  if (!draggingFiles(event)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = processing ? "none" : "copy";
});
dropzone.addEventListener("drop", event => {
  if (!draggingFiles(event)) return;
  event.preventDefault();
  dragDepth = 0;
  dropzone.classList.remove("is-dragging");
  addFiles(event.dataTransfer.files);
});
window.addEventListener("dragover", event => {
  if (draggingFiles(event)) event.preventDefault();
});
window.addEventListener("drop", event => {
  if (draggingFiles(event)) event.preventDefault();
});

previewFile.addEventListener("change", () => selectPreview(previewFile.value));
prevButton.addEventListener("click", () => void preview.showPage(previewPage.number - 1));
nextButton.addEventListener("click", () => void preview.showPage(previewPage.number + 1));
byId("use-text").addEventListener("click", () => chooseKind("text"));
byId("use-image").addEventListener("click", () => chooseKind("image"));
textInput.addEventListener("input", drawMark);
colorInput.addEventListener("input", drawMark);
fontInput.addEventListener("change", drawMark);
logoInput.addEventListener("change", () => void loadLogo());
logoColorMode.addEventListener("change", drawMark);
logoTint.addEventListener("input", drawMark);

for (const [input, output, unit] of [[sizeInput, "size-value", "%"], [opacityInput, "opacity-value", "%"], [angleInput, "angle-value", "°"]]) {
  const update = () => {
    const percent = (input.valueAsNumber - Number(input.min)) / (Number(input.max) - Number(input.min)) * 100;
    input.style.setProperty("--fill", `${percent}%`);
    byId(output).value = `${input.value}${unit}`;
    updateOverlay();
  };
  update();
  input.addEventListener("input", update);
}

scopeInput.addEventListener("change", () => {
  byId("custom-range").hidden = scopeInput.value !== "range";
  showMessage("process-error");
  updateOverlay();
});
rangeInput.addEventListener("input", () => {
  showMessage("process-error");
  updateOverlay();
});

for (const button of positionButtons) {
  button.addEventListener("click", () => setPosition(Number(button.dataset.x), Number(button.dataset.y)));
}

previewMark.addEventListener("pointerdown", event => {
  const control = event.target.closest("button[data-edit]");
  const dimensions = previewPage.dimensions;
  if (processing || !control || !dimensions || !event.isPrimary || event.button !== 0) return;

  const mark = placeWatermark(dimensions, canvas.width / canvas.height, readSettings([]));
  const pageRect = paper.getBoundingClientRect();
  const markRect = previewMark.getBoundingClientRect();
  const centerX = markRect.left + markRect.width / 2;
  const centerY = markRect.top + markRect.height / 2;
  drag = {
    id: event.pointerId,
    mode: control.dataset.edit,
    x: event.clientX,
    y: event.clientY,
    position,
    travelX: mark.travelX / dimensions.width * pageRect.width,
    travelY: mark.travelY / dimensions.height * pageRect.height,
    centerX,
    centerY,
    size: sizeInput.valueAsNumber,
    angle: angleInput.valueAsNumber,
  };
  control.focus({ preventScroll: true });
  control.setPointerCapture(event.pointerId);
  previewMark.classList.add("is-editing");
});

previewMark.addEventListener("pointermove", event => {
  if (!drag || event.pointerId !== drag.id) return;

  if (drag.mode === "move") {
    const x = drag.travelX ? (event.clientX - drag.x) / drag.travelX : 0;
    const y = drag.travelY ? (event.clientY - drag.y) / drag.travelY : 0;
    setPosition(drag.position.x + x, drag.position.y + y);
  } else if (drag.mode === "resize") {
    const original = Math.hypot(drag.x - drag.centerX, drag.y - drag.centerY);
    const distance = Math.hypot(event.clientX - drag.centerX, event.clientY - drag.centerY);
    setSlider(sizeInput, drag.size * distance / Math.max(1, original));
  } else {
    const original = Math.atan2(drag.y - drag.centerY, drag.x - drag.centerX);
    const current = Math.atan2(event.clientY - drag.centerY, event.clientX - drag.centerX);
    const angle = drag.angle + (current - original) * 180 / Math.PI;
    const wrapped = ((angle + 180) % 360 + 360) % 360 - 180;
    setSlider(angleInput, event.shiftKey ? Math.round(wrapped / 15) * 15 : wrapped);
  }
});

for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) {
  previewMark.addEventListener(event, ({ pointerId }) => {
    if (pointerId !== drag?.id) return;
    drag = undefined;
    previewMark.classList.remove("is-editing");
  });
}

previewMark.addEventListener("keydown", event => {
  const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  if (!direction) return;
  event.preventDefault();
  const mode = event.target.dataset.edit;
  if (mode === "move") {
    setPosition(position.x + direction[0] * 0.025, position.y + direction[1] * 0.025);
  } else {
    const input = mode === "resize" ? sizeInput : angleInput;
    const change = (direction[0] - direction[1]) * (event.shiftKey ? 5 : 1);
    setSlider(input, input.valueAsNumber + change);
  }
});

previewMark.querySelector(".mark-move").addEventListener("dblclick", () => {
  if (markKind === "text" && !processing) {
    textInput.focus();
    textInput.select();
  }
});

processButton.addEventListener("click", () => void processFiles());

drawMark();
void preview.open();
