import { element, glyph, makeButton, openDialog, setMessage } from "../tool-ui.js";

const ink = "#19283f";
const strokeWidth = 5;
const scriptFonts = '"Segoe Script", "Apple Chancery", "Brush Script MT", cursive';

function trimSignature(canvas, padding) {
  const { width, height } = canvas;
  const pixels = canvas.getContext("2d").getImageData(0, 0, width, height).data;
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!pixels[(y * width + x) * 4 + 3]) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < left) throw new Error("Tanda tangan masih kosong.");
  const croppedWidth = right - left + 1;
  const croppedHeight = bottom - top + 1;
  if (!padding && croppedWidth === width && croppedHeight === height) return canvas;
  const cropped = element("canvas");
  cropped.width = croppedWidth + 2 * padding;
  cropped.height = croppedHeight + 2 * padding;
  cropped.getContext("2d").drawImage(canvas, left, top, croppedWidth, croppedHeight, padding, padding, croppedWidth, croppedHeight);
  return cropped;
}

export function openSignatureDialog(apply) {
  const body = element("div", "edit-dialog-body signature-dialog-body");
  body.innerHTML = `<div class="signature-methods" role="group" aria-label="Cara membuat tanda tangan">
      <button type="button" class="button secondary" data-method="draw" aria-pressed="true">Gambar</button>
      <button type="button" class="button secondary" data-method="upload" aria-pressed="false">Unggah</button>
      <button type="button" class="button secondary" data-method="type" aria-pressed="false">Ketik</button>
    </div>
    <div class="signature-source" data-source="draw">
      <p class="field-hint" id="signature-pad-hint">Gambar dengan mouse, stylus, atau jari.</p>
      <div class="signature-surface signature-pad">
        <canvas width="960" height="360" role="img" aria-label="Kanvas tanda tangan" aria-describedby="signature-pad-hint"></canvas>
      </div>
      <div class="toolbar-actions">
        <button type="button" class="button subtle" data-undo-stroke>${glyph("undo")} Urungkan goresan</button>
        <button type="button" class="button subtle" data-clear>Bersihkan</button>
      </div>
    </div>
    <div class="signature-source" data-source="upload" hidden>
      <div class="toolbar-actions">
        <input type="file" accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp" hidden>
        <button type="button" class="button secondary" data-choose>${glyph("upload")} Pilih gambar</button>
        <span class="field-hint">PNG, JPG, atau WebP</span>
      </div>
      <canvas class="signature-surface signature-preview" role="img" aria-label="Pratinjau gambar tanda tangan" hidden></canvas>
      <p class="status-text" data-image-status role="status" hidden></p>
      <p class="inline-message" data-image-error role="alert" hidden></p>
    </div>
    <div class="signature-source" data-source="type" hidden>
      <div class="field">
        <label for="signature-name">Nama</label>
        <input type="text" id="signature-name" maxlength="100" autocomplete="off">
      </div>
      <canvas class="signature-surface signature-preview" width="960" height="280" role="img" aria-label="Pratinjau tanda tangan ketik"></canvas>
    </div>
    <p class="inline-message" data-signature-error role="alert" hidden></p>`;
  const at = selector => body.querySelector(selector);
  const methods = [...body.querySelectorAll("[data-method]")];
  const sources = [...body.querySelectorAll("[data-source]")];
  const canvases = Object.fromEntries(sources.map(panel => [panel.dataset.source, panel.querySelector("canvas")]));
  const draw = canvases.draw;
  const context = draw.getContext("2d", { willReadFrequently: true });
  context.fillStyle = context.strokeStyle = ink;
  context.lineWidth = strokeWidth;
  context.lineCap = "round";
  const undo = at("[data-undo-stroke]");
  const clear = at("[data-clear]");
  const input = at("[type=file]");
  const name = at("#signature-name");
  const error = at("[data-signature-error]");
  const footer = element("div", "dialog-footer");
  const cancel = makeButton("Batal");
  const use = makeButton("Gunakan tanda tangan", "check", "button primary");
  footer.append(cancel, use);
  const dialog = openDialog("Buat tanda tangan", body, footer);
  const strokes = [];
  let pointer;
  let method = "draw";
  let uploadRequest = 0;
  let saving = false;

  function updateControls() {
    const ready = { draw: strokes.length > 0, upload: !canvases.upload.hidden, type: Boolean(name.value.trim()) };
    use.disabled = saving || !ready[method];
    undo.disabled = clear.disabled = saving || !strokes.length;
    for (const button of methods) button.disabled = saving;
    name.disabled = saving;
    at("[data-choose]").disabled = saving;
  }

  function paint([x, y], next) {
    context.beginPath();
    if (next) {
      context.moveTo(x, y);
      context.lineTo(...next);
      context.stroke();
    } else {
      context.arc(x, y, strokeWidth / 2, 0, 2 * Math.PI);
      context.fill();
    }
  }

  function drawPoint(event) {
    const rect = draw.getBoundingClientRect();
    return [(event.clientX - rect.left) / rect.width * draw.width, (event.clientY - rect.top) / rect.height * draw.height];
  }

  function redraw() {
    pointer = undefined;
    context.clearRect(0, 0, draw.width, draw.height);
    for (const stroke of strokes) {
      paint(stroke[0]);
      for (let index = 1; index < stroke.length; index += 1) paint(stroke[index - 1], stroke[index]);
    }
    setMessage(error);
    updateControls();
  }

  draw.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0 || saving) return;
    draw.setPointerCapture(event.pointerId);
    pointer = event.pointerId;
    const point = drawPoint(event);
    strokes.push([point]);
    paint(point);
    setMessage(error);
    updateControls();
  });
  draw.addEventListener("pointermove", event => {
    if (event.pointerId !== pointer || saving) return;
    const stroke = strokes.at(-1);
    const point = drawPoint(event);
    paint(stroke.at(-1), point);
    stroke.push(point);
  });
  draw.addEventListener("lostpointercapture", event => {
    if (event.pointerId === pointer) pointer = undefined;
  });
  undo.addEventListener("click", () => { strokes.pop(); redraw(); });
  clear.addEventListener("click", () => { strokes.length = 0; redraw(); });

  at("[data-choose]").addEventListener("click", () => input.click());
  input.addEventListener("change", async () => {
    const [file] = input.files;
    input.value = "";
    if (!file) return;
    const request = ++uploadRequest;
    const current = () => dialog.open && request === uploadRequest;
    const preview = canvases.upload;
    const status = at("[data-image-status]");
    const imageError = at("[data-image-error]");
    preview.hidden = true;
    setMessage(error);
    setMessage(imageError);
    setMessage(status, "Membuka gambar…");
    updateControls();
    let bitmap;
    try {
      if (!/\.(png|jpe?g|webp)$/i.test(file.name) && !["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
        throw new Error("Format gambar tidak didukung.");
      }
      bitmap = await createImageBitmap(file);
      if (!current()) return;
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      preview.width = Math.max(1, Math.round(bitmap.width * scale));
      preview.height = Math.max(1, Math.round(bitmap.height * scale));
      preview.getContext("2d", { willReadFrequently: true }).drawImage(bitmap, 0, 0, preview.width, preview.height);
      preview.hidden = false;
      setMessage(status, file.name);
    } catch {
      if (!current()) return;
      setMessage(status);
      setMessage(imageError, "Gambar tidak bisa dibaca. Pilih PNG, JPG, atau WebP yang valid.");
    } finally {
      bitmap?.close();
      if (current()) updateControls();
    }
  });

  name.addEventListener("input", () => {
    const canvas = canvases.type;
    const typing = canvas.getContext("2d", { willReadFrequently: true });
    const value = name.value.trim();
    typing.clearRect(0, 0, canvas.width, canvas.height);
    typing.fillStyle = ink;
    typing.font = `italic 130px ${scriptFonts}`;
    const fit = Math.min(1, (canvas.width - 64) / Math.max(1, typing.measureText(value).width));
    typing.font = `italic ${130 * fit}px ${scriptFonts}`;
    typing.textAlign = "center";
    typing.textBaseline = "middle";
    typing.fillText(value, canvas.width / 2, canvas.height / 2);
    setMessage(error);
    updateControls();
  });

  for (const button of methods) button.addEventListener("click", () => {
    method = button.dataset.method;
    for (const option of methods) option.setAttribute("aria-pressed", String(option === button));
    for (const source of sources) source.hidden = source.dataset.source !== method;
    setMessage(error);
    updateControls();
    if (method === "type") name.focus();
  });
  cancel.addEventListener("click", () => dialog.close());
  use.addEventListener("click", async () => {
    if (use.disabled) return;
    saving = true;
    updateControls();
    setMessage(error);
    try {
      const canvas = trimSignature(canvases[method], method === "upload" ? 0 : 10);
      const png = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
      if (!dialog.open) return;
      if (!png) throw new Error("Gambar tanda tangan tidak bisa disiapkan. Coba lagi.");
      apply({ png, width: canvas.width, height: canvas.height });
      dialog.close();
    } catch (failure) {
      if (dialog.open) setMessage(error, failure.message);
    } finally {
      saving = false;
      if (dialog.open) updateControls();
    }
  });
  updateControls();
  methods[0].focus();
}
