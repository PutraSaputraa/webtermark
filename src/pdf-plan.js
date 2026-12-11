export function normalizeRotation(angle) {
  return ((angle % 360) + 360) % 360;
}

export function visiblePage(page) {
  const media = page.getMediaBox();
  const crop = page.getCropBox();
  let left = Math.max(media.x, crop.x);
  let bottom = Math.max(media.y, crop.y);
  let right = Math.min(media.x + media.width, crop.x + crop.width);
  let top = Math.min(media.y + media.height, crop.y + crop.height);

  if (right <= left || top <= bottom) {
    left = media.x;
    bottom = media.y;
    right = media.x + media.width;
    top = media.y + media.height;
  }

  const rotation = normalizeRotation(page.getRotation().angle);
  const sideways = rotation === 90 || rotation === 270;
  return {
    left, bottom, right, top, rotation,
    width: sideways ? top - bottom : right - left,
    height: sideways ? right - left : top - bottom,
  };
}

export function pdfStem(filename, fallback = "dokumen") {
  const clean = filename.replace(/\.pdf$/i, "").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_");
  return Array.from(clean.trim().replace(/[. ]+$/, "")).slice(0, 110).join("") || fallback;
}

export function pdfFilename(filename, fallback) {
  return `${pdfStem(filename.trim(), pdfStem(fallback))}.pdf`;
}

export function moveItem(items, from, to) {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return items;
  const reordered = items.slice();
  reordered.splice(to, 0, reordered.splice(from, 1)[0]);
  return reordered;
}

function validPage(number, total) {
  return Number.isSafeInteger(number) && number >= 1 && number <= total;
}

export function splitPlan({ mode, ranges = [], chunk = "", selected = [] }, total) {
  const groups = [];
  const rowErrors = [];
  let error = "";

  if (mode === "ranges") {
    for (const [index, range] of ranges.entries()) {
      const first = Number(range.first);
      const last = Number(range.last);
      if (String(range.first).trim() === "" || String(range.last).trim() === "") rowErrors[index] = "Isi kedua nomor halaman.";
      else if (!validPage(first, total) || !validPage(last, total)) rowErrors[index] = `Masukkan halaman 1 sampai ${total}.`;
      else if (first > last) rowErrors[index] = "Halaman awal harus sebelum atau sama dengan halaman akhir.";
      else groups.push({ first, last });
    }
    if (!ranges.length) error = "Tambahkan rentang halaman.";
    else if (rowErrors.length) error = "Periksa rentang halaman yang ditandai.";
  } else if (mode === "picks") {
    const pages = [...new Set(selected)].filter(page => validPage(page, total)).sort((a, b) => a - b);
    if (pages.length) groups.push({ pages });
    else error = "Pilih halaman dari daftar.";
  } else {
    const step = mode === "each" ? 1 : Number(chunk);
    if (!validPage(step, total)) error = `Masukkan jumlah halaman dari 1 sampai ${total}.`;
    else {
      for (let first = 1; first <= total; first += step) groups.push({ first, last: Math.min(total, first + step - 1) });
    }
  }

  const coverage = new Int32Array(total + 2);
  for (const { first, last, pages } of groups) {
    if (pages) {
      for (const page of pages) {
        coverage[page] += 1;
        coverage[page + 1] -= 1;
      }
    } else {
      coverage[first] += 1;
      coverage[last + 1] -= 1;
    }
  }

  let selectedCount = 0;
  let overlaps = false;
  for (let page = 1; page <= total; page += 1) {
    coverage[page] += coverage[page - 1];
    if (coverage[page] > 0) selectedCount += 1;
    if (coverage[page] > 1) overlaps = true;
  }

  return { groups, coverage, selectedCount, overlaps, rowErrors, error };
}
